(() => {
    'use strict';
    const app = globalThis.OaoOffline;
    const markers = {
        worldInfoBefore: '前置世界书', personaDescription: '玩家人设', charDescription: '角色设定',
        charPersonality: '角色性格', scenario: '场景', worldInfoAfter: '后置世界书',
        dialogueExamples: '对话示例', chatHistory: '历史楼层'
    };
    const roles = ['system', 'user', 'assistant'];
    const builtin = {
        id: 'builtin', name: '线下 · 原句与动作', params: { maxTokens: 1200 }, scripts: [], report: [],
        entries: [
            { key: 'main', name: '主提示', content: '以{{char}}的身份继续这段线下故事，用自然的对白和可见动作回应。玩家{{user}}的选择与台词留给玩家。', role: 'system', enabled: true },
            ...Object.entries(markers).map(([key, name]) => ({ key, name, role: 'system', marker: true, enabled: true, content: '' }))
        ]
    };
    const catalog = new Map([[builtin.id, builtin]]);
    const number = (value, fallback, min, max) => Number.isFinite(Number(value)) && value !== null && value !== ''
        ? Math.max(min, Math.min(max, Number(value))) : fallback;
    const macroNames = new Set(['user','char','persona','description','personality','scenario','mesexamples','mesexamplesraw',
        'lastmessage','lastusermessage','lastcharmessage','group','groupnotmuted','charprompt','charinstruction','newline','space','trim','original']);
    const macro = /\{\{([^{}\n]+)\}\}/g;

    function scripts(source = {}) {
        const seen = new Set();
        const result = [];
        for (const list of [source.extensions?.regex_scripts, source.regex_scripts]) {
            if (!Array.isArray(list)) continue;
            for (const raw of list) {
                if (!raw || typeof raw !== 'object') continue;
                const find = String(raw.findRegex ?? raw.find ?? '');
                const replace = String(raw.replaceString ?? raw.replace ?? '');
                const key = JSON.stringify([raw.id, raw.scriptName, find, replace]);
                if (seen.has(key)) continue;
                seen.add(key);
                result.push({
                    name: String(raw.scriptName || raw.name || '未命名正则'), find, replace,
                    placement: Array.isArray(raw.placement) && raw.placement.length ? raw.placement.map(Number) : [2],
                    minDepth: number(raw.minDepth, null, 0, 9999), maxDepth: number(raw.maxDepth, null, 0, 9999),
                    disabled: raw.disabled === true, runOnEdit: raw.runOnEdit !== false,
                    promptOnly: raw.promptOnly === true, substitute: !!raw.substituteRegex,
                    trim: Array.isArray(raw.trimStrings) ? raw.trimStrings.filter(v => typeof v === 'string') : []
                });
            }
        }
        return result;
    }

    function parse(data, name = '酒馆预设', orderId) {
        if (typeof data === 'string') {
            if (data.length > 8 * 1024 * 1024) throw new Error('预设文件超过 8 MiB');
            try { data = JSON.parse(data.trim().replace(/^\uFEFF/, '')); }
            catch { throw new Error('预设 JSON 格式错误'); }
        }
        if (!Array.isArray(data?.prompts) || !data.prompts.length) throw new Error('预设缺少 prompts 条目');
        const report = new Set();
        const byKey = new Map();
        for (const entry of data.prompts) {
            if (!entry || typeof entry.identifier !== 'string' || !entry.identifier) {
                report.add('跳过缺少 identifier 的条目');
                continue;
            }
            if (byKey.has(entry.identifier)) {
                report.add('重复标识，采用首条 · ' + entry.identifier);
                continue;
            }
            byKey.set(entry.identifier, entry);
        }
        if (!byKey.size || byKey.size > 3000) throw new Error('有效条目应为 1 到 3000 条');
        const orders = (Array.isArray(data.prompt_order) ? data.prompt_order : []).filter(o => Array.isArray(o?.order) && o.character_id != null);
        const defaultOrder = orders.find(o => String(o.character_id) === '100001') || orders.find(o => String(o.character_id) === '100000');
        const selected = orderId == null ? defaultOrder || orders[0] : orders.find(o => String(o.character_id) === String(orderId));
        if (orderId != null && !selected) throw new Error('所选顺序已失效');
        if (!selected) report.add('无排序表，采用 prompts 文件顺序');
        if (orders.length > 1) report.add('有多套顺序，可切换后再导入');
        if (selected && !selected.order.length) report.add('所选顺序为空，需手动开启条目');
        const sequence = new Map();
        for (const item of selected?.order || []) {
            const key = item?.identifier;
            if (!byKey.has(key)) { report.add('排序指向缺失条目 · ' + key); continue; }
            if (sequence.has(key)) { report.add('跳过重复排序 · ' + key); continue; }
            sequence.set(key, item.enabled !== false);
        }
        for (const [key, raw] of byKey) {
            if (sequence.has(key)) continue;
            if (selected) report.add('未列入所选顺序，停用 · ' + key);
            sequence.set(key, !selected && raw.enabled !== false);
        }

        const entries = [];
        for (const [key, enabled] of sequence) {
            const raw = byKey.get(key);
            const marker = Object.hasOwn(markers, key) && (raw.marker !== false || !raw.content);
            const role = raw.role || 'system';
            const content = typeof raw.content === 'string' ? raw.content : '';
            const invalid = !roles.includes(role) || raw.marker && !marker;
            if (invalid) report.add('跳过未知角色或占位符 · ' + key);
            for (const [,token] of content.matchAll(macro)) {
                if (!macroNames.has(token.toLowerCase().trim())) report.add('跳过不支持的宏 · ' + token.slice(0, 60));
            }
            if (raw.injection_trigger?.length) report.add('按生成类型筛选 · ' + key);
            entries.push({
                key, name: String(raw.name || (marker && markers[key]) || key), content, marker, role: invalid ? 'system' : role,
                enabled: enabled && !invalid, unsupported: !!invalid, absolute: !marker && Number(raw.injection_position) === 1,
                depth: Math.floor(number(raw.injection_depth, 4, 0, 9999)), order: number(raw.injection_order, 100, 0, 9999),
                triggers: Array.isArray(raw.injection_trigger) ? raw.injection_trigger.map(String) : []
            });
        }
        if (!entries.some(e => e.key === 'chatHistory')) {
            report.add('缺少历史占位符，补在末尾');
            entries.push(structuredClone(builtin.entries.at(-1)));
        }
        if (!entries.some(e => e.enabled && e.key === 'chatHistory')) report.add('历史已停用，需开启后再生成');
        if (!entries.some(e => e.enabled && (e.key === 'charDescription' || /\{\{description\}\}/i.test(e.content)))) {
            report.add('角色设定缺失，请核对条目');
        }
        const params = { maxTokens: Math.floor(number(data.openai_max_tokens ?? data.max_tokens, 1200, 1, 1000000)) };
        for (const [source, dest, min, max] of [
            ['temperature','temperature',0,2], ['top_p','topP',0,1], ['top_k','topK',1,10000],
            ['frequency_penalty','frequency_penalty',-2,2], ['presence_penalty','presence_penalty',-2,2]
        ]) {
            if (source === 'top_k' && !Number(data[source])) continue;
            const n = number(data[source], null, min, max);
            if (n != null) params[dest] = n;
        }
        const regex = scripts(data);
        if (regex.length) report.add('显示正则 ' + regex.length + ' 条，脚本与提示词正则跳过');
        for (const key of Object.keys(data.extensions || {})) if (key !== 'regex_scripts') report.add('跳过扩展 · ' + key);
        const ignored = ['top_a','min_p','seed','repetition_penalty','assistant_prefill','new_chat_prompt','impersonation_prompt',
            'new_example_chat_prompt','new_group_chat_prompt','continue_nudge_prompt','squash_system_messages','logit_bias','stop'];
        for (const key of ignored) if (data[key] != null && data[key] !== '') report.add('未映射 · ' + key);
        report.add('连接、密钥和模型沿用 OAO 选择，复杂变量、脚本和交互状态栏跳过');
        return {
            id: app.store.id(), name: String(data.name || name).slice(0, 100), entries, scripts: regex, params,
            context: Math.floor(number(data.openai_max_context, 16000, 1024, 2000000)),
            orderId: String(selected?.character_id ?? ''), orders: orders.map(o => String(o.character_id)),
            report: [...report], updatedAt: Date.now()
        };
    }

    function values(data) {
        const { chat, card, story, history } = data;
        const last = role => history.findLast(row => row.role === role)?.content || '';
        const group = story.members.filter(m => m.present).map(m => ({ member: m, name: app.binding.findChat(m)?.realName }));
        return {
            char: chat.realName, user: chat.myName || '我', persona: chat.myPersona || '', description: data.description,
            personality: card.personality || '', scenario: data.scenario, mesexamples: card.mes_example || '',
            mesexamplesraw: card.mes_example || '', group: group.map(g => g.name).join('、'),
            groupnotmuted: group.filter(g => !g.member.muted).map(g => g.name).join('、'),
            lastmessage: history.at(-1)?.content || '', lastusermessage: last('user'), lastcharmessage: last('assistant'),
            charprompt: card.system_prompt || '', charinstruction: card.post_history_instructions || '',
            newline: '\n', space: ' ', trim: '', original: ''
        };
    }

    function expand(text, vars) {
        return String(text || '').replace(macro, (_, name) => {
            const token = name.toLowerCase().trim();
            return Object.hasOwn(vars, token) ? vars[token] : '';
        }).replace(/\{\{[^\n]*?\}\}/g, '').trim();
    }

    function active(story) {
        return story.presetEdit || catalog.get(story.presetId);
    }

    function compile(data) {
        const { story, history, options, recent, chat } = data;
        const preset = active(story);
        if (!preset) throw new Error('找不到此剧情的预设，请重新选择');
        const { estimate, names } = app.prompt;
        const params = { ...preset.params };
        const budget = (story.settings.context || preset.context || 16000) - params.maxTokens;
        if (budget < 32) throw new Error('回复预留超出上下文预算，请调整连接或预设');
        const vars = values(data);
        const trace = [];
        const trigger = { regen:'swipe', impersonate:'impersonate', continue:'continue' }[options.mode] || 'normal';
        const enabled = e => e.enabled && !e.unsupported && (!e.triggers?.length || e.triggers.includes(trigger));
        const positions = new Set(['depth']);
        for (const e of preset.entries.filter(enabled)) {
            if (e.marker && e.key === 'worldInfoBefore') { positions.add('before'); positions.add('limit_break'); }
            if (e.marker && e.key === 'worldInfoAfter') { positions.add('after'); positions.add('guidelines'); }
        }
        const { included, trace: books } = app.world.scan({ ...data, vars, positions }, budget);
        const at = positions => included.filter(b => positions.includes(b.position)).map(b => b.content).join('\n');
        const markerValues = {
            worldInfoBefore: at(['before','limit_break']), worldInfoAfter: at(['after','guidelines']),
            charDescription: vars.description, personaDescription: data.player, charPersonality: vars.personality,
            scenario: data.scenario, dialogueExamples: vars.mesexamples
        };
        const depth = [], head = [], tail = [];
        const roleOrder = ['system', 'user', 'assistant'];
        let target = head;
        function add(list, role, content, name, meta = {}) {
            if (!content?.trim()) return;
            list.push({ role, content, name, cost: estimate(content) + 4, ...meta });
        }
        const note = story.note;
        const turns = history.filter(row => row.role === 'user').length;
        const includeNote = note.text && note.freq > 0 && (note.freq === 1 || turns > 0 && turns % note.freq === 0);
        if (note.text && !includeNote) trace.push({ name:'作者注释', reason:'本轮频率未命中' });
        let afterScene = includeNote && note.position === 'scenario';
        const addNote = () => add(target, 'system', expand(note.text, vars), '作者注释');
        for (const entry of preset.entries) {
            if (!enabled(entry)) {
                trace.push({ name:entry.name, reason: entry.enabled ? '本次类型不匹配' : '停用' });
                continue;
            }
            if (entry.key === 'chatHistory') {
                target = tail;
                continue;
            }
            const raw = entry.marker ? markerValues[entry.key] : entry.content;
            const content = entry.marker ? names(raw || '', chat) : expand(raw, vars);
            if (!content) {
                trace.push({ name:entry.name, reason:'空内容' });
                if (entry.key === 'scenario' && afterScene) { addNote(); afterScene = false; }
                continue;
            }
            const optional = entry.marker && ['worldInfoBefore','worldInfoAfter','dialogueExamples'].includes(entry.key);
            if (entry.absolute) add(depth, entry.role, content, entry.name, { depth:entry.depth, order:entry.order, optional });
            else add(target, entry.role, content, entry.name, { optional, key:entry.key });
            if (entry.key === 'scenario' && afterScene) { addNote(); afterScene = false; }
        }
        if (target !== tail) throw new Error('请在预设中启用历史楼层');
        if (afterScene) add(head, 'system', expand(note.text, vars), '作者注释');
        if (includeNote && note.position !== 'scenario') {
            add(depth, 'system', expand(note.text, vars), '作者注释', { depth:note.depth, order:100 });
        }
        for (const book of included.filter(b => b.position === 'depth')) {
            add(depth, book.role, book.content, book.name, { depth:book.depth, order:book.order, optional:true, book:book.id });
        }

        if (story.settings.wordTarget && options.mode !== 'impersonate') {
            add(head, 'system', '本次新增剧情正文以约 ' + story.settings.wordTarget + ' 字为准，附加信息另计。', '本档正文字数');
        }
        if (data.groupInstruction) add(head, 'system', data.groupInstruction, '群像发言');
        if (recent.text) add(head, 'system', recent.text, '近期私聊', { optional: true });
        if (options.prefix) add(tail, 'assistant', options.prefix, '中断片段');
        if (options.mode === 'continue' || options.prefix) add(tail, 'system', '从最后一段接着写，只给新增的正文。', '续写');
        if (options.mode === 'impersonate') add(tail, 'system', '本轮为' + vars.user + '拟一句可编辑的回应，只输出玩家的台词或动作。', '玩家草稿');
        const used = [];
        const indices = new Map(story.floors.map((floor, i) => [floor, i]));
        history.forEach((row, i) => add(used, row.role, row.content, '楼层 #' + indices.get(data.floors[i])));
        if (!used.length) add(used, 'user', '从当前场景开始。', '空白开场');
        const pinned = [...head, ...depth, ...tail];
        let cost = pinned.reduce((sum, b) => sum + b.cost, 0) + used.at(-1).cost;
        for (const row of pinned.filter(b => b.optional)) {
            if (cost <= budget) break;
            row.skip = true;
            cost -= row.cost;
            for (const book of books) {
                const key = ['before','limit_break'].includes(book.position) ? 'worldInfoBefore' : 'worldInfoAfter';
                if (!book.reason && (book.position === 'depth' ? book.id === row.book : key === row.key)) book.reason = '上下文预算不足';
            }
            trace.push({ name:row.name, reason:'上下文预算不足' });
        }
        if (cost > budget) throw new Error('人设、预设与最新一楼超过预算，请缩短内容或提高上下文上限');
        let first = used.length - 1;
        while (first && cost + used[first - 1].cost <= budget) cost += used[--first].cost;
        if (first && app.review && data.member && story.reviews.length) {
            const live = data.floors.slice(first).map(f => ({id:app.prompt.selected(f).id}));
            const items = app.review.supplement(story,data.member,live,history.at(-1)?.content || '',null,recent.text);
            const summaries = items.filter(row => row.reviewId).map(row => row.line);
            for (const text of summaries.reverse()) {
                const extra = estimate(text) + 4;
                if (cost + extra - used.slice(first,-1).reduce((n,r)=>n+r.cost,0) > budget) {
                    trace.push({name:'已确认小结',reason:'上下文预算不足'});
                    continue;
                }
                while (cost + extra > budget) cost -= used[first++].cost;
                add(head,'system',text,'已确认小结');
                cost += extra;
            }
        }
        if (first) trace.push({ name:'较早的 ' + first + ' 楼', reason:'预算不足，可整理场景小结' });
        const historyRows = used.slice(first);
        const rows = [...head];
        depth.sort((a,b) => b.order - a.order || roleOrder.indexOf(a.role) - roleOrder.indexOf(b.role));
        for (let i = 0; i <= historyRows.length; i++) {
            rows.push(...depth.filter(entry => Math.min(entry.depth, historyRows.length) === historyRows.length - i));
            if (i < historyRows.length) rows.push(historyRows[i]);
        }
        rows.push(...tail);
        const messages = rows.filter(row => !row.skip).map(row => {
            trace.push({ name:row.name, role:row.role, cost:row.cost });
            return { role:row.role, content:row.content };
        });
        const includedRecent = head.some(b => b.name === '近期私聊' && !b.skip);
        return { messages, trace, books, params, cost, budget, recent: includedRecent ? recent : null,
            recentReason: recent.text && !includedRecent ? '上下文预算不足' : recent.reason };
    }

    async function refresh() {
        const rows = await dexieDB.offlinePresets.toArray();
        catalog.clear();
        catalog.set('builtin', builtin);
        for (const row of rows) catalog.set(row.id, row);
    }

    app.preset = { builtin, catalog, active, refresh, parse, scripts, compile, expand };
})();
