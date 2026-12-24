// Rebuildable, in-memory evidence only. Never serialise an event into a backup,
// a diary, a memo, the embedding service or another conversation.
(function (root) {
    'use strict';
    const caches = new WeakMap();
    const terminal = new Set(['completed', 'cancelled', 'denied', 'corrected']);
    const planning = new Set(['wish', 'plan', 'agreed', 'progress', 'pending', 'rescheduled']);
    const follow = new Set(['progress', 'pending', 'rescheduled', ...terminal]);
    const day = stamp => {
        if (!Number.isFinite(stamp) || stamp <= 0) return '';
        const d = new Date(stamp);
        return Number.isFinite(d.getTime()) ? [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'),
            String(d.getDate()).padStart(2, '0')].join('-') : '';
    };

    function eventDate(text, stamp) {
        // A relative expression belongs to the message, never to the day it was indexed.
        if (!stamp && !/\d{4}[-/.年]/.test(text)) return '';
        const when = VectorMemoryTools.resolveDateQuery(text, new Date(stamp));
        if (when?.kind === 'date') return when.start;
        if (when?.kind !== 'month-day') return '';
        const year = new Date(stamp).getFullYear() + (/明年/.test(text) ? 1 : /去年/.test(text) ? -1 : 0);
        const d = new Date(year, when.month - 1, when.day);
        return d.getDate() === when.day ? day(d.getTime()) : '';
    }
    function slot(text) {
        if (/(?:住在|住哪|居住|住址|家在|搬到|现居|搬去|搬家|住的地方)/.test(text)) return '主居住地';
        const pet = text.match(/(猫|狗|兔|鸟)(?:咪|狗|子)?[^，。！？]{0,6}(?:取名|名字|起名|叫)/);
        if (pet) return '宠物名:' + pet[1];
        if (/(?:叫我(?!去|来|做)|称呼|我的名字|我叫什么|我的昵称|我叫(?!了|做?什么人))/.test(text)) return '当前称呼';
        return '';
    }
    function subject(text, speaker) {
        const other = text.match(/(?:^|[，,:：\s]|我(?:的)?|你(?:的)?)(朋友|室友|同事|同学|姐姐|哥哥|妹妹|弟弟|妈妈|爸爸|家人|闺蜜|同桌)/);
        if (other) return 'third:' + other[1];
        if (/^(?:听说|据说|[他她]们?|别人)|[“「『]|转述|[他她]说/.test(text)) return 'reported';
        const named = text.match(/^(?:昨天|今天|前天|明天|上次)?([小阿老][\p{Script=Han}]{1,2}?)(?=昨天|今天|前天|明天|上次|去了|去过|说过|说[，：]|计划|决定|参加|订了|买了|看了|想去|住在)/u);
        if (named) return 'third:' + named[1];
        if (/(?:我们|咱们|我俩|我和你|我跟你|你和我|咱俩)/.test(text)) return 'both';
        if (/^(?:其实|原来|昨天|今天|明天|之前|现在|上次)?你/.test(text)) return speaker === 'user' ? 'char' : 'user';
        return speaker;
    }
    function status(text) {
        if (/(?:假设|假如|如果|要是|假装|梦到|梦见|做梦|开玩笑|脑补|想象|说着玩|万一)/.test(text)) return 'hypothesis';
        if (/[?？]|(?:吗|么|没呢|了没|没有呢|呢)[。！!]*$|什么名字|叫什么|哪里|哪儿|住哪|哪天|哪一年|什么时候|几次|怎么说|怎么回事|怎么样|有没有|还记不记得|是否|是不是|谁说/.test(text)) return 'question';
        if (memoryUncertainStatement(text)) return 'uncertain';
        if (/(?:没有|别|没|不|不要|并未|不用|不想|不打算|暂不|不必|不能)(?:取消|改期|推迟)|取消不了/.test(text)) return 'stated';
        if (/想取消|打算取消|考虑取消|想改期/.test(text)) return 'wish';
        if (/取消|不去了|没去成|没成行|作废|爽约|没能去|不做了|不算数|不去啦|算了吧/.test(text)) return 'cancelled';
        if (/改期|改到|推迟|延期|另约|重新约/.test(text)) return 'rescheduled';
        if (/更正|说错|记错|改成|改为|不是.+[，,]?而是|其实是/.test(text)) return 'corrected';
        if (/还没|暂未|尚未|还未/.test(text)) return 'pending';
        if (/没去|没有去|并未|从没|没看|没吃|未曾|从未|没买|并没有|未完成|不再|并不是|不喜欢|不想去|没发生|不住|别叫我|已离开/.test(text)) return 'denied';
        if (/希望|好想|真想|愿望|想去|想搬|想和|想跟|就好了/.test(text)) return 'wish';
        if (/约好|约定|说好了|答应|就这么定/.test(text) && !/(?:兑现|履行|完成)了/.test(text)) return 'agreed';
        if (/计划|打算|准备|明天|后天|下周|下星期|下次|改天|将要|等会|一起.{1,32}吧/.test(text)) return 'plan';
        if (/买好.{0,3}票|票.{0,6}(?:买|订|取)好|订了票|买了票|出发了|正在|在路上|进行中|预告片|片花|排片|攻略/.test(text)) return 'progress';
        if (/以前|曾经|之前|回忆|记得|当时|那时候|那年|当年/.test(text)) return 'recalled';
        if (/去了|去过|去[^，。！？]{1,16}了|回来[啦了]|看[了过]|看完|见面了|吃[了过]|完成了|兑现了|做完|如约|参加了|到达了|搬到|搬去|住进/.test(text)) return 'completed';
        return 'stated';
    }

    // Drop discourse words rather than treating shared phrases like "那天我们" as subjects.
    function topic(text, dictionary) {
        const cleaned = dictionary.process(text.normalize('NFKC')).replace(/(?:叫什[么麼](?:名字)?|到底|后来呢|怎么回事|说的是|给我|告诉我|记得吗|是不是|还记得|什么时候|哪一天|什么地方|这件事|怎么说|最后呢|上个星期|几月几日|第几次|哪天|[0-9]{1,2}月[0-9]{1,2}[日号]?)/gu, ' ').replace(
            /\d{4}-\d{1,2}-\d{1,2}|\d{1,2}月\d{1,2}[日号]?|(?:本|这|上|下下?)?(?:周|星期)[一二三四五六日天末]|(?:大?前|昨|今|明|后|那|当)天|那次|这次|上次|每次|后来|最后|结果|原来|原话|原文|那句话|当时|以前|过去|之前|曾经|现在|目前|记不记得|还记得|记得|记错|说过|说的|说了|提过|到底|有没有|是否|哪里|哪儿|为什么|怎么样|怎么|什么|多少|几次|发生|事情|那件事|那件|具体|最终|已经|刚刚|真的|其实|之后|一起|用户|角色|我们|咱们|我俩|双方|他们|想要|希望|打算|计划|约好|约定|取消|改期|推迟|不去了|没去成|去过|去了|去看|叫做|还没|完成了|看完了|你说|我说|[我你了呢吗吧呀啊的和与还在去]/gu, ' ');
        return dictionary.terms(cleaned).filter(word => !/^\d+$/.test(word));
    }
    function parse(text, speaker, stamp, dictionary) {
        const parts = [];
        // Keep a verbatim span; a neighbouring denial is never truncated into an assertion.
        for (const match of text.matchAll(/[^。！？!?；;\n]+[。！？!?；;]*/gu)) {
            const quote = match[0].trim();
            if (quote.length < 2) continue;
            let state = status(quote);
            const eventDay = eventDate(quote, stamp);
            if (state === 'stated' && eventDay && stamp && eventDay > day(stamp)) state = 'plan';
            parts.push({ quote, offset: match.index + match[0].indexOf(quote), speaker, actor: subject(quote, speaker),
                state, slot: slot(quote), terms: topic(quote, dictionary), eventDay });
        }
        return parts;
    }
    function scope(chat, type) {
        return autoMemoryFingerprint([type, chat.id, chat.activeArchiveId || 'default', chat.myName, chat.myPersona,
            type === 'group' ? [chat.me?.persona, chat.members?.map(member => member.id)] : null]);
    }
    function plainMessage(chat, message, type, excluded) {
        if (!characterMemoEligible(message) || excluded.has(message.id) || message.scene || message.forwardedChat ||
            message.image || message.audio || message.file || message.attachments?.length || message.imageDescription || message.audioTranscript ||
            message.sharedLink || message.quote || message.isSystem || message.type && message.type !== 'text' ||
            message.parts && (!Array.isArray(message.parts) || message.parts.some(part => part?.type !== 'text')) ||
            type === 'group' && message.role === 'assistant' && !chat.members?.some(m => m.id === message.senderId)) return false;
        return !/^\s*\[(?:system|系统)[：:]/i.test(message.content) && characterMemoPrivacyAllowed(chat, message.content);
    }

    // Each cached parse is scoped by the owning history and source revision. Discard
    // deleted entries on every pass; revisions are based on the original message.
    function* parseSteps(chat, type, history, settings, dictionary, blocked, known, warmOnly) {
        const signature = autoMemoryFingerprint([scope(chat, type), settings.vectorBodyTags, settings.vectorExcludeTags,
            settings.vectorVocabularyEnabled, settings.vectorAliases, settings.vectorWorkTerms]);
        const prior = caches.get(chat.history);
        const cached = prior?.signature === signature ? prior.entries : null;
        const entries = new Map(), rows = [], seen = new Set();
        let reused = 0;
        for (const m of history) {
            if (m && seen.has(m.id)) blocked.add(m.id);
            if (m?.id) seen.add(m.id);
        }
        for (let i = 0; i < history.length; i++) {
            if (warmOnly && i && i % 96 === 0) yield;
            const m = history[i];
            if (!plainMessage(chat, m, type, blocked)) continue;
            const stamp = memoryCommitmentTimestamp(m.timestamp) || 0;
            const speaker = m.role === 'user' ? 'user' : type === 'group' ? 'member:' + m.senderId : 'char';
            const old = cached?.get(m.id);
            let record;
            if (old && old.content === m.content && old.stamp === stamp && old.speaker === speaker &&
                old.parts === m.parts && old.partText === m.parts?.[0]?.text && old.partCount === m.parts?.length &&
                (!m.parts || m.parts.length <= 1)) {
                record = old;
                reused++;
            } else {
                const body = VectorMemoryTools.clean(memoryMessageBody(m), settings).text.trim();
                if (!body || body.length > 12000 || /<(?:thinking|analysis|script|style)\b/i.test(body)) continue;
                record = { content: m.content, stamp, speaker, parts: m.parts, partText: m.parts?.[0]?.text,
                    partCount: m.parts?.length, revision: autoMemoryMessageHash(m), partsParsed: parse(body, speaker, stamp, dictionary) };
            }
            entries.set(m.id, record);
            if (warmOnly) continue;
            for (const part of record.partsParsed) rows.push({ ...part, id: 'message:' + m.id + ':' + part.offset,
                source: 'message', messageIds: [m.id], verbatim: m.content.includes(part.quote),
                floor: i + 1, recordedAt: stamp, revision: record.revision,
                knowledge: known.get(m.id) || '', day: day(stamp) });
        }
        caches.set(chat.history, { signature, entries });
        return { rows, entries, reused };
    }

    // Parse cold histories in short batches before the final permission read.
    // The final pass still resolves visibility, source IDs and versions live.
    async function warm(chat, type, history, current) {
        if (history.length < 512 || caches.get(chat.history)?.entries.size >= history.length - 96) return;
        const settings = getAutoMemorySettings(chat);
        if (settings.eventRecallMode === 'off') return;
        const owner = chat.history, identity = scope(chat, type);
        const blocked = new Set(), known = new Map();
        knowledgeScope(chat, type, day(Date.now()), blocked, known);
        blockPrivateMemos(chat, type === 'private' ? characterMemoRecords(chat) : [], blocked);
        const steps = parseSteps(chat, type, history, settings, VectorMemoryTools.vocabularyFor(settings), blocked, known, true);
        while (current() && chat.history === owner && scope(chat, type) === identity && !steps.next().done) {
            if (root.scheduler?.yield) await root.scheduler.yield();
            else await new Promise(resolve => setTimeout(resolve, 0));
        }
    }

    // Relate statements only when there is an unambiguous continuing activity.
    // A fresh proposal starts a new occurrence, even for exactly the same words.
    function connect(rows) {
        const chains = [], byTopic = new Map(), recent = [], slots = new Map();
        const attach = (chain, row) => {
            chain.nodes.push(row);
            chain.last = row;
            chain.state = row.state;
            for (const term of row.terms) {
                chain.terms.add(term);
                if (!byTopic.has(term)) byTopic.set(term, []);
                const list = byTopic.get(term);
                if (!list.includes(chain)) list.push(chain);
                if (list.length > 8) list.shift();
            }
        };
        for (const row of rows) {
            if (row.state === 'question') continue;
            const stated = row.speaker === row.actor && ['stated', 'completed', 'corrected', 'denied'].includes(row.state);
            if (row.slot && stated && row.speaker === 'user' && !/住过|曾住|暂住|想搬|过去|打算|别叫我|不要叫我|叫我去|叫我做|旅游|酒店/.test(row.quote)) {
                const previous = !row.slot.startsWith('宠物名:') || row.state === 'corrected' ? slots.get(row.slot) : null;
                if (previous && previous.id !== row.id) {
                    previous.validUntil = row.eventDay || row.day;
                    previous.successor = row.id;
                    row.previous = previous.id;
                }
                row.validFrom = row.eventDay || row.day;
                slots.set(row.slot, row);
            }
            let match = null;
            const speakerCanAttach = chain => chain.first.speaker === row.speaker &&
                (chain.first.actor === row.actor || chain.first.actor === 'both' && row.actor === row.speaker ||
                    row.actor === 'both' && chain.first.actor === row.speaker);
            if (follow.has(row.state) && !row.slot) {
                const scores = new Map();
                for (const term of row.terms) for (const chain of byTopic.get(term) || []) {
                    if (!speakerCanAttach(chain) || !planning.has(chain.state) && row.state !== 'corrected' ||
                        ['uncertain', 'hypothesis', 'recalled'].includes(chain.first.state)) continue;
                    if (row.state === 'completed' && chain.last.eventDay && row.eventDay && chain.last.eventDay !== row.eventDay) continue;
                    if (row.state === 'completed' && row.day && chain.last.eventDay && row.day < chain.last.eventDay &&
                        !/提前|如约/.test(row.quote)) continue;
                    if (chain.first.state === 'wish' && row.state !== 'corrected') continue;
                    scores.set(chain, (scores.get(chain) || 0) + term.length);
                }
                const best = [...scores].sort((a, b) => b[1] - a[1]);
                if (best.length && best[0][1] !== best[1]?.[1]) match = best[0][0];
                // "票买好了" or "那次取消了" has no subject. Never apply it
                // to two open plans, to another speaker or to a distant topic.
                if (!match && !best.length && /^(?:[那这]次|后来|还是|我们|我|先|临时|最终|就|行程|计划|票|门票|车票|已经|都|[，,\s])*(?:取消|改期|不去|买好|订好|推迟|没去成|没成行)(?:了|啦|吧|[。！!\s])*$/.test(row.quote)) {
                    const possible = recent.filter(chain => planning.has(chain.state) && speakerCanAttach(chain) &&
                        row.floor - chain.last.floor <= 4 && chain.first.state !== 'wish');
                    if (possible.length === 1) match = possible[0];
                }
            }
            if (!match) {
                match = { id: row.id, first: row, nodes: [], terms: new Set() };
                chains.push(match);
            }
            attach(match, row);
            if (planning.has(match.state) && !recent.includes(match)) {
                recent.push(match);
                if (recent.length > 8) recent.shift();
            }
        }
        return chains;
    }

    function knowledgeScope(chat, type, today, blocked, known) {
        const skipped = { knowledge: 0, invalid: 0 };
        if (type !== 'private' || !chat.memoryContinuity?.length) return skipped;
        const api = root.UvUMemoryContinuity;
        const preview = api?.rolePreview(chat, type);
        // Fail closed for bad metadata; the editor's note remains private even
        // for valid rows. Only the linked original message is eligible.
        if (preview?.status !== 'ready') {
            for (const row of Array.isArray(chat.memoryContinuity) ? chat.memoryContinuity : [])
                for (const ref of Array.isArray(row?.sourceRefs) ? row.sourceRefs : []) blocked.add(ref?.messageId);
            skipped.invalid++;
            return skipped;
        }
        const permitted = new Set(preview.items.map(item => item.id));
        for (const row of chat.memoryContinuity) {
            const id = row.sourceRefs[0]?.messageId;
            if (!permitted.has(row.id) || row.effectiveAt && row.effectiveAt > today) {
                if (id) blocked.add(id);
                skipped.knowledge++;
            } else if (id) known.set(id, row.knowledgeState);
        }
        return skipped;
    }

    function blockPrivateMemos(chat, memos, blocked) {
        for (const memo of memos) {
            if (memo.owner === characterMemoIdentity(chat) && (memo.localOnly || memo.useContext === false))
                for (const ref of memo.sources || []) blocked.add(ref.id);
        }
    }

    function build(chat, type, history = chat.history, now = Date.now()) {
        const settings = getAutoMemorySettings(chat);
        if (settings.eventRecallMode === 'off' || !Array.isArray(history)) return null;
        const today = day(now), dictionary = VectorMemoryTools.vocabularyFor(settings);
        const blocked = new Set(), known = new Map();
        const skipped = knowledgeScope(chat, type, today, blocked, known);
        const memoSettings = characterMemoSettings(chat);
        const memos = type === 'private' ? characterMemoRecords(chat) : [];
        blockPrivateMemos(chat, memos, blocked);
        const { rows, entries, reused } = parseSteps(chat, type, history, settings, dictionary, blocked, known, false).next().value;
        const chains = connect(rows);
        const append = row => chains.push({ id: row.id, first: row, last: row, state: row.state, nodes: [row], terms: new Set(row.terms) });
        const journals = new Map(), fixed = new Set(getContextMemoryJournals(chat).map(j => j.id));
        const active = new Set(getAutoMemoryState(chat).active.map(j => j.id));
        const byId = new Map(chat.memoryJournals?.map(j => [j.id, j]));
        const sourcesByJournal = new Map();
        const facts = typeof memoryFactRows === 'function' ? memoryFactRows(chat, { allJournals: true }) : [];
        const labels = new Map();
        for (const row of facts) {
            if (!row.journalId) continue;
            if (!labels.has(row.journalId)) labels.set(row.journalId, []);
            labels.get(row.journalId).push(row);
        }
        const relations = typeof memoryFactValidReplacementRelations === 'function' ?
            memoryFactValidReplacementRelations(chat, memoryFactRelationRecords(chat), facts) : [];
        const targets = memoryFactReplacementTargets(relations);
        const edges = relations.filter(edge => !memoryFactReplacementConflicts(targets, edge));
        const factsById = new Map();
        for (const journal of byId.values()) {
            if (journal.qualityReview?.status === 'pending' || journal.vectorSupersededBy || journal.localOnly || journal.useContext === false ||
                journal.chatId && journal.chatId !== chat.id || journal.chatType && journal.chatType !== type ||
                journal.characterMemoId && (!memoSettings.enabled || !memoSettings.useContext || type !== 'private') ||
                journal.autoMemory && (!active.has(journal.id) || !settings.enabled) || !memoryJournalSourcesAllowed(chat, journal)) {
                skipped.invalid++;
                continue;
            }
            const ids = VectorMemoryTools.sourceIds(journal, chat);
            if (ids.some(id => !entries.has(id)) || !characterMemoPrivacyAllowed(chat, journal.content)) { skipped.invalid++; continue; }
            const text = VectorMemoryTools.clean(journal.content, settings).text.trim();
            if (!text) continue;
            sourcesByJournal.set(journal.id, ids);
            journals.set(journal.id, journal);
            const base = { source: 'journal', journalId: journal.id, messageIds: ids, speaker: 'record', actor: 'unknown',
                day: day(journal.createdAt), recordedAt: journal.createdAt, revision: autoMemoryJournalHash(journal) };
            // Confirmed labels point to exact spans, not the entire diary.
            const confirmed = labels.get(journal.id) || [];
            for (const fact of confirmed) {
                if (!text.includes(fact.fact)) continue;
                const row = { ...base, id: fact.key, source: 'fact', actor: fact.subject, quote: fact.fact, period: fact.period,
                    offset: text.indexOf(fact.fact), terms: topic(fact.attribute + ' ' + fact.fact + ' ' + fact.value, dictionary),
                    state: status(fact.fact), slot: memoryFactAttribute(fact), from: fact.from, to: fact.to, eventDay: fact.from };
                factsById.set(row.id, row);
                append(row);
            }
            // Prefer original evidence to a secondary account. A sourced summary
            // may nominate the original via vector search but cannot certify it.
            if (fixed.has(journal.id) || ids.length || confirmed.length || journal.memoryFacts?.length || journal.source === 'sillytavern' ||
                journal.characterMemoId || journal.sourceCommitmentId || journal.autoMemory || text.length > 16000) continue;
            const eventDay = eventDate(String(journal.timeline || ''), 0);
            for (const part of parse(text, 'record', 0, dictionary)) {
                if (part.state === 'question') continue;
                append({ ...base, ...part, id: 'journal:' + journal.id + ':' + part.offset,
                    eventDay: part.eventDay || eventDay, actor: part.actor === 'record' ? 'unknown' : part.actor });
            }
        }
        if (memoSettings.enabled && memoSettings.useContext) for (const memo of memos) {
            if (memo.shortNote || memo.localOnly || memo.useContext === false || !characterMemoApprovedAt(memo, now, chat) ||
                !characterMemoSourceValid(chat, memo) || !characterMemoPrivacyAllowed(chat, memo.fact + ' ' + (memo.content || ''))) continue;
            const ids = (memo.sources || []).map(s => s.id);
            if (ids.some(id => !entries.has(id))) continue;
            const row = { id: 'memo:' + memo.id, memoId: memo.id, source: 'memo', messageIds: ids, quote: memo.fact,
                revision: autoMemoryFingerprint([memo.fact, memo.sources]), recordedAt: memo.createdAt, day: day(memo.createdAt),
                terms: topic(memo.fact, dictionary), speaker: 'record', actor: memo.subject, slot: memoryFactAttribute(memo) || slot(memo.fact),
                state: status(memo.fact), eventDay: day(memo.validFrom), from: day(memo.validFrom), to: day(memo.validTo) };
            factsById.set(row.id, row);
            append(row);
        }
        // Half-open change intervals: on the effective day only the new value applies.
        const invalidFacts = new Set();
        for (const edge of edges) {
            const old = factsById.get(edge.superseded.key), next = factsById.get(edge.superseding.key);
            if (old) {
                old.successor = edge.superseding.key;
                old.validUntil = edge.effectiveDate;
                if (!next && (!edge.effectiveDate || edge.effectiveDate <= today)) invalidFacts.add(old.id);
            }
            if (next) { next.previous = edge.superseded.key; next.validFrom = edge.effectiveDate; }
        }
        if (memoryFactRelationRecords(chat).size)
            for (const old of memoryFactReplacementState(chat, '现在', now).unavailable) invalidFacts.add(old.key);
        const terms = new Map(), nodes = new Map(), links = new Map();
        function link(map, key, chain) {
            if (!map.has(key)) map.set(key, new Set());
            map.get(key).add(chain);
        }
        for (const chain of chains) {
            for (const term of chain.terms) link(terms, term, chain);
            for (const node of chain.nodes) {
                nodes.set(node.id, chain);
                if (node.slot) link(terms, 'slot:' + node.slot, chain);
                for (const id of node.messageIds) link(links, id, chain);
                if (node.journalId) link(links, 'journal:' + node.journalId, chain);
            }
        }
        return { today, owner: scope(chat, type), chains, terms, links, nodes, invalidFacts, dictionary,
            fixed, journals, sourcesByJournal, skipped, reused, messageCount: entries.size };
    }
    root.UvUMemoryEventIndex = Object.freeze({ build, warm, scope, subject, topic, slot, day, eventDate, status });
})(globalThis);
