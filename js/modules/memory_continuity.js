(function (root) {
    'use strict';

    const states = new Map([
        ['author', '作者设定'],
        ['belief', '角色认为'],
        ['observed', '角色亲历'],
        ['delivered', '已明确告知']
    ]);
    const transitionFields = [
        ['before', '前态', 200],
        ['after', '后态', 200],
        ['reason', '转折原因', 300],
        ['direction', '方向', 80]
    ];
    const limit = 500;
    const writes = new WeakSet();
    const text = (value, max) => typeof value === 'string' && value.trim() && value.length <= max;
    const date = value => value === null || (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
        Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value);
    const scope = chat => ({
        chatId: String(chat.id),
        archiveId: String(chat.activeArchiveId || 'default'),
        persona: autoMemoryFingerprint(characterMemoIdentity(chat))
    });
    const sameScope = (a, b) => a.chatId === b.chatId && a.archiveId === b.archiveId && a.persona === b.persona;

    function validate(items) {
        const ids = new Set();
        if (!Array.isArray(items) || items.length > limit) throw new Error('角色便签须为最多 500 条的列表');
        for (const row of items) {
            const s = row?.scope;
            const refs = row?.sourceRefs;
            const author = row?.knowledgeState === 'author';
            if (!s || !text(s.chatId, 200) || !text(s.archiveId, 200) || !text(s.persona, 80) ||
                !text(row.id, 200) || ids.has(row.id) || row.subjectId !== s.chatId ||
                !(row.objectId === null || text(row.objectId, 80)) || !text(row.note, 600) ||
                !['knowledge', 'turning-point'].includes(row.kind) || !states.has(row.knowledgeState) ||
                !Array.isArray(row.viewers) || (author ? row.viewers.length !== 0 :
                    row.viewers.length !== 1 || row.viewers[0] !== row.subjectId) ||
                !date(row.effectiveAt) || !Number.isSafeInteger(row.revision) || row.revision < 1 ||
                !Array.isArray(refs) || refs.length > 1 ||
                (['observed', 'delivered'].includes(row.knowledgeState) && !refs.length) ||
                refs.some(ref => !ref || !text(ref.messageId, 200) || !text(ref.revision, 80))) {
                throw new Error('角色便签的范围、修订号或来源无效');
            }
            const transition = row.transition;
            if (transition !== undefined && (row.kind !== 'turning-point' || !transition ||
                typeof transition !== 'object' || Array.isArray(transition) ||
                !Object.keys(transition).length || Object.entries(transition).some(([key, value]) => {
                    const field = transitionFields.find(([name]) => name === key);
                    return !field || !text(value, field[2]);
                }))) {
                throw new Error('剧情转折字段无效');
            }
            ids.add(row.id);
        }
    }

    function messageRef(message) {
        if (!characterMemoEligible(message) || (message.type && message.type !== 'text') ||
            message.forwardedChat || message.scene) return null;
        const parts = message.parts;
        if (parts != null && (!Array.isArray(parts) || !parts.every(part =>
            part?.type === 'text' && typeof part.text === 'string' &&
            Object.keys(part).every(key => key === 'type' || key === 'text')))) return null;
        return { messageId: String(message.id), revision: autoMemoryMessageHash(message) };
    }

    function resolveSource(history, ref) {
        const floor = history.findIndex(message => String(message.id) === ref.messageId);
        const message = history[floor];
        return messageRef(message)?.revision === ref.revision ? { floor: floor + 1, message } : null;
    }

    function rowsFor(chat) {
        const here = scope(chat);
        const items = chat.memoryContinuity || [];
        validate(items);
        return items.filter(row => sameScope(row.scope, here));
    }

    function rolePreview(chat, type) {
        const unavailable = { status: 'unavailable', items: [], excluded: null };
        if (type !== 'private' || !chat?.id || !Array.isArray(chat.history)) return unavailable;
        try {
            const rows = rowsFor(chat);
            const items = [];
            const excluded = { author: 0, belief: 0, source: 0 };
            const referenced = new Set(rows.filter(row => row.knowledgeState === 'observed' ||
                row.knowledgeState === 'delivered').map(row => row.sourceRefs[0].messageId));
            const sources = new Map();
            for (let index = 0; referenced.size && index < chat.history.length; index++) {
                const message = chat.history[index];
                if (!message?.id) continue;
                const id = typeof message.id === 'string' ? message.id : String(message.id);
                if (!referenced.has(id)) continue;
                sources.set(id, sources.has(id) ? null : { floor: index + 1, message });
            }
            for (const row of rows) {
                if (row.knowledgeState === 'author' || row.knowledgeState === 'belief') {
                    excluded[row.knowledgeState]++;
                    continue;
                }
                const ref = row.sourceRefs[0];
                const source = sources.get(ref.messageId);
                if (!row.viewers.includes(String(chat.id)) || messageRef(source?.message)?.revision !== ref.revision) {
                    excluded.source++;
                    continue;
                }
                items.push({
                    id: row.id, kind: row.kind, note: row.note, knowledgeState: row.knowledgeState,
                    effectiveAt: row.effectiveAt, transition: row.transition ? { ...row.transition } : null,
                    source: { floor: source.floor, text: source.message.content }
                });
            }
            return { status: 'ready', items, excluded };
        } catch (_) {
            return unavailable;
        }
    }

    function renderRolePreview(view, result, chat, element) {
        const expanded = new Map();
        for (const card of view.querySelectorAll('.memory-role-card')) {
            expanded.set(card.dataset.roleItemId,
                Array.from(card.querySelectorAll('details[open]'), details => details.dataset.roleDisclosure));
        }
        const reasonsOpen = view.querySelector('.memory-role-excluded')?.open === true;
        view.replaceChildren();
        const empty = (title, detail) => {
            const card = element('div', undefined, 'memory-role-empty');
            card.append(element('strong', title), element('p', detail));
            view.append(card);
        };
        if (result.status !== 'ready') {
            empty('暂时无法核对便签', '可以返回记忆面板检查便签归属和来源。');
            return;
        }

        const archive = chat.archives?.find(item => item.id === chat.activeArchiveId)?.name || '当前存档';
        const header = element('div', undefined, 'memory-role-scope');
        header.append(element('h3', `${chat.realName || '当前角色'} · ${archive}`),
            element('p', '当前用户人设：' + (chat.myName || '当前用户')));
        view.append(header);
        if (!result.items.length) {
            empty('当前角色没有符合条件的便签', result.excluded.source
                ? '关联的原话已经失效，可回到作者便签重新核对。'
                : '角色视角只读取当前存档和当前用户人设下的便签。');
        }
        for (const item of result.items) {
            const card = element('article', undefined, 'memory-role-card');
            card.dataset.roleItemId = item.id;
            const expandedSections = expanded.get(item.id) || [];
            const meta = element('div', undefined, 'memory-role-meta');
            meta.append(element('span', states.get(item.knowledgeState), 'memory-role-pill'),
                element('span', `第 ${item.source.floor} 楼` + (item.effectiveAt ? ` · ${item.effectiveAt}` : '')));
            card.append(meta, element('p', item.note, 'memory-role-note'));
            if (item.transition) {
                const details = element('details');
                details.dataset.roleDisclosure = 'transition';
                details.open = expandedSections.includes('transition');
                const fields = element('dl');
                for (const [key, label] of transitionFields) {
                    if (item.transition[key]) fields.append(element('dt', label), element('dd', item.transition[key]));
                }
                details.append(element('summary', '转折详情'), fields);
                card.append(details);
            }
            const evidence = element('details');
            evidence.dataset.roleDisclosure = 'source';
            evidence.open = expandedSections.includes('source');
            evidence.append(element('summary', '对照原话'), element('p', item.source.text));
            card.append(evidence);
            view.append(card);
        }
        const reasons = [['author', '仅作者可见'], ['belief', '角色判断未证实'], ['source', '原话失效']];
        const count = Object.values(result.excluded).reduce((sum, amount) => sum + amount, 0);
        if (count) {
            const excluded = element('details', undefined, 'memory-role-excluded');
            excluded.open = reasonsOpen;
            const list = element('ul');
            for (const [key, label] of reasons) {
                if (result.excluded[key]) list.append(element('li', `${label} ${result.excluded[key]} 条`));
            }
            excluded.append(element('summary', `未展示 ${count} 条 · 查看原因`), list);
            view.append(excluded);
        }
    }

    async function save(chat, row, previous, assertCurrent) {
        if (writes.has(chat)) throw new Error('正在保存角色便签');
        assertCurrent();
        const here = scope(chat);
        const before = chat.memoryContinuity;
        const items = before || [];
        validate(items);
        const existing = previous && items.find(item => item.id === previous.id);
        if (previous && (!existing || existing.revision !== previous.revision || !sameScope(existing.scope, here))) {
            throw new Error('便签已变化，请重新打开');
        }
        if (row) validate([row]);
        if (row && (!sameScope(row.scope, here) || row.sourceRefs.some(ref => !resolveSource(chat.history, ref)))) {
            throw new Error('角色、存档、用户身份或原话已变化');
        }
        if (row && (row.revision !== (existing?.revision || 0) + 1 || (existing && row.id !== existing.id))) {
            throw new Error('便签标识或修订号无效');
        }
        const next = [...items];
        if (existing) next.splice(next.indexOf(existing), 1, ...(row ? [row] : []));
        else next.push(row);
        validate(next);
        writes.add(chat);
        chat.memoryContinuity = next;
        try {
            await saveData();
        } catch (error) {
            if (String(chat.activeArchiveId || 'default') === here.archiveId && chat.memoryContinuity === next) {
                if (before === undefined) delete chat.memoryContinuity;
                else chat.memoryContinuity = before;
            }
            const data = chat.archives?.find(archive => archive.id === here.archiveId)?.data;
            if (data?.memoryContinuity && JSON.stringify(data.memoryContinuity) === JSON.stringify(next)) {
                if (before === undefined) delete data.memoryContinuity;
                else data.memoryContinuity = before;
            }
            throw error;
        } finally {
            writes.delete(chat);
        }
    }

    function mount({ chat, host, element, button, assertCurrent }) {
        const here = scope(chat);
        const current = () => {
            assertCurrent();
            if (currentChatType !== 'private' || currentChatId !== chat.id || !sameScope(scope(chat), here)) {
                throw new Error('角色、存档或用户身份已变化，请重新打开记忆管理');
            }
        };
        const panel = element('details', undefined, 'memory-library-continuity');
        const search = element('input');
        search.type = 'search';
        search.placeholder = '查找便签';
        search.setAttribute('aria-label', '查找角色便签');
        const list = element('div', undefined, 'memory-continuity-list');
        const editor = element('div', undefined, 'memory-continuity-editor');
        const status = element('p', '', 'feature-help');
        status.setAttribute('role', 'status');
        const refresh = () => {
            list.replaceChildren();
            try {
                current();
                const query = search.value.trim().toLocaleLowerCase();
                const matches = rowsFor(chat).filter(row => [row.note, row.objectId, states.get(row.knowledgeState),
                    ...Object.values(row.transition || {})].some(value => value?.toLocaleLowerCase().includes(query)));
                if (!matches.length) list.append(element('p', '没有符合条件的便签。', 'feature-help'));
                for (const row of matches.reverse()) {
                    const entry = element('details', undefined, 'memory-continuity-entry');
                    const ref = row.sourceRefs[0];
                    const source = ref && resolveSource(chat.history, ref);
                    const detail = [row.kind === 'knowledge' ? '认知' : '转折', states.get(row.knowledgeState),
                        row.effectiveAt, row.objectId, ref ? source ? '原话可查' : '来源已失效' : '人工标注'].filter(Boolean);
                    entry.append(element('summary', row.note.length > 50 ? row.note.slice(0, 50) + '…' : row.note),
                        element('p', detail.join(' · '), 'feature-help'));
                    if (row.note.length > 50) entry.append(element('p', row.note));
                    for (const [name, label] of transitionFields) {
                        if (row.transition?.[name]) entry.append(element('p', label + '：' + row.transition[name]));
                    }
                    if (ref) {
                        const evidence = element('details');
                        const original = element('p');
                        evidence.append(element('summary', '对照原话'), original);
                        evidence.addEventListener('toggle', () => {
                            original.textContent = '';
                            if (!evidence.open) return;
                            try {
                                current();
                                const latest = resolveSource(chat.history, ref);
                                original.textContent = latest ? `第 ${latest.floor} 楼 · ${latest.message.content}` : '原话已编辑、撤回或移除。';
                            } catch (error) { original.textContent = error.message; }
                        });
                        entry.append(evidence);
                    }
                    entry.append(button('编辑便签', () => edit(row)));
                    list.append(entry);
                }
            } catch (error) { status.textContent = error.message; }
        };
        const edit = previous => {
            try { current(); } catch (error) { status.textContent = error.message; return; }
            editor.replaceChildren();
            status.textContent = '';
            const field = (name, input, parent = form) => {
                const label = element('label');
                label.append(element('span', name), input);
                parent.append(label);
                return input;
            };
            const select = entries => {
                const control = element('select');
                for (const [value, label] of entries) {
                    const option = element('option', label);
                    option.value = value;
                    control.append(option);
                }
                return control;
            };
            const form = element('form');
            const note = field('便签正文', element('textarea'));
            note.required = true; note.maxLength = 600; note.rows = 3; note.value = previous?.note || '';
            const kind = field('类型', select([['knowledge', '角色认知'], ['turning-point', '剧情转折']]));
            kind.value = previous?.kind || 'knowledge';
            const transitionGroup = element('fieldset', undefined, 'memory-continuity-transition');
            transitionGroup.append(element('legend', '转折详情（选填）'));
            const transitionInputs = transitionFields.map(([name, label, max]) => {
                const input = field(label, element('input'), transitionGroup);
                input.maxLength = max;
                input.value = previous?.transition?.[name] || '';
                if (name === 'direction') input.placeholder = '例如：晴 → 林';
                return [name, input];
            });
            const toggleTransition = () => {
                transitionGroup.hidden = transitionGroup.disabled = kind.value !== 'turning-point';
            };
            kind.addEventListener('change', toggleTransition);
            toggleTransition();
            form.append(transitionGroup);
            const knowledge = field('认知状态', select(states));
            knowledge.value = previous?.knowledgeState || 'author';
            const object = field('相关人物或对象（可选）', element('input'));
            object.maxLength = 80; object.value = previous?.objectId || '';
            const effective = field('剧情日期（可选）', element('input'));
            effective.type = 'date'; effective.value = previous?.effectiveAt || '';
            const floor = field('原话楼层（选填）', element('input'));
            floor.type = 'number'; floor.min = 1; floor.step = 1;
            let ref = previous?.sourceRefs[0] || null;
            if (ref) floor.value = chat.history.findIndex(message => String(message.id) === ref.messageId) + 1 || '';
            const evidence = element('p', ref && !resolveSource(chat.history, ref) ? '来源已失效，请重新指定或清空楼层。' : '', 'feature-help');
            const syncFloor = () => {
                try { current(); } catch (error) { ref = null; evidence.textContent = error.message; return; }
                const message = chat.history[Number(floor.value) - 1];
                ref = messageRef(message);
                evidence.textContent = ref ? `已定位第 ${floor.value} 楼` : floor.value ? '请选择当前存档的可用纯文字聊天原话。' : '';
            };
            floor.addEventListener('input', syncFloor);
            form.append(evidence, element('p', '「角色亲历」与「已明确告知」需关联原话，并由你确认。', 'feature-help'));
            const submit = element('button', '保存便签', 'memory-diag-primary');
            submit.type = 'submit';
            const cancel = button('取消', () => editor.replaceChildren());
            const remove = previous && button('删除便签', async () => {
                if (!confirm('删除这条作者便签？')) return;
                await commit(null);
            });
            const commit = async row => {
                submit.disabled = cancel.disabled = true;
                if (remove) remove.disabled = true;
                try {
                    await save(chat, row, previous, current);
                    current();
                    editor.replaceChildren(); refresh();
                    status.textContent = row ? '便签已保存。' : '便签已删除。';
                } catch (error) { status.textContent = error.message; }
                finally { submit.disabled = cancel.disabled = false; if (remove) remove.disabled = false; }
            };
            form.append(submit, cancel);
            if (remove) form.append(remove);
            form.addEventListener('submit', async event => {
                event.preventDefault();
                if ((floor.value || ['observed', 'delivered'].includes(knowledge.value)) && !ref) {
                    status.textContent = '请指定当前存档的有效原话楼层。';
                    return;
                }
                const transition = kind.value === 'turning-point' ? Object.fromEntries(transitionInputs
                    .map(([name, input]) => [name, input.value.trim()]).filter(([, value]) => value)) : {};
                await commit({
                    ...(Object.keys(transition).length ? { transition } : {}),
                    id: previous?.id || createArchiveId(), scope: here, subjectId: String(chat.id),
                    objectId: object.value.trim() || null, note: note.value.trim(), kind: kind.value,
                    knowledgeState: knowledge.value, viewers: knowledge.value === 'author' ? [] : [String(chat.id)],
                    sourceRefs: ref ? [ref] : [], effectiveAt: effective.value || null, revision: (previous?.revision || 0) + 1
                });
            });
            editor.append(form); note.focus();
        };
        search.addEventListener('input', refresh);
        panel.addEventListener('toggle', () => { if (panel.open) refresh(); });
        const dialog = host.parentElement;
        const preview = element('div', undefined, 'memory-library-role-preview');
        preview.hidden = true;
        preview.setAttribute('aria-live', 'polite');
        const stopped = { status: 'unavailable' };
        const readRole = () => {
            try { current(); } catch (_) { return stopped; }
            return rolePreview(chat, currentChatType);
        };
        let displayed, watchPreview;
        const syncPreview = result => {
            const snapshot = JSON.stringify(result);
            if (snapshot === displayed) return false;
            displayed = snapshot;
            const focused = preview.contains(document.activeElement) ? document.activeElement : null;
            const focusedDisclosure = focused?.closest('details');
            const focusedItem = focusedDisclosure?.closest('.memory-role-card')?.dataset.roleItemId;
            renderRolePreview(preview, result, chat, element);
            if (focusedDisclosure) {
                const replacement = focusedItem
                    ? [...preview.querySelectorAll('.memory-role-card')].find(card => card.dataset.roleItemId === focusedItem)
                        ?.querySelector(`details[data-role-disclosure="${focusedDisclosure.dataset.roleDisclosure}"] > summary`)
                    : preview.querySelector('.memory-role-excluded > summary');
                (replacement || dialog.querySelector('.mono-page-title'))?.focus({ preventScroll: true });
            }
            return true;
        };
        const trigger = button('角色视角', () => dialog.monoNavigate?.('role'));
        trigger.className = 'memory-role-trigger';
        trigger.insertAdjacentHTML('afterbegin', '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>');
        const actions = element('div', undefined, 'memory-continuity-actions');
        actions.append(button('新增便签', () => edit()), trigger);
        dialog.addEventListener('mono-view-change', ({ detail }) => {
            clearInterval(watchPreview);
            if (detail === 'role') {
                const result = readRole();
                syncPreview(result);
                if (result !== stopped) watchPreview = setInterval(() => {
                    if (dialog.isConnected) {
                        const latest = readRole();
                        syncPreview(latest);
                        if (latest !== stopped) return;
                    }
                    clearInterval(watchPreview);
                }, 500);
            } else if (displayed !== undefined) {
                displayed = undefined;
                preview.replaceChildren();
                if (detail === 'main') trigger.focus();
            }
        });
        preview.addEventListener('click', event => {
            if (event.target.closest('summary') && syncPreview(readRole())) event.preventDefault();
        });
        panel.append(element('summary', '角色认知与转折线'),
            element('p', '作者便签随当前存档保存，仅供自己查看。', 'feature-help'), actions,
            editor, status, search, list);
        host.before(panel, preview);
    }

    root.UvUMemoryContinuity = { validate, scope, messageRef, resolveSource, rowsFor, rolePreview, save, mount };
})(globalThis);
