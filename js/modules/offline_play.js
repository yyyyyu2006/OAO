(() => {
    'use strict';
    const app = globalThis.OaoOffline;
    app.setupPlay = ui => {
        const { prompt, binding, generation, request } = app;
        const { $, state, root, host, actions, panels, save, button, panel, field, options, sheet, guard, toast } = ui;
        const { esc, icons } = app.view;
        const input = $('#composerInput');
        const scroll = $('#chatScroll');
        let timer, job, frame, checkingId, lastResult;
        let attempt = 0;
        const unsaved = new Map();
        const drafts = new Map();
        const defaults = ['「」','**','……','（稍后）'];
        const shortcuts = [
            ['preview','拼装预览'],['note','作者注释'],['reading','切换阅读模式'],
            ['export','导出聊天'],['continue','续写'],['regen','重新生成'],['impersonate','代写']
        ];
        const hints = $('#commandHints');
        function showHints() {
            const hits = !input.disabled && /^\/[a-z]*$/i.test(input.value) ?
                shortcuts.filter(([key])=>('/'+key).startsWith(input.value.toLowerCase())) : [];
            hints.hidden = !hits.length;
            hints.innerHTML = hits.map(([key,name])=>'<button data-action="shortcut" data-key="' + key +
                '">/' + key + ' · ' + name + '</button>').join('');
        }
        actions.shortcut = el => {
            const name = el.dataset.key;
            if (!state.story || busyHere() || !shortcuts.some(([key])=>key===name)) return;
            input.value = '';
            input.dispatchEvent(new Event('input'));
            return actions[name]();
        };
        actions.editQuick = () => {
            const current = state.story.quickReplies || defaults;
            const modes = [['draft','填入草稿'],['send','确认后发送'],...shortcuts.map(([k,v])=>[k,v])];
            const rows = (state.story.quickActions || []).map(row=>({...row}));
            const draw = () => {
                $('#quickCustom').innerHTML = rows.map((row,i)=>
                    '<div class="entry" data-q="' + i + '">' +
                    field('按钮名称','<input type="text" maxlength="30" data-label value="' + esc(row.label) + '">') +
                    field('操作','<select data-mode>' + options(modes,row.mode) + '</select>') +
                    '<div data-content' + (['draft','send'].includes(row.mode) ? '' : ' hidden') + '>' +
                    field('内容','<textarea maxlength="240" rows="2">' + esc(row.content) + '</textarea>') + '</div>' +
                    '<button class="btn ghost small" data-remove-quick>移除</button></div>').join('');
            };
            sheet('本档快捷回复',field('每行一条，最多 24 条，每条最多 240 字',
                '<textarea rows="7" id="quickLines" aria-label="本档快捷回复">' + esc(current.join('\n')) + '</textarea>') +
                '<p class="hint">点选短语只填入草稿。输入 / 查看操作，点击按钮才会执行。</p>' +
                button('defaultQuick','填入默认短语') + '<div id="quickCustom"></div>' +
                button('addQuick','添加自定义按钮','ghost small'), '保存', () => {
                    const lines = $('#quickLines').value.split(/\r?\n/).filter(s=>s.trim());
                    if (lines.length > 24 || lines.some(s=>s.length>240)) throw new Error('最多 24 条，每条最多 240 字');
                    if (rows.some(r=>!r.label.trim() || ['draft','send'].includes(r.mode) && !r.content.trim())) {
                        throw new Error('请填好按钮名称和所需内容');
                    }
                    return save(s=>{
                        s.quickReplies = lines;
                        if (rows.length) s.quickActions = rows.map(r=>({...r,label:r.label.trim(),
                            content:['draft','send'].includes(r.mode) ? r.content : ''}));
                        else delete s.quickActions;
                    });
                });
            draw();
            const list = $('#quickCustom');
            list.oninput = list.onchange = ({target})=>{
                const box = target.closest('[data-q]');
                if (!box) return;
                const row = rows[Number(box.dataset.q)];
                row.label = box.querySelector('[data-label]').value;
                row.content = box.querySelector('textarea').value;
                row.mode = box.querySelector('select').value;
                box.querySelector('[data-content]').hidden = !['draft','send'].includes(row.mode);
            };
            list.onclick = event=>{
                const del = event.target.closest('[data-remove-quick]');
                if (!del) return;
                rows.splice(Number(del.closest('[data-q]').dataset.q),1);
                draw();
            };
            $('#sheet [data-action="addQuick"]').onclick = ()=>{
                if (rows.length>=24) return toast('最多添加 24 个按钮');
                rows.push({label:'',mode:'draft',content:''});
                draw();
                list.querySelector('[data-q]:last-child input').focus();
            };
        };
        actions.defaultQuick = () => { $('#quickLines').value = defaults.join('\n'); };
        const streamKey = id => 'oao-offline-stream:' + id;

        // Reload can tear down the stream before the request's catch block runs.
        // This tab's last visible fragment is a draft, never an accepted floor.
        function checkpoint() {
            if (job?.progress) {
                try { sessionStorage.setItem(streamKey(job.storyId),JSON.stringify(job.progress)); }
                catch { /* The committed pending request still allows a manual retry. */ }
            }
            const story = state.story;
            if (state.active && story && !busyHere() && input.value !== story.draft) {
                rememberDraft(story,input.value);
            }
        }

        // Hold a failed input separately from streaming fragments. Restore it only on
        // the exact story version the player was editing, never over a newer draft.
        function rememberDraft(story, value) {
            const key = 'oao-offline-input:' + story.id;
            if (value === story.draft) {
                drafts.delete(story.id);
                try { sessionStorage.removeItem(key); } catch { /* optional storage */ }
                return;
            }
            const entry = {stamp:story.stamp,value};
            drafts.set(story.id,entry);
            try { sessionStorage.setItem(key,JSON.stringify(entry)); } catch { /* keep in memory */ }
        }

        ui.clearRecovery = id => {
            drafts.delete(id);
            unsaved.delete(id);
            try {
                sessionStorage.removeItem('oao-offline-input:' + id);
                sessionStorage.removeItem('offline-recovery:' + id);
                sessionStorage.removeItem(streamKey(id));
            } catch { /* optional storage */ }
        };

        function currentChat() {
            const member = state.story?.members[0];
            return member && binding.findChat(member);
        }

        function connection() {
            try {
                const config = request.config(currentChat(), state.story?.settings);
                const checking = !!checkingId && checkingId === state.story?.id;
                const match = !checking && lastResult && lastResult.id === state.story?.id &&
                    sameConnection(lastResult.config, config);
                return { config, checking, tested: !!match && lastResult.ok, failed: !!match && !lastResult.ok };
            } catch (error) { return { error: error.message }; }
        }
        ui.connection = connection;

        function sameConnection(a, b) {
            return a && b && ['url', 'provider', 'model', 'key', 'streamEnabled'].every(key => a[key] === b[key]);
        }
        function recordResult(id, config, token, ok) {
            if (token !== attempt || id !== state.story?.id || !sameConnection(config, connection().config)) return false;
            lastResult = { id, config, ok };
            return true;
        }
        function connectionLabel() {
            const { config, error, checking, tested, failed } = connection();
            const status = checking ? '测试中' : tested ? '已连接' : failed ? '连接失败' : '待测试';
            return error || status + ' · ' + (config.model || '请先设置 API');
        }

        function format(text) {
            return text.split(/\n{2,}/).map(p => '<p>' + esc(p).replace(/\n/g, '<br>')
                .replace(/\*([^*]+)\*/g, '<em>$1</em>')
                .replace(/「([^」]+)」|“([^”]+)”|&quot;(.+?)&quot;/g, '<span class="q">$&</span>') + '</p>').join('');
        }
        ui.format = format;

        // Presentation only. Keep the original version available to edit, retry and export.
        function displayParts(text, reasoning = '', partial = false) {
            const view = state.story?.settings.thoughtView || 'fold';
            const notes = reasoning ? [reasoning] : [];
            let unfinished = false;
            let body = text
                .replace(/<!--[\s\S]*?-->/g, '')
                .replace(/<completion_check\b[^>]*>[\s\S]*?<\/completion_check\s*>/gi, '')
                .replace(/<content\b[^>]*>|<\/content\s*>/gi, '')
                .replace(/<p\b[^>]*>/gi, '\n')
                .replace(/<\/p\s*>/gi, '\n');
            body = body.replace(/<(think|thinking|reasoning|story-record)\b[^>]*>([\s\S]*?)(<\/\1\s*>|$)/gi,
                (_, tag, inner, end) => {
                    if (!end) unfinished = true;
                    notes.push(inner.trim());
                    return '';
                });
            const show = notes.length && (view !== 'hide' || unfinished && !partial);
            const summary = unfinished ? '未闭合的思考段 · 查看原文' : '思考过程';
            const details = show ? `<details class="reasoning"${view === 'show' ? ' open' : ''}>
                <summary>${summary}</summary><div class="r-body">${esc(notes.join('\n\n'))}</div></details>` : '';
            return { body, details };
        }
        ui.displayBody = v => v.role === 'user' ? v.text : displayParts(v.text).body;

        function article(floor, i) {
            const story = state.story;
            const v = prompt.selected(floor);
            const user = v.role === 'user';
            const m = story.members.find(m => m.id === v.author);
            const author = m && binding.findChat(m);
            const name = user ? story.members[0].player.name || '我' : v.role === 'narrator' ? '旁白' :
                story.members.length > 1 && m ? app.group.label(story,m) : ui.label(author);
            const tokens = v.usage?.completion_tokens || v.usage?.candidatesTokenCount;
            const { body, details } = user ? {body:v.text, details:''} : displayParts(v.text, v.reasoning);
            return `<article class="mes${user ? ' user' : ''}${floor.hidden ? ' hidden-mes' : ''}${i === story.floors.length - 1 ? ' is-last' : ''}" data-mes="${i}"${story.theme.reading ? ' tabindex="0"' : ''}>
                ${ui.avatar(name, user ? currentChat()?.myAvatar : author?.avatar)}<div class="body">
                <div class="mes-head"><span class="name">${esc(name)}</span><span class="mes-tag">${user ? 'PLAYER' : v.role === 'narrator' ? '旁白' : '角色'}</span>
                <span class="mes-dots"></span><span class="floor">#${i}</span><span class="floor">${esc(tokens || '≈' + prompt.estimate(v.text))}t</span></div>
                <div class="mes-meta"><span class="mt">${new Date(v.time).toLocaleString()}</span>
                ${floor.hidden ? '<span class="flag">已隐藏 · 不进上下文</span>' : ''}
                ${v.private ? '<span class="flag">' + (v.audience.length ? '私语' : '仅自己') + '</span>' : ''}</div>
                ${details}<div class="mes-text" data-text="${i}">${format(body)}</div>
                <div class="mes-foot">${ui.floorButtons?.(floor, i) || ''}</div></div></article>`;
        }

        // Temporary text belongs to this request only. Never write it into a version.
        function inline(story) {
            return story?.settings.inlineStream && story.pending && story.pending.mode !== 'impersonate';
        }

        function renderStream() {
            if (!busyHere() || !inline(state.story)) return;
            const story = state.story;
            const pending = story.pending;
            const progress = job.progress;
            const nearEnd = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 80;
            let target = $('#liveStoryText');
            if (!target) {
                const who = pending.speakers[pending.index];
                const member = story.members.find(m => m.id === who);
                const name = member ? binding.memberLabel(story, member) : '旁白';
                const i = story.floors.findIndex(f => f.id === pending.source);
                const label = pending.mode === 'continue' ? '续写中' : i >= 0 ? '新版本' : pending.audience ? '私语中' : '生成中';
                const live = document.createElement(i < 0 ? 'article' : 'div');
                if (i < 0) live.className = 'mes';
                const avatar = i < 0 ? ui.avatar(name, member && binding.findChat(member)?.avatar) : '';
                live.innerHTML = avatar + '<div class="body"><div class="mes-head"><span class="name">' + esc(name) +
                    '</span><span class="mes-tag">' + label + '</span></div><div id="liveStoryText" class="mes-text" style="white-space:pre-wrap"></div></div>';
                if (i < 0) $('#chatBody').append(live);
                else {
                    const body = $('[data-mes="' + i + '"] .body');
                    if (pending.mode !== 'continue') {
                        body.querySelector('.mes-text').hidden = true;
                        const reasoning = body.querySelector('.reasoning');
                        if (reasoning) reasoning.hidden = true;
                    }
                    body.querySelector('.mes-foot').before(live);
                }
                target = $('#liveStoryText');
            }
            const text = progress?.stamp === story.stamp ? progress.text : '';
            // Incomplete control tags can span chunks. Keep ordinary comparisons such as "2 < 3".
            const partial = text.replace(/<!--[\s\S]*?(?:-->|$)/g, '')
                .replace(/<completion_check\b[^>]*>[\s\S]*?(?:<\/completion_check\s*>|$)/gi, '')
                .replace(/<\/?[a-z!][^<>]*$/i, '');
            target.textContent = (story.settings.thoughtView === 'show' ? text : displayParts(partial,'',true).body) || '正在生成…';
            if (nearEnd) scroll.scrollTop = scroll.scrollHeight;
        }

        function scrollEnd() {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => { scroll.scrollTop = scroll.scrollHeight; });
        }

        function renderFloors(bottom) {
            const story = state.story;
            const nearEnd = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 80;
            const title = `<div class="scene-head"><div class="sh-main"><div class="sh-en">OFFLINE STORY</div>
                <div class="sh-t">${esc(story.title)}</div><div class="sh-s">${esc([story.scene, ui.people(story)].filter(Boolean).join(' · '))}</div></div>
                <div class="sh-num"><b>${story.floors.length}</b><span>FLOORS</span></div></div>`;
            const pending = story.pending;
            const fragment = pending && !busyHere() ? displayParts(pending.fragment || '') : null;
            const problem = pending && !busyHere() ? `<div class="panel"><h3>${esc(pending.error || '上次生成中断')}</h3>
                <p class="note">${esc(pending.model)} · 第 ${pending.index + 1} / ${pending.speakers.length} 次</p>
                ${fragment.details}<div class="mes-text">${format(fragment.body)}</div>
                <div class="btn-row">${button('retry','重试','primary')}
                ${pending.fragment ? button('recover','复制片段') + button('resume','从片段续写') : ''}${button('discard','结束本轮')}</div></div>` : '';
            const recovery = unsaved.get(story.id);
            const backup = recovery ? panel('未保存的片段', `<textarea readonly>${esc(recovery)}</textarea>${button('saveFragment','复制片段')}`) : '';
            const undo = story.beforeImpersonate != null ? button('undoDraft','取消代写') : '';
            $('#chatBody').innerHTML = title + story.floors.map(article).join('') + problem + backup + undo;
            ui.renderRegex?.();
            renderStream();
            if (bottom || nearEnd) scrollEnd();
        }
        ui.renderFloors = renderFloors;
        $('#chatBody').addEventListener('click',event=>{
            const article = event.target.closest('[data-mes]');
            if (!article || !state.story?.theme.reading || event.target.closest('button,summary,a,input,textarea,select')) return;
            article.focus({preventScroll:true});
        });
        ui.locateFloor = i => {
            cancelAnimationFrame(frame);
            const floor = $('[data-mes="' + i + '"]');
            if (!floor) return;
            floor.tabIndex = -1;
            floor.focus({preventScroll:true});
            floor.scrollIntoView({block:'center'});
        };

        function busyHere() { return job && job.storyId === state.story?.id; }
        ui.busyHere = busyHere;

        function updateSend() {
            const active = !!busyHere();
            input.disabled = !state.story || active;
            showHints();
            root.querySelectorAll('[data-action="quick"]').forEach(el => { el.disabled = input.disabled; });
            $('#sendBtn').disabled = !active && (!!job || !state.story || !input.value.trim());
            $('#sendBtn').innerHTML = active ? icons.stop : icons.send;
            $('#sendBtn').setAttribute('aria-label', active ? '停止' : '发送');
            $('#typing').classList.toggle('on', active && !inline(state.story));
            input.style.height = 'auto';
            input.style.height = Math.min(150, input.scrollHeight) + 'px';
        }
        ui.updateSend = updateSend;

        async function flushDraft() {
            clearTimeout(timer);
            const story = state.story;
            if (!story || busyHere()) return;
            const draft = input.value;
            if (draft === story.draft) {
                if (drafts.has(story.id)) rememberDraft(story,draft);
                return;
            }
            try {
                const saved = await save(row => { row.draft = draft; }, { render: false });
                rememberDraft(saved,saved.draft);
            } catch (error) {
                rememberDraft(story,draft);
                throw error;
            }
        }
        ui.flushDraft = flushDraft;

        function onSaved(row) {
            job.progress = null;
            try { sessionStorage.removeItem(streamKey(row.id)); } catch { /* optional storage */ }
            if (state.story?.id !== row.id) return;
            state.story = row;
            state.list = [row, ...state.list.filter(s => s.id !== row.id)];
            input.value = row.draft;
            $('#typingText').textContent = '正在生成…';
            ui.render(!row.settings.inlineStream);
        }

        async function generate(params = {}) {
            if (job || !state.story) return;
            const sending = !params.retry && !params.mode;
            const text = sending ? input.value.trim() : '';
            if (sending && !text) return;
            if (state.story.pending && !params.retry) throw new Error('请先重试或结束未完成的一轮');
            clearTimeout(timer);
            const draft = input.value;
            const startingStory = state.story;
            let accepted = false;
            const controller = new AbortController();
            job = { storyId: state.story.id, controller };
            state.busy = true;
            updateSend();
            try {
                const saved = await save(row => {
                    row.draft = draft;
                    if (sending) delete row.beforeImpersonate;
                    generation.begin(row, text, params);
                }, { scroll: true, start:true });
                accepted = true;
                rememberDraft(saved,saved.draft);
                if (state.story?.id === saved.id) {
                    input.value = saved.draft;
                    ui.updateTurnCount();
                }
                if (!saved.pending) return;
                const config = busyHere() && connection().config;
                const token = ++attempt;
                await generation.run(saved, {
                    signal: controller.signal,
                    onSaved,
                    onNotice(message) { if (busyHere()) toast(message); },
                    onText(text, story) {
                        job.progress = { stamp:story.stamp, text };
                        if (state.story?.id !== story.id) return;
                        if (inline(story)) {
                            if (!job.paint) {
                                const current = job;
                                current.paint = requestAnimationFrame(() => {
                                    current.paint = 0;
                                    if (current === job) renderStream();
                                });
                            }
                            return;
                        }
                        const nearEnd = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 100;
                        $('#typingText').textContent = story.settings.thoughtView === 'show' ? text :
                            displayParts(text, '', true).body.trim() || '正在生成…';
                        if (nearEnd) scrollEnd();
                    }
                });
                if (busyHere() && !state.story.pending) recordResult(saved.id, config, token, true);
            } catch (error) {
                if (!accepted) rememberDraft(startingStory,draft);
                if (error.recovery?.text) {
                    unsaved.set(error.recovery.storyId, error.recovery.text);
                    try { sessionStorage.setItem('offline-recovery:' + error.recovery.storyId, error.recovery.text); } catch { /* keep in memory */ }
                }
                throw error;
            } finally {
                const here = busyHere();
                state.busy = false;
                if (job.paint) cancelAnimationFrame(job.paint);
                job = null;
                if (here) {
                    ui.render(!state.story.settings.inlineStream);
                    if (state.story.pending?.error) toast(state.story.pending.error);
                }
                updateSend();
            }
        }
        ui.generate = generate;
        ui.onSelect = () => {
            $('#typingText').textContent = '正在生成…';
            const id = state.story?.id;
            if (!id) return;
            try {
                const saved = sessionStorage.getItem(streamKey(id));
                if (saved && !busyHere()) {
                    const progress = JSON.parse(saved);
                    const story = state.story;
                    if (story.pending && story.stamp === progress.stamp && typeof progress.text === 'string') {
                        story.pending.fragment = progress.text;
                    } else sessionStorage.removeItem(streamKey(id));
                }
                const recovered = sessionStorage.getItem('offline-recovery:' + id);
                if (recovered) unsaved.set(id, recovered);
                const draft = sessionStorage.getItem('oao-offline-input:' + id);
                if (draft) drafts.set(id,JSON.parse(draft));
            } catch { /* optional */ }
            const draft = drafts.get(id);
            if (draft?.stamp === state.story.stamp && typeof draft.value === 'string') {
                input.value = draft.value;
                toast('已恢复上次输入，待保存');
            } else if (draft?.value) {
                sheet('存档已有更新',field('上次待保存的输入',`<textarea readonly>${esc(draft.value)}</textarea>`),
                    '复制输入', () => copy(draft.value));
            }
        };

        async function copy(text) {
            try {
                await navigator.clipboard.writeText(text);
                toast('已复制');
            } catch {
                sheet('复制文本', `<div class="field"><textarea readonly>${esc(text)}</textarea></div>`);
                $('#sheet textarea').select();
            }
        }
        ui.copy = copy;
        actions.retry = () => generate({ retry: true });
        actions.resume = () => generate({ retry:true, resume:true });
        actions.undoDraft = async () => {
            const row = await save(s => { s.draft = s.beforeImpersonate || ''; delete s.beforeImpersonate; });
            if (row.id === state.story?.id) { input.value = row.draft; updateSend(); }
        };
        actions.discard = async () => {
            const row = await save(s => { delete s.pending; });
            try { sessionStorage.removeItem(streamKey(row.id)); } catch { /* optional storage */ }
        };
        actions.recover = () => copy(state.story.pending.fragment);
        actions.saveFragment = () => copy(unsaved.get(state.story.id));

        input.addEventListener('input', () => {
            updateSend();
            ui.updateTurnCount();
            clearTimeout(timer);
            timer = setTimeout(guard(flushDraft), 450);
        });
        input.addEventListener('keydown', guard(event => {
            if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            return generate();
        }));
        $('#sendBtn').onclick = guard(() => busyHere() ? job.controller.abort() : generate());

        function closePlus() {
            $('#optMenu').classList.remove('on');
            $('#optBtn').classList.remove('on');
            $('#optBtn').setAttribute('aria-expanded', 'false');
        }
        ui.closePlus = closePlus;

        function showPlus() {
            if ($('#optMenu').classList.contains('on')) return closePlus();
            const commands = [
                ['regen','refresh',state.story?.floors.at(-1)?.opening ? '生成新开场 · 模型' : '重新生成'], ['continue','continueIc','续写'], ['impersonate','wand','代写'],
                ...(['pool','natural'].includes(state.story?.groupMode) ? [['nextTurn','chats','下一位发言']] : []),
                ['new','plus','新聊天'], ['wordTarget','edit','正文字数'], ['note','note','作者注释'], ['preview','eye','拼装预览'], ['export','download','导出聊天']
            ];
            const items = commands.filter(([key]) => actions[key] && (state.story || key === 'new')).map(([key,icon,name]) =>
                `<button class="opt-item" role="menuitem" data-action="${key}">${icons[icon]}<span>${name}</span></button>`);
            const story = state.story;
            const quick = story ? (story.quickReplies || defaults).map(text =>
                `<button data-action="quick" data-value="${esc(text)}"${busyHere() ? ' disabled' : ''}>${esc(text)}</button>`).join('') : '';
            const custom = (story?.quickActions || []).map((item,i)=>
                '<button data-action="quick" data-custom="' + i + '"' + (busyHere() ? ' disabled' : '') + '>' +
                esc(item.label) + (item.mode === 'send' ? ' · 发送' : '') + '</button>').join('');
            const info = ui.meta?.() || (story ? '内置预设 · ' + story.floors.length + ' 楼' : '');
            $('#optMenu').innerHTML = `<div class="plus-lab">快捷回复${story ? '<button data-action="editQuick" aria-label="编辑本档快捷回复">编辑</button>' : ''}</div>
                <div class="plus-quick">${quick}${custom}</div><div class="sep"></div>${items.join('')}
                <div class="sep"></div><div class="plus-meta">${esc(info)}</div>`;
            $('#optMenu').classList.add('on');
            $('#optBtn').classList.add('on');
            $('#optBtn').setAttribute('aria-expanded', 'true');
        }
        actions.quick = el => {
            if (!state.story || busyHere()) return;
            const item = state.story.quickActions?.[Number(el.dataset.custom)];
            if (item && item.mode !== 'draft') {
                const id = state.story.id;
                const label = shortcuts.find(([key])=>key === item.mode)?.[1];
                if (!label && item.mode !== 'send') return;
                if (item.mode === 'send' && input.value.trim()) throw new Error('请先处理当前草稿');
                return sheet(item.label,'<p class="sub">' + esc(label || item.content) + '</p>',label || '确认发送',()=>{
                    if (job || state.story?.id !== id || state.story.pending) throw new Error('请先结束生成或重新选择按钮');
                    ui.closeSheet();
                    if (label) return actions[item.mode]();
                    input.value = item.content;
                    input.dispatchEvent(new Event('input'));
                    return generate();
                });
            }
            const start = input.selectionStart;
            const text = item?.content ?? el.dataset.value;
            if (text == null) return;
            input.setRangeText(text, start, input.selectionEnd, 'end');
            if (['「」','**'].includes(text)) input.setSelectionRange(start + 1, start + 1);
            input.focus();
            input.dispatchEvent(new Event('input'));
        };
        actions.note = () => ui.drawer('note');
        $('#optBtn').onclick = showPlus;
        root.addEventListener('click', event => {
            if (!event.target.closest('#optBtn')) closePlus();
        }, true);

        panels.api = () => {
            const settings = state.story.settings;
            const routes = [['inherit','跟随角色聊天设置'], ['main','OωO 主 API'],
                ...(db.apiPresets || []).map(p => ['preset:' + p.name, p.name])];
            return panel('连接状态', `<p id="connectionStatus" class="note">${esc(connectionLabel())}</p>` +
                field('连接方式', `<select id="route">${options(routes, settings.route || 'inherit')}</select>`) +
                field('线下模型', `<input type="text" id="offlineModel" placeholder="跟随所选连接" value="${esc(settings.model)}">`) +
                '<div class="field"><select hidden aria-label="可用模型" id="modelList"></select>' +
                button('fetchModels','拉取模型','ghost small') + '</div>' +
                field('思考过程', `<select id="thoughtView">${options([['fold','默认折叠'],['hide','隐藏'],['show','展开']], settings.thoughtView || 'fold')}</select>`) +
                field('输出', `<select id="streaming">${options([['auto','跟随聊天设置'],['true','流式输出'],['false','一次返回']], settings.streaming ?? 'auto')}</select>`) +
                field('上下文预算（估算 token）', `<input type="text" inputmode="numeric" id="contextLimit" value="${esc(settings.context || app.preset.active(state.story)?.context || 16000)}">`) +
                `<div class="btn-row">${button('saveApi','保存','primary') + button('checkApi','测试连接 · 1 次','ghost', checkingId ? 'disabled' : '')}</div>`) +
                panel('阅读显示 · 本档即时生效', [['inlineStream','在楼层内显示生成进度'],['richFloors','全楼层 Markdown 排版']].map(([id,label]) =>
                    '<div class="toggle-row"><div class="tm"><b>' + label + '</b></div>' +
                    ui.toggle(label,'id="' + id + '"',settings[id]) + '</div>').join(''));
        };

        // Display preferences must not pin the current context limit or save pending API edits.
        root.addEventListener('change',guard(async ({target})=>{
            const key = target.id;
            if (!['inlineStream','richFloors'].includes(key)) return;
            target.disabled = true;
            try {
                if (state.busy) throw new Error('请先完成或停止当前生成');
                const enabled = target.checked;
                const row = await save(s=>{
                    if (enabled) s.settings[key] = true;
                    else delete s.settings[key];
                },{render:false});
                if (state.story?.id === row.id && key === 'richFloors') renderFloors(false);
            } catch (error) {
                target.checked = !!state.story?.settings[key];
                throw error;
            } finally { target.disabled = false; }
        }));

        let modelFetch;
        ui.cancelModels = () => {
            modelFetch?.abort();
            modelFetch = null;
        };
        root.addEventListener('change', ({ target }) => {
            if (target.id === 'route') {
                ui.cancelModels();
                $('#modelList').hidden = true;
                $('#modelList').replaceChildren();
                $('#offlineModel').value = '';
                $('[data-action="fetchModels"]').disabled = false;
                try {
                    const config = request.config(currentChat(), { route:target.value });
                    $('#offlineModel').placeholder = config.model || '跟随所选连接';
                } catch { $('#offlineModel').placeholder = '跟随所选连接'; }
            }
            if (target.id === 'modelList') $('#offlineModel').value = target.value;
            if (target.id === 'offlineModel') $('#modelList').value = target.value;
        });
        actions.fetchModels = async el => {
            const config = request.config(currentChat(), { route:$('#route').value });
            const controller = new AbortController();
            modelFetch = controller;
            const timeout = setTimeout(() => controller.abort(), 20000);
            const list = $('#modelList');
            el.disabled = true;
            try {
                const data = await request.models(config, controller.signal);
                if (modelFetch !== controller || !el.isConnected) return;
                if (!updateApiModelOptions(list, data, config.provider, false, false)) {
                    throw new Error('接口未提供模型列表，可手动填写模型');
                }
                list.options[0].textContent = '选择模型';
                list.value = $('#offlineModel').value || config.model || '';
                if (list.selectedIndex < 0) list.selectedIndex = 0;
                list.hidden = false;
                list.focus({preventScroll:true});
            } catch (error) {
                if (modelFetch === controller && el.isConnected) throw error;
            } finally {
                clearTimeout(timeout);
                if (modelFetch === controller) modelFetch = null;
                el.disabled = false;
            }
        };

        actions.saveApi = () => save(row => {
            const context = Number($('#contextLimit').value);
            if (!Number.isInteger(context) || context < 1024 || context > 2000000) throw new Error('上下文预算请填 1024 到 2000000 之间的整数');
            Object.assign(row.settings, { route: $('#route').value, model: $('#offlineModel').value.trim(), context });
            row.settings.thoughtView = $('#thoughtView').value;
            if ($('#streaming').value === 'auto') delete row.settings.streaming;
            else row.settings.streaming = $('#streaming').value === 'true';
        }, { refresh: true });
        actions.checkApi = async el => {
            if (checkingId || !state.story) return;
            const id = state.story.id;
            checkingId = id;
            el.disabled = true;
            const token = ++attempt;
            let config;
            try {
                const saved = await actions.saveApi();
                if (state.story?.id !== id) return;
                config = request.config(currentChat(), saved.settings);
                const packet = request.prepare(config, { messages: [{ role: 'user', content: '回复 OK' }], params: { maxTokens: 64 } });
                await request.send(config, packet, { timeout: 20000 });
                if (recordResult(id, config, token, true)) toast('连接成功');
            } catch (error) {
                if (config) recordResult(id, config, token, false);
                throw error;
            } finally {
                checkingId = null;
                el.disabled = false;
                const testButton = $('[data-action="checkApi"]');
                if (testButton) testButton.disabled = false;
                ui.top();
                const label = $('#connectionStatus');
                if (label) label.textContent = connectionLabel();
            }
        };

        function viewport() {
            const vv = window.visualViewport;
            const focused = root.activeElement?.matches('input, textarea, select');
            const raised = vv && focused && innerHeight - vv.height > 80;
            if (!state.active || !raised) {
                host.style.removeProperty('height');
                host.style.removeProperty('flex');
                host.style.removeProperty('transform');
                return;
            }
            host.style.height = Math.floor(vv.height) + 'px';
            host.style.flex = 'none';
            host.style.transform = 'translateY(' + Math.round(vv.offsetTop) + 'px)';
            if (root.activeElement === input) scrollEnd();
        }
        ui.viewport = viewport;
        window.visualViewport?.addEventListener('resize', viewport);
        window.visualViewport?.addEventListener('scroll', viewport);
        root.addEventListener('focusout', () => requestAnimationFrame(viewport));
        root.addEventListener('focusin', viewport);
        window.addEventListener('pagehide',checkpoint);
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) return;
            checkpoint();
            if (state.active) guard(flushDraft)();
        });
    };
})();
