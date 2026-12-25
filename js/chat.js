// --- 核心聊天逻辑 (js/chat.js) ---
// 此文件保留核心入口和胶水代码，具体功能已拆分至 js/modules/chat_*.js

// Remove a display snapshot only; source messages and status templates remain intact.
async function deleteStatusPanelSnapshot(chat, panel, snapshot) {
    if (chat.statusPanel !== panel) throw new Error('存档或状态栏已切换，请重新打开。');
    const history = panel.history || [], index = history.indexOf(snapshot);
    if (index < 0 && (history.length || panel.currentStatusHtml !== snapshot.html)) throw new Error('状态栏已更新，请重新打开。');
    const previous = { history: panel.history, html: panel.currentStatusHtml, raw: panel.currentStatusRaw };
    const archive = chat.archives?.find(item => item.id === chat.activeArchiveId);
    const previousArchivePanel = archive?.data?.statusPanel;
    const next = index < 0 ? [] : history.filter((_, i) => i !== index);
    panel.history = next;
    panel.currentStatusHtml = next[0]?.html || '';
    panel.currentStatusRaw = next[0]?.raw || '';
    try { await saveData(); }
    catch (error) {
        if (panel.history === next) {
            const added = next.filter(item => !history.includes(item));
            panel.history = added.length ? [...added, ...history] : previous.history;
            if (!added.length) { panel.currentStatusHtml = previous.html; panel.currentStatusRaw = previous.raw; }
            if (archive?.data && previousArchivePanel) archive.data.statusPanel = added.length ? structuredClone(panel) : previousArchivePanel;
        }
        throw error;
    }
}

// 全局函数：显示红包详情
window.showRedPacketDetails = function(message, chat) {
    const modal = document.getElementById('red-packet-details-modal');
    if (!modal) return;

    const amountElem = document.getElementById('red-packet-modal-amount');
    const infoElem = document.getElementById('red-packet-modal-info');
    const listElem = document.getElementById('red-packet-detail-list');

    // 设置金额
    let myAmount = 0;
    if (message.distributions && message.distributions['user_me']) {
        myAmount = message.distributions['user_me'];
    }
    amountElem.innerHTML = `${myAmount.toFixed(2)}<span>元</span>`;

    // 设置信息
    const totalCount = message.count || 1;
    const grabbedCount = message.distributions ? Object.keys(message.distributions).length : 0;
    infoElem.textContent = `共 ${totalCount} 个红包，已领取 ${grabbedCount}/${totalCount} 个`;

    // 渲染列表
    listElem.innerHTML = '';
    if (message.distributions) {
        // 找出运气王
        let maxAmount = 0;
        let luckyId = null;
        Object.entries(message.distributions).forEach(([id, amt]) => {
            if (amt > maxAmount) {
                maxAmount = amt;
                luckyId = id;
            }
        });

        Object.entries(message.distributions).forEach(([memId, amt]) => {
            let name = '未知成员';
            let avatar = 'https://i.postimg.cc/Y96LPskq/o-o-2.jpg';
            
            if (memId === 'user_me') {
                name = chat.me ? chat.me.nickname : '我';
                avatar = chat.me ? chat.me.avatar : 'https://i.postimg.cc/GtbTnxhP/o-o-1.jpg';
            } else {
                const member = chat.members ? chat.members.find(m => m.id === memId) : null;
                if (member) {
                    name = member.groupNickname;
                    avatar = member.avatar;
                }
            }
            
            const isLucky = memId === luckyId;
            const timeStr = new Date(message.timestamp).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'});

            const itemDiv = document.createElement('div');
            itemDiv.className = 'red-packet-detail-item';
            itemDiv.innerHTML = `
                <div class="red-packet-detail-user">
                    <img class="red-packet-detail-avatar">
                    <div class="red-packet-detail-name-time">
                        <span class="red-packet-detail-name"></span>
                        <span class="red-packet-detail-time">${timeStr}</span>
                    </div>
                </div>
                <div class="red-packet-detail-amount-box">
                    <span class="red-packet-detail-amount">${amt.toFixed(2)}元</span>
                    ${isLucky ? '<span class="red-packet-detail-luck"><svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><path d="M12 2L15.09 8.26L22 9.27L17 14.14L18.18 21.02L12 17.77L5.82 21.02L7 14.14L2 9.27L8.91 8.26L12 2Z"/></svg>运气王</span>' : ''}
                </div>
            `;
            itemDiv.querySelector('.red-packet-detail-avatar').src = safeDisplayImageUrl(avatar);
            itemDiv.querySelector('.red-packet-detail-name').textContent = name;
            listElem.appendChild(itemDiv);
        });
    }

    modal.classList.add('visible');
};

function readReportedChatCacheTokens(usage) {
    const count = value => {
        if (typeof value === 'string' && value.trim()) value = Number(value);
        return Number.isSafeInteger(value) && value >= 0 ? value : null;
    };
    const cached = count(usage?.prompt_tokens_details?.cached_tokens ?? usage?.input_tokens_details?.cached_tokens ?? usage?.cachedContentTokenCount);
    const input = count(usage?.prompt_tokens ?? usage?.input_tokens ?? usage?.promptTokenCount);
    return cached !== null && (input === null || cached <= input) ? cached : null;
}

function renderTokenUsagePanel(container, chat, chatType = 'private') {
    if (!container || !chat) return;
    const snapshot = typeof getChatTokenUsageSnapshot === 'function'
        ? globalThis.OAOContextInsights?.usageSnapshot(chat, chatType) ?? getChatTokenUsageSnapshot(chat.id, chatType)
        : null;
    const data = snapshot || { baseSystem: 0, cot: 0, worldBook: 0, charPersona: 0, userPersona: 0, memory: 0, vectorMemory: 0, history: 0, worldBookDetails: [], totalTokens: 0, floorCount: 0, source: '暂无数据' };
    container.replaceChildren();

    const formatTokens = value => Number(value || 0).toLocaleString();
    const worldBookDetails = Array.isArray(data.worldBookDetails)
        ? data.worldBookDetails.filter(item => item && (item.triggered !== false || item.preview))
        : [];

    const heading = document.createElement('div');
    heading.className = 'status-token-heading';
    const title = document.createElement('strong');
    title.textContent = '本轮 Token 消耗';
    const source = document.createElement('span');
    source.textContent = data.source || '本地估算';
    heading.append(title, source);

    const summary = document.createElement('div');
    summary.className = 'status-token-summary';
    const floor = document.createElement('span');
    floor.textContent = `当前聊天楼层 ${chat.history?.length || 0}`;
    const total = document.createElement('b');
    total.textContent = data.actual && !data.totalActual
        ? (data.inputOutputActual ? `输入+输出 ${formatTokens(data.totalTokens)} token` : '总量未返回')
        : `${data.totalActual ? '' : '约 '}${formatTokens(data.totalTokens ?? data.total ?? 0)} token`;
    summary.append(floor, total);

    const context = document.createElement('p');
    context.className = 'status-token-context';
    const inputLabel = data.promptActual ? 'API 返回输入' : '输入估算';
    const outputLabel = data.completionActual ? `API 返回输出 ${formatTokens(data.completionTokens)}` : 'API 输出未返回';
    context.textContent = `本轮上下文楼层 ${data.floorCount || 0} · ${inputLabel} ${formatTokens(data.promptTokens || 0)} · ${outputLabel}`;

    const note = document.createElement('p');
    note.className = 'status-token-note';
    note.textContent = data.actual
        ? '输入／输出总量优先使用 API usage；下方每项仍为本地文本估算。对账差额不是额外收费项目，可能来自分词器、服务端模板、图片或缓存口径；本站无法据此还原第三方账单。推理 Token 可能已包含在输出中，不再相加。'
        : data.preview ? '尚未发送；分类为本地预估。'
        : '当前未收到 API 输入／输出总量；下方分类为本地估算。';

    const list = document.createElement('div');
    list.className = 'status-token-list';
    const items = [
        ['提示词 / 系统基础（估算）', data.baseSystem],
        ['思维链指令（估算）', data.cot],
        ['角色人设（估算）', data.charPersona],
        ['用户人设（估算）', data.userPersona],
        ['记忆总结（估算）', data.memory],
        ['检索记忆（估算）', data.vectorMemory],
        ...(data.environment ? [['真实环境（估算）', data.environment]] : []),
        ...(data.mcp ? [['MCP 外部资料（估算）', data.mcp]] : []),
        ['世界书合计（估算）', data.worldBook],
        ['聊天记录（估算）', data.history]
    ];
    const appendRow = (name, value, valueText = formatTokens(value), extraClass = '') => {
        const row = document.createElement('div');
        row.className = `status-token-row${extraClass ? ` ${extraClass}` : ''}`;
        const label = document.createElement('span');
        label.textContent = name;
        const amount = document.createElement('b');
        amount.textContent = valueText;
        row.append(label, amount);
        list.appendChild(row);
    };
    items.forEach(([name, value]) => appendRow(name, value));
    appendRow('推理 Token（接口单列）', data.reasoningTokens,
        data.reasoningActual ? formatTokens(data.reasoningTokens) : '接口未单独返回');
    if (!data.preview) {
        appendRow('缓存命中（计入输入）', data.cachedPromptTokens,
            data.cachedPromptTokens == null ? '未知' : formatTokens(data.cachedPromptTokens));
    }
    appendRow('本轮输出（API 返回）', data.completionTokens, data.completionActual ? formatTokens(data.completionTokens) : '接口未返回');

    if (worldBookDetails.length) {
        const worldBookSection = document.createElement('div');
        worldBookSection.className = 'status-token-worldbook';
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'status-token-worldbook-toggle';
        toggle.setAttribute('aria-expanded', 'false');
        const toggleLabel = document.createElement('span');
        toggleLabel.className = 'status-token-worldbook-label';
        toggleLabel.textContent = `世界书（${worldBookDetails.length} 本） · 展开`;
        const toggleIcon = document.createElement('span');
        toggleIcon.className = 'status-token-worldbook-chevron';
        toggleIcon.setAttribute('aria-hidden', 'true');
        toggleIcon.textContent = '▸';
        toggle.append(toggleLabel, toggleIcon);
        const details = document.createElement('div');
        details.className = 'status-token-worldbook-details';
        details.hidden = true;
        details.id = `status-token-worldbook-details-${Date.now()}`;
        toggle.setAttribute('aria-controls', details.id);
        worldBookDetails.forEach(item => {
            const row = document.createElement('div');
            row.className = 'status-token-worldbook-row';
            const name = document.createElement('span');
            name.textContent = item.name || '未命名世界书';
            const included = document.createElement('span');
            included.textContent = item.preview ? '预估包含' : '当时绑定';
            const amount = document.createElement('b');
            amount.textContent = `约 ${formatTokens(item.tokenEstimate)} token`;
            row.append(name, included, amount);
            details.appendChild(row);
        });
        toggle.addEventListener('click', () => {
            details.hidden = !details.hidden;
            toggle.setAttribute('aria-expanded', String(!details.hidden));
            toggleLabel.textContent = `世界书（${worldBookDetails.length} 本） · ${details.hidden ? '展开' : '收起'}`;
            toggleIcon.textContent = details.hidden ? '▸' : '▾';
        });
        worldBookSection.append(toggle, details);
        list.appendChild(worldBookSection);
    }

    if (data.promptActual) {
        const estimatedInput = items.reduce((sum, [, value]) => sum + Number(value || 0), 0);
        const difference = Number(data.promptTokens || 0) - estimatedInput;
        if (difference !== 0) {
            const name = difference < 0 ? '分类估算高于 API 返回输入' : 'API 返回输入高于分类估算';
            appendRow(name, difference, `${formatTokens(Math.abs(difference))} token`, 'status-token-difference');
        }
    }
    container.append(heading, summary, context);
    globalThis.OAOContextInsights?.appendUsage(container, data);
    container.append(note, list);
}

function cacheChatRoomElements() {
    // 重新获取 DOM 元素，因为它们可能是动态注入的
    chatRoomScreen = document.getElementById('chat-room-screen');
    chatExpansionPanel = document.getElementById('chat-expansion-panel');
    panelFunctionArea = document.getElementById('panel-function-area');
    panelStickerArea = document.getElementById('panel-sticker-area');
    messageArea = document.getElementById('message-area');
    chatRoomHeaderDefault = document.getElementById('chat-room-header-default');
    chatRoomHeaderSelect = document.getElementById('chat-room-header-select');
    multiSelectBar = document.getElementById('multi-select-bar');
    multiSelectTitle = document.getElementById('multi-select-title');
    selectCount = document.getElementById('select-count');
    deleteSelectedBtn = document.getElementById('delete-selected-btn');
    chatRoomTitle = document.getElementById('chat-room-title');
    chatRoomStatusText = document.getElementById('chat-room-status-text');
    typingIndicator = document.getElementById('typing-indicator');
    messageInput = document.getElementById('message-input');
    getReplyBtn = document.getElementById('get-reply-btn');
    regenerateBtn = document.getElementById('regenerate-btn');
}

function setupChatRoom() {
    cacheChatRoomElements();
    window.UvUPatPat?.setupAction?.();

    const memoryJournalBtn = document.getElementById('memory-journal-btn');
    const deleteHistoryBtn = document.getElementById('delete-history-btn');
    const captureBtn = document.getElementById('capture-btn');
    const toggleExpansionBtn = document.getElementById('toggle-expansion-btn');
    const charStatusBtn = document.getElementById('char-status-btn');
    const statusOverlay = document.getElementById('char-status-overlay');
    const closeStatusBtn = document.getElementById('close-status-panel-btn');
    const statusContent = document.getElementById('char-status-content');

    if (charStatusBtn) {
        charStatusBtn.addEventListener('click', () => {
            const char = db.characters.find(c => c.id === currentChatId);
            if (!char || !char.statusPanel) return;
            const openedPanel = char.statusPanel, openedArchive = char.activeArchiveId;

            statusContent.innerHTML = ''; // Clear previous content

            // Prepare data: combine history and current if needed
            let slidesData = [];
            if (char.statusPanel.history && char.statusPanel.history.length > 0) {
                // history is [newest, older, oldest...]
                // We want to display newest last (on the right), so history is on the left
                slidesData = [...char.statusPanel.history].reverse();
            } else if (char.statusPanel.currentStatusHtml) {
                slidesData = [{ html: char.statusPanel.currentStatusHtml, timestamp: Date.now() }];
            }

            const flipShell = document.createElement('div');
            flipShell.className = 'status-flip-shell';
            const flipCard = document.createElement('div');
            flipCard.className = 'status-flip-card';
            const front = document.createElement('div');
            front.className = 'status-flip-face status-flip-front';
            const back = document.createElement('div');
            back.className = 'status-flip-face status-flip-back';
            back.inert = true;
            back.setAttribute('aria-hidden', 'true');
            const frontToggle = document.createElement('button');
            frontToggle.type = 'button';
            frontToggle.className = 'status-token-toggle';
            frontToggle.dataset.tokenFlip = 'true';
            frontToggle.textContent = 'T';
            frontToggle.setAttribute('aria-label', '查看本轮 Token 消耗');
            const frontActions = document.createElement('div');
            frontActions.className = 'status-panel-actions';
            frontActions.appendChild(frontToggle);
            const deleteStatus = document.createElement('button');
            deleteStatus.type = 'button';
            deleteStatus.className = 'status-token-toggle status-delete-toggle';
            deleteStatus.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M3 6h18M9 6V4h6v2M5 6l1 14h12l1-14M10 10v6M14 10v6"/></svg>';
            deleteStatus.setAttribute('aria-label', '删除当前这张状态栏');
            deleteStatus.title = '删除当前状态栏快照，保留原聊天和模板';
            frontActions.appendChild(deleteStatus);
            const tokenPanel = document.createElement('div');
            tokenPanel.className = 'status-token-panel';
            back.appendChild(tokenPanel);
            renderTokenUsagePanel(tokenPanel, char, 'private');
            flipCard.append(front, back);
            flipShell.appendChild(flipCard);
            statusContent.appendChild(flipShell);
            // Controls live outside both scrolling faces and the transformed card.
            statusContent.appendChild(frontActions);

            if (slidesData.length === 0) {
                const empty = document.createElement('p');
                empty.className = 'status-empty-message';
                empty.textContent = '暂无状态信息';
                deleteStatus.disabled = true;
                front.appendChild(empty);
                statusOverlay.classList.add('visible');
                return;
            }

            // Build Swiper Structure
            const swiper = document.createElement('div');
            swiper.className = 'status-swiper';
            deleteStatus.addEventListener('click', async () => {
                if (currentChatId !== char.id || char.activeArchiveId !== openedArchive || char.statusPanel !== openedPanel) return showToast('聊天或存档已切换，请重新打开状态栏。');
                const index = swiper.offsetWidth ? Math.round(swiper.scrollLeft / swiper.offsetWidth) : slidesData.length - 1;
                const snapshot = slidesData[index];
                if (!snapshot || !confirm('删除当前这张状态栏？仅删除显示快照，原聊天、状态栏模板和 Token 记录保留。')) return;
                deleteStatus.disabled = true;
                try {
                    await deleteStatusPanelSnapshot(char, openedPanel, snapshot);
                    if (currentChatId === char.id && char.activeArchiveId === openedArchive && char.statusPanel === openedPanel) charStatusBtn.click();
                    showToast('已删除当前状态栏');
                } catch (error) { showToast('删除失败：' + error.message); deleteStatus.disabled = false; }
            });

            // Helper function for Lazy Loading
            const loadSlideContent = (index) => {
                if (index < 0 || index >= slidesData.length) return;
                const slide = swiper.children[index];
                if (!slide) return;
                const slideInner = slide.querySelector('.status-slide-inner');
                if (slideInner.hasChildNodes()) return; // Already loaded

                const item = slidesData[index];
                const htmlContent = item.html;
                const iframe = document.createElement('iframe');
                iframe.setAttribute('sandbox', 'allow-scripts');
                iframe.setAttribute('referrerpolicy', 'no-referrer');
                iframe.title = '角色状态';
                iframe.style.cssText = "width: 100%; height: 100%; min-height: 0; border: none; background: transparent; display: block;";
                const processed = processTemplate(htmlContent, char);
                // Authored scripts/styles still work inside the status document;
                // model captures and old saved HTML cannot read the parent app.
                const isDocument = /<!doctype\s+html|<html\b/i.test(processed);
                const theme = getComputedStyle(slideInner);
                const base = '<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:transparent}body{font-family:' +
                    theme.fontFamily.replace(/</g, '') + ';color:' + theme.color + ';font-size:' + theme.fontSize + '}</style>';
                iframe.srcdoc = isDocument ? processed : base + processed;
                slideInner.appendChild(iframe);
            };

            // Create empty slides first
            slidesData.forEach((item, index) => {
                const slide = document.createElement('div');
                slide.className = 'status-slide';
                
                const slideInner = document.createElement('div');
                slideInner.className = 'status-slide-inner';
                // Content will be loaded lazily
                
                slide.appendChild(slideInner);
                swiper.appendChild(slide);
            });

            // Indicator
            const indicator = document.createElement('div');
            indicator.className = 'status-indicator';
            indicator.textContent = `${slidesData.length} / ${slidesData.length}`;

            front.appendChild(swiper);
            front.appendChild(indicator);

            // Initial Load: Load the last slide (newest) and previous ones
            const lastIndex = slidesData.length - 1;
            loadSlideContent(lastIndex);
            if (lastIndex > 0) loadSlideContent(lastIndex - 1);
            if (lastIndex > 1) loadSlideContent(lastIndex - 2);

            // Scroll to the end (newest) initially
            setTimeout(() => {
                swiper.style.scrollBehavior = 'auto';
                swiper.scrollLeft = swiper.scrollWidth;
                setTimeout(() => {
                    swiper.style.scrollBehavior = 'smooth';
                }, 50);
            }, 0);

            // Scroll Listener for Indicator & Lazy Loading
            swiper.addEventListener('scroll', () => {
                const width = swiper.offsetWidth;
                if (width > 0) {
                    const currentIndex = Math.round(swiper.scrollLeft / width);
                    indicator.textContent = `${currentIndex + 1} / ${slidesData.length}`;
                    
                    // Lazy load adjacent slides (current +/- 2)
                    for (let i = currentIndex - 2; i <= currentIndex + 2; i++) {
                        loadSlideContent(i);
                    }
                }
            });

            statusOverlay.classList.add('visible');
        });
    }

    if (closeStatusBtn) {
        closeStatusBtn.addEventListener('click', () => {
            statusOverlay.classList.remove('visible');
        });
    }
    
    if (statusOverlay) {
        statusOverlay.addEventListener('click', (e) => {
            if (e.target === statusOverlay) {
                statusOverlay.classList.remove('visible');
            }
        });
    }

    // 状态栏交互事件委托
    if (statusContent) {
        statusContent.addEventListener('click', (e) => {
            const tokenToggle = e.target.closest('[data-token-flip]');
            if (tokenToggle) {
                const card = statusContent.querySelector('.status-flip-card');
                if (card) {
                    const flipped = card.classList.toggle('is-flipped');
                    const front = card.querySelector('.status-flip-front');
                    const back = card.querySelector('.status-flip-back');
                    front.inert = flipped; back.inert = !flipped;
                    front.setAttribute('aria-hidden', String(flipped));
                    back.setAttribute('aria-hidden', String(!flipped));
                    tokenToggle.textContent = flipped ? '↩' : 'T';
                    tokenToggle.setAttribute('aria-label', flipped ? '返回状态栏' : '查看本轮 Token 消耗');
                    tokenToggle.setAttribute('aria-pressed', String(flipped));
                }
                return;
            }
            const target = e.target.closest('[data-send-msg]');
            if (target) {
                const msg = target.dataset.sendMsg;
                if (msg) {
                    const input = document.getElementById('message-input');
                    if (input) {
                        input.value = msg;
                        document.getElementById('send-message-btn').click();
                        // 关闭状态栏面板
                        statusOverlay.classList.remove('visible');
                    }
                }
            }
        });
    }

    window.refreshCurrentTokenUsagePanel = () => {
        const panel = document.querySelector('#char-status-content .status-token-panel');
        const chat = currentChatType === 'private' ? db.characters.find(c => c.id === currentChatId) : null;
        if (panel && chat) renderTokenUsagePanel(panel, chat, 'private');
    };

    if (toggleExpansionBtn) {
        toggleExpansionBtn.addEventListener('click', () => {
            if (chatExpansionPanel.classList.contains('visible') && panelFunctionArea.style.display !== 'none') {
                showPanel('none');
            } else {
                showPanel('function');
            }
        });
    }

    if (memoryJournalBtn) {
        memoryJournalBtn.addEventListener('click', () => {
            renderJournalList();
            switchScreen('memory-journal-screen');
            showPanel('none'); 
        });
    }

    if (deleteHistoryBtn) {
        deleteHistoryBtn.addEventListener('click', () => {
            openDeleteChunkModal();
            showPanel('none'); 
        });
    }

    if (captureBtn) {
        captureBtn.addEventListener('click', () => {
            enterMultiSelectMode(null, 'capture');
            showPanel('none');
        });
    }

    const shopBtn = document.getElementById('shop-btn');
    if (shopBtn) {
        shopBtn.addEventListener('click', () => {
            if (typeof openShopScreen === 'function') {
                openShopScreen();
                showPanel('none');
            } else {
                showToast('商城模块未加载');
            }
        });
    }

    const videoCallBtn = document.getElementById('video-call-btn');
    if (videoCallBtn) {
        videoCallBtn.addEventListener('click', () => {
            if (window.VideoCallModule) {
                window.VideoCallModule.showCallTypeModal();
                showPanel('none');
            } else {
                showToast('视频通话模块未加载');
            }
        });
    }

    const charGalleryManageBtn = document.getElementById('char-gallery-manage-btn');
    if (charGalleryManageBtn) {
        charGalleryManageBtn.addEventListener('click', () => {
            if (typeof openGalleryManager === 'function') {
                openGalleryManager();
                showPanel('none');
            } else {
                showToast('相册功能未加载');
            }
        });
    }

    const redPacketBtn = document.getElementById('red-packet-btn');
    if (redPacketBtn) {
        redPacketBtn.addEventListener('click', () => {
            if (currentChatType !== 'group') {
                showToast('红包功能仅限群聊使用');
                return;
            }
            document.getElementById('send-red-packet-form').reset();
            document.getElementById('send-red-packet-modal').classList.add('visible');
            showPanel('none');
        });
    }

    const closeRedPacketDetailsBtn = document.getElementById('close-red-packet-details-btn');
    if (closeRedPacketDetailsBtn) {
        closeRedPacketDetailsBtn.addEventListener('click', () => {
            document.getElementById('red-packet-details-modal').classList.remove('visible');
        });
    }

    document.getElementById('send-message-btn').addEventListener('click', sendMessage);
    document.getElementById('send-message-btn').addEventListener('touchend', (e) => {
        e.preventDefault();
        sendMessage();
        setTimeout(() => {
            messageInput.focus();
        }, 50);
    });
    messageInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter' && !e.isComposing && !isGenerating) sendMessage();
    });

    // 监听输入框聚焦事件：自动收起底部面板，避免与键盘冲突
    messageInput.addEventListener('focus', () => {
        if (chatExpansionPanel.classList.contains('visible')) {
            // 立即禁用动画，防止键盘弹出时面板被顶起
            chatExpansionPanel.classList.add('no-transition');
            showPanel('none');
            // 恢复动画属性
            setTimeout(() => {
                chatExpansionPanel.classList.remove('no-transition');
            }, 100);
        }
    });

    getReplyBtn.addEventListener('click', handleAiReplyButton);

    const replyStopHitArea = document.getElementById('reply-stop-hit-area');
    // Keep the keyboard and draft focus in place when tapping Stop.
    replyStopHitArea.addEventListener('pointerdown', event => event.preventDefault());
    replyStopHitArea.addEventListener('click', () => stopAiReply(replyStopRequest));
    regenerateBtn.addEventListener('click', handleRegenerate);
    
    setupMessageThinkingViewer(messageArea);
    messageArea.addEventListener('click', (e) => {
        if (isDebugMode && !isInMultiSelectMode) {
            const messageWrapper = e.target.closest('.message-wrapper');
            if (messageWrapper) {
                startDebugEdit(messageWrapper.dataset.id);
                return; 
            }
        }

        if (chatExpansionPanel.classList.contains('visible')) {
            showPanel('none');
            return;
        }

        if (e.target && e.target.id === 'load-more-btn') {
            loadMoreMessages();
        } else if (isInMultiSelectMode) {
            const messageWrapper = e.target.closest('.message-wrapper');
            if (messageWrapper) {
                toggleMessageSelection(messageWrapper.dataset.id);
            }
        } else {
            const voiceBubble = e.target.closest('.voice-bubble');
            if (voiceBubble) {
                const transcript = voiceBubble.closest('.message-wrapper').querySelector('.voice-transcript');
                if (transcript) {
                    transcript.classList.toggle('active');
                }
                if (voiceBubble.dataset.voiceText && typeof MiniMaxTTS !== 'undefined') {
                    MiniMaxTTS.play(voiceBubble, voiceBubble.dataset.voiceText);
                }
            }
            
            const bilingualBubble = e.target.closest('.bilingual-bubble');
            if (bilingualBubble) {
                const translationText = bilingualBubble.closest('.message-wrapper').querySelector('.translation-text');
                if (translationText) {
                    translationText.classList.toggle('active');
                }
            }

            const pvCard = e.target.closest('.pv-card');
            if (pvCard) {
                const imageOverlay = pvCard.querySelector('.pv-card-image-overlay');
                const footer = pvCard.querySelector('.pv-card-footer');
                imageOverlay.classList.toggle('hidden');
                footer.classList.toggle('hidden');
            }
            const giftCard = e.target.closest('.gift-card');
            if (giftCard) {
                const description = giftCard.closest('.message-wrapper').querySelector('.gift-card-description');
                if (description) {
                    description.classList.toggle('active');
                }
            }
            const transferCard = e.target.closest('.transfer-card.received-transfer');
            if (transferCard && currentChatType === 'private') {
                const messageWrapper = transferCard.closest('.message-wrapper');
                const messageId = messageWrapper.dataset.id;
                const character = db.characters.find(c => c.id === currentChatId);
                const message = character.history.find(m => m.id === messageId);
                if (message && message.transferStatus === 'pending') {
                    handleReceivedTransferClick(messageId);
                }
            }
        }
    });
    
    messageArea.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        if (e.target.id === 'load-more-btn') return;
        const messageWrapper = e.target.closest('.message-wrapper');
        if (!messageWrapper) return;
        handleMessageLongPress(messageWrapper, e.clientX, e.clientY);
    });
    setupMessageReplyGestures(messageArea);
    globalThis.UvUScene?.setup();
    setupMessageRangeShortcut();
    
    const messageEditForm = document.getElementById('message-edit-form');
    if(messageEditForm) {
        messageEditForm.addEventListener('submit', (e) => {
            e.preventDefault();
            saveMessageEdit();
        });
    }

    const cancelEditModalBtn = document.getElementById('cancel-edit-modal-btn');
    if(cancelEditModalBtn) {
        cancelEditModalBtn.addEventListener('click', cancelMessageEdit);
    }

    const hideTimestampBtn = document.getElementById('hide-timestamp-btn');
    if (hideTimestampBtn) {
        hideTimestampBtn.addEventListener('click', () => {
            if (!editingMessageId) return;
            
            const chat = (currentChatType === 'private') ? db.characters.find(c => c.id === currentChatId) : db.groups.find(g => g.id === currentChatId);
            const messageIndex = chat.history.findIndex(m => m.id === editingMessageId);
            
            let targetTime;
            if (messageIndex > 0) {
                const prevMsg = chat.history[messageIndex - 1];
                targetTime = prevMsg.timestamp + 60000; 
            } else {
                targetTime = Date.now(); 
            }
            
            const date = new Date(targetTime);
            const Y = date.getFullYear();
            const M = String(date.getMonth() + 1).padStart(2, '0');
            const D = String(date.getDate()).padStart(2, '0');
            const h = String(date.getHours()).padStart(2, '0');
            const m = String(date.getMinutes()).padStart(2, '0');
            
            const timestampInput = document.getElementById('message-edit-timestamp');
            if (timestampInput) {
                timestampInput.value = `${Y}-${M}-${D}T${h}:${m}`;
            }
        });
    }

    document.getElementById('cancel-multi-select-btn').addEventListener('click', exitMultiSelectMode);
    document.getElementById('delete-selected-btn').addEventListener('click', deleteSelectedMessages);
    document.getElementById('share-selected-btn').addEventListener('click', shareSelectedMessages);
    document.getElementById('capture-selected-btn').addEventListener('click', generateCapture);
    document.getElementById('generate-capture-btn').addEventListener('click', generateCapture);
    document.getElementById('close-capture-modal-btn').addEventListener('click', () => {
        document.getElementById('capture-result-modal').classList.remove('visible');
    });
    document.getElementById('cancel-reply-btn').addEventListener('click', cancelQuoteReply);
}

function openChatRoom(chatId, type, { preview = false } = {}) {
    // A direct navigation can bypass the notification handler. Ask before
    // touching the current chat, quote, history or unread state.
    if (typeof closeCharacterMemosForSwitch === 'function' && document.getElementById('character-memos-dialog')) {
        const targets = type === 'private' ? db.characters : db.groups;
        if (!targets?.some(item => item.id === chatId) || !closeCharacterMemosForSwitch()) return false;
    }
    if (!preview && type === 'private' && typeof checkRelationshipRecovery === 'function') {
        const target = db.characters.find(c => c.id === chatId);
        checkRelationshipRecovery(target).catch(() => {});
    }
    if (typeof window.clearStickerSuggestions === 'function') window.clearStickerSuggestions();
    const chat = (type === 'private') ? db.characters.find(c => c.id === chatId) : db.groups.find(g => g.id === chatId);
    if (!chat) return;

    if (currentChatId !== chatId || currentChatType !== type) {
        const previous = currentChatType === 'private' && db.characters.find(item => item.id === currentChatId);
        const previousGroup = currentChatType === 'group' && db.groups.find(item => item.id === currentChatId);
        const previousChat = previous || previousGroup;
        if (!preview && previousChat) globalThis.UvUVisualMemory?.invalidateArchive(previousChat.id, previousChat.activeArchiveId)
            .catch(error => console.warn('视觉记忆会话语境失效处理失败:', error.message));
        if (previous) globalThis.UvUScene?.abort(previous);
        globalThis.UvUScene?.close();
    }
    currentChatId = chatId;
    currentChatType = type;
    window.UvUPatPat?.setActionVisibility?.();
    window.UvUCoupleSpace?.setActionVisibility?.();
    globalThis.UvUScene?.refresh();
    cancelQuoteReply();

    // 迁移旧的私聊数据 (仅群聊)
    const needsMigration = !preview && type === 'group' && chat.privateSessions && typeof migratePrivateSessionsToHistory === 'function';
    const openingMutation = (needsMigration || (!preview && chat.unreadCount > 0))
        ? beginChatMutation(chat, type, [], ['privateSessions', 'unreadCount']) : null;
    let openingChanged = false;
    if (needsMigration) {
        migratePrivateSessionsToHistory(chat);
        openingChanged = true;
    }

    if (!preview && chat.unreadCount > 0) {
        chat.unreadCount = 0;
        openingChanged = true;
        renderChatList(); 
    }
    if (openingChanged) void saveChatMutation(openingMutation, '聊天状态未保存，已恢复，请重新进入');
    exitMultiSelectMode();
    cancelMessageEdit();
    chatRoomTitle.textContent = (type === 'private') ? chat.remarkName : chat.name;
    const subtitle = document.getElementById('chat-room-subtitle');
    if (type === 'private') {
        subtitle.style.display = (chat.showStatus !== false) ? 'flex' : 'none';
        chatRoomStatusText.textContent = chat.status || '在线';
    } else {
        subtitle.style.display = 'none';
    }
    getReplyBtn.style.display = 'inline-flex';
    chatRoomScreen.style.backgroundImage = chat.chatBg ? `url(${chat.chatBg})` : 'none';
    refreshChatGenerationUI();
    currentPage = 1;
    chatRoomScreen.className = chatRoomScreen.className.replace(/\bchat-active-[^ ]+\b/g, '');
    chatRoomScreen.classList.add(`chat-active-${chatId}`);
    
    const avatarRadius = chat.avatarRadius !== undefined ? chat.avatarRadius : 50;
    document.documentElement.style.setProperty('--chat-avatar-radius', `${avatarRadius}%`);

    if (chat.bubbleBlurEnabled === false) {
        chatRoomScreen.classList.add('disable-blur');
    } else {
        chatRoomScreen.classList.remove('disable-blur');
    }

    if (chat.showTimestamp) {
        chatRoomScreen.classList.add('show-timestamp');
    } else {
        chatRoomScreen.classList.remove('show-timestamp');
    }
    chatRoomScreen.classList.remove('timestamp-side');

    chatRoomScreen.classList.remove('timestamp-style-bubble', 'timestamp-style-avatar');
    chatRoomScreen.classList.add(`timestamp-style-${chat.timestampStyle || 'bubble'}`);

    const header = document.getElementById('chat-room-header-default');
    if (chat.titleLayout === 'center') {
        header.classList.add('title-centered');
    } else {
        header.classList.remove('title-centered');
    }

    const journalBtnLabel = document.querySelector('#memory-journal-btn .expansion-item-name');
    if (journalBtnLabel) {
        journalBtnLabel.textContent = (type === 'group') ? '总结' : '日记';
    }

    const starBtn = document.getElementById('char-status-btn');
    if (starBtn) {
        if (type === 'private' && chat.statusPanel && chat.statusPanel.enabled) {
            starBtn.style.display = 'flex';
        } else {
            starBtn.style.display = 'none';
        }
    }

    const redPacketBtn = document.getElementById('red-packet-btn');
    if (redPacketBtn) {
        redPacketBtn.style.display = (type === 'group') ? 'flex' : 'none';
    }

    const peekBtn = document.getElementById('peek-btn');
    if (peekBtn) {
        if (type === 'private') {
            peekBtn.style.display = 'flex';
            peekBtn.classList.remove('has-unread');
            const badge = document.getElementById('gossip-badge');
            if (badge) badge.style.display = 'none';
        } else {
            // 群聊
            if (chat.allowGossip) {
                peekBtn.style.display = 'flex';
                // 检查未读
                const hasUnread = Object.values(gossipUnreadMap || {}).some(count => count > 0);
                const badge = document.getElementById('gossip-badge');
                if (hasUnread) {
                    peekBtn.classList.add('has-unread');
                    if (badge) badge.style.display = 'block';
                } else {
                    peekBtn.classList.remove('has-unread');
                    if (badge) badge.style.display = 'none';
                }
            } else {
                peekBtn.style.display = 'none';
            }
        }
    }

    updateCustomBubbleStyle(chatId, chat.customBubbleCss, chat.useCustomBubbleCss);
    renderMessages(false, true);
    if (!preview && typeof scheduleAutoMemory === 'function') scheduleAutoMemory(chatId, type);
    switchScreen('chat-room-screen');
    
    requestAnimationFrame(() => {
        void document.body.offsetHeight; 
    });
}

async function sendMessage() {
    const text = messageInput.value.trim();
    if (!text || isGenerating) return;
    const chat = (currentChatType === 'private') ? db.characters.find(c => c.id === currentChatId) : db.groups.find(g => g.id === currentChatId);

    if (!chat) return;
    if (typeof relationshipCanSend === 'function' && !relationshipCanSend(chat, currentChatType)) return;
    const quoteInfo = currentQuoteInfo?.chatId === currentChatId && currentQuoteInfo.chatType === currentChatType &&
        currentQuoteInfo.archiveId === chat.activeArchiveId ? currentQuoteInfo : null;
    messageInput.value = '';
    messageInput.dispatchEvent(new Event('input', { bubbles: true }));
    if (!chat.history) chat.history = [];
    const mutation = beginChatMutation(chat, currentChatType, [], ['lastUserMessageTimestamp', 'name']);
    const sendTarget = captureChatSendTarget();

    if (db.apiSettings && db.apiSettings.timePerceptionEnabled) {
        const now = new Date();
        const lastMessageTime = chat.lastUserMessageTimestamp;
        if (lastMessageTime) {
            const timeGap = now.getTime() - lastMessageTime;
            const thirtyMinutes = 30 * 60 * 1000; 

            if (timeGap > thirtyMinutes) {
                const displayContent = `[system-display:距离上次聊天已经过去 ${formatTimeGap(timeGap)}]`;
                const visualMessage = {
                    id: `msg_visual_timesense_${Date.now()}`,
                    role: 'system',
                    content: displayContent,
                    parts: [],
                    timestamp: now.getTime() - 2 
                };

                if (currentChatType === 'group') {
                    visualMessage.senderId = 'user_me';
                }

                chat.history.push(visualMessage);
                addMessageBubble(visualMessage, currentChatId, currentChatType);
            }
        }
        chat.lastUserMessageTimestamp = now.getTime();
    }

    let messageContent;
    const systemRegex = /\[system:.*?\]|\[system-display:.*?\]/;
    const inviteRegex = /\[.*?邀请.*?加入群聊\]/;
    const renameRegex = /\[(.*?)修改群名为“(.*?)”\]/;
    const shopOrderRegex = /\[.*?为你下单的商品：.*?\]/;
    const myName = (currentChatType === 'private') ? chat.myName : chat.me.nickname;

    if (currentChatType === 'group' && renameRegex.test(text)) {
        const match = text.match(renameRegex);
        chat.name = match[2];
        chatRoomTitle.textContent = chat.name;
        messageContent = `[${chat.me.nickname}修改群名为“${chat.name}”]`;
    } else if (systemRegex.test(text) || inviteRegex.test(text) || shopOrderRegex.test(text)) {
        messageContent = text;
    } else {
        let userText = text;
        messageContent = `[${myName}的消息：${userText}]`;
    }

    const message = {
        id: `msg_${Date.now()}`,
        role: 'user',
        content: messageContent,
        parts: [{type: 'text', text: messageContent}],
        timestamp: Date.now()
    };

    if (quoteInfo) {
        message.quote = {
            messageId: quoteInfo.id,
            senderId: quoteInfo.senderId,
            senderName: quoteInfo.senderName,
            content: quoteInfo.content,
            timestamp: quoteInfo.timestamp
        };
        if (quoteInfo.segmentId) message.quote.segmentId = quoteInfo.segmentId;
    }

    if (currentChatType === 'group') {
        message.senderId = 'user_me';
    }
    chat.history.push(message);
    if (typeof prepareRelationshipMessage === 'function') prepareRelationshipMessage(chat, message, currentChatType);
    if (typeof scheduleAutoMemory === 'function') scheduleAutoMemory(chat.id, currentChatType);
    addMessageBubble(message, currentChatId, currentChatType);
    // 在异步保存前清空本次引用，避免保存期间新选中的引用被旧发送操作取消。
    if (currentQuoteInfo === quoteInfo || !quoteInfo) cancelQuoteReply();
    triggerHapticFeedback('success');

    if (chat.history.length > 0 && chat.history.length % 300 === 0) {
        promptForBackupIfNeeded('history_milestone');
    }

    if (!await saveChatMutation(mutation, '发送未保存，已恢复消息和草稿')) {
        if (isChatTargetVisible(sendTarget)) {
            if (!messageInput.value) {
                messageInput.value = text;
                messageInput.dispatchEvent(new Event('input', { bubbles: true }));
                if (quoteInfo && !currentQuoteInfo) {
                    currentQuoteInfo = quoteInfo;
                    if (typeof startQuoteReply === 'function') startQuoteReply(quoteInfo.id);
                }
            }
            chatRoomTitle.textContent = mutation.type === 'private' ? chat.remarkName : chat.name;
        }
        return;
    }
    if (mutation.type === 'private' && text.startsWith('[') && text.includes('下单了：')) {
        globalThis.UvULife?.recordOrders(chat, [message], sendTarget.archiveId);
    }
    renderChatList();

}

// 备份提示
function promptForBackupIfNeeded(triggerType) {
    if (triggerType === 'history_milestone') {
        showToast('uwu提醒您：记得备份噢');
    }
}
