(() => {
    'use strict';
    const app = globalThis.OaoOffline;

    app.mount = async function () {
        const { store, binding, view } = app;
        const { icons, esc, tabs } = view;
        const host = document.getElementById('oao-offline-screen');
        const root = await view.mountView(host);
        const $ = selector => root.querySelector(selector);
        const state = { story: null, list: [], filter: 'all', drawer: '', active: false, busy: false };
        const panels = {};
        const actions = {};
        let toastTimer, focusBeforeSheet, entry = 0;
        let writes = Promise.resolve();

        function toast(message) {
            const node = $('#toast');
            node.textContent = message;
            node.classList.add('on');
            clearTimeout(toastTimer);
            toastTimer = setTimeout(() => node.classList.remove('on'), 3500);
        }

        function guard(handler) {
            return async event => {
                try { await handler(event); }
                catch (error) {
                    const quota = error.name === 'QuotaExceededError' || /QuotaExceededError/.test(error.message);
                    toast(quota ? '本机存储空间不足，本次内容待保存。请释放空间后重试。' : error.message || '未能完成操作，请重试');
                }
            };
        }

        function avatar(name, url) {
            const image = /^(?:https?:\/\/|data:image\/(?:png|jpeg|gif|webp);|assets\/)/i.test(url || '')
                ? `<img alt="" src="${esc(url)}">` : esc(Array.from(name || '？')[0]);
            return `<span class="ava">${image}</span>`;
        }

        function label(chat) {
            return chat?.realName || chat?.remarkName || '待重绑';
        }

        function people(story) {
            return story.members.map(member => binding.memberLabel(story,member)).join(' · ');
        }

        function button(action, title, kind = 'ghost', attrs = '') {
            return `<button class="btn ${kind}" data-action="${action}" ${attrs}>${esc(title)}</button>`;
        }

        function panel(title, content) {
            return `<section class="panel"><h3>${esc(title)}</h3>${content}</section>`;
        }

        function field(title, html) {
            return `<div class="field"><label>${esc(title)}</label>${html}</div>`;
        }

        function options(pairs, selected) {
            return pairs.map(([value, name]) => `<option value="${esc(value)}"${String(value) === String(selected) ? ' selected' : ''}>${esc(name)}</option>`).join('');
        }

        function closeSheet() {
            if (!$('#overlay').classList.contains('on')) return;
            ui.cancelSummary?.();
            $('#overlay').classList.remove('on');
            $('#sheet').replaceChildren();
            if (focusBeforeSheet?.isConnected) focusBeforeSheet.focus({preventScroll:true});
            else if (state.drawer) $('#drawerClose').focus({preventScroll:true});
            else if (state.active) $('#composerInput').focus({preventScroll:true});
            focusBeforeSheet = null;
        }

        function sheet(title, html, primary, apply) {
            ui.cancelSummary?.();
            if (!$('#overlay').classList.contains('on')) focusBeforeSheet = root.activeElement;
            const box = $('#sheet');
            box.innerHTML = `<h3 id="sheetTitle">${esc(title)}</h3>${html}
                <div class="btn-row" style="margin-top:20px">
                    ${primary ? '<button class="btn primary" id="sheetApply">' + esc(primary) + '</button>' : ''}
                    <button class="btn ghost" data-action="cancel" id="sheetCancel">${primary ? '取消' : '关闭'}</button>
                </div>`;
            box.setAttribute('aria-labelledby', 'sheetTitle');
            $('#overlay').classList.add('on');
            if (primary) {
                const submit = $('#sheetApply');
                submit.onclick = guard(async () => {
                    submit.disabled = true;
                    try {
                        const keep = await apply();
                        if (keep !== false && submit.isConnected) closeSheet();
                    } finally { submit.disabled = false; }
                });
            }
            box.focus({ preventScroll: true });
            box.scrollTop = 0;
        }

        function closePanels() {
            const last = state.drawer;
            ui.cancelModels?.();
            const inSide = $('#sidebar').classList.contains('on');
            $('#toast').classList.remove('on');
            $('#scrim').classList.remove('on');
            $('#sidebar').classList.remove('open', 'on');
            $('#drawer').classList.remove('open', 'on');
            state.drawer = '';
            for (const el of root.querySelectorAll('[data-drawer]')) {
                el.classList.remove('on');
                el.setAttribute('aria-pressed', 'false');
            }
            if (state.active && last) $('[data-drawer="' + last + '"]')?.focus({preventScroll:true});
            if (state.active && inSide) $('#chatsBtn')?.focus({preventScroll:true});
        }

        function slide(selector) {
            const node = $(selector);
            node.classList.add('open');
            node.getBoundingClientRect();
            node.classList.add('on');
            $('#scrim').classList.add('on');
        }

        function sidebar() {
            closeSheet();
            closePanels();
            renderSidebar();
            if (host.clientWidth <= 1023) slide('#sidebar');
            else $('#app').classList.remove('side-collapsed');
            $('#newChatBtn').focus({preventScroll:true});
        }

        function drawer(id, reset = true) {
            const tab = tabs.find(t => t.id === id);
            if (!tab) return;
            if (state.drawer !== id) {
                closePanels();
                slide('#drawer');
                $('#drawerClose').focus({preventScroll:true});
            }
            state.drawer = id;
            $('#drawerTitle').textContent = tab.label;
            $('#drawerEn').textContent = tab.en;
            const icon = $('[data-drawer="' + id + '"]');
            icon?.classList.add('on');
            icon?.setAttribute('aria-pressed', 'true');
            const body = $('#drawerBody');
            const top = body.scrollTop;
            const restoreFocus = body.contains(root.activeElement);
            const entries = !reset && $('#presetEntries');
            const entryTop = entries?.scrollTop;
            body.innerHTML = !state.story ? panel('开始剧情', button('new', '新建剧情', 'primary')) : panels[id]();
            if (entries && $('#presetEntries')) $('#presetEntries').scrollTop = entryTop;
            body.scrollTop = reset ? 0 : top;
            if (restoreFocus || !root.activeElement) $('#drawerClose').focus({preventScroll:true});
            ui.afterPanel?.(id);
        }

        function top() {
            const story = state.story;
            $('#topTitle').textContent = story?.title || '线下';
            $('#topSub').textContent = story ? people(story) : '';
            const api = ui.connection?.();
            const tabButton = t => `<button class="icon-btn${state.drawer === t.id ? ' on' : ''}" data-drawer="${t.id}"
                aria-pressed="${state.drawer === t.id}" aria-label="${t.label}" title="${t.label}">${icons[t.icon]}
                ${t.id === 'api' ? '<span class="conn-dot' + (api?.tested ? '' : ' is-off') + '"></span>' : ''}</button>`;
            $('#topLeft').innerHTML = `<button class="icon-btn" id="chatsBtn" data-action="sidebar" aria-label="聊天记录与角色">${icons.chats}</button>` +
                tabs.slice(0, 3).map(tabButton).join('');
            $('#topRight').innerHTML = tabs.slice(3).map(tabButton).join('');
            ui.members?.();
        }

        function renderSidebar() {
            const query = $('#sideSearch').value.trim().toLowerCase();
            const list = state.list.filter(story => {
                const type = story.members.length > 1 ? 'group' : 'single';
                return (state.filter === 'all' || state.filter === type) &&
                    (story.title + people(story) + story.scene).toLowerCase().includes(query);
            });
            const segments = [['all','全部'], ['single','单人'], ['group','群像']].map(([value, name]) =>
                `<button data-action="filter" data-value="${value}" class="${state.filter === value ? 'on' : ''}">${name}</button>`);
            const rows = list.map(story => {
                const avatars = story.members.slice(0, 3).map(m => {
                    const chat = binding.findChat(m);
                    return avatar(label(chat), chat?.avatar);
                }).join('');
                const last = story.floors.findLast(f => !f.hidden);
                const snippet = last?.versions[last.selected].text.slice(0, 80) || story.scene;
                return `<div class="chat-row${story.id === state.story?.id ? ' on' : ''}" data-chat="${esc(story.id)}" role="button" tabindex="0" data-action="open">
                    <span class="avatars">${avatars}</span><span class="main">
                    <span class="t"><span class="nm">${esc(story.title)}</span><span class="badge">${story.members.length > 1 ? '群像' : '单人'}</span></span>
                    <span class="who" style="display:block">${esc(people(story))}</span>
                    <span class="last" style="display:block">${esc(snippet)}</span>
                    <span class="meta">${story.floors.length} 楼 · ${new Date(story.updatedAt).toLocaleDateString()}</span></span>
                    <span class="row-acts"><button data-action="rename" aria-label="重命名聊天">${icons.edit}</button>
                    <button data-action="delete" aria-label="删除聊天">${icons.trash}</button></span></div>`;
            });
            const chars = db.characters.map((chat, i) => {
                const name = label(chat);
                if (!(name + chat.remarkName).toLowerCase().includes(query)) return '';
                return `<button class="char-row" data-action="new" data-index="${i}">${avatar(name, chat.avatar)}
                    <span class="main"><span class="t">${esc(name)}</span></span></button>`;
            });
            $('#sideBody').innerHTML = `<div class="seg">${segments.join('')}</div>
                <div class="side-label"><span>CHATS · 聊天记录</span><span>${list.length} 段剧情</span></div>
                ${rows.join('') || '<div class="empty">暂无剧情</div>'}
                <div class="side-label"><span>CHARACTERS · 角色</span></div>${chars.join('')}`;
            $('#sideFoot').innerHTML = `<button data-action="home">返回桌面</button>${button('importStory', '导入剧情')}`;
        }

        function render(scroll = false) {
            top();
            renderSidebar();
            const story = state.story;
            if (story && ui.renderFloors) ui.renderFloors(scroll);
            else $('#chatBody').innerHTML = `<div class="empty">${story ? esc(story.scene || story.title) : button('new','新建剧情','primary') + button('list','聊天记录')}</div>`;
            $('#composerInput').disabled = !story;
            ui.updateSend?.();
            ui.applyTheme?.();
        }

        function remember(id) {
            try { localStorage.setItem('oao-offline-last', id || ''); } catch { /* optional */ }
        }

        async function select(id, exact = false) {
            await ui.flushDraft?.();
            const token = ++entry;
            await writes;
            const list = await store.list();
            if (token !== entry) return;
            state.list = list;
            const match = list.find(row => row.id === id);
            if (exact && !match) {
                closeSheet();
                renderSidebar();
                return toast('父剧情已删除，本档仍可独立使用');
            }
            state.story = match || list[0] || null;
            $('#toast').classList.remove('on');
            remember(state.story?.id);
            closeSheet();
            closePanels();
            $('#composerInput').value = state.story?.draft || '';
            ui.onSelect?.();
            render(true);
        }

        function save(change, options = {}) {
            const original = state.story;
            const token = entry;
            const run = writes.then(async () => {
                if (!original || state.story?.id !== original.id || token !== entry) throw new Error('已切换剧情，请重新操作');
                const next = structuredClone(state.story);
                change(next);
                if (options.render !== false && !options.start && ui.busyHere?.()) throw new Error('请先完成或停止当前生成');
                const row = await store.save(next, options.transfer, options.newPreset);
                if (state.story?.id === row.id && token === entry) {
                    state.story = row;
                    state.list = [row, ...state.list.filter(s => s.id !== row.id)];
                    if (options.render !== false) render(options.scroll);
                    if (state.drawer && options.refresh) drawer(state.drawer, false);
                }
                return row;
            });
            writes = run.catch(() => {});
            return run;
        }

        function archives(chat, selected) {
            if (!chat) return '角色已移除';
            const choices = (chat.archives || []).map(a => [a.id, a.name || '存档']);
            if (!choices.length) choices.push([binding.archiveId(chat), '主存档']);
            return `<select data-archive="${esc(chat.id)}" aria-label="线上存档">${options(choices, selected)}</select>`;
        }

        function openCreate(index, initial) {
            if (!db.characters.length) {
                sheet('新建剧情', '<p class="sub">请先在聊天中添加角色，再来选择存档。</p>');
                return;
            }
            let group = false;
            let chosen = [db.characters[index] || db.characters[0]];
            const selected = new Map();
            if (initial) selected.set(chosen[0].id, initial.archiveId);
            const opening = app.createOpenings(ui, initial);
            const archiveFor = chat => {
                if (!selected.has(chat.id)) selected.set(chat.id,binding.archiveId(chat));
                return binding.findChat({ id:chat.id, archiveId:selected.get(chat.id) });
            };
            function renderChoices() {
                const buttons = db.characters.map((chat, i) =>
                    `<button data-pick="${i}" class="${chosen.includes(chat) ? 'on' : ''}">${avatar(label(chat), chat.avatar)}
                    <span>${esc(label(chat))}</span></button>`);
                $('#pickChars').innerHTML = buttons.join('');
                $('#createArchives').innerHTML = chosen.map(chat => {
                    const source = archiveFor(chat);
                    return field(label(chat), archives(chat, selected.get(chat.id) || binding.archiveId(chat)) +
                        `<div class="hint">玩家 · ${esc(source?.myName)}　${esc(source?.myPersona?.slice(0, 80))}</div>`);
                }).join('');
                $('#createTitle').placeholder = chosen.map(label).join(' · ') || '新剧情';
                opening.render(chosen.map(archiveFor), group);
            }
            sheet('新建剧情', field('类型', '<div class="seg" id="createType"><button class="on">单人</button><button>群像</button></div>') +
                field('出场角色', '<div class="pick-chips" id="pickChars"></div>') +
                '<div id="createArchives"></div>' +
                field('场景', '<input id="createScene" type="text" maxlength="500" placeholder="地点、时间或情境">') +
                field('剧情标题', '<input id="createTitle" type="text" maxlength="80">') +
                '<div id="greetings"></div><p class="hint">初始为独立剧情，可在设置中开启与私聊的双向互通。</p>',
                '开始剧情', async () => {
                    if (chosen.length < (group ? 2 : 1)) throw new Error(group ? '请至少选择两位角色' : '请选择角色');
                    const chats = chosen.map(archiveFor);
                    if (chats.some(chat => !chat)) throw new Error('存档已变更，请重新选择');
                    const scene = $('#createScene').value.trim();
                    const title = $('#createTitle').value.trim() || scene || chosen.map(label).join(' · ');
                    const story = store.create(title, chats.map(binding.create), scene);
                    opening.apply(story, chats);
                    const saved = await store.save(story);
                    await select(saved.id);
                });
            $('#createType').onclick = event => {
                if (event.target.tagName !== 'BUTTON') return;
                group = event.target === $('#createType').lastElementChild;
                for (const el of $('#createType').children) el.classList.toggle('on', el === event.target);
                if (!group) chosen = chosen.slice(0, 1);
                renderChoices();
            };
            $('#pickChars').onclick = event => {
                const el = event.target.closest('[data-pick]');
                if (!el) return;
                const chat = db.characters[Number(el.dataset.pick)];
                if (!group) chosen = [chat];
                else if (chosen.includes(chat)) chosen = chosen.filter(c => c !== chat);
                else chosen.push(chat);
                renderChoices();
            };
            $('#createArchives').onchange = event => {
                selected.set(event.target.dataset.archive, event.target.value);
                renderChoices();
            };
            renderChoices();
            if (initial) $('#opening-0')?.focus();
        }

        function activeRow(el) {
            const id = el?.closest('[data-chat]')?.dataset.chat;
            return id ? state.list.find(s => s.id === id) : state.story;
        }

        function manage() {
            const story = state.story;
            const choices = [
                ...(story?.branchFrom?.storyId ? [['parent','branch','返回父剧情']] : []),
                ['reading','eye',story?.theme.reading ? '退出阅读模式' : '阅读模式'],
                ['rename','edit','重命名聊天'], ['list','chats','聊天记录'], ['new','plus','新聊天'],
                ['export','download','导出聊天'], ['delete','trash','删除聊天'], ['home','chevL','返回桌面']
            ].filter(([key]) => story || ['list','new','home'].includes(key));
            sheet(story?.title || '线下', `<p class="sub">${story ? esc(people(story)) + ' · ' + story.floors.length + ' 楼' : ''}</p>
                <div class="sheet-actions">${choices.map(([key, icon, name]) =>
                    `<button data-action="${key}" class="${key === 'delete' ? 'danger' : ''}">${icons[icon]}<span>${name}</span></button>`).join('')}</div>`);
        }

        function settings() {
            return state.story.members.map((m, i) => {
                const chat = binding.findChat(m);
                const parent = db.characters.find(c => c.id === m.id);
                const name = parent?.archives?.find(a => String(a.id) === m.archiveId)?.name || '主存档';
                const issue = binding.reason(m);
                const disabled = binding.reason(m, chat, false);
                return panel(chat ? binding.memberLabel(state.story,m) : '待重绑', `<p class="note">${esc(name)} · ${esc(m.player.name)} · ${esc(issue || 'T.T 互通中')}</p>
                    <div class="btn-row">
                    ${!disabled && (!m.linked || issue) ? button('link', '开启互通', 'primary', 'data-i="' + i + '"') : ''}
                    ${m.linked ? button('unlink', '关闭互通', 'ghost', 'data-i="' + i + '"') : ''}
                    ${button('rebind', '重新绑定', 'ghost', 'data-i="' + i + '"')}</div>
                    ${ui.contactSettings?.(m, i, chat) || ''}`);
            }).join('') + (ui.extraSettings?.() || '');
        }

        async function link(el) {
            const i = Number(el.dataset.i);
            const storyId = state.story.id;
            const member = state.story.members[i];
            const chat = binding.findChat(member);
            const current = await store.linked(chat);
            if (!state.active || state.story?.id !== storyId || state.drawer !== 'settings') return;
            const transfer = current?.id !== state.story.id ? current : null;
            const warning = binding.conflict(chat) ? '<p class="hint">人设或世界书含线上限定。确认允许见面后再开启。</p>' : '';
            sheet('开启双向互通', `<p class="sub">${esc(label(chat))} · ${esc(member.player.name)} · ${esc(state.story.title)}</p>
                <p class="hint">此档私聊默认使用 T.T，双方可接续彼此已知的前情。同场时暂停该档主动消息，手动私聊照常。停用后恢复原模板。</p>
                ${warning}${transfer ? '<p class="hint">将从「' + esc(transfer.title) + '」切换互通主线。</p>' : ''}`,
                transfer ? '切换主线' : '确认开启', () => save(story => {
                    binding.link(story.members[i], binding.findChat(member), true, !!warning);
                }, { transfer, refresh: true }));
        }

        function rebind(el) {
            const i = Number(el.dataset.i);
            const member = state.story.members[i];
            const chat = db.characters.find(c => c.id === member.id);
            if (!chat) return sheet('角色已移除', '<p class="sub">原剧情可阅读和导出。请恢复同一角色后再绑定。</p>');
            sheet('重新绑定', field(label(chat), archives(chat, member.archiveId)) +
                '<p id="playerPreview" class="hint"></p><p class="hint">更换玩家或线上档将另建独立剧情，原剧情仍可在聊天记录里查看。</p>',
                '确认归属', async () => {
                    const source = binding.findChat({ id: member.id, archiveId: $('#sheet select').value });
                    if (!source) throw new Error('该存档已移除');
                    if (!binding.reason(member, source, false)) return;
                    const chats = state.story.members.map(m => m.id === member.id ? source : binding.findChat(m));
                    if (chats.some(chat => !chat)) throw new Error('群像中还有角色或存档缺失，请先恢复后再绑定');
                    const saved = await store.save(store.create(state.story.title + ' · 新绑定', chats.map(binding.create)));
                    await select(saved.id);
                });
            $('#sheet select').onchange = () => {
                const source = binding.findChat({ id: member.id, archiveId: $('#sheet select').value });
                $('#playerPreview').textContent = '玩家 · ' + (source?.myName || '') + '　' + (source?.myPersona || '');
            };
            $('#sheet select').onchange();
        }

        Object.assign(actions, {
            home() { switchScreen('home-screen'); },
            cancel: closeSheet,
            list: sidebar,
            sidebar() {
                if (host.clientWidth <= 1023) sidebar();
                else $('#app').classList.toggle('side-collapsed');
            },
            filter(el) { state.filter = el.dataset.value; renderSidebar(); },
            open: el => select(el.dataset.chat),
            new: el => openCreate(Number(el.dataset.index)),
            rename(el) {
                const row = activeRow(el);
                sheet('重命名聊天', field('标题', `<input type="text" id="rename" maxlength="80" value="${esc(row.title)}">`), '保存', async () => {
                    const title = $('#rename').value.trim();
                    if (!title) throw new Error('请填写标题');
                    if (state.story?.id === row.id) {
                        // Autosave may have committed the draft while the sheet was open.
                        await save(current => { current.title = title; });
                    } else {
                        await store.save({ ...row, title });
                    }
                    await select(state.story?.id);
                });
            },
            delete(el) {
                const row = activeRow(el);
                sheet('删除聊天', `<p class="sub">删除「${esc(row.title)}」和这条线的互通引用？</p>`, '确认删除', async () => {
                    await store.remove(row);
                    ui.clearRecovery(row.id);
                    if (state.story?.id === row.id) state.story = null;
                    await select(state.story?.id);
                });
            },
            link, rebind,
            unlink(el) {
                return save(story => binding.link(story.members[Number(el.dataset.i)], null, false), { refresh: true });
            }
        });

        panels.settings = settings;

        $('#newChatBtn').innerHTML = icons.plus + '新建';
        $('#newChatBtn').onclick = () => openCreate();
        $('#sideSearchWrap').insertAdjacentHTML('afterbegin', icons.search);
        $('#sideSearch').oninput = renderSidebar;
        $('#topChev').innerHTML = icons.chevD;
        $('#topTitleBtn').onclick = manage;
        $('#optBtn').innerHTML = icons.plus;
        $('#sendBtn').innerHTML = icons.send;
        $('#drawerClose').innerHTML = icons.x;
        $('#drawerClose').onclick = closePanels;
        $('#scrim').onclick = closePanels;
        $('#overlay').onclick = event => { if (event.target === $('#overlay')) closeSheet(); };
        root.addEventListener('click', guard(event => {
            const target = event.target.closest('[data-action],[data-drawer]');
            if (!target) return;
            if (target.dataset.drawer) return drawer(target.dataset.drawer);
            return actions[target.dataset.action]?.(target);
        }));
        root.addEventListener('keydown', event => {
            if (event.isComposing || event.keyCode === 229) return;
            if (event.key === 'Tab') {
                const layer = $('#overlay').classList.contains('on') ? $('#sheet') : state.drawer ? $('#drawer') :
                    $('#sidebar').classList.contains('on') ? $('#sidebar') : null;
                if (!layer) return;
                const items = [...layer.querySelectorAll('button,input,textarea,select,summary,[tabindex="0"]')]
                    .filter(el => !el.disabled && el.getClientRects().length);
                if (!items.length) return;
                const index = items.indexOf(root.activeElement);
                if (index < 0 || (event.shiftKey ? index === 0 : index === items.length - 1)) {
                    event.preventDefault();
                    items[event.shiftKey ? items.length - 1 : 0].focus();
                }
            } else if (event.key === 'Escape') {
                if ($('#overlay').classList.contains('on')) closeSheet();
                else if (state.drawer || $('#sidebar').classList.contains('on')) closePanels();
                else if ($('#optMenu').classList.contains('on')) { ui.closePlus(); $('#optBtn').focus(); }
                else actions.home();
                event.stopPropagation();
            } else if (event.key === 'Enter' && event.target.matches('[data-chat]')) event.target.click();
        });

        const ui = {
            $, root, host, state, panels, actions, toast, guard, avatar, label, people, button, panel, field,
            options, openCreate, closeSheet, sheet, closePanels, drawer, top, render, renderSidebar, save, select,
            enter: guard(async () => {
                state.active = true;
                let last;
                try { last = localStorage.getItem('oao-offline-last'); } catch { /* optional */ }
                await ui.beforeEnter?.();
                await select(last);
                ui.viewport?.();
            }),
            leave() {
                if (!state.active) return;
                state.active = false;
                ui.stopRegex?.();
                closeSheet();
                closePanels();
                ui.closePlus?.();
                ui.flushDraft?.().catch(error => showToast(error.message));
                ui.viewport?.();
            }
        };
        app.setupPlay(ui);
        app.setupContact(ui);
        app.setupPreset(ui);
        app.setupFloors(ui);
        app.setupRegex(ui);
        app.setupGroup(ui);
        app.setupTheme(ui);
        app.setupReviews(ui);
        app.setupPortable(ui);
        app.ui = ui;
        ui.ready = true;
    };
})();
