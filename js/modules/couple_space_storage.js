(function (root) {
    'use strict';

    const DB_NAME = 'uvu-couple-space-v1';
    const MISS_QUIET_WINDOW_MS = 8000;
    const MISS_MAX_WINDOW_MS = 30000;
    const MISS_DAILY_LIMIT = 20;
    const ROLE_JOB_LEASE_MS = 60000;
    let database;

    function open() {
        if (!root.Dexie) return Promise.reject(new Error('本机存储暂不可用'));
        if (database) return Promise.resolve(database);
        database = new root.Dexie(DB_NAME);
        // v1 is the original local schema. Keep it unchanged so databases
        // already opened by earlier builds can upgrade without losing data.
        database.version(1).stores({
            spaces: '&id, [characterId+archiveId], characterId, archiveId, status, updatedAt',
            events: '&id, spaceId, kind, actor, occurredAt, localDate, visibility, opId, [spaceId+occurredAt]',
            ledger: '&id, spaceId, opId, resource, occurredAt, localDate, [spaceId+resource]',
            wishes: '&id, spaceId, category, status, createdAt',
            anniversaries: '&id, spaceId, date, createdAt',
            letters: '&id, spaceId, sender, recipient, createdAt, openAtUtc, status'
        });
        database.version(2).stores({
            spaces: '&id, [characterId+archiveId], characterId, archiveId, status, updatedAt',
            events: '&id, spaceId, kind, actor, occurredAt, localDate, visibility, opId, [spaceId+occurredAt]',
            ledger: '&id, spaceId, opId, resource, occurredAt, localDate, [spaceId+resource]',
            wishes: '&id, spaceId, category, status, createdAt',
            anniversaries: '&id, spaceId, date, createdAt',
            letters: '&id, spaceId, sender, recipient, createdAt, openAtUtc, status',
            requests: '&id, spaceId, sourceId, status, createdAt'
        });
        database.version(3).stores({
            spaces: '&id, [characterId+archiveId], characterId, archiveId, status, updatedAt',
            events: '&id, spaceId, kind, actor, occurredAt, localDate, visibility, opId, [spaceId+occurredAt]',
            ledger: '&id, spaceId, opId, resource, occurredAt, localDate, [spaceId+resource]',
            wishes: '&id, spaceId, category, status, createdAt',
            anniversaries: '&id, spaceId, date, createdAt',
            letters: '&id, spaceId, sender, recipient, createdAt, openAtUtc, status',
            requests: '&id, spaceId, sourceId, status, createdAt, batchKind, batchLeaderId, batchDueAt, batchHardDueAt, batchLocalDate'
        });
        return database.open().then(() => database).catch(error => {
            database = null;
            throw error;
        });
    }

    function id() { return root.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`; }
    function localDay(date = new Date()) {
        return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    }
    function isLocalDate(value) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
        const parsed = new Date(`${value}T00:00:00`);
        return !Number.isNaN(parsed.getTime()) && localDay(parsed) === value;
    }
    function nowFields() {
        const now = new Date();
        return { occurredAt: now.toISOString(), localDate: localDay(now), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' };
    }
    function validSpaceImage(value, maxLength) {
        return typeof value === 'string' && value.length <= maxLength && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
    }
    function validateSpaceImageChanges(changes) {
        if (Object.hasOwn(changes, 'treePhotos') &&
            (!Array.isArray(changes.treePhotos) || changes.treePhotos.length > 36 ||
                changes.treePhotos.some(url => !validSpaceImage(url, 83000)))) throw new Error('照片墙格式或容量无效');
        const limits = { userAvatarOverride: 700000, characterAvatarOverride: 700000, tapeBackground: 1100000 };
        for (const [field, limit] of Object.entries(limits)) {
            if (Object.hasOwn(changes, field) && changes[field] !== '' && !validSpaceImage(changes[field], limit)) throw new Error('图片格式无效或文件过大，请选择较小的 PNG、JPG 或 WebP 图片');
        }
    }

    async function getSpace(characterId, archiveId) {
        const db = await open();
        const matches = await db.spaces.where('[characterId+archiveId]').equals([String(characterId), String(archiveId)]).toArray();
        return matches.sort((a, b) => Number(b.status === 'active') - Number(a.status === 'active') || String(b.updatedAt).localeCompare(String(a.updatedAt)))[0];
    }

    function activeSpaces(db, characterId, archiveId) {
        return db.spaces.where('[characterId+archiveId]').equals([characterId, archiveId])
            .filter(space => space.status === 'active');
    }

    async function cancelPendingRequests(db, spaceId, updatedAt) {
        await db.requests.where('spaceId').equals(spaceId)
            .filter(request => request.status === 'pending' || request.status === 'processing')
            .modify({ status: 'cancelled', draft: null, updatedAt });
    }

    async function createSpace(input) {
        const db = await open();
        const characterId = String(input.characterId || ''), archiveId = String(input.archiveId || '');
        if (!characterId || !archiveId) throw new Error('当前角色或存档不可用');
        if (!isLocalDate(input.startDate)) throw new Error('请选择有效的开始日期');
        const today = localDay();
        if (input.startDate > today) throw new Error('开始日期不能晚于今天');
        const space = {
            id: id(), characterId, archiveId, status: 'active',
            userName: String(input.userName || '我').trim().slice(0, 32) || '我',
            characterName: String(input.characterName || 'TA').trim().slice(0, 48) || 'TA',
            startDate: input.startDate, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
            theme: 'blue', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), revision: 1,
            settings: { roleParticipationEnabled: false, allowCharacterDiary: false, allowCharacterLetters: false, publishMode: 'review' }
        };
        await db.transaction('rw', db.spaces, async () => {
            if (await activeSpaces(db, characterId, archiveId).first()) throw new Error('这个存档已经有情侣空间');
            await db.spaces.add(space);
        });
        return space;
    }

    async function updateSpace(space, changes) {
        const db = await open();
        if (changes.startDate && (!isLocalDate(changes.startDate) || changes.startDate > localDay())) throw new Error('开始日期无效');
        validateSpaceImageChanges(changes);
        return db.transaction('rw', db.spaces, db.requests, async () => {
            const latest = await db.spaces.get(space.id);
            if (!latest) throw new Error('情侣空间不存在');
            if (changes.treePhotos && (latest.status !== 'active' || latest.revision !== space.revision))
                throw new Error('空间已变化，请重新打开照片墙');
            if (changes.status === 'active' && latest.status !== 'active' &&
                await activeSpaces(db, latest.characterId, latest.archiveId).first()) {
                throw new Error('这个角色和存档已有活动空间');
            }
            const next = {
                ...latest, ...changes, updatedAt: new Date().toISOString(), revision: (latest.revision || 0) + 1
            };
            if (changes.settings) next.settings = { ...latest.settings, ...changes.settings };
            await db.spaces.put(next);
            if (changes.status === 'archived' || changes.settings?.roleParticipationEnabled === false) {
                await cancelPendingRequests(db, space.id, next.updatedAt);
            }
            return next;
        });
    }

    async function requireActiveSpace(db, spaceId) {
        const space = await db.spaces.get(spaceId);
        if (!space) throw new Error('情侣空间不存在');
        if (space.status !== 'active') throw new Error('这是只读归档，请先恢复空间');
        return space;
    }

    async function list(table, spaceId, index = 'occurredAt') {
        const db = await open();
        const rows = await db[table].where('spaceId').equals(spaceId).toArray();
        return rows.sort((a, b) => String(b[index] || '').localeCompare(String(a[index] || '')));
    }

    async function addEvent(spaceId, input) {
        const db = await open();
        const fields = nowFields();
        const record = { id: id(), spaceId, kind: input.kind || 'diary', actor: input.actor || 'user', visibility: input.visibility || 'public', comments: [], title: String(input.title || '').slice(0, 80), content: String(input.content || '').trim().slice(0, 4000), mood: String(input.mood || ''), ...fields };
        if (!record.content) throw new Error('请先写下内容');
        return db.transaction('rw', db.spaces, db.events, db.requests, async () => {
            const space = await requireActiveSpace(db, spaceId);
            record.shareWithCharacter = space.settings?.roleParticipationEnabled === true && input.shareWithCharacter === true && record.visibility !== 'private';
            let roleRequestId = '';
            await db.events.add(record);
            if (record.shareWithCharacter) { roleRequestId = id(); await db.requests.add({ id: roleRequestId, spaceId, sourceId: record.id, sourceKind: 'event', status: 'pending', createdAt: fields.occurredAt, attempts: 0 }); }
            return { ...record, roleRequestId };
        });
    }

    async function putCinemaTicketEvent(spaceId, ticket, owner, isCurrent) {
        const database = await open();
        const id = 'cinema_' + ticket.id;
        return database.transaction('rw', database.spaces, database.events, async () => {
            const space = await requireActiveSpace(database, spaceId);
            if (!isCurrent() || space.characterId !== owner.characterId || space.archiveId !== owner.archiveId)
                throw new Error('情侣空间或存档已变化');
            const previous = await database.events.get(id);
            if (previous) {
                if (previous.spaceId === spaceId && previous.cinemaSource?.ticketId === ticket.id) return previous;
                throw new Error('这张票根已绑定到其他时光记录');
            }
            const content = String(ticket.summary || '').trim().slice(0, 1200);
            if (!content) throw new Error('票根内容为空');
            if (!isCurrent()) throw new Error('存档已变化');
            const record = { id, spaceId, kind: 'diary', actor: 'user', visibility: 'public',
                shareWithCharacter: false, comments: [], title: ('二人影院 · ' + ticket.title).slice(0, 80),
                content, mood: '', source: 'cinema', cinemaSource: { ticketId: ticket.id, movieId: ticket.movieId }, ...nowFields() };
            await database.events.add(record);
            if (!isCurrent()) throw new Error('存档已变化');
            return record;
        });
    }

    async function addComment(eventId, content, actor = 'user') {
        const db = await open();
        const text = String(content || '').trim().slice(0, 1000);
        if (!text) throw new Error('动态或评论内容不可用');
        const fields = nowFields(), comment = { id: id(), actor, content: text, ...fields };
        return db.transaction('rw', db.spaces, db.events, db.requests, async () => {
            const event = await db.events.get(eventId);
            if (!event) throw new Error('动态或评论内容不可用');
            const space = await requireActiveSpace(db, event.spaceId);
            let roleRequestId = '';
            event.comments = [...(event.comments || []), comment];
            await db.events.put(event);
            if (actor === 'user' && event.visibility === 'public' && event.shareWithCharacter === true && space.settings?.roleParticipationEnabled === true) {
                roleRequestId = id();
                await db.requests.add({ id: roleRequestId, spaceId: event.spaceId, sourceId: event.id, sourceKind: 'event', status: 'pending', createdAt: fields.occurredAt, attempts: 0 });
            }
            return { ...event, roleRequestId };
        });
    }

    async function toggleLike(eventId) {
        const db = await open();
        return db.transaction('rw', db.spaces, db.events, async () => {
            const event = await db.events.get(eventId);
            if (!event) throw new Error('动态不存在');
            await requireActiveSpace(db, event.spaceId);
            event.likedByUser = !event.likedByUser;
            await db.events.put(event); return event;
        });
    }

    async function deleteEvent(eventId) {
        const db = await open();
        await db.transaction('rw', db.events, db.spaces, db.requests, async () => {
            const event = await db.events.get(eventId);
            if (event) await requireActiveSpace(db, event.spaceId);
            await db.events.delete(eventId);
            const requests = await db.requests.where('sourceId').equals(eventId).toArray();
            for (const request of requests) {
                await db.requests.put({ ...request, status: 'cancelled', draft: null, updatedAt: new Date().toISOString() });
                if (request.batchKind === 'miss' && request.batchLeaderId === request.id) {
                    const siblings = await db.requests.where('spaceId').equals(request.spaceId).toArray();
                    for (const sibling of siblings.filter(item => item.batchKind === 'miss' && item.batchLeaderId === request.id && item.status === 'pending')) {
                        await db.requests.put({ ...sibling, status: 'cancelled', draft: null, outcome: 'source_deleted', error: '互动来源已删除', updatedAt: new Date().toISOString() });
                    }
                }
            }
        });
    }

    async function setEventMemoryJournal(eventId, journalId) {
        const db = await open();
        return db.transaction('rw', db.spaces, db.events, async () => {
            const event = await db.events.get(eventId);
            if (!event || event.actor !== 'character' || !event.sourceRequestId) throw new Error('仅角色在空间创作的时光可以加入备忘录');
            await requireActiveSpace(db, event.spaceId);
            event.memoryJournalId = String(journalId || '');
            await db.events.put(event); return event;
        });
    }

    async function performAction(spaceId, opId, action) {
        const db = await open();
        const fields = nowFields();
        return db.transaction('rw', db.ledger, db.events, db.spaces, db.requests, async () => {
            const space = await requireActiveSpace(db, spaceId);
            const totals = await db.ledger.where('spaceId').equals(spaceId).toArray();
            const daily = ['checkin', 'water-tree', 'sun-tree', 'feed-tree', 'dew'].includes(action.kind);
            const recorded = totals.some(row => row.opId === opId || (daily && row.sourceKind === action.kind && row.localDate === fields.localDate));
            const dailyEvent = daily && await db.events.where('spaceId').equals(spaceId)
                .filter(event => event.kind === action.kind && event.localDate === fields.localDate).first();
            if (recorded || dailyEvent) return { duplicate: true, rows: totals };
            const rows = [];
            for (const [resource, amount] of Object.entries(action.resources || {})) {
                if (!['water', 'sun', 'love', 'growth'].includes(resource) || !Number.isFinite(amount) || !amount) continue;
                rows.push({ id: id(), spaceId, opId, resource, amount, sourceKind: action.kind, ...fields });
            }
            const balance = Object.fromEntries(['water', 'sun', 'love'].map(key => [key, totals.filter(row => row.resource === key).reduce((sum, row) => sum + row.amount, 0)]));
            for (const row of rows) if (row.resource !== 'growth' && balance[row.resource] + row.amount < 0) throw new Error('资源不足，完成其他日常互动后再试');
            if (rows.length) await db.ledger.bulkAdd(rows);
            const shareWithCharacter = action.kind === 'miss' && space.settings?.roleParticipationEnabled === true;
            const event = { id: id(), spaceId, kind: action.kind, actor: 'user', visibility: 'public', shareWithCharacter, content: action.label, comments: [], ...fields };
            await db.events.add(event);
            let roleRequestId = '';
            if (shareWithCharacter) {
                const now = Date.parse(fields.occurredAt);
                const requests = await db.requests.where('spaceId').equals(spaceId).toArray();
                const batch = requests.find(request => request.batchKind === 'miss' && request.batchLeaderId === request.id && request.status === 'pending' && request.batchLocalDate === fields.localDate && Number(request.batchHardDueAt) > now && Number(request.batchDueAt) > 0);
                if (batch) {
                    const startedAt = Number(batch.batchStartedAt) || now;
                    const dueAt = Math.min(now + MISS_QUIET_WINDOW_MS, startedAt + MISS_MAX_WINDOW_MS);
                    const sourceEventIds = [...new Set([...(Array.isArray(batch.sourceEventIds) ? batch.sourceEventIds : [batch.sourceId]), event.id])];
                    await db.requests.put({ ...batch, sourceEventIds, aggregateCount: sourceEventIds.length, batchDueAt: dueAt, updatedAt: fields.occurredAt });
                    const childRequestId = id();
                    await db.requests.add({ id: childRequestId, spaceId, sourceId: event.id, sourceKind: 'event', status: 'pending', createdAt: fields.occurredAt, attempts: 0, batchKind: 'miss', batchLeaderId: batch.id });
                    roleRequestId = batch.id;
                } else {
                    roleRequestId = id();
                    await db.requests.add({ id: roleRequestId, spaceId, sourceId: event.id, sourceKind: 'event', status: 'pending', createdAt: fields.occurredAt, attempts: 0, batchKind: 'miss', batchLeaderId: roleRequestId, sourceEventIds: [event.id], aggregateCount: 1, batchStartedAt: now, batchDueAt: now + MISS_QUIET_WINDOW_MS, batchHardDueAt: now + MISS_MAX_WINDOW_MS, batchLocalDate: fields.localDate });
                }
            }
            return { duplicate: false, roleRequestId, rows: [...totals, ...rows] };
        });
    }

    async function listReadyMissBatches(spaceId = '') {
        const db = await open(), now = Date.now();
        const rows = await db.requests.toArray();
        return rows.filter(request => (!spaceId || request.spaceId === spaceId) && request.batchKind === 'miss' && request.batchLeaderId === request.id && (request.status === 'pending' && Number(request.batchDueAt) <= now || request.status === 'processing' && Number(request.leaseUntil) <= now));
    }

    async function claimMissBatch(requestId, ownerId) {
        const db = await open();
        return db.transaction('rw', db.spaces, db.requests, db.events, async () => {
            const request = await db.requests.get(requestId);
            if (!request || request.batchKind !== 'miss' || request.batchLeaderId !== request.id) return { claimed: false };
            const now = Date.now();
            if (request.status === 'processing' && Number(request.leaseUntil) > now) return { claimed: false };
            if (request.status !== 'pending' && request.status !== 'processing') return { claimed: false };
            if (request.status === 'pending' && Number(request.batchDueAt) > now) return { claimed: false, dueAt: Number(request.batchDueAt) };
            const space = await db.spaces.get(request.spaceId);
            if (!space || space.status !== 'active' || space.settings?.roleParticipationEnabled !== true) {
                await db.requests.put({ ...request, status: 'cancelled', error: '角色参与已关闭', updatedAt: new Date().toISOString() });
                return { claimed: false };
            }
            const today = localDay();
            const completedToday = (await db.requests.where('spaceId').equals(request.spaceId).toArray()).filter(row => row.batchKind === 'miss' && row.batchLeaderId === row.id && row.batchLocalDate === today && Number(row.attempts) > 0).length;
            if (completedToday >= MISS_DAILY_LIMIT) {
                const batchRows = await db.requests.where('spaceId').equals(request.spaceId).toArray();
                for (const row of batchRows.filter(item => (item.id === request.id || item.batchKind === 'miss' && item.batchLeaderId === request.id) && ['pending', 'processing'].includes(item.status))) {
                    await db.requests.put({ ...row, status: 'cancelled', outcome: 'daily_limit', error: '今日角色回应次数已达上限', updatedAt: new Date().toISOString() });
                }
                return { claimed: false, limited: true };
            }
            const claimed = { ...request, status: 'processing', attempts: (request.attempts || 0) + 1, leaseOwner: String(ownerId || ''), leaseUntil: now + ROLE_JOB_LEASE_MS, updatedAt: new Date().toISOString() };
            await db.requests.put(claimed);
            const ids = Array.isArray(request.sourceEventIds) ? request.sourceEventIds : [request.sourceId];
            const events = await db.events.bulkGet(ids);
            const validEvents = events.filter(event => event && event.spaceId === request.spaceId && event.kind === 'miss' && event.shareWithCharacter === true && event.visibility === 'public');
            if (!validEvents.length) {
                await db.requests.put({ ...claimed, status: 'cancelled', error: '分享来源已撤回', updatedAt: new Date().toISOString() });
                const siblings = await db.requests.where('spaceId').equals(request.spaceId).toArray();
                for (const sibling of siblings.filter(item => item.batchKind === 'miss' && item.batchLeaderId === request.id && item.status === 'pending')) {
                    await db.requests.put({ ...sibling, status: 'cancelled', outcome: 'source_withdrawn', error: '分享来源已撤回', updatedAt: new Date().toISOString() });
                }
                return { claimed: false };
            }
            return { claimed: true, request: claimed, space, events: validEvents };
        });
    }

    async function finishMissBatch(requestId, changes) {
        const db = await open();
        return db.transaction('rw', db.requests, async () => {
            const leader = await db.requests.get(requestId);
            if (!leader || leader.batchKind !== 'miss' || leader.batchLeaderId !== leader.id) throw new Error('想你互动批次已失效');
            await db.requests.put({ ...leader, ...changes, leaseOwner: '', leaseUntil: 0, updatedAt: new Date().toISOString() });
            const siblings = await db.requests.where('spaceId').equals(leader.spaceId).toArray();
            for (const row of siblings.filter(item => item.id !== leader.id && item.batchKind === 'miss' && item.batchLeaderId === leader.id && item.status === 'pending' && changes.status !== 'pending')) {
                const cancelled = changes.status === 'cancelled';
                await db.requests.put({
                    ...row,
                    status: cancelled ? 'cancelled' : 'done',
                    outcome: cancelled ? changes.outcome || 'cancelled' : 'merged',
                    error: cancelled ? changes.error || '' : '',
                    resultId: changes.resultId || '',
                    updatedAt: new Date().toISOString()
                });
            }
            return true;
        });
    }

    async function addWish(spaceId, title, category = '约会') {
        const db = await open();
        const text = String(title || '').trim(); if (!text) throw new Error('写下一个心愿');
        const record = { id: id(), spaceId, title: text.slice(0, 120), category: String(category).slice(0, 24), status: 'open', createdAt: new Date().toISOString(), completedAt: null };
        return db.transaction('rw', db.spaces, db.wishes, async () => {
            await requireActiveSpace(db, spaceId);
            await db.wishes.add(record);
            return record;
        });
    }

    async function setWishStatus(wishId, status) {
        const db = await open();
        return db.transaction('rw', db.spaces, db.wishes, async () => {
            const wish = await db.wishes.get(wishId);
            if (!wish) throw new Error('清单项目不存在');
            await requireActiveSpace(db, wish.spaceId);
            wish.status = status === 'done' ? 'done' : 'open';
            wish.completedAt = wish.status === 'done' ? nowFields().localDate : null;
            await db.wishes.put(wish); return wish;
        });
    }

    async function addAnniversary(spaceId, input) {
        const db = await open();
        const title = String(input.title || '').trim(), date = String(input.date || '');
        if (!title || !isLocalDate(date)) throw new Error('请填写有效的名称和日期');
        const record = { id: id(), spaceId, title: title.slice(0, 80), date, yearly: Boolean(input.yearly), createdAt: new Date().toISOString() };
        return db.transaction('rw', db.spaces, db.anniversaries, async () => {
            await requireActiveSpace(db, spaceId);
            await db.anniversaries.add(record);
            return record;
        });
    }

    async function updateAnniversary(anniversaryId, input) {
        const db = await open();
        return db.transaction('rw', db.spaces, db.anniversaries, async () => {
            const record = await db.anniversaries.get(anniversaryId);
            if (!record) throw new Error('纪念日不存在');
            await requireActiveSpace(db, record.spaceId);
            const title = String(input.title || '').trim(), date = String(input.date || '');
            if (!title || !isLocalDate(date)) throw new Error('请填写有效的名称和日期');
            const next = { ...record, title: title.slice(0, 80), date, yearly: Boolean(input.yearly), updatedAt: new Date().toISOString() };
            await db.anniversaries.put(next); return next;
        });
    }

    async function deleteAnniversary(anniversaryId) {
        const db = await open();
        return db.transaction('rw', db.spaces, db.anniversaries, async () => {
            const record = await db.anniversaries.get(anniversaryId);
            if (!record) return;
            await requireActiveSpace(db, record.spaceId);
            await db.anniversaries.delete(anniversaryId);
        });
    }

    async function addLetter(spaceId, input) {
        const db = await open();
        const content = String(input.content || '').trim(); if (!content) throw new Error('请先写下信的内容');
        const sendAt = input.openAt ? new Date(input.openAt) : new Date();
        if (Number.isNaN(sendAt.getTime())) throw new Error('开启时间无效');
        const fields = nowFields();
        const record = { id: id(), spaceId, sender: 'user', recipient: 'character', title: String(input.title || '').slice(0, 80), content: content.slice(0, 8000), motif: ['starlight', 'cassette', 'moon'].includes(input.motif) ? input.motif : 'starlight', status: sendAt.getTime() > Date.now() ? 'sealed' : 'delivered', openAtUtc: sendAt.toISOString(), createdInTimeZone: fields.timeZone, createdAt: fields.occurredAt, deliveredAt: sendAt.getTime() <= Date.now() ? fields.occurredAt : null };
        return db.transaction('rw', db.spaces, db.letters, db.requests, async () => {
            const space = await requireActiveSpace(db, spaceId);
            record.shareWithCharacter = space.settings?.roleParticipationEnabled === true && input.shareWithCharacter === true;
            let roleRequestId = '';
            await db.letters.add(record);
            if (record.shareWithCharacter && record.status === 'delivered') { roleRequestId = id(); await db.requests.add({ id: roleRequestId, spaceId, sourceId: record.id, sourceKind: 'letter', status: 'pending', createdAt: fields.occurredAt, attempts: 0 }); }
            return { ...record, roleRequestId };
        });
    }

    async function deliverLetter(letterId) {
        const db = await open();
        return db.transaction('rw', db.letters, db.spaces, db.requests, async () => {
            const letter = await db.letters.get(letterId);
            if (!letter) throw new Error('信件不存在');
            const space = await requireActiveSpace(db, letter.spaceId);
            if (letter.status === 'sealed' && new Date(letter.openAtUtc).getTime() > Date.now()) throw new Error('这封信还没到开启时间');
            if (letter.status !== 'delivered') { letter.status = 'delivered'; letter.deliveredAt = new Date().toISOString(); await db.letters.put(letter); }
            const existing = await db.requests.where('sourceId').equals(letter.id).first();
            if (!existing && letter.sender === 'user' && letter.shareWithCharacter === true && space.settings?.roleParticipationEnabled) {
                const request = { id: id(), spaceId: letter.spaceId, sourceId: letter.id, sourceKind: 'letter', status: 'pending', createdAt: new Date().toISOString(), attempts: 0 };
                await db.requests.add(request); letter.roleRequestId = request.id;
            }
            return letter;
        });
    }

    async function updateRequest(requestId, changes) {
        const db = await open();
        return db.transaction('rw', db.spaces, db.requests, async () => {
            const request = await db.requests.get(requestId);
            if (!request) throw new Error('角色互动任务不存在');
            const space = await requireActiveSpace(db, request.spaceId);
            if (['processing', 'draft', 'pending'].includes(changes.status) &&
                (request.status === 'cancelled' || space.settings?.roleParticipationEnabled !== true)) {
                throw new Error('角色互动任务已停用');
            }
            const next = { ...request, ...changes, updatedAt: new Date().toISOString() };
            await db.requests.put(next);
            return next;
        });
    }

    function roleDraftError(space, request, source) {
        if (!request || request.status !== 'draft' || !request.draft) return '角色草稿已失效';
        if (request.importedUnshared) return '备份中的草稿仅供查看，原分享许可未恢复。';
        if (!source || source.spaceId !== request.spaceId || source.shareWithCharacter !== true ||
            (request.sourceKind === 'letter' ? source.status !== 'delivered' : source.visibility !== 'public')) return '原内容未分享或已撤回';
        if (space.status !== 'active' || !space.settings?.roleParticipationEnabled) return '角色参与已关闭';
        const action = request.draft.action;
        if ((action === 'diary' && !space.settings.allowCharacterDiary) || (action === 'letter' && !space.settings.allowCharacterLetters) ||
            (action === 'comment' && request.sourceKind !== 'event')) return '角色创作权限已关闭';
        return '';
    }

    async function publishRoleDraft(requestId) {
        const db = await open();
        return db.transaction('rw', db.spaces, db.events, db.letters, db.requests, async () => {
            const request = await db.requests.get(requestId), draft = request?.draft;
            if (!request || request.status !== 'draft' || !draft) throw new Error('角色草稿已失效');
            const space = await requireActiveSpace(db, request.spaceId);
            const sourceTable = request.sourceKind === 'letter' ? db.letters : db.events;
            const source = await sourceTable.get(request.sourceId);
            const error = roleDraftError(space, request, source);
            if (error) throw new Error(error);
            if (draft.action === 'no_action') { await db.requests.put({ ...request, status: 'done', draft: null, outcome: 'no_action', updatedAt: new Date().toISOString() }); return null; }
            const fields = nowFields(); let result;
            if (draft.action === 'comment') {
                const target = await db.events.get(request.sourceId);
                if (!target || target.spaceId !== request.spaceId || target.visibility !== 'public' || target.shareWithCharacter !== true) throw new Error('原动态已撤回或不再分享');
                const comment = { id: id(), actor: 'character', content: draft.content, sourceRequestId: request.id, ...fields };
                target.comments = [...(target.comments || []), comment]; await db.events.put(target); result = comment;
            } else if (draft.action === 'diary') {
                result = { id: id(), spaceId: request.spaceId, kind: 'diary', actor: 'character', visibility: 'public', shareWithCharacter: false, title: draft.title || '', content: draft.content, mood: '', comments: [], sourceRequestId: request.id, ...fields };
                await db.events.add(result);
            } else if (draft.action === 'letter') {
                result = { id: id(), spaceId: request.spaceId, sender: 'character', recipient: 'user', title: draft.title || '', content: draft.content, status: 'delivered', openAtUtc: fields.occurredAt, createdInTimeZone: fields.timeZone, createdAt: fields.occurredAt, deliveredAt: fields.occurredAt, shareWithCharacter: false, sourceRequestId: request.id };
                await db.letters.add(result);
            } else throw new Error('角色草稿类型无效');
            await db.requests.put({ ...request, status: 'done', draft: null, resultId: result.id, outcome: draft.action, updatedAt: new Date().toISOString() });
            return result;
        });
    }

    async function rejectRoleDraft(requestId) {
        return updateRequest(requestId, { status: 'rejected', draft: null, updatedAt: new Date().toISOString() });
    }

    async function exportSpace(spaceId) {
        const db = await open();
        const space = await db.spaces.get(spaceId); if (!space) throw new Error('情侣空间不存在');
        const [events, ledger, wishes, anniversaries, letters, requests] = await Promise.all([
            db.events.where('spaceId').equals(spaceId).toArray(), db.ledger.where('spaceId').equals(spaceId).toArray(),
            db.wishes.where('spaceId').equals(spaceId).toArray(), db.anniversaries.where('spaceId').equals(spaceId).toArray(), db.letters.where('spaceId').equals(spaceId).toArray(), db.requests.where('spaceId').equals(spaceId).toArray()
        ]);
        return { format: 'uvu-couple-space', version: 1, exportedAt: new Date().toISOString(), space, events, ledger, wishes, anniversaries, letters, requests };
    }

    async function importSpace(data, characterId, archiveId, { archiveExisting = false, expectedSpaceId, expectedRevision, isCurrent = () => true } = {}) {
        const collectionKeys = ['events', 'ledger', 'wishes', 'anniversaries', 'letters'];
        if (!String(characterId || '') || !String(archiveId || '') || !data || data.format !== 'uvu-couple-space' || data.version !== 1 || !data.space || !data.space.id || !data.space.startDate || !collectionKeys.every(key => Array.isArray(data[key]) && data[key].length <= 50000) || data.requests !== undefined && (!Array.isArray(data.requests) || data.requests.length > 50000)) throw new Error('文件不是有效的情侣空间备份');
        if (!isLocalDate(data.space.startDate)) throw new Error('备份中的恋爱开始日无效');
        validateSpaceImageChanges({treePhotos: data.space.treePhotos ?? []});
        const spaceImages = {};
        for (const [field, limit] of Object.entries({ userAvatarOverride: 700000, characterAvatarOverride: 700000, tapeBackground: 1100000 })) {
            const value = data.space[field];
            if (value == null || value === '') continue;
            if (!validSpaceImage(value, limit)) throw new Error('备份中的情侣空间图片无效或过大');
            spaceImages[field] = value;
        }
        const allowed = {
            events: ['kind', 'actor', 'visibility', 'title', 'content', 'mood', 'occurredAt', 'localDate', 'timeZone', 'likedByUser', 'comments'],
            ledger: ['opId', 'resource', 'amount', 'sourceKind', 'occurredAt', 'localDate', 'timeZone'],
            wishes: ['title', 'category', 'status', 'createdAt', 'completedAt'],
            anniversaries: ['title', 'date', 'yearly', 'createdAt', 'updatedAt'],
            letters: ['sender', 'recipient', 'title', 'content', 'motif', 'status', 'openAtUtc', 'createdInTimeZone', 'createdAt', 'deliveredAt']
        };
        for (const key of collectionKeys) for (const row of data[key]) {
            if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('备份包含无效记录');
            for (const field of ['title', 'content']) if (row[field] != null && typeof row[field] !== 'string') throw new Error('备份包含无效文本');
        }
        if (data.events.some(row => !row.id || !['diary', 'miss', 'checkin', 'water-tree', 'sun-tree', 'feed-tree', 'dew'].includes(row.kind) || !['user', 'character'].includes(row.actor) || !['public', 'private'].includes(row.visibility) || typeof row.content !== 'string' || row.content.length > 4000 || !isLocalDate(row.localDate))) throw new Error('备份中的时光记录无效');
        if (data.ledger.some(row => !row.id || !['water', 'sun', 'love', 'growth'].includes(row.resource) || !Number.isFinite(row.amount) || Math.abs(row.amount) > 100000 || !row.opId || !isLocalDate(row.localDate))) throw new Error('备份中的资源流水无效');
        if (data.wishes.some(row => !row.id || typeof row.title !== 'string' || row.title.length > 120 || !['open', 'done'].includes(row.status))) throw new Error('备份中的心愿无效');
        if (data.anniversaries.some(row => !row.id || typeof row.title !== 'string' || row.title.length > 80 || !isLocalDate(row.date))) throw new Error('备份中的纪念日无效');
        if (data.letters.some(row => !row.id || typeof row.content !== 'string' || row.content.length > 8000 || !['sealed', 'delivered'].includes(row.status) || !Number.isFinite(new Date(row.openAtUtc).getTime()))) throw new Error('备份中的信件无效');
        const db = await open(), space = { ...data.space, ...spaceImages, id: id(), characterId: String(characterId), archiveId: String(archiveId), status: 'active', settings: { ...data.space.settings, roleParticipationEnabled: false, allowCharacterDiary: false, allowCharacterLetters: false, publishMode: 'review' }, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), revision: 1 };
        const tables = [['events', data.events], ['ledger', data.ledger], ['wishes', data.wishes], ['anniversaries', data.anniversaries], ['letters', data.letters]];
        const requestRows = (data.requests || []).filter(row => row && typeof row === 'object');
        const idMap = new Map();
        for (const [, rows] of tables) for (const row of rows) if (row?.id) idMap.set(row.id, id());
        const requestIds = new Map(requestRows.map(row => [row, id()]));
        const requestsById = new Map(requestRows.filter(row => typeof row.id === 'string').map(row => [row.id, row]));
        const diaryRequests = new Map();
        for (const event of data.events) {
            const request = requestsById.get(event.sourceRequestId);
            if (event.kind === 'diary' && event.actor === 'character' && event.spaceId === data.space.id &&
                request?.spaceId === data.space.id && request.status === 'done' && request.outcome === 'diary' && request.resultId === event.id) {
                diaryRequests.set(request, event);
            }
        }
        await db.transaction('rw', db.spaces, db.events, db.ledger, db.wishes, db.anniversaries, db.letters, db.requests, async () => {
            const existing = await activeSpaces(db, space.characterId, space.archiveId).toArray();
            if (!isCurrent() || (expectedSpaceId && !existing.some(item => item.id === expectedSpaceId && item.revision === expectedRevision))) {
                throw new Error('角色、存档或情侣空间已变化，请重新选择备份');
            }
            if (existing.length && !archiveExisting) throw new Error('当前存档已有活动情侣空间');
            for (const previous of existing) {
                await db.spaces.put({
                    ...previous, status: 'archived', updatedAt: space.updatedAt,
                    revision: (previous.revision || 0) + 1,
                    settings: { ...previous.settings, roleParticipationEnabled: false }
                });
                await cancelPendingRequests(db, previous.id, space.updatedAt);
            }
            await db.spaces.add(space);
            const opIds = new Map();
            for (const [table, rows] of tables) await db[table].bulkAdd(rows.map(row => {
                const next = Object.fromEntries(allowed[table].filter(key => Object.hasOwn(row, key)).map(key => [key, row[key]]));
                next.id = idMap.get(row.id) || id(); next.spaceId = space.id;
                if (table === 'ledger' && row.opId) {
                    if (!opIds.has(row.opId)) opIds.set(row.opId, id());
                    next.opId = opIds.get(row.opId);
                }
                if (table === 'events') {
                    const request = requestsById.get(row.sourceRequestId);
                    if (diaryRequests.get(request) === row) next.sourceRequestId = requestIds.get(request);
                    next.comments = (Array.isArray(row.comments) ? row.comments : []).filter(comment => comment && typeof comment.content === 'string').map(comment => ({ id: id(), actor: comment.actor === 'character' ? 'character' : 'user', content: comment.content.slice(0, 1000), occurredAt: comment.occurredAt || new Date().toISOString(), localDate: isLocalDate(comment.localDate) ? comment.localDate : localDay() }));
                }
                return next;
            }));
            await db.requests.bulkAdd(requestRows.map(row => {
                const diary = diaryRequests.get(row);
                const draft = row.status === 'draft' && row.draft && ['no_action', 'comment', 'diary', 'letter'].includes(row.draft.action) ? row.draft : null;
                return {
                    id: requestIds.get(row), spaceId: space.id, sourceId: idMap.get(row.sourceId) || '',
                    sourceKind: row.sourceKind === 'letter' ? 'letter' : 'event',
                    status: diary ? 'done' : draft ? 'draft' : 'cancelled',
                    createdAt: typeof row.createdAt === 'string' ? row.createdAt : new Date().toISOString(),
                    attempts: Number.isInteger(row.attempts) ? Math.max(0, Math.min(20, row.attempts)) : 0,
                    ...(diary ? { outcome: 'diary', resultId: idMap.get(diary.id) } : {}),
                    ...(draft ? { importedUnshared: true, draft: {
                        action: draft.action, title: String(draft.title || '').slice(0, 80), content: String(draft.content || '').slice(0, 2000)
                    } } : {})
                };
            }));
            if (!isCurrent()) throw new Error('角色、存档或情侣空间已变化，请重新选择备份');
        });
        return space;
    }

    async function archiveSpace(spaceId) {
        const db = await open(), space = await db.spaces.get(spaceId);
        if (!space) throw new Error('情侣空间不存在');
        return updateSpace(space, { status: 'archived', settings: { roleParticipationEnabled: false } });
    }

    async function restoreSpace(spaceId) {
        const db = await open(), space = await db.spaces.get(spaceId);
        if (!space || space.status !== 'archived') throw new Error('只读归档不存在');
        return updateSpace(space, { status: 'active' });
    }

    async function deleteArchive(spaceId) {
        const db = await open();
        return db.transaction('rw', db.spaces, db.events, db.ledger, db.wishes, db.anniversaries, db.letters, db.requests, async () => {
            const space = await db.spaces.get(spaceId);
            if (!space || space.status !== 'archived') throw new Error('只读归档不存在');
            for (const table of [db.events, db.ledger, db.wishes, db.anniversaries, db.letters, db.requests]) {
                const rows = await table.where('spaceId').equals(spaceId).primaryKeys();
                await table.bulkDelete(rows);
            }
            await db.spaces.delete(spaceId);
        });
    }

    root.UvUCoupleSpaceStorage = { open, getSpace, createSpace, updateSpace, list, addEvent, putCinemaTicketEvent, addComment, toggleLike, deleteEvent, setEventMemoryJournal, performAction, listReadyMissBatches, claimMissBatch, finishMissBatch, addWish, setWishStatus, addAnniversary, updateAnniversary, deleteAnniversary, addLetter, deliverLetter, updateRequest, roleDraftError, publishRoleDraft, rejectRoleDraft, exportSpace, importSpace, archiveSpace, restoreSpace, deleteArchive, localDay };
})(typeof window !== 'undefined' ? window : globalThis);
