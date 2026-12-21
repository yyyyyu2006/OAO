let html2CanvasLoadPromise = null;

function loadHtml2Canvas() {
    if (typeof window.html2canvas === 'function') return Promise.resolve(window.html2canvas);
    if (html2CanvasLoadPromise) return html2CanvasLoadPromise;

    const script = document.createElement('script');
    script.src = 'https://cdn.bootcdn.net/ajax/libs/html2canvas/1.4.1/html2canvas.min.js';
    script.async = true;
    html2CanvasLoadPromise = new Promise((resolve, reject) => {
        script.onload = () => {
            if (typeof window.html2canvas === 'function') resolve(window.html2canvas);
            else reject(new Error('html2canvas loaded without exposing its capture function'));
        };
        script.onerror = () => reject(new Error('Failed to load html2canvas'));
        document.head.appendChild(script);
    }).catch(error => {
        script.remove();
        html2CanvasLoadPromise = null;
        throw error;
    });

    return html2CanvasLoadPromise;
}

// Capture only affected records; preserve unrelated arrivals and later edits on failure.
function captureChatSendTarget(chatId = currentChatId, type = currentChatType) {
    const chat = (type === 'private' ? db.characters : db.groups).find(item => item.id === chatId);
    return chat ? { chat, type, chatId, archiveId: chat.activeArchiveId, history: chat.history, relationshipRevision: chat.friendRelationship?.revision } : null;
}
function isChatSendTargetValid(target) {
    return Boolean(target && (target.type === 'private' ? db.characters : db.groups).includes(target.chat) &&
        target.chat.activeArchiveId === target.archiveId && target.chat.history === target.history &&
        target.relationshipRevision === target.chat.friendRelationship?.revision);
}
function isChatTargetVisible(target) {
    return isChatSendTargetValid(target) && currentChatId === target.chatId && currentChatType === target.type;
}
function beginChatMutation(chat, type, messages = [], fields = []) {
    const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
    return { chat, type, chatId: chat.id, archiveId: chat.activeArchiveId, history: chat.history,
        before: chat.history.slice(), messages: messages.map(message => ({ message, before: clone(message) })),
        fields: [...new Set(['status', 'statusPanel', ...fields])].map(key => ({ key, before: clone(chat[key]) })), clone };
}
async function saveChatMutation(state, failureText = '保存失败，已恢复本次操作，请重试') {
    const { chat, clone } = state;
    const appliedHistory = chat.history;
    const deletedRange = state.deletedRange;
    const archiveHistoryBeforeSave = deletedRange
        ? chat.archives?.find(item => item.id === state.archiveId)?.data?.history
        : null;
    const beforeIds = new Set(state.before.map(message => message.id));
    const appliedIds = new Set(appliedHistory.map(message => message.id));
    const added = new Map(appliedHistory.filter(message => !beforeIds.has(message.id)).map(message => [message.id, clone(message)]));
    const removed = deletedRange ? [] : state.before.filter(message => !appliedIds.has(message.id));
    state.messages.forEach(item => item.applied = clone(item.message));
    state.fields.forEach(item => item.applied = clone(chat[item.key]));
    const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    try {
        await saveData(state);
        if (globalThis.UvUVisualMemory) {
            globalThis.UvUVisualMemory.onMessagesCommitted(state, [...added.values()])
                .catch(error => console.warn('视觉记忆语境关联失败:', error.message));
        }
        return true;
    }
    catch (error) {
        const restoreDeletedRange = history => {
            const { startIndex, messages } = deletedRange;
            // Live records retain their identity. Use the nearest surviving boundary to keep later arrivals in place.
            const positions = new Map(history.map((message, index) => [message, index]));
            let insertAt;
            for (let i = startIndex + messages.length; i < state.before.length; i++) {
                if (!positions.has(state.before[i])) continue;
                insertAt = positions.get(state.before[i]);
                break;
            }
            if (insertAt === undefined) {
                for (let i = startIndex - 1; i >= 0; i--) {
                    if (!positions.has(state.before[i])) continue;
                    insertAt = positions.get(state.before[i]) + 1;
                    break;
                }
            }
            // Archive mirrors are deep copies, so an inactive mirror uses the original position.
            const restored = history === appliedHistory ? messages : cloneArchiveValue(messages);
            const index = insertAt ?? (history === appliedHistory ? 0 : Math.min(startIndex, history.length));
            const repaired = history.slice(0, index).concat(restored, history.slice(index));
            history.length = 0;
            for (const message of repaired) history.push(message);
        };
        const restore = data => {
            if (!data || !Array.isArray(data.history)) return;
            for (let i = data.history.length - 1; i >= 0; i--) if (added.has(data.history[i].id) && equal(data.history[i], added.get(data.history[i].id))) data.history.splice(i, 1);
            if (deletedRange) {
                if (data === chat) restoreDeletedRange(data.history);
                else if (chat.activeArchiveId === state.archiveId) data.history = cloneArchiveValue(chat.history);
                else if (data.history !== archiveHistoryBeforeSave) restoreDeletedRange(data.history);
            }
            if (removed.length) {
                const present = new Set(data.history.map(message => message.id));
                const removedIds = new Set(removed.map(message => message.id));
                const beforeAnchor = new Map();
                let anchor = null;
                // Restore large deletions in one pass while preserving concurrent arrivals.
                for (let i = state.before.length - 1; i >= 0; i--) {
                    const message = state.before[i];
                    if (present.has(message.id)) anchor = message.id;
                    else if (removedIds.has(message.id)) {
                        if (!beforeAnchor.has(anchor)) beforeAnchor.set(anchor, []);
                        beforeAnchor.get(anchor).push(message);
                    }
                }
                const restored = [];
                const appendBefore = id => {
                    const bucket = beforeAnchor.get(id) || [];
                    for (let i = bucket.length - 1; i >= 0; i--) restored.push(bucket[i]);
                };
                let lastSurvivor = -1;
                for (let i = 0; i < data.history.length; i++) if (beforeIds.has(data.history[i].id)) lastSurvivor = i;
                // Deleted trailing records preceded later arrivals; retain that order on rollback.
                if (lastSurvivor < 0) appendBefore(null);
                for (let i = 0; i < data.history.length; i++) {
                    const message = data.history[i];
                    appendBefore(message.id); restored.push(message);
                    if (i === lastSurvivor) appendBefore(null);
                }
                data.history.length = 0;
                for (const message of restored) data.history.push(message);
            }
            state.messages.forEach(item => {
                const message = data.history.find(message => message.id === item.before.id);
                if (message && equal(message, item.applied)) {
                    Object.keys(message).forEach(key => delete message[key]);
                    Object.assign(message, clone(item.before));
                    if (item.before.timestamp !== item.applied.timestamp) data.history.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
                }
            });
            state.fields.forEach(item => {
                if (equal(data[item.key], item.applied)) {
                    if (item.before === undefined) delete data[item.key];
                    else data[item.key] = clone(item.before);
                }
            });
        };
        if (chat.activeArchiveId === state.archiveId) restore(chat);
        const archive = chat.archives?.find(item => item.id === state.archiveId);
        if (archive?.data) restore(archive.data);
        if (currentChatId === chat.id && currentChatType === state.type && chat.activeArchiveId === state.archiveId) {
            if (typeof renderMessages === 'function') renderMessages(false, true);
            if (state.type === 'private') {
                const statusText = document.getElementById('chat-room-status-text');
                if (statusText) statusText.textContent = chat.status || '在线';
            }
        }
        if (typeof renderChatList === 'function') renderChatList();
        showToast(error?.name === 'DataConflictError' ? error.message : failureText);
        return false;
    }
}

// --- 消息操作模块 (编辑、撤回、多选、截图、历史记录管理) ---

let currentMultiSelectMode = 'delete'; // 'delete' or 'capture'
let isAddingMessageMode = false;
let messageEditRevision = 0; // Invalidate work from an earlier editor opening or save.
let messageEditSegmentId = null;
let messageSceneEditTarget = null;

function setupSceneMessageEditor(message = null, segmentId = null, raw = false) {
    messageEditSegmentId = segmentId;
    messageSceneEditTarget = message?.scene || globalThis.UvUScene?.plainUser(message, currentChatType)
        ? { target: captureChatSendTarget(), message, source: JSON.stringify(message) } : null;
    const group = document.getElementById('message-edit-narration-group');
    const checkbox = document.getElementById('message-edit-narration');
    if (!group || !checkbox) return;
    const available = !raw && currentChatType === 'private' && (globalThis.UvUScene?.plainUser(message, currentChatType) ||
        (message?.role === 'user' && !message.isWithdrawn && message.scene?.blocks.length === 1));
    group.hidden = !available;
    checkbox.disabled = !available;
    checkbox.checked = Boolean(available && message.scene?.blocks[0]?.kind === 'narration');
}
let addingAfterMessageId = null;
let messageSelectionScope = null;

function handleMessageLongPress(messageWrapper, x, y) {
    clearTimeout(longPressTimer);
    // 清除可能存在的文本选择，防止干扰菜单点击
    if (window.getSelection) {
        window.getSelection().removeAllRanges();
    }
    const messageId = messageWrapper.dataset.id;
    const chat = (currentChatType === 'private') ? db.characters.find(c => c.id === currentChatId) : db.groups.find(g => g.id === currentChatId);
    const message = chat.history.find(m => m.id === messageId);
    if (!message) return;
    const segmentId = messageWrapper.dataset.segmentId || null;
    const sceneMessage = globalThis.UvUScene?.hasScene(message);
    const menuChatType = currentChatType;
    const menuArchiveId = chat.activeArchiveId;
    if (isInMultiSelectMode) {
        if (!isCurrentMessageSelection(chat)) return;
        createContextMenu([{ label: '选到这里', action: () => selectMessagesTo(messageId) }], x, y);
        triggerHapticFeedback('medium');
        return;
    }

    const isImageRecognitionMsg = message.parts && message.parts.some(p => p.type === 'image');
    const isVoiceMessage = /\[.*?的语音：.*?\]/.test(message.content);
    const isStickerMessage = /\[.*?的表情包：.*?\]|\[.*?发送的表情包：.*?\]/.test(message.content);
    const isPhotoVideoMessage = /\[.*?发来的照片\/视频：.*?\]/.test(message.content);
    const isTransferMessage = /\[.*?给你转账：.*?\]|\[.*?的转账：.*?\]|\[.*?向.*?转账：.*?\]/.test(message.content);
    const isGiftMessage = /\[.*?送来的礼物：.*?\]|\[.*?向.*?送来了礼物：.*?\]/.test(message.content);
    
    let invisibleRegex;
    if (chat.showStatusUpdateMsg) {
        invisibleRegex = /\[.*?(?:接收|退回).*?的转账\]|\[.*?已接收礼物\]|\[system:.*?\]|\[.*?邀请.*?加入了群聊\]|\[.*?修改群名为：.*?\]|\[system-display:.*?\]/;
    } else {
        invisibleRegex = /\[.*?(?:接收|退回).*?的转账\]|\[.*?更新状态为：.*?\]|\[.*?已接收礼物\]|\[system:.*?\]|\[.*?邀请.*?加入了群聊\]|\[.*?修改群名为：.*?\]|\[system-display:.*?\]/;
    }
    const isInvisibleMessage = !sceneMessage && invisibleRegex.test(message.content);
    const isWithdrawn = message.isWithdrawn; 

    let menuItems = [];

    if (!isWithdrawn) {
        if (sceneMessage || (message.type !== 'forwarded-chat' && !isImageRecognitionMsg && !isVoiceMessage && !isStickerMessage && !isPhotoVideoMessage && !isTransferMessage && !isGiftMessage && !isInvisibleMessage)) {
            menuItems.push({label: '编辑', action: () => startMessageEdit(messageId, segmentId)});
        }
        
        if (!isInvisibleMessage && canQuoteMessage(message)) {
            menuItems.push({label: '引用', action: () => startQuoteReply(messageId, segmentId)});
        }

        if (message.role === 'user') {
            menuItems.push({label: '撤回', action: () => withdrawMessage(messageId)});
        }
        
        if (message.role === 'assistant') {
            if (!sceneMessage) menuItems.push({label: '接收照片', action: () => receiveAirDropPhoto(messageId)});
            menuItems.push({label: '新增', action: () => startAddNewMessage(messageId)});
        }
    }

    menuItems.push({
        label: isDebugMode ? '退出调试' : '进入调试',
        action: () => {
            isDebugMode = !isDebugMode;
            showToast(isDebugMode ? '已进入调试模式' : '已退出调试模式');
            renderMessages(false, true); 
        }
    });

    menuItems.push({label: '多选', action: () => enterMultiSelectMode(messageId)});
    menuItems.push({label: '删除', action: () => deleteSingleMessage(messageId, chat, menuChatType, menuArchiveId)});
    menuItems.push({label: '从这里创建分支', action: () => createBranchArchiveAtMessage(messageId)});

    if (menuItems.length > 0) {
        triggerHapticFeedback('medium');
        createContextMenu(menuItems, x, y);
    }
}

function startDebugEdit(messageId) {
    messageEditRevision++;
    exitMultiSelectMode();
    editingMessageId = messageId;
    isRawEditMode = true; 

    const chat = (currentChatType === 'private') ? db.characters.find(c => c.id === currentChatId) : db.groups.find(g => g.id === currentChatId);
    const message = chat.history.find(m => m.id === messageId);
    if (!message) return;
    setupSceneMessageEditor(message, null, true);

    const modal = document.getElementById('message-edit-modal');
    const textarea = document.getElementById('message-edit-textarea');
    const title = modal.querySelector('h3');
    const deleteBtn = document.getElementById('debug-delete-msg-btn'); 

    if (!modal.dataset.originalTitle) modal.dataset.originalTitle = title.textContent;
    title.textContent = "调试/编辑源码";

    const textMatch = message.content.match(/^\[(.*?)的消息：([\s\S]+?)\]$/);
    if (message.scene) {
        textarea.value = JSON.stringify(message.scene, null, 2);
    } else if (message.quote && textMatch) {
        const name = textMatch[1];
        const text = textMatch[2];
        const quoteContent = message.quote.content;
        textarea.value = `[${name}引用“${quoteContent}”并回复：${text}]`;
    } else {
        textarea.value = message.content; 
    }

    const timestampInput = document.getElementById('message-edit-timestamp');
    const timestampGroup = document.getElementById('message-edit-timestamp-group');
    if (timestampInput && timestampGroup) {
        const date = new Date(message.timestamp);
        const Y = date.getFullYear();
        const M = String(date.getMonth() + 1).padStart(2, '0');
        const D = String(date.getDate()).padStart(2, '0');
        const h = String(date.getHours()).padStart(2, '0');
        const m = String(date.getMinutes()).padStart(2, '0');
        timestampInput.value = `${Y}-${M}-${D}T${h}:${m}`;
        timestampInput.dataset.originalValue = timestampInput.value;
        timestampGroup.style.display = 'flex';
    }
    
    const debugType = currentChatType, debugArchiveId = chat.activeArchiveId;
    if (deleteBtn) {
        deleteBtn.style.display = 'block';
        const newDeleteBtn = deleteBtn.cloneNode(true);
        deleteBtn.parentNode.replaceChild(newDeleteBtn, deleteBtn);
        
        newDeleteBtn.addEventListener('click', async () => {
            if (confirm('【调试模式】确定要永久删除这条消息吗？')) {
                await deleteSingleMessage(messageId, chat, debugType, debugArchiveId);
            }
        });
    }

    modal.classList.add('visible');
    textarea.focus();
}

function getQuoteMessageContent(message, segmentId = null) {
    if (message?.scene && !message.isWithdrawn) return segmentId
        ? globalThis.UvUScene.block(message, segmentId)?.text || '' : message.scene.blocks.map(block => block.text).join('\n');
    const content = typeof message.content === 'string' ? message.content : '';
    if (message.parts?.some(part => part.type === 'image')) return '[图片]';
    if (/\[.*?(?:发送的|的)表情包[：:]/.test(content)) return '[表情包]';
    if (/\[.*?的语音[：:]/.test(content)) return '[语音]';
    if (/\[.*?发来的(?:照片\/视频|照片|视频)[：:]/.test(content)) return '[照片/视频]';
    if (message.type === 'red-packet') return '[红包]';
    if (message.type === 'forwarded-chat') return '[聊天记录]';
    const match = content.match(/^\[.*?的消息[：:]([\s\S]*)\]$/);
    if (match) return match[1];
    const reply = content.match(/^\[.*?引用[“"]([\s\S]*?)[”"]并回复[：:]([\s\S]*)\]$/);
    return reply ? reply[2] : content;
}

function canQuoteMessage(message) {
    return Boolean(message && ['user', 'assistant'].includes(message.role) &&
        !message.isWithdrawn && !message.isThinking && !message.isStatusUpdate && !message.relationshipDelivery &&
        !/^\s*(?:<thinking>|\[system(?:-display)?:)/.test(message.content || ''));
}

// 先锁定方向再接管手势，保留纵向滚动、双指缩放和组件内部的横向滚动。
function setupMessageReplyGestures(area) {
    if (!area || area.dataset.replyGesturesBound) return;
    area.dataset.replyGesturesBound = 'true';
    const THRESHOLD = 56;
    let gesture = null;
    let suppressClickUntil = 0;
    const getChat = () => currentChatType === 'private'
        ? db.characters.find(item => item.id === currentChatId)
        : db.groups.find(item => item.id === currentChatId);
    const sameChat = state => state.chatId === currentChatId && state.chatType === currentChatType &&
        state.archiveId === getChat()?.activeArchiveId &&
        Boolean(area.closest('.screen')?.classList.contains('active'));
    const reset = () => {
        clearTimeout(longPressTimer);
        if (!gesture) return;
        const { row, wrapper } = gesture;
        row.style.setProperty('--reply-swipe-offset', '0px');
        row.classList.remove('message-reply-dragging');
        wrapper.classList.remove('message-reply-ready');
        setTimeout(() => {
            if (gesture?.row === row) return;
            row.classList.remove('message-reply-swipe-row');
            row.style.removeProperty('--reply-swipe-offset');
            wrapper.classList.remove('message-reply-swiping');
        }, 180);
        gesture = null;
    };
    area.addEventListener('touchstart', event => {
        reset();
        if (event.touches.length !== 1) return;
        const target = event.target;
        if (target.closest('a, button, input, textarea, select, video, audio, iframe, [contenteditable]')) return;
        const wrapper = target.closest('.message-wrapper[data-id]');
        if (!wrapper) return;
        const message = getChat()?.history?.find(item => item.id === wrapper.dataset.id);
        if (!message) return;
        // 撤回/系统消息仍可长按删除或调试，只限制它们的左滑引用。
        let quotable = !isInMultiSelectMode && canQuoteMessage(message) && !wrapper.classList.contains('system-notification') &&
            !target.closest('.html-bubble, .quoted-message');
        // 已选中文字时让用户继续系统复制操作。
        if (!isInMultiSelectMode && window.getSelection()?.toString()) return;
        for (let element = target; element && element !== wrapper; element = element.parentElement) {
            if (element.scrollWidth > element.clientWidth + 2 && /auto|scroll/.test(getComputedStyle(element).overflowX)) quotable = false;
        }
        const touch = event.touches[0];
        gesture = { wrapper, row: wrapper.querySelector('.message-bubble-row') || wrapper, segmentId: wrapper.dataset.segmentId || null,
            id: message.id, touchId: touch.identifier, x: touch.clientX, y: touch.clientY,
            dx: 0, dy: 0, axis: '', chatId: currentChatId, chatType: currentChatType,
            archiveId: getChat()?.activeArchiveId, ready: false, quotable };
        const state = gesture;
        longPressTimer = setTimeout(() => {
            if (gesture !== state || !sameChat(state)) return;
            suppressClickUntil = Date.now() + 500;
            reset();
            handleMessageLongPress(wrapper, touch.clientX, touch.clientY);
        }, 400);
    // 移动端先注册可取消的触摸序列；否则部分浏览器会提前交给原生滚动。
    }, { passive: false });
    area.addEventListener('touchmove', event => {
        if (!gesture) return;
        if (event.touches.length !== 1 || !sameChat(gesture)) { reset(); return; }
        const touch = Array.from(event.touches).find(item => item.identifier === gesture.touchId);
        if (!touch) { reset(); return; }
        gesture.dx = touch.clientX - gesture.x;
        gesture.dy = touch.clientY - gesture.y;
        const horizontal = Math.abs(gesture.dx);
        const vertical = Math.abs(gesture.dy);
        if (horizontal > 6 || vertical > 6) clearTimeout(longPressTimer);
        if (!gesture.axis && Math.max(horizontal, vertical) >= 12) {
            gesture.axis = gesture.quotable && gesture.dx < 0 && horizontal > vertical * 1.3 ? 'horizontal' : 'scroll';
        }
        if (gesture.axis !== 'horizontal') return;
        // 某些 WebView 会提供不可取消的 move，但仍会正常发送 end。
        // 继续跟踪坐标；原生滚动真正接管时会由 touchcancel 取消本次引用。
        if (event.cancelable) event.preventDefault();
        gesture.row.classList.add('message-reply-swipe-row', 'message-reply-dragging');
        gesture.wrapper.classList.add('message-reply-swiping');
        gesture.row.style.setProperty('--reply-swipe-offset', `${Math.max(-84, Math.min(0, gesture.dx))}px`);
        const ready = gesture.dx <= -THRESHOLD && horizontal > vertical * 1.3;
        gesture.wrapper.classList.toggle('message-reply-ready', ready);
        if (ready && !gesture.ready) triggerHapticFeedback('light');
        gesture.ready = ready;
    }, { passive: false });
    area.addEventListener('touchend', event => {
        if (!gesture) return;
        const state = gesture;
        const touch = Array.from(event.changedTouches).find(item => item.identifier === state.touchId);
        if (!touch) return;
        const dx = touch.clientX - state.x;
        const dy = touch.clientY - state.y;
        // 快速滑动时浏览器可能合并/省略 move，松手坐标仍应能完成方向判定。
        const horizontal = state.quotable && state.axis !== 'scroll' && dx < -12 &&
            Math.abs(dx) > Math.abs(dy) * 1.3;
        const reply = state.quotable && horizontal && dx <= -THRESHOLD && Math.abs(dx) > Math.abs(dy) * 1.3 &&
            !isInMultiSelectMode && sameChat(state);
        reset();
        if (horizontal) {
            if (event.cancelable) event.preventDefault();
            suppressClickUntil = Date.now() + 500;
        }
        if (reply) {
            removeContextMenu();
            startQuoteReply(state.id, state.segmentId);
        }
    }, { passive: false });
    area.addEventListener('touchcancel', reset, { passive: true });
    area.addEventListener('click', event => {
        if (Date.now() >= suppressClickUntil) return;
        event.preventDefault();
        event.stopImmediatePropagation();
    }, true);
    // 在页面切换或进入后台时释放拖拽状态，避免旧会话的消息触发引用。
    document.addEventListener('visibilitychange', () => { if (document.hidden) reset(); });
}

function startQuoteReply(messageId, segmentId = null) {
    const chat = (currentChatType === 'private') ? db.characters.find(c => c.id === currentChatId) : db.groups.find(g => g.id === currentChatId);
    const message = chat?.history?.find(m => m.id === messageId);
    if (!canQuoteMessage(message) || isInMultiSelectMode) return;
    if (segmentId && !globalThis.UvUScene?.block(message, segmentId)) return;

    let senderName = '';
    let senderId = '';
    if (message.role === 'user') {
        senderName = (currentChatType === 'private')
            ? ((chat.myRemarkName && chat.myRemarkName.trim()) || chat.myName || 'User')
            : (chat.me?.nickname || '我');
        senderId = 'user_me';
    } else { 
        if (currentChatType === 'private') {
            senderName = chat.remarkName || chat.realName || '对方';
            senderId = chat.id;
        } else {
            const sender = (chat.members || []).find(m => m.id === message.senderId);
            senderName = sender ? sender.groupNickname : '未知成员';
            senderId = sender ? sender.id : (message.senderId || 'unknown');
        }
    }
    
    currentQuoteInfo = {
        id: message.id,
        senderId: senderId,
        senderName: senderName,
        content: getQuoteMessageContent(message, segmentId),
        ...(segmentId ? { segmentId } : {}),
        timestamp: message.timestamp,
        chatId: currentChatId,
        chatType: currentChatType,
        archiveId: chat.activeArchiveId
    };

    const previewBar = document.getElementById('reply-preview-bar');
    previewBar.querySelector('.reply-preview-name').textContent = `回复 ${senderName}`;
    previewBar.querySelector('.reply-preview-text').textContent = currentQuoteInfo.content;
    previewBar.querySelector('.reply-preview-text').title = currentQuoteInfo.content;
    previewBar.setAttribute('aria-hidden', 'false');
    previewBar.classList.add('visible');
    
    // 与手动点输入框保持一致：允许移动端把输入框移到软键盘上方。
    // 必须同步聚焦，延迟到计时器后会让 iOS 丢失唤起键盘的用户手势。
    messageInput.focus();
}

function cancelQuoteReply() {
    currentQuoteInfo = null;
    const previewBar = document.getElementById('reply-preview-bar');
    if (!previewBar) return;
    previewBar.classList.remove('visible');
    previewBar.setAttribute('aria-hidden', 'true');
    previewBar.querySelector('.reply-preview-name').textContent = '';
    previewBar.querySelector('.reply-preview-text').textContent = '';
    previewBar.querySelector('.reply-preview-text').removeAttribute('title');
}

function startAddNewMessage(messageId) {
    setupSceneMessageEditor();
    messageEditRevision++;
    exitMultiSelectMode();
    isAddingMessageMode = true;
    addingAfterMessageId = messageId;
    isRawEditMode = false;
    
    const modal = document.getElementById('message-edit-modal');
    const textarea = document.getElementById('message-edit-textarea');
    const title = document.getElementById('message-edit-modal-title');
    const typeGroup = document.getElementById('message-edit-type-group');
    const typeSelect = document.getElementById('message-edit-type');
    
    if (title) title.textContent = "新增角色消息";
    if (typeGroup) typeGroup.style.display = 'block';
    if (typeSelect) {
        typeSelect.value = 'text';
        textarea.placeholder = "输入文字内容...";
        
        // 绑定类型切换事件
        typeSelect.onchange = () => {
            switch(typeSelect.value) {
                case 'text': textarea.placeholder = "输入文字内容..."; break;
                case 'voice': textarea.placeholder = "输入语音内容..."; break;
                case 'image': textarea.placeholder = "输入照片/视频描述或URL..."; break;
                case 'sticker': textarea.placeholder = "输入表情包名称..."; break;
            }
        };
    }
    
    textarea.value = '';
    
    const timestampGroup = document.getElementById('message-edit-timestamp-group');
    if (timestampGroup) timestampGroup.style.display = 'none';
    
    modal.classList.add('visible');
    textarea.focus();
}

function startMessageEdit(messageId, segmentId = null) {
    const currentChat = currentChatType === 'private' ? db.characters.find(c => c.id === currentChatId) : db.groups.find(g => g.id === currentChatId);
    if (currentChat?.history.find(message => message.id === messageId)?.type === 'forwarded-chat') {
        showToast('合并记录保留原始内容，请编辑原消息后重新转发');
        return;
    }
    messageEditRevision++;
    exitMultiSelectMode();
    editingMessageId = messageId;
    isRawEditMode = false;
    isAddingMessageMode = false;
    const chat = (currentChatType === 'private') ? db.characters.find(c => c.id === currentChatId) : db.groups.find(g => g.id === currentChatId);
    const message = chat.history.find(m => m.id === messageId);
    if (!message) return;
    if (message.scene && !segmentId) segmentId = message.scene.blocks[0]?.id;
    setupSceneMessageEditor(message, segmentId);

    const modal = document.getElementById('message-edit-modal');
    const textarea = document.getElementById('message-edit-textarea');
    const title = document.getElementById('message-edit-modal-title');
    const typeGroup = document.getElementById('message-edit-type-group');
    
    if (title) title.textContent = "编辑消息";
    if (typeGroup) typeGroup.style.display = 'none';

    let contentToEdit = message.scene ? globalThis.UvUScene.block(message, segmentId)?.text : message.content;
    if (contentToEdit === undefined) { cancelMessageEdit(); return; }
    const plainTextMatch = contentToEdit.match(/^\[.*?：([\s\S]*)\]$/);
    if (!message.scene && plainTextMatch && plainTextMatch[1]) {
        contentToEdit = plainTextMatch[1].trim();
    }
    if (!message.scene) contentToEdit = contentToEdit.replace(/\[发送时间:.*?\]/g, '').trim();
    
    textarea.value = contentToEdit;

    const timestampInput = document.getElementById('message-edit-timestamp');
    const timestampGroup = document.getElementById('message-edit-timestamp-group');
    if (timestampInput && timestampGroup) {
        const date = new Date(message.timestamp);
        const Y = date.getFullYear();
        const M = String(date.getMonth() + 1).padStart(2, '0');
        const D = String(date.getDate()).padStart(2, '0');
        const h = String(date.getHours()).padStart(2, '0');
        const m = String(date.getMinutes()).padStart(2, '0');
        timestampInput.value = `${Y}-${M}-${D}T${h}:${m}`;
        timestampInput.dataset.originalValue = timestampInput.value;
        timestampGroup.style.display = 'flex';
    }

    modal.classList.add('visible');
    textarea.focus();
}

async function saveMessageEdit() {
    const newText = document.getElementById('message-edit-textarea').value.trim();
    if (!newText) {
        cancelMessageEdit();
        return;
    }
    
    if (!isAddingMessageMode && !editingMessageId) {
        cancelMessageEdit();
        return;
    }

    const chat = (currentChatType === 'private') ? db.characters.find(c => c.id === currentChatId) : db.groups.find(g => g.id === currentChatId);
    
    if (!chat) return;
    const target = captureChatSendTarget();
    const editRevision = ++messageEditRevision;
    let mutation = beginChatMutation(chat, currentChatType, chat.history.filter(message => message.id === editingMessageId));
    const editToken = editingMessageId;
    const sceneEdit = messageSceneEditTarget;
    if (sceneEdit && (!isChatSendTargetValid(sceneEdit.target) || sceneEdit.target.chat !== chat ||
        !chat.history.includes(sceneEdit.message) || JSON.stringify(sceneEdit.message) !== sceneEdit.source)) {
        showToast('消息或存档已变化，请重新打开编辑；当前草稿仍保留'); return;
    }
    if (isAddingMessageMode) {
        const targetIndex = chat.history.findIndex(m => m.id === addingAfterMessageId);
        if (targetIndex === -1) {
            cancelMessageEdit();
            return;
        }
        
        const targetMessage = chat.history[targetIndex];
        let senderName = '';
        let senderId = '';
        
        if (currentChatType === 'private') {
            senderName = chat.realName;
            senderId = chat.id;
        } else {
            const sender = chat.members.find(m => m.id === targetMessage.senderId);
            senderName = sender ? (sender.realName || sender.groupNickname) : '未知成员';
            senderId = targetMessage.senderId;
        }
        
        const typeSelect = document.getElementById('message-edit-type');
        const msgType = typeSelect ? typeSelect.value : 'text';
        let formattedContent = '';
        
        switch(msgType) {
            case 'text':
                formattedContent = `[${senderName}的消息：${newText}]`;
                break;
            case 'voice':
                formattedContent = `[${senderName}的语音：${newText}]`;
                break;
            case 'image':
                formattedContent = `[${senderName}发来的照片/视频：${newText}]`;
                break;
            case 'sticker':
                formattedContent = `[${senderName}的表情包：${newText}]`;
                break;
            default:
                formattedContent = `[${senderName}的消息：${newText}]`;
        }
        
        const newMessage = {
            id: `msg_${Date.now()}_${Math.random()}`,
            role: 'assistant',
            content: formattedContent,
            parts: [{type: 'text', text: formattedContent}],
            timestamp: targetMessage.timestamp + 1,
            senderId: senderId
        };
        
        chat.history.splice(targetIndex + 1, 0, newMessage);
        
    } else {
        const messageIndex = chat.history.findIndex(m => m.id === editingMessageId);
        if (messageIndex === -1) {
            cancelMessageEdit();
            return;
        }
        const originalMessage = chat.history[messageIndex];
        const originalText = JSON.stringify(originalMessage);
        const editedMessage = mutation.clone(originalMessage);
        // 调试源码编辑转发卡片时转为普通文本，避免卡片快照与正文分离。
        if (editedMessage.type === 'forwarded-chat') {
            if (!isRawEditMode) { cancelMessageEdit(); return; }
            delete editedMessage.type;
            delete editedMessage.forwardedChat;
        }

        const wantsNarration = document.getElementById('message-edit-narration')?.checked === true;
        const canConvert = !isRawEditMode && currentChatType === 'private' &&
            (globalThis.UvUScene?.plainUser(originalMessage, currentChatType) || originalMessage.scene?.blocks.length === 1 && originalMessage.role === 'user');
        if (originalMessage.scene || (canConvert && wantsNarration)) {
            try {
                let next;
                if (isRawEditMode) {
                    next = { ...editedMessage, scene: JSON.parse(newText) };
                    globalThis.UvUScene.sync(next); globalThis.UvUScene.validateMessage(next);
                } else if (canConvert) next = globalThis.UvUScene.convert(originalMessage, newText, wantsNarration, chat);
                else next = globalThis.UvUScene.edit(originalMessage, messageEditSegmentId, newText);
                Object.assign(editedMessage, next);
                if (!next.scene) delete editedMessage.scene;
            } catch (error) { showToast(error.message); return; }
        } else if (isRawEditMode) {
            const quoteRegex = /^\[(.*?)引用[“"]([\s\S]*?)[”"]并回复：([\s\S]*?)\]$/;
            const match = newText.match(quoteRegex);

            if (match) {
                const name = match[1];
                const quoteContent = match[2];
                const replyText = match[3];

                if (editedMessage.quote) {
                    editedMessage.quote.content = quoteContent;

                    const targetContent = quoteContent.trim();
                    const originalMessage = chat.history.slice().reverse().find(m => {
                        if (m.id === editedMessage.id) return false;
                        let text = m.content;
                        const plainTextMatch = text.match(/^\[.*?：([\s\S]*)\]$/);
                        if (plainTextMatch && plainTextMatch[1]) {
                            text = plainTextMatch[1].trim();
                        }
                        text = text.replace(/\[发送时间:.*?\]$/, '').trim();
                        return text === targetContent;
                    });

                    if (originalMessage) {
                        let newSenderId;
                        if (originalMessage.role === 'user') {
                            newSenderId = 'user_me';
                        } else {
                            newSenderId = originalMessage.senderId || (currentChatType === 'private' ? chat.id : 'unknown');
                        }
                        editedMessage.quote.senderId = newSenderId;
                        editedMessage.quote.messageId = originalMessage.id;
                    }
                }
                editedMessage.content = `[${name}的消息：${replyText}]`;
            } else {
                editedMessage.content = newText;
            }

            if (editedMessage.parts) {
                editedMessage.parts = [{type: 'text', text: editedMessage.content}];
            }
        } else {
            const oldContent = editedMessage.content;
            const prefixMatch = oldContent.match(/(\[.*?的(?:消息|语音|表情包|照片\/视频)[：:])[\s\S]+\]/);
            let newContent;

            if (prefixMatch && prefixMatch[1]) {
                const prefix = prefixMatch[1];
                newContent = `${prefix}${newText}]`;
            } else {
                newContent = newText;
            }

            editedMessage.content = newContent;
            if (editedMessage.parts) {
                editedMessage.parts = [{type: 'text', text: newContent}];
            }
        }

        const timestampInput = document.getElementById('message-edit-timestamp');
        if (timestampInput && timestampInput.value) {
            if (timestampInput.value !== timestampInput.dataset.originalValue) {
                const newTime = new Date(timestampInput.value).getTime();
                if (!isNaN(newTime)) {
                    editedMessage.timestamp = newTime;
                }
            }
        }
        
        let statusUpdate = null;
        if (target.type === 'private' && !editedMessage.scene) {
            if (chat.statusPanel && chat.statusPanel.enabled && chat.statusPanel.regexPattern) {
                try {
                    let pattern = chat.statusPanel.regexPattern;
                    let flags = 'gs'; 

                    const matchParts = pattern.match(/^\/(.*?)\/([a-z]*)$/);
                    if (matchParts) {
                        pattern = matchParts[1];
                        flags = matchParts[2] || 'gs';
                        if (!flags.includes('s')) flags += 's';
                    }

                    const panel = chat.statusPanel, configured = panel.regexPattern, template = panel.replacePattern;
                    await prepareStatusRegexJobs([{source: pattern, flags, text: editedMessage.content}]);
                    if (!isChatSendTargetValid(target) || editingMessageId !== editToken || messageEditRevision !== editRevision ||
                        !target.history.includes(originalMessage) || JSON.stringify(originalMessage) !== originalText) return;
                    const regex = createStatusRegex(pattern, flags);
                    const match = chat.statusPanel === panel && panel.enabled && panel.regexPattern === configured && panel.replacePattern === template
                        ? regex.exec(editedMessage.content) : null;
                    
                    if (match) {
                        const rawStatus = match[0];
                        
                        let html = chat.statusPanel.replacePattern;
                        
                        html = html.replace(/\$(\d+)/g, (token, index) => match[Number(index)] !== undefined ? escapeDisplayHtml(match[Number(index)]) : token);
                        statusUpdate = {panel, raw: rawStatus, html};
                        
                        editedMessage.isStatusUpdate = true;
                        editedMessage.statusSnapshot = {
                            regex: pattern,
                            replacePattern: chat.statusPanel.replacePattern
                        };
                    } else {
                        editedMessage.isStatusUpdate = false;
                        delete editedMessage.statusSnapshot;
                    }
                } catch (e) {
                    console.error("编辑时解析状态栏错误:", e);
                }
            }
        }
        // Finish asynchronous preparation before exposing any edit to shared history.
        if (!isChatSendTargetValid(target) || editingMessageId !== editToken || messageEditRevision !== editRevision ||
            !target.history.includes(originalMessage) || JSON.stringify(originalMessage) !== originalText) return;
        mutation = beginChatMutation(chat, target.type, [originalMessage]);
        Object.keys(originalMessage).forEach(key => delete originalMessage[key]);
        Object.assign(originalMessage, editedMessage);
        if (mutation.messages[0].before.timestamp !== editedMessage.timestamp) chat.history.sort((a, b) => a.timestamp - b.timestamp);
        if (target.type === 'private') recalculateChatStatus(chat);
        if (statusUpdate) {
            statusUpdate.panel.currentStatusRaw = statusUpdate.raw;
            statusUpdate.panel.currentStatusHtml = statusUpdate.html;
        }
    }

    if (!await saveChatMutation(mutation)) return;
    if (!isChatTargetVisible(target) || editingMessageId !== editToken || messageEditRevision !== editRevision) return;
    currentPage = 1;
    renderMessages(false, true);
    renderChatList();
    cancelMessageEdit();
}

function cancelMessageEdit() {
    setupSceneMessageEditor();
    messageEditRevision++;
    editingMessageId = null;
    isRawEditMode = false; 
    isAddingMessageMode = false;
    addingAfterMessageId = null;
    
    const modal = document.getElementById('message-edit-modal');
    const deleteBtn = document.getElementById('debug-delete-msg-btn');
    if (deleteBtn) deleteBtn.style.display = 'none';

    const timestampInput = document.getElementById('message-edit-timestamp');
    const timestampGroup = document.getElementById('message-edit-timestamp-group');
    if (timestampInput && timestampGroup) {
        timestampInput.value = '';
        timestampGroup.style.display = 'none';
    }
    
    const typeGroup = document.getElementById('message-edit-type-group');
    if (typeGroup) typeGroup.style.display = 'none';

    if (modal) {
        modal.classList.remove('visible');
        const title = document.getElementById('message-edit-modal-title');
        if (title) {
            title.textContent = "编辑消息";
        }
    }
}

function enterMultiSelectMode(initialMessageId, mode = 'delete') {
    if (typeof window.clearStickerSuggestions === 'function') window.clearStickerSuggestions();
    const chat = (currentChatType === 'private') ? db.characters.find(c => c.id === currentChatId) : db.groups.find(g => g.id === currentChatId);
    if (!chat) return;
    removeContextMenu();
    isInMultiSelectMode = true;
    currentMultiSelectMode = mode;
    messageSelectionScope = { chatId: chat.id, type: currentChatType, archiveId: chat.activeArchiveId, anchorId: null, direction: 'down' };
    multiSelectBar.classList.remove('visible');
    document.getElementById('capture-mode-bar').classList.remove('visible');
    
    chatRoomHeaderDefault.style.display = 'none';
    chatRoomHeaderSelect.style.display = 'flex';
    document.querySelector('.chat-input-wrapper').style.display = 'none';
    
    if (mode === 'delete') {
        multiSelectBar.classList.add('visible');
        document.getElementById('multi-select-title').textContent = '选择消息';
    } else if (mode === 'capture') {
        document.getElementById('capture-mode-bar').classList.add('visible');
        document.getElementById('multi-select-title').textContent = '选择截图范围';
    }
    
    chatRoomScreen.classList.add('multi-select-active');
    selectedMessageIds.clear();
    if (initialMessageId) {
        toggleMessageSelection(initialMessageId);
    }
    updateMessageSelectionUI();
}

function findChatMessageWrappersById(root, id) {
    if (!root?.querySelectorAll) return [];
    return [...root.querySelectorAll('.message-wrapper[data-id]')].filter(element => element.dataset.id === String(id));
}

function exitMultiSelectMode() {
    removeContextMenu();
    isInMultiSelectMode = false;
    chatRoomHeaderDefault.style.display = 'flex';
    chatRoomHeaderSelect.style.display = 'none';
    document.querySelector('.chat-input-wrapper').style.display = 'block';
    
    multiSelectBar.classList.remove('visible');
    document.getElementById('capture-mode-bar').classList.remove('visible');
    
    chatRoomScreen.classList.remove('multi-select-active');
    selectedMessageIds.forEach(id => {
        findChatMessageWrappersById(messageArea, id).forEach(el => {
            el.classList.remove('multi-select-selected');
            el.removeAttribute('aria-selected');
        });
    });
    selectedMessageIds.clear();
    messageSelectionScope = null;
    const rangeShortcut = document.getElementById('select-to-here-btn');
    if (rangeShortcut) rangeShortcut.hidden = true;
    currentMultiSelectMode = 'delete';
    if (typeof scheduleAutoMemory === 'function') scheduleAutoMemory(currentChatId, currentChatType);
}

function toggleMessageSelection(messageId) {
    const chat = (currentChatType === 'private') ? db.characters.find(c => c.id === currentChatId) : db.groups.find(g => g.id === currentChatId);
    if (!isCurrentMessageSelection(chat)) return;
    const wrappers = findChatMessageWrappersById(messageArea, messageId);
    const el = wrappers[0];
    if (!el) return;
    if (selectedMessageIds.has(messageId)) {
        selectedMessageIds.delete(messageId);
        wrappers.forEach(wrapper => wrapper.classList.remove('multi-select-selected'));
        if (messageSelectionScope.anchorId === messageId) messageSelectionScope.anchorId = [...selectedMessageIds].at(-1) || null;
    } else {
        selectedMessageIds.add(messageId);
        wrappers.forEach(wrapper => wrapper.classList.add('multi-select-selected'));
        messageSelectionScope.anchorId = messageId;
        messageSelectionScope.direction = 'down';
    }
    updateMessageSelectionUI();
}

function isCurrentMessageSelection(chat) {
    return Boolean(isInMultiSelectMode && chat && messageSelectionScope &&
        messageSelectionScope.chatId === chat.id && messageSelectionScope.type === currentChatType &&
        messageSelectionScope.archiveId === chat.activeArchiveId);
}

function getMessageRangeIds(history, anchorId, targetId, selectableIds) {
    const start = history.findIndex(message => message.id === anchorId);
    const end = history.findIndex(message => message.id === targetId);
    if (start < 0 || end < 0) return [];
    return history.slice(Math.min(start, end), Math.max(start, end) + 1)
        .filter(message => selectableIds.has(message.id)).map(message => message.id);
}

function selectMessagesTo(messageId) {
    const chat = (currentChatType === 'private') ? db.characters.find(c => c.id === currentChatId) : db.groups.find(g => g.id === currentChatId);
    if (!isCurrentMessageSelection(chat)) return;
    const rows = [...messageArea.querySelectorAll('.message-wrapper[data-id]')];
    const selectable = new Set(rows.map(row => row.dataset.id));
    if (!selectable.has(messageId)) return;
    const anchor = messageSelectionScope.anchorId || messageId;
    const ids = getMessageRangeIds(chat.history, anchor, messageId, selectable);
    if (!ids.length) { showToast('起点消息已改变，请重新勾选起点'); return; }
    ids.forEach(id => selectedMessageIds.add(id));
    if (!messageSelectionScope.anchorId) messageSelectionScope.anchorId = messageId;
    updateMessageSelectionUI();
}

function updateMessageSelectionUI() {
    for (const row of messageArea.querySelectorAll('.message-wrapper[data-id]')) {
        row.classList.toggle('multi-select-selected', selectedMessageIds.has(row.dataset.id));
        row.setAttribute('aria-selected', String(selectedMessageIds.has(row.dataset.id)));
    }
    if (currentMultiSelectMode === 'delete') {
        selectCount.textContent = `已选择 ${selectedMessageIds.size} 项`;
        deleteSelectedBtn.disabled = selectedMessageIds.size === 0;
        const share = document.getElementById('share-selected-btn');
        if (share) share.disabled = selectedMessageIds.size === 0;
        const capture = document.getElementById('capture-selected-btn');
        if (capture) capture.disabled = selectedMessageIds.size === 0;
    } else if (currentMultiSelectMode === 'capture') {
        document.getElementById('capture-select-count').textContent = `已选择 ${selectedMessageIds.size} 项`;
        // 截图模式下，即使没选也可以生成（虽然没意义，但保持逻辑简单），或者禁用
        // document.getElementById('generate-capture-btn').disabled = selectedMessageIds.size === 0;
    }
    updateMessageRangeShortcut();
}

// 优先选择画面内完整可见的消息，超长气泡才使用部分可见的消息。
function getMessageRangeShortcutTarget(history, anchorId, selectedIds, rows, viewport) {
    const indices = new Map(history.map((message, index) => [message.id, index]));
    const anchor = indices.get(anchorId);
    if (anchor === undefined) return null;
    const visible = rows.filter(row => indices.has(row.id) && row.bottom > viewport.top && row.top < viewport.bottom);
    const complete = visible.filter(row => row.top >= viewport.top && row.bottom <= viewport.bottom);
    const anchorRow = visible.find(row => row.id === anchorId);
    const direction = anchorRow ? (viewport.direction || 'down')
        : visible.every(row => indices.get(row.id) < anchor) ? 'up'
        : visible.every(row => indices.get(row.id) > anchor) ? 'down' : (viewport.direction || 'down');
    const candidates = (complete.length ? complete : visible).filter(row => !selectedIds.has(row.id) &&
        (direction === 'up' ? indices.get(row.id) < anchor : indices.get(row.id) > anchor));
    let target = null;
    for (const row of candidates) {
        const distance = indices.get(row.id) - anchor;
        if (!target || Math.abs(distance) > Math.abs(target.distance)) target = { id: row.id, distance };
    }
    return target ? { id: target.id, direction: target.distance < 0 ? 'up' : 'down' } : null;
}

function updateMessageRangeShortcut() {
    const button = document.getElementById('select-to-here-btn');
    if (!button) return;
    const chat = currentChatType === 'private' ? db.characters.find(c => c.id === currentChatId) : db.groups.find(g => g.id === currentChatId);
    if (!isCurrentMessageSelection(chat) || !selectedMessageIds.size || !messageArea.getBoundingClientRect) {
        button.hidden = true;
        return;
    }
    const toolbar = currentMultiSelectMode === 'capture' ? document.getElementById('capture-mode-bar') : multiSelectBar;
    const toolbarRect = toolbar.getBoundingClientRect();
    const height = toolbarRect.height;
    chatRoomScreen.style.setProperty('--selection-toolbar-height', height + 'px');
    const area = messageArea.getBoundingClientRect();
    const rows = [...messageArea.querySelectorAll('.message-wrapper[data-id]')].map(row => {
        const rect = row.getBoundingClientRect();
        return { id: row.dataset.id, top: rect.top, bottom: rect.bottom };
    });
    // 为左下角悬浮按钮留出操作区，不把按钮遮住的消息当作端点。
    const target = getMessageRangeShortcutTarget(chat.history, messageSelectionScope.anchorId, selectedMessageIds, rows, { top: area.top, bottom: Math.min(area.bottom, toolbarRect.top) - 48, direction: messageSelectionScope.direction });
    button.hidden = !target;
    if (!target) { delete button.dataset.targetId; return; }
    button.dataset.targetId = target.id;
    button.querySelector('[data-range-direction]').textContent = target.direction === 'up' ? '↑' : '↓';
    const label = '从已选起点选择到当前画面' + (target.direction === 'up' ? '最上方' : '最下方') + '的完整消息';
    button.setAttribute('aria-label', label);
    button.title = label;
}

function setupMessageRangeShortcut() {
    const button = document.getElementById('select-to-here-btn');
    if (!button || button.dataset.bound) return;
    button.dataset.bound = 'true';
    let scheduled = false;
    let pressedTarget = null;
    const refresh = () => {
        if (!isInMultiSelectMode || scheduled) return;
        scheduled = true;
        requestAnimationFrame(() => { scheduled = false; updateMessageRangeShortcut(); });
    };
    button.addEventListener('pointerdown', () => {
        updateMessageRangeShortcut();
        pressedTarget = button.hidden ? null : { id: button.dataset.targetId, scope: messageSelectionScope };
    });
    button.addEventListener('pointercancel', () => { pressedTarget = null; });
    button.addEventListener('click', () => {
        const pressed = pressedTarget; pressedTarget = null;
        if (pressed) {
            if (pressed.scope === messageSelectionScope) selectMessagesTo(pressed.id);
        } else {
            updateMessageRangeShortcut();
            if (!button.hidden && button.dataset.targetId) selectMessagesTo(button.dataset.targetId);
        }
    });
    // 只让用户的滚动手势改变方向，输入栏收起或图片加载造成的位移不改变意图。
    let touchY = null;
    messageArea.addEventListener('touchstart', event => { touchY = event.touches.length === 1 ? event.touches[0].clientY : null; }, { passive: true });
    messageArea.addEventListener('touchmove', event => {
        if (!messageSelectionScope || touchY === null || event.touches.length !== 1) return;
        const nextY = event.touches[0].clientY;
        if (Math.abs(nextY - touchY) >= 8) {
            messageSelectionScope.direction = nextY < touchY ? 'down' : 'up';
            touchY = nextY; refresh();
        }
    }, { passive: true });
    messageArea.addEventListener('wheel', event => {
        if (messageSelectionScope && Math.abs(event.deltaY) > 1) {
            messageSelectionScope.direction = event.deltaY > 0 ? 'down' : 'up'; refresh();
        }
    }, { passive: true });
    chatRoomScreen.addEventListener('scroll', refresh, true);
    chatRoomScreen.addEventListener('load', refresh, true);
    window.addEventListener('resize', refresh);
    if (typeof ResizeObserver !== 'undefined') {
        const observer = new ResizeObserver(refresh);
        [messageArea, multiSelectBar, document.getElementById('capture-mode-bar')].forEach(element => observer.observe(element));
    }
}

function buildSelectedChatText(chat, type, ids) {
    const title = type === 'group' ? chat.name : (chat.remarkName || chat.realName || '聊天');
    const records = chat.history.filter(message => ids.has(message.id)).map(message => {
        const sender = message.role === 'user' ? (type === 'group' ? chat.me?.nickname : chat.myName) || '我'
            : type === 'group' ? (chat.members || []).find(member => member.id === message.senderId)?.groupNickname ||
                (chat.members || []).find(member => member.id === message.senderId)?.realName || '群成员' : chat.remarkName || chat.realName || '对方';
        const date = new Date(message.timestamp);
        const time = Number.isFinite(date.getTime()) ? date.toLocaleString('zh-CN', { hour12: false }) : '';
        const quoted = !message.isWithdrawn && message.quote ? `引用 ${message.quote.senderName || ''}：${message.quote.content || ''}\n` : '';
        return `${sender}${time ? ' · ' + time : ''}\n${quoted}${message.isWithdrawn ? '[消息已撤回]' : getQuoteMessageContent(message)}`;
    });
    return `${title} · 聊天记录\n共 ${records.length} 条消息\n\n${records.join('\n\n')}`;
}

async function shareSelectedMessages() {
    const chat = (currentChatType === 'private') ? db.characters.find(c => c.id === currentChatId) : db.groups.find(g => g.id === currentChatId);
    if (!isCurrentMessageSelection(chat) || !selectedMessageIds.size) return;
    openMessageForwardPicker(chat, currentChatType, new Set(selectedMessageIds));
}

async function generateCapture() {
    const selectionChat = (currentChatType === 'private') ? db.characters.find(c => c.id === currentChatId) : db.groups.find(g => g.id === currentChatId);
    if (!isCurrentMessageSelection(selectionChat)) return;
    if (selectedMessageIds.size === 0) return showToast('请至少选择一条消息');
    
    showToast('正在生成截图，请稍候...', 3000);
    
    // 1. 获取选中的消息元素并排序
    const chat = (currentChatType === 'private') ? db.characters.find(c => c.id === currentChatId) : db.groups.find(g => g.id === currentChatId);
    const sortedMessages = chat.history.filter(m => selectedMessageIds.has(m.id));
    
    // 2. 创建临时容器
    const tempContainer = document.createElement('div');
    if (sortedMessages.some(message => message.scene)) tempContainer.className = 'scene-capture';
    tempContainer.style.position = 'absolute';
    tempContainer.style.top = '-9999px';
    tempContainer.style.left = '0';
    tempContainer.style.width = '400px'; // 固定宽度模拟手机
    tempContainer.style.backgroundColor = '#f5f5f5'; // 默认背景
    if (chat.chatBg) {
        tempContainer.style.backgroundImage = `url(${chat.chatBg})`;
        tempContainer.style.backgroundSize = 'cover';
        tempContainer.style.backgroundPosition = 'center';
    } else if (chat.theme) {
        // 应用主题背景色
        const theme = colorThemes[chat.theme] || colorThemes['white_pink'];
        // 这里简单处理，如果需要更精确的主题背景，可能需要更多逻辑
    }
    
    tempContainer.style.padding = '20px';
    tempContainer.style.display = 'flex';
    tempContainer.style.flexDirection = 'column';
    
    // 3. 克隆并处理消息元素
    // 为了保证样式正确，我们需要重新渲染这些消息，或者克隆现有的 DOM
    // 这里选择重新渲染，因为现有的 DOM 可能包含多选状态的样式
    
    // 临时借用 createMessageBubbleElement，但需要注意它依赖全局状态
    // 我们可以手动构建或者克隆现有的 DOM 并移除 .multi-select-selected 类
    
    sortedMessages.forEach(msg => {
        const originalRows = findChatMessageWrappersById(messageArea, msg.id);
        originalRows.forEach(originalEl => {
            const clone = originalEl.cloneNode(true);
            clone.classList.remove('multi-select-selected');
            clone.removeAttribute('aria-selected');
            clone.style.marginBottom = '15px';
            
            // 处理一些可能在截图时显示不正常的元素
            // 例如：如果是 HTML 气泡，iframe 可能无法被 html2canvas 捕获
            // 这里暂时不做特殊处理，html2canvas 对 iframe 支持有限
            
            tempContainer.appendChild(clone);
        });
    });
    
    // 添加水印
    
    
    document.body.appendChild(tempContainer);
    
    try {
        // 4. 生成截图
        const renderCapture = await loadHtml2Canvas();
        const canvas = await renderCapture(tempContainer, {
            useCORS: true, // 允许跨域图片
            scale: 2, // 提高清晰度
            backgroundColor: null // 透明背景
        });
        
        const imgUrl = canvas.toDataURL('image/png');
        
        // 5. 显示结果
        const previewContainer = document.getElementById('capture-preview-container');
        previewContainer.innerHTML = '';
        const img = document.createElement('img');
        img.src = imgUrl;
        previewContainer.appendChild(img);
        
        // 设置下载按钮
        const downloadBtn = document.getElementById('download-capture-btn');
        if (downloadBtn) {
            downloadBtn.onclick = () => {
                const link = document.createElement('a');
                link.href = imgUrl;
                link.download = `uwu_chat_${new Date().getTime()}.png`;
                document.body.appendChild(link);
                link.click();
                document.body.removeChild(link);
            };
        }

        document.getElementById('capture-result-modal').classList.add('visible');
        exitMultiSelectMode();
        
    } catch (error) {
        console.error('截图生成失败:', error);
        showToast('截图生成失败，请重试');
    } finally {
        document.body.removeChild(tempContainer);
    }
}

async function deleteSingleMessage(messageId, chat, type, archiveId) {
    if (!chat || chat.activeArchiveId !== archiveId || currentChatId !== chat.id || currentChatType !== type) return;
    const originalHistory = chat.history;
    if (!originalHistory?.some(message => message.id === messageId)) return;
    const target = captureChatSendTarget(chat.id, type);
    const mutation = beginChatMutation(chat, type);
    const nextHistory = originalHistory.filter(message => message.id !== messageId);
    chat.history = nextHistory;
    if (type === 'private') recalculateChatStatus(chat);
    if (!await saveChatMutation(mutation, '删除未保存，消息已恢复，请重试')) return;
    if (!isChatTargetVisible({ ...target, history: nextHistory })) return;
    if (typeof currentQuoteInfo !== 'undefined' && currentQuoteInfo?.id === messageId) cancelQuoteReply();
    if (typeof editingMessageId !== 'undefined' && editingMessageId === messageId) cancelMessageEdit();
    currentPage = 1;
    renderMessages(false, true);
    renderChatList();
    showToast('已删除这条消息');
}

async function deleteSelectedMessages() {
    if (selectedMessageIds.size === 0) return;
    const deletedCount = selectedMessageIds.size;
    const chat = (currentChatType === 'private') ? db.characters.find(c => c.id === currentChatId) : db.groups.find(g => g.id === currentChatId);
    if (!isCurrentMessageSelection(chat)) return;
    const selection = messageSelectionScope;
    const target = captureChatSendTarget();
    const mutation = beginChatMutation(chat, target.type);
    const originalHistory = chat.history;
    const nextHistory = originalHistory.filter(m => !selectedMessageIds.has(m.id));
    chat.history = nextHistory;

    if (currentChatType === 'private') {
        recalculateChatStatus(chat);
    }

    if (!await saveChatMutation(mutation, '删除未保存，消息已恢复，请重试')) return;
    if (messageSelectionScope !== selection || !isChatTargetVisible({ ...target, history: nextHistory })) return;
    currentPage = 1;
    renderMessages(false, true);
    renderChatList();
    exitMultiSelectMode();
    showToast(`已删除 ${deletedCount} 条消息`);
}

async function withdrawMessage(messageId) {
    const chat = (currentChatType === 'private') ? db.characters.find(c => c.id === currentChatId) : db.groups.find(g => g.id === currentChatId);
    if (!chat) return;

    const messageIndex = chat.history.findIndex(m => m.id === messageId);
    if (messageIndex === -1) return;

    const message = chat.history[messageIndex];
    const messageTime = message.timestamp;
    const now = Date.now();

    if (now - messageTime > 2 * 60 * 1000) {
        showToast('超过2分钟的消息无法撤回');
        return;
    }

    const target = captureChatSendTarget();
    const mutation = beginChatMutation(chat, currentChatType, [message]);
    message.isWithdrawn = true;

    const cleanContentMatch = message.content.match(/\[.*?的消息：([\s\S]+?)\]/);
    const cleanOriginalContent = cleanContentMatch ? cleanContentMatch[1] : message.content;
    message.originalContent = cleanOriginalContent; 

    const myName = (currentChatType === 'private') ? chat.myName : chat.me.nickname;

    message.content = `[${myName} 撤回了一条消息：${cleanOriginalContent}]`;

    if (currentChatType === 'private') {
        recalculateChatStatus(chat);
    }

    if (!await saveChatMutation(mutation)) return;
    if (message.parts?.some(part => part.type === 'image')) {
        globalThis.UvUVisualMemory?.withdrawImageShare(chat, currentChatType, messageId).catch(error => console.warn('视觉记忆撤回标记失败:', error.message));
    }
    if (!isChatTargetVisible(target)) return;

    currentPage = 1;
    renderMessages(false, true);
    renderChatList();
    showToast('消息已撤回');
    triggerHapticFeedback('medium');
}

function openDeleteChunkModal() {
    const chat = (currentChatType === 'private') ? db.characters.find(c => c.id === currentChatId) : db.groups.find(g => g.id === currentChatId);
    if (!chat || !chat.history || chat.history.length === 0) {
        showToast('当前没有聊天记录可管理');
        return;
    }
    const totalMessages = chat.history.length;
    const rangeInfo = document.getElementById('delete-chunk-range-info');
    rangeInfo.textContent = `当前聊天总消息数: ${totalMessages}`;
    
    // 计算并显示已隐藏的范围
    updateHiddenRangesInfo(chat);
    
    document.getElementById('delete-chunk-form').reset();
    document.getElementById('delete-chunk-preview-box').innerHTML = '<p style="color: #999; text-align: center; margin-top: 30px;">输入范围以预览内容</p>';
    
    document.getElementById('delete-chunk-modal').classList.add('visible');
}

function updateHiddenRangesInfo(chat) {
    const hiddenInfo = document.getElementById('delete-chunk-hidden-info');
    if (!hiddenInfo) return;

    if (!chat.history || chat.history.length === 0) {
        hiddenInfo.textContent = '';
        return;
    }

    const ranges = [];
    let start = -1;

    for (let i = 0; i < chat.history.length; i++) {
        const isHidden = chat.history[i].isContextDisabled;
        if (isHidden) {
            if (start === -1) start = i; // Start of a range
        } else {
            if (start !== -1) {
                // End of a range
                ranges.push(start === i - 1 ? `${start + 1}` : `${start + 1}-${i}`);
                start = -1;
            }
        }
    }
    // Handle case where range goes until the end
    if (start !== -1) {
        ranges.push(start === chat.history.length - 1 ? `${start + 1}` : `${start + 1}-${chat.history.length}`);
    }

    if (ranges.length > 0) {
        hiddenInfo.textContent = `当前已隐藏范围: ${ranges.join(', ')}`;
        hiddenInfo.style.display = 'block';
    } else {
        hiddenInfo.textContent = '';
        hiddenInfo.style.display = 'none';
    }
}

function generateRangePreview(chat, startIndex, endIndex) {
    const previewBox = document.getElementById('delete-chunk-preview-box');
    if (!previewBox) return;

    if (startIndex < 0 || endIndex > chat.history.length || startIndex >= endIndex) {
        previewBox.innerHTML = '<p style="color: #999; text-align: center; margin-top: 30px;">无效的范围</p>';
        return;
    }

    const messagesToPreview = chat.history.slice(startIndex, endIndex);
    const totalToPreview = messagesToPreview.length;
    let previewHtml = '';

    if (totalToPreview === 0) {
        previewBox.innerHTML = '<p style="color: #999; text-align: center; margin-top: 30px;">范围为空</p>';
        return;
    }

    const renderMsg = (msg) => {
        const contentMatch = msg.content.match(/\[.*?的消息：([\s\S]+)\]/);
        let text = contentMatch ? contentMatch[1] : msg.content;
        const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
        const sender = msg.role === 'user' ? '我' : (chat.remarkName || chat.name || '对方');
        const status = msg.isContextDisabled ? ' <span style="color:red; font-size:10px;">(已隐藏)</span>' : '';
        return `<div style="margin-bottom:4px; padding-bottom:4px; border-bottom:1px solid #eee;">
            <span style="font-weight:600; color:#555;">${escape(sender)}</span>${status}:
            <span style="color:#666;">${escape(text.substring(0, 60))}${text.length > 60 ? '...' : ''}</span>
        </div>`;
    };

    if (totalToPreview <= 5) {
        previewHtml = messagesToPreview.map(renderMsg).join('');
    } else {
        const firstThree = messagesToPreview.slice(0, 3);
        const lastTwo = messagesToPreview.slice(-2);
        
        previewHtml = firstThree.map(renderMsg).join('') + 
                      `<div style="text-align: center; color: #999; margin: 8px 0; font-size: 10px;">... 共 ${totalToPreview} 条 ...</div>` + 
                      lastTwo.map(renderMsg).join('');
    }
    
    previewBox.innerHTML = previewHtml;
}

function setupDeleteHistoryChunk() {
    const deleteChunkModal = document.getElementById('delete-chunk-modal');
    const startInput = document.getElementById('delete-range-start');
    const endInput = document.getElementById('delete-range-end');
    
    const readRange = () => {
        const chat = (currentChatType === 'private') ? db.characters.find(c => c.id === currentChatId) : db.groups.find(g => g.id === currentChatId);
        const start = startInput.valueAsNumber;
        const end = endInput.valueAsNumber;
        if (!chat || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
            start < 1 || end < start || end > chat.history.length) return null;
        return { chat, startIndex: start - 1, endIndex: end };
    };

    const updatePreview = () => {
        const range = readRange();
        if (range) {
            generateRangePreview(range.chat, range.startIndex, range.endIndex);
        } else {
            document.getElementById('delete-chunk-preview-box').textContent = '';
        }
    };

    startInput.addEventListener('input', updatePreview);
    endInput.addEventListener('input', updatePreview);

    // Button Actions
    const btnBlock = document.getElementById('btn-block-range');
    const btnRestore = document.getElementById('btn-restore-range');
    const btnDelete = document.getElementById('btn-delete-range');
    
    const getRange = () => {
        const range = readRange();
        if (!range) {
            showToast('请输入有效的起止范围');
            return null;
        }
        return { ...range, target: captureChatSendTarget() };
    };

    let deleting = false;

    if (btnBlock) {
        btnBlock.addEventListener('click', async () => {
            if (deleting) return;
            const range = getRange();
            if (!range) return;
            
            const mutation = beginChatMutation(range.chat, range.target.type, range.chat.history.slice(range.startIndex, range.endIndex));
            let changedCount = 0;
            const modifiedIds = [];
            for (let i = range.startIndex; i < range.endIndex; i++) {
                if (!range.chat.history[i].isContextDisabled) {
                    range.chat.history[i].isContextDisabled = true;
                    modifiedIds.push(range.chat.history[i].id);
                    changedCount++;
                }
            }
            
            if (changedCount > 0) {
                if (!await saveChatMutation(mutation)) return;
                if (!isChatTargetVisible(range.target)) return;
                showToast(`已屏蔽 ${changedCount} 条消息`);
                // Update DOM in-place
                modifiedIds.forEach(id => {
                    findChatMessageWrappersById(messageArea, id).forEach(el => el.classList.add('context-disabled'));
                });
                updateHiddenRangesInfo(range.chat);
                updatePreview();
            } else {
                showToast('选中范围内没有需要屏蔽的消息');
            }
        });
    }

    if (btnRestore) {
        btnRestore.addEventListener('click', async () => {
            if (deleting) return;
            const range = getRange();
            if (!range) return;
            
            const mutation = beginChatMutation(range.chat, range.target.type, range.chat.history.slice(range.startIndex, range.endIndex));
            let changedCount = 0;
            const modifiedIds = [];
            for (let i = range.startIndex; i < range.endIndex; i++) {
                const msg = range.chat.history[i];
                // 检查是否为思维链消息 (isThinking 标记或内容以 <thinking> 开头)
                const isThinkingMsg = msg.isThinking || (msg.content && typeof msg.content === 'string' && msg.content.trim().startsWith('<thinking>'));
                
                if (msg.isContextDisabled && !isThinkingMsg) {
                    msg.isContextDisabled = false;
                    modifiedIds.push(msg.id);
                    changedCount++;
                }
            }
            
            if (changedCount > 0) {
                if (!await saveChatMutation(mutation)) return;
                if (!isChatTargetVisible(range.target)) return;
                showToast(`已恢复 ${changedCount} 条消息`);
                // Update DOM in-place
                modifiedIds.forEach(id => {
                    findChatMessageWrappersById(messageArea, id).forEach(el => el.classList.remove('context-disabled'));
                });
                updateHiddenRangesInfo(range.chat);
                updatePreview();
            } else {
                showToast('选中范围内没有被屏蔽的消息');
            }
        });
    }

    // Delete Logic (With Confirmation)
    const confirmDeleteModal = document.getElementById('delete-chunk-confirm-modal');
    const confirmDeleteRange = document.getElementById('delete-chunk-confirm-range');
    const confirmDeleteBtn = document.getElementById('confirm-delete-chunk-btn');
    const cancelDeleteBtn = document.getElementById('cancel-delete-chunk-btn');
    
    let pendingDeleteRange = null;

    if (btnDelete) {
        btnDelete.addEventListener('click', () => {
            if (deleting) return;
            const range = getRange();
            if (range) {
                const messages = range.chat.history.slice(range.startIndex, range.endIndex);
                pendingDeleteRange = { ...range, messages, snapshot: JSON.stringify(messages) };
                confirmDeleteRange.textContent = messages.length === 1
                    ? `第 ${range.endIndex} 条`
                    : `第 ${range.startIndex + 1} 至 ${range.endIndex} 条`;
                confirmDeleteModal.classList.add('visible');
            }
        });
    }

    if (confirmDeleteBtn) {
        confirmDeleteBtn.addEventListener('click', async () => {
            if (!pendingDeleteRange || deleting) return;

            const { chat, target, startIndex, endIndex, messages, snapshot } = pendingDeleteRange;
            const history = chat.history;
            const targetVisible = isChatTargetVisible(target);
            if (!targetVisible || messages.some((message, offset) => history[startIndex + offset] !== message) ||
                JSON.stringify(messages) !== snapshot) {
                pendingDeleteRange = null;
                confirmDeleteModal.classList.remove('visible');
                updatePreview();
                showToast(targetVisible ? '所选消息已变化，请重新选择范围' : '聊天或存档已切换，请重新选择范围');
                return;
            }

            const mutation = beginChatMutation(chat, target.type);
            mutation.deletedRange = { startIndex, messages };
            const nextHistory = history.slice(0, startIndex).concat(history.slice(endIndex));
            const nextTarget = { ...target, history: nextHistory };
            deleting = true;
            confirmDeleteBtn.disabled = true;
            try {
                chat.history = nextHistory;
                if (target.type === 'private') recalculateChatStatus(chat);
                if (!await saveChatMutation(mutation)) {
                    pendingDeleteRange.target = nextTarget;
                    return;
                }
                pendingDeleteRange = null;
                confirmDeleteModal.classList.remove('visible');
                if (!isChatTargetVisible(nextTarget)) return;
                deleteChunkModal.classList.remove('visible');
                showToast(`已永久删除 ${messages.length} 条消息`);
                currentPage = 1;
                renderMessages(false, true);
                renderChatList();
            } finally {
                deleting = false;
                confirmDeleteBtn.disabled = false;
            }
        });
    }

    if (cancelDeleteBtn) {
        cancelDeleteBtn.addEventListener('click', () => {
            if (deleting) return;
            confirmDeleteModal.classList.remove('visible');
            pendingDeleteRange = null;
        });
    }

    document.getElementById('close-delete-modal-btn').addEventListener('click', () => {
        deleteChunkModal.classList.remove('visible');
    });
}

// 重新计算并更新角色状态
function recalculateChatStatus(chat) {
    if (!chat || !chat.history) return;
    
    // 仅针对私聊且非群聊
    // 注意：虽然函数参数叫 chat，但在调用处需确保是 private 类型或者在这里判断
    // 由于群聊没有状态栏，这里主要针对 private
    // 但为了通用性，我们可以检查 chat.realName 是否存在
    
    if (!chat.realName) return; // 简单判断，群聊通常没有单人的 realName 用于状态更新（群聊逻辑不同）

    const updateStatusRegex = new RegExp(`\\[${escapeMessageRegex(chat.realName)}更新状态为：(.*?)\\]`);
    let foundStatus = '在线'; // 默认状态

    // 倒序遍历历史记录
    for (let i = chat.history.length - 1; i >= 0; i--) {
        const msg = chat.history[i];
        // 忽略被撤回的消息
        if (msg.isWithdrawn || msg.type === 'calendar' || msg.scene) continue;

        const match = msg.content.match(updateStatusRegex);
        if (match) {
            foundStatus = match[1];
            break; // 找到最近的一个状态，停止遍历
        }
    }

    // 更新状态
    chat.status = foundStatus;
    
    // 如果当前正在该聊天室，实时更新 UI
    if (currentChatId === chat.id) {
        const statusTextEl = document.getElementById('chat-room-status-text');
        if (statusTextEl) {
            statusTextEl.textContent = foundStatus;
        }
    }
}
