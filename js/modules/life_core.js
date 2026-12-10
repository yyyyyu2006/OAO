// Optional cross-app projections. Facts stay in their owning App, proposals require confirmation.
(function (root) {
    'use strict';
    const C = () => root.UvUCalendar;
    const B = () => root.UvULifeBus;
    const clone = value => JSON.parse(JSON.stringify(value));
    const active = key => C().resolve(key);
    const keyFor = (owner, day) => `life-day:${owner}:${C().date(day)}`;
    const clean = (value, max = 160) => String(value || '').replace(/<[^>]*>/g, '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);

    async function dayState(owner, day = C().today()) {
        if (!B().validOwner(owner) || !active(owner)) throw new Error('角色或存档已变化');
        const row = await root.dexieDB.globalSettings.get(keyFor(owner, day));
        return row?.value || { owner, date: day, revision: 0, observations: [], proposals: [], dismissed: [], journalId: '' };
    }

    async function updateDay(owner, day, change, expected) {
        const table = root.dexieDB.globalSettings;
        return root.dexieDB.transaction('rw', table, async () => {
            if (!active(owner)) throw new Error('角色或存档已变化');
            const value = await dayState(owner, day);
            if (expected !== undefined && expected !== value.revision) throw new Error('今日动态已变化，请重新打开');
            const next = clone(value);
            const result = change(next);
            next.revision++;
            await table.put({ key: keyFor(owner, day), value: next });
            return result === undefined ? next : result;
        });
    }

    function describe(event) {
        const p = event.payload;
        const descriptions = {
            'chat.turn.completed': '完成一次聊天',
            'schedule.created': `新增日程 ${p.title || ''}`,
            'schedule.changed': `调整日程 ${p.title || ''}`,
            'schedule.cancelled': `取消日程 ${p.title || ''}`,
            'environment.location.changed': `位置更新 ${p.label || ''}`,
            'environment.weather.observed': `天气 ${p.label || p.weatherCode || ''}`,
            'environment.updated': `环境更新 ${p.label || ''}`,
            'social.post.created': '发布了一条动态',
            'social.comment.created': '参与了评论',
            'shop.order.placed': `下单 ${p.itemLabel || ''}`,
            'shop.delivery.updated': `收货状态 ${p.itemLabel || ''} ${p.status || ''}`,
            'shop.wishlist.checked': `完成心愿 ${p.itemLabel || ''}`,
            'wallet.transaction.completed': '完成一次钱包交易',
            'music.playback.started': `听歌 ${p.title || ''}`,
            'music.playback.ended': `听完 ${p.title || ''}`,
            'music.together.started': `一起听 ${p.title || ''}`,
            'music.together.completed': '结束了一起听',
            'battery.state.changed': p.charging ? '手机正在充电' : p.levelBand === 'low' ? '手机电量偏低' : '手机电量恢复',
            'pet.interaction.created': '和桌宠互动',
            'call.completed': `结束${p.kind === 'voice' ? '语音' : '视频'}通话`,
            'game.session.completed': `${p.kind || '游戏'} ${p.result || p.outcome || ''}`,
            'game.gesture.sent': '拍了拍对方',
            'airdrop.accepted': '接收了隔空投送',
            'reading.highlight.saved': `保存书摘 ${p.excerpt || ''}`,
            'couple.interaction.created': `情侣空间 ${p.interaction || ''}`,
            'couple.tree.grown': '情侣树长大了一点',
            'call.scheduled': `预约${p.kind === 'video' ? '视频' : '语音'}通话 ${p.start || ''}`,
            'schedule.reschedule.accepted': `确认改期 ${p.title || ''}`
        };
        return clean(descriptions[event.type] || p.title || p.label || '', 220);
    }

    async function collect(chat, day = C().today(C().timezone(chat))) {
        const settings = await B().settings();
        if (!settings.internal) return null;
        const owner = C().owner(chat);
        if (active(owner) !== chat) throw new Error('角色或存档已变化');
        await B().cleanup();
        await B().consumePending(owner, `day-${day}`, async event => {
            if (C().today(C().timezone(chat)) !== day && event.type === 'battery.state.changed') return;
            // Date parts avoid locale-specific separator/order differences.
            const parts = new Intl.DateTimeFormat('en', { timeZone: C().timezone(chat), year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(event.occurredAt));
            const date = ['year', 'month', 'day'].map(name => parts.find(part => part.type === name).value).join('-');
            if (date !== day) return;
            const text = describe(event);
            if (!text) return;
            await updateDay(owner, day, state => {
                if (state.observations.some(item => item.eventId === event.eventId)) return;
                state.observations.push({ eventId: event.eventId, type: event.type, at: event.occurredAt, text,
                    visibility: event.payload.visibility === 'public' ? 'public' : 'private' });
                state.observations = state.observations.slice(-160);
            });
        }, { limit: 500, isCurrent: () => active(owner) === chat });
        return dayState(owner, day);
    }

    function recordOrders(chat, messages, archive = chat.activeArchiveId) {
        const owner = C().owner({ id: chat.id, activeArchiveId: archive });
        for (const message of messages) {
            const match = String(message.content || '').match(/\[[^\[\]]{1,100}为[^\[\]]{1,100}下单了[：:]([^|\]]{1,100})\|([^|\]]{1,60})\|([^\]]{1,600})\]/);
            if (!match || !message.id) continue;
            const at = Number(message.timestamp) || Date.now(), delay = /即时/.test(match[1]) ? 0 : /30分钟/.test(match[1]) ? 1800000 : null;
            B().record(owner, 'shop.order.placed', { orderId: String(message.id), itemLabel: clean(match[3], 120), estimatedAt: delay === null ? '' : new Date(at + delay).toISOString(), status: 'placed' }, 'shop', String(message.id));
        }
    }

    function extractPlans(messages, today) {
        const plans = [];
        for (const message of messages) {
            const text = clean(message.content, 1800);
            if (!text || /(?:不去|取消|别去|不约|不要安排)/.test(text)) continue;
            const dateMatch = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
            const date = dateMatch?.[1] || (/后天/.test(text) ? C().addDays(today, 2) : /明天/.test(text) ? C().addDays(today, 1) : /今天|今晚/.test(text) ? today : '');
            const time = text.match(/(?:下午|晚上|今晚|中午)?\s*([01]?\d|2[0-3])[:：点时]([0-5]\d)?/);
            if (!date || !time || !/(?:一起|约|见|去|开会|上课|通话|打电话|吃|看电影|散步)/.test(text)) continue;
            try { C().date(date); } catch (_) { continue; }
            let hour = Number(time[1]);
            if (/(?:下午|晚上|今晚)/.test(time[0]) && hour < 12) hour += 12;
            const start = `${String(hour).padStart(2, '0')}:${time[2] || '00'}`;
            plans.push({ id: `plan:${message.id}`, messageId: String(message.id), date, time: start,
                endTime: hour < 23 ? `${String(hour + 1).padStart(2, '0')}:${time[2] || '00'}` : '',
                title: clean(text, 100), status: 'pending', source: 'chat' });
        }
        return plans.slice(-3);
    }

    function afterReply(chat, archive, history) {
        if (!B().internalEnabled()) return;
        const end = history.length;
        // Only a local, deferred projection. The reply Promise never waits for it.
        root.setTimeout(async () => {
            try {
                if (!(await B().settings()).internal || chat.activeArchiveId !== archive || chat.history !== history) return;
                const owner = C().owner(chat), day = C().today(C().timezone(chat));
                if (active(owner) !== chat) return;
                const eligible = history.slice(Math.max(0, end - 30), end).filter(message => message.id && ['assistant', 'user'].includes(message.role) && !message.isThinking && !message.isStatusUpdate && !message.isWithdrawn && !message.isContextDisabled);
                const messages = eligible.slice(Math.max(0, eligible.findLastIndex(message => message.role === 'user')));
                if (!messages.length) return;
                recordOrders(chat, messages, archive);
                const plans = extractPlans(messages, day);
                if (plans.length) await updateDay(owner, day, value => {
                    for (const plan of plans) if (!value.proposals.some(item => item.id === plan.id) && !value.dismissed.includes(plan.id)) value.proposals.push(plan);
                    value.proposals = value.proposals.slice(-40);
                });
                await B().publish({ owner, type: 'chat.turn.completed', source: { app: 'chat', recordId: String(messages.at(-1)?.id || '') },
                    dedupeKey: String(messages.at(-1)?.id || ''), payload: { messageId: String(messages.at(-1)?.id || ''), planCandidates: plans } });
            } catch (error) { console.warn('跨 App 聊天计划未保存:', error.message); }
        }, 0);
    }

    function conflicts(owner, plan) {
        return C().events(owner, plan.date).filter(event => event.status === 'planned' &&
            (!event.time || !plan.time || event.time < (plan.endTime || '23:59') && (event.endTime || '23:59') > plan.time));
    }

    const minutes = time => { const [hour, minute] = time.split(':').map(Number); return hour * 60 + minute; };
    const clock = value => `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
    function movable(event, chat) {
        if (event.locked || event.source !== 'ai' || event.repeat !== 'none' || C().isImportant(event) || !event.time) return false;
        const date = C().today(C().timezone(chat));
        const nowTime = new Intl.DateTimeFormat('en-GB', { timeZone: C().timezone(chat), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
        return event.start > date || event.start === date && event.time > nowTime;
    }
    function reschedule(chat, plan) {
        const owner = C().owner(chat), overlap = conflicts(owner, plan);
        if (overlap.some(event => !movable(event, chat))) throw new Error('与手动或锁定、重复或已开始日程冲突，请先调整时间');
        const occupied = C().events(owner, plan.date, C().addDays(plan.date, 7)).filter(item => item.status === 'planned' && !overlap.some(old => old.id === item.id));
        occupied.push({ ...plan, date: plan.date });
        return overlap.map(event => {
            const duration = event.endTime ? minutes(event.endTime) - minutes(event.time) : 60;
            for (let offset = 0; offset < 7; offset++) {
                const date = C().addDays(plan.date, offset);
                for (let start = offset === 0 ? Math.max(480, Math.ceil(minutes(plan.endTime || plan.time) / 30) * 30) : 480; start + duration <= 1320; start += 30) {
                    const time = clock(start), endTime = clock(start + duration);
                    if (occupied.some(item => item.date === date && (!item.time || item.time < endTime && (item.endTime || '23:59') > time))) continue;
                    occupied.push({ date, time, endTime });
                    return { previous: event, date, time, endTime };
                }
            }
            throw new Error('未来7天内没有足够空档，请手动改期');
        });
    }
    async function editPlan(owner, day, id, input, revision) {
        C().date(input.date);
        if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(input.time) || input.endTime && (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(input.endTime) || input.endTime <= input.time)) throw new Error('请填写有效的起止时间');
        const title = clean(input.title, 100); if (!title) throw new Error('请填写安排内容');
        return updateDay(owner, day, value => {
            const plan = value.proposals.find(item => item.id === id && item.status === 'pending');
            if (!plan) throw new Error('候选已处理');
            Object.assign(plan, { date: input.date, time: input.time, endTime: input.endTime || '', title });
        }, revision);
    }
    async function confirmPlan(chat, day, planId, revision, source) {
        if (!(await B().settings()).internal) throw new Error('请先开启 App 内部联动');
        await C().refresh();
        const owner = C().owner(chat), state = await dayState(owner, day);
        if (state.revision !== revision) throw new Error('候选已变化，请重新打开');
        const plan = source?.plan || state.proposals.find(item => item.id === planId && item.status === 'pending');
        if (!plan) throw new Error('这条候选已处理');
        const expected = C().state().revision, eventId = `life:${plan.id}`;
        const moves = C().state().events.some(event => event.id === eventId) ? [] : reschedule(chat, plan);
        await C().mutate(data => {
            if (data.events.some(event => event.id === eventId)) return;
            for (const move of moves) {
                const event = data.events.find(item => item.id === move.previous.id && item.rev === move.previous.rev);
                if (!event) throw new Error('日程已变化，请重试');
                event.status = 'cancelled'; event.rev++;
                const replacement = { ...event, id: `life-move:${plan.id}:${event.id}`, start: move.date, end: move.date, time: move.time, endTime: move.endTime, status: 'planned', rev: 1,
                    note: clean(`由 ${event.start} ${event.time} 改期，原因：${plan.title}`, 2000) };
                data.events.push(replacement);
            }
            data.events.push({ id: eventId, owner, start: plan.date, end: plan.date, title: plan.title, time: plan.time, endTime: plan.endTime || '',
                repeat: 'none', until: '', except: [], location: '', note: '来自已确认的跨 App 候选', color: '#A6C6E3', locked: false, status: 'planned', source: 'ai', rev: 1 });
        }, {
            expected,
            guard: () => active(owner) === chat,
            async inTransaction(table) {
                if (source) return source.commit(table);
                const key = keyFor(owner, day), value = (await table.get(key))?.value;
                const candidate = value?.proposals.find(item => item.id === planId && item.status === 'pending');
                if (!candidate || value.revision !== revision) throw new Error('候选已变化，请重新打开');
                candidate.status = 'accepted'; value.revision++;
                await table.put({ key, value });
            }
        });
        B().record(owner, 'schedule.reschedule.accepted', {
            calendarEventId: eventId, calendarEventIds: moves.map(move => move.previous.id), title: plan.title, start: plan.date
        }, 'life', planId);
        return eventId;
    }

    async function dismissPlan(owner, day, planId, revision) {
        return updateDay(owner, day, value => { value.proposals = value.proposals.filter(item => item.id !== planId); value.dismissed.push(planId); value.dismissed = value.dismissed.slice(-100); }, revision);
    }

    async function writeReview(chat, day, content, revision) {
        const owner = C().owner(chat), archiveId = chat.activeArchiveId;
        const state = await dayState(owner, day);
        if (state.revision !== revision) throw new Error('今日动态已变化，请重新审阅');
        if (state.journalId) return state.journalId;
        const text = String(content || '').trim();
        if (!text || text.length > 12000) throw new Error('小结内容须在1至12000字内');
        const id = `life-review:${owner}:${day}`;
        if (active(owner) !== chat || chat.activeArchiveId !== archiveId) throw new Error('角色或存档已变化');
        const journal = { id, title: `${day} · 今日小结`, content: text, createdAt: Date.now(), isFavorited: false,
            source: 'life-day-review', lifeDayReview: { owner, date: day, sourceEventIds: state.observations.map(item => item.eventId), confirmedAt: Date.now() } };
        const persisted = await root.dexieDB.characters?.get(chat.id);
        if (persisted?.memoryJournals?.some(item => item.id === id)) {
            await updateDay(owner, day, value => { value.journalId = id; });
            return id;
        }
        if (!(chat.memoryJournals || []).some(item => item.id === id)) {
            const previous = chat.memoryJournals;
            try {
                if (typeof saveGeneratedJournal === 'function') {
                    await saveGeneratedJournal({ chat, chatId: chat.id, chatType: 'private', archiveId, history: chat.history, journals: previous }, journal);
                } else {
                    chat.memoryJournals = [...(previous || []), journal];
                    await saveData();
                }
            }
            catch (error) { if (chat.activeArchiveId === archiveId) chat.memoryJournals = previous; throw error; }
        }
        await updateDay(owner, day, value => { value.journalId = id; });
        return id;
    }

    let reviewQueue = Promise.resolve();
    function confirmReview(chat, day, content, revision) {
        const run = () => writeReview(chat, day, content, revision);
        const task = reviewQueue.catch(() => {}).then(() => root.navigator?.locks?.request
            ? root.navigator.locks.request(`uvu-life-review:${C().owner(chat)}:${day}`, run) : run());
        reviewQueue = task;
        return task;
    }
    root.UvULife = { dayState, updateDay, collect, describe, extractPlans, afterReply, conflicts, confirmPlan, dismissPlan, confirmReview, recordOrders, editPlan, reschedule, clean };
    C().lifeDay = dayState;
})(window);
