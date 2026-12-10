// Owner-scoped, durable event ledger for optional cross-app interactions.
(function (root) {
    'use strict';

    const VERSION = 1;
    const CHANNEL_NAME = 'uvu-life-bus';
    const MAX_PAYLOAD_BYTES = 4096;
    const MAX_EVENT_AGE = 30 * 24 * 60 * 60 * 1000;
    const MAX_FUTURE_SKEW = 5 * 60 * 1000;
    const EVENT_TYPES = new Set([
        'chat.turn.completed', 'schedule.created', 'schedule.changed', 'schedule.cancelled', 'schedule.completed',
        'schedule.conflict.detected', 'schedule.reschedule.proposed', 'schedule.reschedule.accepted',
        'environment.location.changed', 'environment.weather.observed', 'environment.updated',
        'memo.review.requested', 'memo.review.confirmed', 'social.post.created', 'social.comment.created',
        'social.plan.invite', 'community.invite.created', 'shop.order.placed', 'shop.delivery.updated',
        'shop.wishlist.checked', 'wallet.transaction.completed', 'music.playback.started',
        'music.playback.ended', 'music.session.started', 'music.session.completed', 'music.together.started',
        'music.together.updated', 'music.together.completed', 'battery.state.changed', 'pet.interaction.created',
        'call.scheduled', 'call.completed', 'game.session.completed', 'game.gesture.sent', 'airdrop.accepted',
        'reading.highlight.saved', 'couple.interaction.created', 'couple.tree.grown'
    ]);
    const PAYLOAD_FIELDS = new Set([
        'messageId', 'turnId', 'planCandidates', 'sourceArchive', 'calendarEventId', 'eventRevision', 'title',
        'start', 'end', 'status', 'source', 'locked', 'reasonCode', 'calendarEventIds', 'candidateSlots',
        'selectedSlot', 'expectedCalendarRevision', 'requiresConfirmation', 'label', 'timezone', 'weatherCode',
        'observedAt', 'date', 'sourceEventIds', 'draftId', 'confirmedAt', 'postId', 'commentId', 'actorRef',
        'visibility', 'scheduleProposalId', 'eventIds', 'orderId', 'itemLabel', 'estimatedAt', 'wishId',
        'transactionId', 'direction', 'amountLabel', 'counterpartyLabel', 'trackId', 'title', 'artist',
        'position', 'sessionId', 'moodTag', 'levelBand', 'charging', 'interactionKind', 'callId', 'kind',
        'startedAt', 'endedAt', 'outcome', 'result', 'rounds', 'gesture', 'targetArchive', 'highlightId',
        'bookId', 'page', 'excerpt', 'interaction', 'growth', 'reason'
    ]);
    const TAB_ID = `tab_${root.crypto?.randomUUID?.() || `${Date.now()}_${Math.random().toString(36).slice(2)}`}`;
    const emitter = new EventTarget();
    const channel = typeof root.BroadcastChannel === 'function' ? new root.BroadcastChannel(CHANNEL_NAME) : null;
    const uuid = prefix => `${prefix}_${root.crypto?.randomUUID?.() || `${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`}`;
    const now = () => Date.now();
    let settingsCache = { internal: false, chatContext: false };
    let settingsLoaded = false;

    function owner(chat) {
        if (!chat || chat.id == null) throw new Error('缺少角色归属信息');
        return `char:${JSON.stringify([String(chat.id), String(chat.activeArchiveId || '')])}`;
    }

    function validOwner(value) {
        if (typeof value !== 'string' || !value.startsWith('char:') || value.length > 600) return false;
        try {
            const parsed = JSON.parse(value.slice(5));
            return Array.isArray(parsed) && parsed.length === 2 && parsed.every(part => typeof part === 'string' && part.length <= 256) &&
                parsed[0].length > 0 && value === `char:${JSON.stringify(parsed)}`;
        } catch (_) { return false; }
    }

    async function getSettings() {
        if (settingsLoaded) return { ...settingsCache };
        if (!root.dexieDB?.globalSettings) return { ...settingsCache };
        const row = await root.dexieDB?.globalSettings?.get('lifeBusSettings');
        settingsCache = { internal: row?.value?.internal === true, chatContext: row?.value?.chatContext === true };
        settingsLoaded = true;
        return { ...settingsCache };
    }

    async function saveSettings(value) {
        const next = { internal: value?.internal === true, chatContext: value?.chatContext === true };
        if (!root.dexieDB?.globalSettings) throw new Error('本地数据库暂不可用');
        const table = root.dexieDB.globalSettings;
        if (typeof root.runDataPersistence === 'function' && typeof root.putGuardedSettings === 'function') {
            await root.runDataPersistence(() => root.dexieDB.transaction('rw', table, () => root.putGuardedSettings([{ key: 'lifeBusSettings', value: next }])));
        } else await table.put({ key: 'lifeBusSettings', value: next });
        settingsCache = next;
        settingsLoaded = true;
        emitter.dispatchEvent(new CustomEvent('settings', { detail: next }));
        channel?.postMessage({ schema: VERSION, kind: 'settings.changed' });
        return next;
    }

    async function reloadSettings() {
        settingsLoaded = false;
        const next = await getSettings();
        emitter.dispatchEvent(new CustomEvent('settings', { detail: next }));
        channel?.postMessage({ schema: VERSION, kind: 'settings.changed' });
    }

    function normalizeSource(source) {
        if (typeof source === 'string') return { app: source.slice(0, 40), recordId: '' };
        if (!source || typeof source !== 'object' || Array.isArray(source)) throw new Error('事件来源无效');
        return { app: String(source.app || 'unknown').slice(0, 40), recordId: String(source.recordId || '').slice(0, 120) };
    }

    function normalizePayload(payload) {
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('事件内容无效');
        for (const key of Object.keys(payload)) if (!PAYLOAD_FIELDS.has(key)) throw new Error(`事件字段无效: ${key}`);
        function check(value, depth = 0) {
            if (depth > 6) throw new Error('事件嵌套过深');
            if (value === null || typeof value === 'boolean') return;
            if (typeof value === 'number' && Number.isFinite(value)) return;
            if (typeof value === 'string' && value.length <= 2000) return;
            if (Array.isArray(value) && value.length <= 60) { value.forEach(item => check(item, depth + 1)); return; }
            if (value && typeof value === 'object' && Object.prototype.toString.call(value) === '[object Object]') {
                for (const [name, child] of Object.entries(value)) {
                    if (['__proto__', 'constructor', 'prototype'].includes(name)) throw new Error('事件字段无效');
                    check(child, depth + 1);
                }
                return;
            }
            throw new Error('事件值无效');
        }
        check(payload);
        const serialized = JSON.stringify(payload);
        if (new TextEncoder().encode(serialized).length > MAX_PAYLOAD_BYTES) throw new Error('事件内容过长');
        return JSON.parse(serialized);
    }

    function normalizeEvent(input) {
        if (!input || typeof input !== 'object' || !validOwner(input.owner)) throw new Error('事件归属无效');
        if (typeof input.type !== 'string' || !EVENT_TYPES.has(input.type)) throw new Error('事件类型无效');
        const occurredAt = Number(input.occurredAt ?? input.timestamp ?? now());
        if (!Number.isSafeInteger(occurredAt) || occurredAt > now() + MAX_FUTURE_SKEW || occurredAt < now() - MAX_EVENT_AGE) throw new Error('事件时间无效');
        const expiresAt = Number(input.expiresAt ?? occurredAt + MAX_EVENT_AGE);
        if (!Number.isSafeInteger(expiresAt) || expiresAt < occurredAt || expiresAt > occurredAt + MAX_EVENT_AGE) throw new Error('事件过期时间无效');
        const hop = Number(input.hop ?? 0);
        if (!Number.isInteger(hop) || hop < 0 || hop > 2) throw new Error('事件联动层数无效');
        return {
            eventId: String(input.eventId || input.id || uuid('life')).slice(0, 100), schema: VERSION,
            type: input.type, owner: input.owner, occurredAt,
            actor: { kind: String(input.actor?.kind || 'system').slice(0, 20), id: String(input.actor?.id || '').slice(0, 120) },
            source: normalizeSource(input.source || 'unknown'), payload: normalizePayload(input.payload ?? {}),
            causationId: input.causationId ? String(input.causationId).slice(0, 100) : '',
            correlationId: input.correlationId ? String(input.correlationId).slice(0, 100) : uuid('life'),
            origin: String(input.origin || TAB_ID).slice(0, 100), hop,
            dedupeKey: input.dedupeKey ? String(input.dedupeKey).slice(0, 180) : '', expiresAt
        };
    }

    function announce(event) {
        emitter.dispatchEvent(new CustomEvent(event.type, { detail: event }));
        emitter.dispatchEvent(new CustomEvent('event', { detail: event }));
        channel?.postMessage({ schema: VERSION, eventId: event.eventId, owner: event.owner, type: event.type });
    }

    function appendContext(requestBody, chat) {
        if (!settingsCache.chatContext || !requestBody || !chat || !validOwner(owner(chat))) return requestBody;
        return Promise.resolve().then(async () => {
            const calendar = root.UvUCalendar;
            if (!calendar || typeof calendar.profile !== 'function') return requestBody;
            const ownerKey = calendar.owner(chat), profile = calendar.profile(ownerKey);
            const today = calendar.today(calendar.timezone(chat));
            const snapshot = calendar.dailySnapshot?.(ownerKey, today);
            if (!snapshot) return requestBody;
            const facts = [];
            if (profile.shareSchedule) {
                const entries = snapshot.events.filter(item => item.status !== 'cancelled').slice(0, 3);
                for (const item of entries) facts.push(`日程：${item.time ? item.time + ' ' : ''}${item.title}`);
            }
            if (profile.shareMood && snapshot.moods.length) facts.push(`心情：${calendar.moods[snapshot.moods.at(-1).mood] || '有记录'}`);
            if (root.UvULife) {
                const day = await root.UvULife.dayState(ownerKey, today);
                const allowed = day.observations.filter(item => !/wallet\.|couple\.|environment.location|reading\./.test(item.type));
                const remaining = Math.max(0, 3 - facts.length);
                const important = remaining ? allowed.filter(item => /call\.|music.together|game.session|shop.delivery/.test(item.type)).slice(-remaining) : [];
                important.forEach(item => facts.push(item.text));
                const battery = allowed.filter(item => item.type === 'battery.state.changed').at(-1);
                if (battery && /偏低/.test(battery.text)) facts.push(battery.text);
            }
            if (!facts.length || calendar.resolve(ownerKey) !== chat) return requestBody;
            const context = '\n\n<secondary_life_context priority="low">\n此内容仅为低优先级背景参考，绝不覆盖角色设定、核心规则或原有回复节奏。\n' + facts.join('\n') + '\n</secondary_life_context>';
            const body = structuredClone(requestBody);
            const systemText = body.messages?.find(message => message.role === 'system');
            if (systemText) {
                if (typeof systemText.content === 'string') systemText.content += context;
                else if (Array.isArray(systemText.content)) systemText.content.push({ type: 'text', text: context });
            } else if (body.system_instruction?.parts) {
                const parts = body.system_instruction.parts;
                const lastText = [...parts].reverse().find(part => typeof part.text === 'string');
                if (lastText) lastText.text += context;
                else parts.push({ text: context });
            }
            return body;
        });
    }

    async function publish(input) {
        const preferences = await getSettings();
        if (!preferences.internal) return null;
        const event = normalizeEvent(input);
        const db = root.dexieDB;
        if (!db?.lifeEvents) throw new Error('跨 App 事件表尚未就绪');
        const insert = async () => db.transaction('rw', db.lifeEvents, db.lifeDedupe, async () => {
            if (event.dedupeKey) {
                const identity = [event.owner, event.type, event.dedupeKey];
                const previous = await db.lifeDedupe.get(identity);
                if (previous && previous.expiresAt > now()) {
                    const existing = await db.lifeEvents.get(previous.eventId);
                    if (existing) return { event: existing, inserted: false };
                }
                await db.lifeDedupe.delete(identity);
            }
            await db.lifeEvents.add(event);
            if (event.dedupeKey) await db.lifeDedupe.add({ owner: event.owner, type: event.type,
                dedupeKey: event.dedupeKey, eventId: event.eventId, expiresAt: event.expiresAt });
            return { event, inserted: true };
        });
        const result = typeof root.navigator?.locks?.request === 'function'
            ? await root.navigator.locks.request(`uvu-life:${event.owner}:${event.type}`, insert)
            : await insert();
        if (result.inserted) announce(result.event);
        return result.event;
    }

    function record(ownerKey, type, payload, app, recordId) {
        if (!validOwner(ownerKey)) return;
        publish({ owner: ownerKey, type, payload, source: { app, recordId: String(recordId || '') },
            dedupeKey: recordId ? String(recordId) : '' }).catch(error => console.warn('跨 App 动作记录失败:', error.message));
    }

    async function read(ownerKey, { after = 0, limit = 100, types, before = now() + 1, includeExpired = false } = {}) {
        if (!validOwner(ownerKey)) throw new Error('事件归属无效');
        const table = root.dexieDB?.lifeEvents;
        if (!table) return [];
        const count = Math.min(500, Math.max(1, Number(limit) || 100));
        const allowed = types ? new Set(types) : null;
        const rows = await table.where('[owner+occurredAt]')
            .between([ownerKey, Math.max(0, Number(after) || 0)], [ownerKey, before])
            .reverse().filter(item => (includeExpired || item.expiresAt > now()) && (!allowed || allowed.has(item.type)))
            .limit(count).toArray();
        rows.reverse();
        return rows;
    }

    function watch(ownerKey, listener, { after = 0, types } = {}) {
        if (!validOwner(ownerKey) || typeof listener !== 'function') throw new Error('事件订阅无效');
        const db = root.dexieDB;
        if (!db?.lifeEvents || typeof root.Dexie?.liveQuery !== 'function') return () => {};
        const allowed = types ? new Set(types) : null;
        const seen = new Set();
        let active = true;
        const observable = root.Dexie.liveQuery(() => db.lifeEvents
            .where('[owner+occurredAt]').between([ownerKey, Math.max(0, Number(after) || 0)], [ownerKey, now() + 1])
            .toArray());
        const subscription = observable.subscribe({
            next(rows) {
                if (!active || !settingsCache.internal) return;
                for (const event of rows) {
                    if (event.expiresAt <= now() || seen.has(event.eventId) || (allowed && !allowed.has(event.type))) continue;
                    seen.add(event.eventId);
                    if (seen.size > 2000) seen.delete(seen.values().next().value);
                    Promise.resolve(listener(event)).catch(error => console.warn('Life bus listener failed', error));
                }
            },
            error(error) { console.warn('Life bus observation paused', error); }
        });
        return () => { active = false; subscription.unsubscribe(); };
    }

    function receiptKey(event, consumer) { return [event.owner, consumer, event.eventId]; }

    async function claim(event, consumer, leaseMs = 30000) {
        if (!event?.eventId || !validOwner(event.owner) || typeof consumer !== 'string' || !/^[a-z0-9_-]{1,60}$/i.test(consumer)) throw new Error('消费申请无效');
        const db = root.dexieDB;
        if (!db?.lifeReceipts) throw new Error('消费回执表尚未就绪');
        const token = uuid('lease');
        return db.transaction('rw', db.lifeReceipts, async () => {
            const key = receiptKey(event, consumer);
            const current = await db.lifeReceipts.get(key);
            if (current?.status === 'done' || (current?.status === 'leased' && current.leaseUntil > now())) return null;
            if ((current?.attempts || 0) >= 5) return null;
            const claim = { token, owner: event.owner, consumer, eventId: event.eventId };
            claim.attempts = (current?.attempts || 0) + 1;
            await db.lifeReceipts.put({ ...claim, status: 'leased', leaseOwner: TAB_ID,
                leaseUntil: now() + Math.min(120000, Math.max(1000, Number(leaseMs) || 30000)),
                attempts: (current?.attempts || 0) + 1, completedAt: null, errorCode: '' });
            return claim;
        });
    }

    async function finishClaim(claim, status, errorCode = '') {
        if (!claim?.token || !validOwner(claim.owner) || !root.dexieDB?.lifeReceipts) return false;
        const db = root.dexieDB;
        return db.transaction('rw', db.lifeReceipts, async () => {
            const key = [claim.owner, claim.consumer, claim.eventId];
            const current = await db.lifeReceipts.get(key);
            if (!current || current.token !== claim.token || current.status !== 'leased') return false;
            await db.lifeReceipts.put({ ...current, status, completedAt: status === 'done' ? now() : null,
                leaseUntil: 0, errorCode: String(errorCode).slice(0, 60) });
            return true;
        });
    }

    async function consumePending(ownerKey, consumer, handler, options = {}) {
        if (typeof handler !== 'function') throw new Error('事件处理器无效');
        const events = await read(ownerKey, { after: options.after || 0, limit: options.limit || 100, types: options.types });
        const results = [];
        for (const event of events) {
            if (!(await getSettings()).internal || (options.isCurrent && !options.isCurrent())) break;
            const lease = await claim(event, consumer, options.leaseMs);
            if (!lease) continue;
            try {
                await handler(event);
                results.push({ eventId: event.eventId, completed: await finishClaim(lease, 'done') });
            } catch (error) {
                await finishClaim(lease, (lease.attempts || 0) >= 5 ? 'dead' : 'retry', error?.code || error?.name || 'handler-failed');
                results.push({ eventId: event.eventId, completed: false });
            }
        }
        return results;
    }

    async function cleanup(cutoff = now()) {
        const db = root.dexieDB;
        if (!db?.lifeEvents || !db?.lifeReceipts) return 0;
        return db.transaction('rw', db.lifeEvents, db.lifeReceipts, db.lifeDedupe, async () => {
            const oldRows = await db.lifeEvents.where('expiresAt').below(cutoff).toArray();
            let removed = 0;
            for (const event of oldRows) {
                const receipts = await db.lifeReceipts.where('eventId').equals(event.eventId).toArray();
                if (receipts.some(receipt => receipt.status !== 'done' && receipt.status !== 'dead')) continue;
                await db.lifeEvents.delete(event.eventId);
                await db.lifeReceipts.where('eventId').equals(event.eventId).delete();
                if (event.dedupeKey) await db.lifeDedupe.delete([event.owner, event.type, event.dedupeKey]);
                removed++;
            }
            return removed;
        });
    }

    channel?.addEventListener('message', message => {
        const value = message.data;
        if (!value || value.schema !== VERSION) return;
        if (value.kind === 'settings.changed') {
            settingsLoaded = false;
            getSettings().then(settings => emitter.dispatchEvent(new CustomEvent('settings', { detail: settings })))
                .catch(() => {});
            return;
        }
        if (typeof value.eventId !== 'string' || !validOwner(value.owner)) return;
        emitter.dispatchEvent(new CustomEvent('wake', { detail: value }));
    });

    function validateBackup(value) {
        if (!value || value.version !== 1 || !Array.isArray(value.events) || !Array.isArray(value.receipts) || !Array.isArray(value.dedupe) || !Array.isArray(value.states) || value.events.length > 100000 || value.receipts.length > 300000 || value.dedupe.length > 100000 || value.states.length > 10000) throw new Error('生活联动备份格式无效');
        const ids = new Set();
        for (const event of value.events) {
            if (!validOwner(event.owner) || !EVENT_TYPES.has(event.type) || event.schema !== VERSION || typeof event.eventId !== 'string' || ids.has(event.eventId) || !Number.isSafeInteger(event.occurredAt) || !Number.isSafeInteger(event.expiresAt)) throw new Error('生活事件备份无效');
            normalizePayload(event.payload); normalizeSource(event.source); ids.add(event.eventId);
        }
        const keys = new Set();
        for (const row of value.states) {
            if (typeof row.key !== 'string' || keys.has(row.key) || !row.value || typeof row.value !== 'object') throw new Error('生活状态备份无效');
            keys.add(row.key);
            if (row.key === 'lifeBusSettings') {
                if (typeof row.value.internal !== 'boolean' || typeof row.value.chatContext !== 'boolean') throw new Error('联动开关备份无效');
            } else {
                const state = row.value;
                if (!validOwner(state.owner) || !Number.isSafeInteger(state.revision) || state.revision < 0) throw new Error('生活归属备份无效');
                if (row.key.startsWith('life-day:')) {
                    if (row.key !== `life-day:${state.owner}:${state.date}` || !Array.isArray(state.observations) || state.observations.length > 160 || !Array.isArray(state.proposals) || state.proposals.length > 40 || !Array.isArray(state.dismissed)) throw new Error('今日动态备份无效');
                    for (const item of state.observations) if (typeof item.text !== 'string' || item.text.length > 220 || typeof item.eventId !== 'string' || !EVENT_TYPES.has(item.type)) throw new Error('生活记录备份无效');
                    for (const plan of state.proposals) if (typeof plan.id !== 'string' || typeof plan.title !== 'string' || plan.title.length > 120 || !/^20\d{2}-\d{2}-\d{2}$/.test(plan.date) || typeof plan.time !== 'string') throw new Error('生活计划备份无效');
                } else if (row.key === `life-community:${state.owner}`) {
                    if (!Array.isArray(state.posts) || state.posts.length > 500 || !Array.isArray(state.attempts)) throw new Error('社区备份无效');
                    for (const post of state.posts) if (post.owner !== state.owner || typeof post.content !== 'string' || post.content.length > 4000 || !Array.isArray(post.comments) || post.comments.length > 100 || post.comments.some(item => typeof item.content !== 'string' || item.content.length > 1000)) throw new Error('社区帖子备份无效');
                } else throw new Error('未知生活状态');
            }
        }
        for (const receipt of value.receipts) {
            if (!validOwner(receipt.owner) || !ids.has(receipt.eventId) || typeof receipt.consumer !== 'string' || !/^[a-z0-9_-]{1,60}$/i.test(receipt.consumer) || !['leased', 'done', 'retry', 'dead'].includes(receipt.status) || !Number.isSafeInteger(receipt.attempts) || receipt.attempts < 0 || receipt.attempts > 5) throw new Error('生活消费回执备份无效');
        }
        for (const row of value.dedupe) {
            if (!validOwner(row.owner) || !EVENT_TYPES.has(row.type) || typeof row.dedupeKey !== 'string' || row.dedupeKey.length > 180 || !ids.has(row.eventId) || !Number.isSafeInteger(row.expiresAt)) throw new Error('生活去重索引备份无效');
        }
        return value;
    }
    async function exportData() {
        const db = root.dexieDB;
        return db.transaction('r', db.lifeEvents, db.lifeReceipts, db.lifeDedupe, db.globalSettings, async () => {
            const events = await db.lifeEvents.where('expiresAt').above(now()).toArray();
            const states = await db.globalSettings.filter(row => row.key === 'lifeBusSettings' || row.key.startsWith('life-day:') || row.key.startsWith('life-community:')).toArray();
            const ids = new Set(events.map(event => event.eventId));
            const receipts = (await db.lifeReceipts.toArray()).filter(receipt => ids.has(receipt.eventId)).map(receipt => ({ ...receipt, token: '', leaseOwner: '', leaseUntil: 0 }));
            const dedupe = (await db.lifeDedupe.toArray()).filter(row => ids.has(row.eventId));
            return validateBackup({ version: 1, events, receipts, dedupe, states });
        });
    }
    root.UvULifeBus = {
        owner, validOwner, settings: getSettings, saveSettings, reloadSettings, normalizeEvent, publish, record, read, watch, claim,
        internalEnabled: () => settingsCache.internal,
        chatContextEnabled: () => settingsCache.chatContext,
        appendContext,
        complete(claim) { return finishClaim(claim, 'done'); },
        release(claim, errorCode = 'failed') { return finishClaim(claim, (claim?.attempts || 0) >= 5 ? 'dead' : 'retry', errorCode); },
        cleanup, validateBackup, exportData,
        consumePending,
        async publishForChat(chat, event) {
            if (!chat || !event || !validOwner(owner(chat))) return null;
            return publish({ ...event, owner: owner(chat) });
        },
        subscribe(type, listener, options = {}) {
            emitter.addEventListener(type, listener, options);
            return () => emitter.removeEventListener(type, listener, options);
        },
        dispose() { channel?.close(); emitter.dispatchEvent(new Event('dispose')); }
    };
    const refreshSettings = () => getSettings().catch(() => {});
    if (root.document?.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', refreshSettings, { once: true });
    else refreshSettings();
})(typeof window !== 'undefined' ? window : globalThis);
