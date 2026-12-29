(function (root) {
    'use strict';

    const TAG = 'uvu_pat_pat';
    const MAX_SUFFIX_LENGTH = 32;
    const MAX_ACTION_LENGTH = 120;
    const IMMEDIATE_CHANCE = Object.freeze({ occasional: 0.2, normal: 0.45, frequent: 0.75 });
    const IMMEDIATE_INTERVAL_MS = 12_000;
    const DEFAULTS = Object.freeze({ characterEnabled: false, immediateResponseEnabled: false, immediateResponseFrequency: 'normal', addressMode: 'pronoun', userSuffixes: [], selectedUserSuffix: '' });
    const pendingUserActions = new WeakSet();
    const immediateRequestEvents = new WeakSet();
    const immediateRequestTimes = new WeakMap();
    let settingsDialog = null;
    let settingsChat = null;
    let settingsDraft = null;
    let generationController = null;

    function normalizeSettings(value) {
        const settings = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
        const userSuffixes = [...new Set((Array.isArray(settings.userSuffixes) ? settings.userSuffixes : [])
            .map(sanitizeSuffix).filter(Boolean))].slice(0, 30);
        const selectedUserSuffix = sanitizeSuffix(settings.selectedUserSuffix);
        return {
            characterEnabled: settings.characterEnabled === true,
            immediateResponseEnabled: settings.immediateResponseEnabled === true,
            immediateResponseFrequency: normalizeImmediateFrequency(settings.immediateResponseFrequency),
            addressMode: settings.addressMode === 'nickname' ? 'nickname' : DEFAULTS.addressMode,
            userSuffixes,
            selectedUserSuffix: userSuffixes.includes(selectedUserSuffix) ? selectedUserSuffix : ''
        };
    }

    function normalizeImmediateFrequency(value) {
        return typeof value === 'string' && Object.hasOwn(IMMEDIATE_CHANCE, value) ? value : DEFAULTS.immediateResponseFrequency;
    }

    function isImmediateEventCurrent(chat, event, archiveId, history) {
        return Boolean(event?.isPatPatEvent && event.role === 'user' && !event.isWithdrawn && !event.isContextDisabled &&
            event.patPat?.direction === 'user-to-char' && event.patPat.initiatorId === 'user_me' && event.patPat.targetId === chat.id &&
            activePrivateChat() === chat && chat.activeArchiveId === archiveId && chat.history === history &&
            chat.patPatSettings?.immediateResponseEnabled === true && history.includes(event));
    }

    function isImmediateIntervalReady(chat, now) {
        const lastRequest = immediateRequestTimes.get(chat)?.get(chat.activeArchiveId);
        return lastRequest === undefined || now - lastRequest >= IMMEDIATE_INTERVAL_MS;
    }

    function shouldRequestImmediateReply(chat) {
        const frequency = normalizeImmediateFrequency(chat.patPatSettings?.immediateResponseFrequency);
        return isImmediateIntervalReady(chat, Date.now()) && Math.random() < IMMEDIATE_CHANCE[frequency];
    }

    function markImmediateRequest(chat, event) {
        const now = Date.now();
        if (immediateRequestEvents.has(event) || !isImmediateIntervalReady(chat, now)) return false;
        let archiveTimes = immediateRequestTimes.get(chat);
        if (!archiveTimes) {
            archiveTimes = new Map();
            immediateRequestTimes.set(chat, archiveTimes);
        }
        archiveTimes.set(chat.activeArchiveId, now);
        immediateRequestEvents.add(event);
        if (typeof document !== "undefined" && chat === activePrivateChat()) updateCooldown();
        return true;
    }

    function sanitizeSuffix(value) {
        if (typeof value !== 'string') return '';
        const suffix = value.trim();
        if (!suffix || /[\u0000-\u001f\u007f<>]/.test(suffix)) return '';
        return Array.from(suffix).slice(0, MAX_SUFFIX_LENGTH).join('');
    }

    function sanitizeAction(value) {
        if (typeof value !== 'string') return '';
        const action = value.replace(/[\u0000-\u0009\u000b-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim();
        if (!action) return '';
        return Array.from(action).slice(0, MAX_ACTION_LENGTH).join('');
    }

    function extractRoleAction(response, enabled) {
        const content = String(response ?? '');
        if (!enabled) return { content, action: '', suffix: '' };
        const pattern = new RegExp(`<${TAG}\\b[^>]*>([\\s\\S]*?)<\\/${TAG}\\s*>`, 'i');
        const match = content.match(pattern);
        const stripped = content.replace(new RegExp(`<${TAG}\\b[^>]*>[\\s\\S]*?<\\/${TAG}\\s*>`, 'gi'), '')
            .replace(new RegExp(`<${TAG}\\b[^>]*>[\\s\\S]*$`, 'gi'), '')
            .replace(new RegExp(`<\\/${TAG}\\s*>`, 'gi'), '').trim();
        if (!match) return { content: stripped, action: '', suffix: '' };
        try {
            const payload = JSON.parse(match[1]);
            return { content: stripped, action: sanitizeAction(payload?.action), suffix: sanitizeSuffix(payload?.suffix) };
        } catch (_) {
            return { content: stripped, action: '', suffix: '' };
        }
    }

    function rolePrompt(value) {
        if (!normalizeSettings(value).characterEnabled) return '';
        return `\n\n<角色主动互动>普通聊天中，按人设和当下关系自主决定是否互动。角色是发起者，用户是接收者，用“你”指用户。动作短语按情境自拟，用户配置的后缀仅供用户使用。互动时在回复末尾附一次 <${TAG}>{"action":"动作短语"}</${TAG}>。</角色主动互动>`;
    }

    function eventText({ direction, mode, userName, charName, suffix, action }) {
        const safeSuffix = sanitizeSuffix(suffix);
        const nickname = mode === 'nickname' ? String(userName || '').trim().slice(0, 40) : '';
        const character = String(charName || '角色').trim().slice(0, 40) || '角色';
        const safeAction = sanitizeAction(action);
        if (direction === 'char-to-user' && safeAction) {
            const addressedAction = mode === 'nickname' ? safeAction.replace(/你/g, nickname || '你') : safeAction;
            return `${character}${addressedAction}`;
        }
        if (direction === 'user-to-char') return `${nickname || '你'}拍了拍${character}${safeSuffix}`;
        return `${character}拍了拍${nickname || '你'}${safeSuffix}`;
    }

    function createUserEventMessage(chat, id = `pat_${Date.now()}_${Math.random().toString(36).slice(2)}`) {
        const settings = normalizeSettings(chat?.patPatSettings);
        const userName = chat?.myRemarkName || chat?.myName || '用户';
        const charName = chat?.remarkName || chat?.realName || '角色';
        const text = eventText({ direction: 'user-to-char', mode: settings.addressMode, userName, charName, suffix: settings.selectedUserSuffix });
        return {
            id, role: 'user', content: `[system-display:${text}]`, timestamp: Date.now(), isPatPatEvent: true,
            patPat: { direction: 'user-to-char', initiatorId: 'user_me', targetId: chat?.id || '', initiatorName: userName,
                targetName: charName, suffix: settings.selectedUserSuffix, addressMode: settings.addressMode, sourceReplyId: null }
        };
    }

    function createRoleEventMessage(chat, { action = '', suffix = '', sourceReplyId = null, id = `pat_${Date.now()}_${Math.random().toString(36).slice(2)}` } = {}) {
        const settings = normalizeSettings(chat?.patPatSettings);
        const cleanAction = sanitizeAction(action);
        const cleanSuffix = sanitizeSuffix(suffix);
        if (!cleanAction && !cleanSuffix) return null;
        const userName = chat?.myRemarkName || chat?.myName || '用户';
        const charName = chat?.remarkName || chat?.realName || '角色';
        const text = eventText({ direction: 'char-to-user', mode: settings.addressMode, userName, charName, action: cleanAction, suffix: cleanSuffix });
        return {
            id, role: 'assistant', content: `[system-display:${text}]`, timestamp: Date.now(), isPatPatEvent: true,
            patPat: { direction: 'char-to-user', initiatorId: chat?.id || '', targetId: 'user_me', initiatorName: charName,
                targetName: userName, action: cleanAction, suffix: cleanSuffix, addressMode: settings.addressMode, sourceReplyId }
        };
    }

    function toModelContextMessage(message, chat = null) {
        if (!message?.isPatPatEvent) return message;
        const content = String(message.content || '');
        const metadata = message.patPat || {};
        const display = content.match(/^\[system-display:([\s\S]*)\]$/)?.[1] || content;
        const direction = metadata.direction;
        const initiatorName = metadata.initiatorName || (direction === 'user-to-char' ? chat?.myRemarkName || chat?.myName : chat?.remarkName || chat?.realName) || (direction === 'user-to-char' ? '用户' : '角色');
        const targetName = metadata.targetName || (direction === 'user-to-char' ? chat?.remarkName || chat?.realName : chat?.myRemarkName || chat?.myName) || (direction === 'user-to-char' ? '角色' : '用户');
        let canonicalDisplay = display;
        if (direction === 'user-to-char' || direction === 'char-to-user') {
            canonicalDisplay = eventText({ direction, mode: metadata.addressMode,
                userName: direction === 'user-to-char' ? initiatorName : targetName,
                charName: direction === 'user-to-char' ? targetName : initiatorName, action: metadata.action, suffix: metadata.suffix });
        }
        const roleText = direction === 'user-to-char'
            ? `发起者：用户（${initiatorName}）；接收者：角色（${targetName}）。`
            : direction === 'char-to-user' ? `发起者：角色（${initiatorName}）；接收者：用户（${targetName}）。` : '';
        return { ...message, content: `【拍一拍互动事件】${roleText}事件描述：${canonicalDisplay}。这是聊天中的动作记录。` };
    }

    function immediateResponsePrompt(value, sceneMode = false, allowPatBack = true) {
        const settings = normalizeSettings(value);
        if (!settings.immediateResponseEnabled) return '';
        const canPatBack = allowPatBack && settings.characterEnabled;
        if (sceneMode) {
            return `【刚刚收到的互动事件】「本次拍一拍」由用户发起、角色接收。按当下关系和语境自行决定是否回应。暂缓或沉默时只输出 {"version":1,"decision":"defer","blocks":[]}。回应沿用旁白 JSON 格式。${canPatBack ? '拍回时用 patPatAction 写角色对用户的动作短语。只拍回时保留 version:1 和 patPatAction，blocks 为空数组。' : ''}`;
        }
        return `【刚刚收到的互动事件】「本次拍一拍」由用户发起、角色接收。按当下关系和语境自行决定是否回应。回应时沿用原有口吻。${canPatBack ? '拍回沿用角色主动互动的动作标记，只拍回时仅输出该标记。' : ''}暂缓或沉默时只输出 <uvu_pat_pat_control>{"decision":"defer"}</uvu_pat_pat_control>。`;
    }

    function extractImmediateResponse(response, enabled) {
        const content = String(response ?? '');
        if (!enabled) return { content, defer: false };
        const pattern = /<uvu_pat_pat_control\b[^>]*>([\s\S]*?)<\/uvu_pat_pat_control\s*>/i;
        const match = content.match(pattern);
        if (!match) return { content, defer: false };
        let defer = false;
        try { defer = JSON.parse(match[1])?.decision === 'defer'; } catch (_) { /* Keep ordinary reply on malformed control data. */ }
        const stripped = content.replace(/<uvu_pat_pat_control\b[^>]*>[\s\S]*?<\/uvu_pat_pat_control\s*>/gi, '')
            .replace(/<uvu_pat_pat_control\b[^>]*>[\s\S]*$/gi, '')
            .replace(/<\/uvu_pat_pat_control\s*>/gi, '').trim();
        defer = defer && !stripped.replace(/^<thinking>[\s\S]*?<\/thinking>\s*/i, '');
        return { content: defer ? '' : stripped, defer };
    }

    function activePrivateChat() {
        if (typeof db === 'undefined' || typeof currentChatType === 'undefined' || currentChatType !== 'private') return null;
        return db.characters?.find(character => character.id === currentChatId) || null;
    }

    function appendNode(parent, tag, text, className) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        parent.appendChild(node);
        return node;
    }

    function makeSettingsDialog(chat) {
        const dialog = createMessageForwardDialog('拍一拍', 'pat-pat-dialog', () => {
            if (settingsDialog === dialog) {
                generationController?.abort(); generationController = null;
                settingsDialog = null; settingsChat = null; settingsDraft = null;
            }
        });
        settingsDialog = dialog;
        settingsChat = chat;
        settingsDraft = normalizeSettings(chat.patPatSettings);
        dialog.patPatScope = { archiveId: chat.activeArchiveId, history: chat.history };
        dialog.panel.classList.add('derived-settings', 'pat-pat-dialog');
        dialog.panel.setAttribute('aria-labelledby', 'pat-pat-title');
        dialog.panel.querySelector('.message-forward-header')?.remove();
        dialog.panel.insertAdjacentHTML('beforeend', `
            <header class="pat-pat-toolbar">
                <div class="pat-pat-toolgroup"><button type="button" class="pat-pat-icon-button" data-icon="chevron-left" data-icon-only="true" data-pat-pat-back aria-label="返回" title="返回">‹</button></div>
                <div class="pat-pat-toolgroup"><button type="button" class="pat-pat-icon-button" data-icon="circle-help" data-icon-only="true" data-pat-pat-help aria-label="使用说明" title="使用说明">?</button><button type="button" class="pat-pat-icon-button" data-icon="x" data-icon-only="true" data-pat-pat-close aria-label="关闭" title="关闭">×</button></div>
                <h2 class="pat-pat-title" id="pat-pat-title">拍一拍</h2>
            </header>
            <div class="pat-pat-scroll">
                <div class="pat-pat-help" data-pat-pat-help-content hidden role="note">
                    <p>用户拍角色：选择 AI 候选，或添加自己的后缀。</p>
                    <p>角色拍用户：角色自行决定是否触发，并即兴生成后缀。</p>
                    <p>频率决定角色获得即时判断机会的多少。是否回应由角色决定，没立刻回应的拍一拍仍会留在聊天里。</p>
                    <p>称呼只影响事件显示，不改变聊天身份。</p>
                </div>
                <section class="pat-pat-section" aria-labelledby="pat-pat-user-title">
                    <div class="pat-pat-section-head"><h3 id="pat-pat-user-title">用户拍角色</h3><button type="button" class="pat-pat-generate" data-pat-pat-generate>AI 生成</button></div>
                    <div class="pat-pat-candidates" data-pat-pat-candidates aria-label="可选后缀"></div>
                    <div class="pat-pat-status" data-pat-pat-status aria-live="polite"></div>
                    <div class="pat-pat-field-row"><input type="text" class="pat-pat-field" data-pat-pat-input maxlength="32" autocomplete="off" placeholder="自定义后缀" aria-label="自定义后缀"><button type="button" class="pat-pat-add" data-pat-pat-add aria-label="添加自定义后缀">+</button></div>
                </section>
                <section class="pat-pat-section" aria-labelledby="pat-pat-char-title">
                    <div class="pat-pat-row"><label class="pat-pat-row-title" for="pat-pat-char-enabled" id="pat-pat-char-title">角色拍用户</label><input id="pat-pat-char-enabled" class="pat-pat-switch" type="checkbox" role="switch" data-pat-pat-enabled></div>
                    <div class="pat-pat-row"><label class="pat-pat-row-title" for="pat-pat-immediate-enabled">允许即时回应</label><input id="pat-pat-immediate-enabled" class="pat-pat-switch" type="checkbox" role="switch" data-pat-pat-immediate aria-controls="pat-pat-frequency"></div>
                    <fieldset id="pat-pat-frequency" data-pat-pat-frequency aria-describedby="pat-pat-frequency-hint" hidden>
                        <legend>即时回应频率</legend>
                        <div class="pat-pat-segmented">
                            <label><input type="radio" name="pat-pat-frequency" value="occasional"><span>偶尔</span></label>
                            <label><input type="radio" name="pat-pat-frequency" value="normal"><span>正常</span></label>
                            <label><input type="radio" name="pat-pat-frequency" value="frequent"><span>频繁</span></label>
                        </div>
                        <p id="pat-pat-frequency-hint" class="pat-pat-muted">角色根据人设和聊天语境决定是否回应。</p>
                    </fieldset>
                </section>
                <section class="pat-pat-section" aria-labelledby="pat-pat-address-title">
                    <div class="pat-pat-section-head"><h3 id="pat-pat-address-title">称呼显示</h3></div>
                    <div class="pat-pat-segmented" role="group" aria-label="选择用户称呼显示方式"><button type="button" data-pat-pat-address="pronoun" aria-pressed="true">你／我</button><button type="button" data-pat-pat-address="nickname" aria-pressed="false">用户网名</button></div>
                </section>
            </div>
            <footer class="pat-pat-footer"><button type="button" class="pat-pat-save" data-pat-pat-save>保存</button></footer>
        `);
        window.DerivedIcons?.decorate(dialog.panel);
        dialog.panel.addEventListener('click', handleDialogClick);
        dialog.panel.addEventListener('change', handleDialogChange);
        dialog.panel.addEventListener('keydown', handleDialogKeydown);
        renderSettings(chat);
        return dialog;
    }

    function openSettings() {
        const chat = activePrivateChat();
        if (!chat) { if (typeof showToast === 'function') showToast('拍一拍设置目前只支持私聊'); return; }
        if (settingsDialog && settingsChat === chat && settingsScopeIsCurrent()) {
            settingsDialog.panel.querySelector('[data-pat-pat-close]')?.focus();
            return;
        }
        settingsDialog?.dismiss();
        makeSettingsDialog(chat);
    }

    function renderSettings(chat = settingsChat) {
        const panel = settingsDialog?.panel;
        if (!panel || !chat || settingsChat !== chat || !settingsDraft) return;
        const enabled = panel.querySelector('[data-pat-pat-enabled]');
        if (enabled) enabled.checked = settingsDraft.characterEnabled;
        const immediate = panel.querySelector('[data-pat-pat-immediate]');
        if (immediate) immediate.checked = settingsDraft.immediateResponseEnabled;
        const frequency = panel.querySelector('[data-pat-pat-frequency]');
        frequency.hidden = !settingsDraft.immediateResponseEnabled;
        frequency.querySelectorAll('input').forEach(input => {
            input.checked = input.value === settingsDraft.immediateResponseFrequency;
        });
        panel.querySelectorAll('[data-pat-pat-address]').forEach(button => {
            button.setAttribute('aria-pressed', String(button.dataset.patPatAddress === settingsDraft.addressMode));
        });
        const list = panel.querySelector('[data-pat-pat-candidates]');
        if (!list) return;
        list.replaceChildren();
        if (!settingsDraft.userSuffixes.length) {
            appendNode(list, 'div', '暂无后缀', 'pat-pat-empty');
            return;
        }
        settingsDraft.userSuffixes.forEach(suffix => {
            const row = appendNode(list, 'div', undefined, `pat-pat-candidate${settingsDraft.selectedUserSuffix === suffix ? ' selected' : ''}`);
            const select = appendNode(row, 'button', suffix, 'pat-pat-chip');
            select.type = 'button'; select.dataset.patPatSelect = suffix;
            select.setAttribute('aria-pressed', String(settingsDraft.selectedUserSuffix === suffix));
            select.setAttribute('aria-label', `${suffix}${settingsDraft.selectedUserSuffix === suffix ? '，已选中' : '，选择后缀'}`);
            const remove = appendNode(row, 'button', '×', 'pat-pat-remove');
            remove.type = 'button'; remove.dataset.patPatRemove = suffix;
            remove.dataset.icon = 'trash-2'; remove.dataset.iconOnly = 'true';
            remove.setAttribute('aria-label', `删除后缀：${suffix}`);
        });
    }

    function setDialogStatus(text) {
        const status = settingsDialog?.panel.querySelector('[data-pat-pat-status]');
        if (status) status.textContent = text || '';
    }

    function settingsScopeIsCurrent() {
        const scope = settingsDialog?.patPatScope;
        return scope && settingsChat && activePrivateChat() === settingsChat &&
            settingsChat.activeArchiveId === scope.archiveId && settingsChat.history === scope.history;
    }

    async function requestSuffixCandidates(chat, signal) {
        let apiConfig = db.apiSettings || {};
        let hasPreset = false;
        if (chat.exclusiveApiEnabled && chat.exclusiveApiPreset) {
            const preset = (db.apiPresets || []).find(item => item.name === chat.exclusiveApiPreset);
            if (preset?.data) {
                hasPreset = true;
                apiConfig = {
                    ...db.apiSettings,
                    url: preset.data.apiUrl || db.apiSettings.url,
                    key: typeof resolveDestinationKey === 'function'
                        ? resolveDestinationKey(preset.data.apiUrl, preset.data.apiKey, db.apiSettings.url, db.apiSettings.key,
                            preset.data.provider || db.apiSettings.provider, db.apiSettings.provider)
                        : (preset.data.apiKey || db.apiSettings.key),
                    model: preset.data.model || db.apiSettings.model,
                    provider: preset.data.provider || db.apiSettings.provider
                };
            }
        }
        if (!hasPreset && typeof resolveAuxiliaryApiConfig === 'function') apiConfig = resolveAuxiliaryApiConfig('patPat', apiConfig);
        if (!apiConfig?.url || !apiConfig?.key || !apiConfig?.model) throw new Error('请先完成 API 设置');
        const blockedDomains = typeof BLOCKED_API_DOMAINS !== 'undefined' ? BLOCKED_API_DOMAINS : [];
        if (blockedDomains.some(domain => apiConfig.url.includes(domain))) throw new Error('当前 API 站点不可用');
        if (typeof buildChatApiRequest !== 'function' || typeof extractAiResponseText !== 'function' || typeof fetchAiResponse !== 'function') throw new Error('AI 接口模块尚未就绪');
        const { _auxiliaryFallbackConfig: fallback, ...route } = apiConfig;
        apiConfig = { ...route, streamEnabled: false };
        if (fallback?.url && fallback.key && fallback.model && !blockedDomains.some(domain => fallback.url.includes(domain))) {
            apiConfig._auxiliaryFallbackConfig = { ...fallback, streamEnabled: false };
        }

        const prompt = [
            `你为角色“${String(chat.realName || '').slice(0, 80)}”拟写聊天软件里的“拍一拍”后缀。`,
            `角色设定：${String(chat.persona || '').slice(0, 1200)}`,
            `对方称呼：${String(chat.myName || '').slice(0, 40)}`,
            '只返回由5个不同的中文短语组成的 JSON 字符串数组。每个短语以“的”开头，能直接接在“拍了拍对方”后面，简短且符合角色习惯。'
        ].join('\n');
        const request = buildChatApiRequest(apiConfig, [{ role: 'user', content: prompt }], { temperature: 0.8 });
        request.requestBody.stream = false;
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        const relayAbort = () => controller?.abort();
        const timeout = controller ? setTimeout(() => controller.abort(), 30000) : null;
        if (signal?.aborted) relayAbort();
        else signal?.addEventListener('abort', relayAbort, { once: true });
        try {
            const raw = String(await fetchAiResponse(apiConfig, request.requestBody, request.headers, request.endpoint, false,
                controller ? { signal: controller.signal } : {})).trim()
                .replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
            const jsonStart = raw.indexOf('['), jsonEnd = raw.lastIndexOf(']');
            if (jsonStart < 0 || jsonEnd < jsonStart) throw new Error('AI 没有返回可用候选，请重试');
            const parsed = JSON.parse(raw.slice(jsonStart, jsonEnd + 1));
            if (!Array.isArray(parsed)) throw new Error('AI 返回格式不正确，请重试');
            return [...new Set(parsed.map(sanitizeSuffix).filter(Boolean))].slice(0, 5);
        } finally {
            if (timeout) clearTimeout(timeout);
            signal?.removeEventListener('abort', relayAbort);
        }
    }

    async function saveSettings() {
        const chat = settingsChat, dialog = settingsDialog;
        if (!chat || !dialog || !settingsDraft) return;
        if (!settingsScopeIsCurrent()) {
            dialog.dismiss();
            return;
        }
        const draft = normalizeSettings(settingsDraft);
        const saveButton = dialog.panel.querySelector('[data-pat-pat-save]');
        if (saveButton?.disabled) return;
        if (saveButton) saveButton.disabled = true;
        const mutation = beginChatMutation(chat, 'private', [], ['patPatSettings']);
        chat.patPatSettings = draft;
        try {
            if (!await saveChatMutation(mutation, '拍一拍设置未保存，已保留草稿，请重试')) {
                if (settingsDialog === dialog) setDialogStatus('保存失败，草稿已保留。');
                return;
            }
            if (settingsDialog === dialog) dialog.dismiss();
            if (typeof showToast === 'function') showToast('已保存');
        } finally {
            if (settingsDialog === dialog && saveButton) saveButton.disabled = false;
        }
    }

    async function handleDialogClick(event) {
        const target = event.target.closest('[data-pat-pat-back], [data-pat-pat-close], [data-pat-pat-help], [data-pat-pat-address], [data-pat-pat-select], [data-pat-pat-remove], [data-pat-pat-add], [data-pat-pat-generate], [data-pat-pat-save]');
        if (!target || !settingsDialog || !settingsDraft || !settingsChat) return;
        if (target.matches('[data-pat-pat-back], [data-pat-pat-close]')) { settingsDialog.dismiss(); return; }
        if (target.matches('[data-pat-pat-help]')) {
            const help = settingsDialog.panel.querySelector('[data-pat-pat-help-content]');
            help.hidden = !help.hidden; target.setAttribute('aria-expanded', String(!help.hidden)); return;
        }
        if (target.matches('[data-pat-pat-address]')) {
            settingsDraft.addressMode = target.dataset.patPatAddress === 'nickname' ? 'nickname' : 'pronoun';
            renderSettings(); return;
        }
        if (target.matches('[data-pat-pat-select]')) {
            settingsDraft.selectedUserSuffix = target.dataset.patPatSelect;
            renderSettings(); return;
        }
        if (target.matches('[data-pat-pat-remove]')) {
            const removed = target.dataset.patPatRemove;
            settingsDraft.userSuffixes = settingsDraft.userSuffixes.filter(suffix => suffix !== removed);
            if (settingsDraft.selectedUserSuffix === removed) settingsDraft.selectedUserSuffix = '';
            renderSettings(); return;
        }
        if (target.matches('[data-pat-pat-add]')) { addCustomSuffix(); return; }
        if (target.matches('[data-pat-pat-generate]')) {
            if (target.disabled || generationController) return;
            if (settingsDraft.userSuffixes.length >= 30) { setDialogStatus('候选已满，请先移除后缀。'); return; }
            const requestChat = settingsChat, requestDraft = settingsDraft, requestDialog = settingsDialog;
            target.disabled = true;
            const controller = typeof AbortController === 'function' ? new AbortController() : null;
            generationController = controller;
            setDialogStatus('正在生成');
            try {
                const generated = await requestSuffixCandidates(requestChat, controller?.signal);
                if (settingsDialog !== requestDialog || settingsChat !== requestChat || settingsDraft !== requestDraft ||
                    controller?.signal.aborted || !settingsScopeIsCurrent()) return;
                if (!generated.length) throw new Error('AI 没有生成有效候选，请重试');
                const merged = [...new Set([...requestDraft.userSuffixes, ...generated])].slice(0, 30);
                if (merged.length === requestDraft.userSuffixes.length) {
                    setDialogStatus('没有新增候选，可移除现有后缀后重试。');
                    return;
                }
                requestDraft.userSuffixes = merged;
                setDialogStatus('候选已更新');
                renderSettings(requestChat);
            } catch (error) {
                if (settingsDialog === requestDialog && settingsChat === requestChat && error.name !== 'AbortError') setDialogStatus(error.message || '候选生成失败');
            } finally {
                if (settingsDialog === requestDialog && target.isConnected) target.disabled = false;
                if (generationController === controller) generationController = null;
            }
            return;
        }
        if (target.matches('[data-pat-pat-save]')) await saveSettings();
    }

    function addCustomSuffix() {
        const input = settingsDialog?.panel.querySelector('[data-pat-pat-input]');
        const suffix = sanitizeSuffix(input?.value);
        if (!suffix) { setDialogStatus('请输入有效后缀'); input?.focus(); return; }
        if (settingsDraft.userSuffixes.includes(suffix)) { setDialogStatus('已有相同后缀'); return; }
        if (settingsDraft.userSuffixes.length >= 30) { setDialogStatus('最多保存 30 个后缀'); return; }
        settingsDraft.userSuffixes.push(suffix);
        settingsDraft.selectedUserSuffix = suffix;
        input.value = '';
        setDialogStatus('已添加');
        renderSettings();
    }

    function handleDialogChange(event) {
        if (!settingsDraft) return;
        if (event.target.matches('[data-pat-pat-enabled]')) {
            settingsDraft.characterEnabled = event.target.checked;
        }
        if (event.target.matches('[data-pat-pat-immediate]')) {
            settingsDraft.immediateResponseEnabled = event.target.checked;
            settingsDialog.panel.querySelector('[data-pat-pat-frequency]').hidden = !event.target.checked;
        }
        if (event.target.matches('input[name="pat-pat-frequency"]:checked')) {
            settingsDraft.immediateResponseFrequency = normalizeImmediateFrequency(event.target.value);
        }
    }

    function handleDialogKeydown(event) {
        if (event.key === 'Enter' && event.target.matches('[data-pat-pat-input]')) {
            event.preventDefault(); addCustomSuffix();
        }
    }

    function setupSettings() {
        if (document.documentElement.dataset.patPatEntryBound) return;
        document.addEventListener('click', event => {
            if (event.target.closest('[data-open-pat-pat]')) openSettings();
        });
        document.documentElement.dataset.patPatEntryBound = 'true';
    }

    let cooldownTimer;
    function updateCooldown() {
        if (cooldownTimer) clearTimeout(cooldownTimer);
        const button = document.getElementById('pat-pat-action'), chat = activePrivateChat();
        if (!button?.style) return;
        const last = chat && immediateRequestTimes.get(chat)?.get(chat.activeArchiveId);
        const left = last == null ? 0 : Math.min(IMMEDIATE_INTERVAL_MS, last + IMMEDIATE_INTERVAL_MS - Date.now());
        if (left > 0 && !document.hidden && chat.patPatSettings?.immediateResponseEnabled) {
            button.style.setProperty('--pat-remaining', (360 * left / IMMEDIATE_INTERVAL_MS) + 'deg');
            button.dataset.cooling = 'true';
            button.title = '即时回应冷却中，仍可拍一拍';
            cooldownTimer = setTimeout(updateCooldown, Math.min(500, left));
        } else if (button.dataset.cooling) {
            delete button.dataset.cooling;
            button.style.removeProperty('--pat-remaining');
            button.removeAttribute('title');
        }
    }

    function setActionVisibility() {
        updateCooldown();
        const button = document.getElementById('pat-pat-action');
        if (button) button.hidden = typeof currentChatType === 'undefined' || currentChatType !== 'private';
    }

    async function sendUserAction() {
        const chat = activePrivateChat();
        if (!chat) { if (typeof showToast === 'function') showToast('拍一拍目前只支持私聊'); return; }
        if (pendingUserActions.has(chat)) return;
        pendingUserActions.add(chat);
        const archiveId = chat.activeArchiveId, history = chat.history;
        const message = createUserEventMessage(chat);
        const mutation = beginChatMutation(chat, 'private', [], []);
        chat.history.push(message);
        const button = document.getElementById('pat-pat-action');
        if (button) button.disabled = true;
        try {
            if (!await saveChatMutation(mutation, '拍一拍未保存，请重试')) return;
            root.UvULifeBus?.record(root.UvUCalendar?.owner({ id: chat.id, activeArchiveId: archiveId }), 'game.gesture.sent', { gesture: '拍一拍', messageId: message.id }, 'pat-pat', message.id);
            if (activePrivateChat() !== chat || chat.activeArchiveId !== archiveId || chat.history !== history) return;
            addMessageBubble(message, chat.id, 'private');
            if (isImmediateEventCurrent(chat, message, archiveId, history)) {
                if (typeof getChatGeneration === 'function' && getChatGeneration(chat.id, 'private')) {
                    if (typeof showToast === 'function') showToast('当前回复结束后，角色会在后续聊天中看到这次拍一拍');
                } else if (typeof getAiReply === 'function' && shouldRequestImmediateReply(chat)) {
                    void getAiReply(chat.id, 'private', false, '', { patPatMessageId: message.id });
                }
            }
            if (root.matchMedia?.('(prefers-reduced-motion: no-preference)').matches) {
                const avatars = document.querySelectorAll('.message-wrapper.received .message-avatar');
                const avatar = avatars[avatars.length - 1];
                if (avatar?.getClientRects().length && !avatar.closest('.avatar-hidden, .avatar-invisible')) {
                    avatar.animate?.([{translate:'0 0'}, {translate:'0 -3px'}, {translate:'0 0'}], {duration:220});
                }
            }
            const panel = document.getElementById('chat-expansion-panel');
            panel?.classList.remove('visible');
            if (typeof triggerHapticFeedback === 'function') triggerHapticFeedback('light');
        } finally {
            pendingUserActions.delete(chat);
            if (button) button.disabled = false;
        }
    }

    function setupAction() {
        const button = document.getElementById('pat-pat-action');
        if (button && !button.dataset.bound) {
            button.addEventListener('click', sendUserAction);
            document.addEventListener('visibilitychange', updateCooldown);
            button.dataset.bound = 'true';
        }
        setActionVisibility();
    }

    root.UvUPatPat = Object.assign(root.UvUPatPat || {}, {
        normalizeSettings, sanitizeSuffix, sanitizeAction, extractRoleAction, extractImmediateResponse, immediateResponsePrompt, toModelContextMessage,
        rolePrompt, eventText, createUserEventMessage, createRoleEventMessage, isImmediateEventCurrent, markImmediateRequest,
        renderSettings, setupSettings, openSettings, setupAction, setActionVisibility, requestSuffixCandidates, sendUserAction
    });
})(typeof window !== 'undefined' ? window : globalThis);
