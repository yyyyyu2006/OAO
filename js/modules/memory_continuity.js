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
        panel.append(element('summary', '角色认知与转折线'),
            element('p', '作者便签随当前存档保存，仅供自己查看。', 'feature-help'), button('新增便签', () => edit()),
            editor, status, search, list);
        host.before(panel);
    }

    root.UvUMemoryContinuity = { validate, scope, messageRef, resolveSource, rowsFor, save, mount };
})(globalThis);
