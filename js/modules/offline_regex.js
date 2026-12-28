(() => {
    'use strict';
    const app = globalThis.OaoOffline;
    const tags = 'div span p br b strong i em u s small sub sup ul ol li table thead tbody tr td th details summary hr h1 h2 h3 h4 h5 h6 blockquote code pre mark figure figcaption'.split(' ');
    const property = /^(?:color|background(?:-color)?|font(?:-weight|-size|-family|-style)?|line-height|letter-spacing|text-align|border(?:-(?:width|style|color|radius|top|bottom|left|right))?|(?:margin|padding)(?:-(?:left|right|top|bottom))?|gap|display|align-items|justify-content|grid-template-columns|flex-(?:direction|wrap)|white-space|text-decoration|box-shadow|text-shadow|opacity)$/;
    function declarations(value) {
        const probe = document.createElement('span').style;
        for (const item of String(value).split(';')) {
            const colon = item.indexOf(':');
            if (colon < 1) continue;
            const name = item.slice(0,colon).trim().toLowerCase();
            const v = item.slice(colon + 1).trim();
            if (!property.test(name) || /[\\{}@!<>]|\/\*|(?:url|image|image-set|attr|element|paint|cross-fade|expression)\s*\(/i.test(v)) continue;
            probe.setProperty(name,v);
        }
        return probe.cssText;
    }

    function scopedCss(value,scope) {
        if (!value) return '';
        if (value.length > 30000 || /[\\@<>]|\/\*|\{[^}]*\{/.test(value)) throw new Error('只支持本地静态样式');
        const output = [];
        const rest = value.replace(/([^{}]+)\{([^{}]*)\}/g,(_,head,body) => {
            const selectors = head.split(',').map(item => item.trim());
            if (selectors.some(sel => !/^[\w.#*-][\w\s.#>*-]*$/.test(sel))) throw new Error('请选择本面板内的类名或标签');
            const css = declarations(body);
            if (!css) throw new Error('样式中缺少可用属性');
            output.push(selectors.map(sel => scope === '#app' && /^\.app(?:\s|$|\.)/.test(sel)
                ? scope + sel.slice(4) : scope + ' ' + sel).join(',') + '{' + css + '}');
            return '';
        });
        if (rest.trim()) throw new Error('请检查样式括号');
        return output.join('\n');
    }

    // Parse in inert template content, remove network-capable nodes before sanitizing,
    // and append a DOM fragment rather than reparsing the result as HTML.
    function fragment(html, scope, report) {
        const template = document.createElement('template');
        template.innerHTML = html;
        const styles = [];
        for (const el of template.content.querySelectorAll('*')) {
            if (el.localName === 'style') {
                try { styles.push(scopedCss(el.textContent,'.' + scope)); }
                catch { report.add('部分样式已跳过'); }
                el.remove();
                continue;
            }
            if (!tags.includes(el.localName)) {
                report.add('已跳过脚本、资源或交互标签');
                el.remove();
                continue;
            }
            for (const attr of [...el.attributes]) {
                if (attr.name === 'style') el.setAttribute('style',declarations(attr.value));
                else if (attr.name !== 'class') el.removeAttribute(attr.name);
            }
        }
        const clean = DOMPurify.sanitize(template.innerHTML,{
            ALLOWED_TAGS:tags, ALLOWED_ATTR:['style','class'], ALLOW_ARIA_ATTR:false, ALLOW_DATA_ATTR:false,
            RETURN_DOM_FRAGMENT:true
        });
        if (!clean.textContent.trim() && !clean.querySelector('br,hr')) throw new Error('仅有交互内容，已恢复原文');
        const block = clean.querySelector('p,div,pre,table,ul,ol,hr,blockquote,details,figure,h1,h2,h3,h4,h5,h6');
        const wrapper = document.createElement(block ? 'div' : 'span');
        wrapper.className = 'rx-scope ' + scope;
        if (styles.length) {
            const style = document.createElement('style');
            style.textContent = styles.join('\n');
            wrapper.append(style);
        }
        wrapper.append(clean);
        return wrapper;
    }

    function rules(story) {
        const result = [];
        function collect(list, type, id, name, chat) {
            list.forEach((s,index) => {
                const key = JSON.stringify([type,id,index,characterMemoHash(s.find + s.replace)]);
                const enabled = story.regexEnabled?.[key] ?? !s.disabled;
                const supported = (!s.promptOnly || s.markdownOnly) && s.placement.some(p => p === 1 || p === 2);
                const rule = { ...s, key, enabled, supported, source:name, actor:type === 'card' ? id : '' };
                if (s.substitute && chat) rule.find = app.prompt.names(s.find,chat);
                if (chat) rule.replace = app.prompt.names(s.replace,chat);
                result.push(rule);
            });
        }
        const preset = app.preset.active(story);
        if (preset) collect(preset.scripts,'preset',preset.id,'预设 · ' + preset.name,app.binding.findChat(story.members[0]));
        for (const m of story.members) {
            const chat = app.binding.findChat(m);
            if (!chat) continue;
            collect(app.preset.scripts(app.prompt.card(chat)),'card',m.id,'角色卡 · ' + chat.realName,chat);
        }
        return result;
    }

    function applies(rule,v,depth) {
        return rule.enabled && rule.supported && (!v.edited || rule.runOnEdit) &&
            (!rule.actor || v.author === rule.actor || v.role === 'user' && v.audience.includes(rule.actor)) &&
            rule.placement.includes(v.role === 'user' ? 1 : 2) &&
            (rule.minDepth == null || depth >= rule.minDepth) && (rule.maxDepth == null || depth <= rule.maxDepth);
    }
    // A separate worker per independent preview/request keeps rendering cancellation local.
    function isolated(rule, rows) {
        return new Promise((resolve,reject) => {
            const worker = new Worker(new URL('js/modules/offline_regex_worker.js?v=tavern-1',document.baseURI));
            const timer = setTimeout(() => finish({error:'规则超时'}), 600);
            function finish(result) {
                clearTimeout(timer);
                worker.terminate();
                if (result.error) reject(new Error(rule.name + ' · ' + result.error));
                else resolve(result.changed);
            }
            worker.onmessage = event => finish(event.data);
            worker.onerror = event => { event.preventDefault(); finish({error:'规则加载失败'}); };
            worker.postMessage({rule,rows});
        });
    }

    async function transform({story,member,floors,history}) {
        const changes = [];
        for (const rule of rules(story)) {
            if (!rule.enabled || !rule.promptOnly || rule.actor && rule.actor !== member?.id) continue;
            const rows = [];
            for (const [index,floor] of floors.entries()) {
                const v = app.prompt.selected(floor);
                if (applies({...rule,supported:true},v,floors.length-index-1)) {
                    rows.push({index,parts:[{text:history[index].content}]});
                }
            }
            if (!rows.length) continue;
            for (const {index,parts} of await isolated({...rule,asText:true},rows)) {
                const before = history[index].content;
                const after = parts.map(p=>p.text).join('');
                if (!after.trim()) throw new Error(rule.name + ' 会清空一整楼，请先停用该规则');
                if (before === after) continue;
                changes.push({name:rule.name,floor:story.floors.indexOf(floors[index]),before,after});
                history[index].content = after;
            }
        }
        return changes;
    }
    app.regex = { rules, applies, scopedCss, transform };

    app.setupRegex = ui => {
        const { $, state, root, panel, toggle, guard } = ui;
        const { esc } = app.view;
        let job, epoch = 0;
        const reports = new Map();
        const errors = new Map();

        ui.regexList = (actor = '') => {
            const entries = rules(state.story).filter(r => !actor || r.actor === actor);
            const html = entries.map(r => {
                const info = [r.source, r.promptOnly ? (state.story.settings.tavern && state.story.settings.promptRegex ? '请求已开启' : '请求未开启') : '仅显示',
                    r.placement.map(p => ({1:'玩家',2:'回复'})[p] || '跳过位置 ' + p).join('、'),
                    '深度 ' + (r.minDepth ?? 0) + '–' + (r.maxDepth ?? '∞'),errors.get(r.key)].filter(Boolean).join(' · ');
                return `<div class="entry${r.enabled ? '' : ' off'}"><div class="erow"><div class="em"><div class="en">${esc(r.name)}</div>
                    <p class="hint">${esc(info)}</p></div>${toggle(r.name,'data-regex="' + esc(r.key) + '"',r.enabled,!r.supported && !(r.promptOnly && r.placement.some(p=>p===1 || p===2)))}</div></div>`;
            });
            return html.length ? panel(entries.some(r=>r.promptOnly) ? '显示与请求正则' : '显示正则',html.join('')) : '';
        };

        root.addEventListener('change',guard(({target}) => {
            if (!target.matches('[data-regex]')) return;
            return ui.save(s => { s.regexEnabled = { ...s.regexEnabled,[target.dataset.regex]:target.checked }; },{refresh:true});
        }));

        function cancel() {
            job?.abort();
            job = null;
        }

        // Reuse one worker for this render. Each rule gets a separate time limit.
        function run(rule,rows) {
            return new Promise(resolve => {
                if (!job) {
                    const worker = new Worker(new URL('js/modules/offline_regex_worker.js?v=tavern-1',document.baseURI));
                    job = {worker,abort:() => worker.terminate()};
                }
                const worker = job.worker;
                const timer = setTimeout(() => {
                    cancel();
                    resolve({error:'规则超时'});
                },400);
                job.abort = () => {
                    clearTimeout(timer);
                    worker.terminate();
                    resolve({error:'已取消'});
                };
                worker.onmessage = event => {
                    clearTimeout(timer);
                    job.abort = () => worker.terminate();
                    resolve(event.data);
                };
                worker.onerror = event => {
                    event.preventDefault();
                    clearTimeout(timer);
                    worker.terminate();
                    job = null;
                    resolve({error:'显示规则加载失败'});
                };
                worker.postMessage({rule,rows});
            });
        }

        function richText(text, scope, report) {
            const result = document.createDocumentFragment();
            const rich = /<(?:details|div|table|span|summary|pre|blockquote|b|strong|em|ul|ol|h[1-6]|code|br|i)\b/i.test(text);
            if (rich) result.append(fragment(text,scope,report));
            else result.append(document.createTextNode(text));
            const walker = document.createTreeWalker(result,NodeFilter.SHOW_TEXT);
            const nodes = [];
            while (walker.nextNode()) nodes.push(walker.currentNode);
            for (const node of nodes) {
                if (node.parentElement?.closest('style,code,pre')) continue;
                const template = document.createElement('template');
                const escaped = esc(node.data);
                template.innerHTML = escaped.replace(/\x60([^\x60\n]+)\x60|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|~~([^~\n]+)~~|「([^」]+)」|“([^”]+)”|&quot;(.+?)&quot;/g,
                    (all,code,bold,italic,strike) => code ? '<code>'+code+'</code>' : bold ? '<strong>'+bold+'</strong>' :
                        italic ? '<em>'+italic+'</em>' : strike ? '<s>'+strike+'</s>' : '<span class="q">'+all+'</span>')
                    .replace(/^#{1,6} (.+)$/gm,'<strong>$1</strong>').replace(/^&gt; (.+)$/gm,'<blockquote>$1</blockquote>')
                    .replace(/\n/g,'<br>');
                node.replaceWith(template.content);
            }
            return result;
        }
        function paint(target, parts, report, scope, opening) {
            const body = document.createDocumentFragment();
            for (const [i,part] of parts.entries()) {
                if (part.html != null) body.append(fragment(part.html,scope + '-' + i,report));
                else if (opening) body.append(richText(part.text,scope + '-' + i,report));
                else if (part.text) {
                    const template = document.createElement('template');
                    template.innerHTML = ui.format(part.text).slice(3,-4).replace(/<\/p><p>/g,'<br><br>');
                    body.append(template.content);
                }
            }
            target.replaceChildren(body);
        }
        const pending = new WeakMap();
        ui.previewOpening = async (target, story, v, depth) => {
            const stamp = {};
            pending.set(target,stamp);
            let parts = [{text:ui.displayBody(v)}];
            const report = new Set();
            try {
                paint(target,parts,report,'rx-preview-' + v.author.replace(/[^a-z0-9]/gi,''),true);
                for (const rule of rules(story)) {
                    if (!applies(rule,v,depth)) continue;
                    const changed = await isolated(rule,[{index:0,parts}]);
                    if (pending.get(target) !== stamp || !target.isConnected || target.hidden) return;
                    if (changed.length) parts = changed[0].parts;
                }
                paint(target,parts,report,'rx-preview-' + v.author.replace(/[^a-z0-9]/gi,''),true);
            } catch {
                // The original escaped preview stays readable if a rule cannot render.
            }
        };
        ui.cancelPreview = target => pending.delete(target);
        ui.regexReport = id => [...(reports.get(id) || [])].join(' · ');
        ui.stopRegex = () => { epoch++; cancel(); };
        ui.renderRegex = async () => {
            ui.stopRegex();
            const generation = epoch;
            const story = state.story;
            reports.clear();
            if (story.theme.showStatus === false) return;
            const entries = rules(story).filter(r => r.enabled && r.supported);
            if (!entries.length && !story.floors.some(f => f.opening)) return;
            const rows = story.floors.map((f,index) => {
                const v = app.prompt.selected(f);
                reports.set(v.id,new Set());
                return {index,v,parts:[{text:ui.displayBody(v)}]};
            });
            try {
                for (const rule of entries) {
                    const eligible = rows.filter(row => applies(rule,row.v,rows.length-1-row.index));
                    if (!eligible.length) continue;
                    const output = await run(rule,eligible.map(({index,parts}) => ({index,parts})));
                    if (epoch !== generation) return;
                    if (output.error) {
                        errors.set(rule.key,output.error);
                        for (const row of eligible) reports.get(row.v.id).add(rule.name + ' · ' + output.error);
                        continue;
                    }
                    errors.delete(rule.key);
                    for (const {index,parts} of output.changed) {
                        const row = rows[index];
                        row.parts = parts;
                        reports.get(row.v.id).add(rule.name);
                        row.changed = true;
                    }
                }
                const scroll = $('#chatScroll');
                const nearEnd = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 80;
                for (const {index,v,parts,changed} of rows) {
                    const opening = story.floors[index].opening;
                    if (!changed && !opening) continue;
                    const target = $('[data-text="' + index + '"]');
                    const report = reports.get(v.id);
                    try {
                        paint(target,parts,report,'rx-' + index,opening);
                    } catch (error) { report.add(error.message || '已恢复原文'); }
                }
                if (nearEnd) scroll.scrollTop = scroll.scrollHeight;
            } catch {
                if (epoch === generation) ui.toast('显示规则不可用，已保留原文');
            } finally {
                if (epoch === generation) cancel();
            }
        };
    };
})();
