// The only online consumers are explicitly scoped private requests and opted-in calls.
(() => {
    'use strict';
    const app = globalThis.OaoOffline;
    const { binding, store } = app;
    const journalViews = new WeakMap();
    const stamp = value => new Date(value).toLocaleString('zh-CN', {
        month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
    });
    const symbols = text => Array.from(text).length;
    const key = text => String(text || '').toLowerCase().replace(/[\s，。！？、,.!?「」“”*]/gu, '');
    const blocked = /[<>]|```|【动态插入|\[(?:system|系统|角色|旁白)[:：]|(?:内心|心想|心里|暗想|腹诽|独白|心声|心底|默想|脑海|没说出口|想象中|梦境|幕后|秘密|作者注|旁白隐情|无人知道|无人察觉|没有人知道|对方不知道|偷偷想|ooc\b)/iu;

    const unspoken = /心理活动|心理描写|脑内|心中(?:暗|默|想|念)|暗自(?:想|念)|(?:没(?:有)?|未曾?|并未)(?:把|将)?[^。！？\n]{0,140}(?:说出|说出口|告诉对方|开口)|咽(?:了)?回去/u;
    const phoneAction = /\[[^\[\]\n]*(?:[:：]|转账|礼物|代付|撤回|红包|动态|日程|拍一拍|通话)[^\[\]\n]*\]/u;
    function shareable(text) {
        return typeof text === 'string' && text.trim() && !blocked.test(text) && !unspoken.test(text) && !phoneAction.test(text) &&
            !(typeof characterMemoSecret === 'function' && characterMemoSecret(text));
    }

    // Keep whole clauses, including negation, tense and the speaker. Do not infer a
    // change in relationship, actual arrival or a location from a plan or a UI switch.
    function stripMarkup(text) {
        return text.replace(/<(status|thinking|think|details|script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
            .replace(/```[\s\S]*?```/g, '').trim();
    }

    function observable(v) {
        if (v.excluded) return '';
        const plain = stripMarkup(v.text);
        return shareable(plain) ? plain : '';
    }

    // Preserve the action next to a closing line. Quotation marks alone cannot
    // establish who spoke, whether they spoke, or what happened just before it.
    function closingLines(text) {
        const sentences = [];
        let start = 0, closing = '';
        for (let i = 0; i < text.length; i++) {
            const ch = text[i];
            if (closing) {
                if (ch !== closing) continue;
                closing = '';
                if (!/[。！？!?]/u.test(text[i - 1])) continue;
            } else if (ch === '「' || ch === '“') {
                closing = ch === '「' ? '」' : '”';
                continue;
            } else if (!/[。！？!?\n]/u.test(ch)) continue;
            const sentence = text.slice(start, i + 1).trim();
            if (sentence) sentences.push(sentence);
            start = i + 1;
        }
        if (closing) return '';
        const tail = text.slice(start).trim();
        if (tail) sentences.push(tail);
        const pair = sentences.slice(-2).join('\n');
        if (symbols(pair) <= 200) return pair;
        const last = sentences.at(-1) || '';
        return symbols(last) <= 200 ? last : '';
    }

    function excerpt(v) {
        if (v.excluded) return '';
        if (v.shared != null) return shareable(v.shared) && stripMarkup(v.text).includes(v.shared) ? v.shared : '';
        const plain = observable(v);
        if (!shareable(plain)) return '';
        if (symbols(plain) <= 200) return plain;
        // A quotation can be a thought or a line that was never spoken. Dropping
        // the surrounding negation would turn it into a false memory.
        if (/假想|假设|想象|如果|梦见|没(?:有)?说|未曾说|并非|本想|差点|险些|欲言又止/u.test(plain)) return '';
        return closingLines(plain);
    }

    function pack(items, limit, occupied = '') {
        const rows = [], ignored = [];
        const seen = new Set();
        const existing = key(occupied);
        let remaining = Math.min(400, limit);
        for (const item of items.slice().reverse()) {
            const identity = key(item.text);
            const source = JSON.stringify([item.speaker,identity]);
            if (!identity || seen.has(source) || identity.length >= 4 && existing.includes(identity)) {
                ignored.push('重复来源');
                continue;
            }
            const size = symbols(item.line) + (rows.length ? 1 : 0);
            if (size > remaining) { ignored.push('预算不足'); continue; }
            remaining -= size;
            rows.unshift(item);
            seen.add(source);
        }
        const text = rows.map(item => item.line).join('\n');
        return { text, rows, chars: symbols(text), reason: [...new Set(ignored)].join('、') || (text ? '' : '暂无可见原句') };
    }

    function phoneItems(story, member, chat) {
        const limit = Math.min(16, Math.max(0, Number(chat.maxMemory ?? 20)));
        if (!limit) return [];
        const cutoff = member.phoneCutoff;
        const history = (chat.history || []).filter(m => !cutoff || Number(m.timestamp) <= cutoff ||
            member.phoneResume && Number(m.timestamp) > member.phoneResume);
        const eligible = history.slice(-limit).filter(m =>
            typeof characterMemoMessageAllowed === 'function' && characterMemoMessageAllowed(chat, m) &&
            (!m.type || m.type === 'text') && !m.scene && !m.sharedLink && !m.quote && !m.isMemory &&
            !m.parts?.some(p => p.type !== 'text') && Number.isFinite(Number(m.timestamp)) &&
            !member.omitMessages?.includes(m.id));
        return eligible.flatMap(m => {
            const text = memoryMessageBody(m);
            if (!shareable(text) || /^\[.+\]$/s.test(text)) return [];
            const speaker = m.role === 'user' ? member.player.name : chat.realName;
            return [{ id: m.id, speaker: m.role, time: Number(m.timestamp), text, line: `${stamp(Number(m.timestamp))} ${speaker}：${text}` }];
        });
    }

    // Keep a reference to the exact approved text. Edits, un-favoriting and
    // permission changes are evaluated against the same archive on every read.
    function favorites(member, chat) {
        if (binding.reason(member,chat) || typeof getContextMemoryJournals !== 'function') return [];
        return getContextMemoryJournals(chat).flatMap(journal => {
            const text = typeof journal.content === 'string' ? journal.content.trim() : '';
            const title = String(journal.title || '共同回忆');
            const line = '收藏 · ' + title + '：' + text;
            const time = Number(journal.createdAt);
            if (member.phoneCutoff && !(time <= member.phoneCutoff || member.phoneResume && time > member.phoneResume)) return [];
            if (!journal.id || !text || !shareable(line) || !characterMemoPrivacyAllowed(chat,line)) return [];
            const id = JSON.stringify([journal.id,characterMemoHash(line)]);
            return [{ id, line, text, favorite:true }];
        });
    }

    function fromPhone(story, member, chat) {
        const issue = binding.reason(member, chat);
        if (issue) return { text: '', rows: [], reason: issue };
        const items = phoneItems(story, member, chat);
        const request = storyItems(story,member).findLast(row => /(?:到了|到家|抵达).{0,8}(?:告诉|说|联系|报|发)/u.test(row.text));
        if (request) {
            const reply = items.find(row => row.time > request.time && /^(?:我)?(?:到啦|到了|到家了|已到家|平安到家)[。啦！!~～\s]*$/.test(row.text) &&
                chat.history.some(m => m.id === row.id && m.role === 'user'));
            if (reply) reply.line += '（已回应报平安的叮嘱）';
        }
        const selected = new Set(member.phoneJournals);
        const memories = selected.size ? favorites(member,chat).filter(row => selected.has(row.id)) : [];
        const result = pack([...memories, ...items], 380);
        if (result.text) {
            const title = result.rows.some(row => row.favorite) ? '所选收藏与近期私聊' : '近期私聊（按时间先后）';
            result.text = title + '\n' + result.text;
            result.chars = symbols(result.text);
        }
        return result;
    }

    function storyItems(story, member) {
        const items = [];
        const owner = binding.findChat(member);
        for (const [index, floor] of story.floors.entries()) {
            const v = floor.versions[floor.selected];
            if (member.shareOpenings === false && (floor.opening || v.greeting)) continue;
            if (floor.hidden || !v.audience.includes(member.id) || member.omitVersions?.includes(v.id)) continue;
            const text = excerpt({ ...v, shared: member.excerpts?.[v.id] });
            if (!text || owner && typeof characterMemoPrivacyAllowed === 'function' && !characterMemoPrivacyAllowed(owner,text)) continue;
            const actor = story.members.find(m => m.id === v.author);
            const speaker = v.role === 'user' ? member.player.name || '玩家' :
                v.role === 'narrator' ? '现场' : actor ? binding.memberLabel(story,actor,member) : '在场角色';
            const time = v.anchor || stamp(v.eventAt ?? v.time);
            items.push({ id: v.id, speaker: v.author || v.role, floorId: floor.id, index, version: floor.selected + 1, time: v.eventAt ?? v.time, text,
                line: `${time} ${speaker}：${text}` });
        }
        return items;
    }

    function fromStory(story, member, chat, occupied = '', budget = 400, callTopic) {
        const issue = binding.reason(member, chat);
        if (issue) return { text: '', rows: [], reason: issue };
        const items = storyItems(story, member);
        const latest = items.at(-1);
        const later = (chat.history || []).slice(-25).filter(m => m.timestamp > latest?.time &&
            !m.isWithdrawn && !m.isContextDisabled && !m.isThinking && !m.isHidden);
        const last = later.at(-1);
        const distance = later.length + (callTopic?.count || 0);
        let query = callTopic?.query || '';
        if (!callTopic && last?.role === 'user' && typeof characterMemoMessageAllowed === 'function' &&
            characterMemoMessageAllowed(chat,last) && !member.omitMessages?.includes(last.id)) {
            query = key(memoryMessageBody(last));
        }
        // After the first exchange a match may bring back the relevant lines,
        // not the entire tail of a different scene. Older events need a review.
        const recent = distance <= 2;
        const tail = items.slice(-8);
        const terms = Array.from(query).slice(0,100);
        let pool = recent ? tail : tail.filter(item => {
            const content = key(item.text);
            return terms.some((ch,i) => i && content.includes(terms[i-1] + ch));
        });
        if (app.review) pool = app.review.supplement(story, member, pool, query, items, occupied);
        const brief = !pool.length && distance < 10;
        if (brief) pool = tail.slice(-1);
        const title = member.contact === 'past' ? '回忆中的见面' :
            together(member,chat) ? '线下经历 · 仍在同场' :
            member.contact === 'apart' ? '线下经历 · 已分别' :
            member.contact === 'remote' || chat.environmentProfile?.remoteEnabled ? '过往见面 · 目前异地' : '此前的线下经历';
        const result = pack(pool, Math.min(brief ? 140 : 400, budget) - symbols(title) - 10, occupied);
        if (!pool.length && items.length) result.reason = '近期话题已变化';
        if (!items.length && story.floors.length) result.reason = '缺少可见片段，请选原句';
        if (result.text) result.journal = { title, content: result.text };
        return result;
    }

    const changes = new Map();
    const contacts = new Map();
    function getMarker(name, map) {
        try { return localStorage.getItem(name) || map.get(name); }
        catch { return map.get(name); }
    }
    function setMarker(name, value, map) {
        map.set(name, value);
        try { localStorage.setItem(name, value); } catch { /* per-window fallback */ }
    }
    const restoreKey = 'oao-offline-restored';
    function revision(chat) {
        return (getMarker(restoreKey, changes) || '') + '/' + (getMarker('oao-offline-rev:' + binding.target(chat), changes) || '');
    }
    function restored() {
        setMarker(restoreKey, store.id(), changes);
    }

    function privacySaved(id, activeArchiveId, before, after) {
        const owner = { id, activeArchiveId };
        if (!store.maybe(owner) || !binding.privacyOutdated({ characterMemos: before }, { characterMemos: after })) return;
        // Invalidate an in-flight response even in a tab that still has the old
        // character in memory. The marker contains no topic or message text.
        setMarker('oao-offline-rev:' + binding.target(owner), store.id(), changes);
    }

    function together(member, chat) {
        return member?.linked === true && member.present && member.contact === 'together' &&
            !binding.reason(member, chat) && (!chat.environmentProfile?.remoteEnabled || member.remoteConfirmed === true);
    }

    function changed(before, after) {
        const keys = new Set([...(before?.targets || []), ...(after?.targets || [])]);
        for (const key of keys) {
            const find = story => story?.members.find(m => JSON.stringify([m.id, m.archiveId]) === key);
            const prior = find(before), current = find(after);
            const chat = binding.findChat(current || prior);
            const here = together(current,chat);
            if (here !== together(prior,chat)) {
                setMarker('oao-offline-contact:' + key, here ? 'together' : String(Date.now()), contacts);
            }
            setMarker('oao-offline-rev:' + key, store.id(), changes);
        }
    }

    // Only a meeting transition or a restore should invalidate a pending
    // proactive reply. Ordinary edits to a story have no bearing on that turn.
    function scheduleRevision(chat) {
        if (!store.maybe(chat)) return '';
        const contact = getMarker('oao-offline-contact:' + binding.target(chat), contacts);
        return (getMarker(restoreKey, changes) || '') + (contact || '');
    }

    function resumedRecently(chat, interval, now) {
        const time = Number(getMarker('oao-offline-contact:' + binding.target(chat), contacts));
        return time > 0 && now >= time && now - time < interval;
    }

    async function pause(chat) {
        const archive = chat.activeArchiveId, history = chat.history;
        try {
            const story = await store.linked(chat);
            if (chat.activeArchiveId !== archive || chat.history !== history || !db.characters.includes(chat)) return true;
            return !!together(story?.members.find(m => m.id === chat.id), chat);
        } catch { return true; }
    }

    async function capture(chat, channel = 'private') {
        if (channel !== 'private' && channel !== 'call' || !db.characters.includes(chat)) return null;
        const archive = chat.activeArchiveId, history = chat.history;
        const rev = revision(chat);
        try {
            const story = await store.linked(chat);
            const member = story?.members.find(m => m.id === chat.id);
            if (!member || binding.reason(member, chat) || channel === 'call' && !member.calls) return null;
            const saved = await binding.savedChat(member);
            if (binding.reason(member, saved) || binding.reason(member, chat)) return null;
            if (channel === 'call' && globalThis.UvUScene?.enabled?.(chat,'private')) return null;
            if (archive !== chat.activeArchiveId || history !== chat.history || rev !== revision(chat)) return null;
            const privacyOutdated = binding.privacyOutdated(chat, saved);
            const excluded = characterMemoSettings(chat).excludedTopics;
            return { story, member, archive, history, rev, channel, chat, privacyOutdated, excluded };
        } catch { return null; }
    }

    function bridgeReason(mode) {
        if (!mode || mode.mode === 'online' || mode.mode === 'phone' && !mode.sceneId) return '';
        if (mode.mode === 'offline' || mode.mode === 'phone') return '该存档正在进行外部酒馆剧情';
        return '暂时无法核实酒馆状态，请检查连接后重试';
    }

    async function checkBridge(member, signal) {
        const bridge = globalThis.UvUStoryBridge;
        if (!member?.linked || bridge?.isEnabled?.() === false || !bridge?.isConnected?.()) return '';
        const chat = binding.findChat(member);
        // The relay resolves the current phone archive. An inactive archive has its own story.
        if (!db.characters.includes(chat) || binding.reason(member,chat)) return '';
        try {
            const mode = await bridge.getMode(chat.id,{signal,timeoutMs:5000});
            if (binding.reason(member,chat)) return '角色或存档已变更';
            return bridgeReason(mode || {});
        } catch {
            return signal?.aborted ? '已停止生成' : bridgeReason({});
        }
    }

    // Only the player's current turn can recall an older story during a call.
    // A long call can change topic even when the private history stands still.
    function currentCallTopic(chat, context) {
        const messages = context.slice(-10).filter(m => ['voice','visual'].includes(m.type) &&
            !m.isWithdrawn && !m.isContextDisabled && !m.isHidden && !m.isThinking);
        const start = messages.findLastIndex(m => m.role !== 'user') + 1;
        const question = messages.slice(start).map(m => m.content)
            .filter(text => shareable(text) && characterMemoPrivacyAllowed(chat,text)).join(' ');
        return { count: messages.length, query: key(question) };
    }

    async function call(chat, signal, context = []) {
        const ticket = await capture(chat,'call');
        if (!ticket || signal?.aborted) return { reason:'本档通话未授权或当前模式暂停互通' };
        const reason = await checkBridge(ticket.member, signal);
        if (reason) return { reason };
        if (!current(ticket)) return { reason:'绑定或来源已变更' };
        ticket.callTopic = currentCallTopic(chat, context);
        return { ticket };
    }

    function current(ticket) {
        if (!ticket) return true;
        const { member, chat, rev, archive, history } = ticket;
        return chat.activeArchiveId === archive && chat.history === history && rev === revision(chat) &&
            db.characters.includes(chat) && !binding.reason(member, chat) &&
            characterMemoSettings(chat).excludedTopics.every(topic => ticket.excluded.includes(topic));
    }

    // Capture favorites while the request's source permissions and vector
    // exclusions are in scope. Existing selectors see their usual T.T input.
    function baseView(ticket) {
        const copy = { ...ticket.chat, exclusivePromptVersion: 'tt' };
        journalViews.set(copy, getContextMemoryJournals(ticket.chat));
        return copy;
    }

    function project(ticket, occupied = '', budget = 400, copy = baseView(ticket)) {
        const { member, chat, story } = ticket;
        const journals = journalViews.get(copy);
        const existing = journals.map(j => j.content).join('\n') + '\n' + occupied;
        const bridge = ticket.privacyOutdated
            ? { rows: [], text: '', chars: 0, reason: '隐私设置已更新，请刷新后重试' }
            : fromStory(story, member, chat, existing, budget, ticket.callTopic);
        ticket.bridge = bridge;
        if (bridge.journal) journalViews.set(copy, [...journals, bridge.journal]);
        return copy;
    }

    function diagnostic(ticket) {
        const bridge = ticket?.bridge;
        if (!bridge) return null;
        const rows = bridge.rows.map(row => ({ index: row.index, version: row.version, time: row.time }));
        return { storyId: ticket.story.id, rows, reason: bridge.reason || '', fragment: bridge.text };
    }

    async function recordUse(ticket) {
        if (!current(ticket) || !ticket.bridge?.rows.length) return;
        try {
            const table = dexieDB.offlineStories;
            await dexieDB.transaction('rw', table, async () => {
                const story = await table.get(ticket.story.id);
                if (!story || !current(ticket)) return;
                const ids = new Set(story.used || []);
                for (const row of ticket.bridge.rows) {
                    for (const source of row.sourceIds || [row.id]) ids.add(source);
                }
                await table.update(story.id, { used: [...ids] });
            });
        } catch { /* A failed consumption marker cannot invalidate a delivered phone reply. */ }
    }

    app.continuity = {
        recordUse, safe:shareable, call, bridgeReason, checkBridge, restored, privacySaved,
        fromPhone, fromStory, observable, excerpt, storyItems, phoneItems, favorites, capture, current, baseView, project, diagnostic,
        journals: chat => journalViews.get(chat), changed, together, resumedRecently, pause, scheduleRevision
    };
})();
