// --- 隔空投送 (AirDrop) 生图逻辑 ---
let airDropCurrentView = null;
let airDropDetailsView = null;
let airDropHistoryView = null;
const airDropPendingTasks = new Set();
let airDropCooldownRevision = 0;

function captureAirDropTarget(chat) {
    return { chat, type: db.groups.includes(chat) ? 'group' : 'private', archiveId: chat.activeArchiveId };
}

function isAirDropTargetAvailable(target) {
    const items = target.type === 'group' ? db.groups : db.characters;
    return items.includes(target.chat) && (target.archiveId === undefined ||
        target.chat.activeArchiveId === target.archiveId ||
        target.chat.archives?.some(archive => archive.id === target.archiveId));
}

function isAirDropViewVisible(view) {
    return airDropCurrentView === view && isAirDropTargetAvailable(view) &&
        currentChatId === view.chat.id && currentChatType === view.type &&
        view.chat.activeArchiveId === view.archiveId &&
        document.getElementById('chat-room-screen').classList.contains('active') &&
        document.getElementById('airdrop-modal').classList.contains('visible');
}

function closeAirDropView(view) {
    if (airDropCurrentView !== view) return;
    airDropCurrentView = null;
    airDropDetailsView = null;
    document.getElementById('airdrop-details-modal').classList.remove('visible');
    document.getElementById('airdrop-modal').classList.remove('visible');
    document.getElementById('airdrop-result-area').style.display = 'none';
    document.getElementById('airdrop-loading').style.display = 'none';
    document.getElementById('airdrop-window').classList.remove('collapsed');
}

function beginAirDropView(chat) {
    const view = { ...captureAirDropTarget(chat), busy: false };
    airDropCurrentView = view;
    airDropDetailsView = null;
    airDropHistoryView = null;
    document.getElementById('airdrop-history-modal').classList.remove('visible');
    document.getElementById('airdrop-details-modal').classList.remove('visible');
    document.getElementById('airdrop-close-btn').onclick = () => closeAirDropView(view);
    document.getElementById('airdrop-header').onclick = () => {
        if (isAirDropViewVisible(view) && view.busy) {
            document.getElementById('airdrop-window').classList.toggle('collapsed');
        }
    };
    // The original collapsed style hides the header; the visible loading pill is the expand target.
    document.getElementById('airdrop-loading').onclick = () => {
        if (isAirDropViewVisible(view) && view.busy) {
            document.getElementById('airdrop-window').classList.remove('collapsed');
        }
    };
    return view;
}

function showAirDropTaskError(view, label, error) {
    console.error(label, error.message);
    if (isAirDropViewVisible(view)) {
        document.getElementById('airdrop-window').classList.remove('collapsed');
        document.getElementById('airdrop-loading').style.display = 'none';
        document.getElementById('airdrop-error').style.display = 'block';
        document.getElementById('airdrop-error-text').textContent = `${label}: ${error.message}`;
    } else {
        closeAirDropView(view);
        showToast(`${label}: ${error.message}`);
    }
}

async function receiveAirDropPhoto(messageId, isAuto = false) {
    const chat = (currentChatType === 'private') ? db.characters.find(c => c.id === currentChatId) : db.groups.find(g => g.id === currentChatId);
    if (!chat) return;

    // --- 冷却时间校验 ---
    const settings = db.workshopSettings || {};
    const rateLimit = settings.rateLimit !== undefined ? Number(settings.rateLimit) : 45;
    const lastGenTime = settings.lastGenerationTime || 0;
    const now = Date.now();
    
    if (now - lastGenTime < rateLimit * 1000) {
        const remaining = Math.ceil((rateLimit * 1000 - (now - lastGenTime)) / 1000);
        showToast(`生图冷却中，请等待 ${remaining} 秒`);
        return;
    }
    // -------------------

    const message = chat.history.find(m => m.id === messageId);
    if (!message) return;
    const photoArchiveId = chat.activeArchiveId;
    const taskKey = JSON.stringify(['receive', currentChatType, chat.id, photoArchiveId, messageId]);
    if (airDropPendingTasks.has(taskKey)) {
        showToast('这张照片正在接收中');
        return;
    }
    const view = beginAirDropView(chat);

    const charName = chat.remarkName || chat.name;

    // 1. 显示 AirDrop 弹窗
    const modal = document.getElementById('airdrop-modal');
    const subtitle = document.getElementById('airdrop-subtitle');
    const actions = document.getElementById('airdrop-actions');
    const loading = document.getElementById('airdrop-loading');
    const loadingText = document.getElementById('airdrop-loading-text');
    const errorDiv = document.getElementById('airdrop-error');

    subtitle.textContent = `${charName} 想要共享1张照片`;
    actions.style.display = 'flex';
    loading.style.display = 'none';
    errorDiv.style.display = 'none';
    document.getElementById('airdrop-result-area').style.display = 'none';
    document.getElementById('airdrop-window').classList.remove('collapsed');
    modal.classList.add('visible');

    // 绑定拒绝按钮
    const rejectBtn = document.getElementById('airdrop-reject-btn');
    rejectBtn.onclick = () => {
        closeAirDropView(view);
    };

    // 绑定关闭按钮 (错误时显示)
    const closeBtn = document.getElementById('airdrop-close-btn');
    closeBtn.onclick = () => {
        closeAirDropView(view);
    };

    const windowEl = document.getElementById('airdrop-window');

    // 绑定接受按钮
    const acceptBtn = document.getElementById('airdrop-accept-btn');
    acceptBtn.onclick = async () => {
        if (!isAirDropViewVisible(view) || view.busy || airDropPendingTasks.has(taskKey)) return;
        view.busy = true;
        airDropPendingTasks.add(taskKey);
        actions.style.display = 'none';
        loading.style.display = 'flex';
        errorDiv.style.display = 'none';
        
        // 自动折叠
        windowEl.classList.add('collapsed');

        try {
            // 阶段 1: LLM 扩写
            loadingText.textContent = '正在建立连接';
            const tags = await generateTagsFromDescription(chat, messageId);
            
            if (!tags || tags.trim() === '') {
                throw new Error("LLM 未返回有效的提示词，已取消生图");
            }
            if (!isAirDropTargetAvailable(view)) throw new Error('原角色或存档已移除，已取消接收');
            
            // 阶段 2: NovelAI 生图
            if (isAirDropViewVisible(view)) loadingText.textContent = '正在接收中';
            const base64Image = await generateImageFromTags(tags, chat);

            // 阶段 3: 保存并展示
            if (!isAirDropTargetAvailable(view)) throw new Error('原角色或存档已移除，未保存照片');
            const savedPhoto = await saveAirDropPhoto(chat.id, base64Image, tags, { archiveId: photoArchiveId, messageId });
            globalThis.UvULifeBus?.record(globalThis.UvUCalendar?.owner({ id: chat.id, activeArchiveId: photoArchiveId }), 'airdrop.accepted', { messageId }, 'airdrop', String(savedPhoto.id || messageId));
            if (chat.activeArchiveId === photoArchiveId && typeof checkCharacterAvatar === 'function' && db.characters.includes(chat)) {
                checkCharacterAvatar(chat).catch(error => console.warn('Generated avatar check failed:', error.message));
            }
            
            // 更新最后生图时间
            if (!db.workshopSettings) db.workshopSettings = {};
            const settingsToSave = db.workshopSettings;
            const previousTime = settingsToSave.lastGenerationTime;
            const completedTime = Date.now();
            const cooldownRevision = ++airDropCooldownRevision;
            settingsToSave.lastGenerationTime = completedTime;
            try { await saveData(); }
            catch (error) {
                if (airDropCooldownRevision === cooldownRevision && settingsToSave.lastGenerationTime === completedTime) settingsToSave.lastGenerationTime = previousTime;
                console.warn('照片已保存，但冷却时间保存失败:', error.message);
                showToast('照片已存入相册，但冷却时间保存失败');
            }
            
            // 检查是否还在当前聊天室
            if (isAirDropViewVisible(view)) {
                showAirDropPreview(savedPhoto, chat);
            } else {
                closeAirDropView(view);
                showToast(`已收到 ${charName} 的隔空投送照片，已存入TA相册`);
            }

        } catch (error) {
            showAirDropTaskError(view, '接收失败', error);
        } finally {
            view.busy = false;
            airDropPendingTasks.delete(taskKey);
        }
    };

    // 如果是自动触发，直接调用接受按钮的点击事件
    if (isAuto) {
        acceptBtn.onclick();
    }
}

async function generateTagsFromDescription(chat, messageId) {
    const apiConfig = resolveWorkshopLlmApiConfig();

    let {url, key, model, provider} = apiConfig;
    if (!url || !key || !model) {
        throw new Error("未配置聊天 API，无法进行提示词扩写");
    }
    if (url.endsWith('/')) url = url.slice(0, -1);

    // 1. 截取上下文 (当前消息及之前的 29 条)
    const targetIndex = chat.history.findIndex(m => m.id === messageId);
    if (targetIndex === -1) throw new Error("未找到触发消息");
    
    const startIndex = Math.max(0, targetIndex - 29);
    let historySlice = chat.history.slice(startIndex, targetIndex + 1);
    
    // 过滤掉不应进入上下文的消息
    historySlice = historySlice.filter(m => !m.isContextDisabled && !m.isThinking);

    // 2. 格式化上下文文本
    let contextText = "";
    let lastMsgTimeForAI = 0;
    
    historySlice.forEach(msg => {
        const currentMsgTime = msg.timestamp;
        const timeDiff = currentMsgTime - lastMsgTimeForAI;
        const isSameDay = new Date(currentMsgTime).toDateString() === new Date(lastMsgTimeForAI).toDateString();
        
        if (lastMsgTimeForAI === 0 || timeDiff > 20 * 60 * 1000 || !isSameDay) {
            const dateObj = new Date(currentMsgTime);
            const timeStr = `${pad(dateObj.getMonth() + 1)}-${pad(dateObj.getDate())} ${pad(dateObj.getHours())}:${pad(dateObj.getMinutes())}`;
            contextText += `[${timeStr}]\n`;
        }
        lastMsgTimeForAI = currentMsgTime;

        let senderName = msg.role === 'user' ? chat.myName : chat.realName;
        if (chat.type === 'group' && msg.senderId) {
            if (msg.senderId === 'user_me') {
                senderName = chat.me.nickname;
            } else {
                const sender = chat.members.find(m => m.id === msg.senderId);
                if (sender) senderName = sender.realName || sender.groupNickname;
            }
        }

        let content = msg.content;
        if (msg.parts && msg.parts.length > 0) {
            content = msg.parts.map(p => p.text || '[图片]').join('');
        }
        
        // 简单清理系统标签
        content = content.replace(/^\[system:.*?\]\s*/, '').replace(/^\(时间:.*?\)\s*/, '');
        
        contextText += `${senderName}: ${content}\n`;
    });

    // 3. 确定当前主要角色
    let currentMainCharacter = chat.realName; // 默认
    const targetMessage = chat.history.find(m => m.id === messageId);
    if (targetMessage) {
        if (targetMessage.role === 'user') {
            currentMainCharacter = chat.myName;
            if (chat.type === 'group' && targetMessage.senderId === 'user_me') {
                currentMainCharacter = chat.me.nickname;
            }
        } else {
            if (chat.type === 'group' && targetMessage.senderId) {
                const sender = chat.members.find(m => m.id === targetMessage.senderId);
                if (sender) currentMainCharacter = sender.realName || sender.groupNickname;
            }
        }
    }

    // 4. 构建 Messages
    let messages = [];
    
    // 根据生图 provider 选择预设组
    let presetGroups = [];
    let activeGroupId = null;
    const imageProvider = db.workshopSettings?.provider || 'novelai';
    
    if (imageProvider === 'gpt') {
        presetGroups = db.workshopSettings?.gptLlmPresetGroups || [];
        activeGroupId = db.workshopSettings?.activeGptLlmPresetGroupId;
    } else {
        presetGroups = db.workshopSettings?.llmPresetGroups || [];
        activeGroupId = db.workshopSettings?.activeLlmPresetGroupId;
    }
    
    if (presetGroups.length > 0 && activeGroupId) {
        const activeGroup = presetGroups.find(g => g.id === activeGroupId);
        if (activeGroup && activeGroup.prompts) {
            // 准备标签列表字符串 (仅 GPT 模式可能用到)
            let tagsListStr = '';
            if (imageProvider === 'gpt' && db.workshopSettings?.gptTags) {
                tagsListStr = db.workshopSettings.gptTags.filter(t => t.enabled !== false).map(t => t.name).join(', ');
            }

            activeGroup.prompts.filter(p => p.enabled).forEach(p => {
                let content = p.content;
                content = content.replace(/\{\{context\}\}/g, contextText);
                content = content.replace(/\{\{角色设定\}\}/g, chat.persona || '无');
                content = content.replace(/\{\{当前主要角色\}\}/g, currentMainCharacter);
                content = content.replace(/\{\{角色真名\}\}/g, chat.realName);
                
                // 替换标签列表
                if (content.includes('{{标签列表}}')) {
                    content = content.replace(/\{\{标签列表\}\}/g, tagsListStr || '无可用标签');
                }
                
                // 合并相邻的同 role 条目
                if (messages.length > 0 && messages[messages.length - 1].role === p.role) {
                    messages[messages.length - 1].content += '\n\n' + content;
                } else {
                    messages.push({ role: p.role, content: content });
                }
            });
        }
    }
    
    // 兜底：如果没有配置预设，使用默认的
    if (messages.length === 0) {
        messages = [
            {role: 'system', content: '你是一个专业的AI绘画提示词（Prompt）生成专家，精通 Danbooru 标签语法。\n你的任务是将用户输入的【画面描述】翻译并扩写为高质量的英文提示词标签，用于 NovelAI 图像生成。\n\n【扩写与输出规则】\n1. 格式限制：仅输出英文标签，全部小写，用英文逗号和空格分隔。绝对不要输出任何中文、解释性文字、前言后语或多余的标点。\n2. 结构顺序：按照“主体特征, 服装, 动作/姿势, 表情, 背景环境, 光影/视角”的顺序排列。\n3. 细节脑补：如果用户的描述较简略，请根据语境合理脑补细节（例如：补充 cinematic lighting, detailed background, depth of field 等增强画质的词汇）。\n4. 视角与构图：根据描述自动推断合适的构图词（如 selfie, cowboy shot, looking at viewer, from above 等）。\n5. 风格词：自动在末尾加上 masterpiece, best quality, highly detailed, ultra-detailed。'},
            {role: 'user', content: `<参考资料>\n${contextText}\n</参考资料>\n请根据参考资料中最后一条消息的画面描述，结合前文语境，生成英文提示词标签。直接输出转换后的英文标签。`}
        ];
    }

    console.log('AirDrop 提示词扩写请求', { provider, messageCount: messages.length });

    const requestBody = {
        model: model,
        messages: messages,
        stream: false,
        temperature: apiConfig.temperatureEnabled !== false && Number.isFinite(Number(apiConfig.temperature))
            ? Number(apiConfig.temperature)
            : 0.7
    };

    if (provider === 'gemini') {
        requestBody.contents = messages.filter(message => message.role !== 'system').map(message => ({
            role: message.role === 'assistant' ? 'model' : 'user', parts: [{text: message.content}]
        }));
        if (!requestBody.contents.length) requestBody.contents = [{role: 'user', parts: [{text:
            `<参考资料>\n${contextText}\n</参考资料>\n请根据参考资料中最后一条消息的画面描述，结合前文语境，生成英文提示词标签。直接输出转换后的英文标签。`
        }]}];
        const systemText = messages.filter(message => message.role === 'system').map(message => message.content).join('\n\n');
        if (systemText) requestBody.system_instruction = {parts: [{text: systemText}]};
        delete requestBody.messages;
    }

    const endpoint = (provider === 'gemini') ? `${url}/v1beta/models/${model}:generateContent?key=${getRandomValue(key)}` : resolveChatCompletionsEndpoint(url);
    const headers = (provider === 'gemini') ? {'Content-Type': 'application/json'} : {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`
    };

    const response = await fetch(endpoint, {
        method: 'POST',
        headers: headers,
        body: JSON.stringify(requestBody)
    });

    if (!response.ok) {
        throw new Error(`LLM API 请求失败 (${response.status})`);
    }

    const data = parseAiResponseJson(await response.text());
    let text = extractAiResponseText(data, provider);
    
    console.log('AirDrop 提示词扩写完成', { textLength: text.length });
    
    // 尝试提取 <image> 标签内的内容
    const imageTagMatch = text.match(/<image>([\s\S]*?)<\/image>/i);
    if (imageTagMatch && imageTagMatch[1]) {
        text = imageTagMatch[1];
    }
    
    // 清理可能包含的 markdown 代码块标记
    text = text.replace(/```[\s\S]*?\n/g, '').replace(/```/g, '').trim();
    return text;
}

async function generateImageFromTags(llmTags, chat, regenerateAttempt = 0) {
    const settings = db.workshopSettings;
    if (!settings) {
        throw new Error("未配置绘图工坊 API，请先在工坊中完成设置");
    }
    
    if (typeof window.executeImageGeneration !== 'function') {
        throw new Error("未找到统一生图函数 window.executeImageGeneration");
    }

    // 优先使用角色专属绘图预设 (仅在 NovelAI 模式下生效)
    let finalSettings = { ...settings };
    const provider = settings.provider || 'novelai';
    if (provider === 'novelai' && chat.exclusiveWorkshopPromptPreset) {
        const preset = (db.workshopPromptPresets || []).find(p => p.id === chat.exclusiveWorkshopPromptPreset);
        if (preset) {
            finalSettings.positivePrompt = preset.positive || '';
            finalSettings.characterPrompt = preset.character || '';
            finalSettings.negativePrompt = preset.negative || '';
        }
    }

    const { imageData } = await window.executeImageGeneration(finalSettings, llmTags, {
        regenerateAttempt
    });
    return imageData;
}

async function saveAirDropPhoto(charId, base64Image, prompt = '', scope = {}) {
    if (!dexieDB) throw new Error('相册数据库尚未就绪，请稍后重试');
    if (typeof base64Image !== 'string' || !base64Image.trim()) throw new Error('生图接口没有返回有效图片');
    const photoItem = {
        charId: charId,
        timestamp: Date.now(),
        image: base64Image,
        ...(scope.archiveId !== undefined ? { archiveId: scope.archiveId, messageId: scope.messageId } : {}),
        prompt: prompt
    };
    const id = await dexieDB.characterPhotos.add(photoItem);
    return { ...photoItem, id };
}

// 统一的 AirDrop 预览窗口逻辑
function showAirDropPreview(photoItem, chat) {
    const view = beginAirDropView(chat);
    const modal = document.getElementById('airdrop-modal');
    const subtitle = document.getElementById('airdrop-subtitle');
    const actions = document.getElementById('airdrop-actions');
    const loading = document.getElementById('airdrop-loading');
    const errorDiv = document.getElementById('airdrop-error');
    const resultArea = document.getElementById('airdrop-result-area');
    const previewImg = document.getElementById('airdrop-preview-img');
    const windowEl = document.getElementById('airdrop-window');

    const charName = chat.remarkName || chat.name;
    subtitle.textContent = `${charName} 的隔空投送记录`;
    
    actions.style.display = 'none';
    loading.style.display = 'none';
    errorDiv.style.display = 'none';
    windowEl.classList.remove('collapsed');
    
    const { href: src, extension, remote } = workshopImageDownload(photoItem.image);
    const previewContainer = document.getElementById('airdrop-preview-container');
    const status = document.getElementById('airdrop-preview-status');
    const saveBtn = document.getElementById('airdrop-save-btn');
    const loadPreview = () => {
        saveBtn.disabled = true;
        previewContainer.setAttribute('aria-label', '正在加载投送照片');
        previewContainer.setAttribute('aria-busy', 'true');
        previewImg.style.display = 'none';
        status.textContent = '正在加载照片…';
        status.hidden = false;
        previewImg.src = src;
    };
    previewImg.onload = previewImg.onerror = () => {
        if (!isAirDropViewVisible(view) || view.busy || !previewImg.complete) return;
        previewContainer.removeAttribute('aria-busy');
        if (previewImg.naturalWidth) {
            previewImg.style.removeProperty('display');
            status.hidden = true;
            saveBtn.disabled = false;
            previewContainer.setAttribute('aria-label', '查看原图');
        } else {
            status.textContent = remote ? '图片加载失败，可能是网络问题或链接已过期。点按重试' : '图片数据无法读取。点按重试';
            previewContainer.setAttribute('aria-label', '重新加载投送照片');
        }
    };
    loadPreview();
    resultArea.style.display = 'flex';
    modal.classList.add('visible');

    // 绑定预览图点击事件，打开全屏查看器
    previewContainer.onclick = () => {
        if (!isAirDropViewVisible(view) || view.busy) return;
        if (previewContainer.hasAttribute('aria-busy')) return;
        if (!status.hidden) return loadPreview();
        const fullModal = document.getElementById('full-image-modal');
        const fullImg = document.getElementById('full-image-view');
        fullImg.src = src;
        fullModal.classList.add('visible');
        
        const fullModalCloseBtn = document.getElementById('close-full-image-btn');
        if (fullModalCloseBtn) {
            fullModalCloseBtn.onclick = () => {
                fullModal.classList.remove('visible');
            };
        }
    };

    // 绑定保存按钮
    saveBtn.onclick = () => {
        if (!isAirDropViewVisible(view) || view.busy || saveBtn.disabled) return;
        const a = document.createElement('a');
        a.href = src;
        a.download = remote ? '' : `airdrop_${photoItem.timestamp}.${extension}`;
        // Cross-origin links may open instead of downloading. Keep the chat open.
        if (remote) {
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
        }
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        if (!remote) showToast('已发起下载');
    };

    // 绑定重新生成按钮
    const regenerateBtn = document.getElementById('airdrop-regenerate-btn');
    regenerateBtn.onclick = async () => {
        const taskKey = JSON.stringify(['regenerate', view.type, chat.id, photoItem.id]);
        if (!isAirDropViewVisible(view) || view.busy || airDropPendingTasks.has(taskKey)) return;
        view.busy = true;
        airDropPendingTasks.add(taskKey);
        resultArea.style.display = 'none';
        loading.style.display = 'flex';
        windowEl.classList.add('collapsed');
        const loadingText = document.getElementById('airdrop-loading-text');
        
        try {
            const photoTarget = { ...view, archiveId: photoItem.archiveId ?? view.archiveId };
            if (!isAirDropTargetAvailable(photoTarget)) throw new Error('原角色或存档已移除，无法重新生成');
            loadingText.textContent = '正在重新生成';
            const currentPrompt = photoItem.prompt || '';
            if (!currentPrompt) throw new Error("缺少提示词，无法重新生成");
            
            const base64Image = await generateImageFromTags(currentPrompt, chat, 1);
            if (!isAirDropTargetAvailable(photoTarget)) throw new Error('原角色或存档已移除，未保存照片');
            const savedPhoto = await saveAirDropPhoto(chat.id, base64Image, currentPrompt, { archiveId: photoItem.archiveId, messageId: photoItem.messageId });
            
            if (isAirDropViewVisible(view)) {
                showAirDropPreview(savedPhoto, chat);
            } else {
                closeAirDropView(view);
                showToast(`${charName} 的新照片已存入TA相册`);
            }
        } catch (error) {
            showAirDropTaskError(view, '生成失败', error);
        } finally {
            view.busy = false;
            airDropPendingTasks.delete(taskKey);
        }
    };

    // 绑定详情按钮
    const detailsBtn = document.getElementById('airdrop-details-btn');
    detailsBtn.onclick = () => {
        if (!isAirDropViewVisible(view) || view.busy) return;
        const detailsView = { busy: false };
        airDropDetailsView = detailsView;
        const detailsModal = document.getElementById('airdrop-details-modal');
        const textarea = document.getElementById('airdrop-prompt-textarea');
        const promptSaveBtn = document.getElementById('airdrop-prompt-save-btn');
        promptSaveBtn.disabled = false;
        textarea.value = photoItem.prompt || '';
        detailsModal.classList.add('visible');

        document.getElementById('airdrop-prompt-close-btn').onclick = () => {
            if (airDropDetailsView !== detailsView) return;
            airDropDetailsView = null;
            detailsModal.classList.remove('visible');
        };

        promptSaveBtn.onclick = async () => {
            if (airDropDetailsView !== detailsView || detailsView.busy) return;
            const newPrompt = textarea.value.trim();
            detailsView.busy = true;
            promptSaveBtn.disabled = true;
            try {
                if (!isAirDropTargetAvailable(view)) throw new Error('原角色或存档已移除，无法保存提示词');
                // Only update an existing row; do not resurrect a concurrently deleted photo.
                const updated = await dexieDB.characterPhotos.update(photoItem.id, { prompt: newPrompt });
                if (!updated) throw new Error('照片已移除，请重新打开相册');
                photoItem.prompt = newPrompt;
                if (airDropDetailsView === detailsView) {
                    airDropDetailsView = null;
                    detailsModal.classList.remove('visible');
                }
                showToast('提示词已保存');
            } catch (error) {
                console.error('AirDrop 提示词保存失败:', error.message);
                showToast(`提示词保存失败: ${error.message}`);
            } finally {
                detailsView.busy = false;
                if (airDropDetailsView === detailsView) promptSaveBtn.disabled = false;
            }
        };
    };

    // 绑定相册按钮
    const galleryBtn = document.getElementById('airdrop-gallery-btn');
    galleryBtn.onclick = () => {
        closeAirDropView(view);
        openAirDropHistory(chat.id);
    };

    // 绑定结果关闭按钮
    const resultCloseBtn = document.getElementById('airdrop-result-close-btn');
    resultCloseBtn.onclick = () => {
        closeAirDropView(view);
    };
}

async function openAirDropHistory(charId) {
    const modal = document.getElementById('airdrop-history-modal');
    const grid = document.getElementById('airdrop-history-grid');
    const closeBtn = document.getElementById('airdrop-history-close-btn');
    const chat = (currentChatType === 'group' ? db.groups : db.characters).find(item => item.id === charId);
    if (!chat) return;
    const view = { ...captureAirDropTarget(chat) };
    airDropHistoryView = view;
    const ownsHistory = () => airDropHistoryView === view && modal.classList.contains('visible') &&
        (view.type === 'group' ? db.groups : db.characters).includes(chat);

    closeBtn.onclick = () => {
        if (airDropHistoryView !== view) return;
        airDropHistoryView = null;
        modal.classList.remove('visible');
    };

    grid.innerHTML = '<div class="airdrop-album-status" role="status">加载中...</div>';
    modal.classList.add('visible');

    try {
        if (!dexieDB) throw new Error('相册数据库尚未就绪');
        const photos = await dexieDB.characterPhotos.where('charId').equals(charId).reverse().sortBy('timestamp');
        if (!ownsHistory()) return;
        
        grid.innerHTML = '';
        if (photos.length === 0) {
            grid.innerHTML = '<div class="airdrop-album-status" role="status">相册空空如也</div>';
            return;
        }

        photos.forEach((photo, index) => {
            const wrapper = document.createElement('div');
            wrapper.className = 'airdrop-album-tile';

            const img = document.createElement('input');
            img.type = 'image';
            img.alt = '查看第 ' + (index + 1) + ' 张照片';
            img.src = workshopImageDownload(photo.image).href;
            img.onclick = () => {
                if (!ownsHistory()) return;
                airDropHistoryView = null;
                modal.classList.remove('visible');
                showAirDropPreview(photo, chat);
            };

            const delBtn = document.createElement('button');
            delBtn.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="white"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>';
            delBtn.type = 'button';
            delBtn.setAttribute('aria-label', '删除第 ' + (index + 1) + ' 张照片');
            
            delBtn.onclick = async (e) => {
                e.stopPropagation();
                if (!ownsHistory() || delBtn.disabled) return;
                if (confirm('确定要删除这张照片吗？')) {
                    delBtn.disabled = true;
                    try {
                        await dexieDB.characterPhotos.delete(photo.id);
                        if (!ownsHistory()) return;
                        wrapper.remove();
                        if (grid.children.length === 0) {
                            grid.innerHTML = '<div class="airdrop-album-status" role="status">相册空空如也</div>';
                        }
                    } catch (error) {
                        console.error('AirDrop 照片删除失败:', error.message);
                        showToast(`照片删除失败: ${error.message}`);
                    } finally {
                        delBtn.disabled = false;
                    }
                }
            };

            wrapper.appendChild(img);
            wrapper.appendChild(delBtn);
            grid.appendChild(wrapper);
        });

    } catch (error) {
        console.error("Load AirDrop History Error:", error.message);
        if (ownsHistory()) grid.innerHTML = '<div class="airdrop-album-status" role="alert">加载失败</div>';
    }
}
