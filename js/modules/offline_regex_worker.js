// Run one display rule at a time so a long-running expression can be discarded separately.
'use strict';
function expression(source) {
    const match = source.match(/^\/([\s\S]*)\/([a-z]*)$/i);
    if (!source || source.length > 12000) throw new Error('表达式为空或过长');
    return match ? new RegExp(match[1],match[2]) : new RegExp(source,'g');
}

function substitute(rule, groups, html) {
    const names = groups.at(-1);
    return rule.replace.replace(/\$(\$|&|\d{1,2}|<[^>]+>)|\{\{match\}\}/gi, (token, id) => {
        if (id === '$') return '$';
        let value = groups[0];
        if (id && id !== '&') {
            if (id.startsWith('<')) value = typeof names === 'object' && names ? names[id.slice(1,-1)] : '';
            else if (Number(id) < groups.length - (typeof names === 'object' ? 3 : 2)) value = groups[Number(id)];
            else return token;
        }
        value = String(value ?? '');
        for (const item of rule.trim) if (item) value = value.replaceAll(item,'');
        return html ? value.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
            .replace(/"/g,'&quot;').replace(/'/g,'&#39;') : value;
    });
}

self.onmessage = ({data}) => {
    try {
        const { rule, rows } = data;
        const regex = expression(rule.find);
        const html = !rule.asText && /<[a-z][^>]*>/i.test(rule.replace);
        const changed = [];
        let total = 0;
        for (const {index,parts} of rows) {
            const next = [];
            let matched = false;
            for (const part of parts) {
                if (part.html != null) { next.push(part); continue; }
                let at = 0;
                regex.lastIndex = 0;
                part.text.replace(regex,(...args) => {
                    const offset = args[args.length - (typeof args.at(-1) === 'object' ? 3 : 2)];
                    const result = substitute(rule,args,html);
                    total += result.length;
                    if (total > 1024 * 1024 || next.length > 2000) throw new Error('替换内容过长');
                    if (offset > at) next.push({text:part.text.slice(at,offset)});
                    next.push(html ? {html:result} : {text:result});
                    at = offset + args[0].length;
                    matched = true;
                    return '';
                });
                if (at < part.text.length) next.push({text:part.text.slice(at)});
            }
            if (matched) {
                const merged = [];
                for (const part of next) {
                    if (part.text != null && merged.at(-1)?.text != null) merged.at(-1).text += part.text;
                    else merged.push(part);
                }
                changed.push({index,parts:merged});
            }
        }
        self.postMessage({changed});
    } catch (e) {
        self.postMessage({error:e instanceof SyntaxError ? '表达式无效' : '跳过异常或超长规则'});
    }
};
