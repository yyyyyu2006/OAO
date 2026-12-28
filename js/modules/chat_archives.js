// --- 聊天存档与分支 ---

const CHAT_ARCHIVE_META_KEYS = new Set([
    'id', 'archives', 'activeArchiveId', 'isPinned', 'unreadCount',
    'realName', 'remarkName', 'name', 'avatar', 'avatarPrevious', 'avatarChangeHistory', 'folderId', 'folderIds', 'derivedPanelAppearance'
]);

function cloneArchiveValue(value) {
    if (typeof structuredClone === 'function') {
        return structuredClone(value);
    }
    return JSON.parse(JSON.stringify(value));
}

function createArchiveId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return `archive_${crypto.randomUUID()}`;
    }
    return `archive_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function getCurrentChatEntity() {
    if (!currentChatId || !currentChatType) return null;
    return currentChatType === 'private'
        ? db.characters.find(character => character.id === currentChatId)
        : db.groups.find(group => group.id === currentChatId);
}

function captureArchiveData(chat) {
    const data = {};
    Object.keys(chat).forEach(key => {
        if (!CHAT_ARCHIVE_META_KEYS.has(key)) {
            data[key] = cloneArchiveValue(chat[key]);
        }
    });
    return data;
}

function getArchiveLatestTime(data) {
    const history = Array.isArray(data.history) ? data.history : [];
    const journals = Array.isArray(data.memoryJournals) ? data.memoryJournals : [];
    const lastMessage = history.length ? Number(history[history.length - 1].timestamp) || 0 : 0;
    const lastJournal = journals.reduce((latest, journal) => Math.max(latest, Number(journal.createdAt) || 0), 0);
    return Math.max(lastMessage, lastJournal);
}

function ensureChatArchives(chat) {
    if (!chat) return false;
    let changed = false;

    if (!Array.isArray(chat.archives) || chat.archives.length === 0) {
        const now = Date.now();
        const archive = {
            id: createArchiveId(),
            name: '主存档',
            createdAt: now,
            updatedAt: Math.max(getArchiveLatestTime(chat), now),
            origin: null,
            data: captureArchiveData(chat)
        };
        chat.archives = [archive];
        chat.activeArchiveId = archive.id;
        changed = true;
    }

    if (!chat.archives.some(archive => archive.id === chat.activeArchiveId)) {
        chat.activeArchiveId = chat.archives[0].id;
        changed = true;
    }

    return changed;
}

function ensureAllChatArchives() {
    let changed = false;
    [...(db.characters || []), ...(db.groups || [])].forEach(chat => {
        if (ensureChatArchives(chat)) changed = true;
    });
    return changed;
}

function syncChatActiveArchive(chat, touch = false) {
    if (!chat) return;
    ensureChatArchives(chat);
    const archive = chat.archives.find(item => item.id === chat.activeArchiveId);
    if (!archive) return;

    const data = captureArchiveData(chat);
    const previousLatest = getArchiveLatestTime(archive.data || {});
    const nextLatest = getArchiveLatestTime(data);
    archive.data = data;
    if (touch || nextLatest !== previousLatest) {
        archive.updatedAt = Math.max(Date.now(), nextLatest);
    }
}

function syncAllActiveArchives() {
    [...(db.characters || []), ...(db.groups || [])].forEach(chat => {
        const touch = chat.id === currentChatId;
        syncChatActiveArchive(chat, touch);
    });
}

function applyArchiveData(chat, archive) {
    globalThis.UvUScene?.abort(chat);
    globalThis.UvUScene?.close();
    if (typeof window.clearStickerSuggestions === 'function') window.clearStickerSuggestions();
    Object.keys(chat).forEach(key => {
        if (!CHAT_ARCHIVE_META_KEYS.has(key)) delete chat[key];
    });
    Object.assign(chat, cloneArchiveValue(archive.data || {}));
    chat.activeArchiveId = archive.id;
}

function getActiveArchive(chat) {
    if (!chat) return null;
    ensureChatArchives(chat);
    return chat.archives.find(archive => archive.id === chat.activeArchiveId) || chat.archives[0];
}

function resetArchiveRuntime(data) {
    delete data.sceneMode;
    delete data.sceneDraft;
    delete data.memoryContinuity;
    data.history = [];
    data.memoryJournals = [];
    data.memoryCommitments = { version: 1, revision: 0, items: [] };
    data.callHistory = [];
    data.lastUserMessageTimestamp = null;
    data.status = '在线';
    data.peekData = {};
    delete data.characterMemos;
    delete data.autonomousMemos;
    delete data.autonomousMemoContext;
    data.gallery = [];

    if (data.statusPanel) {
        data.statusPanel.currentStatusRaw = '';
        data.statusPanel.currentStatusHtml = '';
        data.statusPanel.history = [];
    }
    if (data.autoReply) data.autoReply.lastTriggerTime = 0;
    if (data.privateSessions) data.privateSessions = {};
    if (data.gossipSessions) data.gossipSessions = {};
    resetArchiveDerivedRuntime(data);
    return data;
}

function resetArchiveDerivedRuntime(data) {
    delete data.momentChatCards;
    delete data.momentChatCardsEnabled;
    const users = (data.history || []).filter(message => message.role === 'user' && !message.isContextDisabled && !message.relationshipDelivery && !message.isWithdrawn);
    if (data.avatarAutonomy) {
        const settings = data.avatarAutonomy;
        settings.lastUserCount = Math.min(Math.max(0, Number(settings.lastUserCount) || 0), users.length);
        settings.lastCheck = 0;
        settings.lastChangedAt = 0;
        settings.lastRequestKey = '';
        settings.lastResult = '';
        settings.currentImageId = '';
        settings.currentAvatarFingerprint = '';
        settings.cache = {};
        delete settings.pendingSuggestion;
    }
    if (data.friendRelationship?.autonomy) {
        const autonomy = data.friendRelationship.autonomy;
        const eligibleCount = users.filter(message => !message.isThinking && !message.isStatusUpdate).length;
        autonomy.lastCheckUserCount = Math.min(Math.max(0, Number(autonomy.lastCheckUserCount) || 0), eligibleCount);
    }
    // Rebuild lazily against the new archive's retained history and journals.
    data.memoryVectorIndex = {};
}

function archiveSelectionIsCurrent(chat, type, archiveId, history) {
    return currentChatType === type && getCurrentChatEntity() === chat && chat.activeArchiveId === archiveId && chat.history === history;
}

function restoreFailedArchiveSwitch(chat, previousId, archiveId, history) {
    if (chat.activeArchiveId !== archiveId || chat.history !== history) return;
    const previous = chat.archives.find(item => item.id === previousId);
    if (!previous) return;
    // New arrivals belong to the attempted destination, never to the source.
    syncChatActiveArchive(chat);
    applyArchiveData(chat, previous);
}

async function activateCreatedArchive(chat, archive) {
    const originalData = JSON.stringify(archive.data), originalName = archive.name;
    chat.archives.push(archive);
    if (await switchChatArchive(archive.id)) return true;
    // Keep any newer work, including arrivals saved into the failed destination.
    if (chat.activeArchiveId !== archive.id && archive.name === originalName && JSON.stringify(archive.data) === originalData) {
        const index = chat.archives.indexOf(archive);
        if (index >= 0) chat.archives.splice(index, 1);
    }
    return false;
}

function makeArchiveName(prefix) {
    const now = new Date();
    const date = `${now.getMonth() + 1}月${now.getDate()}日`;
    return `${prefix} · ${date}`;
}

async function createBlankArchive() {
    const chat = getCurrentChatEntity();
    if (!chat) return;
    syncChatActiveArchive(chat, true);

    const active = getActiveArchive(chat);
    const suggestedName = makeArchiveName('新存档');
    const name = prompt('存档名称', suggestedName);
    if (name === null) return;

    const now = Date.now();
    const archive = {
        id: createArchiveId(),
        name: name.trim() || suggestedName,
        createdAt: now,
        updatedAt: now,
        origin: null,
        data: resetArchiveRuntime(cloneArchiveValue(active.data))
    };
    if (!await activateCreatedArchive(chat, archive)) return false;
    showToast('新存档已创建');
    return true;
}

function journalBelongsToBranch(journal, includedMessageIds, cutoff) {
    if (journal.startMessageId && journal.endMessageId) {
        return includedMessageIds.has(journal.startMessageId) && includedMessageIds.has(journal.endMessageId);
    }
    return journal.range && Number(journal.range.end) <= cutoff;
}

function inheritBranchMemories(data, chatId, sourceArchiveId, archiveId, includedMessageIds, cutoff) {
    // A zero-floor manual entry has no proof it existed at the fork. This only
    // affects a new opt-in branch's copy; never edit the source archive or old saves.
    const isolate = data.autoMemorySettings?.eventRecallMode === 'on';
    const forkTime = Number(data.history?.[cutoff - 1]?.timestamp);
    const beforeFork = journal => {
        if (!isolate) return true;
        if (journal.sourceMessageIds?.some(id => !includedMessageIds.has(id))) return false;
        if (!journal.manualMemory) return true;
        const written = Math.max(Number(journal.createdAt || 0), Number(journal.updatedAt || 0));
        return written > 0 && written <= forkTime;
    };
    const retained = (journal, depth = 0) => depth < 64 &&
        beforeFork(journal) &&
        journalBelongsToBranch(journal, includedMessageIds, cutoff) &&
        (!journal.autoMemory?.sources || journal.autoMemory.sources.every(source => includedMessageIds.has(source.id))) &&
        (!journal.manualMergeSources || Array.isArray(journal.manualMergeSources) && journal.manualMergeSources.every(source => retained(source, depth + 1)));
    const remap = (journal, depth = 0) => {
        if (depth >= 64) return;
        const target = journal.memorySourceTarget;
        if (target?.chatId === chatId && target.archiveId === String(sourceArchiveId || 'default')) target.archiveId = archiveId;
        for (const source of journal.manualMergeSources || []) remap(source, depth + 1);
    };
    data.memoryJournals = (data.memoryJournals || []).filter(journal => retained(journal));
    const ids = new Set(data.memoryJournals.map(journal => journal.id));
    for (const journal of data.memoryJournals) {
        remap(journal);
        if (journal.vectorSupersededBy && !ids.has(journal.vectorSupersededBy)) delete journal.vectorSupersededBy;
    }
}

// Older branches may already contain a copy of a later handwritten memory.
// Quarantine it on read only. A note written/edited inside the new branch
// (after creation) and the parent archive's original are left alone.
function memoryBranchSourceAllowed(chat, journal) {
    if (!journal.manualMemory) return true;
    const origin = chat.archives?.find(a => a.id === chat.activeArchiveId)?.origin;
    if (!origin?.messageId) return true;
    const written = Math.max(Number(journal.createdAt || 0), Number(journal.updatedAt || 0));
    if (written > Number(origin.createdAt)) return true;
    const anchor = chat.history?.find(m => m.id === origin.messageId);
    return written > 0 && written <= Number(anchor?.timestamp);
}

function inheritBranchMemoryCommitments(data, chatId, sourceArchiveId, archiveId, includedMessageIds, cutoff) {
    const state = data.memoryCommitments;
    if (!state || !Array.isArray(state.items)) return;
    const branchTime = Number(cutoff) || 0;
    state.items = state.items.filter(item => {
        if (item.characterId !== chatId || String(item.archiveId || 'default') !== String(sourceArchiveId || 'default')) return false;
        const sourceIds = item.agreement?.sourceMessageIds;
        if (!Array.isArray(sourceIds) || sourceIds.length < 2 || !sourceIds.every(id => includedMessageIds.has(id))) return false;
        if (!Number.isFinite(Number(item.createdAt)) || Number(item.createdAt) > branchTime) return false;

        const history = Array.isArray(item.stateHistory) ? item.stateHistory : [];
        if (!history.length) {
            // Older records without a replay log are safe to inherit only while still pending.
            if (item.state !== 'pending' || Number(item.updatedAt) > branchTime) return false;
            item.stateHistory = [{ state: 'pending', at: Number(item.createdAt) }];
            item.updatedAt = Number(item.createdAt);
            item.mentionedAt = null;
            item.closedAt = null;
            item.closeReason = null;
            item.lastTriggeredCycle = null;
            item.lastTriggeredPhase = null;
            item.phaseHistory = [];
            item.stickyRemaining = 0;
            delete item.resolutionEvidence;
            item.archiveId = archiveId;
            return true;
        }

        const retainedHistory = history.filter(event => Number.isFinite(Number(event.at)) && Number(event.at) <= branchTime);
        if (!retainedHistory.length || retainedHistory[0].state !== 'pending') return false;
        const latest = retainedHistory[retainedHistory.length - 1];
        if (!['pending', 'ready', 'mentioned', 'closed'].includes(latest.state)) return false;
        item.stateHistory = retainedHistory.map(event => ({ ...event }));
        item.state = latest.state;
        item.updatedAt = latest.at;
        item.mentionedAt = latest.state === 'mentioned' ? latest.at :
            latest.state === 'closed' ? retainedHistory.slice().reverse().find(event => event.state === 'mentioned')?.at ?? null : null;
        item.closedAt = latest.state === 'closed' ? latest.at : null;
        item.closeReason = latest.state === 'closed' ? latest.closeReason : null;
        item.lastTriggeredCycle = latest.state === 'mentioned' || latest.state === 'closed'
            ? latest.cycle ?? retainedHistory.slice().reverse().find(event => event.state === 'mentioned')?.cycle ?? null : null;
        item.lastTriggeredPhase = latest.state === 'mentioned' || latest.state === 'closed'
            ? latest.phase ?? retainedHistory.slice().reverse().find(event => event.state === 'mentioned')?.phase ?? null : null;
        item.phaseHistory = (item.phaseHistory || []).filter(event => Number(event.at) <= branchTime);
        for (const event of item.phaseHistory) {
            delete event.triggerKey;
            delete event.previousRuntime;
        }
        for (const event of item.stateHistory) {
            delete event.triggerKey;
            delete event.previousRuntime;
        }
        item.stickyRemaining = latest.state === 'mentioned' ? latest.stickyRemaining ?? 1 : 0;
        if (latest.state !== 'closed' || latest.closeReason !== 'fulfilled' ||
            !item.resolutionEvidence?.sourceMessageIds?.every(id => includedMessageIds.has(id))) delete item.resolutionEvidence;
        item.archiveId = archiveId;
        return true;
    });
    state.revision = Number.isInteger(state.revision) && state.revision >= 0 ? state.revision + 1 : 1;
}

async function createBranchArchiveAtMessage(messageId) {
    const chat = getCurrentChatEntity();
    if (!chat || !Array.isArray(chat.history)) return;
    const branchIndex = chat.history.findIndex(message => message.id === messageId);
    if (branchIndex < 0) return;

    syncChatActiveArchive(chat, true);
    const sourceArchive = getActiveArchive(chat);
    const suggestedName = makeArchiveName('分支');
    const name = prompt('分支存档名称', suggestedName);
    if (name === null) return;

    const data = cloneArchiveValue(sourceArchive.data);
    data.history = data.history.slice(0, branchIndex + 1);
    delete data.memoryContinuity;
    const includedMessageIds = new Set(data.history.map(message => message.id));
    if (data.statusPanel) {
        const panel = data.statusPanel;
        const cutoff = Number(data.history[branchIndex].timestamp);
        panel.history = (panel.history || []).filter(entry => entry?.messageId
            ? includedMessageIds.has(entry.messageId)
            : Number(entry?.timestamp) > 0 && Number(entry.timestamp) <= cutoff);
        panel.currentStatusRaw = panel.history[0]?.raw || '';
        panel.currentStatusHtml = panel.history[0]?.html || '';
    }
    const archiveId = createArchiveId();
    inheritBranchMemories(data, chat.id, sourceArchive.id, archiveId, includedMessageIds, branchIndex + 1);
    inheritBranchMemoryCommitments(data, chat.id, sourceArchive.id, archiveId, includedMessageIds, data.history[branchIndex].timestamp);
    if (typeof inheritBranchCharacterMemos === 'function') inheritBranchCharacterMemos(data, includedMessageIds, data.history[branchIndex].timestamp);
    data.callHistory = (data.callHistory || []).filter(call => !call.timestamp || call.timestamp <= (data.history[branchIndex].timestamp || Infinity));
    data.lastUserMessageTimestamp = [...data.history].reverse().find(message => message.role === 'user')?.timestamp || null;
    resetArchiveDerivedRuntime(data);

    const now = Date.now();
    const archive = {
        id: archiveId,
        name: name.trim() || suggestedName,
        createdAt: now,
        updatedAt: now,
        origin: {
            archiveId: sourceArchive.id,
            archiveName: sourceArchive.name,
            messageId,
            createdAt: now
        },
        data
    };
    if (!await activateCreatedArchive(chat, archive)) return false;
    showToast('分支存档已创建');
    return true;
}

const pendingArchiveSwitches = new WeakMap();

function switchChatArchive(archiveId) {
    const chat = getCurrentChatEntity();
    const type = currentChatType;
    if (!chat) return Promise.resolve(false);
    const previous = pendingArchiveSwitches.get(chat);
    const switchArchive = () => switchChatArchiveFor(chat, type, archiveId);
    const pending = previous ? previous.catch(() => {}).then(switchArchive) : switchArchive();
    pendingArchiveSwitches.set(chat, pending);
    return pending.finally(() => {
        if (pendingArchiveSwitches.get(chat) === pending) pendingArchiveSwitches.delete(chat);
    });
}

async function switchChatArchiveFor(chat, type, archiveId) {
    if (getCurrentChatEntity() !== chat || currentChatType !== type) return false;
    if (!chat || chat.activeArchiveId === archiveId) {
        closeArchiveManager();
        return Boolean(chat);
    }

    syncChatActiveArchive(chat, true);
    const archive = chat.archives.find(item => item.id === archiveId);
    if (!archive) return false;
    const previousId = chat.activeArchiveId;
    applyArchiveData(chat, archive);
    const history = chat.history;
    try { await saveData(); }
    catch (error) {
        restoreFailedArchiveSwitch(chat, previousId, archiveId, history);
        showToast('存档切换保存失败，已保留原存档和新消息');
        return false;
    }
    await globalThis.UvUVisualMemory?.invalidateArchive(chat.id, previousId).catch(error => console.warn('视觉记忆存档语境失效处理失败:', error.message));
    if (archiveSelectionIsCurrent(chat, type, archiveId, history)) {
        closeArchiveManager();
        openChatRoom(chat.id, type);
    }
    return true;
}

async function renameChatArchive(archiveId) {
    const chat = getCurrentChatEntity();
    const archive = chat?.archives.find(item => item.id === archiveId);
    if (!archive) return;
    const name = prompt('修改存档名称', archive.name);
    if (name === null || !name.trim()) return;
    const before = { name: archive.name, updatedAt: archive.updatedAt };
    archive.name = name.trim();
    archive.updatedAt = Date.now();
    const renamed = { name: archive.name, updatedAt: archive.updatedAt };
    try { await saveData(); }
    catch (error) {
        if (archive.name === renamed.name) archive.name = before.name;
        if (archive.updatedAt === renamed.updatedAt) archive.updatedAt = before.updatedAt;
        showToast('存档改名保存失败');
        return false;
    }
    if (getCurrentChatEntity() === chat) renderArchiveManager();
    return true;
}

async function deleteChatArchive(archiveId) {
    const chat = getCurrentChatEntity();
    if (!chat || chat.archives.length <= 1) {
        showToast('至少保留一个存档');
        return;
    }
    const archive = chat.archives.find(item => item.id === archiveId);
    if (!archive || !confirm(`确定删除“${archive.name}”吗？该操作不可恢复。`)) return;

    const type = currentChatType, index = chat.archives.indexOf(archive);
    const active = chat.activeArchiveId === archiveId;
    if (active) syncChatActiveArchive(chat, true);
    chat.archives.splice(index, 1);
    const fallback = active ? chat.archives[0] : null;
    if (active) applyArchiveData(chat, fallback);
    const history = chat.history;
    try { await saveData(); }
    catch (error) {
        if (!chat.archives.some(item => item.id === archiveId)) chat.archives.splice(Math.min(index, chat.archives.length), 0, archive);
        if (active) restoreFailedArchiveSwitch(chat, archiveId, fallback.id, history);
        showToast('存档删除保存失败，已恢复存档');
        return false;
    }
    globalThis.UvUVisualMemory?.deleteArchive(chat.id, archiveId).catch(error => console.warn('视觉记忆存档引用清理失败:', error.message));
    if (active && archiveSelectionIsCurrent(chat, type, fallback.id, history)) {
        closeArchiveManager();
        openChatRoom(chat.id, type);
    } else if (!active && getCurrentChatEntity() === chat) renderArchiveManager();
    showToast('存档已删除');
    return true;
}

function formatArchiveTime(timestamp) {
    const date = new Date(timestamp || Date.now());
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function renderArchiveManager() {
    const chat = getCurrentChatEntity();
    const list = document.getElementById('chat-archive-list');
    if (!chat || !list) return;
    syncChatActiveArchive(chat, false);

    const cards = chat.archives
        .slice()
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map(archive => {
            const active = archive.id === chat.activeArchiveId;
            const messageCount = archive.data?.history?.length || 0;
            const journalCount = archive.data?.memoryJournals?.length || 0;
            const card = document.createElement('article');
            card.className = 'chat-archive-card' + (active ? ' active' : '');
            card.dataset.archiveId = String(archive.id);
            card.tabIndex = 0;
            const main = document.createElement('div'); main.className = 'archive-card-main';
            const nameRow = document.createElement('div'); nameRow.className = 'archive-name-row';
            const name = document.createElement('strong'); name.textContent = String(archive.name || '未命名存档');
            nameRow.appendChild(name);
            if (active) { const tag = document.createElement('span'); tag.className = 'archive-active-tag'; tag.textContent = '当前'; nameRow.appendChild(tag); }
            const meta = document.createElement('div'); meta.className = 'archive-meta';
            meta.textContent = `${messageCount} 条消息 · ${journalCount} 篇日记 · ${formatArchiveTime(archive.updatedAt)}`;
            main.append(nameRow, meta);
            if (archive.origin) { const origin = document.createElement('div'); origin.className = 'archive-origin'; origin.textContent = '来自：' + String(archive.origin.archiveName || '其他存档'); main.appendChild(origin); }
            const actions = document.createElement('div'); actions.className = 'archive-actions';
            const addAction = (action, label, danger = false) => { const button = document.createElement('button'); button.type = 'button'; button.dataset.action = action; button.textContent = label; if (danger) button.className = 'danger'; actions.appendChild(button); };
            if (!active) addAction('switch', '进入');
            addAction('rename', '改名'); addAction('delete', '删除', true);
            card.append(main, actions);
            return card;
        });
    list.replaceChildren(...cards);
}

function openArchiveManager() {
    const overlay = document.getElementById('chat-archive-overlay');
    if (!overlay) return;
    renderArchiveManager();
    overlay.classList.add('visible');
}

function closeArchiveManager() {
    document.getElementById('chat-archive-overlay')?.classList.remove('visible');
}

function injectArchiveUi() {
    if (!document.getElementById('chat-archive-overlay')) {
        document.body.insertAdjacentHTML('beforeend', `
            <div id="chat-archive-overlay" class="chat-archive-overlay" aria-hidden="true">
                <section class="chat-archive-panel" role="dialog" aria-modal="true" aria-label="存档管理">
                    <header class="archive-panel-header">
                        <button type="button" id="close-chat-archives">‹</button>
                        <h2>存档管理</h2>
                        <button type="button" id="create-chat-archive">新建</button>
                    </header>
                    <p class="archive-help">新建存档会复用当前设置、人设和世界书绑定，但从空白聊天开始。</p>
                    <div id="chat-archive-list" class="chat-archive-list"></div>
                </section>
            </div>`);
    }

    const grids = document.querySelectorAll('#chat-expansion-panel .expansion-grid');
    const grid = grids[0];
    if (grid && !document.getElementById('chat-archives-btn')) {
        (grid.querySelector('#red-packet-btn') || grid).insertAdjacentHTML(grid.querySelector('#red-packet-btn') ? 'beforebegin' : 'beforeend', `
            <div class="expansion-item" id="chat-archives-btn">
                <div class="expansion-item-icon">
                    <svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 4h16v4H4V4m1 6h14v10H5V10m4 2v2h6v-2H9z"/></svg>
                </div>
                <span class="expansion-item-name">存档</span>
            </div>`);
    }
}

function setupChatArchiveSystem() {
    injectArchiveUi();
    document.getElementById('chat-archives-btn')?.addEventListener('click', openArchiveManager);
    document.getElementById('close-chat-archives')?.addEventListener('click', closeArchiveManager);
    document.getElementById('create-chat-archive')?.addEventListener('click', createBlankArchive);
    document.getElementById('chat-archive-overlay')?.addEventListener('click', event => {
        if (event.target.id === 'chat-archive-overlay') closeArchiveManager();
    });
    document.getElementById('chat-archive-list')?.addEventListener('click', event => {
        const button = event.target.closest('button[data-action]');
        const card = event.target.closest('.chat-archive-card');
        if (!card) return;
        if (!button) { const reveal = !card.classList.contains('reveal'); document.querySelectorAll('#chat-archive-list .chat-archive-card').forEach(el => el.classList.toggle('reveal', el === card && reveal)); return; }
        const archiveId = card.dataset.archiveId;
        if (button.dataset.action === 'switch') switchChatArchive(archiveId);
        if (button.dataset.action === 'rename') renameChatArchive(archiveId);
        if (button.dataset.action === 'delete') deleteChatArchive(archiveId);
    });
}
