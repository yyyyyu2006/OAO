// --- 界面交互逻辑 (js/ui.js) ---

// DOM 元素缓存 (将在脚本加载时初始化)
const homeScreen = document.getElementById('home-screen');
let chatRoomScreen = document.getElementById('chat-room-screen');
let chatExpansionPanel = document.getElementById('chat-expansion-panel');
let panelFunctionArea = document.getElementById('panel-function-area');
let panelStickerArea = document.getElementById('panel-sticker-area');
let messageArea = document.getElementById('message-area');
let chatRoomHeaderDefault = document.getElementById('chat-room-header-default');
let chatRoomHeaderSelect = document.getElementById('chat-room-header-select');
let multiSelectBar = document.getElementById('multi-select-bar');
let multiSelectTitle = document.getElementById('multi-select-title');
let selectCount = document.getElementById('select-count');
let deleteSelectedBtn = document.getElementById('delete-selected-btn');
let chatRoomTitle = document.getElementById('chat-room-title');
let chatRoomStatusText = document.getElementById('chat-room-status-text');
let typingIndicator = document.getElementById('typing-indicator');
let messageInput = document.getElementById('message-input');
let getReplyBtn = document.getElementById('get-reply-btn');
let regenerateBtn = document.getElementById('regenerate-btn');

// 绑定功能面板按钮
function setupAirDropPanelBtn() {
    const airdropPanelBtn = document.getElementById('airdrop-panel-btn');
    if (airdropPanelBtn) {
        // 移除旧的监听器以防重复绑定
        const newBtn = airdropPanelBtn.cloneNode(true);
        airdropPanelBtn.parentNode.replaceChild(newBtn, airdropPanelBtn);
        
        newBtn.addEventListener('click', async () => {
            document.getElementById('chat-expansion-panel').classList.remove('visible');
            if (currentChatType !== 'private') {
                showToast('隔空投送仅支持私聊');
                return;
            }
            const chat = db.characters.find(c => c.id === currentChatId);
            if (!chat) return;

            if (!dexieDB) {
                showToast('数据库未就绪');
                return;
            }

            try {
                const target = captureAirDropTarget(chat);
                const photos = await dexieDB.characterPhotos.where('charId').equals(chat.id).reverse().sortBy('timestamp');
                if (!isAirDropTargetAvailable(target) || currentChatId !== chat.id || currentChatType !== target.type ||
                    chat.activeArchiveId !== target.archiveId || !document.getElementById('chat-room-screen').classList.contains('active')) return;
                if (photos.length > 0) {
                    showAirDropPreview(photos[0], chat);
                } else {
                    showToast('TA的相册空空如也');
                }
            } catch (error) {
                console.error("Load AirDrop Error:", error);
                showToast('加载失败');
            }
        });
    }
}

// 屏幕切换
let screenRequestId = 0;
const switchScreen = (targetId) => {
    const requestId = ++screenRequestId;
    const openAfterLoad = (load, label, retryMessage) => load().then(() => {
        if (requestId === screenRequestId) switchScreen(targetId);
    }).catch(error => {
        if (requestId !== screenRequestId) return;
        console.error(label + '界面加载失败:', error);
        showToast(retryMessage);
    });

    if (targetId === 'oao-offline-screen' && !globalThis.OaoOffline?.ui?.ready) {
        return openAfterLoad(globalThis.loadOfflineApp, '线下', '线下暂时无法载入，请重试');
    }
    if (targetId === 'uvu-otome-screen' && !globalThis.UvUOtomeAppLoaded && typeof globalThis.loadOtomeApp === 'function') {
        return openAfterLoad(globalThis.loadOtomeApp, '文游', '文游暂时无法载入，请检查网络后重试');
    }
    if (targetId === 'drawing-workshop-screen' && typeof loadDrawingWorkshop === 'function' && !workshopUiReady) {
        return openAfterLoad(loadDrawingWorkshop, '绘图工坊', '绘图工坊暂时无法载入，请稍后重试');
    }
    if ((targetId === 'reader-bookshelf-screen' || targetId === 'reader-view-screen') &&
        !window.readerView?.loadBook && typeof loadReaderApp === 'function') {
        return openAfterLoad(loadReaderApp, '阅读器', '阅读器暂时无法载入，请检查网络后重试');
    }

    // Wait for lazy screens to load; a failed or stale request is not an exit.
    if (typeof closeCharacterMemosForSwitch === 'function' && document.getElementById('character-memos-dialog')) {
        const destination = document.getElementById(targetId);
        if (!destination || (!destination.classList.contains('active') && !closeCharacterMemosForSwitch())) return false;
    }
    if (targetId !== 'chat-room-screen' && typeof currentChatId !== 'undefined' && currentChatId) {
        const activeChat = currentChatType === 'private'
            ? db.characters.find(item => item.id === currentChatId)
            : db.groups.find(item => item.id === currentChatId);
        if (activeChat) globalThis.UvUVisualMemory?.invalidateArchive(activeChat.id, activeChat.activeArchiveId)
            .catch(error => console.warn('视觉记忆会话语境失效处理失败:', error.message));
    }
    // 离开聊天室时清理自定义样式
    if (targetId !== 'chat-room-screen') {
        const customStyles = document.querySelectorAll('style[id^="custom-bubble-style-for-"]');
        customStyles.forEach(style => style.remove());
    } else {
        // 返回聊天室时重新应用样式
        if (typeof currentChatId !== 'undefined' && currentChatId) {
            const chat = (currentChatType === 'private') ? db.characters.find(c => c.id === currentChatId) : db.groups.find(g => g.id === currentChatId);
            if (chat) {
                updateCustomBubbleStyle(currentChatId, chat.customBubbleCss, chat.useCustomBubbleCss);
            }
        }
    }
    
    // 修复：实时获取所有 screen 元素，确保动态创建的页面也能被正确隐藏
    document.querySelectorAll('.screen').forEach(screen => screen.classList.remove('active'));
    const targetScreen = document.getElementById(targetId);
    if (targetScreen) targetScreen.classList.add('active');
    if (targetId === 'oao-offline-screen') globalThis.OaoOffline.ui.enter();
    else globalThis.OaoOffline?.ui?.leave();
    if (typeof window.refreshChatViewport === 'function') window.refreshChatViewport();
    if (typeof positionReplyStopHitArea === 'function' && document.getElementById('reply-stop-hit-area')) {
        positionReplyStopHitArea(targetId === 'chat-room-screen' ? getChatGeneration() : null);
    }
    
    // 关闭所有覆盖层和侧边栏
    const overlays = document.querySelectorAll('.modal-overlay, .action-sheet-overlay, .settings-sidebar');
    overlays.forEach(o => o.classList.remove('visible', 'open'));

    // 离开设置页面时清空CSS预览区域，防止预览样式(可能是全局的)污染其他页面
    if (targetId !== 'chat-settings-screen' && targetId !== 'group-settings-screen') {
        const previewContainers = document.querySelectorAll('.bubble-css-preview');
        previewContainers.forEach(el => el.innerHTML = '');
    }

    // 控制全局底栏显示与状态
    const globalNav = document.getElementById('global-bottom-nav');
    if (globalNav) {
        if (targetId === 'chat-list-screen' || targetId === 'contacts-screen' || targetId === 'more-screen' || targetId === 'phone-screen') {
            globalNav.style.display = 'flex';
            // 更新选中状态
            const navItems = globalNav.querySelectorAll('.nav-item');
            navItems.forEach(item => {
                if (item.getAttribute('data-target') === targetId) {
                    item.classList.add('active');
                } else {
                    item.classList.remove('active');
                }
            });
        } else {
            globalNav.style.display = 'none';
        }
    }

    if (targetId === 'more-screen') {
        renderMoreScreen();
    }

    if (targetId === 'world-book-screen') {
        if (typeof renderWorldBookList === 'function') renderWorldBookList();
    }
};

function renderMoreScreen() {
    let myName = 'User Name';
    let myAvatar = 'https://i.postimg.cc/GtbTnxhP/o-o-1.jpg';

    let activePersona = null;
    if (db.activePersonaId) {
        activePersona = db.myPersonaPresets.find(p => p.id === db.activePersonaId);
    }
    
    if (!activePersona && db.myPersonaPresets && db.myPersonaPresets.length > 0) {
        activePersona = db.myPersonaPresets[0];
    }

    if (activePersona) {
        myName = activePersona.name || 'User';
        myAvatar = activePersona.avatar || myAvatar;
    } else if (db.characters && db.characters.length > 0) {
        const firstChar = db.characters[0];
        myName = firstChar.myName || 'User Name';
        myAvatar = firstChar.myAvatar || 'https://i.postimg.cc/GtbTnxhP/o-o-1.jpg';
    }
    
    const avatarEl = document.getElementById('more-my-avatar');
    const nameEl = document.getElementById('more-my-name');
    const dateEl = document.getElementById('more-date-display');

    if (avatarEl) avatarEl.src = myAvatar;
    if (nameEl) nameEl.textContent = myName;
    
    // 更新日期显示 (格式: YYYY#MMDD)
    if (dateEl) {
        const now = new Date();
        const year = now.getFullYear();
        const month = String(now.getMonth() + 1).padStart(2, '0');
        const day = String(now.getDate()).padStart(2, '0');
        dateEl.textContent = `${year}#${month}${day}`;
    }

    // 应用自定义背景图
    const bgLayer = document.querySelector('.glass-background-layer');
    if (bgLayer && db.moreProfileCardBg) {
        bgLayer.style.backgroundImage = db.moreProfileCardBg === 'https://i.postimg.cc/XvFDdTKY/Smart-Select-20251013-023208.jpg'
            ? `url('${db.moreProfileCardBg}'), url('assets/home/default-photo.jpg')`
            : `url('${db.moreProfileCardBg}')`;
    }

    // 触发搜索引导
    if (window.GuideSystem) {
        window.GuideSystem.check('guide_search_entry');
    }
}

function setupMoreCardBgModal() {
    const modal = document.getElementById('more-card-bg-modal');
    const form = document.getElementById('more-card-bg-form');
    const preview = document.getElementById('more-card-bg-preview');
    const urlInput = document.getElementById('more-card-bg-url-input');
    const fileUpload = document.getElementById('more-card-bg-file-upload');
    const saveButton = form.querySelector('button[type="submit"]');
    let selectionVersion = 0, pendingImage = Promise.resolve();
    
    // 绑定点击事件到背景层
    // 注意：由于 renderMoreScreen 可能会被多次调用，我们需要使用事件委托或者确保只绑定一次
    // 这里我们使用事件委托绑定到 document，在 renderMoreScreen 中不需要重复绑定
    document.body.addEventListener('click', (e) => {
        // 只要点击了更多界面的个人卡片区域（包括背景和内容），都触发更换背景
        // 这样可以避免因为内容层遮挡背景层导致点击无效
        // 2026-01-21 修改：将点击范围限定在背景层 (glass-background-layer)，避免点击头像/名字触发
        if (e.target.classList.contains('glass-background-layer')) {
            // 打开模态框
            modal.classList.add('visible');
            urlInput.value = '';
            fileUpload.value = null;
            selectionVersion++; pendingImage = Promise.resolve(); delete fileUpload.dataset.base64;
            preview.style.backgroundImage = `url('${db.moreProfileCardBg || 'https://i.postimg.cc/XvFDdTKY/Smart-Select-20251013-023208.jpg'}')`;
            preview.innerHTML = '';
        }
    });

    // URL 输入预览
    urlInput.addEventListener('input', () => {
        selectionVersion++; pendingImage = Promise.resolve(); delete fileUpload.dataset.base64; fileUpload.value = '';
        if (urlInput.value) {
            preview.style.backgroundImage = `url('${urlInput.value}')`;
            preview.innerHTML = '';
        }
    });

    // 文件上传预览
    fileUpload.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (file) {
            const version = ++selectionVersion; delete fileUpload.dataset.base64;
            const reader = new FileReader();
            pendingImage = new Promise(resolve => {
            reader.onerror = reader.onabort = () => { if (version === selectionVersion) showToast('图片读取失败，请重选'); resolve(); };
            reader.onload = (e) => {
                if (version !== selectionVersion) { resolve(); return; }
                preview.style.backgroundImage = `url('${e.target.result}')`;
                preview.innerHTML = '';
                // 临时存储 base64，提交时使用
                fileUpload.dataset.base64 = e.target.result; resolve();
            };
            reader.readAsDataURL(file);
            });
        }
    });

    // 保存
    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const version = selectionVersion;
        await pendingImage;
        if (version !== selectionVersion || saveButton.disabled) return;
        if (fileUpload.files.length && !fileUpload.dataset.base64) return;
        let newBg = db.moreProfileCardBg;

        if (fileUpload.files.length > 0 && fileUpload.dataset.base64) {
            newBg = fileUpload.dataset.base64;
        } else if (urlInput.value) {
            newBg = urlInput.value;
        }

        if (newBg !== db.moreProfileCardBg) {
            const settings = db;
            saveButton.disabled = true;
            try {
                const saved = await runDataPersistence(async () => {
                    if (db !== settings || version !== selectionVersion) return false;
                    await dexieDB.transaction('rw', dexieDB.globalSettings, () =>
                        putGuardedSettings([{ key: 'moreProfileCardBg', value: newBg }]));
                    if (db !== settings) return false;
                    settings.moreProfileCardBg = newBg;
                    return true;
                });
                if (!saved) return;
            } catch (error) {
                console.error('个人卡片背景保存失败:', error);
                showToast(error.name === 'DataConflictError' ? error.message : '背景未保存，请重试');
                return;
            } finally {
                saveButton.disabled = false;
            }
            renderMoreScreen(); // 重新渲染以应用更改
            if (version !== selectionVersion) return;
            showToast('背景已更新');
        }
        
        modal.classList.remove('visible');
        // 清理
        fileUpload.dataset.base64 = '';
    });
}

// Only for legacy div/span controls addressed by existing skins. New controls
// use native buttons. The opt-in marker keeps other keyboard handlers intact.
function createLegacyPanelButton() {
    const element = document.createElement('div');
    element.setAttribute('role', 'button');
    element.setAttribute('data-oao-key', '');
    element.tabIndex = 0;
    return element;
}

function activatePanelButton(event) {
    if (event.defaultPrevented || event.isComposing || (event.key !== 'Enter' && event.key !== ' ')) return;
    const button = event.target;
    if (!button.matches('[data-oao-key][role="button"]')) return;
    event.preventDefault();
    if (event.repeat || button.getAttribute('aria-disabled') === 'true' || getComputedStyle(button).pointerEvents === 'none') return;
    button.click();
}

// 右键菜单
function createContextMenu(items, x, y) {
    removeContextMenu();
    const menu = document.createElement('div');
    menu.className = 'context-menu';
    
    menu.style.visibility = 'hidden';
    document.body.appendChild(menu);

    // Skins may target .context-menu > div.context-menu-item.
    items.forEach(item => {
        const menuItem = createLegacyPanelButton();
        menuItem.className = 'context-menu-item';
        if (item.danger) menuItem.classList.add('danger');
        menuItem.textContent = item.label;
        menuItem.onclick = () => {
            item.action();
            removeContextMenu();
        };
        menu.appendChild(menuItem);
    });

    const padding = 10; // 屏幕边缘间距
    const viewport = window.visualViewport;
    const left = (viewport?.offsetLeft || 0) + padding;
    const top = (viewport?.offsetTop || 0) + padding;
    const width = Math.max(1, (viewport?.width || window.innerWidth) - padding * 2);
    const height = Math.max(1, (viewport?.height || window.innerHeight) - padding * 2);
    // Keep every action reachable with a keyboard, zoom or a short viewport.
    menu.style.boxSizing = 'border-box';
    menu.style.minWidth = `${Math.min(140, width)}px`;
    menu.style.maxWidth = `${width}px`;
    menu.style.maxHeight = `${height}px`;
    menu.style.overflowY = 'auto';
    // offset sizes are not reduced by the opening scale animation.
    const menuWidth = menu.offsetWidth;
    const menuHeight = menu.offsetHeight;

    x = Math.max(left, Math.min(x, left + width - menuWidth));
    if (y + menuHeight > top + height) y -= menuHeight;
    y = Math.max(top, Math.min(y, top + height - menuHeight));

    menu.style.left = `${x}px`;
    menu.style.top = `${y}px`;
    menu.style.visibility = 'visible';

    document.addEventListener('click', removeContextMenu, {once: true});
}

function removeContextMenu() {
    const menu = document.querySelector('.context-menu');
    if (menu) menu.remove();
}

// 更新气泡样式
function updateCustomBubbleStyle(chatId, css, enabled) {
    const STYLE_TAG_CLASS = 'dynamic-chat-style-tag';
    const existingStyles = document.querySelectorAll(`.${STYLE_TAG_CLASS}, style[id^="custom-bubble-style-for-"]`);
    existingStyles.forEach(el => el.remove());

    if (!enabled || !css) return;

    // 获取 chat 对象以支持模板变量
    let chat = null;
    if (typeof db !== 'undefined') {
        chat = db.characters.find(c => c.id === chatId) || db.groups.find(g => g.id === chatId);
    }

    // 处理模板变量 ({{char_avatar}}, {{user_avatar}} 等)
    // processTemplate 定义在 js/utils.js 中
    const processedCss = (typeof processTemplate === 'function' && chat) ? processTemplate(css, chat) : css;

    const styleElement = document.createElement('style');
    styleElement.id = `custom-bubble-style-for-${chatId}`;
    styleElement.className = STYLE_TAG_CLASS;

    styleElement.textContent = processedCss;

    document.head.appendChild(styleElement);
}

function updateBubbleCssPreview(previewContainer, css, useDefault, theme) {
    previewContainer.innerHTML = '';

    const sentBubble = document.createElement('div');
    sentBubble.className = 'message-bubble sent';
    sentBubble.textContent = '这是我方气泡。';
    sentBubble.style.alignSelf = 'flex-end';
    sentBubble.style.borderBottomRightRadius = '5px';

    const receivedBubble = document.createElement('div');
    receivedBubble.className = 'message-bubble received';
    receivedBubble.textContent = '这是对方气泡。';
    receivedBubble.style.alignSelf = 'flex-start';
    receivedBubble.style.borderBottomLeftRadius = '5px';

    [sentBubble, receivedBubble].forEach(bubble => {
        bubble.style.maxWidth = '70%';
        bubble.style.padding = '8px 12px';
        bubble.style.wordWrap = 'break-word';
        bubble.style.lineHeight = '1.4';
    });

    if (useDefault || !css) {
        sentBubble.style.backgroundColor = theme.sent.bg;
        sentBubble.style.color = theme.sent.text;
        sentBubble.style.borderRadius = '18px';
        sentBubble.style.borderBottomRightRadius = '5px';
        receivedBubble.style.backgroundColor = theme.received.bg;
        receivedBubble.style.color = theme.received.text;
        receivedBubble.style.borderRadius = '18px';
        receivedBubble.style.borderBottomLeftRadius = '5px';
    } else {
        const styleTag = document.createElement('style');
        styleTag.textContent = `
            #${previewContainer.id} {
                ${css}
            }
        `;
        previewContainer.appendChild(styleTag);
    }
    previewContainer.appendChild(receivedBubble);
    previewContainer.appendChild(sentBubble);
}

// 主屏幕逻辑
let currentPageIndex = 0;
let homeSortables = [];
let isHomeEditMode = false;
let homePressTimer = null;

const HOME_GRID_COLUMNS = 4;
const HOME_GRID_ROWS = 6;
function homeGridTracks(grid) {
    const style = getComputedStyle(grid), rect = grid.getBoundingClientRect();
    const scaleX = rect.width / (grid.offsetWidth || rect.width), scaleY = rect.height / (grid.offsetHeight || rect.height);
    const read = (template, count, gap, start, scale) => {
        const sizes = template.trim().split(/\s+/).slice(0, count).map(parseFloat);
        if (sizes.length !== count || sizes.some(size => !Number.isFinite(size))) return [];
        return sizes.map(size => { const result = [start, start + size * scale]; start += (size + (parseFloat(gap) || 0)) * scale; return result; });
    };
    return [
        read(style.gridTemplateColumns, HOME_GRID_COLUMNS, style.columnGap, rect.left + (grid.clientLeft + parseFloat(style.paddingLeft) - grid.scrollLeft) * scaleX, scaleX),
        read(style.gridTemplateRows, HOME_GRID_ROWS, style.rowGap, rect.top + (grid.clientTop + parseFloat(style.paddingTop) - grid.scrollTop) * scaleY, scaleY)
    ];
}
function homeGridTrackAt(tracks, coordinate) {
    if (!tracks.length || coordinate < tracks[0][0] - 2 || coordinate > tracks.at(-1)[1] + 2) return -1;
    for (let index = 0; index < tracks.length; index++) {
        const midpoint = index + 1 < tracks.length ? (tracks[index][1] + tracks[index + 1][0]) / 2 : tracks[index][1] + 2;
        if (coordinate <= midpoint) return index;
    }
    return -1;
}
function homeGridSlotAt(grid, clientX, clientY) {
    const [columns, rows] = homeGridTracks(grid);
    if (columns.length !== HOME_GRID_COLUMNS || rows.length !== HOME_GRID_ROWS) return -1;
    const col = homeGridTrackAt(columns, clientX), row = homeGridTrackAt(rows, clientY);
    return col < 0 || row < 0 ? -1 : row * HOME_GRID_COLUMNS + col;
}
function homeGridSizeFromClassName(className) {
    const match = className.match(/grid-item-(\d+)x(\d+)/);
    return match ? [Number(match[1]), Number(match[2])] : [1, 1];
}
function homeItemGridSize(item) {
    return homeGridSizeFromClassName(item.className);
}
function homeOccupiedCells(slot, size) {
    const [rows, columns] = size, startRow = Math.floor(slot / HOME_GRID_COLUMNS), startCol = slot % HOME_GRID_COLUMNS;
    if (slot < 0 || startCol + columns > HOME_GRID_COLUMNS || startRow + rows > HOME_GRID_ROWS) return [];
    return Array.from({ length: rows * columns }, (_, index) => slot + Math.floor(index / columns) * HOME_GRID_COLUMNS + index % columns);
}
function planHomeDrop(source, destination, moving, origin, pointerSlot) {
    if (source === destination && origin === moving.slot) return null;
    const cells = item => homeOccupiedCells(item.slot, item.size);
    const overlaps = (left, right) => left.some(cell => right.includes(cell));
    const others = destination.items.filter(item => item !== moving);
    const widget = !moving.isIcon && others.find(item => !item.isIcon && cells(item).includes(pointerSlot));
    const targetSlot = widget ? widget.slot : origin;
    const targetCells = homeOccupiedCells(targetSlot, moving.size);
    if (!targetCells.length) return null;

    const blocked = others.filter(item => overlaps(cells(item), targetCells));
    const moves = [{ item: moving, to: destination, slot: targetSlot }];
    if (!blocked.length) return moves;

    // Dropping onto a widget swaps both anchors only when the reverse placement fits.
    const swap = widget || (moving.size.every(size => size === 1) && blocked[0].size.every(size => size === 1) ? blocked[0] : null);
    if (swap) {
        if (blocked.length !== 1 || blocked[0] !== swap) return null;
        const returnCells = homeOccupiedCells(moving.slot, swap.size);
        const returnBlocked = source.items.some(item => item !== moving && item !== swap && overlaps(cells(item), returnCells));
        if (!returnCells.length || returnBlocked || (source === destination && overlaps(returnCells, targetCells))) return null;
        moves.push({ item: swap, to: source, slot: moving.slot });
        return moves;
    }

    // A widget moves only icons it covers; those icons fill open cells above it.
    if (moving.isIcon || blocked.some(item => !item.isIcon)) return null;
    const occupied = new Set([...targetCells, ...others.filter(item => !blocked.includes(item)).flatMap(cells)]);
    const freeAbove = [];
    for (let row = Math.floor(targetSlot / HOME_GRID_COLUMNS) - 1; row >= 0; row--) {
        for (let column = 0; column < HOME_GRID_COLUMNS; column++) {
            const cell = row * HOME_GRID_COLUMNS + column;
            if (!occupied.has(cell)) freeAbove.push(cell);
        }
    }
    if (freeAbove.length < blocked.length) return null;
    blocked.sort((a, b) => a.slot - b.slot).forEach((item, index) => {
        moves.push({ item, to: destination, slot: freeAbove[index] });
    });
    return moves;
}

/**
 * 初始分页计算算法：仅在迁移旧数据或初始化时使用
 * 将小组件按顺序填充到 4x6 的网格页面中，返回 ID 的二维数组
 */
function calculatePagesFromIds(ids, allItemsHtmlMap) {
    const PAGE_COLS = 4;
    const PAGE_ROWS = 6;
    let pages = [];
    let currentPageIds = [];
    let grid = Array(PAGE_ROWS).fill(null).map(() => Array(PAGE_COLS).fill(false));
    let currR = 0;
    let currC = 0;

    ids.forEach(id => {
        const html = allItemsHtmlMap[id];
        if (!html) return;
        
        let rows = 1, cols = 1;
        const match = html.match(/grid-item-(\d+)x(\d+)/);
        if (match) {
            rows = parseInt(match[1]);
            cols = parseInt(match[2]);
        }
        if (rows < 1 || rows > PAGE_ROWS || cols < 1 || cols > PAGE_COLS) { rows = 2; cols = 2; }
        
        let placed = false;
        while (currR <= PAGE_ROWS - rows) {
            let canFit = true;
            if (currC + cols > PAGE_COLS) {
                canFit = false;
            } else {
                for (let i = 0; i < rows; i++) {
                    for (let j = 0; j < cols; j++) {
                        if (grid[currR + i][currC + j]) {
                            canFit = false;
                            break;
                        }
                    }
                    if (!canFit) break;
                }
            }

            if (canFit) {
                for (let i = 0; i < rows; i++) {
                    for (let j = 0; j < cols; j++) {
                        grid[currR + i][currC + j] = true;
                    }
                }
                currentPageIds.push(id);
                placed = true;
                currC += cols;
                if (currC >= PAGE_COLS) {
                    currC = 0;
                    currR++;
                }
                break;
            } else {
                currC++;
                if (currC >= PAGE_COLS) {
                    currC = 0;
                    currR++;
                }
            }
        }
        
        if (!placed) {
            pages.push(currentPageIds);
            currentPageIds = [id];
            grid = Array(PAGE_ROWS).fill(null).map(() => Array(PAGE_COLS).fill(false));
            currR = 0;
            currC = 0;
            if (rows <= PAGE_ROWS && cols <= PAGE_COLS) {
                for (let i = 0; i < rows; i++) {
                    for (let j = 0; j < cols; j++) {
                        grid[i][j] = true;
                    }
                }
                currC = cols;
                if (currC >= PAGE_COLS) {
                    currC = 0;
                    currR = 1;
                }
            }
        }
    });
    
    if (currentPageIds.length > 0) {
        pages.push(currentPageIds);
    }
    
    while (pages.length < 2) {
        pages.push([]);
    }
    
    return pages;
}

let homeScreenEventController = null;
let homeDragCleanup = null;
function setupHomeScreen({ preview = false } = {}) {
    homeDragCleanup?.();
    homeScreenEventController?.abort();
    homeScreenEventController = new AbortController();
    const homeEventOptions = { signal: homeScreenEventController.signal };
    const getIcon = (id) => db.customIcons[id] || defaultIcons[id].url;
    if (!db.insWidgetSettings) {
        db.insWidgetSettings = {
            avatar1: 'https://i.postimg.cc/Y96LPskq/o-o-2.jpg',
            bubble1: '„- ω -„',
            avatar2: 'https://i.postimg.cc/GtbTnxhP/o-o-1.jpg',
            bubble2: 'ｷ...✩'
        };
    }
    const insWidget = db.insWidgetSettings;

    // 定义所有可用的组件和应用
    const allItems = {
        'app-chat': `<div class="grid-item-1x1" data-id="app-chat"><a href="#" class="app-icon" data-target="chat-list-screen"><img src="${getIcon('chat-list-screen')}" alt="404" class="icon-img"><span class="app-name">${defaultIcons['chat-list-screen'].name}</span></a></div>`,
        'app-api': `<div class="grid-item-1x1" data-id="app-api"><a href="#" class="app-icon" data-target="api-settings-screen"><img src="${getIcon('api-settings-screen')}" alt="API" class="icon-img"><span class="app-name">${defaultIcons['api-settings-screen'].name}</span></a></div>`,
        'app-wallpaper': `<div class="grid-item-1x1" data-id="app-wallpaper"><a href="#" class="app-icon" data-target="wallpaper-screen"><img src="${getIcon('wallpaper-screen')}" alt="Wallpaper" class="icon-img"><span class="app-name">${defaultIcons['wallpaper-screen'].name}</span></a></div>`,
        'app-worldbook': `<div class="grid-item-1x1" data-id="app-worldbook"><a href="#" class="app-icon" data-target="world-book-screen"><img src="${getIcon('world-book-screen')}" alt="World Book" class="icon-img"><span class="app-name">${defaultIcons['world-book-screen'].name}</span></a></div>`,
        'app-customize': `<div class="grid-item-1x1" data-id="app-customize"><a href="#" class="app-icon" data-target="customize-screen"><img src="${getIcon('customize-screen')}" alt="Customize" class="icon-img"><span class="app-name">${defaultIcons['customize-screen'].name}</span></a></div>`,
        'app-tutorial': `<div class="grid-item-1x1" data-id="app-tutorial"><a href="#" class="app-icon" data-target="tutorial-screen"><img src="${getIcon('tutorial-screen')}" alt="Tutorial" class="icon-img"><span class="app-name">${defaultIcons['tutorial-screen'].name}</span></a></div>`,
        'app-console': `<div class="grid-item-1x1" data-id="app-console"><a href="#" class="app-icon" data-target="console-screen"><img src="${getIcon('console-screen')}" alt="Console" class="icon-img"><span class="app-name">${defaultIcons['console-screen'].name}</span></a></div>`,
        'app-widget-market': `<div class="grid-item-1x1" data-id="app-widget-market"><a href="#" class="app-icon" data-target="widget-market-screen"><img src="${getIcon('widget-market-screen')}" alt="小组件" class="icon-img"><span class="app-name">小组件</span></a></div>`,
        'app-reader': `<div class="grid-item-1x1" data-id="app-reader"><a href="#" class="app-icon" data-target="reader-bookshelf-screen"><img src="${getIcon('reader-bookshelf-screen')}" alt="阅读器" class="icon-img"><span class="app-name">${defaultIcons['reader-bookshelf-screen'].name}</span></a></div>`,
        'app-placeholder': `<div class="grid-item-1x1" data-id="app-placeholder"><a href="#" class="app-icon" data-target="uvu-story-bridge-screen"><img src="${getIcon('placeholder-app')}" alt="酒馆" class="icon-img"><span class="app-name">${defaultIcons['placeholder-app'].name}</span></a></div>`,
        'app-uvu-music': `<div class="grid-item-1x1" data-id="app-uvu-music"><a href="#" class="app-icon" data-target="uvu-music-screen"><img src="${getIcon('uvu-music-screen')}" alt="音乐" class="icon-img"><span class="app-name">${defaultIcons['uvu-music-screen'].name}</span></a></div>`,
        'app-minesweeper': `<div class="grid-item-1x1" data-id="app-minesweeper"><a href="#" class="app-icon" data-target="uvu-game-hub-screen"><img src="${getIcon('uvu-minesweeper-screen')}" alt="" class="icon-img"><span class="app-name">游戏大厅</span></a></div>`,
        'app-otome': `<div class="grid-item-1x1" data-id="app-otome"><a href="#" class="app-icon" data-target="uvu-otome-screen"><img src="${getIcon('uvu-otome-screen')}" alt="" class="icon-img"><span class="app-name">文游</span></a></div>`,
        'app-offline': `<div class="grid-item-1x1" data-id="app-offline"><a href="#" class="app-icon" data-target="oao-offline-screen"><img src="${getIcon('oao-offline-screen')}" alt="" class="icon-img"><span class="app-name">线下</span></a></div>`
    };

    // 收集需要执行的 JS 代码
    const widgetScripts = [];
    document.querySelectorAll('style[id^="custom-widget-style-"], style[id^="preview-style-"]').forEach(style => style.remove());

    // 注入自定义小组件
    if (db.addedWidgets && db.widgetTemplates) {
        db.addedWidgets.forEach(instance => {
            const template = db.widgetTemplates.find(t => t.id === instance.templateId);
            if (template) {
                const styleId = `custom-widget-style-${template.id}`;
                if (!document.getElementById(styleId)) {
                    const style = document.createElement('style');
                    style.id = styleId;
                    style.textContent = template.css.replace(/{{id}}/g, template.id);
                    document.head.appendChild(style);
                }
                // 修复：必须替换 {{id}} 占位符，否则 HTML 无法匹配注入的 CSS 选择器
                let html = template.html.replace(/{{id}}/g, template.id);
                // 替换变量
                const vars = { ...template.defaultVars, ...instance.vars };
                for (const [key, value] of Object.entries(vars)) {
                    html = html.split(`{{${key}}}`).join(String(value));
                }
                
                // 收集 JS 代码
                if (template.js) {
                    let jsCode = template.js.replace(/{{id}}/g, template.id);
                    for (const [key, value] of Object.entries(vars)) {
                        jsCode = jsCode.split(`{{${key}}}`).join(String(value));
                    }
                    widgetScripts.push({ id: instance.id, code: jsCode });
                }
                
                // 转换尺寸类名 (4x2 对应 grid-item-2x4)
                const size = /^[1-6]x[1-4]$/.test(template.size || '') ? template.size : '2x2';
                const sizeClass = `grid-item-${size === '4x2' ? '2x4' : size}`;
                
                allItems[instance.id] = `
                    <div class="${sizeClass}" data-id="${instance.id}">
                        <div class="custom-widget-container" style="width:100%; height:100%; position:relative;">
                            ${html}
                            <button class="delete-widget-btn" data-id="${instance.id}" style="display:none; position:absolute; top:-5px; right:-5px; background:#ff3b30; color:white; border:none; border-radius:50%; width:24px; height:24px; cursor:pointer; z-index:10; align-items:center; justify-content:center; font-size:14px;">×</button>
                        </div>
                    </div>`;
            }
        });
    }

    // 确保所有项目都在 allItems 中，并处理新添加的项目
    const allItemIds = Object.keys(allItems);
    
    // 数据结构迁移与初始化
    if (db.homeLayoutPages && typeof window.UvUDefaultHome?.migrateLayout === 'function') {
        const migrated = window.UvUDefaultHome.migrateLayout(db.homeLayoutPages);
        if (migrated !== db.homeLayoutPages) {
            db.homeLayoutPages = migrated;
            saveData();
        }
    }
    if (!db.homeLayoutPages) {
        const order = db.homeLayoutOrder || ['app-chat', 'app-api', 'app-wallpaper', 'app-worldbook', 'app-customize', 'app-tutorial', 'app-console', 'app-widget-market', 'app-placeholder'];
        db.homeLayoutPages = calculatePagesFromIds(order, allItems);
        saveData();
    }

    // 检查是否有新添加但未在分页中的项目
    const existingIds = new Set(db.homeLayoutPages.flat());
    let hasNewItems = false;
    allItemIds.forEach(id => {
        if (!existingIds.has(id)) {
            // 保留自定义桌面已有的首页留白，线下入口追加在末页。
            if (!db.homeLayoutPages[0]) db.homeLayoutPages[0] = [];
            const page = id === 'app-offline' ? db.homeLayoutPages.at(-1) : db.homeLayoutPages[0];
            page.push(id);
            hasNewItems = true;
        }
    });
    if (db.homeLayoutSlots) {
        const slots = { ...db.homeLayoutSlots };
        const pages = db.homeLayoutPages.map(page => page.slice());
        const sizeOf = id => homeGridSizeFromClassName(allItems[id]?.match(/grid-item-\d+x\d+/)?.[0] || '');
        const occupied = pages.map(page => new Set(page.flatMap(id =>
            Number.isInteger(slots[id]) ? homeOccupiedCells(slots[id], sizeOf(id)) : [])));
        const candidates = Array.from({ length: HOME_GRID_COLUMNS * HOME_GRID_ROWS }, (_, index) => index);
        db.homeLayoutPages.forEach((page, pageIndex) => {
            for (const id of page) {
                if (Number.isInteger(slots[id])) continue;
                const size = sizeOf(id);
                let destination = pageIndex, slot;
                for (; destination < pages.length; destination++) {
                    slot = candidates.find(index => {
                        const cells = homeOccupiedCells(index, size);
                        return cells.length && cells.every(cell => !occupied[destination].has(cell));
                    });
                    if (slot !== undefined) break;
                }
                if (slot === undefined) {
                    pages.push([]);
                    occupied.push(new Set());
                    slot = 0;
                }
                if (destination !== pageIndex) {
                    pages[pageIndex] = pages[pageIndex].filter(item => item !== id);
                    pages[destination].push(id);
                }
                slots[id] = slot;
                for (const cell of homeOccupiedCells(slot, size)) occupied[destination].add(cell);
                hasNewItems = true;
            }
        });
        if (hasNewItems) {
            db.homeLayoutPages = pages;
            db.homeLayoutSlots = slots;
            db.homeLayoutOrder = pages.flat();
        }
    }

    let pagesChanged = false;
    if (!db.homeLayoutSlots) {
    // 先清理空页面
    const originalLength = db.homeLayoutPages.length;
    db.homeLayoutPages = db.homeLayoutPages.filter(page => page.length > 0);
    if (db.homeLayoutPages.length === 0) {
        db.homeLayoutPages = [[]];
    }
    if (db.homeLayoutPages.length !== originalLength) {
        pagesChanged = true;
    }

    // 溢出处理逻辑：如果某一页超过 6 行，将多余的组件推送到下一页
    for (let p = 0; p < db.homeLayoutPages.length; p++) {
        let pageIds = db.homeLayoutPages[p];
        let validIds = [];
        let overflowIds = [];
        
        let grid = Array(6).fill(null).map(() => Array(4).fill(false));
        let currR = 0, currC = 0;
        let overflowStarted = false;
        
        for (let id of pageIds) {
            if (overflowStarted) {
                overflowIds.push(id);
                continue;
            }
            
            const html = allItems[id];
            if (!html) continue;
            let rows = 1, cols = 1;
            const match = html.match(/grid-item-(\d+)x(\d+)/);
            if (match) { rows = parseInt(match[1]); cols = parseInt(match[2]); }
            if (rows < 1 || rows > 6 || cols < 1 || cols > 4) { rows = 2; cols = 2; }
            
            let placed = false;
            while (currR <= 6 - rows) {
                let canFit = true;
                if (currC + cols > 4) canFit = false;
                else {
                    for (let i=0; i<rows; i++) for (let j=0; j<cols; j++) if (grid[currR+i][currC+j]) canFit = false;
                }
                if (canFit) {
                    for (let i=0; i<rows; i++) for (let j=0; j<cols; j++) grid[currR+i][currC+j] = true;
                    validIds.push(id);
                    placed = true;
                    currC += cols;
                    if (currC >= 4) { currC = 0; currR++; }
                    break;
                } else {
                    currC++;
                    if (currC >= 4) { currC = 0; currR++; }
                }
            }
            
            if (!placed) {
                overflowStarted = true;
                overflowIds.push(id);
            }
        }
        
        if (overflowIds.length > 0) {
            db.homeLayoutPages[p] = validIds;
            if (p + 1 >= db.homeLayoutPages.length) {
                db.homeLayoutPages.push([]);
            }
            // 将溢出项插入到下一页的最前面
            db.homeLayoutPages[p+1] = [...overflowIds, ...db.homeLayoutPages[p+1]];
            pagesChanged = true;
        }
    }
    
    // 再次清理可能产生的空页面
    const afterOverflowLength = db.homeLayoutPages.length;
    db.homeLayoutPages = db.homeLayoutPages.filter(page => page.length > 0);
    if (db.homeLayoutPages.length === 0) {
        db.homeLayoutPages = [[]];
    }
    if (db.homeLayoutPages.length !== afterOverflowLength) {
        pagesChanged = true;
    }
    
    if (pagesChanged || hasNewItems) saveData();
    }
    if (db.homeLayoutSlots && hasNewItems) saveData();

    // 生成 HTML
    let swiperHtml = '';
    let indicatorHtml = '';
    
    db.homeLayoutPages.forEach((pageIds, index) => {
        let pageHtml = pageIds.map(id => allItems[id] || '').join('');
        swiperHtml += `
        <div class="home-screen-page">
            <div class="home-grid-layout" id="home-grid-layout-${index + 1}" style="min-height: 500px;">
                ${pageHtml}
            </div>
        </div>`;
        indicatorHtml += `<span class="dot ${index === 0 ? 'active' : ''}"></span>`;
    });

    const homeScreenHTML = `
    <div class="home-screen-swiper" id="home-screen-swiper">
        ${swiperHtml}
    </div>
    <div class="page-indicator">
        ${indicatorHtml}
    </div>
    <div class="dock-container">
        <div class="dock dock-normal">
            <a href="#" class="app-icon" id="day-mode-btn"><img src="${getIcon('day-mode-btn')}" alt="日间" class="icon-img"></a>
            <a href="#" class="app-icon" id="night-mode-btn"><img src="${getIcon('night-mode-btn')}" alt="夜间" class="icon-img"></a>
            <a href="#" class="app-icon" data-target="storage-analysis-screen"><img src="${getIcon('storage-analysis-screen')}" alt="存储" class="icon-img"></a>
        </div>
        <div class="dock dock-edit" style="display: none;">
            <a href="#" class="app-icon" id="add-widget-btn">
                <div class="icon-img" style="background: rgba(255,255,255,0.8); display: flex; align-items: center; justify-content: center; border-radius: 15px; box-shadow: 0 2px 10px rgba(0,0,0,0.1);">
                    <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="#333" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
                </div>
            </a>
            <a href="#" class="app-icon" id="finish-edit-btn">
                <div class="icon-img" style="background: rgba(255,255,255,0.8); display: flex; align-items: center; justify-content: center; border-radius: 15px; box-shadow: 0 2px 10px rgba(0,0,0,0.1);">
                    <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="#333" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>
                </div>
            </a>
        </div>
    </div>`;

    
    homeScreen.innerHTML = homeScreenHTML;
    window.UvUDefaultHome?.decorate(homeScreen);
    if (db.homeLayoutSlots) {
        homeScreen.querySelectorAll('.home-grid-layout').forEach(layout => {
            layout.querySelectorAll(':scope > [data-id]').forEach(item => {
                const slot = db.homeLayoutSlots[item.dataset.id];
                const size = homeItemGridSize(item);
                if (!Number.isInteger(slot) || !homeOccupiedCells(slot, size).length) return;
                item.style.gridColumn = `${slot % HOME_GRID_COLUMNS + 1} / span ${size[1]}`;
                item.style.gridRow = `${Math.floor(slot / HOME_GRID_COLUMNS) + 1} / span ${size[0]}`;
            });
        });
    }

    // 执行收集到的小组件 JS 代码
    // 先清理旧的脚本标签
    document.querySelectorAll('.widget-dynamic-script').forEach(el => el.remove());
    const runWidgetScripts = () => widgetScripts.forEach(scriptData => {
        try {
            const scriptEl = document.createElement('script');
            scriptEl.className = 'widget-dynamic-script';
            scriptEl.setAttribute('data-widget-id', scriptData.id);
            // 使用 IIFE 包装，避免变量污染全局作用域
            scriptEl.textContent = `(function() { \n${scriptData.code}\n })();`;
            document.body.appendChild(scriptEl);
        } catch (e) {
            console.error(`Error executing script for widget ${scriptData.id}:`, e);
        }
    });
    if (!preview) runWidgetScripts();

    // 拦截长按菜单，防止与编辑模式冲突
    homeScreen.addEventListener('contextmenu', (e) => {
        // 如果长按的是可编辑元素（如签名档），则允许弹出系统菜单
        if (e.target.closest('[contenteditable="true"]')) {
            return;
        }
        // 否则阻止默认菜单弹出，确保顺利进入编辑模式
        e.preventDefault();
    }, homeEventOptions);

    // 监听滑动事件更新指示器
    const swiper = document.getElementById('home-screen-swiper');
    if (swiper) {
        swiper.addEventListener('scroll', () => {
            const pageIndex = Math.round(swiper.scrollLeft / swiper.clientWidth);
            updatePageIndicator(pageIndex);
        });

        // PC 端鼠标拖拽翻页逻辑
        let isDown = false;
        let startX;
        let scrollLeft;
        let dragDistance = 0;

        swiper.addEventListener('mousedown', (e) => {
            // 如果点击的是可编辑元素、图标，或者处于编辑模式，不触发翻页拖拽
            if (e.target.closest('[contenteditable]') || e.target.closest('.app-icon') || isHomeEditMode) return;
            
            isDown = true;
            dragDistance = 0;
            swiper.style.scrollSnapType = 'none'; // 拖拽时临时禁用吸附，保证丝滑
            swiper.style.cursor = 'grabbing';
            startX = e.pageX - swiper.offsetLeft;
            scrollLeft = swiper.scrollLeft;
        });

        const handleDragEnd = () => {
            if (!isDown) return;
            isDown = false;
            swiper.style.cursor = '';
            
            // 恢复吸附前，根据拖拽距离判断是否需要主动翻页
            const threshold = 50; // 触发翻页的最小拖拽距离
            const pageWidth = swiper.clientWidth;
            const currentPage = Math.round(scrollLeft / pageWidth);
            
            if (Math.abs(dragDistance) > threshold) {
                // 拖拽距离足够，主动滚动到下一页/上一页
                const targetPage = dragDistance > 0 ? currentPage - 1 : currentPage + 1;
                // 确保目标页在合法范围内
                const maxPage = swiper.children.length - 1;
                const finalPage = Math.max(0, Math.min(targetPage, maxPage));
                
                swiper.scrollTo({
                    left: finalPage * pageWidth,
                    behavior: 'smooth'
                });
            } else {
                // 拖拽距离不够，回弹到当前页
                swiper.scrollTo({
                    left: currentPage * pageWidth,
                    behavior: 'smooth'
                });
            }

            // 延迟恢复吸附，等待平滑滚动动画完成
            setTimeout(() => {
                swiper.style.scrollSnapType = 'x mandatory';
            }, 300);
        };

        swiper.addEventListener('mouseleave', handleDragEnd);
        swiper.addEventListener('mouseup', handleDragEnd);

        swiper.addEventListener('mousemove', (e) => {
            if (!isDown) return;
            e.preventDefault();
            const x = e.pageX - swiper.offsetLeft;
            dragDistance = x - startX;
            const walk = dragDistance * 1.5; // 滚动速度倍率
            swiper.scrollLeft = scrollLeft - walk;
        });
    }

    const polaroidImage = db.homeWidgetSettings?.polaroidImage;
    if (polaroidImage) {
        updatePolaroidImage(polaroidImage);
    }

    updateClock();
    applyWallpaper(db.wallpaper);
    applyHomeScreenMode(db.homeScreenMode);
    
    document.getElementById('day-mode-btn')?.addEventListener('click', (e) => {
        e.preventDefault();
        applyHomeScreenMode('day');
    });
    document.getElementById('night-mode-btn')?.addEventListener('click', (e) => {
        e.preventDefault();
        applyHomeScreenMode('night');
    });
    
    // .app-icon[data-target] navigation is delegated once in main.js.
    // 绑定编辑模式按钮
    const addWidgetBtn = document.getElementById('add-widget-btn');
    if (addWidgetBtn) {
        addWidgetBtn.addEventListener('click', (e) => {
            e.preventDefault();
            if (typeof renderWidgetAddModal === 'function') {
                renderWidgetAddModal();
            }
            const modal = document.getElementById('widget-add-modal');
            if (modal) modal.classList.add('visible');
        });
    }
    
    const closeWidgetAddModalBtn = document.getElementById('close-widget-add-modal-btn');
    const widgetAddModal = document.getElementById('widget-add-modal');
    if (closeWidgetAddModalBtn && widgetAddModal) {
        closeWidgetAddModalBtn.addEventListener('click', () => {
            widgetAddModal.classList.remove('visible');
        }, homeEventOptions);
        // 点击遮罩层关闭
        widgetAddModal.addEventListener('click', (e) => {
            if (e.target === widgetAddModal) {
                widgetAddModal.classList.remove('visible');
            }
        }, homeEventOptions);
    }

    const finishEditBtn = document.getElementById('finish-edit-btn');
    if (finishEditBtn) {
        finishEditBtn.addEventListener('click', (e) => {
            e.preventDefault();
            exitHomeEditMode();
        });
    }

    // 绑定删除小组件按钮
    homeScreen.querySelectorAll('.delete-widget-btn').forEach(btn => {
        btn.addEventListener('click', async (e) => {
            e.stopPropagation();
            const instanceId = btn.getAttribute('data-id');
            if (btn.disabled || !confirm('确定要删除这个小组件吗？')) return;
            const settings = db;
            btn.disabled = true;
            try {
                const saved = await runDataPersistence(async () => {
                    if (db !== settings || !settings.addedWidgets.some(widget => widget.id === instanceId)) return false;
                    const values = {
                        addedWidgets: settings.addedWidgets.filter(widget => widget.id !== instanceId),
                        homeLayoutOrder: settings.homeLayoutOrder.filter(id => id !== instanceId)
                    };
                    let pages;
                    if (settings.homeLayoutPages) {
                        pages = settings.homeLayoutPages.map(page => page.filter(id => id !== instanceId));
                        values.homeLayoutPages = pages.filter(page => page.length);
                        if (!values.homeLayoutPages.length) values.homeLayoutPages.push([]);
                    }
                    if (settings.homeLayoutSlots) {
                        values.homeLayoutSlots = { ...settings.homeLayoutSlots };
                        delete values.homeLayoutSlots[instanceId];
                    }
                    const records = Object.entries(values).map(([key, value]) => ({ key, value }));
                    await dexieDB.transaction('rw', dexieDB.globalSettings, () => putGuardedSettings(records));
                    if (db !== settings) return false;
                    Object.assign(settings, values);
                    if (pages) {
                        const priorPages = pages.slice(0, currentPageIndex).filter(page => page.length).length;
                        currentPageIndex = Math.min(priorPages, values.homeLayoutPages.length - 1);
                    }
                    return true;
                });
                if (!saved) return;
            } catch (error) {
                console.error('小组件删除失败:', error);
                showToast(error.name === 'DataConflictError' ? error.message : '小组件未删除，请重试');
                return;
            } finally {
                btn.disabled = false;
            }
            setupHomeScreen();
            if (isHomeEditMode) enterHomeEditMode();
        });
    });

    updateBatteryStatus();

    const homeWidgetContainer = homeScreen.querySelector('.home-widget-container');

    // Central Circle Click
    const centralCircle = homeWidgetContainer?.querySelector('.central-circle');
    if (centralCircle) {
        centralCircle.addEventListener('click', () => {
            if (isHomeEditMode) return;
            const modal = document.getElementById('ins-widget-avatar-modal');
            const preview = document.getElementById('ins-widget-avatar-preview');
            const urlInput = document.getElementById('ins-widget-avatar-url-input');
            const fileUpload = document.getElementById('ins-widget-avatar-file-upload');
            const targetInput = document.getElementById('ins-widget-avatar-target');

            targetInput.value = 'centralCircle'; 
            preview.style.backgroundImage = `url("${db.homeWidgetSettings.centralCircleImage}")`;
            preview.innerHTML = '';
            urlInput.value = '';
            fileUpload.value = null;
            modal.classList.add('visible');
        });
    }

    // Blur to Save Logic
    homeScreen.addEventListener('blur', async (e) => {
        const target = e.target;
        if (target.hasAttribute('contenteditable')) {
            const oval = target.closest('.satellite-oval');
            if (oval) { 
                const part = oval.dataset.widgetPart;
                const prop = target.classList.contains('satellite-emoji') ? 'emoji' : 'text';
                const newValue = target.textContent.trim();

                if (db.homeWidgetSettings[part] && db.homeWidgetSettings[part][prop] !== newValue) {
                    db.homeWidgetSettings[part][prop] = newValue;
                    await saveData();
                    showToast('小组件已更新');
                }
            } else if (target.id === 'widget-signature') { 
                const newSignature = target.textContent.trim();
                if (db.homeSignature !== newSignature) {
                    db.homeSignature = newSignature;
                    await saveData();
                    showToast('签名已保存');
                }
            } else if (target.id === 'ins-widget-bubble-1' || target.id === 'ins-widget-bubble-2') { 
                 const bubbleId = target.id === 'ins-widget-bubble-1' ? 'bubble1' : 'bubble2';
                 const newText = target.textContent.trim();
                 if (db.insWidgetSettings[bubbleId] !== newText) {
                     db.insWidgetSettings[bubbleId] = newText;
                     await saveData();
                     showToast('小组件文字已保存');
                 }
            }
        }
    }, { ...homeEventOptions, capture: true });
    
    const signatureWidget = document.getElementById('widget-signature');
    if (signatureWidget) {
        signatureWidget.textContent = db.homeSignature || '';
    }

    homeScreen.addEventListener('click', (e) => {
        // 编辑模式下的点击拦截逻辑
        if (isHomeEditMode) {
            // 检查点击的是否是网格内的小组件或应用图标
            const gridItem = e.target.closest('.home-grid-layout > div');
            if (gridItem) {
                // 如果点击的是删除按钮，放行
                if (e.target.closest('.delete-widget-btn')) {
                    return;
                }
                // 否则拦截所有点击，防止触发跳转或小组件内部逻辑
                e.preventDefault();
                e.stopPropagation();
                return;
            }
        }

        const activeEl = document.activeElement;
        if (activeEl && activeEl.hasAttribute('contenteditable') && e.target !== activeEl) {
            activeEl.blur();
        }
        
        // 点击空白处退出编辑模式
        if (isHomeEditMode && !e.target.closest('.home-grid-layout > div')) {
            exitHomeEditMode();
        }
    }, { ...homeEventOptions, capture: true }); // 使用捕获阶段以确保最高优先级拦截

    homeScreen.querySelectorAll('.satellite-emoji').forEach(span => {
        span.addEventListener('input', (e) => {
            const chars = [...e.target.textContent];
            if (chars.length > 1) {
                e.target.textContent = chars[0];
                const range = document.createRange();
                const sel = window.getSelection();
                range.selectNodeContents(e.target);
                range.collapse(false);
                sel.removeAllRanges();
                sel.addRange(range);
            }
        });
    });

    // 初始化 SortableJS
    if (!preview) initHomeSortables();
    return () => {
        runWidgetScripts();
        initHomeSortables();
    };
}

let edgeFlipInterval = null;
let currentDragX = null;
let currentDragY = null;
let homeDragPreviewFrame = null;
let homeDragDropMarker = null;
let homeDragPreviewSignature = null;
let edgeDirection = 0;
let edgeSince = 0;

function clearHomeDragPreview() {
    if (homeDragPreviewFrame !== null) cancelAnimationFrame(homeDragPreviewFrame);
    homeDragPreviewFrame = null;
    homeDragDropMarker?.remove();
    homeDragDropMarker = null;
    homeDragPreviewSignature = null;
    document.body.classList.remove('uvu-home-drag-active');
    document.querySelectorAll('.uvu-home-ripple-item').forEach(item => {
        item.classList.remove('uvu-home-ripple-item');
        item.style.removeProperty('--uvu-ripple-x');
        item.style.removeProperty('--uvu-ripple-y');
        item.style.removeProperty('--uvu-ripple-delay');
    });
}

function updateHomeDragPreview(point, snapshot, movingId, grabOffset) {
    if (!point || !snapshot?.length) return;
    const targetPage = snapshot.find(page => homeGridSlotAt(page.grid, point.clientX, point.clientY) >= 0);
    const sourcePage = snapshot.find(page => page.items.some(item => item.id === movingId));
    const moving = sourcePage?.items.find(item => item.id === movingId);
    const pointerSlot = targetPage && homeGridSlotAt(targetPage.grid, point.clientX, point.clientY);
    if (!targetPage || !sourcePage || !moving || pointerSlot < 0) {
        homeDragDropMarker?.classList.remove('is-visible');
        if (homeDragPreviewSignature !== 'invalid') clearHomeDragRipple();
        homeDragPreviewSignature = 'invalid';
        return;
    }

    const row = Math.max(0, Math.min(HOME_GRID_ROWS - moving.size[0], Math.floor(pointerSlot / HOME_GRID_COLUMNS) - grabOffset[0]));
    const column = Math.max(0, Math.min(HOME_GRID_COLUMNS - moving.size[1], pointerSlot % HOME_GRID_COLUMNS - grabOffset[1]));
    const origin = row * HOME_GRID_COLUMNS + column;
    const moves = planHomeDrop(sourcePage, targetPage, moving, origin, pointerSlot);
    if (!moves?.length) {
        homeDragDropMarker?.classList.remove('is-visible');
        if (homeDragPreviewSignature !== 'invalid') clearHomeDragRipple();
        homeDragPreviewSignature = 'invalid';
        return;
    }

    const placement = moves[0], [columns, rows] = homeGridTracks(placement.to.grid);
    const [height, width] = moving.size, targetRow = Math.floor(placement.slot / HOME_GRID_COLUMNS), targetColumn = placement.slot % HOME_GRID_COLUMNS;
    const left = columns[targetColumn]?.[0], right = columns[targetColumn + width - 1]?.[1];
    const top = rows[targetRow]?.[0], bottom = rows[targetRow + height - 1]?.[1];
    if (![left, right, top, bottom].every(Number.isFinite)) return;

    if (!homeDragDropMarker) {
        homeDragDropMarker = document.createElement('div');
        homeDragDropMarker.className = 'uvu-home-drop-marker';
        homeDragDropMarker.setAttribute('aria-hidden', 'true');
        document.body.appendChild(homeDragDropMarker);
    }
    homeDragDropMarker.style.left = `${left}px`;
    homeDragDropMarker.style.top = `${top}px`;
    homeDragDropMarker.style.width = `${right - left}px`;
    homeDragDropMarker.style.height = `${bottom - top}px`;
    homeDragDropMarker.classList.add('is-visible');
    const signature = [placement.to.grid.id, placement.slot, Math.round(left), Math.round(top), ...moves.map(move => `${move.item.id}:${move.slot}`)].join('|');
    if (signature === homeDragPreviewSignature) return;
    homeDragPreviewSignature = signature;

    clearHomeDragRipple();
    const centerX = (left + right) / 2, centerY = (top + bottom) / 2;
    const movedItems = new Set(moves.map(move => move.item));
    const affected = new Map();
    for (const move of moves) {
        const targetCells = homeOccupiedCells(move.slot, move.item.size);
        const [targetHeight, targetWidth] = move.item.size;
        const dropRow = Math.floor(move.slot / HOME_GRID_COLUMNS), dropColumn = move.slot % HOME_GRID_COLUMNS;
        const dropCenterRow = dropRow + (targetHeight - 1) / 2, dropCenterColumn = dropColumn + (targetWidth - 1) / 2;
        for (const item of move.to.items) {
            if (item === move.item || movedItems.has(item) || !item.element) continue;
            const [itemHeight, itemWidth] = item.size, itemRow = Math.floor(item.slot / HOME_GRID_COLUMNS), itemColumn = item.slot % HOME_GRID_COLUMNS;
            const cells = homeOccupiedCells(item.slot, item.size);
            if (cells.some(cell => targetCells.includes(cell))) continue;
            const itemCenterRow = itemRow + (itemHeight - 1) / 2, itemCenterColumn = itemColumn + (itemWidth - 1) / 2;
            const distance = Math.abs(itemCenterRow - dropCenterRow) + Math.abs(itemCenterColumn - dropCenterColumn);
            if (!Number.isFinite(distance)) continue;
            const rect = item.element.getBoundingClientRect();
            let dx = rect.left + rect.width / 2 - centerX, dy = rect.top + rect.height / 2 - centerY;
            const length = Math.hypot(dx, dy) || 1;
            dx = dx / length * (item.isIcon ? 10 : 8) * Math.pow(0.7, Math.max(0, Math.round(distance) - 1));
            dy = dy / length * (item.isIcon ? 10 : 8) * Math.pow(0.7, Math.max(0, Math.round(distance) - 1));
            const previous = affected.get(item);
            if (!previous || distance < previous.distance) affected.set(item, { dx, dy, delay: Math.max(0, Math.round(distance) - 1) * 24, distance });
        }
    }
    affected.forEach(({ dx, dy, delay }, item) => {
        item.element.style.setProperty('--uvu-ripple-x', `${dx.toFixed(2)}px`);
        item.element.style.setProperty('--uvu-ripple-y', `${dy.toFixed(2)}px`);
        item.element.style.setProperty('--uvu-ripple-delay', `${delay}ms`);
        item.element.classList.add('uvu-home-ripple-item');
    });
}

function clearHomeDragRipple() {
    document.querySelectorAll('.uvu-home-ripple-item').forEach(item => {
        item.classList.remove('uvu-home-ripple-item');
        item.style.removeProperty('--uvu-ripple-x');
        item.style.removeProperty('--uvu-ripple-y');
        item.style.removeProperty('--uvu-ripple-delay');
    });
}

function scheduleHomeDragPreview(point, snapshot, movingId, grabOffset) {
    if (!point || !snapshot) return;
    if (homeDragPreviewFrame !== null) cancelAnimationFrame(homeDragPreviewFrame);
    homeDragPreviewFrame = requestAnimationFrame(() => {
        homeDragPreviewFrame = null;
        updateHomeDragPreview(point, snapshot, movingId, grabOffset);
    });
}

function initHomeSortables() {
    homeDragCleanup?.();
    const gridLayouts = document.querySelectorAll('.home-grid-layout');
    const swiper = document.getElementById('home-screen-swiper');
    
    // 清理旧的实例
    homeSortables.forEach(sortable => sortable.destroy());
    homeSortables = [];

    if (typeof Sortable === 'undefined') {
        console.error("SortableJS not loaded");
        return;
    }

    const handleGlobalDrag = (e) => {
        const point = e.touches?.[0] || e.changedTouches?.[0] || e;
        currentDragX = point.clientX ?? null;
        currentDragY = point.clientY ?? null;
        scheduleHomeDragPreview(point, dragLayoutSnapshot, activeDragItemId, dragGrabOffset);
    };
    const cleanupDrag = () => {
        window.removeEventListener('mousemove', handleGlobalDrag);
        window.removeEventListener('touchmove', handleGlobalDrag);
        if (edgeFlipInterval) clearInterval(edgeFlipInterval);
        edgeFlipInterval = null;
        currentDragX = null;
        currentDragY = null;
        activeDragItemId = null;
        clearHomeDragPreview();
        edgeDirection = 0;
        if (homeDragCleanup === cleanupDrag) homeDragCleanup = null;
    };
    homeDragCleanup = cleanupDrag;
    let dragLayoutSnapshot = null, dragGrabOffset = [0, 0];
    let temporaryDropPage = null;
    let activeDragItemId = null;

    gridLayouts.forEach(layout => {
        const sortable = new Sortable(layout, {
            group: 'home-grid',
            sort: false,
            ghostClass: 'sortable-ghost',
            dragClass: 'uvu-home-sortable-drag',
            delay: 800, // 初始长按 800ms
            delayOnTouchOnly: false,
            forceFallback: true,
            fallbackOnBody: true,
            scroll: false, // 禁用默认滚动
            onClone: function (evt) {
                evt.clone.querySelectorAll('.delete-widget-btn').forEach(button => button.remove());
            },
            onStart: function(evt) {
                const layouts = [...document.querySelectorAll('.home-grid-layout')];
                dragLayoutSnapshot = layouts.map(grid => ({ grid, items: [...grid.querySelectorAll(':scope > [data-id]')].map(item => {
                    const rect = item.getBoundingClientRect(), tracks = homeGridTracks(grid), size = homeItemGridSize(item);
                    const col = homeGridTrackAt(tracks[0], rect.left + Math.min(12,rect.width/2)), row = homeGridTrackAt(tracks[1], rect.top + Math.min(12,rect.height/2));
                    return { id: item.dataset.id, element: item, isIcon: !!item.querySelector(':scope > .app-icon'), size, slot: col < 0 || row < 0 ? -1 : row * HOME_GRID_COLUMNS + col };
                }) }));
                activeDragItemId = evt.item.dataset.id;
                document.body.classList.add('uvu-home-drag-active');
                homeDragDropMarker = document.createElement('div');
                homeDragDropMarker.className = 'uvu-home-drop-marker';
                homeDragDropMarker.setAttribute('aria-hidden', 'true');
                document.body.appendChild(homeDragDropMarker);
                const start = evt.originalEvent?.touches?.[0] || evt.originalEvent?.changedTouches?.[0] || evt.originalEvent;
                const source = dragLayoutSnapshot.find(page => page.items.some(item => item.id === evt.item.dataset.id));
                const moving = source?.items.find(item => item.id === evt.item.dataset.id);
                const startSlot = start && homeGridSlotAt(layout, start.clientX, start.clientY);
                dragGrabOffset = moving && startSlot >= moving.slot
                    ? [Math.floor(startSlot / HOME_GRID_COLUMNS) - Math.floor(moving.slot / HOME_GRID_COLUMNS), startSlot % HOME_GRID_COLUMNS - moving.slot % HOME_GRID_COLUMNS]
                    : [0, 0];
                if (swiper) swiper.style.scrollSnapType = 'none';
                
                // 动态添加一个空页，以便可以拖拽到新页
                const newPageIdx = document.querySelectorAll('.home-grid-layout').length + 1;
                const newPage = document.createElement('div');
                newPage.className = 'home-screen-page';
                newPage.innerHTML = `<div class="home-grid-layout edit-mode" id="home-grid-layout-${newPageIdx}" style="min-height: 500px;"></div>`;
                swiper.appendChild(newPage);
                temporaryDropPage = newPage;
                dragLayoutSnapshot.push({ grid: newPage.firstElementChild, items: [] });
                
                // This page is only a measured drop target; the source sortable keeps item DOM in place.
                // 更新指示器
                const indicator = document.querySelector('.page-indicator');
                if (indicator) {
                    const dot = document.createElement('span');
                    dot.className = 'dot';
                    indicator.appendChild(dot);
                }
                
                // 挂载全局位置监听
                window.addEventListener('mousemove', handleGlobalDrag);
                window.addEventListener('touchmove', handleGlobalDrag);

                if (edgeFlipInterval) clearInterval(edgeFlipInterval);
                edgeFlipInterval = setInterval(() => {
                    if (currentDragX === null || !swiper?.clientWidth) return;
                    const { left, right } = swiper.getBoundingClientRect(), now = Date.now(), edge = 28;
                    const direction = currentDragX < left + edge ? -1 : currentDragX > right - edge ? 1 : 0;
                    if (direction !== edgeDirection) { edgeDirection = direction; edgeSince = now; }
                    if (!direction || now - edgeSince < 450) return;
                    const page = Math.round(swiper.scrollLeft / swiper.clientWidth);
                    const next = Math.max(0, Math.min(swiper.children.length - 1, page + direction));
                    if (next === page) return;
                    swiper.scrollTo({ left: next * swiper.clientWidth, behavior: 'auto' });
                    scheduleHomeDragPreview({ clientX: currentDragX, clientY: currentDragY }, dragLayoutSnapshot, activeDragItemId, dragGrabOffset);
                    edgeSince = now + 350;
                    if (typeof triggerHapticFeedback === 'function') triggerHapticFeedback('light');
                }, 75);
            },
            onChoose: function (evt) {
                if (!isHomeEditMode) {
                    // 检查是否点击了可编辑元素，如果是则不进入编辑模式
                    if (evt.originalEvent.target.closest('[contenteditable]')) {
                        evt.preventDefault();
                        return;
                    }
                    enterHomeEditMode();
                    if (typeof triggerHapticFeedback === 'function') {
                        triggerHapticFeedback('heavy');
                    }
                }
            },
            onEnd: async function (evt) {
                const database = db, snapshot = dragLayoutSnapshot;
                dragLayoutSnapshot = null;
                const event = evt.originalEvent, point = event?.changedTouches?.[0] || event?.touches?.[0] || event;
                const target = point && !/cancel$/.test(event.type) ? snapshot?.find(page => homeGridSlotAt(page.grid,point.clientX,point.clientY)>=0)?.grid : null;
                const destination = snapshot?.find(page => page.grid === target);
                const source = snapshot?.find(page => page.items.some(item => item.id === evt.item.dataset.id));
                const moving = source?.items.find(item => item.id === evt.item.dataset.id);
                const slot = target && point ? homeGridSlotAt(target, point.clientX, point.clientY) : -1;
                const removeExtraPage = () => {
                    if (!temporaryDropPage) return;
                    temporaryDropPage.remove();
                    temporaryDropPage = null;
                    document.querySelector('.page-indicator')?.lastElementChild?.remove();
                };
                let restoreAttempted = false;
                const restore = (pageIndex = Math.round((swiper?.scrollLeft || 0) / (swiper?.clientWidth || 1))) => {
                    restoreAttempted = true;
                    const wasEditMode = isHomeEditMode;
                    setupHomeScreen();
                    if (wasEditMode) enterHomeEditMode();
                    const nextSwiper = document.getElementById('home-screen-swiper');
                    if (!nextSwiper) return;
                    const safePageIndex = Math.max(0, Math.min(nextSwiper.children.length - 1, pageIndex));
                    const scrollBehavior = nextSwiper.style.scrollBehavior;
                    nextSwiper.style.scrollBehavior = 'auto';
                    nextSwiper.scrollLeft = safePageIndex * nextSwiper.clientWidth;
                    nextSwiper.style.scrollBehavior = scrollBehavior;
                    updatePageIndicator(safePageIndex);
                };
                let previous, saveCommitted = false;
                try {
                    if (moving && source && destination && slot >= 0 && moving.slot >= 0) {
                        const row=Math.max(0,Math.min(HOME_GRID_ROWS-moving.size[0],Math.floor(slot/HOME_GRID_COLUMNS)-dragGrabOffset[0]));
                        const column=Math.max(0,Math.min(HOME_GRID_COLUMNS-moving.size[1],slot%HOME_GRID_COLUMNS-dragGrabOffset[1]));
                        const origin=row*HOME_GRID_COLUMNS+column,moves=planHomeDrop(source,destination,moving,origin,slot);
                        if(moves){
                            const targetIndex = snapshot.indexOf(destination);
                            const changed=new Set(moves.map(move=>move.item)),nextPages=snapshot.map(page=>page.items.filter(item=>!changed.has(item)).map(item=>item.id)),nextSlots=Object.create(null);
                            snapshot.forEach(page=>page.items.forEach(item=>{nextSlots[item.id]=item.slot;}));
                            moves.forEach(({item,to,slot})=>{nextPages[snapshot.indexOf(to)].push(item.id);nextSlots[item.id]=slot;});
                            previous = { pages: db.homeLayoutPages, order: db.homeLayoutOrder, slots: db.homeLayoutSlots };
                            const targetPageIndex = nextPages.slice(0, targetIndex).filter((page, index) => page.length || index === 0).length;
                            db.homeLayoutPages = nextPages.filter((page, index) => page.length || index === 0);
                            db.homeLayoutOrder = db.homeLayoutPages.flat(); db.homeLayoutSlots = nextSlots;
                            removeExtraPage();
                            await saveData();
                            if (db !== database || db.homeLayoutSlots !== nextSlots) return;
                            saveCommitted = true;
                            restore(targetPageIndex);
                            return;
                        }
                    }
                    removeExtraPage();
                    restore();
                } catch (error) {
                    if (db !== database) return;
                    if (!saveCommitted && previous) {
                        db.homeLayoutPages = previous.pages; db.homeLayoutOrder = previous.order; db.homeLayoutSlots = previous.slots;
                    }
                    removeExtraPage();
                    if (saveCommitted) {
                        console.error('主页排序已保存，但主页显示更新失败:', error);
                        showToast('排序已保存，但主页显示更新失败，请重新进入主页');
                    } else {
                        if (!restoreAttempted) {
                            try {
                                restore();
                            } catch (renderError) {
                                console.error('主页排序回滚后界面重建失败:', renderError);
                            }
                        }
                        if (previous) {
                            console.error('保存主页排序失败:', error);
                            showToast('排序未保存，请重试');
                        } else {
                            console.error('拖动后主页界面重建失败:', error);
                            showToast('主页显示更新失败，请重新进入主页');
                        }
                    }
                } finally {
                    if (swiper?.isConnected) swiper.style.scrollSnapType = 'x mandatory';
                    cleanupDrag();
                }
            }
        });
        homeSortables.push(sortable);
    });
}

function enterHomeEditMode() {
    isHomeEditMode = true;
    if (!Object.keys(db.homeLayoutSlots || {}).length) window.UvUDefaultHome?.releasePositions(homeScreen);
    const gridLayouts = document.querySelectorAll('.home-grid-layout');
    
    gridLayouts.forEach(layout => {
        layout.classList.add('edit-mode');
        
        // 禁用所有 contenteditable
        layout.querySelectorAll('[contenteditable]').forEach(el => {
            el.setAttribute('data-editable', 'true');
            el.removeAttribute('contenteditable');
        });

        // 显示删除按钮
        layout.querySelectorAll('.delete-widget-btn').forEach(btn => {
            btn.style.display = 'flex';
        });
    });

    // 将所有 Sortable 实例的 delay 设为 0
    homeSortables.forEach(sortable => {
        sortable.option('delay', 0);
    });

    // 切换 Dock
    const dockNormal = document.querySelector('.dock-normal');
    const dockEdit = document.querySelector('.dock-edit');
    if (dockNormal && dockEdit) {
        dockNormal.style.display = 'none';
        dockEdit.style.display = 'flex';
    }
}

function exitHomeEditMode() {
    isHomeEditMode = false;
    window.UvUDefaultHome?.decorate(homeScreen);
    const gridLayouts = document.querySelectorAll('.home-grid-layout');
    
    gridLayouts.forEach(layout => {
        layout.classList.remove('edit-mode');
        
        // 恢复 contenteditable
        layout.querySelectorAll('[data-editable="true"]').forEach(el => {
            el.setAttribute('contenteditable', 'true');
            el.removeAttribute('data-editable');
        });

        // 隐藏删除按钮
        layout.querySelectorAll('.delete-widget-btn').forEach(btn => {
            btn.style.display = 'none';
        });
    });

    // 恢复 delay 为 800
    homeSortables.forEach(sortable => {
        sortable.option('delay', 800);
    });

    // 切换 Dock
    const dockNormal = document.querySelector('.dock-normal');
    const dockEdit = document.querySelector('.dock-edit');
    if (dockNormal && dockEdit) {
        dockNormal.style.display = 'flex';
        dockEdit.style.display = 'none';
    }
}


function updateClock() {
    const now = new Date();
    const timeString = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const dateString = `${now.getFullYear()}年${pad(now.getMonth() + 1)}月${pad(now.getDate())}日`;

    const homeTimeDisplay = document.getElementById('time-display');
    const homeDateDisplay = document.getElementById('date-display');
    if (homeTimeDisplay) homeTimeDisplay.textContent = timeString;
    if (homeDateDisplay) homeDateDisplay.textContent = dateString;

    const peekTimeDisplay = document.getElementById('peek-time-display');
    const peekDateDisplay = document.getElementById('peek-date-display');
    if (peekTimeDisplay) peekTimeDisplay.textContent = timeString;
    if (peekDateDisplay) peekDateDisplay.textContent = dateString;
}

function updatePageIndicator(index) {
    const dots = document.querySelectorAll('.page-indicator .dot');
    dots.forEach((dot, i) => {
        dot.classList.toggle('active', i === index);
    });
}

function wallpaperBackground(url) {
    return url === 'https://i.postimg.cc/W4Z9R9x4/ins-1.jpg'
        ? `url(${url}), url('assets/home/default-photo.jpg')` : `url(${url})`;
}

function applyWallpaper(url) {
    if (homeScreen) homeScreen.style.backgroundImage = wallpaperBackground(url);
}

async function applyHomeScreenMode(mode) {
    if (mode === 'day') {
        homeScreen.classList.add('day-mode');
    } else {
        homeScreen.classList.remove('day-mode');
    }
    db.homeScreenMode = mode;
    await saveData();
}

async function injectCustomFont(preset) {
    if (!preset || !preset.isCustom || !preset.fontFamily || !preset.id) return;
    try {
        const fontData = await dexieDB.customFonts.get(preset.id);
        if (fontData && fontData.file) {
            const arrayBuffer = await fontData.file.arrayBuffer();
            const fontFace = new FontFace(preset.fontFamily, arrayBuffer);
            const loadedFace = await fontFace.load();
            document.fonts.add(loadedFace);
            console.log(`Custom font ${preset.fontFamily} injected successfully.`);
        }
    } catch (error) {
        console.error(`Failed to inject custom font ${preset.fontFamily}:`, error);
    }
}

async function loadAllCustomFonts() {
    if (!db.fontPresets) return;
    const phase = window.UvUStartupDiagnostics?.start('fonts.custom-fonts');
    const customPresets = db.fontPresets.filter(p => p.isCustom);
    try {
        for (const preset of customPresets) {
            const fontPhase = window.UvUStartupDiagnostics?.start(`fonts.custom:${preset.id}`);
            await injectCustomFont(preset);
            window.UvUStartupDiagnostics?.end(fontPhase);
        }
    } finally {
        window.UvUStartupDiagnostics?.end(phase, { count: customPresets.length });
    }
}

function isGlobalFontUrl(value, allowLegacy = false) {
    if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value)) return false;
    if (/^data:/i.test(value)) {
        const comma = value.indexOf(',');
        if (comma < 0 || comma === value.length - 1) return false;
        const header = value.slice(0, comma);
        if (allowLegacy && /^data:;base64$/i.test(header)) return true;
        return /^data:(?:font\/[\w.+-]+|application\/(?:octet-stream|vnd\.ms-fontobject|(?:x-)?(?:font[\w.+-]*|woff2?|truetype|opentype)));base64$/i.test(header);
    }
    const legacyRelativePath = allowLegacy && /^[^:?#\\]+\/[^?#]+/.test(value);
    if (!legacyRelativePath && !/^(?:https?:\/\/|\.{0,2}\/)/i.test(value) && !/^[^:?#]+\.(?:woff2?|ttf|otf|eot)(?:[?#]|$)/i.test(value)) return false;
    try {
        const url = new URL(value, document.baseURI);
        if (url.hostname.includes('%')) return false;
        return url.protocol === 'https:' || (url.protocol === 'http:' && (allowLegacy || url.origin === location.origin));
    } catch (_) {
        return false;
    }
}

function isLegacyGlobalFontFamily(value) {
    return typeof value === 'string' && /^[\p{L}\p{N}_][\p{L}\p{M}\p{N} _.'"\\-]*$/u.test(value);
}

function isGlobalFontInput(value) {
    const alreadySaved = value === db.fontUrl;
    return isGlobalFontUrl(value, alreadySaved) || (alreadySaved && isLegacyGlobalFontFamily(value));
}

function quoteGlobalFontCss(value) {
    return '"' + value.replace(/["\\\u0000-\u001f\u007f]/g, char => '\\' + char.charCodeAt(0).toString(16) + ' ') + '"';
}

function applyGlobalFont(fontValue, isCustom = false) {
    const styleId = 'global-font-style';
    let styleElement = document.getElementById(styleId);
    if (!styleElement) {
        styleElement = document.createElement('style');
        styleElement.id = styleId;
        document.head.appendChild(styleElement);
    }
    const value = typeof fontValue === 'string' ? fontValue : '';
    const fallbacks = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";
    const localPreset = Array.isArray(db.fontPresets) && db.fontPresets.some(preset => preset?.isCustom && preset.fontFamily === value);
    const useUrl = !isCustom && !localPreset && isGlobalFontUrl(value, true);
    const localFamily = !useUrl && (isCustom || localPreset || isLegacyGlobalFontFamily(value)) ? value : '';
    const selected = useUrl ? 'CustomGlobalFont' : localFamily;
    const prefix = selected ? quoteGlobalFontCss(selected) + ', ' : '';
    const face = useUrl ? `@font-face { font-family: "CustomGlobalFont"; src: url(${quoteGlobalFontCss(value)}); } ` : '';
    styleElement.textContent = face + `:root { --font-family: ${prefix}${fallbacks}; }`;
}

function applyGlobalCss(css) {
    const styleId = 'global-css-style';
    let styleElement = document.getElementById(styleId);
    
    if (!styleElement) {
        styleElement = document.createElement('style');
        styleElement.id = styleId;
        document.head.appendChild(styleElement);
    }
    
    styleElement.innerHTML = css || '';
}

function applyFontSize(scale) {
    document.documentElement.style.setProperty('--app-font-scale', scale);
}

// 统一面板控制函数
function showPanel(type) {
    triggerHapticFeedback('light');
    const toggleExpansionBtn = document.getElementById('toggle-expansion-btn');
    const panel = document.getElementById('chat-expansion-panel');

    if (type === 'none') {
        chatExpansionPanel.classList.remove('visible');
        if (toggleExpansionBtn) toggleExpansionBtn.classList.remove('rotate-45');
        return;
    }

    chatExpansionPanel.classList.add('visible');

    if (type === 'function') {
        panelFunctionArea.style.display = 'flex';
        panelStickerArea.style.display = 'none';
        
        // Refresh pagination from the actions visible for the current chat.
        setupFunctionPanelSwiper();

        if (toggleExpansionBtn) toggleExpansionBtn.classList.add('rotate-45');

        // 触发功能面板引导
        if (window.GuideSystem) {
            if (currentChatType === 'private') {
                window.GuideSystem.check('guide_char_gallery');
            } else if (currentChatType === 'group') {
                window.GuideSystem.check('guide_group_summary');
            }
        }
    } else if (type === 'sticker') {
        panelFunctionArea.style.display = 'none';
        panelStickerArea.style.display = 'flex';
        if (toggleExpansionBtn) toggleExpansionBtn.classList.remove('rotate-45');
        renderStickerCategories();
        renderStickerGrid();
    }

    setTimeout(() => {
        messageArea.scrollTop = messageArea.scrollHeight;
    }, 50);
}

function initKeyboardDetection() {
    if (!window.visualViewport) return;
    const viewport = window.visualViewport;
    const phone = document.querySelector('body > .phone-screen');
    if (!phone) return;
    let maxViewportHeight = viewport.height, frame = 0, saveTimer = 0;
    let previousHeight = viewport.height;
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (db.savedKeyboardHeight) {
        document.documentElement.style.setProperty('--panel-height', `${db.savedKeyboardHeight}px`);
    }
    const update = () => {
        frame = 0;
        if (Math.abs((viewport.scale || 1) - 1) > 0.05) return;
        const currentHeight = viewport.height;
        const activeElement = document.activeElement;
        const isInputFocused = activeElement && ['INPUT', 'TEXTAREA'].includes(activeElement.tagName);
        const inChat = chatRoomScreen?.classList.contains('active');
        const chatInputFocused = inChat && isInputFocused && chatRoomScreen.contains(activeElement);
        maxViewportHeight = Math.max(maxViewportHeight, currentHeight);
        const keyboardHeight = Math.round(maxViewportHeight - currentHeight);
        const keyboardOpen = keyboardHeight > 120;
        const follow = inChat && keyboardOpen && (chatInputFocused || phone.classList.contains('chat-keyboard-open'));
        const pinned = messageArea && messageArea.scrollHeight - messageArea.scrollTop - messageArea.clientHeight < 80;
        phone.classList.toggle('chat-keyboard-open', Boolean(follow));
        if (follow) {
            phone.style.setProperty('--chat-viewport-height', `${Math.round(currentHeight)}px`);
            phone.style.setProperty('--chat-viewport-top', `${Math.max(0, viewport.offsetTop || 0)}px`);
            if (window.scrollY) window.scrollTo(0, 0);
            if (pinned && previousHeight !== currentHeight) messageArea.scrollTop = messageArea.scrollHeight;
        } else {
            phone.style.removeProperty('--chat-viewport-height');
            phone.style.removeProperty('--chat-viewport-top');
        }
        previousHeight = currentHeight;
        clearTimeout(saveTimer);
        if (isInputFocused && keyboardOpen) {
            if (!isIOS) document.documentElement.style.setProperty('--panel-height', `${keyboardHeight}px`);
            saveTimer = setTimeout(() => {
                if (db.savedKeyboardHeight === keyboardHeight) return;
                db.savedKeyboardHeight = keyboardHeight;
                if (typeof saveData === 'function') Promise.resolve(saveData()).catch(() => {});
            }, 400);
        }
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    viewport.addEventListener('resize', schedule);
    viewport.addEventListener('scroll', schedule);
    document.addEventListener('focusin', schedule);
    document.addEventListener('focusout', schedule);
    window.addEventListener('orientationchange', () => {
        maxViewportHeight = Math.max(viewport.height, window.innerHeight);
        schedule();
    });
    window.refreshChatViewport = schedule;
    // Retain the existing iOS reset for editors outside the chat composer.
    if (isIOS) {
        const resetOutsideChat = e => {
            if (['INPUT', 'TEXTAREA'].includes(e.target.tagName) && !chatRoomScreen?.contains(e.target)) {
                setTimeout(() => {
                    window.scrollTo(0, 0);
                    document.body.scrollTop = 0;
                }, 50);
            }
        };
        document.addEventListener('focusin', resetOutsideChat);
        document.addEventListener('focusout', resetOutsideChat);
    }
}

// 底部导航栏逻辑
function setupBottomNavigation() {
    document.querySelectorAll('.bottom-nav .nav-item').forEach(item => {
        item.addEventListener('click', (e) => {
            const targetId = item.getAttribute('data-target');
            if (targetId) {
                // 切换屏幕
                switchScreen(targetId);
                
                // 更新所有底部导航栏的选中状态
                document.querySelectorAll('.bottom-nav .nav-item').forEach(nav => {
                    if (nav.getAttribute('data-target') === targetId) {
                        nav.classList.add('active');
                    } else {
                        nav.classList.remove('active');
                    }
                });
            }
        });
    });
}

function setupPhoneScreen() {
    document.body.addEventListener('keydown', activatePanelButton);
    const bubble = document.getElementById('burnout-bubble');
    if (bubble) {
        bubble.addEventListener('click', () => {
            document.getElementById('burnout-update-modal').classList.add('visible');
        });
    }
}

function setupFunctionPanelSwiper() {
    const panelArea = document.getElementById('panel-function-area');
    if (!panelArea) return;
    const oldSwiper = panelArea.querySelector('.function-swiper-container');
    const originalGrid = panelArea.querySelector('.expansion-grid');
    const source = oldSwiper || originalGrid;
    if (!source) return;

    const items = Array.from(source.querySelectorAll('.expansion-item'));
    if (items.length === 0) return;
    items.forEach((item, index) => {
        if (!item.hasAttribute('data-function-order')) item.dataset.functionOrder = String(index);
    });
    items.sort((a, b) => Number(a.dataset.functionOrder) - Number(b.dataset.functionOrder));

    const visibilitySignature = items.map(item => `${item.id}:${item.hidden ? 1 : 0}:${getComputedStyle(item).display}`).join('|');
    if (oldSwiper && panelArea.dataset.functionVisibilitySignature === visibilitySignature) return;
    const oldWrapper = oldSwiper?.querySelector('.function-swiper-wrapper');
    const previousPage = oldWrapper
        ? Math.round(oldWrapper.scrollLeft / Math.max(1, oldWrapper.clientWidth))
        : 0;

    // 创建新结构
    const swiperContainer = document.createElement('div');
    swiperContainer.className = 'function-swiper-container';
    
    const wrapper = document.createElement('div');
    wrapper.className = 'function-swiper-wrapper';

    const pagination = document.createElement('div');
    pagination.className = 'function-pagination';

    const itemsPerPage = 8;
    let slide, visibleCount = 0;
    const isVisible = item => !item.hidden && getComputedStyle(item).display !== 'none';
    const startSlide = () => {
        slide = document.createElement('div');
        slide.className = 'function-slide';
        wrapper.appendChild(slide);
        visibleCount = 0;
    };

    items.forEach((item, index) => {
        const visible = isVisible(item);
        const next = items[index + 1];
        const keepPatPatPairTogether = item.id === 'pat-pat-action' && next?.id === 'couple-space-action'
            && visible && isVisible(next) && visibleCount >= itemsPerPage - 1;
        if (!slide || visible && (visibleCount >= itemsPerPage || keepPatPatPairTogether)) startSlide();
        slide.appendChild(item);
        if (visible) visibleCount++;
    });

    if (!slide) startSlide();
    const pageCount = wrapper.children.length;
    for (let index = 0; index < pageCount; index++) {
        const dot = document.createElement('span');
        dot.className = `dot ${index === 0 ? 'active' : ''}`;
        pagination.appendChild(dot);
    }

    if (oldSwiper) oldSwiper.remove();
    if (originalGrid) originalGrid.remove();

    swiperContainer.appendChild(wrapper);
    // 只有多页时才显示 pagination
    if (pageCount > 1) {
        swiperContainer.appendChild(pagination);
    }
    
    panelArea.appendChild(swiperContainer);
    panelArea.dataset.functionVisibilitySignature = visibilitySignature;

    const updatePagination = () => {
        const width = wrapper.offsetWidth;
        if (width > 0) {
            const index = Math.round(wrapper.scrollLeft / width);
            const dots = pagination.querySelectorAll('.dot');
            dots.forEach((d, i) => d.classList.toggle('active', i === index));
        }
    };
    wrapper.addEventListener('scroll', updatePagination);
    wrapper.scrollLeft = Math.min(previousPage, pageCount - 1) * wrapper.clientWidth;
    updatePagination();
}
