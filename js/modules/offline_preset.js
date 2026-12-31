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
    const templateKeys = ['new_chat_prompt','new_group_chat_prompt','new_example_chat_prompt',
        'continue_nudge_prompt','impersonation_prompt','group_nudge_prompt','scenario_format','personality_format','wi_format'];
    const aliases = ['chardescription','charpersonality','charscenario','chardepthprompt','charcreatornotes','creatornotes',
        'charversion','version','char_version','charifnotgroup','notchar','lastchatmessage'];
    const greeting = /^(?:charfirstmessage|greeting)(?:::(\d+))?$/;
    const hasBlockComment = content => /\{\{\s*\/{2,3}\s*\}\}/.test(content);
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
                    markdownOnly: raw.markdownOnly === true, promptOnly: raw.promptOnly === true, substitute: !!raw.substituteRegex,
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
            const needsReview = !raw.system_prompt && !pinned({key,marker}) && hasBlockComment(content);
            if (needsReview) report.add('含多行注释，导入后停用。请检查扩展宏设置 · ' + key);
            if (invalid) report.add('跳过未知角色或占位符 · ' + key);
            for (const [,token] of content.matchAll(macro)) {
                const key = token.toLowerCase().trim();
                if (/^(?:date|time|weekday|isodate|isotime|(?:pick|random|roll)::.+|\/\/.*)$/.test(key) && !raw.system_prompt && !pinned({key:raw.identifier,marker})) {
                    report.add('扩展宏需在本档酒馆兼容和自定义条目中开启 · ' + raw.identifier);
                } else if (!macroNames.has(key) && !aliases.includes(key) && !greeting.test(key)) report.add('跳过不支持的宏 · ' + token.slice(0, 60));
            }
            if (raw.injection_trigger?.length) report.add('按生成类型筛选 · ' + key);
            entries.push({
                key, name: String(raw.name || (marker && markers[key]) || key), content, marker, role: invalid ? 'system' : role,
                ...(raw.system_prompt === true && !pinned({key,marker}) ? {systemPrompt:true} : {}),
                forbid: raw.forbid_overrides === true, enabled: enabled && !invalid && !needsReview, unsupported: !!invalid, absolute: !marker && Number(raw.injection_position) === 1,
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
        const templates = Object.fromEntries(templateKeys.filter(k => typeof data[k] === 'string').map(k => [k,data[k]]));
        if (Object.keys(templates).length) report.add('已读取 ' + Object.keys(templates).length + ' 项模板，在本档开启酒馆兼容后生效');
        const regex = scripts(data);
        if (regex.length) report.add('正则 ' + regex.length + ' 条，脚本不执行，请求替换需另行开启');
        for (const key of Object.keys(data.extensions || {})) if (key !== 'regex_scripts') report.add('跳过扩展 · ' + key);
        const ignored = ['top_a','min_p','seed','repetition_penalty','assistant_prefill','continue_prefill','squash_system_messages','logit_bias','stop'];
        for (const key of ignored) if (data[key] != null && data[key] !== '') report.add('未映射 · ' + key);
        report.add('连接、密钥和模型沿用 OωO 选择，复杂变量、脚本和交互状态栏跳过');
        return {
            id: app.store.id(), name: String(data.name || name).slice(0, 100), entries, scripts: regex, params, templates,
            context: Math.floor(number(data.openai_max_context, 16000, 1024, 2000000)),
            orderId: String(selected?.character_id ?? ''), orders: orders.map(o => String(o.character_id)),
            report: [...report], updatedAt: Date.now()
        };
    }

    function values(data, report) {
        const { chat, card, story, history } = data;
        const last = role => history.findLast(row => row.role === role)?.content || '';
        const group = story.members.filter(m => m.present).map(m => ({ member: m, name: app.binding.findChat(m)?.realName }));
        const vars = {
            char: chat.realName, user: chat.myName || '我', persona: chat.myPersona || '', description: data.description,
            personality: card.personality || '', scenario: data.scenario, mesexamples: card.mes_example || '',
            mesexamplesraw: card.mes_example || '', group: group.map(g => g.name).join('、'),
            groupnotmuted: group.filter(g => !g.member.muted).map(g => g.name).join('、'),
            lastmessage: history.at(-1)?.content || '', lastusermessage: last('user'), lastcharmessage: last('assistant'),
            charprompt: card.system_prompt || '', charinstruction: card.post_history_instructions || '',
            newline: '\n', space: ' ', trim: '', original: ''
        };
        if (story.settings.tavern) {
            const people = group.map(g => g.name).filter(Boolean);
            const version = card.character_version || '';
            const creator = card.creator_notes || '';
            Object.assign(vars,{
                chardescription:vars.description, charpersonality:vars.personality, charscenario:vars.scenario,
                chardepthprompt:card.extensions?.depth_prompt?.prompt || '', charcreatornotes:creator, creatornotes:creator,
                charversion:version, version, char_version:version, lastchatmessage:data.options.prefix || vars.lastmessage,
                group:people.join(', '), charifnotgroup:people.join(', '),
                groupnotmuted:group.filter(g => !g.member.muted).map(g => g.name).filter(Boolean).join(', '),
                notchar:[vars.user,...group.filter(g=>g.member.id!==chat.id).map(g=>g.name)].filter(Boolean).join(', '),
                reportMacro:(token,reason,entry) => {
                    const name = '{{' + token.slice(0,60) + '}}';
                    report({name,reason,entry,macro:true});
                },
                getGreeting:(index,token,entry) => {
                    const source = chat.offlineOpenings || card;
                    const alternatives = Array.isArray(source.alternate_greetings) ? source.alternate_greetings : [];
                    const value = index === 0 ? source.first_mes : alternatives[index-1];
                    const text = typeof value === 'string' ? app.prompt.names(value,chat) : '';
                    const origin = chat.offlineOpenings ? '本档开场库' : chat.characterCardSource ? '原角色卡' : '本档没有原卡';
                    const notes = [origin,index ? '备选 ' + index : '主开场'];
                    if (index > alternatives.length) notes.push('索引越界');
                    else if (!text.trim()) notes.push('空位');
                    else {
                        if (/\{\{[^{}]*\}\}/.test(text)) notes.push('不递归展开嵌套宏');
                        if (data.floors.some(f => {
                            const v = app.prompt.selected(f);
                            return (f.opening || v.greeting) && v.author === chat.id && v.text.trim() === text.trim();
                        })) notes.push('可能与已选开场重复');
                    }
                    vars.reportMacro(token,notes.join(' · '),entry);
                    return text;
                }
            });
        }
        return vars;
    }

    function expand(text, vars, entry) {
        return String(text || '').replace(macro, (_, name) => {
            const token = name.toLowerCase().trim();
            const match = vars.getGreeting && greeting.exec(token);
            if (match) return vars.getGreeting(Number(match[1] || 0),token,entry);
            if (Object.hasOwn(vars, token) && typeof vars[token] === 'string') return vars[token];
            vars.reportMacro?.(token,'未支持，已略过',entry);
            return '';
        }).replace(/\{\{[^\n]*?\}\}/g, '').trim();
    }

    function active(story) {
        return story.presetEdit || catalog.get(story.presetId);
    }

    function examples(text, vars, group) {
        const speakers = [vars.user,vars.char,...(group ? vars.group.split(', ') : [])].filter(Boolean);
        return String(text).split(/<START>/i).map(block => {
            const messages = [];
            for (const line of expand(block,vars).split(/\r?\n/)) {
                const speaker = speakers.find(name => line.startsWith(name + ':') || line.startsWith(name + '：'));
                if (speaker) {
                    messages.push({name:speaker === vars.user ? 'example_user' : 'example_assistant',
                        content:(group ? speaker + ': ' : '') + line.slice(speaker.length+1).trim()});
                } else if (messages.length) messages.at(-1).content += '\n' + line;
                else if (line.trim()) messages.push({content:line});
            }
            return messages.filter(m => m.content.trim());
        }).filter(block => block.length);
    }

    // ST assembles injections newest-first, then reverses the resulting messages.
    // Within a single role/order group the joined strings retain their input order.
    function injections(items, estimate) {
        const groups = new Map();
        for (const row of items.filter(r => !r.skip)) {
            const key = [row.depth,row.order,row.role].join('/');
            if (!groups.has(key)) groups.set(key,[]);
            groups.get(key).push(row);
        }
        return Array.from(groups.values(), group => {
            const content = group.map(r => r.content.trim()).join('\n');
            return { ...group[0], name:group.map(r => r.name).join(' + '), content, cost:estimate(content)+4, parts:group };
        }).sort((a,b) => b.depth-a.depth || a.order-b.order || roles.indexOf(b.role)-roles.indexOf(a.role));
    }

    function compile(data, protectedRows, sample) {
        const { story, history, options, recent, chat } = data;
        const preset = active(story);
        if (!preset) throw new Error('找不到此剧情的预设，请重新选择');
        const { estimate, names } = app.prompt;
        const params = { ...preset.params };
        const budget = (story.settings.context || preset.context || 16000) - params.maxTokens;
        if (budget < 32) throw new Error('回复预留超出上下文预算，请调整连接或预设');
        const trace = [];
        const diagnostics = new Set();
        const report = row => {
            const key = JSON.stringify(row);
            if (diagnostics.has(key)) return;
            diagnostics.add(key);
            trace.push(row);
        };
        const vars = values(data,report);
        const modern = story.settings.tavern === true;
        const templates = modern ? preset.templates || {} : {};
        const group = story.members.length > 1;
        const trigger = { regen:modern ? 'regenerate' : 'swipe', swipe:'swipe', impersonate:'impersonate', continue:'continue' }[options.mode] || 'normal';
        const enabled = e => e.enabled && !e.unsupported && (!e.triggers?.length || e.triggers.includes(trigger));
        const positions = new Set(['depth']);
        for (const e of preset.entries.filter(enabled)) {
            if (e.marker && e.key === 'worldInfoBefore') { positions.add('before'); positions.add('limit_break'); }
            if (e.marker && e.key === 'worldInfoAfter') { positions.add('after'); positions.add('guidelines'); }
        }
        // The scan expands even disabled books to estimate cost. Collect their diagnostics separately.
        const worldTrace = [];
        const worldVars = modern ? values(data,row => worldTrace.push(row)) : vars;
        const { included, trace: books } = app.world.scan({ ...data, vars:worldVars, positions, worldTrace }, budget);
        const at = positions => included.filter(b => positions.includes(b.position)).map(b => b.content).join('\n');
        const info = positions => {
            const content = at(positions);
            return content && templates.wi_format?.includes('{0}') ? templates.wi_format.replaceAll('{0}',()=>content) : content;
        };
        const markerValues = {
            worldInfoBefore: info(['before','limit_break']), worldInfoAfter: info(['after','guidelines']),
            charDescription: vars.description, personaDescription: data.player, charPersonality: vars.personality && templates.personality_format ? expand(templates.personality_format,vars) : vars.personality,
            scenario: data.scenario && templates.scenario_format ? expand(templates.scenario_format,vars) : data.scenario, dialogueExamples: vars.mesexamples
        };
        const depth = [], head = [], tail = [], blocks = [];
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
        for (const [i,entry] of preset.entries.entries()) {
            if (!enabled(entry)) {
                trace.push({ name:entry.name, reason: entry.enabled ? '本次类型不匹配' : '停用' });
                continue;
            }
            if (entry.key === 'chatHistory') {
                target = tail;
                continue;
            }
            if (modern && entry.marker && entry.key === 'dialogueExamples') {
                for (const block of examples(vars.mesexamples,vars,group)) {
                    const rows = [], title = '对话示例 ' + (blocks.length+1);
                    add(rows,'system',expand(templates.new_example_chat_prompt,vars),title);
                    for (const m of block) add(rows,'system',m.content.trim(),title,{speaker:m.name});
                    blocks.push(rows);
                    target.push(...rows);
                }
                if (!blocks.length) trace.push({name:entry.name,reason:'空内容'});
                continue;
            }
            const raw = entry.marker ? markerValues[entry.key] : sample ? sample.render(story,entry) : entry.content;
            let content = entry.marker ? names(raw || '', chat) : expand(raw, vars, i);
            if (modern && !entry.marker) {
                const override = entry.key === 'main' && story.settings.cardMain ? vars.charprompt :
                    entry.key === 'jailbreak' && story.settings.cardPost ? vars.charinstruction : '';
                if (typeof override === 'string' && override.trim()) {
                    if (entry.forbid) trace.push({name:entry.name,reason:'预设禁止角色卡覆盖'});
                    else {
                        content = expand(override,{...vars,original:content});
                        trace.push({name:entry.name,reason:'采用角色卡覆盖'});
                    }
                }
            }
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

        const depthNote = data.card.extensions?.depth_prompt;
        if (modern && typeof depthNote?.prompt === 'string') {
            add(depth,roles.includes(depthNote.role) ? depthNote.role : 'system',
                expand(depthNote.prompt,vars),'角色深度注释',{depth:Math.floor(number(depthNote.depth,4,0,9999)),order:100});
        }
        if (story.settings.wordTarget && options.mode !== 'impersonate') {
            add(head, 'system', '本次新增剧情正文以约 ' + story.settings.wordTarget + ' 字为准，附加信息另计。', '本档正文字数');
        }
        if (data.groupInstruction) add(head, 'system', data.groupInstruction, '群像发言');
        if (recent.text) add(head, 'system', recent.text, '近期私聊', { optional: true });
        add(head,'system',expand(group ? templates.new_group_chat_prompt : templates.new_chat_prompt,vars),group ? '新群聊' : '新对话');
        const groupEnd = [];
        if (group && options.mode !== 'impersonate') add(groupEnd,'system',expand(templates.group_nudge_prompt,vars),'群聊指令');
        tail.unshift(...groupEnd);
        if (options.prefix) add(tail, 'assistant', options.prefix, '中断片段');
        const continuationAt = tail.length;
        if (options.mode === 'continue' || options.prefix) add(tail, 'system', expand(templates.continue_nudge_prompt ?? '从最后一段接着写，只给新增的正文。',vars), '续写');
        if (options.mode === 'impersonate') {
            const draft = templates.impersonation_prompt == null ? '本轮为' + vars.user + '拟一句可编辑的回应，只输出玩家的台词或动作。'
                : expand(templates.impersonation_prompt,vars);
            add(tail,'system',draft,'玩家草稿');
        }
        const used = [];
        const indices = new Map(story.floors.map((floor, i) => [floor, i]));
        history.forEach((row, i) => add(used, row.role, row.content, '楼层 #' + indices.get(data.floors[i]),
            {category:data.floors[i]?.opening || app.prompt.selected(data.floors[i])?.greeting ? '开场' : '历史'}));
        if (!used.length) add(used, 'user', '从当前场景开始。', '空白开场');
        const exampleRows = new Set(blocks.flat());
        const pinned = [...head, ...depth, ...tail].filter(row => !exampleRows.has(row));
        const base = modern ? 3 : 0; // Assistant reply priming overhead.
        const total = rows => rows.reduce((sum,row) => sum + row.cost,0);
        const mergedSaving = modern ? total(depth)-total(injections(depth,estimate)) : 0;
        let cost = base + total(pinned) - mergedSaving + used.at(-1).cost;
        for (const row of pinned.filter(b => b.optional)) {
            if (cost <= budget) break;
            if (modern && row.book) {
                const same = depth.filter(r => !r.skip && r.depth === row.depth && r.role === row.role && r.order === row.order);
                const before = total(injections(same,estimate));
                row.skip = true;
                cost -= before-total(injections(same,estimate));
            } else {
                row.skip = true;
                cost -= row.cost;
            }
            if (row.key === 'worldInfoBefore' || row.key === 'worldInfoAfter' || row.book) for (const book of books) {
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
        if (modern && used.slice(0,first).some(row => row.category === '开场')) {
            trace.push({name:'开场',reason:'上下文预算不足，部分或全部开场未发送'});
        }
        if (first) trace.push({ name:'较早的 ' + first + ' 楼', reason:'预算不足，可整理场景小结' });
        let full = false;
        for (const block of blocks) {
            const tokens = block.reduce((sum,row) => sum + row.cost,0);
            if (full || cost + tokens > budget) {
                full = true;
                block.forEach(row => { row.skip = true; });
                trace.push({name:block[0].name,reason:'示例整组超出预算'});
            } else cost += tokens;
        }
        const historyRows = used.slice(first);
        const rows = [...head];
        depth.sort((a,b) => b.order - a.order || roleOrder.indexOf(a.role) - roleOrder.indexOf(b.role));
        const inserted = modern ? injections(depth,estimate) : depth;
        for (let i = 0; i <= historyRows.length; i++) {
            rows.push(...inserted.filter(entry => Math.min(entry.depth, historyRows.length) === historyRows.length - i));
            if (i < historyRows.length) rows.push(historyRows[i]);
        }
        // For a continuation the model sees the current reply immediately before
        // the nudge. Move it only after evaluating all original injection depths.
        if (modern && options.mode === 'continue' && !options.prefix && history.length) {
            const current = historyRows.at(-1);
            rows.splice(rows.indexOf(current),1);
            tail.splice(continuationAt,0,current);
        }
        rows.push(...tail);
        const breakdown = {开场:0,角色卡:0,世界书:0,示例:0,历史:0,其他:base};
        cost = base;
        let continueIndex;
        const groupHistory = [];
        const messages = rows.filter(row => !row.skip).map((row,index) => {
            if (group && row.category) groupHistory.push(index);
            if (options.mode === 'continue' && !options.prefix && row === historyRows.at(-1) &&
                story.pending?.source && story.pending.source === data.floors.at(-1)?.id) continueIndex = index;
            if (protectedRows) {
                const hasBook = (row.parts || [row]).some(p=>p.book || ['worldInfoBefore','worldInfoAfter'].includes(p.key));
                if (hasBook) protectedRows.push([index,row.role,row.content]);
                else if (row.category || exampleRows.has(row) || row.name === '已确认小结') protectedRows.push([row.role,row.content]);
            }
            trace.push({ name:row.name, role:row.role, cost:row.cost });
            cost += row.cost;
            let remaining = row.cost;
            const parts = row.parts || [row];
            parts.forEach((part,i) => {
                const category = part.category || (part.book || ['worldInfoBefore','worldInfoAfter'].includes(part.key) ? '世界书' :
                    exampleRows.has(part) || part.key === 'dialogueExamples' ? '示例' :
                    ['charDescription','charPersonality','scenario'].includes(part.key) || part.name === '角色深度注释' ? '角色卡' : '其他');
                const amount = i === parts.length-1 ? remaining : Math.min(remaining,estimate(part.content));
                breakdown[category] += amount;
                remaining -= amount;
            });
            return { role:row.role, content:row.content, ...(row.speaker ? {name:row.speaker} : {}) };
        });
        for (const book of books) {
            if (!book.reason) for (const row of book.macros || []) report({...row,name:book.name + ' · ' + row.name});
            delete book.macros;
        }
        const includedRecent = head.some(b => b.name === '近期私聊' && !b.skip);
        return { messages, trace, books, params, cost, budget, trigger, breakdown,
            ...(groupHistory.length ? {groupHistory} : {}),
            ...(continueIndex != null ? {continueIndex} : {}), recent: includedRecent ? recent : null,
            recentReason: recent.text && !includedRecent ? '上下文预算不足' : recent.reason };
    }

    const pinned = e => e.systemPrompt === true || !!e.marker || Object.hasOwn(markers,e.key) ||
        ['main','jailbreak','nsfw','enhanceDefinitions'].includes(e.key);

    function scriptFile(s) {
        return {scriptName:s.name, findRegex:s.find, replaceString:s.replace, trimStrings:s.trim,
            placement:s.placement, disabled:!!s.disabled, markdownOnly:!!s.markdownOnly,
            promptOnly:!!s.promptOnly, runOnEdit:s.runOnEdit !== false, substituteRegex:s.substitute ? 1 : 0,
            minDepth:s.minDepth ?? null, maxDepth:s.maxDepth ?? null};
    }

    // Prompt Manager exports user entries with a flat order. Completion presets use an order per character.
    function exportPreset(p, bundle = false) {
        const available = p.entries.filter(e => !e.unsupported);
        const prompts = available.filter(e => !bundle || !pinned(e)).map(e => ({
            identifier:e.key, name:e.name, role:e.role, content:e.content, marker:!!e.marker,
            system_prompt:pinned(e), forbid_overrides:!!e.forbid, injection_position:e.absolute ? 1 : 0,
            injection_depth:e.depth ?? 4, injection_order:e.order ?? 100, injection_trigger:e.triggers || []
        }));
        const order = available.map(e => ({identifier:e.key,enabled:e.enabled}));
        if (bundle) {
            if (!prompts.length) throw new Error('没有可导出的自定义条目');
            return {version:1,type:'full',data:{prompts,prompt_order:order}};
        }
        const params = p.params;
        const templates = Object.fromEntries(templateKeys.filter(k => typeof p.templates?.[k] === 'string').map(k=>[k,p.templates[k]]));
        return {name:p.name, prompts, prompt_order:[{character_id:100001,order}], ...templates,
            openai_max_context:p.context ?? 16000, openai_max_tokens:params.maxTokens,
            temperature:params.temperature, top_p:params.topP, top_k:params.topK,
            frequency_penalty:params.frequency_penalty, presence_penalty:params.presence_penalty,
            extensions:{regex_scripts:p.scripts.map(scriptFile)}};
    }

    function mergeBundle(base, file) {
        const data = file?.data;
        if (file?.version !== 1 || !['full','character'].includes(file.type) || !Array.isArray(data?.prompts) ||
            !Array.isArray(data.prompt_order) || data.prompt_order.some(r=>typeof r?.identifier !== 'string')) {
            throw new Error('请检查酒馆条目包的版本、条目和顺序');
        }
        const items = data.prompts.filter(raw => typeof raw?.identifier === 'string' && raw.identifier &&
            !raw.marker && !raw.system_prompt && !pinned({key:raw.identifier}));
        if (!items.length) throw new Error('没有可合并的自定义条目');
        const keys = new Set(items.map(raw=>raw.identifier));
        if (keys.size !== items.length) throw new Error('条目包内存在重复标识');
        const refs = data.prompt_order.map(r=>r.identifier);
        if (new Set(refs).size !== refs.length) throw new Error('条目包内存在重复排序，请先核对开关');
        const parsed = parse({prompts:items});
        const next = structuredClone(base);
        const existing = new Map(next.entries.map(e=>[e.key,e]));
        const incoming = new Map();
        const conflicts = [];
        for (const e of parsed.entries.filter(e=>keys.has(e.key))) {
            if (e.unsupported || (existing.has(e.key) && pinned(existing.get(e.key)))) throw new Error('无法合并 · ' + e.key);
            if (existing.has(e.key)) conflicts.push(e.name);
            e.enabled = false;
            incoming.set(e.key,e);
        }
        // A foreign order may omit or move built-ins. Position the imported entries
        // relative to existing anchors, without moving world book or history markers.
        const anchors = next.entries.filter(e=>!keys.has(e.key));
        const places = new Map(anchors.map((e,i)=>[e.key,i+1]));
        const slots = Array.from({length:anchors.length+1},()=>[]);
        let position = 0;
        for (const ref of data.prompt_order) {
            if (places.has(ref.identifier)) position = Math.max(position,places.get(ref.identifier));
            const entry = incoming.get(ref.identifier);
            if (!entry) continue;
            entry.enabled = ref.enabled !== false && !hasBlockComment(entry.content);
            slots[position].push(entry);
            incoming.delete(entry.key);
        }
        next.entries = slots.flatMap((slot,i)=>i < anchors.length ? [...slot,anchors[i]] : slot);
        next.entries.push(...incoming.values());
        if (next.entries.length > 3000) throw new Error('合并后超过 3000 条');
        return {next,conflicts,count:keys.size,ignored:data.prompts.length-items.length,
            warnings:parsed.report.filter(s=>s.includes('宏') || s.includes('触发'))};
    }

    async function refresh() {
        const rows = await dexieDB.offlinePresets.toArray();
        catalog.clear();
        catalog.set('builtin', builtin);
        for (const row of rows) catalog.set(row.id, row);
    }

    app.preset = { builtin, catalog, active, refresh, parse, scripts, compile, expand,
        pinned, hasBlockComment, exportPreset, mergeBundle, scriptFile, dependencies:app.binding.dependencies };
})();
