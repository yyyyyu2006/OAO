function setupWorldBookDocumentTools() {
    const menu = document.getElementById('world-book-new-menu');
    const button = document.createElement('div'); button.className = 'menu-item'; button.id = 'wb-menu-import'; button.textContent = '导入 DOCX / TXT / JSON';
    button.addEventListener('click', () => chooseImportFile('.docx,.txt,.json', importWorldBookDocument)); menu.appendChild(button);
    const manage = document.createElement('div');
    manage.className = 'menu-item'; manage.id = 'wb-menu-multi-select'; manage.textContent = '多选管理';
    manage.addEventListener('click', () => {
        menu.style.display = 'none';
        enterWorldBookMultiSelectMode();
    });
    menu.appendChild(manage);

    const header = document.querySelector('#edit-world-book-screen > .app-header');
    if (header && !header.querySelector('.worldbook-editor-help')) {
        const help = document.createElement('button');
        help.type = 'button'; help.className = 'worldbook-editor-help'; help.setAttribute('aria-label', '使用说明');
        help.innerHTML = window.UvULucide?.['circle-help'] || '?';
        help.addEventListener('click', () => {
            const dialog = createMessageForwardDialog('使用说明', 'panel-explanation-dialog', () => queueMicrotask(() => { if (help.isConnected) help.focus({ preventScroll: true }); }));
            dialog.panel.classList.add('derived-settings');
            const text = document.createElement('p'); text.className = 'feature-help';
            text.textContent = '世界书沿用1900原版：私聊绑定后按四类原位置加入提示词；1900 原群聊流程不读取“破限”位置。插入深度仅用于排序，数值越小越靠前；0按原版视为100。没有关键词、概率或历史深度触发。导入的上游规则仅保留备份，不执行；不支持的位置需在条目中手动选择原版位置并保存后才能使用。';
            dialog.panel.append(text);
            // The panel decorator replaces the header; focus its final close control.
            requestAnimationFrame(() => {
                if (dialog.panel.isConnected) dialog.panel.querySelector('.sheet-close,.message-forward-close')?.focus({ preventScroll: true });
            });
        });
        const placeholder = header.querySelector('.placeholder');
        if (placeholder) placeholder.replaceWith(help); else header.append(help);
    }
    setupWorldBookTokenEstimate();
    setupWorldBookEditorViewport();
}

function setupWorldBookEditorViewport() {
    const screen = document.getElementById('edit-world-book-screen');
    const content = screen?.querySelector(':scope > .content');
    const viewport = window.visualViewport;
    if (!content || !viewport) return;

    let frame = 0;
    let revealFocus = false;
    const update = () => {
        frame = 0;
        const focused = document.activeElement;
        const editing = focused?.matches('input[type="text"], input[type="number"], textarea') && content.contains(focused);
        const wasAdjusted = screen.hasAttribute('data-wb-keyboard');
        const height = Math.floor(viewport.height);
        // Some mobile browsers shrink only the visual viewport when the keyboard opens.
        const adjust = screen.classList.contains('active') && (editing || wasAdjusted) &&
            Math.abs(viewport.scale - 1) < 0.05 && height > 0 &&
            screen.parentElement.clientHeight - height > 120;

        if (adjust) {
            screen.style.setProperty('--wb-editor-height', height + 'px');
            screen.style.setProperty('--wb-editor-top', Math.max(0, Math.round(viewport.offsetTop)) + 'px');
            screen.setAttribute('data-wb-keyboard', '');
            if (editing && (!wasAdjusted || revealFocus)) {
                const field = focused.getBoundingClientRect();
                const bounds = content.getBoundingClientRect();
                if (field.top < bounds.top || field.height > bounds.height) content.scrollTop += field.top - bounds.top;
                else if (field.bottom > bounds.bottom) content.scrollTop += field.bottom - bounds.bottom;
            }
        } else if (wasAdjusted) {
            screen.removeAttribute('data-wb-keyboard');
            screen.style.removeProperty('--wb-editor-height');
            screen.style.removeProperty('--wb-editor-top');
        }
        revealFocus = false;
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    viewport.addEventListener('resize', schedule);
    viewport.addEventListener('scroll', schedule);
    content.addEventListener('focusin', () => { revealFocus = true; schedule(); });
    new MutationObserver(schedule).observe(screen, { attributes: true, attributeFilter: ['class'] });
}

function worldBookTokenEstimate(value) {
    let estimate = 0;
    for (const match of String(value || '').matchAll(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Extended_Pictographic}]|[A-Za-z0-9_]+|[^\s]/gu)) {
        const part = match[0];
        estimate += /^[A-Za-z0-9_]+$/.test(part) ? Math.ceil(part.length / 4) : 1;
    }
    return estimate;
}

function setupWorldBookTokenEstimate() {
    const screen = document.getElementById('edit-world-book-screen');
    const content = document.getElementById('world-book-content');
    const entryId = document.getElementById('world-book-id');
    const field = content?.closest('.form-group');
    if (!screen || !content || !field || field.querySelector('.worldbook-token-estimate')) return;
    const estimate = document.createElement('div');
    estimate.className = 'worldbook-token-estimate';
    estimate.setAttribute('role', 'status');
    const entry = document.createElement('p');
    const scope = document.createElement('p');
    const totalText = document.createElement('p');
    const explanation = document.createElement('p');
    const shared = document.createElement('p');
    shared.textContent = '此条目在世界书中共享，保存修改后，其他绑定它的存档和角色也会用到新版。';
    estimate.append(entry, scope, totalText, explanation, shared);
    field.append(estimate);
    const update = () => {
        const editorScope = worldBookEditorBindingScope;
        shared.hidden = !editorScope;
        const current = editorScope
            ? (isCurrentWorldBookBindingScope(editorScope) ? editorScope.chat : null)
            : currentWorldBookBindingScope()?.chat;
        const single = worldBookTokenEstimate(content.value);
        entry.textContent = '本条约 ' + content.value.length + ' 字 · ' + single + ' Token';
        totalText.hidden = !current;
        if (!current) {
            scope.textContent = editorScope ? '原角色或存档已切换。' : '暂无私聊角色可用于估算。';
            explanation.textContent = '可从角色的「聊天设置 → 关联世界书」打开条目，查看该存档的估算。';
            return;
        }
        scope.textContent = (editorScope ? '绑定对象：' : '最近打开的私聊：') + worldBookBindingScopeLabel(current);
        const positions = ['limit_break', 'before', 'after', 'guidelines'];
        const editingPosition = screen.querySelector('input[name="world-book-position"]:checked')?.value;
        const books = new Map(db.worldBooks.map(book => [book.id, book]));
        let total = 0, count = 0;
        for (const id of current.worldBookIds || []) {
            const book = books.get(id);
            if (!book || book.type === 'folder') continue;
            const editing = String(id) === entryId?.value;
            if (positions.includes(editing ? editingPosition : book.position)) {
                total += editing ? single : worldBookTokenEstimate(book.content);
                count++;
            }
        }
        const percent24k = Math.round(total / 24576 * 100);
        const percent32k = Math.round(total / 32768 * 100);
        totalText.textContent = '此存档的 ' + count + ' 条随聊条目合计约 ' + total +
            ' Token（24K 参考窗口 ' + percent24k + '% / 32K 参考窗口 ' + percent32k + '%）';
        explanation.textContent = '随聊条目是已绑定且位置受支持的世界书，每次生成私聊回复时都会提供给模型。以上只估算条目正文（含当前修改），实际窗口和总用量取决于模型、聊天记录等。';
    };
    content.addEventListener('input', update);
    screen.addEventListener('change', event => { if (event.target.name === 'world-book-position') update(); });
    new MutationObserver(update).observe(screen, { attributes: true, attributeFilter: ['class', 'style'] });
    update();
}

const pendingWorldBookRenames = new Set();
async function renameWorldBookItem(id, value) {
    const item = db.worldBooks.find(book => book.id === id);
    if (!item) throw new Error('该世界书或文件夹已不存在');
    const name = String(value ?? '').trim();
    if (!name) throw new Error('名称不能为空');
    if (pendingWorldBookRenames.has(id)) throw new Error('正在保存，请稍后再试');
    if (name === item.name) return false;
    const previousName = item.name;
    pendingWorldBookRenames.add(id);
    item.name = name;
    try {
        await saveData();
    } catch (error) {
        if (item.name === name) item.name = previousName;
        throw error;
    } finally {
        pendingWorldBookRenames.delete(id);
    }
    if (db.worldBooks.includes(item)) {
        for (const stack of [wbPathStack, selectorPathStack]) {
            for (const part of stack) if (part.id === id) part.name = name;
        }
    }
    return true;
}

async function requestWorldBookRename(id) {
    const item = db.worldBooks.find(book => book.id === id);
    if (!item || pendingWorldBookRenames.has(id)) return;
    const value = prompt('重命名' + (item.type === 'folder' ? '文件夹' : '条目'), item.name);
    if (value === null) return;
    try {
        const changed = await renameWorldBookItem(id, value);
        renderWorldBookList();
        if (document.getElementById('world-book-selection-modal')?.classList.contains('visible')) renderWorldBookSelectorList();
        const container = document.getElementById('world-book-list-container');
        const card = [...container.querySelectorAll('.wb-item-card')].find(node => node.dataset.id === id);
        card?.querySelector('.wb-item-name')?.focus({ preventScroll: true });
        if (changed) showToast('名称已更新');
    } catch (error) {
        showToast('改名失败：' + (error.message || '请重试'));
    }
}

function requestWorldBookActions(id) {
    const item = db.worldBooks.find(book => book.id === id);
    if (!item || isWorldBookMultiSelectMode) return;
    const dialog = createMessageForwardDialog(item.name, 'worldbook-item-actions');
    for (const [action, label] of [['select', '多选管理'], ['rename', '重命名']]) {
        const button = document.createElement('button');
        button.type = 'button'; button.textContent = label; button.dataset.wbAction = action;
        button.addEventListener('click', () => {
            dialog.dismiss();
            if (!db.worldBooks.includes(item) || isWorldBookMultiSelectMode ||
                !document.getElementById('world-book-screen')?.classList.contains('active')) return;
            if (action === 'select') enterWorldBookMultiSelectMode(id);
            else requestWorldBookRename(id);
        });
        dialog.panel.appendChild(button);
    }
}

// Keep rename and the original bulk actions available from the same gesture.
function setupWorldBookLongPress(container) {
    if (container.dataset.longPressBound) return;
    container.dataset.longPressBound = 'true';
    let pending = null, blockedClick = null;
    const cancel = () => {
        if (pending) clearTimeout(pending.timer);
        pending = null;
    };
    document.addEventListener('pointerdown', () => { blockedClick = null; }, true);
    container.addEventListener('pointerdown', event => {
        cancel();
        if (event.isPrimary === false || event.button !== 0) return;
        blockedClick = null;
        const card = event.target.closest('.wb-item-card');
        if (!card || isWorldBookMultiSelectMode) return;
        const gesture = { card, id: card.dataset.id, pointerId: event.pointerId,
            x: event.clientX, y: event.clientY };
        pending = gesture;
        gesture.timer = setTimeout(() => {
            pending = null;
            if (!card.isConnected || document.hidden || isWorldBookMultiSelectMode ||
                !document.getElementById('world-book-screen')?.classList.contains('active')) return;
            blockedClick = { id: gesture.id, until: Infinity };
            requestWorldBookActions(gesture.id);
        }, 600);
    });
    container.addEventListener('pointermove', event => {
        if (pending && (event.pointerId !== pending.pointerId ||
            Math.hypot(event.clientX - pending.x, event.clientY - pending.y) > 10)) cancel();
    }, { passive: true });
    container.addEventListener('pointerleave', cancel);
    document.addEventListener('pointerup', () => {
        cancel();
        if (blockedClick) blockedClick.until = Date.now() + 1000;
    }, true);
    document.addEventListener('pointercancel', cancel, true);
    document.addEventListener('scroll', cancel, true);
    document.addEventListener('visibilitychange', cancel);
    window.addEventListener('blur', cancel);
    container.addEventListener('contextmenu', event => {
        if (event.target.closest('.wb-item-card') && (pending || blockedClick?.until > Date.now())) event.preventDefault();
    });
    // Touch release can retarget its compatibility click to the newly opened backdrop.
    document.addEventListener('click', event => {
        if (event.detail !== 0 && blockedClick?.until > Date.now() &&
            (event.target.closest('.wb-item-card')?.dataset.id === blockedClick.id || event.target.closest('#worldbook-item-actions'))) {
            event.preventDefault(); event.stopImmediatePropagation();
            blockedClick = null;
        }
    }, true);
    container.addEventListener('keydown', event => {
        const card = event.target.closest('.wb-item-card');
        if (event.key !== 'F2' || !card || isWorldBookMultiSelectMode) return;
        event.preventDefault();
        requestWorldBookRename(card.dataset.id);
    });
}

async function importWorldBookDocument(file) {
    const parentId = wbPathStack?.at(-1)?.id ?? null;
    let result;
    const folderId = 'wb_f_' + crypto.randomUUID();
    if (/\.json$/i.test(file.name)) {
        if (file.size > 20 * 1024 * 1024) throw new Error('文件不能超过 20MB');
        result = importWorldBookJson(JSON.parse((await file.text()).replace(/^\uFEFF/, '')), folderId);
    } else {
        const doc = await readImportDocument(file);
        if (!doc.text.trim()) throw new Error('文档没有可用文字');
        result = { books: [{ id: 'wb_' + crypto.randomUUID(), parentId: folderId, type: 'entry', name: file.name.replace(/\.[^.]+$/, ''), content: doc.text.trim(), position: 'before', depth: 100 }], warnings: [] };
    }
    const note = result.warnings.length ? '\n' + result.warnings.slice(0, 5).join('\n') : '';
    if (!confirm('解析到 ' + result.books.length + ' 条世界书，导入到当前目录的新文件夹？导入后需在聊天设置中绑定。' + note)) return;
    if (parentId !== null && !db.worldBooks.some(book => book.id === parentId && book.type === 'folder')) throw new Error('原目标文件夹已不存在，请重新选择目录后导入');
    const folder = { id: folderId, parentId, type: 'folder', name: file.name.replace(/\.[^.]+$/, '') };
    const imported = new Set([folder, ...result.books]);
    db.worldBooks.push(folder, ...result.books);
    try { await saveData(); } catch (error) { db.worldBooks = db.worldBooks.filter(book => !imported.has(book)); throw error; }
    renderWorldBookList(); showToast('已导入 ' + result.books.length + ' 条世界书' + (result.warnings.length ? '；不支持的位置未启用，其他上游规则仅保留备份' : ''));
}
