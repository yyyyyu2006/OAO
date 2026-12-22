// Presets store ordered references to the shared world book, separate from each archive's active bindings.

function currentWorldBookBindingScope() {
    const chat = currentChatType === 'private' ? getCurrentChatEntity() : null;
    return chat ? { chat, archiveId: chat.activeArchiveId } : null;
}

function isCurrentWorldBookBindingScope(scope) {
    return !!scope && currentChatType === 'private' && getCurrentChatEntity() === scope.chat &&
        scope.chat.activeArchiveId === scope.archiveId;
}

function worldBookBindingScopeLabel(chat) {
    const name = chat.remarkName || chat.realName || '未命名角色';
    const archive = chat.archives?.find(item => item.id === chat.activeArchiveId)?.name || '当前存档';
    return name + ' · ' + archive;
}

const pendingWorldBookBindings = new WeakSet();

async function savePrivateWorldBookBindings(scope, ids) {
    if (!isCurrentWorldBookBindingScope(scope)) {
        showToast('角色或存档已切换，请重新操作');
        return false;
    }
    const { chat } = scope;
    if (pendingWorldBookBindings.has(chat)) {
        showToast('正在保存世界书关联，请稍候');
        return false;
    }
    const mutation = beginChatMutation(chat, 'private', [], ['worldBookIds']);
    pendingWorldBookBindings.add(chat);
    chat.worldBookIds = ids.slice();
    try {
        return await saveChatMutation(mutation, '世界书关联未保存，请重试');
    } finally {
        pendingWorldBookBindings.delete(chat);
        if (isCurrentWorldBookBindingScope(scope)) renderBoundWorldBooks('private', chat.worldBookIds);
    }
}

function setupWorldBookBindingPresets() {
    const toggle = document.getElementById('worldbook-presets-toggle');
    const panel = document.getElementById('worldbook-presets-panel');
    const scopeLabel = document.getElementById('worldbook-presets-scope');
    const name = document.getElementById('worldbook-preset-name');
    const picker = document.getElementById('worldbook-preset-picker');
    const save = document.getElementById('worldbook-preset-save');
    const apply = document.getElementById('worldbook-preset-apply');
    const remove = document.getElementById('worldbook-preset-delete');
    const status = document.getElementById('worldbook-presets-status');
    if (!toggle || !panel) return;

    let scope, busy = false;
    const presets = () => Array.isArray(db.worldBookBindingPresets) ? db.worldBookBindingPresets : [];
    const selectedPreset = () => presets().find(preset => preset.id === picker.value);
    const clear = () => {
        panel.hidden = true;
        toggle.setAttribute('aria-expanded', 'false');
        scope = null;
        name.value = '';
        status.textContent = '';
    };
    const updateButtons = () => {
        save.disabled = busy;
        picker.disabled = busy;
        apply.disabled = remove.disabled = busy || !selectedPreset();
    };
    const render = (selected = picker.value) => {
        picker.replaceChildren(new Option('选择预设', ''));
        for (const preset of presets()) {
            const { entries, missingIds } = getWorldBookBindingStats(preset.worldBookIds);
            const label = preset.name + '（' + entries.length + ' 条' +
                (missingIds.length ? '，已失效 ' + missingIds.length + ' 条' : '') + '）';
            picker.add(new Option(label, preset.id));
        }
        picker.value = presets().some(preset => preset.id === selected) ? selected : '';
        updateButtons();
    };

    toggle.addEventListener('click', () => {
        if (!panel.hidden) { clear(); return; }
        scope = currentWorldBookBindingScope();
        if (!scope) return;
        scopeLabel.textContent = '当前绑定：' + worldBookBindingScopeLabel(scope.chat);
        panel.hidden = false;
        toggle.setAttribute('aria-expanded', 'true');
        render('');
    });
    picker.addEventListener('change', () => { status.textContent = ''; updateButtons(); });
    name.addEventListener('keydown', event => {
        if (event.key === 'Enter') { event.preventDefault(); save.click(); }
    });
    const run = async action => {
        if (busy || panel.hidden) return;
        const target = scope;
        if (!isCurrentWorldBookBindingScope(target)) {
            status.textContent = '角色或存档已切换，请重新打开预设。';
            return;
        }
        const report = message => {
            if (scope === target && isCurrentWorldBookBindingScope(target)) status.textContent = message;
        };
        busy = true;
        updateButtons();
        try { await action(target, report); }
        finally { busy = false; render(); }
    };
    save.addEventListener('click', () => run(async (target, report) => {
        const title = name.value.trim();
        if (!title) return report('请先填写预设名称。');
        const { entries } = getWorldBookBindingStats(target.chat.worldBookIds);
        if (!entries.length) return report('当前存档没有可保存的世界书绑定。');
        const existing = presets().find(preset => preset.name === title);
        if (existing && !confirm('更新同名预设「' + title + '」？')) return;
        const preset = { id: existing?.id || generateUUID(), name: title, worldBookIds: entries.map(book => book.id) };
        const next = existing ? presets().map(item => item === existing ? preset : item) : [...presets(), preset];
        if (!await saveLocalSettingsFields([{ target: db, values: { worldBookBindingPresets: next } }])) return;
        if (scope === target && isCurrentWorldBookBindingScope(target)) {
            name.value = '';
            render(preset.id);
            report('预设已保存。');
        }
    }));
    apply.addEventListener('click', () => run(async (target, report) => {
        const preset = selectedPreset();
        if (!preset) return;
        const { entries, missingIds } = getWorldBookBindingStats(preset.worldBookIds);
        if (!entries.length) return report('预设里的条目已全部失效，当前绑定未变更。');
        const ids = entries.map(book => book.id);
        const removed = (target.chat.worldBookIds || []).some(id => !ids.includes(id));
        const skipped = missingIds.length ? ' 将跳过 ' + missingIds.length + ' 条失效条目。' : '';
        if ((removed || skipped) && !confirm('将「' + preset.name + '」套用到 ' +
            worldBookBindingScopeLabel(target.chat) + '，并替换此存档的绑定。' + skipped)) return;
        if (await savePrivateWorldBookBindings(target, ids)) report('已套用 ' + ids.length + ' 条。' + skipped);
    }));
    remove.addEventListener('click', () => run(async (_target, report) => {
        const preset = selectedPreset();
        if (!preset || !confirm('删除预设「' + preset.name + '」？已套用的绑定会保留。')) return;
        const next = presets().filter(item => item !== preset);
        if (await saveLocalSettingsFields([{ target: db, values: { worldBookBindingPresets: next } }])) report('预设已删除。');
    }));

    const settings = document.getElementById('chat-settings-screen');
    new MutationObserver(() => {
        if (!settings.classList.contains('active') || (scope && !isCurrentWorldBookBindingScope(scope))) clear();
    }).observe(settings, { attributes: true, attributeFilter: ['class'] });
}
