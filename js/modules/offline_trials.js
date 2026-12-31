// Per-story compatibility experiments. This module never edits a card, a book or a provider connection.
(() => {
    'use strict';
    const app = globalThis.OaoOffline;
    const custom = e => e.localMacros === true && !app.preset.pinned(e);
    const active = story => story.settings.tavern === true && story.presetEdit?.entries.some(e => e.enabled && custom(e));

    // One scope per speaker and attempt. Rebuild the actual packet on return with the same samples.
    function scope(preview = false, now = new Date()) {
        const results = new Map();
        let hasBlock = false;
        const pad = n => String(n).padStart(2,'0');
        const clock = {
            date:now.toLocaleDateString(), time:now.toLocaleTimeString(),
            isodate:[now.getFullYear(),pad(now.getMonth()+1),pad(now.getDate())].join('-'),
            isotime:pad(now.getHours()) + ':' + pad(now.getMinutes()),
            weekday:now.toLocaleDateString(undefined,{weekday:'long'})
        };
        function render(story,entry) {
            if (!custom(entry)) return entry.content;
            let rolls = 0;
            // Strip scoped comments before sampling, including any macros inside them.
            let depth = 0, start = 0, content = '';
            for (const match of entry.content.matchAll(/\{\{\s*(\/{2,3})\s*\}\}/g)) {
                hasBlock = true;
                if (match[1] === '//') {
                    if (!depth) content += entry.content.slice(start,match.index);
                    depth++;
                } else {
                    if (!depth) throw new Error('多行注释缺少开头 {{ // }}');
                    depth--;
                    if (!depth) start = match.index + match[0].length;
                }
            }
            if (depth) throw new Error('多行注释缺少结尾 {{ /// }}');
            content += entry.content.slice(start);
            return content.replace(/\{\{([^{}\n]+)\}\}/g,(raw,body,index)=>{
                const [name,...args] = body.trim().split('::').map(v=>v.trim());
                const kind = name.toLowerCase();
                if (kind.startsWith('//')) return '';
                if (!args.length && Object.hasOwn(clock,kind)) return clock[kind];
                const key = JSON.stringify([story.id,entry.key,index,raw]);
                if (results.has(key)) return results.get(key);
                let value;
                if (kind === 'pick' || kind === 'random') {
                    if (!args.length || args.some(arg=>!arg)) return raw;
                    const at = kind === 'pick' ? parseInt(characterMemoHash(key),36) % args.length :
                        preview ? 0 : Math.floor(Math.random()*args.length);
                    value = args[at];
                } else if (kind === 'roll' && args.length === 1) {
                    const dice = /^(\d{0,3})d(\d{1,6})([+-]\d{1,6})?$/i.exec(args[0]);
                    if (!dice) return raw;
                    const count = Number(dice[1] || 1), faces = Number(dice[2]);
                    if (!count || !faces || count > 100 || rolls + count > 1000) {
                        results.set(key,raw);
                        return raw;
                    }
                    rolls += count;
                    let total = Number(dice[3] || 0);
                    for (let i=0; i<count; i++) total += preview ? 1 : 1 + Math.floor(Math.random()*faces);
                    value = String(total);
                } else return raw;
                results.set(key,value);
                return value;
            });
        }
        return {render,preview,get hasBlock() { return hasBlock; }};
    }

    function compile(input, sample) {
        const before = [], after = [];
        const original = app.preset.compile(input,before);
        let result;
        try {
            result = app.preset.compile(input,after,sample);
        } catch (error) {
            if (!error.message.includes('超过预算')) throw error;
        }
        const protectedRows = (plan,rows) => JSON.stringify([plan.books,rows,plan.recent,
            plan.trace.filter(t=>!t.macro && t.reason?.includes('预算'))]);
        if (!result || protectedRows(original,before) !== protectedRows(result,after)) {
            // The legacy expander only removes the delimiters, so fallback would send the comment body.
            if (sample.hasBlock) throw new Error('扩展宏会改变世界书、历史或预算。为避免发出多行注释，本轮已停止，请调整条目或预算。');
            original.macroWarning = '扩展宏会改变世界书、历史或预算分配，本次沿用原请求。';
            return original;
        }
        result.macroSample = sample.preview;
        return result;
    }

    // Text-only comparison follows the order of SillyTavern's message converters.
    // Work on copies and return only the request body for display. No endpoint or headers.
    function compare(prepared, mode, names, prefix = '') {
        const {plan,connection,packet} = prepared;
        if (mode === 'none') return structuredClone(packet.requestBody);
        const labeled = new Set(plan.groupHistory);
        const rows = plan.messages.map(({role,content,name},index)=>{
            const who = name === 'example_user' ? names.user : name === 'example_assistant' ? names.char :
                mode === 'single' && !labeled.has(index) ? names[role] : '';
            if (who && !content.startsWith(who + ': ') && !content.startsWith(who + '：')) content = who + ': ' + content;
            return {role:mode === 'single' ? 'user' : role, content};
        });
        const merge = list => list.reduce((out,row)=>{
            if (out.at(-1)?.role === row.role) out.at(-1).content += '\n\n' + row.content;
            else out.push(row);
            return out;
        },[]);
        let messages;
        if (mode === 'prefill') {
            if (!prefix.trim()) return structuredClone(packet.requestBody);
            messages = [...plan.messages,{role:'assistant',content:prefix}];
        } else if (mode === 'continue') {
            const source = plan.continueIndex ?? -1;
            if (source < 0 || plan.messages[source]?.role !== 'assistant' || plan.trigger !== 'continue') throw new Error('请先选择有角色回复的续写场景');
            messages = plan.messages.filter((_,i)=>i!==source).concat(plan.messages[source]);
        } else {
            messages = merge(rows);
            if (['semi','strict'].includes(mode)) {
                messages.forEach((m,i)=>{ if (i && m.role==='system') m.role='user'; });
                const first = messages[0]?.role === 'system' ? 1 : 0;
                if (mode==='strict' && messages[first]?.role !== 'user') {
                    messages.splice(first,0,{role:'user',content:'[Start a new chat]'});
                }
                messages = merge(messages);
            }
        }
        return app.request.prepare({...connection,key:''},{...plan,messages}).requestBody;
    }

    // Explicitly hypothetical. A provider name alone cannot attest to support on a specific model.
    function sampling(prepared, values) {
        const body = structuredClone(prepared.packet.requestBody);
        const gemini = prepared.connection.provider === 'gemini';
        const target = gemini ? body.generationConfig : body;
        for (const [name,value] of Object.entries(values)) {
            if (name === 'stop') {
                if (!Array.isArray(value) || !value.length || value.length > 4 ||
                    value.some(v=>typeof v !== 'string' || !v || v.length > 200)) throw new Error('停止词请填 1 到 4 行，每行最多 200 字');
                target[gemini ? 'stopSequences' : 'stop'] = value;
            } else if (name === 'seed' && Number.isSafeInteger(value) && value >= 0 && value <= 2147483647) target.seed = value;
            else if (!gemini && name === 'min_p' && Number.isFinite(value) && value >= 0 && value <= 1) target.min_p = value;
            else if (!gemini && name === 'repetition_penalty' && Number.isFinite(value) && value > 0 && value <= 2) target.repetition_penalty = value;
            else throw new Error(name + ' 超出范围或当前接口未提供此项模拟');
        }
        return body;
    }

    app.trials = {active,scope,compile,compare,sampling};
})();
