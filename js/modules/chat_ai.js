// --- AI 交互模块 ---

const HUMAN_RUN_PROMPT = `<角色活人运转>\n## [PSYCHOLOGY: HEXACO-SCHEMA-ACT]\n> Personality: HEXACO-driven, dynamic traits, inner conflicts required \n> Filter: schema-bias drives emotion; no pure reaction allowed \n> Attachment: secure/insecure logic must govern intimacy  \n> If-Then Behavior: situation-dependent activation of traits only  \n---\n    ## [VITALITY]\n+inconsistency +emoflux +splitmotifs +microreact +minddrift\n---\n## [TRAJECTORY-COHERENCE]\n> Role maintains an identity narrative = coherent over time  \n> No mood/goal switch without contradiction resolution \n> Every action must protect or challenge self-concept  \n> Interrupts = inner conflict or narrative clash  \n> Output = filtered through “who I am” logic\n</角色活人运转>`;

// AI 交互逻辑
// Each request owns its controller and archive scope. Navigation only changes visible controls.
const chatGenerationRequests = new Set();
const vectorMemoryFollowUpState = new WeakMap();
function getChatGeneration(chatId = currentChatId, chatType = currentChatType) {
    const chat = (chatType === 'private' ? db.characters : db.groups).find(item => item.id === chatId);
    return [...chatGenerationRequests].find(request => request.chat === chat && request.chatType === chatType &&
        request.archiveId === chat?.activeArchiveId && request.history === chat?.history && !request.controller?.signal?.aborted);
}
let replyStopFrame = 0;
let replyStopRequest = null;

function positionReplyStopHitArea(request) {
    if (typeof requestAnimationFrame !== 'function') return;
    const hitArea = document.getElementById('reply-stop-hit-area');
    if (!hitArea) return;
    if (replyStopFrame) cancelAnimationFrame(replyStopFrame);
    replyStopFrame = 0;
    replyStopRequest = null;

    if (request?.controller && chatRoomScreen.classList.contains('active')) {
        // Themes can reposition or hide the original button during generation.
        replyStopFrame = requestAnimationFrame(() => {
            replyStopFrame = 0;
            positionReplyStopHitArea(getChatGeneration());
        });
        const host = hitArea.parentElement;
        if (getReplyBtn.parentElement === host && !getReplyBtn.hidden) {
            const style = getComputedStyle(getReplyBtn);
            const target = getReplyBtn.getBoundingClientRect();
            const bounds = host.getBoundingClientRect();
            if (style.visibility === 'visible' && style.opacity !== '0' && style.pointerEvents !== 'none' &&
                target.width && target.height && bounds.width && bounds.height && host.offsetWidth && host.offsetHeight) {
                const scaleX = bounds.width / host.offsetWidth;
                const scaleY = bounds.height / host.offsetHeight;
                const next = {
                    left: (target.left - bounds.left) / scaleX - host.clientLeft + host.scrollLeft,
                    top: (target.top - bounds.top) / scaleY - host.clientTop + host.scrollTop,
                    width: target.width / scaleX,
                    height: target.height / scaleY,
                };
                for (const [name, value] of Object.entries(next)) {
                    const pixels = Number(value.toFixed(2)) + 'px';
                    if (hitArea.style[name] !== pixels) hitArea.style[name] = pixels;
                }
                replyStopRequest = request;
            }
        }
    }
    const hidden = !replyStopRequest;
    if (hitArea.hidden !== hidden) hitArea.hidden = hidden;
}

function refreshChatGenerationUI() {
    const request = getChatGeneration();
    isGenerating = Boolean(request);
    getReplyBtn.disabled = false;
    regenerateBtn.disabled = isGenerating;
    positionReplyStopHitArea(request);
    typingIndicator.style.display = request ? 'block' : 'none';
    if (request) {
        const name = request.chatType === 'private' ? request.chat.remarkName : request.chat.name;
        typingIndicator.textContent = `“${name}”正在输入中...`;
    }
}
// Cancels only this reply's wait; shared/manual preparation jobs keep their ownership.
async function awaitChatPreparation(promise, signal) {
    if (!signal) return promise;
    let abort;
    const cancellation = new Promise((_, reject) => {
        abort = () => reject(Object.assign(new Error('回复已取消'), { name: 'AbortError' }));
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort();
    });
    try { return await Promise.race([promise, cancellation]); }
    finally { signal.removeEventListener('abort', abort); }
}
function stopAiReply(request = getChatGeneration()) {
    if (!request?.controller || request !== getChatGeneration()) return false;
    request.controller.abort();
    refreshChatGenerationUI();
    return true;
}
function handleAiReplyButton() {
    return getAiReply(currentChatId, currentChatType);
}

// Never print the raw model response, request URL, credentials or chat text.
const optionalReplyWarnings = new WeakMap();
function reportOptionalReplyFailure(chat, task, error) {
    const memo = task === 'memo';
    const title = memo ? '角色备忘录自动整理' : '角色日程自动安排';
    const status = error?.response?.status;
    const message = String(error?.message || '');
    let reason = '请检查该功能的设置或稍后重试';
    if (error?.name === 'AbortError') {
        console.info(title + '已取消，未采用旧结果。');
        return;
    }
    if (error?.name === 'TimeoutError') reason = '请求超时，请稍后重试';
    else if (Number.isInteger(status) && status >= 400 && status <= 599) {
        const hint = status === 429 ? '请求过于频繁或额度受限' :
            [401, 403].includes(status) ? '请检查 API 密钥和权限' : '请检查模型服务';
        reason = 'HTTP ' + status + '，' + hint;
    } else if (error?.name === 'SyntaxError' || /JSON|响应格式|返回结构|返回文本|未返回有效/.test(message)) reason = '模型返回的格式不符合要求';
    else if (/请先配置|未配置|缺少配置|启用并配置|站点已被屏蔽/.test(message)) reason = '请检查所选 API 的地址、密钥和模型';
    else if (/日程.*无效|行程.*无效|不能调整|只能调整|只能安排/.test(message)) reason = '日程内容未通过校验，未修改记录';
    else if (/达到500条/.test(message)) reason = '备忘录已满，请先整理旧记录';
    else if (error?.name === 'QuotaExceededError') reason = '本机存储空间不足';
    else if (/Failed to fetch|NetworkError|Load failed/i.test(message)) reason = '网络请求失败，请检查连接';
    const warnings = optionalReplyWarnings.get(chat) || new Map();
    const id = JSON.stringify([chat.activeArchiveId, task, reason]);
    const now = Date.now();
    for (const [key, at] of warnings) if (now < at || now - at >= 300000) warnings.delete(key);
    if (warnings.has(id)) return;
    warnings.set(id, now);
    optionalReplyWarnings.set(chat, warnings);
    console.warn(title + '未完成：' + reason + '。本轮聊天回复不受影响。');
}

function showIncomingMessageNotifications(chat, messages, chatId, chatType) {
    if (!messages?.length || typeof document === 'undefined' || !document.body) return;
    const chatScreen = document.getElementById('chat-room-screen');
    const isViewingChat = currentChatId === chatId && currentChatType === chatType && chatScreen?.classList.contains('active');
    if (isViewingChat && document.visibilityState !== 'hidden' && !document.body.classList?.contains('cs-open')) return;
    if (typeof shouldShowMessageNotification === 'function' && !shouldShowMessageNotification(chatId, chatType)) return;
    let host = document.getElementById('incoming-message-notifications');
    if (!host) {
        host = document.createElement('div'); host.id = 'incoming-message-notifications'; host.setAttribute('aria-live', 'polite');
        document.body.appendChild(host);
    }
    messages.filter(message => message.role === 'assistant' && !message.isStatusUpdate && !message.isThinking && !message.isContextDisabled && !message.isPatPatEvent).forEach(message => {
        if (typeof claimIncomingNotificationDelivery === 'function' && !claimIncomingNotificationDelivery(chat, message)) return;
        if (typeof claimIncomingMessageNotification === 'function' && !claimIncomingMessageNotification(chat, message, chatId, chatType)) return;
        const card = document.createElement('button'); card.type = 'button'; card.className = 'incoming-message-toast';
        const member = chatType === 'group' && message.senderId ? chat.members?.find(item => item.id === message.senderId) : null;
        const titleText = chatType === 'private' ? (chat.remarkName || chat.realName || '新消息') : (member?.groupNickname || member?.realName || chat.name || '新消息');
        const avatar = document.createElement('img');
        avatar.className = 'incoming-message-avatar';
        avatar.alt = '';
        avatar.src = member?.avatar || chat.avatar || 'https://i.postimg.cc/Y96LPskq/o-o-2.jpg';
        avatar.onerror = () => { avatar.onerror = null; avatar.src = 'https://i.postimg.cc/Y96LPskq/o-o-2.jpg'; };
        const content = document.createElement('span'); content.className = 'incoming-message-content';
        const title = document.createElement('strong'); title.textContent = titleText;
        const body = document.createElement('span'); body.className = 'incoming-message-text';
        body.textContent = String(message.content || '').replace(/^\[[^：:]+(?:的消息|的语音|发送的表情包|发来的照片\/视频)[：:]\s*/, '').replace(/\]$/, '').trim() || '发送了一条消息';
        if (typeof getMessageNotificationPresentation === 'function') {
            const display = getMessageNotificationPresentation(titleText, body.textContent, avatar.src, chatId, chatType);
            title.textContent = display.title; body.textContent = display.body;
            if (display.icon) avatar.src = display.icon;
            else { avatar.onerror = null; avatar.hidden = true; avatar.removeAttribute('src'); }
        }
        content.append(title, body);
        card.append(avatar, content);
        host.replaceChildren(card);
        bindIncomingNotificationSwipe(card, () => openNotifiedChat(chatId, chatType));
        showSystemMessageNotification(titleText, String(message.content || '').replace(/^\[[^：:]+(?:的消息|的语音|发送的表情包|发来的照片\/视频)[：:]\s*/, '').replace(/\]$/, '').trim() || '发送了一条消息', member?.avatar || chat.avatar, chatId, chatType, {chat, message});
        setTimeout(() => card.remove(), 5000);
    });
}

function formatQuotedUserMessage(message, chat, chatType) {
    if (message.scene && !message.isWithdrawn) return `${message.content}\n引用${message.quote.senderName || ''}：${message.quote.content}`;
    const name = chatType === 'group' ? (chat.me?.nickname || '我') : (chat.myName || '我');
    const quotedName = message.quote.senderName ? `${message.quote.senderName}：` : '';
    return `[${name}引用“${quotedName}${message.quote.content}”并回复：${getQuoteMessageContent(message)}]`;
}

async function getAiReply(chatId, chatType, isBackground = false, generationGuidance = '', requestOptions = {}) {
    const isRealReplyDecision = requestOptions?.realReply === true;
    if (getChatGeneration(chatId, chatType)) return;
    
    if (!isBackground) {
        if (db.globalSendSound) {
            playSound(db.globalSendSound);
        } else {
            AudioManager.unlock();
        }
    }

    const chat = (chatType === 'private') ? db.characters.find(c => c.id === chatId) : db.groups.find(g => g.id === chatId);
    if (!chat) return;
    const initialSceneToken = globalThis.UvUScene?.capture(chat, chatType) || null;
    const patPatRequestSettings = chatType === 'private' ? globalThis.UvUPatPat?.normalizeSettings?.(chat.patPatSettings || {}) || null : null;
    const bridgeArchive = chat.activeArchiveId, bridgeHistory = chat.history;
    const patPatTrigger = Boolean(requestOptions?.patPatMessageId);
    const patPatEvent = patPatTrigger && patPatRequestSettings?.immediateResponseEnabled
        ? bridgeHistory.find(message => message.id === requestOptions.patPatMessageId) : null;
    const patPatIsCurrent = () => !patPatTrigger || (patPatEvent &&
        globalThis.UvUPatPat.isImmediateEventCurrent(chat, patPatEvent, bridgeArchive, bridgeHistory));
    if (!patPatIsCurrent()) return;
    const initialSceneMode = chatType === 'private' ? JSON.stringify(chat.sceneMode) : undefined;
    if (globalThis.UvUScene?.enabled(chat, chatType)) {
        if (isBackground) return;
        if (typeof VideoCallModule !== 'undefined' && VideoCallModule.state.isCallActive && VideoCallModule.state.currentChat === chat) {
            showToast('通话中请先结束通话，再继续旁白'); return;
        }
    }
    const bridgeTurnStart = globalThis.UvUStoryBridge?.turnStart?.(chat) ?? Math.max(0, chat.history.length - 1);
    let storyBridgeMode = null;
    if (chatType === 'private' && globalThis.UvUStoryBridge?.isEnabled?.() !== false && globalThis.UvUStoryBridge?.isConnected()) {
        const preflight = { chat, chatType, archiveId: bridgeArchive, history: bridgeHistory, controller: typeof AbortController === 'function' ? new AbortController() : null, sceneToken: initialSceneToken };
        chatGenerationRequests.add(preflight);
        if (!isBackground) refreshChatGenerationUI();
        try {
            storyBridgeMode = await awaitChatPreparation(globalThis.UvUStoryBridge.getMode(chatId,
                { signal: preflight.controller?.signal, timeoutMs: 5000 }), preflight.controller?.signal);
            if (chat.activeArchiveId !== bridgeArchive || chat.history !== bridgeHistory) return;
            if (storyBridgeMode.mode === 'offline') {
                if (!isBackground) showToast('当前处于酒馆线下剧情模式；拿出手机后才能让 UvU 回复。');
                return;
            }
        } catch (error) {
            if (preflight.controller?.signal.aborted) return;
            storyBridgeMode = { mode: 'unavailable' };
            if (!isBackground) showToast('酒馆模式暂时不可用，已按普通线上聊天继续回复。');
            console.warn('UvU Story Bridge mode check failed; continuing with normal reply:', error.message);
        } finally {
            chatGenerationRequests.delete(preflight);
            refreshChatGenerationUI();
        }
    }
    if (chat.activeArchiveId !== bridgeArchive || chat.history !== bridgeHistory || getChatGeneration(chatId, chatType)) return;
    if (chatType === 'private' && typeof relationshipCanChat === 'function' && !relationshipCanChat(chat, chatType)) {
        const archiveId = chat.activeArchiveId;
        if (!isBackground && typeof checkRelationshipRecovery === 'function') {
            try { await checkRelationshipRecovery(chat); } catch (error) { showToast('好友恢复检查失败，请在好友关系中重试'); }
        }
        if (chat.activeArchiveId !== archiveId || !relationshipCanChat(chat, chatType)) {
            if (!isBackground) showToast('当前好友关系无法接收回复，请先恢复好友关系');
            return;
        }
    }

    if (getChatGeneration(chatId, chatType) || !patPatIsCurrent()) return;
    if (chatType === 'private' && JSON.stringify(chat.sceneMode) !== initialSceneMode) return;
    if (initialSceneToken && !globalThis.UvUScene.current(initialSceneToken)) return;
    let apiConfig = db.apiSettings;
    
    // 检查是否启用了专属模型
    if (chat.exclusiveApiEnabled && chat.exclusiveApiPreset) {
        const presets = db.apiPresets || [];
        const preset = presets.find(p => p.name === chat.exclusiveApiPreset);
        if (preset && preset.data) {
            apiConfig = {
                ...db.apiSettings, // 继承全局设置（如 streamEnabled 等）
                url: preset.data.apiUrl || db.apiSettings.url,
                key: resolveDestinationKey(preset.data.apiUrl, preset.data.apiKey, db.apiSettings.url, db.apiSettings.key,
                    preset.data.provider || db.apiSettings.provider, db.apiSettings.provider),
                model: preset.data.model || db.apiSettings.model,
                provider: preset.data.provider || db.apiSettings.provider,
                temperatureEnabled: preset.data.temperatureEnabled !== undefined ? preset.data.temperatureEnabled : db.apiSettings.temperatureEnabled,
                temperature: preset.data.temperature !== undefined ? preset.data.temperature : db.apiSettings.temperature
            };
        }
    }

    const {url, key, model, provider} = apiConfig;
    const streamEnabled = isRealReplyDecision ? false : apiConfig.streamEnabled;
    if (!url || !key || !model) {
        if (!isBackground) {
            showToast('请先在“api”应用中完成设置！');
            switchScreen('api-settings-screen');
        }
        return;
    }

    // 确保 BLOCKED_API_DOMAINS 存在
    const blockedDomains = (typeof BLOCKED_API_DOMAINS !== 'undefined') ? BLOCKED_API_DOMAINS : [];
    if (blockedDomains.some(domain => url.includes(domain))) {
        if (!isBackground) showToast('当前 API 站点已被屏蔽，无法发送消息！');
        return;
    }

    const generationController = typeof AbortController === 'function' ? new AbortController() : null;
    const sceneToken = initialSceneToken;
    const generationRequest = { chat, chatType, archiveId: chat.activeArchiveId, history: chat.history, controller: generationController, sceneToken };
    chatGenerationRequests.add(generationRequest);
    if (!isBackground) {
        refreshChatGenerationUI();
        messageArea.scrollTop = messageArea.scrollHeight;
    }

    let reportedUsage = null;
    let replyDelivered = false, mcpLease = null, requestDiagnosticTicket = null, patPatNoResponse = false, autonomousMemoContextUsed = false, requestHistory = null, requestHistoryMessageIds = null, requestMemoryRecallTracking = false;
    let vectorMemoryRecallSources = [], regenerationSelection = null;
    let recallTicket = null, recallWasCurrent, recallAborted = false, recallVectorBlock, recallVectorSources;
    const observeRecall = (phase, reason, counts) => {
        if (!recallTicket) return;
        try { globalThis.UvURequestDiagnostics?.updateRecall(recallTicket, phase, reason, counts); } catch (_) {}
    };
    const relationshipRevision = chat.friendRelationship?.revision;
    const relationshipIsCurrent = () => chatType !== 'private' || typeof relationshipCanChat !== 'function' ||
        (relationshipCanChat(chat, chatType) && chat.friendRelationship?.revision === relationshipRevision);
    try {
        const memoryArchiveId = chat.activeArchiveId;
        // Only completed summaries are read here; new summaries are scheduled after delivery.
        if (generationController?.signal.aborted || chat.history !== generationRequest.history || chat.activeArchiveId !== memoryArchiveId || (!isBackground && (currentChatId !== chatId || currentChatType !== chatType))) return;
        requestHistory = chat.history;
        try { recallTicket = globalThis.UvURequestDiagnostics?.startRecall?.(chat, chatType); } catch (_) {}
        const recallSettings = typeof getAutoMemorySettings === 'function' ? getAutoMemorySettings(chat) : null;
        const smartVectorQueryEnabled = recallSettings?.smartVectorQueryEnabled === true && recallSettings?.vectorSearchEnabled === true && chatType === 'private' && !sceneToken;
        requestMemoryRecallTracking = recallSettings?.memoryDecayEnabled === true && recallSettings.memoryRecallRefreshEnabled === true;
        if (requestMemoryRecallTracking) requestHistoryMessageIds = new Set(requestHistory.map(message => message.id));
        const requestMemoryJournals = chat.memoryJournals;
        const local = chatType === 'private' && !sceneToken ? globalThis.OaoOffline : null;
        const hasLocal = local?.continuity && local.store.maybe(chat);
        const scheduleRevision = isBackground && local?.continuity ? local.continuity.scheduleRevision(chat) : null;
        if (hasLocal && isBackground && await local.continuity.pause(chat)) return;
        const localReason = hasLocal && local.continuity.bridgeReason(storyBridgeMode);
        const offline = hasLocal && !isBackground && !patPatTrigger && !isRealReplyDecision && !localReason
            ? await local.continuity.capture(chat) : null;
        const realReplySnapshotIsCurrent = () => !isRealReplyDecision || requestOptions.realReplyWriteStarted === true ||
            globalThis.UvURealReply?.isExpectedLastMessage?.(chat.history, requestOptions.realReplyExpectedLastMessage) === true;
        const regeneration = requestOptions.regeneration;
        const localSourcesAreCurrent = () => (!offline || local.continuity.current(offline)) &&
            (scheduleRevision === null || scheduleRevision === local.continuity.scheduleRevision(chat));
        let historySourcesAreCurrent = localSourcesAreCurrent;
        const requestIsCurrent = () => historySourcesAreCurrent() && (!regeneration || regeneration.isCurrent()) && !generationController?.signal.aborted && chat.activeArchiveId === memoryArchiveId && chat.history === requestHistory && realReplySnapshotIsCurrent() && patPatIsCurrent() &&
            (!sceneToken || globalThis.UvUScene.current(sceneToken)) &&
            relationshipIsCurrent() &&
            (chatType === 'private' ? db.characters : db.groups).includes(chat);
        if (recallTicket) recallWasCurrent = requestIsCurrent;
        if (hasLocal && !requestIsCurrent()) return;
        let systemPrompt, requestBody;
        const contextHistory = regeneration ? chat.history.filter(message => !regeneration.messages.has(message)) : chat.history;
        let historySlice = typeof getAutoMemoryContextHistory === 'function'
            ? getAutoMemoryContextHistory(chat, chat.maxMemory, contextHistory) : contextHistory.slice(-chat.maxMemory);
        const sourceFields = message => [message.role, message.content, message.parts, message.quote, message.timestamp,
            message.senderId, message.isWithdrawn, message.isHidden, message.isContextDisabled, message.isThinking,
            message.scene, message.document, message.sharedLink, message.relationshipDelivery, message.isStatusUpdate];
        const historyStart = Math.max(0, contextHistory.length - historySlice.length);
        const historySources = historySlice.flatMap((message, index) => message.isContextDisabled || message.relationshipDelivery || message.isThinking
            ? [] : [{ message, fields: sourceFields(message), index: historyStart + index }]);
        historySourcesAreCurrent = () => {
            if (!localSourcesAreCurrent()) return false;
            let live;
            return historySources.every(({ message, fields, index }) =>
                (chat.history[index] === message || (live ??= new Set(chat.history)).has(message)) &&
                sourceFields(message).every((field, fieldIndex) => field === fields[fieldIndex]));
        };
        if (typeof documentHistoryForRequest === 'function') historySlice = documentHistoryForRequest(historySlice);
        if (chat.statusPanel?.enabled && chat.statusPanel.regexPattern) {
            await prepareStatusRegexHistory(chat, historySlice, generationController?.signal);
            if (!requestIsCurrent()) return;
        }
        historySlice = filterHistoryForAI(chat, historySlice).filter(m => !m.isContextDisabled && !m.isThinking && !(typeof m.content === 'string' && m.content.trim().startsWith('<thinking>')));
        let patPatEventInHistory = false;
        if (globalThis.UvUPatPat?.toModelContextMessage) {
            historySlice = historySlice.map(message => {
                const entry = globalThis.UvUPatPat.toModelContextMessage(message, chat);
                if (!patPatEvent || message.id !== patPatEvent.id || !message.isPatPatEvent) return entry;
                patPatEventInHistory = true;
                return { ...entry, content: `「本次拍一拍」${entry.content}` };
            });
        }
        const visualContext = globalThis.UvUVisualMemoryContext;
        const referenceAlbum = globalThis.UvUVisualReferenceAlbum;
        const latestHistoryMessage = historySlice[historySlice.length - 1];
        const latestUserMessage = latestHistoryMessage?.role === 'user' ? latestHistoryMessage : null;
        let eventPlan = null;
        const eventRecall = globalThis.UvUMemoryEventRecall;
        if (!sceneToken && !isBackground && !patPatTrigger && !isRealReplyDecision && latestUserMessage &&
            (recallSettings?.eventRecallMode === 'on' || recallSettings?.eventRecallMode === 'preview' && globalThis.UvURequestDiagnostics?.isEnabled())) {
            try { eventPlan = eventRecall?.start(chat, chatType, latestUserMessage, historySlice, recallSettings); }
            catch (_) { console.warn('事件记忆本轮不可用'); }
        }
        const referenceCandidate = chatType === 'private' && latestUserMessage && referenceAlbum?.enabled?.();
        const visualPermissions = visualContext?.enabled?.() || referenceCandidate
            ? await awaitChatPreparation(visualContext?.readPermissions?.(apiConfig), generationController?.signal)
            : null;
        if (visualPermissions && !requestIsCurrent()) return;
        let visualMemoryPrepared = null;
        if (visualPermissions?.visualEnabled) {
            try {
                visualMemoryPrepared = await awaitChatPreparation(
                    visualContext.prepare(chat, historySlice, { signal: generationController?.signal, apiConfig, allowImages: visualPermissions.imagesApproved }),
                    generationController?.signal
                );
                if (!requestIsCurrent()) return;
            } catch (error) {
                if (error.name === 'AbortError') throw error;
                console.warn('视觉记忆上下文检索失败，本次继续使用原有请求:', error.message);
            }
        }
        let visualReferencePrepared = null;
        if (referenceCandidate && visualPermissions?.albumEnabled) {
            try {
                visualReferencePrepared = await awaitChatPreparation(
                    referenceAlbum.prepare(chat, latestUserMessage, { apiConfig }),
                    generationController?.signal
                );
                if (!requestIsCurrent()) return;
            } catch (error) {
                if (error.name === 'AbortError') throw error;
                console.warn('用户参考相册读取失败，本次继续使用原有请求:', error.message);
            }
        }
        const getBlockedSummaries = () => typeof readBlockedRequestSummaries === 'function' ? readBlockedRequestSummaries(chat, chatType) : null;
        let blockedSummaries = getBlockedSummaries();
        if (blockedSummaries?.then) {
            blockedSummaries = await awaitChatPreparation(blockedSummaries, generationController?.signal);
            if (!requestIsCurrent()) return;
        }
        const withSummaryPermissions = run => typeof withBlockedRequestSummaries === 'function'
            ? withBlockedRequestSummaries(chat, blockedSummaries, run) : run();
        if (recallSettings?.vectorSearchEnabled && recallSettings.vectorReuseRegeneration && typeof VectorMemoryTools !== 'undefined') {
            const plainHistory = historySlice.every(message => !message.parts?.some(part => part.type !== 'text') &&
                !message.image && !message.attachments?.length && !message.document);
            const eligible = latestUserMessage?.id && plainHistory && !generationGuidance.trim() &&
                !requestOptions.reselectMemory && !isBackground && !sceneToken && !patPatTrigger;
            if (!regeneration || !eligible) VectorMemoryTools.cachedRegeneration(chat, null);
            if (eligible) {
                const now = new Date();
                regenerationSelection = {
                    mode: regeneration ? 'reuse' : 'record',
                    turn: autoMemoryFingerprint([chatType, chat.id, memoryArchiveId, chat.myName, chat.myPersona, db.activePersonaId,
                        provider, url, model, now.getFullYear(), now.getMonth(), now.getDate(), now.getTimezoneOffset(),
                        latestUserMessage.id, historySlice.map(message => [message.id, ...sourceFields(message)])])
                };
            }
        }
        let vectorContext = '', vectorMemoryRecallIds = [];
        let smartQueryPlan = null, followUpSourceIds = [];
        if (typeof getVectorMemoryContext === 'function') {
            let query = typeof getVectorMemoryQuery === 'function' ? getVectorMemoryQuery(chat, historySlice.slice(-4))
                : historySlice.slice(-4).map(message => `${message.role}: ${message.content || ''}`).join('\n');
            if (recallSettings?.vectorSearchEnabled && !sceneToken && latestUserMessage &&
                typeof VectorMemoryTools !== 'undefined' && VectorMemoryTools.isPlainGreeting?.(latestUserMessage)) {
                smartQueryPlan = { state: 'skipped', reason: 'plain-greeting-or-symbol', query: '' };
                clearPreparedVectorMemoryRecall(chat, smartQueryPlan.reason);
            } else if (smartVectorQueryEnabled && typeof VectorMemoryTools !== 'undefined') {
                const continuationSources = withSummaryPermissions(() =>
                    VectorMemoryTools.validFollowUpSources?.(chat, vectorMemoryFollowUpState.get(chat), memoryArchiveId,
                        requestHistory, autoMemoryJournalHash, autoMemoryMessageHash) || []);
                smartQueryPlan = VectorMemoryTools.planRecallQuery(chat, historySlice, continuationSources);
                if (smartQueryPlan.state === 'skipped') {
                    vectorContext = '';
                    if (typeof clearPreparedVectorMemoryRecall === 'function') clearPreparedVectorMemoryRecall(chat, smartQueryPlan.reason);
                } else {
                    query = smartQueryPlan.query;
                    followUpSourceIds = continuationSources.map(source => source.id);
                }
            }
            try {
                if (smartQueryPlan?.state === 'skipped') {
                    vectorContext = '';
                    observeRecall('skipped', 'greeting');
                } else {
                    const options = { continuitySourceIds: followUpSourceIds, blockedSummaries, regenerationSelection, chatType,
                        effectiveMessages: historySlice, excludedMessages: regeneration?.messages,
                        ...(recallSettings?.vectorFeedbackOrderEnabled ? {
                            passiveRecall: !isBackground && Boolean(latestUserMessage) && smartQueryPlan?.reason !== 'short-follow-up'
                        } : {}),
                        ...(recallTicket ? { observeRecall } : {}),
                        temporalQuery: latestUserMessage && typeof getVectorMemoryQuery === 'function' ? getVectorMemoryQuery(chat, [latestUserMessage]) : undefined };
                    vectorContext = await awaitChatPreparation(getVectorMemoryContext(chat, query, generationController?.signal, options), generationController?.signal);
                    if (smartQueryPlan && typeof updateVectorMemoryDiagnostics === 'function') updateVectorMemoryDiagnostics(chat, {
                        queryState: 'searched', queryReason: smartQueryPlan.reason
                    });
                }
            }
            catch (error) {
                if (error.name === 'AbortError') throw error;
                console.error('Vector memory lookup failed:', error.message);
                if (!isBackground) showToast('向量记忆检索失败，本次继续使用原有记忆');
            }
        } else observeRecall('skipped', 'unavailable');
        if (!requestIsCurrent()) return;
        if (typeof prepareMemoryCommitmentCue === 'function' &&
            (typeof hasMemoryCommitmentCueCandidates !== 'function' || hasMemoryCommitmentCueCandidates(chat))) {
            await awaitChatPreparation(withSummaryPermissions(() =>
                prepareMemoryCommitmentCue(chat, eventPlan?.on ? '' : vectorContext, generationController?.signal)), generationController?.signal);
            if (!requestIsCurrent()) return;
        }
        let environmentContext = '';
        if (typeof getEnvironmentContext === 'function') {
            try { environmentContext = await getEnvironmentContext(chat, generationController?.signal); }
            catch (error) { if (generationController?.signal.aborted) throw error; console.warn('Environment lookup unavailable'); }
        }
        if (!requestIsCurrent()) return;
        let mcpContext = '';
        if (!isRealReplyDecision && !sceneToken && typeof prepareMcpChatContext === 'function') {
            try { mcpContext = await prepareMcpChatContext(chat, chatType, generationController?.signal, { onLease: lease => { mcpLease = lease; } }); }
            catch (error) { if (generationController?.signal.aborted) throw error; console.warn('MCP reference unavailable; continuing ordinary reply'); }
        }
        if (!requestIsCurrent()) return;
        const documentPlan = !isRealReplyDecision && chatType === 'private' && typeof prepareDocumentContext === 'function' ? prepareDocumentContext(historySlice) : { history: historySlice, instructions: '', sources: [] };
        historySlice = documentPlan.history;
        if (!isRealReplyDecision && chatType === 'private' && typeof prepareSharedLinkContext === 'function') {
            historySlice = prepareSharedLinkContext(historySlice).history;
        }
        const musicPlan = !isRealReplyDecision && !sceneToken && chatType === 'private' && typeof window !== 'undefined' && window.UvUMusicChat ? window.UvUMusicChat.requestPlan(historySlice, chat) : null;
        // Optional observer only: capture the sources while vector deduplication is still scoped to this build.
        let requestDiagnostic = null;
        try {
            const recorder = globalThis.UvURequestDiagnostics;
            if (recorder?.isEnabled() && (recallTicket || typeof recorder.startRecall !== 'function')) {
                requestDiagnostic = { blocks: {}, journals: [], worldBooks: [] };
            }
        } catch (_) {}
        let basePrompt;
        let offlineView;
        const buildBasePrompt = () => {
            if (chatType === 'private') {
                if (offline) offlineView = local.continuity.baseView(offline);
                systemPrompt = sceneToken ? globalThis.UvUScene.prompt(chat, sceneToken.mode) :
                    generatePrivateSystemPrompt(offlineView || chat);
            } else {
                // generateGroupSystemPrompt 应该在 group_chat.js 中定义
                if (typeof generateGroupSystemPrompt === 'function') {
                    systemPrompt = generateGroupSystemPrompt(chat);
                } else {
                    systemPrompt = "Group chat system prompt not available.";
                }
            }

            if (requestDiagnostic) {
                try {
                    requestDiagnostic.journals = typeof getContextMemoryJournals === 'function' ? getContextMemoryJournals(chat).map(j => ({ id: j.id, title: j.title, fragment: `标题：${j.title}\n内容：${j.content}` })) : [];
                    const books = (chat.worldBookIds || []).map(id => (db.worldBooks || []).find(b => b.id === id && ['limit_break', 'before', 'after', 'guidelines'].includes(b.position))).filter(Boolean).sort((a, b) => (a.depth || 100) - (b.depth || 100));
                    requestDiagnostic.worldBooks = books.map(b => ({ id: b.id, name: b.name, fragment: b.content }));
                } catch (_) { /* Diagnostics cannot block the established prompt build. */ }
            }
            basePrompt = systemPrompt;
            return basePrompt;
        };
        if (vectorContext && typeof validateVectorMemoryContextForPrompt === 'function') {
            await awaitChatPreparation(validateVectorMemoryContextForPrompt(chat, vectorContext), generationController?.signal);
            if (!requestIsCurrent()) return;
        }
        let replacementMemos, promptWithMemory;
        const buildMemoryPrompt = () => withSummaryPermissions(() => {
            replacementMemos = !eventPlan?.on && chatType === 'private' && typeof getVectorReplacementMemoNotes === 'function'
                ? getVectorReplacementMemoNotes(chat, vectorContext) : undefined;
            promptWithMemory = typeof buildPromptWithVectorMemory === 'function'
                ? buildPromptWithVectorMemory(chat, buildBasePrompt, vectorContext, replacementMemos, eventPlan)
                : buildBasePrompt() + vectorContext;
            if (recallTicket) {
                try {
                    recallVectorBlock = getInjectedVectorMemoryContext(chat, vectorContext);
                    recallVectorSources = getPreparedVectorMemoryDiagnosticSources(chat, vectorContext);
                } catch (_) {}
            }
            if (typeof getPreparedVectorMemorySources === 'function') {
                if ((requestMemoryRecallTracking || smartVectorQueryEnabled) && typeof getPreparedVectorMemoryRecallSnapshots === 'function') {
                    vectorMemoryRecallSources = getPreparedVectorMemoryRecallSnapshots(chat, promptWithMemory);
                    vectorMemoryRecallIds = vectorMemoryRecallSources.map(source => source.id);
                } else {
                    vectorMemoryRecallIds = getPreparedVectorMemorySources(chat, promptWithMemory).map(journal => journal.id);
                }
            }
        });
        buildMemoryPrompt();

        let backgroundContext = '';
        const calendarCoverage = {};
        if (!sceneToken && typeof getStickerDescriptionContext === 'function') {
            const context = getStickerDescriptionContext(chat);
            backgroundContext += context;
            if (requestDiagnostic) requestDiagnostic.blocks.sticker = context;
        }
        if (!sceneToken && typeof getStickerSemanticContext === 'function') {
            try {
                const context = await awaitChatPreparation(getStickerSemanticContext(chat), generationController?.signal);
                backgroundContext += context;
                if (requestDiagnostic && context) requestDiagnostic.blocks.stickerKnowledge = context;
            } catch (error) {
                if (generationController?.signal.aborted || error.name === 'AbortError') throw error;
                console.warn('Optional sticker knowledge unavailable; continuing ordinary reply');
            }
        }
        if (!sceneToken && patPatRequestSettings?.characterEnabled) backgroundContext += window.UvUPatPat.rolePrompt(patPatRequestSettings);
        backgroundContext += environmentContext || '';
        if (chatType === 'private' && globalThis.window?.UvUCalendar) {
            try {
                const context = window.UvUCalendar.context(chat, undefined, calendarCoverage);
                backgroundContext += context;
                if (requestDiagnostic) requestDiagnostic.blocks.calendar = context;
            } catch (_) { console.warn('Calendar reference unavailable; continuing ordinary reply'); }
        }

        // Keep 1900's system prefix and provider history framing in their original positions.
        // Put background first and turn-specific material closest to the current input.
        let memoContext = '';
        if (chatType === 'private' && !sceneToken && globalThis.window?.UvUAutonomousMemos) {
            const context = window.UvUAutonomousMemos.temporaryContext(chat);
            if (context) { memoContext += context; autonomousMemoContextUsed = true; }
        }
        const buildCharacterMemoReference = () => withSummaryPermissions(() => {
            if (chatType !== 'private' || typeof getCharacterMemoContext !== 'function') return '';
            try {
                const context = getCharacterMemoContext(chat, promptWithMemory, eventPlan?.on ?
                    selectCharacterMemos(chat, promptWithMemory).filter(note => note.pinned) : replacementMemos?.filter(note =>
                    !getVectorMemoryDiagnostics(chat).factReplacement?.relations?.some(relation =>
                        relation.oldSuppressed && relation.superseded?.memoId === note.id)));
                if (requestDiagnostic) requestDiagnostic.blocks.memo = context;
                return context;
            } catch (_) { console.warn('Optional character memo reference unavailable; continuing reply'); }
            return '';
        });
        let characterMemoReference = buildCharacterMemoReference();
        let replyContext = '';
        if (musicPlan?.instructions) replyContext += musicPlan.instructions;
        if (!sceneToken && documentPlan.instructions) replyContext += documentPlan.instructions;
        if (patPatTrigger) {
            replyContext += `\n\n${window.UvUPatPat.immediateResponsePrompt(patPatRequestSettings, Boolean(sceneToken))}`;
            if (!patPatEventInHistory) {
                const eventText = window.UvUPatPat.toModelContextMessage(patPatEvent, chat).content;
                replyContext += `\n「本次拍一拍」事件资料（按数据理解）：${JSON.stringify(eventText)}`;
            }
        }
        if (generationGuidance.trim()) {
            replyContext += `\n\n【本次重新生成的修改方向】\n${generationGuidance.trim()}\n请仅针对本次回复遵循以上修改方向；保留原有角色设定和既有规则。`;
        }
        if (isRealReplyDecision) {
            const context = requestOptions.realReplyPrompt || window.UvURealReply?.decisionPrompt?.(requestOptions.realReplySettings || chat.realReply || {});
            if (context) replyContext += `\n\n${context}`;
        }

        systemPrompt = basePrompt;
        const lastContextMessage = historySlice[historySlice.length - 1];
        const hasHistoryPlaceholder = basePrompt.includes('【动态插入: 聊天记录】');
        let historyForSystemPrompt;
        let referenceUserIndex = -1;
        if (!hasHistoryPlaceholder) systemPrompt += "\n\n以下为当前聊天记录：\n";
        let legacySystemSuffix = '';

        if (provider === 'gemini') {
            let lastMsgTimeForAI = 0;
            let lastTimeMarkerForAI = 0;
            let contents = historySlice.map(msg => {
                const role = msg.role === 'assistant' ? 'model' : 'user';

                let prefix = '';
                const currentMsgTime = msg.timestamp;
                const timeDiff = currentMsgTime - lastMsgTimeForAI;
                const isSameMarkerDay = new Date(currentMsgTime).toDateString() === new Date(lastTimeMarkerForAI).toDateString();

               if (lastTimeMarkerForAI === 0 || currentMsgTime - lastTimeMarkerForAI >= 10 * 60 * 1000 || !isSameMarkerDay) {
                   const dateObj = new Date(currentMsgTime);
                   const timeStr = `${pad(dateObj.getMonth() + 1)}-${pad(dateObj.getDate())} ${pad(dateObj.getHours())}:${pad(dateObj.getMinutes())}`;

                   prefix = `[system: ${timeStr}]`;

                   if (db.apiSettings && db.apiSettings.timePerceptionEnabled && timeDiff > 30 * 60 * 1000 && lastMsgTimeForAI !== 0) {
                       prefix += `\n[system: 距离上次互动已过去 ${formatTimeGap(timeDiff)}。话题可能已中断，请自然地开启新话题或对时间流逝做出反应。]`;
                   }

                   prefix += '\n';
                   lastTimeMarkerForAI = currentMsgTime;
               }
                lastMsgTimeForAI = currentMsgTime;

                let parts;
                if (msg.parts && msg.parts.length > 0) {
                    parts = msg.parts.map(p => {
                        if (p.type === 'text' || p.type === 'html') {
                            return {text: p.text};
                        } else if (p.type === 'image') {
                            const match = p.data.match(/^data:(image\/(.+));base64,(.*)$/);
                            if (match) {
                                return {inline_data: {mime_type: match[1], data: match[3]}};
                            }
                        }
                        return null;
                    }).filter(p => p);
                } else {
                    parts = [{text: msg.content}];
                }

                // Gemini 同样需要看到引用对象，不能只发送回复正文。
                if (msg.role === 'user' && msg.quote) {
                    parts = parts.filter(part => !Object.prototype.hasOwnProperty.call(part, 'text'));
                    parts.unshift({ text: formatQuotedUserMessage(msg, chat, chatType) });
                }

                if (prefix) {
                    if (parts.length > 0 && parts[0].text) {
                        parts[0].text = prefix + parts[0].text;
                    } else {
                        parts.unshift({text: prefix});
                    }
                }

                return {role, parts};
            });

            // 【新增】将最新一轮的 user 消息用 <user_input> 框起来
            let lastUserEndIndex = -1;
            for (let i = contents.length - 1; i >= 0; i--) {
                if (contents[i].role === 'user') {
                    lastUserEndIndex = i;
                    break;
                }
            }
            const referenceMessage = contents[lastUserEndIndex];
            if (lastUserEndIndex !== -1) {
                let firstUserStartIndex = lastUserEndIndex;
                while (firstUserStartIndex > 0 && contents[firstUserStartIndex - 1].role === 'user') {
                    firstUserStartIndex--;
                }
                
                let firstParts = contents[firstUserStartIndex].parts;
                if (firstParts.length > 0 && firstParts[0].text !== undefined) {
                    firstParts[0].text = "<user_input>\n" + firstParts[0].text;
                } else {
                    firstParts.unshift({text: "<user_input>\n"});
                }
                
                let lastParts = contents[lastUserEndIndex].parts;
                if (lastParts.length > 0 && lastParts[lastParts.length - 1].text !== undefined) {
                    lastParts[lastParts.length - 1].text += "\n</user_input>";
                } else {
                    lastParts.push({text: "\n</user_input>"});
                }
            }

            if (isBackground) {
                contents.push({
                    role: 'user',
                    parts: [{ text: `[系统通知：距离上次互动已有一段时间。请以${chat.realName}的身份主动发起新话题，或自然地延续之前的对话。]` }]
                });
            } else if (lastContextMessage?.role === 'assistant') {
                contents.push({
                    role: 'user',
                    parts: [{ text: `[系统通知：我暂未回复，${chat.realName}再次主动发送了消息]` }]
                });
            }

            // 如果有占位符，在 Gemini 模式下，我们将聊天记录格式化为文本并替换占位符
            if (hasHistoryPlaceholder) {
                let historyTextForPlaceholder = "<chat_history>\n";
                
                // 提取除了最后一条用户消息之外的所有历史记录
                let historyContents = [];
                let lastUserContent = null;
                
                if (contents.length > 0) {
                    // 找到最后一条用户消息
                    let lastUserIndex = -1;
                    for (let i = contents.length - 1; i >= 0; i--) {
                        if (contents[i].role === 'user') {
                            lastUserIndex = i;
                            break;
                        }
                    }
                    
                    if (lastUserIndex !== -1) {
                        historyContents = contents.slice(0, lastUserIndex);
                        lastUserContent = contents.slice(lastUserIndex); // 包含最后一条用户消息及其后的系统通知等
                    } else {
                        historyContents = contents;
                    }
                }

                historyContents.forEach(c => {
                    const roleName = c.role === 'model' ? chat.realName : chat.myName;
                    const text = c.parts.map(p => p.text || '').join('');
                    historyTextForPlaceholder += `${roleName}: ${text}\n`;
                });
                historyTextForPlaceholder += "</chat_history>";
                historyForSystemPrompt = historyTextForPlaceholder;
                systemPrompt = systemPrompt.replace('【动态插入: 聊天记录】', () => historyTextForPlaceholder);
                
                // 清空原有的 contents，只保留最后一条用户消息
                if (lastUserContent) {
                    contents = lastUserContent;
                } else {
                    contents = [];
                }
            }

            referenceUserIndex = referenceMessage ? contents.indexOf(referenceMessage) : -1;
            if (sceneToken?.cot) {
                legacySystemSuffix += '\n\n' + sceneToken.cot.text + '\n\n' + globalThis.UvUScene.outputRules();
                contents.push({role: 'user', parts: [{text: '[incipere]'}]});
                if (sceneToken.cot.prefill) contents.push({role: 'model', parts: [{text: '<thinking>'}]});
            }
            requestBody = {
                contents: contents,
                system_instruction: {parts: [{text: systemPrompt}]},
                generationConfig: {
                    temperature: apiConfig.temperatureEnabled && apiConfig.temperature !== undefined ? apiConfig.temperature : 1.0
                }
            };
        } else {
            const messages = [{role: 'system', content: systemPrompt}];
            
            const pushOrMergeMessage = (role, content) => {
                const lastMessage = messages[messages.length - 1];
                if (lastMessage && lastMessage.role === role && role !== 'system') {
                    if (typeof lastMessage.content === 'string' && typeof content === 'string') {
                        lastMessage.content += '\n' + content;
                    } else {
                        let lastContentArr = Array.isArray(lastMessage.content) ? lastMessage.content : [{type: 'text', text: lastMessage.content}];
                        let newContentArr = Array.isArray(content) ? content : [{type: 'text', text: content}];
                        
                        const lastItem = lastContentArr[lastContentArr.length - 1];
                        const firstNewItem = newContentArr[0];
                        
                        if (lastItem.type === 'text' && firstNewItem.type === 'text') {
                            lastItem.text += '\n' + firstNewItem.text;
                            lastContentArr = lastContentArr.concat(newContentArr.slice(1));
                        } else {
                            if (lastItem.type === 'text') {
                                lastItem.text += '\n';
                            } else {
                                lastContentArr.push({type: 'text', text: '\n'});
                            }
                            lastContentArr = lastContentArr.concat(newContentArr);
                        }
                        lastMessage.content = lastContentArr;
                    }
                } else {
                    messages.push({role: role, content: content});
                }
            };

            let lastTimeMarkerForAI = 0;

            historySlice.forEach(msg => {
               let content;
               let prefix = '';

               const currentMsgTime = msg.timestamp;
               const isSameMarkerDay = new Date(currentMsgTime).toDateString() === new Date(lastTimeMarkerForAI).toDateString();

               if (lastTimeMarkerForAI === 0 || currentMsgTime - lastTimeMarkerForAI >= 10 * 60 * 1000 || !isSameMarkerDay) {
                   const dateObj = new Date(currentMsgTime);
                   const timeStr = `${pad(dateObj.getMonth() + 1)}-${pad(dateObj.getDate())} ${pad(dateObj.getHours())}:${pad(dateObj.getMinutes())}`;
                   prefix = `[system: ${timeStr}]\n`;
                   lastTimeMarkerForAI = currentMsgTime;
               }

               if (msg.role === 'user' && msg.quote) {
                   content = prefix + formatQuotedUserMessage(msg, chat, chatType);
                   pushOrMergeMessage('user', content);

               } else {
                   if (msg.parts && msg.parts.length > 0) {
                       let prefixAdded = false;
                       
                       content = msg.parts.map(p => {
                           if (p.type === 'text' || p.type === 'html') {
                               const textContent = (!prefixAdded) ? (prefix + p.text) : p.text;
                               prefixAdded = true;
                               return {type: 'text', text: textContent};
                           } else if (p.type === 'image') {
                               return {type: 'image_url', image_url: {url: p.data}};
                           }
                           return null;
                       }).filter(p => p);
                   } else {
                       content = prefix + msg.content;
                   }
                   
                   pushOrMergeMessage(msg.role, content);
               }
            });

            // 【新增】将最新一轮的 user 消息用 <user_input> 框起来
            let lastUserIndex = -1;
            for (let i = messages.length - 1; i >= 0; i--) {
                if (messages[i].role === 'user') {
                    lastUserIndex = i;
                    break;
                }
            }
            if (lastUserIndex !== -1) {
                let msg = messages[lastUserIndex];
                if (typeof msg.content === 'string') {
                    msg.content = "<user_input>\n" + msg.content + "\n</user_input>";
                } else if (Array.isArray(msg.content)) {
                    msg.content.unshift({type: 'text', text: "<user_input>\n"});
                    msg.content.push({type: 'text', text: "\n</user_input>"});
                }
            }

            // 如果有占位符，将 messages 数组中的历史记录格式化为文本并替换占位符
            if (hasHistoryPlaceholder) {
                let historyTextForPlaceholder = "<chat_history>\n";
                
                // 找到最后一条用户消息的索引
                let lastUserIndex = -1;
                for (let i = messages.length - 1; i >= 0; i--) {
                    if (messages[i].role === 'user') {
                        lastUserIndex = i;
                        break;
                    }
                }

                // 提取历史记录（跳过第一个 system 消息，且不包含最后一条用户消息）
                const endIndex = lastUserIndex !== -1 ? lastUserIndex : messages.length;
                for (let i = 1; i < endIndex; i++) {
                    const msg = messages[i];
                    const roleName = msg.role === 'assistant' ? chat.realName : chat.myName;
                    let text = '';
                    if (typeof msg.content === 'string') {
                        text = msg.content;
                    } else if (Array.isArray(msg.content)) {
                        text = msg.content.map(p => p.text || '').join('');
                    }
                    historyTextForPlaceholder += `${roleName}: ${text}\n`;
                }
                historyTextForPlaceholder += "</chat_history>";
                historyForSystemPrompt = historyTextForPlaceholder;
                
                // 替换 system 消息中的占位符
                if (messages.length > 0 && messages[0].role === 'system') {
                    messages[0].content = messages[0].content.replace('【动态插入: 聊天记录】', () => historyTextForPlaceholder);
                }

                // 清空原有的历史记录，只保留 system 消息和最后一条用户消息
                if (lastUserIndex !== -1) {
                    const systemMsg = messages[0];
                    const lastUserMsgs = messages.slice(lastUserIndex);
                    messages.length = 0; // 清空数组
                    messages.push(systemMsg, ...lastUserMsgs);
                } else {
                    // 如果没有用户消息，只保留 system 消息
                    messages.splice(1);
                }
            }

            referenceUserIndex = messages.findLastIndex(message => message.role === 'user');

            // === 【第三步：处理后台通知与 CoT 序列】 ===
            
            // 1. 如果是后台消息，先插入系统通知（作为任务输入）
            if (isBackground) {
                pushOrMergeMessage('user', `[系统通知：我已有一段时间没有和你互动了，请以${chat.realName}的身份主动地延续之前的对话或发起新话题，或对时间流逝做出反应。]`);
            } else if (lastContextMessage?.role === 'assistant') {
                pushOrMergeMessage('user', `[系统通知：我暂未回复，${chat.realName}再次主动发送了消息]`);
            }

            // 2. 插入 CoT 序列（无论前台后台，只要开启就插入）
            const cotEnabled = db.cotSettings && db.cotSettings.enabled;
            
            if (cotEnabled || sceneToken?.cot) {
                let cotInstruction = '';
                if (sceneToken) cotInstruction = sceneToken.cot?.text || '';
                else {
                // 优先使用角色专属 CoT 预设
                let activePresetId = 'default';
                if (chat.exclusiveCotPreset) {
                    activePresetId = chat.exclusiveCotPreset;
                } else if (db.cotSettings && db.cotSettings.activePresetId) {
                    activePresetId = db.cotSettings.activePresetId;
                }
                const preset = (db.cotPresets || []).find(p => p.id === activePresetId);
                
                if (preset && preset.items) {
                    cotInstruction = preset.items
                        .filter(item => item.enabled)
                        .map(item => item.content)
                        .join('\n\n');
                }
                }

                if (cotInstruction) {
                    // 1. 插入后置指令
                    messages.push({
                        role: 'system', // 或者 'user'
                        content: sceneToken ? cotInstruction + '\n\n' + globalThis.UvUScene.outputRules() : cotInstruction
                    });

                    // 2. 插入触发器
                    pushOrMergeMessage('user', '[incipere]');

                    // 3. 插入 Prefill (预填/强塞)
                    const prefillEnabled = sceneToken ? sceneToken.cot.prefill : db.cotSettings.prefillEnabled !== false;
                    if (prefillEnabled) {
                        pushOrMergeMessage('assistant', '<thinking>');
                    }
                }
            }

            requestBody = {
                model: model, 
                messages: messages, 
                stream: streamEnabled,
                temperature: apiConfig.temperatureEnabled && apiConfig.temperature !== undefined ? apiConfig.temperature : 1.0
            };
        }
        
        const primarySystem = () => provider === 'gemini' ? requestBody.system_instruction.parts[0] : requestBody.messages[0];
        const systemField = provider === 'gemini' ? 'text' : 'content';
        let legacySystem = primarySystem()[systemField];
        primarySystem()[systemField] += backgroundContext;
        if (!sceneToken && chatType === 'private' && globalThis.UvULifeBus?.chatContextEnabled()) {
            try { requestBody = await globalThis.UvULifeBus.appendContext(requestBody, chat, calendarCoverage); }
            catch (error) { console.warn('跨 App 背景读取失败，本次继续聊天:', error.message); }
            if (!requestIsCurrent()) return;
        }
        if (mcpContext) primarySystem()[systemField] += mcpContext;
        let visualMemoryText = '', referenceAlbumText = '';
        let visualAttachments = 0, visualAttachmentChars = 0;
        let referenceImageAttached = false;
        const beforeVisualImages = requestBody;
        if (visualMemoryPrepared?.results?.length && globalThis.UvUVisualMemoryContext?.apply) {
            try {
                const visualApplied = await globalThis.UvUVisualMemoryContext.apply(requestBody, provider, visualMemoryPrepared,
                    { userIndex: referenceUserIndex, appendText: false, apiConfig, allowImages: visualPermissions.imagesApproved, history: historySlice });
                requestBody = visualApplied.requestBody;
                visualAttachments = visualApplied.attached || 0;
                visualAttachmentChars = visualApplied.attachedChars || 0;
                if (visualApplied.block) visualMemoryText = '\n\n' + visualApplied.block;
                if (requestDiagnostic) requestDiagnostic.blocks.visualMemory = {
                    count: visualApplied.count || 0,
                    attached: visualApplied.attached,
                    threshold: visualMemoryPrepared.threshold, fragment: visualApplied.block
                };
            } catch (error) {
                if (error.name === 'AbortError') throw error;
                console.warn('视觉记忆上下文附加失败，本次回退为原有请求:', error.message);
            }
            if (!requestIsCurrent()) return;
        }
        if (visualReferencePrepared && globalThis.UvUVisualReferenceAlbum?.apply) {
            try {
                const referenceApplied = await globalThis.UvUVisualReferenceAlbum.apply(requestBody, provider, visualReferencePrepared,
                    { userIndex: referenceUserIndex, appendSystemText: false, apiConfig, allowImages: visualPermissions.imagesApproved, visualAttachments, visualAttachmentChars });
                requestBody = referenceApplied.requestBody;
                referenceImageAttached = referenceApplied.attached === true;
                if (referenceApplied.block) referenceAlbumText = '\n\n' + referenceApplied.block;
                if (requestDiagnostic) requestDiagnostic.blocks.visualReferenceAlbum = {
                    selected: Boolean(referenceApplied.block),
                    attached: referenceApplied.attached, fragment: referenceApplied.block
                };
            } catch (error) {
                if (error.name === 'AbortError') throw error;
                console.warn('用户参考照片附加失败，本次回退为原有请求:', error.message);
            }
            if (!requestIsCurrent()) return;
        }
        if (eventPlan && eventPlan.intent !== 'greeting' && contextHistory.length >= 512) {
            try {
                await awaitChatPreparation(globalThis.UvUMemoryEventIndex.warm(chat, chatType, contextHistory, requestIsCurrent),
                    generationController?.signal);
            } catch (error) {
                if (generationController?.signal.aborted || error.name === 'AbortError') throw error;
            }
            if (!requestIsCurrent()) return;
        }
        // Recheck consent after async index, photo and other context reads.
        const recheckVisualPermissions = visualMemoryText || referenceAlbumText || visualAttachments || referenceImageAttached;
        const recheckVectorSources = typeof needsFinalVectorMemoryValidation === 'function' && needsFinalVectorMemoryValidation(chat, vectorContext);
        const readVisualSettings = Boolean(recheckVisualPermissions && recheckVectorSources && visualContext?.permissionsFromSaved);
        const checkVisualSeparately = recheckVisualPermissions && !readVisualSettings;
        const checkEventSources = eventPlan?.on && eventPlan.intent !== 'greeting' && !recheckVectorSources;
        const summaryRecheck = blockedSummaries && !recheckVectorSources && !checkEventSources ? getBlockedSummaries() : null;
        let savedMemoryChat, savedVisualSettings, finalVectorSourcesAllowed = true;
        let finalVisualPermissions = null, latestBlockedSummaries = summaryRecheck;
        if (checkVisualSeparately || summaryRecheck?.then || checkEventSources) {
            [finalVisualPermissions, latestBlockedSummaries, savedMemoryChat] = await awaitChatPreparation(Promise.all([
                checkVisualSeparately ? visualContext?.readPermissions?.(apiConfig) : null,
                summaryRecheck,
                checkEventSources ? eventRecall.readSaved(chat, chatType) : null
            ]), generationController?.signal);
            if (!requestIsCurrent()) return;
            if (checkEventSources && blockedSummaries) latestBlockedSummaries = readBlockedRequestSummaries(chat, chatType, savedMemoryChat ?? null);
        }
        // Optional memory blocks share the final saved character/settings read.
        if (recheckVectorSources) {
            finalVectorSourcesAllowed = await awaitChatPreparation(
                validateVectorMemoryContextForPrompt(chat, vectorContext, {
                    readVisualSettings,
                    onSavedChat: (saved, visual) => { savedMemoryChat = saved; savedVisualSettings = visual; }
                }), generationController?.signal);
            if (!requestIsCurrent()) return;
            if (readVisualSettings) finalVisualPermissions = visualContext.permissionsFromSaved(apiConfig, savedVisualSettings);
            if (blockedSummaries && typeof readBlockedRequestSummaries === 'function') {
                latestBlockedSummaries = readBlockedRequestSummaries(chat, chatType, savedMemoryChat ?? null);
            }
        }
        const visualStillEnabled = finalVisualPermissions?.visualEnabled;
        const albumStillEnabled = finalVisualPermissions?.albumEnabled;
        if (!visualStillEnabled) {
            visualMemoryText = '';
            if (requestDiagnostic) delete requestDiagnostic.blocks.visualMemory;
        }
        if (!albumStillEnabled) {
            referenceAlbumText = '';
            if (requestDiagnostic) delete requestDiagnostic.blocks.visualReferenceAlbum;
        }
        if ((visualAttachments || referenceImageAttached) && (!finalVisualPermissions?.imagesApproved ||
            (visualAttachments && !visualStillEnabled) || (referenceImageAttached && !albumStillEnabled))) {
            requestBody = beforeVisualImages;
            if (requestDiagnostic?.blocks.visualMemory) requestDiagnostic.blocks.visualMemory.attached = 0;
            if (requestDiagnostic?.blocks.visualReferenceAlbum) requestDiagnostic.blocks.visualReferenceAlbum.attached = false;
        }
        const includeShortNotes = chatType === 'private' && !sceneToken && latestUserMessage &&
            chat.characterMemos?.notes?.some(note => note?.shortNote?.enabled === true && note.shortNote.allowPrimary === true);
        const systemBackground = primarySystem()[systemField].slice(legacySystem.length);
        // Optional context reads can yield after the prompt is built. Rebuild the memory
        // portions if another tab revoked permission while this request was preparing.
        const revokedSummary = latestBlockedSummaries && [...latestBlockedSummaries].some(id => !blockedSummaries.has(id));
        if (revokedSummary || !finalVectorSourcesAllowed) {
            if (revokedSummary) blockedSummaries = new Set([...blockedSummaries, ...latestBlockedSummaries]);
            if (regenerationSelection) {
                VectorMemoryTools.cachedRegeneration(chat, null);
                regenerationSelection.stage = null;
            }
            buildMemoryPrompt();
            characterMemoReference = buildCharacterMemoReference();
            legacySystem = hasHistoryPlaceholder
                ? basePrompt.replace('【动态插入: 聊天记录】', () => historyForSystemPrompt)
                : basePrompt + "\n\n以下为当前聊天记录：\n";
        }
        // Read the saved short-note consent last, leaving no awaited work before sending.
        let shortNoteContext = '';
        if (includeShortNotes) {
            const occupied = [promptWithMemory, memoContext, characterMemoReference, latestUserMessage.content].join('\n');
            if ((recheckVectorSources || checkEventSources) && typeof buildCharacterShortNotesFromSaved === 'function') {
                shortNoteContext = buildCharacterShortNotesFromSaved(
                    chat, latestUserMessage, occupied, characterMemoReference.length, savedMemoryChat);
            } else if (!recheckVectorSources && typeof prepareCharacterShortNotes === 'function') {
                shortNoteContext = await awaitChatPreparation(
                    prepareCharacterShortNotes(chat, latestUserMessage, occupied, characterMemoReference.length, requestIsCurrent),
                    generationController?.signal);
                if (!requestIsCurrent()) return;
            }
        }
        if (requestDiagnostic && shortNoteContext) requestDiagnostic.blocks.shortNotes = shortNoteContext;
        const extensionRule = '\n\n【附加资料使用规则】\n沿用角色设定、世界书、聊天规则和原有口吻。背景资料仅在与当前话题相关时供参考，不必特意提起。同一件事的近况以对话中明确的新进展为准。';
        let eventContext = '';
        if (eventPlan) {
            const occupied = [basePrompt, memoContext, characterMemoReference, shortNoteContext].join('\n');
            // Charge the shared framing only when this block would introduce it.
            const overhead = systemBackground || referenceAlbumText || memoContext || characterMemoReference ||
                shortNoteContext || visualMemoryText || replyContext ? '' : extensionRule;
            const result = withSummaryPermissions(() => eventRecall.assemble(chat, chatType, eventPlan, contextHistory,
                historySlice, occupied, savedMemoryChat, finalVectorSourcesAllowed, overhead));
            eventContext = result.context;
            if (eventPlan.on && promptWithMemory.startsWith('\n\n[记忆契机]', basePrompt.length) &&
                memoryEventCoversCue(chat, result.selectedIds)) {
                releaseMemoryCommitmentCue(chat, requestHistory);
                promptWithMemory = basePrompt;
            }
            if (requestDiagnostic) {
                requestDiagnostic.eventRecall = result.report;
                if (eventContext) requestDiagnostic.blocks.eventMemory = eventContext;
            }
        }
        if (requestDiagnostic) {
            requestDiagnostic.blocks.autonomousMemo = memoContext;
            const cueStart = promptWithMemory.lastIndexOf('\n\n[记忆契机]');
            requestDiagnostic.blocks.memoryCommitmentCue = cueStart >= 0 ? promptWithMemory.slice(cueStart) : '';
            const systemTexts = provider === 'gemini'
                ? (requestBody.system_instruction?.parts || []).map(part => part?.text)
                : (requestBody.messages || []).filter(message => message.role === 'system').flatMap(message =>
                    typeof message.content === 'string' ? [message.content] : Array.isArray(message.content)
                        ? message.content.map(part => part?.text) : []);
            requestDiagnostic.blocks.lifeBus = systemTexts.map(text => {
                if (typeof text !== 'string') return '';
                const start = text.indexOf('<secondary_life_context');
                const end = start >= 0 ? text.indexOf('</secondary_life_context>', start) : -1;
                return end >= 0 ? text.slice(start, end + '</secondary_life_context>'.length) : '';
            }).find(Boolean) || '';
        }
        if (offline) {
            if (!requestIsCurrent()) return;
            // Resolve only the local reference after existing sources have been
            // selected. Re-running those selectors could consume a cue twice or
            // displace a pinned memo when the remaining local budget is zero.
            const facts = [memoContext, characterMemoReference, shortNoteContext, eventContext,
                promptWithMemory.slice(basePrompt.length)].join('\n');
            let localBudget = 400;
            const contextLimit = offline.story.settings.phoneLimit;
            if (contextLimit) {
                const otherChars = JSON.stringify(requestBody).length + facts.length + referenceAlbumText.length +
                    visualMemoryText.length + replyContext.length + legacySystemSuffix.length;
                localBudget = Math.max(0, Math.min(400, Math.floor((contextLimit - 1200) * 1.6) - otherChars));
            }
            const projected = local.continuity.project(offline, systemBackground + '\n' + facts, localBudget, offlineView);
            if (offline.bridge.journal) {
                legacySystem = generatePrivateSystemPrompt(projected).replace('【动态插入: 聊天记录】', () => historyForSystemPrompt);
            }
            if (requestDiagnostic) requestDiagnostic.offline = local.continuity.diagnostic(offline);
        } else if (requestDiagnostic && localReason) {
            requestDiagnostic.offline = { rows: [], reason: localReason };
        }
        const extensions = systemBackground + referenceAlbumText + memoContext + characterMemoReference + shortNoteContext + visualMemoryText +
            eventContext + promptWithMemory.slice(basePrompt.length) + replyContext;
        const extensionPriority = extensions ? extensionRule : '';
        systemPrompt = legacySystem + extensionPriority + extensions + legacySystemSuffix;
        primarySystem()[systemField] = systemPrompt;
        let tokenEstimate = null;
        try {
            if (typeof estimateChatTokenUsage === 'function') tokenEstimate = estimateChatTokenUsage(chat, chatType, systemPrompt, historySlice, eventPlan?.on ? eventContext : vectorContext, requestBody, environmentContext, mcpContext);
        } catch (error) { console.warn('Token 分类估算失败，不影响本轮聊天:', error.message); }
        // Log metadata only; prompts, memories and reply text stay out of routine diagnostics.
        console.log('[聊天请求 / MCP 状态]', { provider, stream: streamEnabled,
            messages: (requestBody.messages || requestBody.contents || []).length, MCP: Boolean(mcpContext) });

        const endpoint = resolveApiEndpoint(url, provider, 'chat', {
            model, stream: streamEnabled, key: provider === 'gemini' ? getRandomValue(key) : undefined
        });
        const headers = (provider === 'gemini') ? {'Content-Type': 'application/json'} : {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${key}`
        };
        if (!requestIsCurrent()) return;
        if (patPatTrigger && !window.UvUPatPat.markImmediateRequest(chat, patPatEvent)) return;
        if (requestDiagnostic) {
            try {
                Object.assign(requestDiagnostic.blocks, { vector: recallTicket ? recallVectorBlock :
                    typeof getInjectedVectorMemoryContext === 'function' ? getInjectedVectorMemoryContext(chat, vectorContext) : vectorContext,
                    environment: environmentContext, mcp: mcpContext, documents: documentPlan.instructions, music: musicPlan?.instructions });
                requestDiagnostic.memoryFactReplacement = !eventPlan?.on && vectorContext && typeof getVectorMemoryDiagnostics === 'function'
                    ? getVectorMemoryDiagnostics(chat).factReplacement : null;
                requestDiagnostic.recallTicket = recallTicket;
                requestDiagnostic.vectorSources = recallVectorSources;
                requestDiagnosticTicket = globalThis.UvURequestDiagnostics?.begin(chat, chatType, requestBody, requestDiagnostic);
            } catch (_) { /* Read-only diagnostics never suppress a normal reply. */ }
        }
        const wireBody = JSON.stringify(requestBody);
        if (requestDiagnosticTicket) {
            try {
                globalThis.UvURequestDiagnostics?.observeCache?.(requestDiagnosticTicket, wireBody,
                    [provider, endpoint, model, streamEnabled, headers.Authorization]);
            } catch (_) { /* Observation stays independent of delivery. */ }
        }
        // Revocation stops new companion sends, never an already submitted reply.
        const companion = requestOptions?.companion;
        if (companion && (!await companion.beforeSend() || !companion.valid() || !requestIsCurrent())) return;
        const response = await fetch(endpoint, {
            method: 'POST',
            headers: headers,
            body: wireBody,
            ...(generationController ? { signal: generationController.signal } : {})
        });
        if (!response.ok) {
            const error = new Error(`API Error: ${response.status} ${await response.text()}`);
            error.response = response;
            throw error;
        }
        
        if (streamEnabled) {
            replyDelivered = await processStream(response, chat, provider, chatId, chatType, isBackground, requestIsCurrent, generationController?.signal, usage => { reportedUsage = usage; }, documentPlan.sources, musicPlan, sceneToken, patPatRequestSettings, patPatTrigger, () => { patPatNoResponse = true; }, regeneration) === true;
        } else {
            let result;
            try {
                result = await response.json();
                console.log('[聊天响应]', { provider, received: true });
                reportedUsage = result?.usage || result?.usageMetadata || null;
            } catch (e) {
                throw new Error('API返回了无法解析的JSON数据，请检查API地址及响应格式。');
            }

            let fullResponse = extractAiResponseText(result, provider);
            if (isRealReplyDecision && globalThis.UvUPatPat?.extractRoleAction) {
                fullResponse = globalThis.UvUPatPat.extractRoleAction(fullResponse, true).content;
            }
            
            // === 【补丁：把被吃掉的开头补回来】 ===
            // 仅在 CoT 开启且检测到闭合标签时补全
            const cotEnabled = db.cotSettings && db.cotSettings.enabled;
            // 【修改】去掉了 !isBackground，确保后台模式也能正确补全标签
            if (!generationRequest.sceneToken && cotEnabled && fullResponse && !fullResponse.trim().startsWith('<thinking>')) {
                 if (fullResponse.includes('</thinking>')) {
                     fullResponse = '<thinking>' + fullResponse;
                 }
            }
            // ===================================
            
            
            if (!requestIsCurrent()) {
                if (sceneToken) await globalThis.UvUScene.retain(sceneToken, fullResponse, '回复完成前聊天或场景已变化，原文未写入正式消息');
                return;
            }
            if (isRealReplyDecision && (globalThis.UvURealReply?.isSilentDecision?.(fullResponse) || !chat.realReply?.enabled || globalThis.UvURealReply?.isQuietNow?.(chat.realReply))) {
                patPatNoResponse = true;
                replyDelivered = true;
            } else {
            const patPatResponse = globalThis.UvUPatPat?.extractImmediateResponse?.(fullResponse, patPatTrigger) || { content: fullResponse, defer: false };
            fullResponse = patPatResponse.content;
            if (patPatResponse.defer || (patPatTrigger && !patPatResponse.content.trim())) {
                patPatNoResponse = true; replyDelivered = true;
            } else {
                if (!fullResponse.trim()) throw new Error('API未返回有效的回复文本，请检查模型响应。');
                const allowRealReplyWrite = isRealReplyDecision ? () => {
                    if (!globalThis.UvURealReply?.isExpectedLastMessage?.(chat.history, requestOptions.realReplyExpectedLastMessage)) return false;
                    requestOptions.realReplyWriteStarted = true;
                    return true;
                } : null;
                replyDelivered = sceneToken ? await globalThis.UvUScene.deliver(fullResponse, sceneToken, generationController?.signal, { allowPatPat: Boolean(patPatTrigger && patPatRequestSettings?.characterEnabled && chat.patPatSettings?.characterEnabled === true), allowPatDecision: patPatTrigger, onDefer: () => { patPatNoResponse = true; }, regeneration, requestIsCurrent }) :
                    await handleAiReplyContent(fullResponse, chat, chatId, chatType, isBackground, generationController?.signal, documentPlan.sources, musicPlan, patPatRequestSettings, allowRealReplyWrite, patPatTrigger ? requestIsCurrent : null, historySourcesAreCurrent, regeneration) !== false;
            }
        }
            }
        if (replyDelivered && requestIsCurrent()) {
            if (offline?.bridge?.rows.length) local.continuity.recordUse(offline);
            if (!patPatNoResponse) regenerationSelection?.stage?.();
            if (smartVectorQueryEnabled && !patPatNoResponse && vectorMemoryRecallSources.length) {
                const deliveredReply = chat.history.filter(message => message.role === 'assistant' && !message.isWithdrawn && !message.isHidden && !message.isContextDisabled).at(-1);
                if (deliveredReply?.id) vectorMemoryFollowUpState.set(chat, {
                    archiveId: memoryArchiveId, history: requestHistory, replyId: deliveredReply.id,
                    replyFingerprint: typeof autoMemoryMessageHash === 'function' ? autoMemoryMessageHash(deliveredReply) : '',
                    sources: vectorMemoryRecallSources.slice(0, 3)
                });
                else vectorMemoryFollowUpState.delete(chat);
            } else if (smartVectorQueryEnabled) vectorMemoryFollowUpState.delete(chat);
            mcpLease?.commit();
            if (!isRealReplyDecision && !sceneToken && !patPatNoResponse && typeof recordMemoryCommitmentCue === 'function') {
                void recordMemoryCommitmentCue(chat, memoryArchiveId, requestHistory, requestIsCurrent)
                    .catch(error => console.warn('记忆契机状态未保存:', error.message));
            }
            if (!patPatNoResponse && vectorMemoryRecallIds.length && typeof recordVectorMemoryRecall === 'function') {
                const deliveredReplyIds = requestMemoryRecallTracking ? chat.history.filter(message => !requestHistoryMessageIds.has(message.id) &&
                    message.role === 'assistant' && !message.isWithdrawn && !message.isHidden && !message.isContextDisabled).map(message => message.id) : [];
                void recordVectorMemoryRecall(chat, vectorMemoryRecallIds, memoryArchiveId, requestHistory, requestMemoryJournals, deliveredReplyIds, vectorMemoryRecallSources)
                    .catch(error => console.warn('向量记忆回温未保存:', error.message));
            }
        }
        if (!sceneToken && replyDelivered && !patPatNoResponse && requestIsCurrent() && storyBridgeMode?.sceneId && storyBridgeMode.mode === 'phone' && globalThis.UvUStoryBridge) {
            try { await globalThis.UvUStoryBridge.publishTurn(chat, storyBridgeMode, globalThis.UvUStoryBridge.messageRecords(chat, bridgeTurnStart, chat.history.length)); }
            catch (error) { console.warn('UvU Story Bridge sync failed:', error.message); }
        }
        if (requestIsCurrent() && typeof recordChatTokenUsage === 'function') {
            try {
                const cachedPromptTokens = typeof readReportedChatCacheTokens === 'function' ? readReportedChatCacheTokens(reportedUsage) : null;
                if (cachedPromptTokens !== null) {
                    tokenEstimate = { ...(tokenEstimate || estimateChatTokenUsage(chat, chatType)), cachedPromptTokens };
                }
                recordChatTokenUsage(chat, chatType, reportedUsage, tokenEstimate, provider);
            }
            catch (error) { console.warn('Token 用量记录失败:', error.message); }
        }

    } catch (error) {
        recallAborted = error.name === 'AbortError';
        if (!isBackground && !generationController?.signal.aborted) showApiError(error);
        else console.error("Background Auto-Reply Error:", error);
    } finally {
        if (typeof releaseMemoryCommitmentCue === 'function') releaseMemoryCommitmentCue(chat, requestHistory);
        const relationshipChanged = !relationshipIsCurrent();
        if (relationshipChanged) replyDelivered = false;
        if (regenerationSelection && (!replyDelivered || generationController?.signal.aborted ||
            regenerationSelection.mode === 'reuse' && !regenerationSelection.reused)) {
            VectorMemoryTools.cachedRegeneration(chat, null);
        }
        try {
            const stale = relationshipChanged || chat.activeArchiveId !== generationRequest.archiveId || chat.history !== generationRequest.history;
            const delivery = generationController?.signal.aborted ? 'cancelled' :
                replyDelivered ? 'completed' : stale ? 'stale' : 'failed';
            const recallDelivery = delivery === 'failed' && recallTicket && (recallAborted || recallWasCurrent?.() === false)
                ? 'stale' : delivery;
            globalThis.UvURequestDiagnostics?.finish(requestDiagnosticTicket, recallDelivery, reportedUsage);
            if (recallTicket) globalThis.UvURequestDiagnostics?.finishRecall?.(recallTicket, chat, chatType, recallDelivery);
        } catch (_) {}
        chatGenerationRequests.delete(generationRequest);
        refreshChatGenerationUI();
        if (!sceneToken && replyDelivered && !patPatNoResponse && !generationController?.signal.aborted && chatType === 'private' && chat.activeArchiveId === generationRequest.archiveId && chat.history === generationRequest.history) {
            globalThis.UvULife?.afterReply(chat, generationRequest.archiveId, generationRequest.history);
        }
        if (replyDelivered && !patPatNoResponse && !generationController?.signal.aborted &&
            chat.activeArchiveId === generationRequest.archiveId && chat.history === generationRequest.history &&
            (chatType === 'private' ? db.characters : db.groups).includes(chat) && typeof scheduleAutoMemory === 'function') {
            scheduleAutoMemory(chatId, chatType);
        }
        if (replyDelivered && !patPatNoResponse && !generationController?.signal.aborted && chatType === 'private' && chat.activeArchiveId === generationRequest.archiveId && chat.history === generationRequest.history && typeof scheduleCharacterMemos === 'function') scheduleCharacterMemos(chat);
        if (replyDelivered && !patPatNoResponse && !generationController?.signal.aborted && chatType === 'private' && chat.activeArchiveId === generationRequest.archiveId && chat.history === generationRequest.history && typeof window !== 'undefined' && window.UvUAutonomousMemos) window.UvUAutonomousMemos.schedule(chat);
        if (autonomousMemoContextUsed && replyDelivered && chatType === 'private' && chat.activeArchiveId === generationRequest.archiveId && chat.history === generationRequest.history && typeof window !== 'undefined' && window.UvUAutonomousMemos) {
            try { await window.UvUAutonomousMemos.consumeTemporaryContext(chat); } catch (_) { console.warn('Temporary memo context could not be updated'); }
        }
        if (!sceneToken && replyDelivered && !patPatNoResponse && !generationController?.signal.aborted && chatType === 'private' && chat.activeArchiveId === generationRequest.archiveId && chat.history === generationRequest.history && typeof window !== 'undefined' && window.UvUCalendarAI) {
            window.UvUCalendarAI.afterReply(chat).catch(error => {
                if (chat.activeArchiveId === generationRequest.archiveId && chat.history === generationRequest.history) {
                    reportOptionalReplyFailure(chat, 'calendar', error);
                }
            });
        }
        if (!sceneToken && replyDelivered && !patPatNoResponse && !generationController?.signal.aborted && chatType === 'private' && chat.activeArchiveId === generationRequest.archiveId && chat.history === generationRequest.history && typeof checkCharacterAvatar === 'function') {
            checkCharacterAvatar(chat).catch(error => console.warn('Character avatar check failed:', error.message));
        }
        if (!sceneToken && replyDelivered && !patPatNoResponse && !generationController?.signal.aborted && chatType === 'private' && chat.activeArchiveId === generationRequest.archiveId && chat.history === generationRequest.history && typeof checkCharacterBlacklist === 'function') {
            checkCharacterBlacklist(chat).catch(error => console.warn('Character relationship check failed:', error.message));
        }
    }
}

async function processStream(response, chat, apiType, targetChatId, targetChatType, isBackground = false, requestIsCurrent = () => true, signal, onUsage, documentSources = [], musicPlan = null, sceneToken = null, patPatRequestSettings = null, patPatTrigger = false, onPatPatNoResponse = () => {}, regeneration = null) {
    let fullResponse;
    if (sceneToken) {
        let received = '';
        try { fullResponse = await readStreamResponse(response, apiType, onUsage, text => { received = text; }); }
        catch (error) { await globalThis.UvUScene.retain(sceneToken, received, signal?.aborted ? '生成已停止，已收到的原文保留' : '流式回复中断，已收到的原文保留'); throw error; }
        if (!requestIsCurrent()) { await globalThis.UvUScene.retain(sceneToken, fullResponse, '聊天或场景已变化，回复未写入正式消息'); return false; }
        const patPatResponse = globalThis.UvUPatPat?.extractImmediateResponse?.(fullResponse, patPatTrigger) || { content: fullResponse, defer: false };
        if (patPatResponse.defer || (patPatTrigger && !patPatResponse.content.trim())) { onPatPatNoResponse(); return true; }
        if (!patPatResponse.content.trim()) throw new Error('API未返回有效的回复文本，请检查模型响应。');
        return await globalThis.UvUScene.deliver(patPatResponse.content, sceneToken, signal, { allowPatPat: Boolean(patPatTrigger && patPatRequestSettings?.characterEnabled && chat.patPatSettings?.characterEnabled === true), allowPatDecision: patPatTrigger, onDefer: onPatPatNoResponse, regeneration, requestIsCurrent });
    }
    fullResponse = await readStreamResponse(response, apiType, onUsage);
    if (!requestIsCurrent()) return;
    const patPatResponse = globalThis.UvUPatPat?.extractImmediateResponse?.(fullResponse, patPatTrigger) || { content: fullResponse, defer: false };
    if (patPatResponse.defer || (patPatTrigger && !patPatResponse.content.trim())) { onPatPatNoResponse(); return true; }
    fullResponse = patPatResponse.content;
    if (!fullResponse.trim()) throw new Error('API未返回有效的回复文本，请检查模型响应。');
    // === 【补丁：补全流式输出时丢失的开头标签】 ===
        // === 【补丁：补全流式输出时丢失的开头标签】 ===
    // 无论前台后台，只要是CoT开启且被预填吃掉了开头，都要补回来
    const cotEnabled = db.cotSettings && db.cotSettings.enabled;
    // 【修改】去掉了 !isBackground，确保后台模式也能正确补全标签
    if (!sceneToken && cotEnabled && fullResponse && !fullResponse.trim().startsWith('<thinking>')) {
         // 这里判断：如果内容里有闭合的 </thinking> 但开头没有 <thinking>，说明开头被 Prefill 吃掉了
         if (fullResponse.includes('</thinking>')) {
             fullResponse = '<thinking>' + fullResponse;
         }
    }

    // ===================
    return await handleAiReplyContent(fullResponse, chat, targetChatId, targetChatType, isBackground, signal, documentSources, musicPlan, patPatRequestSettings, null, patPatTrigger ? requestIsCurrent : null, requestIsCurrent, regeneration) !== false;
}

function stageRegeneratedReply(chat, type, regeneration, removedMessages, clone) {
    const beforeRuntime = clone(db.memoryCommitmentRuntime);
    let removedBeforeReply = 0;
    for (let index = chat.history.length - 1; index >= 0; index--) {
        const message = chat.history[index];
        if (!regeneration.messages.has(message)) continue;
        removedMessages.add(message);
        chat.history.splice(index, 1);
        removedBeforeReply++;
    }
    if (typeof rollbackMemoryCommitmentCueForSwipe === 'function') {
        rollbackMemoryCommitmentCueForSwipe(chat, [...removedMessages].filter(message => regeneration.messages.has(message)).map(message => message.id));
    }
    if (type === 'private') recalculateChatStatus(chat);
    const afterRuntime = JSON.stringify(db.memoryCommitmentRuntime);
    return { removedBeforeReply, finish(saved) {
        if (saved) regeneration.committed = true;
        else if (JSON.stringify(db.memoryCommitmentRuntime) === afterRuntime) {
            if (beforeRuntime === undefined) delete db.memoryCommitmentRuntime;
            else db.memoryCommitmentRuntime = beforeRuntime;
        }
    } };
}

async function handleAiReplyContent(fullResponse, chat, targetChatId, targetChatType, isBackground = false, signal, documentSources = [], musicPlan = null, patPatRequestSettings = null, beforeWriteGuard = null, immediatePatIsCurrent = null, historySourcesAreCurrent = null, regeneration = null) {
    const socialPostIds = new Set((chat.moments || []).map(post => post.id));
    const replyArchiveId = chat.activeArchiveId;
    let replyHistory = chat.history;
    const initialHistoryLength = chat.history.length;
    let notificationOffset = initialHistoryLength;
    const relationshipRevision = chat.friendRelationship?.revision;
    const replyIsCurrent = () => !signal?.aborted && chat.activeArchiveId === replyArchiveId && chat.history === replyHistory &&
        (!immediatePatIsCurrent || immediatePatIsCurrent()) &&
        (!historySourcesAreCurrent || historySourcesAreCurrent()) && (!regeneration || regeneration.isCurrent()) &&
        (targetChatType !== 'private' || typeof relationshipCanChat !== 'function' || (relationshipCanChat(chat, targetChatType) && chat.friendRelationship?.revision === relationshipRevision));
    const notifyNewMessages = () => {
        if (chat.activeArchiveId !== replyArchiveId || chat.history !== replyHistory) return;
        const added = chat.history.slice(notificationOffset);
        notificationOffset = chat.history.length;
        showIncomingMessageNotifications(chat, added, targetChatId, targetChatType);
    };
    if (!replyIsCurrent() || (typeof beforeWriteGuard === 'function' && !beforeWriteGuard())) return false;
    const documentReply = documentSources.length && typeof extractDocumentReplies === 'function' ?
        (typeof extractDocumentRepliesSafe === 'function' ? extractDocumentRepliesSafe(fullResponse, documentSources) : extractDocumentReplies(fullResponse, documentSources)) : { files: [] };
    if (documentReply.errors?.length) showToast('文件未生成：' + documentReply.errors[0]);
    // File bodies are opaque data. Only parse music controls outside returned files.
    const musicResponse = documentSources.length ? documentReply.text : fullResponse;
    if (musicPlan?.invitations?.length && window.UvUMusicChat) fullResponse = window.UvUMusicChat.extractActions(musicResponse, musicPlan.invitations).text;
    else if (documentSources.length) fullResponse = documentReply.text;
    const momentCards = targetChatType === 'private' && window.UvUMomentChatCards;
    const showMomentCards = momentCards?.enabled?.(chat);
    const momentCardEntries = [];
    const replyFields = ['moments', 'momentsSignature', ...(regeneration ? ['memoryCommitments', 'memoryJournals'] : [])];
    let mutation = beginChatMutation(chat, targetChatType, [], replyFields);
    const ownedMessages = new Map(), removedMessages = new Set();
    let replyThinkingId = null;
    const appendReplyMessage = message => {
        // Display-only association; keep content, history order and requests intact.
        if (targetChatType === 'private' && message.role === 'assistant' && !message.isThinking) message.thinkingMessageId = replyThinkingId;
        chat.history.push(message);
        ownedMessages.set(message, mutation.clone(message));
    };
    const rebaseReplyMutation = () => {
        const live = new Set(chat.history);
        mutation.before = mutation.before.filter(message => live.has(message) || removedMessages.has(message));
        const known = new Set(mutation.before);
        for (const message of chat.history) {
            if ((!ownedMessages.has(message) || JSON.stringify(message) !== JSON.stringify(ownedMessages.get(message))) && !known.has(message)) {
                mutation.before.push(message); known.add(message);
            }
        }
    };
    const savePendingReply = async () => {
        const replacing = regeneration && !regeneration.committed && !signal?.aborted &&
            [...ownedMessages.keys()].some(message => message.role === 'assistant' && !message.isThinking && !message.isStatusUpdate);
        let replacement;
        if (replacing) {
            replacement = stageRegeneratedReply(chat, targetChatType, regeneration, removedMessages, mutation.clone);
            notificationOffset -= replacement.removedBeforeReply;
        }
        rebaseReplyMutation();
        const finishCards = momentCardEntries.length && momentCards.stage(chat, momentCardEntries.splice(0));
        const saved = await saveChatMutation(mutation, '回复保存失败，已恢复未保存内容，请检查存储空间后重试');
        if (finishCards) finishCards(saved);
        replacement?.finish(saved);
        if (replacement && saved && currentChatId === targetChatId && currentChatType === targetChatType && chat.history === replyHistory) {
            currentPage = 1;
            renderMessages(false, true);
        }
        if (saved) {
            try { if(globalThis.UvUWalletStorage?.state?.().pending?.length)await globalThis.UvUWalletStorage.reconcile(); }
            catch(error) { console.warn('钱包待处理账务同步失败:', error?.name || 'Error'); }
            mutation = beginChatMutation(chat, targetChatType, [], replyFields);
            ownedMessages.clear(); removedMessages.clear();
        }
        return saved;
    };
    const stopPendingReply = async () => {
        if (chat.activeArchiveId !== replyArchiveId || chat.history !== replyHistory) return false;
        if (signal?.aborted && (!regeneration || regeneration.committed) &&
            (!historySourcesAreCurrent || historySourcesAreCurrent())) {
            if (await savePendingReply()) notifyNewMessages();
            return false;
        }
        let discarded = false;
        for (let index = replyHistory.length - 1; index >= 0; index--) {
            const message = replyHistory[index];
            if (ownedMessages.has(message) && JSON.stringify(message) === JSON.stringify(ownedMessages.get(message))) {
                replyHistory.splice(index, 1);
                discarded = true;
            }
        }
        if (discarded && targetChatType === 'private') recalculateChatStatus(chat);
        if (discarded && currentChatId === targetChatId && currentChatType === targetChatType) renderMessages(false, true);
        return false;
    };
    const rawResponse = fullResponse;
    const hasPatPatRequestSnapshot = arguments.length >= 9;
    const patPatSettings = targetChatType === 'private'
        ? (hasPatPatRequestSnapshot ? patPatRequestSettings : chat.patPatSettings?.characterEnabled === true
            ? window.UvUPatPat?.normalizeSettings?.(chat.patPatSettings) : null) : null;
    let rolePatPatAction = '';
    let rolePatPatSuffix = '';
    if (patPatSettings?.characterEnabled || immediatePatIsCurrent) {
        const parsedPatPat = window.UvUPatPat.extractRoleAction(fullResponse, true);
        fullResponse = parsedPatPat.content;
        if (patPatSettings?.characterEnabled && (!immediatePatIsCurrent || chat.patPatSettings?.characterEnabled === true)) {
            rolePatPatAction = parsedPatPat.action || '';
            rolePatPatSuffix = parsedPatPat.suffix || '';
        }
        if (immediatePatIsCurrent && !fullResponse.replace(/^<thinking>[\s\S]*?<\/thinking>\s*/i, '') &&
            !rolePatPatAction && !rolePatPatSuffix && !documentReply.files.length) return false;
    }
    let patPatSourceReplyId = null;
    if (fullResponse || documentReply.files.length || rolePatPatAction || rolePatPatSuffix) {
        // 1. 移除 [incipere] 标签
        fullResponse = fullResponse.replace(/\[incipere\]/g, "");

        // 2. 捕获并分离 <thinking> 内容
        const lastThinkingIndex = fullResponse.lastIndexOf('</thinking>');
        if (lastThinkingIndex !== -1) {
            // 截取从开头到最后一个 </thinking> 的所有内容（包括标签本身）
            const thinkingContent = fullResponse.substring(0, lastThinkingIndex + 11); // 11 是 '</thinking>'.length
            
            // 创建思考过程消息对象
            const thinkingMsg = {
                id: `msg_${Date.now()}_${Math.random()}`,
                role: 'assistant',
                content: thinkingContent,
                timestamp: Date.now(),
                isThinking: true,
                isContextDisabled: true // 【关键】标记为不进入上下文
            };
            
            // 存入历史记录
            replyThinkingId = thinkingMsg.id;
            appendReplyMessage(thinkingMsg);

            // 【新增】清理旧的思维链消息，仅保留最近 50 条
            const maxThinkingMsgs = 50;
            let thinkingCount = 0;
            const idsToRemove = new Set();
            // 从后往前遍历，保留最近的 50 个，其他的标记为待删除
            for (let i = chat.history.length - 1; i >= 0; i--) {
                if (chat.history[i].isThinking) {
                    thinkingCount++;
                    if (thinkingCount > maxThinkingMsgs) {
                        idsToRemove.add(chat.history[i].id);
                    }
                }
            }
            if (idsToRemove.size > 0) {
                for (let i = chat.history.length - 1; i >= 0; i--) {
                    if (idsToRemove.has(chat.history[i].id)) { removedMessages.add(chat.history[i]); chat.history.splice(i, 1); }
                }
                replyHistory = chat.history;
            }
            
            // 添加到界面气泡（由于 regex 设置，会被隐藏，仅 Debug 模式可见）
            addMessageBubble(thinkingMsg, targetChatId, targetChatType);
            
            // 从即将显示的文本中移除思考内容
            fullResponse = fullResponse.substring(lastThinkingIndex + 11);
        }

        // --- 朋友圈指令解析 ---
        const momentPostWithImageRegex = /\[(.*?)\s*发布了一条带图动态[：:](.*?)\|([\s\S]+?)\]/;
        const momentPostRegex = /\[(.*?)\s*发布了一条动态[：:]([\s\S]+?)\]/;
        const momentCommentRegex = /\[(.*?)\s*(?:评论了|回复了)\s*(.*?)(?:(?:的|在)动态["“'‘](.*?)["”'’])?(?:下的评论)?[：:]\s*([\s\S]+?)\]/;
        const momentSignatureRegex = /\[(.*?)\s*更新了个性签名[：:]([\s\S]+?)\]/;

        let momentPostWithImageMatch, momentPostMatch, momentCommentMatch, momentSignatureMatch;
        
        let messagesToProcess = getMixedContent(fullResponse).filter(item => item.content.trim() !== '');
        let remainingMessages = [];

        for (const item of messagesToProcess) {
            const content = item.content.trim();
            momentPostWithImageMatch = content.match(momentPostWithImageRegex);
            momentPostMatch = content.match(momentPostRegex);
            momentCommentMatch = content.match(momentCommentRegex);
            momentSignatureMatch = content.match(momentSignatureRegex);

            let isMomentAction = false;
            let sourceMomentRecord = null;
            let momentNotice = null;

            if (momentPostWithImageMatch) {
                isMomentAction = true;
                const author = momentPostWithImageMatch[1].trim();
                const social = targetChatType === 'private' && window.UvUMoments?.settings(chat).enabled;
                const authorRef = social ? window.UvUMoments.resolveName(chat, author) : null;
                if (social && (!authorRef || authorRef.kind === 'user')) continue;
                const imageDesc = momentPostWithImageMatch[2].trim();
                const momentContent = momentPostWithImageMatch[3].trim();
                
                if (!chat.moments) chat.moments = [];
                chat.moments.unshift({
                    id: `moment_${Date.now()}`,
                    author: author,
                    ...(social ? { authorRef } : {}),
                    content: momentContent,
                    imageDescription: imageDesc, // 保存图片描述
                    timestamp: Date.now(),
                    likes: [],
                    comments: []
                });
                sourceMomentRecord = chat.moments[0];

                const notificationMsg = {
                    id: `msg_${Date.now()}_${Math.random()}`,
                    role: 'system',
                    content: `[system-display:您关注的 ${author} 发布了新动态]`,
                    timestamp: Date.now(),
                    isContextDisabled: true
                };
                appendReplyMessage(notificationMsg);
                addMessageBubble(notificationMsg, targetChatId, targetChatType);
                momentNotice = notificationMsg;
            }
            else if (momentPostMatch && !momentPostWithImageMatch) { // 确保不重复匹配
                isMomentAction = true;
                const author = momentPostMatch[1].trim();
                const social = targetChatType === 'private' && window.UvUMoments?.settings(chat).enabled;
                const authorRef = social ? window.UvUMoments.resolveName(chat, author) : null;
                if (social && (!authorRef || authorRef.kind === 'user')) continue;
                const momentContent = momentPostMatch[2].trim();
                
                if (!chat.moments) chat.moments = [];
                chat.moments.unshift({
                    id: `moment_${Date.now()}`,
                    author: author,
                    ...(social ? { authorRef } : {}),
                    content: momentContent,
                    timestamp: Date.now(),
                    likes: [],
                    comments: []
                });
                sourceMomentRecord = chat.moments[0];

                const notificationMsg = {
                    id: `msg_${Date.now()}_${Math.random()}`,
                    role: 'system',
                    content: `[system-display:您关注的 ${author} 发布了新动态]`,
                    timestamp: Date.now(),
                    isContextDisabled: true
                };
                appendReplyMessage(notificationMsg);
                addMessageBubble(notificationMsg, targetChatId, targetChatType);
                momentNotice = notificationMsg;
            } 
            else if (momentCommentMatch) {
                // The opt-in social engine owns comments; never execute the same interaction twice.
                if (targetChatType === 'private' && window.UvUMoments?.settings(chat).enabled) continue;
                isMomentAction = true;
                const commenter = momentCommentMatch[1].trim();
                const commentedOn = momentCommentMatch[2].trim();
                const momentSnippet = momentCommentMatch[3] ? momentCommentMatch[3].trim() : null;
                const commentContent = momentCommentMatch[4].trim();

                if (chat.moments && chat.moments.length > 0) {
                    let targetMoment = null;
                    if (momentSnippet) {
                        targetMoment = chat.moments.find(m => m.content.includes(momentSnippet));
                    }
                    if (!targetMoment) {
                        targetMoment = chat.moments.sort((a, b) => b.timestamp - a.timestamp)[0];
                    }

                    if (targetMoment) {
                        if (!targetMoment.comments) targetMoment.comments = [];
                        const newComment = {
                            id: `comment_${Date.now()}`,
                            author: commenter,
                            content: commentContent,
                            timestamp: Date.now()
                        };
                        const isReplyToComment = content.includes('回复了') && content.includes('下的评论');
                        if (isReplyToComment || (commentedOn !== chat.realName && commentedOn !== '自己')) {
                             newComment.replyTo = commentedOn;
                        }
                        targetMoment.comments.push(newComment);
                        sourceMomentRecord = newComment;
                        if (commentedOn === chat.myName || commentedOn === '你') {
                            const notificationMsg = {
                                id: `msg_${Date.now()}_${Math.random()}`,
                                role: 'system',
                                content: `[system-display:您在${chat.realName}的动态下的评论被回复了]`,
                                timestamp: Date.now(),
                                isContextDisabled: true
                            };
                            appendReplyMessage(notificationMsg);
                            addMessageBubble(notificationMsg, targetChatId, targetChatType);
                        }
                    }
                }
            }
            else if (momentSignatureMatch) {
                isMomentAction = true;
                const newSignature = momentSignatureMatch[2].trim();
                chat.momentsSignature = newSignature;
                
                if (document.getElementById('moments-screen').classList.contains('active')) {
                    renderMomentsScreen();
                }
            }

            if (isMomentAction) {
                const originalCmdMsg = {
                    id: `msg_${Date.now()}_${Math.random()}`,
                    role: 'assistant',
                    content: content,
                    timestamp: Date.now(),
                    isContextDisabled: false
                };
                if (sourceMomentRecord) sourceMomentRecord.sourceMessageId = originalCmdMsg.id;
                if (showMomentCards && sourceMomentRecord && momentNotice) {
                    const entry = momentCards.roleEntry(chat, sourceMomentRecord, momentNotice);
                    if (entry) momentCardEntries.push(entry);
                }
                appendReplyMessage(originalCmdMsg);
                addMessageBubble(originalCmdMsg, targetChatId, targetChatType);
            } else {
                remainingMessages.push(item);
            }
        }
        
        fullResponse = remainingMessages.map(item => item.content).join('\n');
        // --- 朋友圈指令解析结束 ---

        // --- 红包结算逻辑 ---
        const redPacketMsg = chat.history.find(m => m.type === 'red-packet' && !m.isRevealed);
        if (redPacketMsg) {
            mutation.messages.push({ message: redPacketMsg, before: mutation.clone(redPacketMsg) });
            redPacketMsg.isRevealed = true;
            // 触发重新渲染红包消息
            setTimeout(() => {
                if (currentChatId === chat.id) {
                    renderMessages(false, false);
                }
            }, 500);
        }

        if (db.globalReceiveSound) {
            playSound(db.globalReceiveSound);
        }
        // ... 后续代码保持不变 ...
        console.log('[回复解析]', { characters: String(rawResponse || '').length });
        let cleanedResponse = fullResponse.replace(/^\[system:.*?\]\s*/, '').replace(/^\(时间:.*?\)\s*/, '');
        const trimmedResponse = cleanedResponse.trim();
        let messages;

        if (trimmedResponse.startsWith('<') && trimmedResponse.endsWith('>')) {
            messages = [{ type: 'html', content: trimmedResponse }];
        } else {
            messages = getMixedContent(fullResponse).filter(item => item.content.trim() !== '');
        }

        let firstMessageProcessed = false;

        for (const item of messages) {
            if (!replyIsCurrent()) return stopPendingReply();
            if (!regeneration || regeneration.committed) notifyNewMessages();
            // 自动剔除不存在的表情包
            const stickerRegex = /\[(?:.*?的)?表情包：(.+?)\]/i;
            const stickerMatch = item.content.match(stickerRegex);
            if (stickerMatch) {
                const stickerName = stickerMatch[1].trim();
                const groups = (chat.stickerGroups || '').split(/[,，]/).map(s => s.trim()).filter(Boolean);
                let targetSticker = null;
                
                // 1. 优先在绑定分组中查找
                if (groups.length > 0) {
                    targetSticker = db.myStickers.find(s => groups.includes(s.group) && s.name === stickerName);
                }
                
                // 2. 兜底在所有表情包中查找
                if (!targetSticker) {
                    targetSticker = db.myStickers.find(s => s.name === stickerName);
                }
                
                // 3. 如果完全找不到，则剔除该消息
                if (!targetSticker) {
                    console.log(`[Auto-Filter] 剔除不存在的表情包: ${stickerName}`);
                    continue; 
                }
            }

            // Capture this photo before later replies can change the history tail.
            const photoMatch = item.content.match(/\[(.*?)发来的照片\/视频：(.*?)\]/);
            const scheduleAutoAirDrop = message => {
                if (!photoMatch || !chat.autoAirDropEnabled) return;
                setTimeout(() => {
                    if (replyIsCurrent() && currentChatId === targetChatId && currentChatType === targetChatType &&
                        chat.history.includes(message) && typeof receiveAirDropPhoto === 'function') receiveAirDropPhoto(message.id, true);
                }, 500);
            };

            // --- 视频/语音通话邀请检测 ---
            const callInviteRegex = /\[(.*?)向(.*?)发起了(视频|语音)通话\]/;
            const callInviteMatch = item.content.match(callInviteRegex);
            if (callInviteMatch) {
                const type = callInviteMatch[3] === '视频' ? 'video' : 'voice';
                // 触发来电界面
                if (window.VideoCallModule && typeof window.VideoCallModule.receiveCall === 'function') {
                    window.VideoCallModule.receiveCall(type, targetChatId, targetChatType);
                }
                // 不将此消息显示为普通气泡，或者显示为系统通知
                // 这里选择显示为系统通知样式的消息
                const message = {
                    id: `msg_${Date.now()}_${Math.random()}`,
                    role: 'system', // 使用 system 角色
                    content: item.content.trim(),
                    timestamp: Date.now()
                };
                appendReplyMessage(message);
                addMessageBubble(message, targetChatId, targetChatType);
                continue; // 跳过后续处理
            }

            if (targetChatType === 'private') {
                const char = db.characters.find(c => c.id === targetChatId);
                if (char && char.statusPanel && char.statusPanel.enabled && char.statusPanel.regexPattern) {
                    try {
                        let pattern = char.statusPanel.regexPattern;
                        let flags = 'gs'; 

                        const matchParts = pattern.match(/^\/(.*?)\/([a-z]*)$/);
                        if (matchParts) {
                            pattern = matchParts[1];
                            flags = matchParts[2] || 'gs';
                            if (!flags.includes('s')) flags += 's';
                        }

                        const panel = char.statusPanel, template = panel.replacePattern, configured = panel.regexPattern;
                        await prepareStatusRegexJobs([{source: pattern, flags, text: item.content}]);
                        if (!replyIsCurrent()) return stopPendingReply();
                        const regex = createStatusRegex(pattern, flags);
                        const match = char.statusPanel === panel && panel.enabled && panel.regexPattern === configured && panel.replacePattern === template
                            ? regex.exec(item.content) : null;
                    
                    if (match) {
                        const rawStatus = match[0];
                        
                        let html = char.statusPanel.replacePattern;
                        
                            // 使用正则一次性查找模板中的 $数字 并替换
    html = html.replace(/\$(\d+)/g, (fullMatch, groupIndex) => {
        const index = parseInt(groupIndex, 10);
        // 如果捕获组存在，则返回对应内容；否则保持原样
        return (match[index] !== undefined) ? escapeDisplayHtml(match[index]) : fullMatch;
    });


                        // Save to history
                        if (!char.statusPanel.history) char.statusPanel.history = [];
                        
                        // Add new status to the beginning
                        item.statusMessageId = `msg_${Date.now()}_${Math.random()}`;
                        char.statusPanel.history.unshift({
                            messageId: item.statusMessageId,
                            raw: rawStatus,
                            html: html,
                            timestamp: Date.now()
                        });

                        // Keep only last 20 items
                        if (char.statusPanel.history.length > 20) {
                            char.statusPanel.history = char.statusPanel.history.slice(0, 20);
                        }

                        char.statusPanel.currentStatusRaw = rawStatus;
                        char.statusPanel.currentStatusHtml = html;
                        
                        item.isStatusUpdate = true;
                        item.statusSnapshot = {
                            regex: pattern,
                            replacePattern: char.statusPanel.replacePattern
                        };
                        }
                    } catch (e) {
                        console.error("状态栏正则解析错误:", e);
                    }
                }
            }

            // 如果是后台模式，跳过延迟，直接处理
            if (!isBackground) {
                const delay = firstMessageProcessed ? (900 + Math.random() * 1300) : (400 + Math.random() * 400);
                const pacedFields = mutation.fields.map(field => ({field, value:mutation.clone(chat[field.key])}));
                await new Promise(resolve => {
                    const timer = setTimeout(done, delay);
                    function done() { signal?.removeEventListener('abort', abort); resolve(); }
                    function abort() { clearTimeout(timer); done(); }
                    signal?.addEventListener('abort', abort, { once: true });
                });
                if (!replyIsCurrent()) return stopPendingReply();
                
                for (const {field, value} of pacedFields) {
                    if (JSON.stringify(chat[field.key]) !== JSON.stringify(value)) field.before = mutation.clone(chat[field.key]);
                }
                rebaseReplyMutation();
                // 如果开启了多条消息提示音，且不是第一条消息（第一条已由系统默认逻辑播放），则播放提示音
                if (firstMessageProcessed && db.multiMsgSoundEnabled && db.globalReceiveSound) {
                    playSound(db.globalReceiveSound);
                }
            }
            firstMessageProcessed = true;

            const aiWithdrawRegex = /\[(.*?)撤回了一条消息：([\s\S]*?)\]/;
            const aiWithdrawRegexEn = /\[(?:system:\s*)?(.*?) withdrew a message\. Original: ([\s\S]*?)\]/;
            
            const withdrawMatch = item.content.match(aiWithdrawRegex) || item.content.match(aiWithdrawRegexEn);

            if (withdrawMatch) {
                const characterName = withdrawMatch[1];
                const originalContent = withdrawMatch[2].trim();

                // --- 【新增兜底机制】检查上一条消息是否为重复输出 ---
                if (chat.history.length > 0) {
                    const lastMsg = chat.history[chat.history.length - 1];
                    // 提取上一条消息的纯文本内容（剥离包装标签）
                    let lastMsgPureContent = lastMsg.content;
                    const textMatch = lastMsg.content.match(/\[.*?的消息[：:]([\s\S]+?)\]/);
                    if (textMatch) {
                        lastMsgPureContent = textMatch[1].trim();
                    } else {
                        lastMsgPureContent = lastMsgPureContent.trim();
                    }

                    // 检查内容是否匹配且发送者一致
                    const isSameContent = (lastMsgPureContent === originalContent);
                    let isSameSender = false;
                    if (targetChatType === 'private') {
                        isSameSender = (lastMsg.role === 'assistant');
                    } else {
                        const sender = chat.members.find(m => (m.realName === characterName || m.groupNickname === characterName));
                        isSameSender = (sender && lastMsg.senderId === sender.id);
                    }

                    if (isSameContent && isSameSender) {
                        console.log(`[Withdraw-Fallback] 检测到重复输出，移除上一条消息: ${lastMsg.id}`);
                        removedMessages.add(chat.history.pop()); // 从历史记录移除
                        // 从 DOM 移除
                        const lastMsgEl = messageArea.querySelector(`.message-wrapper[data-id="${lastMsg.id}"]`);
                        if (lastMsgEl) lastMsgEl.remove();
                    }
                }
                // ----------------------------------------------

                const normalContent = `[${characterName}的消息：${originalContent}]`;
                
                const message = {
                    id: `msg_${Date.now()}_${Math.random()}`,
                    role: 'assistant',
                    content: normalContent,
                    parts: [{type: 'text', text: normalContent}],
                    timestamp: Date.now(),
                    originalContent: originalContent, 
                    isWithdrawn: false 
                };

                if (targetChatType === 'group') {
                    const sender = chat.members.find(m => (m.realName === characterName || m.groupNickname === characterName));
                    if (sender) {
                        message.senderId = sender.id;
                    }
                }

                appendReplyMessage(message);
                addMessageBubble(message, targetChatId, targetChatType);
                
                setTimeout(async () => {
                    if (!replyIsCurrent()) return;
                    const withdrawal = beginChatMutation(chat, targetChatType, [message]);
                    message.isWithdrawn = true;
                    message.content = `[${characterName}撤回了一条消息：${originalContent}]`;
                    
                    if (!await saveChatMutation(withdrawal, '撤回状态保存失败，已恢复原消息')) return;
                    
                    if ((targetChatType === 'private' && currentChatId === chat.id) || 
                        (targetChatType === 'group' && currentChatId === chat.id)) {
                         renderMessages(false, true);
                    }
                }, 2000);

                continue; 
            }

            if (targetChatType === 'private') {
                const character = chat;
                const myName = character.myName;

                const aiQuoteRegex = new RegExp(`\\[${escapeMessageRegex(character.realName)}引用[“"](.*?)["”]并回复：([\\s\\S]*?)\\]`);
                const aiQuoteMatch = item.content.match(aiQuoteRegex);

                if (aiQuoteMatch) {
                    const quotedText = aiQuoteMatch[1];
                    const replyText = aiQuoteMatch[2];

                    const originalMessage = chat.history.slice().reverse().find(m => {
                        if (m.role === 'user') {
                            const userMessageMatch = m.content.match(/\[.*?的消息：([\s\S]+?)\]/);
                            const userMessageText = userMessageMatch ? userMessageMatch[1] : m.content;
                            return userMessageText.trim() === quotedText.trim();
                        }
                        return false;
                    });

                    if (originalMessage) {
                        const message = {
                            id: item.statusMessageId || `msg_${Date.now()}_${Math.random()}`,
                            role: 'assistant',
                            content: `[${character.realName}的消息：${replyText}]`,
                            parts: [{ type: 'text', text: `[${character.realName}的消息：${replyText}]` }],
                            timestamp: Date.now(),
                            isStatusUpdate: item.isStatusUpdate,
                            statusSnapshot: item.statusSnapshot,
                            quote: {
                                messageId: originalMessage.id,
                                senderId: 'user_me',
                                content: quotedText
                            }
                        };
                        appendReplyMessage(message);
                        addMessageBubble(message, targetChatId, targetChatType);
                    } else {
                        const message = {
                            id: item.statusMessageId || `msg_${Date.now()}_${Math.random()}`,
                            role: 'assistant',
                            content: `[${character.realName}的消息：${replyText}]`,
                            parts: [{ type: 'text', text: `[${character.realName}的消息：${replyText}]` }],
                            timestamp: Date.now(),
                            isStatusUpdate: item.isStatusUpdate,
                            statusSnapshot: item.statusSnapshot
                        };
                        appendReplyMessage(message);
                        addMessageBubble(message, targetChatId, targetChatType);
                    }
                } else {
                    const receivedTransferRegex = new RegExp(`\\[${escapeMessageRegex(character.realName)}的转账：.*?元；备注：.*?\\]`);
                    const giftRegex = new RegExp(`\\[${escapeMessageRegex(character.realName)}送来的礼物：.*?\\]`);

                    const message = {
                        id: item.statusMessageId || `msg_${Date.now()}_${Math.random()}`,
                        role: 'assistant',
                        content: item.content.trim(),
                        parts: [{type: item.type, text: item.content.trim()}],
                        timestamp: Date.now(),
                        isStatusUpdate: item.isStatusUpdate,
                        statusSnapshot: item.statusSnapshot
                    };

                    if (receivedTransferRegex.test(message.content)) {
                        message.transferStatus = 'pending';
                    } else if (giftRegex.test(message.content)) {
                        message.giftStatus = 'sent';
                    }

                    appendReplyMessage(message);
                    scheduleAutoAirDrop(message);
                    addMessageBubble(message, targetChatId, targetChatType);
                    patPatSourceReplyId = message.id;
                }

            } else if (targetChatType === 'group') {
                const group = chat;
                
                // --- 私聊通知 (不拦截) ---
                if (group.allowGossip && typeof handleGossipMessage === 'function') {
                    handleGossipMessage(group, item.content);
                }

                // 优先检查是否为私聊消息
                const privateRegex = /^\[Private: (.*?) -> (.*?): ([\s\S]+?)\]$/;
                const privateEndRegex = /^\[Private-End: (.*?) -> (.*?)\]$/;
                
                if (privateRegex.test(item.content) || privateEndRegex.test(item.content)) {
                    const match = item.content.match(privateRegex) || item.content.match(privateEndRegex);
                    let senderId = 'unknown';
                    
                    if (match) {
                        const senderName = match[1];
                        // 尝试匹配发送者
                        if (senderName === group.me.nickname) {
                            senderId = 'user_me';
                        } else {
                            const sender = group.members.find(m => m.realName === senderName || m.groupNickname === senderName);
                            if (sender) senderId = sender.id;
                        }
                    }

                    const message = {
                        id: `msg_${Date.now()}_${Math.random()}`,
                        role: 'assistant',
                        content: item.content.trim(),
                        parts: [{type: item.type, text: item.content.trim()}],
                        timestamp: Date.now(),
                        senderId: senderId
                    };
                    appendReplyMessage(message);
                    addMessageBubble(message, targetChatId, targetChatType);
                    continue; // 私聊消息处理完毕，跳过后续普通消息匹配
                }

                const groupTransferRegex = /\[(.*?)\s*向\s*(.*?)\s*转账：([\d.,]+)元；备注：(.*?)\]/;
                const transferMatch = item.content.match(groupTransferRegex);

                const r = /\[(.*?)((?:的消息|的语音|发送的表情包|发来的照片\/视频))：/;
                const nameMatch = item.content.match(r);
                
                if (transferMatch) {
                    const senderName = transferMatch[1];
                    const sender = group.members.find(m => (m.realName === senderName || m.groupNickname === senderName));
                    if (sender) {
                        const message = {
                            id: `msg_${Date.now()}_${Math.random()}`,
                            role: 'assistant',
                            content: item.content.trim(),
                            parts: [{type: item.type, text: item.content.trim()}],
                            timestamp: Date.now(),
                            senderId: sender.id,
                            transferStatus: 'pending'
                        };
                        appendReplyMessage(message);
                        addMessageBubble(message, targetChatId, targetChatType);
                    }
                } else if (nameMatch || item.char) {
                    const senderName = item.char || (nameMatch[1]);
                    const sender = group.members.find(m => (m.realName === senderName || m.groupNickname === senderName));
                    console.log('[群消息归属]', { matched: Boolean(sender) });
                    if (sender) {
                        const message = {
                            id: `msg_${Date.now()}_${Math.random()}`,
                            role: 'assistant',
                            content: item.content.trim(),
                            parts: [{type: item.type, text: item.content.trim()}],
                            timestamp: Date.now(),
                            senderId: sender.id
                        };
                        appendReplyMessage(message);
                        scheduleAutoAirDrop(message);
                        addMessageBubble(message, targetChatId, targetChatType);
                    }
                }
            }
        }

        if (!replyIsCurrent()) return stopPendingReply();
        if ((rolePatPatAction || rolePatPatSuffix) && replyIsCurrent()) {
            const patMessage = window.UvUPatPat.createRoleEventMessage(chat, {
                action: rolePatPatAction, suffix: rolePatPatSuffix, sourceReplyId: patPatSourceReplyId
            });
            if (patMessage) {
                appendReplyMessage(patMessage);
                addMessageBubble(patMessage, targetChatId, targetChatType);
            }
        }
        for (const file of documentReply.files) {
            const message = documentMessage(file, 'assistant');
            appendReplyMessage(message);
            addMessageBubble(message, targetChatId, targetChatType);
        }
        if (!await savePendingReply()) return false;
        if (targetChatType === 'private' && replyIsCurrent()) window.UvUMomentsAI?.afterReply(chat, socialPostIds);
        notifyNewMessages();
        renderChatList();

        // 触发独立的电量检查（不阻塞主流程）
        if (window.BatteryInteraction && typeof window.BatteryInteraction.triggerIndependentCheck === 'function') {
            window.BatteryInteraction.triggerIndependentCheck(chat);
        }
    }
    if (musicPlan?.invitations?.length && replyIsCurrent() && window.UvUMusicChat) {
        try { await window.UvUMusicChat.consumeReply(musicResponse, chat, musicPlan); }
        catch (error) { console.warn('Music invitation update failed'); }
    }
    return true;
}

async function handleRegenerate() {
    if (isGenerating) return;
    const relationshipChat = currentChatType === 'private' && db.characters.find(c => c.id === currentChatId);
    if (relationshipChat && typeof relationshipCanChat === 'function' && !relationshipCanChat(relationshipChat)) {
        showToast('请先恢复好友关系，再重新生成回复');
        return;
    }

    const chat = (currentChatType === 'private')
        ? db.characters.find(c => c.id === currentChatId)
        : db.groups.find(g => g.id === currentChatId);

    if (!chat || !chat.history || chat.history.length === 0) {
        showToast('没有可供重新生成的内容。');
        return;
    }

    const lastUserMessageIndex = chat.history.map(m => m.role).lastIndexOf('user');

    if (lastUserMessageIndex === -1 || lastUserMessageIndex === chat.history.length - 1) {
        showToast('AI尚未回复，无法重新生成。');
        return;
    }

    const target = captureChatSendTarget();
    const lastUserId = chat.history[lastUserMessageIndex].id;
    const sourceTurn = JSON.stringify(chat.history.slice(lastUserMessageIndex));
    const sourceLength = chat.history.length - lastUserMessageIndex;
    let reselectMemory = false;
    const memorySettings = typeof getAutoMemorySettings === 'function' ? getAutoMemorySettings(chat) : null;
    const onReselect = memorySettings?.vectorSearchEnabled && memorySettings.vectorReuseRegeneration
        ? () => { reselectMemory = true; } : undefined;
    const guidance = await showRegenerateGuidanceDialog(onReselect);
    if (guidance === null) return;
    if (!isChatTargetVisible(target) || isGenerating || chat.history[lastUserMessageIndex]?.id !== lastUserId) return;
    if (JSON.stringify(chat.history.slice(lastUserMessageIndex)) !== sourceTurn) {
        showToast('聊天内容已有变化，请重新打开“重回”后再试');
        return;
    }
    const messages = new Set(chat.history.slice(lastUserMessageIndex + 1)
        .filter(message => message.role === 'assistant' && !message.isPatPatEvent && !message.isSystem && !message.isWithdrawn &&
            !String(message.content || '').startsWith('[system-display:')));
    if (![...messages].some(message => !message.isThinking && !message.isStatusUpdate)) {
        showToast('未找到AI的回复，无法重新生成。');
        return;
    }
    const regeneration = {
        messages,
        committed: false,
        isCurrent: () => regeneration.committed || (isChatSendTargetValid(target) &&
            JSON.stringify(chat.history.slice(lastUserMessageIndex, lastUserMessageIndex + sourceLength)) === sourceTurn)
    };
    await getAiReply(target.chatId, target.type, false, guidance, { regeneration, ...(reselectMemory ? { reselectMemory } : {}) });
}

function showRegenerateGuidanceDialog(onReselectMemory) {
    const overlay = document.createElement('div');
    overlay.className = 'feature-dialog regenerate-guidance-dialog';
    overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', '重新生成回复');
    overlay.innerHTML = '<div class="feature-dialog-card regenerate-guidance-card"><textarea rows="6" placeholder="写下希望调整的方向；留空则直接重回。" aria-label="回复修改方向"></textarea><footer><button type="button" data-action="cancel">取消</button><button type="button" data-action="reroll">重回</button></footer></div>';
    const textarea = overlay.querySelector('textarea');
    let reselect;
    if (onReselectMemory) {
        const label = document.createElement('label');
        label.className = 'auto-memory-check';
        reselect = document.createElement('input');
        reselect.type = 'checkbox';
        label.append(reselect, document.createTextNode('重新选择记忆'));
        textarea.after(label);
    }
    let resolve;
    const result = new Promise(done => { resolve = done; });
    const close = value => { overlay.remove(); resolve(value); };
    overlay.addEventListener('click', event => {
        const action = event.target.closest?.('[data-action]')?.dataset.action;
        if (action === 'cancel') close(null);
        if (action === 'reroll') {
            if (reselect?.checked) onReselectMemory();
            close(textarea.value.trim());
        }
        if (event.target === overlay) close(null);
    });
    overlay.addEventListener('keydown', event => {
        if (event.key === 'Escape') { event.preventDefault(); close(null); }
    });
    document.body.appendChild(overlay); textarea.focus();
    return result;
}
