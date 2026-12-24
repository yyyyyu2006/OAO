// --- 表情包管理 (js/modules/sticker.js) ---

async function moveStickersToGroup(ids, newGroup) {
    const selected = new Set(ids);
    const changes = (db.myStickers || []).filter(sticker => selected.has(sticker.id)).map(sticker => ({
        sticker, before: sticker.group, hadGroup: Object.hasOwn(sticker, 'group'), applied: newGroup
    }));
    changes.forEach(({ sticker, applied }) => { sticker.group = applied; });
    try {
        await saveData();
        return true;
    } catch (_) {
        changes.forEach(({ sticker, before, hadGroup, applied }) => {
            if (!db.myStickers.includes(sticker) || sticker.group !== applied) return;
            if (hadGroup) sticker.group = before; else delete sticker.group;
        });
        showToast('保存失败，分组已恢复，请重试');
        return false;
    }
}

async function setupStickerSystem() {
    const stickerMenuBtn = document.getElementById('sticker-menu-btn');
    const stickerMenuActionSheet = document.getElementById('sticker-menu-actionsheet');
    const stickerCategoryBar = document.getElementById('sticker-category-bar');
    
    const menuMultiSelectBtn = document.getElementById('menu-multi-select-btn');
    const menuBatchImportBtn = document.getElementById('menu-batch-import-btn');
    const menuAddNewBtn = document.getElementById('menu-add-new-btn');
    const menuSemanticLibraryBtn = document.getElementById('menu-sticker-semantic-library');
    const menuCancelBtn = document.getElementById('menu-cancel-btn');
    menuSemanticLibraryBtn?.addEventListener('click', () => {
        stickerMenuActionSheet.classList.remove('visible');
        openStickerSemanticLibrary();
    });

    const deleteSelectedStickersBtn = document.getElementById('delete-selected-stickers-btn');
    const moveStickerGroupBtn = document.getElementById('move-sticker-group-btn');
    const stickerManageBar = document.getElementById('sticker-manage-bar');
    const selectAllStickersBtn = document.getElementById('select-all-stickers-btn');

    const moveStickerModal = document.getElementById('move-sticker-modal');
    const moveTargetGroupInput = document.getElementById('move-target-group-input');
    const confirmMoveStickerBtn = document.getElementById('confirm-move-sticker-btn');
    const cancelMoveStickerBtn = document.getElementById('cancel-move-sticker-btn');
    const existingGroupsList = document.getElementById('existing-groups-list');

    const batchAddStickerModal = document.getElementById('batch-add-sticker-modal');
    const batchAddStickerForm = document.getElementById('batch-add-sticker-form');
    const stickerUrlsTextarea = document.getElementById('sticker-urls-textarea');
    const batchStickerGroupInput = document.getElementById('batch-sticker-group');
    const addStickerModal = document.getElementById('add-sticker-modal');
    const addStickerForm = document.getElementById('add-sticker-form');
    const stickerNameInput = document.getElementById('sticker-name');
    const stickerGroupInput = document.getElementById('sticker-group');
    const stickerEditIdInput = document.getElementById('sticker-edit-id');
    const stickerPreview = document.getElementById('sticker-preview');
    const stickerUrlInput = document.getElementById('sticker-url-input');
    const stickerFileUpload = document.getElementById('sticker-file-upload');
    const addStickerModalTitle = document.getElementById('add-sticker-modal-title');
    let imageRevision = 0;
    addStickerForm.addEventListener('reset', () => { imageRevision++; });

    stickerMenuBtn.addEventListener('click', () => {
        if (isStickerManageMode) {
            exitStickerManageMode();
        } else {
            stickerMenuActionSheet.classList.add('visible');
        }
    });

    menuCancelBtn.addEventListener('click', () => stickerMenuActionSheet.classList.remove('visible'));

    menuMultiSelectBtn.addEventListener('click', () => {
        stickerMenuActionSheet.classList.remove('visible');
        enterStickerManageMode();
    });

    function enterStickerManageMode() {
        isStickerManageMode = true;
        stickerManageBar.style.display = 'block';
        
        stickerMenuBtn.removeAttribute('aria-label');
        stickerMenuBtn.textContent = '完成';
        selectedStickerIds.clear();
        updateStickerSelectCount();
        renderStickerGrid(); 
    }

    function exitStickerManageMode() {
        isStickerManageMode = false;
        stickerManageBar.style.display = 'none';
        
        stickerMenuBtn.setAttribute('aria-label', '表情菜单');
        stickerMenuBtn.innerHTML = '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M3,6H21V8H3V6M3,11H21V13H3V11M3,16H21V18H3V16Z" /></svg>';
        selectedStickerIds.clear();
        renderStickerGrid();
    }

    function updateStickerSelectCount() {
        const count = selectedStickerIds.size;
        document.getElementById('sticker-select-count').textContent = `已选 ${count} 项`;
        deleteSelectedStickersBtn.disabled = count === 0;
        moveStickerGroupBtn.disabled = count === 0;
    }

    menuBatchImportBtn.addEventListener('click', () => {
        stickerMenuActionSheet.classList.remove('visible');
        batchAddStickerModal.classList.add('visible');
        stickerUrlsTextarea.value = '';
        batchStickerGroupInput.value = '';
    });

    menuAddNewBtn.addEventListener('click', () => {
        stickerMenuActionSheet.classList.remove('visible');
        addStickerModalTitle.textContent = '添加新表情';
        addStickerForm.reset();
        stickerEditIdInput.value = '';
        stickerPreview.innerHTML = '<span>预览</span>';
        stickerUrlInput.disabled = false;
        addStickerModal.classList.add('visible');
    });

    selectAllStickersBtn.addEventListener('click', () => {
        let stickersToSelect = [];
        
        if (currentStickerCategory === 'recent') {
            stickersToSelect = [...db.myStickers]
                .sort((a, b) => (b.lastUsedTime || 0) - (a.lastUsedTime || 0))
                .slice(0, 20);
        } else if (currentStickerCategory === 'all') {
            stickersToSelect = [...db.myStickers];
        } else if (currentStickerCategory === 'ungrouped') {
            stickersToSelect = db.myStickers.filter(s => !s.group);
        } else {
            stickersToSelect = db.myStickers.filter(s => s.group === currentStickerCategory);
        }

        stickersToSelect.forEach(s => selectedStickerIds.add(s.id));
        
        updateStickerSelectCount();
        renderStickerGrid();
        showToast(`已全选当前分组 ${stickersToSelect.length} 个表情`);
    });

    deleteSelectedStickersBtn.addEventListener('click', async () => {
        if (selectedStickerIds.size === 0) return;
        if (confirm(`确定要删除这 ${selectedStickerIds.size} 个表情吗？`)) {
            const idsToDelete = Array.from(selectedStickerIds);
            const ids = new Set(idsToDelete), before = db.myStickers;
            let after;
            try {
                await runDataPersistence(() => dexieDB.transaction('rw', dexieDB.tables, async () => {
                    await deleteGuardedRecords(dexieDB.myStickers, idsToDelete);
                    after = db.myStickers.filter(s => !ids.has(s.id));
                    db.myStickers = after;
                    await saveData();
                }));
            } catch (error) {
                if (db.myStickers === after) {
                    const present = new Set(after.map(sticker => sticker.id));
                    before.forEach((sticker, index) => {
                        if (ids.has(sticker.id) && !present.has(sticker.id)) after.splice(Math.min(index, after.length), 0, sticker);
                    });
                }
                showToast(error.name === 'DataConflictError' ? error.message : '删除失败，已恢复本次操作，请重试');
                return;
            }
            
            showToast('表情已彻底删除');
            exitStickerManageMode();
        }
    });

    moveStickerGroupBtn.addEventListener('click', () => {
        existingGroupsList.innerHTML = '';
        const groups = [...new Set(db.myStickers.map(s => s.group).filter(g => g))];
        groups.forEach(g => {
            const option = document.createElement('option');
            option.value = g;
            existingGroupsList.appendChild(option);
        });
        
        moveTargetGroupInput.value = '';
        moveStickerModal.classList.add('visible');
    });

    cancelMoveStickerBtn.addEventListener('click', () => moveStickerModal.classList.remove('visible'));

    confirmMoveStickerBtn.addEventListener('click', async () => {
        const newGroup = moveTargetGroupInput.value.trim();
        
        if (!await moveStickersToGroup(selectedStickerIds, newGroup)) return;
        showToast('分组已更新');
        moveStickerModal.classList.remove('visible');
        exitStickerManageMode();
        renderStickerCategories(); 
        renderStickerGrid();
    });

    stickerCategoryBar.addEventListener('click', (e) => {
        const item = e.target.closest('.sticker-category-item');
        if (item) {
            currentStickerCategory = item.dataset.category;
            renderStickerCategories(); 
            renderStickerGrid(); 
        }
    });

    batchAddStickerForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const textInput = stickerUrlsTextarea.value.trim();
        const groupName = batchStickerGroupInput.value.trim();
        if (!textInput) return showToast('请输入数据');
        const lines = textInput.split('\n');
        const newStickers = [];
        for (const line of lines) {
            let trimmedLine = line.trim().replace('：', ':');
            if (!trimmedLine) continue;
            const colonIndex = trimmedLine.indexOf(':');
            if (colonIndex <= 0) continue;
            const name = trimmedLine.substring(0, colonIndex).trim();
            const url = trimmedLine.substring(colonIndex + 1).trim();
            if (name && url.startsWith('http')) {
                newStickers.push({
                    id: `sticker_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
                    name: name,
                    data: url,
                    group: groupName,
                    lastUsedTime: Date.now() 
                });
            }
        }
        if (newStickers.length > 0) {
            const stickers = db.myStickers;
            stickers.push(...newStickers);
            try {
                await saveData();
            } catch (_) {
                if (db.myStickers === stickers) {
                    for (const sticker of newStickers) {
                        const index = stickers.indexOf(sticker);
                        if (index > -1) stickers.splice(index, 1);
                    }
                }
                showToast('保存失败，导入内容已恢复，请重试');
                return;
            }
            batchAddStickerModal.classList.remove('visible');
            showToast(`导入 ${newStickers.length} 个表情`);
            renderStickerCategories();
            renderStickerGrid();
        } else {
            showToast('格式错误');
        }
    });

    addStickerForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = stickerNameInput.value.trim();
        const group = stickerGroupInput.value.trim();
        const id = stickerEditIdInput.value;
        const previewImg = stickerPreview.querySelector('img');
        const data = previewImg?.getAttribute('src')?.trim();
        if (!name || !data) return showToast('请填写完整');
        if (typeof validStickerImage === 'function' && !validStickerImage(data)) return showToast('请选择有效图片或 HTTP(S) 图片链接');
        
        const stickerData = { name, data, group, lastUsedTime: Date.now(),
            keywords: typeof worldBookKeys === 'function' ? worldBookKeys(document.getElementById('sticker-keywords')?.value) : [],
            description: document.getElementById('sticker-description')?.value.trim() || '' };
        
        const stickers = db.myStickers;
        let appliedSticker = null;
        let previousSticker = null;
        if (id) {
            const index = stickers.findIndex(s => s.id === id);
            if (index > -1) {
                previousSticker = stickers[index];
                appliedSticker = { ...previousSticker, ...stickerData };
                stickers[index] = appliedSticker;
            }
        } else {
            stickerData.id = `sticker_${Date.now()}`;
            appliedSticker = stickerData;
            stickers.push(appliedSticker);
        }
        try {
            await saveData();
        } catch (_) {
            if (db.myStickers === stickers && appliedSticker) {
                const index = stickers.indexOf(appliedSticker);
                if (index > -1) {
                    if (previousSticker) {
                        for (const key of Object.keys(stickerData)) {
                            if (!Object.is(appliedSticker[key], stickerData[key])) continue;
                            if (Object.hasOwn(previousSticker, key)) appliedSticker[key] = previousSticker[key];
                            else delete appliedSticker[key];
                        }
                    } else {
                        stickers.splice(index, 1);
                    }
                }
            }
            showToast('保存失败，表情已恢复，请重试');
            return;
        }
        addStickerModal.classList.remove('visible');
        showToast('保存成功');
        renderStickerCategories();
        renderStickerGrid();
    });
    
    stickerUrlInput.addEventListener('input', (e) => {
        imageRevision++;
        stickerPreview.replaceChildren();
        const url = e.target.value.trim();
        if (url) {
            const image = document.createElement('img');
            image.src = url;
            image.alt = '预览';
            stickerPreview.appendChild(image);
        }
        stickerFileUpload.value = '';
    });
    stickerFileUpload.addEventListener('change', async (e) => {
        const revision = ++imageRevision;
        const database = db;
        const id = stickerEditIdInput.value;
        const file = e.target.files[0];
        if (file) {
            try {
                const compressedUrl = await compressImage(file, {quality: 0.8, maxWidth: 200, maxHeight: 200});
                if (revision !== imageRevision || db !== database || stickerEditIdInput.value !== id || !addStickerModal.classList.contains('visible')) return;
                stickerPreview.innerHTML = `<img src="${compressedUrl}" alt="预览">`;
                stickerUrlInput.value = '';
                stickerUrlInput.disabled = true;
            } catch (error) {
                showToast('压缩失败');
            }
        }
    });

    const stickerToggleBtn = document.getElementById('sticker-toggle-btn');
    stickerToggleBtn.addEventListener('click', (e) => {
        e.preventDefault();
        const msgInput = document.getElementById('message-input');
        const isKeyboardOpen = (document.activeElement === msgInput);
        
        if (msgInput) msgInput.blur(); // 强制收起键盘

        if (isKeyboardOpen) {
             // 键盘 -> 面板：无动画
             showPanel('sticker', true);
        } else {
            if (chatExpansionPanel.classList.contains('visible') && panelStickerArea.style.display !== 'none') {
                showPanel('none'); // 面板 -> 关闭：默认有动画
            } else {
                // 关闭 -> 面板 或 面板(功能) -> 面板(表情)：默认有动画
                showPanel('sticker');
            }
        }
    });
}

function renderStickerCategories() {
    const bar = document.getElementById('sticker-category-bar');
    bar.innerHTML = '';

    const groups = [...new Set(db.myStickers.map(s => s.group).filter(g => g))];
    
    const categories = [
        { id: 'recent', name: '最近使用' },
        { id: 'all', name: '全部' },
        ...groups.map(g => ({ id: g, name: g })),
        { id: 'ungrouped', name: '未分类' }
    ];

    categories.forEach(cat => {
        const item = document.createElement('div');
        item.className = `sticker-category-item ${currentStickerCategory === cat.id ? 'active' : ''}`;
        item.textContent = cat.name;
        item.dataset.category = cat.id;
        bar.appendChild(item);
    });
}

function renderStickerGrid() {
    const container = document.getElementById('sticker-grid-container');
    container.innerHTML = '';

    let stickersToShow = [];

    if (currentStickerCategory === 'recent') {
        stickersToShow = [...db.myStickers]
            .sort((a, b) => (b.lastUsedTime || 0) - (a.lastUsedTime || 0))
            .slice(0, 20);
        if (stickersToShow.length === 0) {
            container.innerHTML = '<p style="color:#aaa; text-align:center; grid-column:1/-1; padding:20px;">还没有使用过表情包哦</p>';
            return;
        }
    } else if (currentStickerCategory === 'all') {
        stickersToShow = [...db.myStickers];
    } else if (currentStickerCategory === 'ungrouped') {
        stickersToShow = db.myStickers.filter(s => !s.group);
    } else {
        stickersToShow = db.myStickers.filter(s => s.group === currentStickerCategory);
    }

    if (stickersToShow.length === 0) {
        container.innerHTML = '<p style="color:#aaa; text-align:center; grid-column:1/-1; padding:20px;">该分组下没有表情</p>';
        return;
    }

    stickersToShow.forEach(sticker => {
        const item = document.createElement('div');
        item.className = 'sticker-item';
        
        if (isStickerManageMode) {
            item.classList.add('is-managing');
            if (selectedStickerIds.has(sticker.id)) {
                item.classList.add('is-selected');
            }
        }
        
        const image = document.createElement('img'); image.src = sticker.data; image.alt = sticker.name;
        const label = document.createElement('span'); label.textContent = sticker.name;
        label.className = 'sticker-name';
        label.title = sticker.name;
        item.append(image, label);
        if (!isStickerManageMode) {
            const edit = document.createElement('button');
            edit.type = 'button';
            edit.className = 'sticker-edit-shortcut';
            edit.dataset.stickerId = sticker.id;
            edit.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m15 5 4 4M4 20l5-1L21 7a2.8 2.8 0 0 0-4-4L5 15l-1 5Z"/></svg>';
            edit.setAttribute('aria-label', '编辑表情：' + sticker.name);
            item.appendChild(edit);
        }

        item.addEventListener('click', () => {
            if (isStickerManageMode) {
                if (selectedStickerIds.has(sticker.id)) {
                    selectedStickerIds.delete(sticker.id);
                    item.classList.remove('is-selected');
                } else {
                    selectedStickerIds.add(sticker.id);
                    item.classList.add('is-selected');
                }
                const count = selectedStickerIds.size;
                document.getElementById('sticker-select-count').textContent = `已选 ${count} 项`;
                document.getElementById('delete-selected-stickers-btn').disabled = count === 0;
                document.getElementById('move-sticker-group-btn').disabled = count === 0;
            } else {
                sendSticker(sticker);
            }
        });

        container.appendChild(item);
    });
}

function handleStickerLongPress(stickerId) {
    if (isStickerManageMode) return;
    clearTimeout(longPressTimer);
    currentStickerActionTarget = stickerId;
    document.getElementById('sticker-actionsheet').classList.add('visible');
}

async function sendSticker(sticker) {
    const relationshipTarget = currentChatType === 'private' && db.characters.find(c => c.id === currentChatId);
    if (relationshipTarget && typeof relationshipCanSend === 'function' && !relationshipCanSend(relationshipTarget)) return;
    const chat = (currentChatType === 'private') ? db.characters.find(c => c.id === currentChatId) : db.groups.find(g => g.id === currentChatId);
    if (!chat) return;
    const chatId = currentChatId, chatType = currentChatType;
    const target = captureChatSendTarget();
    const quoteInfo = currentQuoteInfo?.chatId === chatId && currentQuoteInfo.chatType === chatType &&
        currentQuoteInfo.archiveId === chat.activeArchiveId ? currentQuoteInfo : null;
    const mutation = beginChatMutation(chat, chatType);
    const dbSticker = db.myStickers.find(s => s.id === sticker.id);
    const beforeUsed = dbSticker?.lastUsedTime;
    const usedAt = Date.now();
    if (dbSticker) {
        dbSticker.lastUsedTime = usedAt;
    }

    const myName = (currentChatType === 'private') ? chat.myName : chat.me.nickname;
    
    const messageContentForAI = `[${myName}发送的表情包：${sticker.name}]`;
    const message = {
        id: `msg_${Date.now()}`,
        role: 'user',
        content: messageContentForAI,
        parts: [{type: 'text', text: messageContentForAI + (sticker.description ? '\n[表情画面说明：' + sticker.description + ']' : '')}],
        stickerDescription: sticker.description || '',
        timestamp: Date.now(),
        stickerData: sticker.data 
    };
    if (quoteInfo) {
        message.quote = { messageId: quoteInfo.id, senderId: quoteInfo.senderId,
            senderName: quoteInfo.senderName, content: quoteInfo.content, timestamp: quoteInfo.timestamp };
    }
    if (currentChatType === 'group') {
        message.senderId = 'user_me';
    }
    if (typeof prepareRelationshipMessage === 'function') prepareRelationshipMessage(chat, message, currentChatType);
        chat.history.push(message);
    addMessageBubble(message, chatId, chatType);
    if (quoteInfo && currentQuoteInfo === quoteInfo) cancelQuoteReply();
    
    if (!await saveChatMutation(mutation, '表情发送未保存，请重试')) {
        if (dbSticker?.lastUsedTime === usedAt) {
            if (beforeUsed === undefined) delete dbSticker.lastUsedTime; else dbSticker.lastUsedTime = beforeUsed;
        }
        if (quoteInfo && isChatTargetVisible(target) && !currentQuoteInfo) startQuoteReply(quoteInfo.id);
        return;
    }
    renderChatList();
    
    if (isChatTargetVisible(target)) showPanel('none');
    return true;
}
