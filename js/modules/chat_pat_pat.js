(function (root) {
    'use strict';

    const TAG = 'uvu_pat_pat';
    const MAX_SUFFIX_LENGTH = 32;
    const DEFAULTS = Object.freeze({ characterEnabled: false, immediateResponseEnabled: false, addressMode: 'pronoun', userSuffixes: [], selectedUserSuffix: '' });
    const pendingUserActions = new WeakSet();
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
            addressMode: settings.addressMode === 'nickname' ? 'nickname' : DEFAULTS.addressMode,
            userSuffixes,
            selectedUserSuffix: userSuffixes.includes(selectedUserSuffix) ? selectedUserSuffix : ''
        };
    }

    function sanitizeSuffix(value) {
        if (typeof value !== 'string') return '';
        const suffix = value.trim();
        if (!suffix || /[\u0000-\u001f\u007f<>]/.test(suffix)) return '';
        return Array.from(suffix).slice(0, MAX_SUFFIX_LENGTH).join('');
    }

    function extractRoleAction(response, enabled) {
        const content = String(response ?? '');
        if (!enabled) return { content, suffix: '' };
        const pattern = new RegExp(`<${TAG}\\b[^>]*>([\\s\\S]*?)<\\/${TAG}\\s*>`, 'i');
        const match = content.match(pattern);
        const stripped = content.replace(new RegExp(`<${TAG}\\b[^>]*>[\\s\\S]*?<\\/${TAG}\\s*>`, 'gi'), '')
            .replace(new RegExp(`<${TAG}\\b[^>]*>[\\s\\S]*$`, 'gi'), '')
            .replace(new RegExp(`<\\/${TAG}\\s*>`, 'gi'), '').trim();
        if (!match) return { content: stripped, suffix: '' };
        try {
            const payload = JSON.parse(match[1]);
            return { content: stripped, suffix: sanitizeSuffix(payload?.suffix) };
        } catch (_) {
            return { content: stripped, suffix: '' };
        }
    }

    function rolePrompt(value) {
        if (!normalizeSettings(value).characterEnabled) return '';
        return `\n\n<拍一拍动作>你可以根据当前对话，自行决定本次是否拍一拍用户；也可以完全不拍。若决定拍，每次回复最多一次，并在回复末尾附加机器标记：<${TAG}>{"suffix":"你结合当前情境现场即兴生成的简短后缀"}</${TAG}>。suffix 必须每次结合当前情境即时创作，不得沿用固定后缀、用户选择的后缀或候选列表；不要询问用户确认，不要输出固定频率，不要输出任何标记以外的解释。此标记会从聊天正文移除并显示为独立系统事件。</拍一拍动作>`;
    }

    function eventText({ direction, mode, userName, charName, suffix }) {
        const safeSuffix = sanitizeSuffix(suffix);
        const nickname = mode === 'nickname' ? String(userName || '').trim().slice(0, 40) : '';
        const character = String(charName || '角色').trim().slice(0, 40) || '角色';
        if (direction === 'user-to-char') return `${nickname || '你'}拍了拍${character}${safeSuffix}`;
        return `${character}拍了拍${nickname || '你'}${safeSuffix}`;
    }

    function createUserEventMessage(chat, id = `pat_${Date.now()}_${Math.random().toString(36).slice(2)}`) {
        const settings = normalizeSettings(chat?.patPatSettings);
        const text = eventText({
            direction: 'user-to-char', mode: settings.addressMode,
            userName: chat?.myRemarkName || chat?.myName,
            charName: chat?.remarkName || chat?.realName,
            suffix: settings.selectedUserSuffix
        });
        return {
            id, role: 'user', content: `[system-display:${text}]`, timestamp: Date.now(), isPatPatEvent: true,
            patPat: { direction: 'user-to-char', initiatorId: 'user_me', targetId: chat?.id || '',
                suffix: settings.selectedUserSuffix, addressMode: settings.addressMode, sourceReplyId: null }
        };
    }

    function toModelContextMessage(message) {
        if (!message?.isPatPatEvent) return message;
        const content = String(message.content || '');
        const display = content.match(/^\[system-display:([\s\S]*)\]$/)?.[1] || content;
        return { ...message, content: `【拍一拍互动事件】${display}（这是聊天中的互动动作，不是用户输入的文字；你可以按人设稍后回应，也可以不回应。）` };
    }

    function immediateResponsePrompt(value, sceneMode = false, allowPatBack = true) {
        const settings = normalizeSettings(value);
        if (!settings.immediateResponseEnabled) return '';
        const canPatBack = allowPatBack && settings.characterEnabled
            ? `也可以按当前角色设定拍回用户，并沿用现有标记：<${TAG}>{"suffix":"结合情境即兴生成的简短后缀"}</${TAG}>。`
            : '';
        if (sceneMode) {
            const scenePatBack = allowPatBack ? '若决定拍回用户，在正常JSON中附加patPatSuffix字段，内容为现场生成的简短后缀。' : '';
            return `【刚刚收到拍一拍】你已在聊天记录中看到用户刚刚拍了拍角色。请完全根据角色人设和当前情境决定现在以旁白形式回应、暂不回应，或拍回用户。若暂不回应，输出完整JSON：{"version":1,"decision":"defer","blocks":[]}。若正常回应，继续遵守原旁白JSON格式；${scenePatBack}所有字段必须符合本模式格式，不添加解释。拍一拍事件会保留在聊天记录中。`;
        }
        return `【刚刚收到拍一拍】你已在聊天记录中看到用户刚刚拍了拍角色。请完全根据角色人设和当前情境自行决定：可以现在自然回复，也可以暂时不回复；${canPatBack}不要解释这项判断，不要为了回应而勉强回复。若选择暂不回复，请只输出 <uvu_pat_pat_control>{"decision":"defer"}</uvu_pat_pat_control>，不要附加其他文字。这个标记会被系统隐藏，拍一拍事件仍保留在聊天记录中，后续正常聊天时你可以再决定是否回应。`;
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
        defer = defer && !stripped;
        return { content: stripped, defer };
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
        dialog.panel.classList.add('derived-settings', 'pat-pat-dialog');
        dialog.panel.setAttribute('aria-labelledby', 'pat-pat-title');
        dialog.panel.querySelector('.message-forward-header')?.remove();
        dialog.panel.insertAdjacentHTML('beforeend', `
            <header class="pat-pat-toolbar">
                <div class="pat-pat-toolgroup"><button type="button" class="pat-pat-icon-button" data-icon="chevron-left" data-icon-only="true" data-pat-pat-back aria-label="返回" title="返回">‹</button></div>
                <div class="pat-pat-toolgroup"><button type="button" class="pat-pat-icon-button" data-icon="circle-help" data-icon-only="true" data-pat-pat-help aria-label="使用说明" title="使用说明">?</button><button type="button" class="pat-pat-icon-button" data-icon="x" data-icon-only="true" data-pat-pat-close aria-label="关闭" title="关闭">×</button></div>
            </header>
            <div class="pat-pat-scroll">
                <h2 class="pat-pat-title" id="pat-pat-title">拍一拍</h2>
                <div class="pat-pat-help" data-pat-pat-help-content hidden role="note">
                    <p>用户拍角色：选择 AI 候选，或添加自己的后缀。</p>
                    <p>角色拍用户：角色自行决定是否触发，并即兴生成后缀。</p>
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
                    <div class="pat-pat-row"><label class="pat-pat-row-title" for="pat-pat-immediate-enabled">允许即时回应</label><input id="pat-pat-immediate-enabled" class="pat-pat-switch" type="checkbox" role="switch" data-pat-pat-immediate></div>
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
        if (settingsDialog && settingsChat === chat) { settingsDialog.panel.querySelector('[data-pat-pat-close]')?.focus(); return; }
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

    async function requestSuffixCandidates(chat, signal) {
        let apiConfig = db.apiSettings;
        if (chat.exclusiveApiEnabled && chat.exclusiveApiPreset) {
            const preset = (db.apiPresets || []).find(item => item.name === chat.exclusiveApiPreset);
            if (preset?.data) {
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
        if (!apiConfig?.url || !apiConfig?.key || !apiConfig?.model) throw new Error('请先完成 API 设置');
        const blockedDomains = typeof BLOCKED_API_DOMAINS !== 'undefined' ? BLOCKED_API_DOMAINS : [];
        if (blockedDomains.some(domain => apiConfig.url.includes(domain))) throw new Error('当前 API 站点不可用');
        if (typeof buildChatApiRequest !== 'function' || typeof extractAiResponseText !== 'function') throw new Error('AI 接口模块尚未就绪');

        const prompt = [
            `你为角色“${String(chat.realName || '').slice(0, 80)}”拟写聊天软件里的“拍一拍”后缀。`,
            `角色设定：${String(chat.persona || '').slice(0, 1200)}`,
            `对方称呼：${String(chat.myName || '').slice(0, 40)}`,
            '只生成5个简短、彼此不同、自然且贴合角色的中文后缀。每项以“的”开头，适合接在“拍了拍对方”后面。不要生成整句、引号、序号或解释。只返回 JSON 数组，例如：["的头","的肩膀"]。'
        ].join('\n');
        const request = buildChatApiRequest(apiConfig, [{ role: 'user', content: prompt }], { temperature: 0.8 });
        request.requestBody.stream = false;
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        const relayAbort = () => controller?.abort();
        const timeout = controller ? setTimeout(() => controller.abort(), 30000) : null;
        if (signal?.aborted) relayAbort();
        else signal?.addEventListener('abort', relayAbort, { once: true });
        try {
            const response = await fetch(request.endpoint, {
                method: 'POST', headers: request.headers, body: JSON.stringify(request.requestBody),
                ...(controller ? { signal: controller.signal } : {})
            });
            if (!response.ok) throw new Error(`API 请求失败（${response.status}）`);
            const raw = extractAiResponseText(await response.json(), apiConfig.provider).trim()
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
        const draft = normalizeSettings(settingsDraft);
        const saveButton = dialog.panel.querySelector('[data-pat-pat-save]');
        if (saveButton?.disabled) return;
        if (saveButton) saveButton.disabled = true;
        const mutation = beginChatMutation(chat, 'private', [], ['patPatSettings']);
        chat.patPatSettings = draft;
        try {
            if (!await saveChatMutation(mutation, '拍一拍设置未保存，已恢复，请重试')) {
                if (settingsDialog === dialog) {
                    settingsDraft = normalizeSettings(chat.patPatSettings);
                    renderSettings(chat);
                }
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
            if (target.disabled) return;
            const requestChat = settingsChat, requestDraft = settingsDraft, requestDialog = settingsDialog;
            target.disabled = true;
            const controller = typeof AbortController === 'function' ? new AbortController() : null;
            generationController = controller;
            setDialogStatus('正在生成');
            try {
                const generated = await requestSuffixCandidates(requestChat, controller?.signal);
                if (settingsDialog !== requestDialog || settingsChat !== requestChat || settingsDraft !== requestDraft || controller?.signal.aborted) return;
                if (!generated.length) throw new Error('AI 没有生成有效候选，请重试');
                requestDraft.userSuffixes = [...new Set([...requestDraft.userSuffixes, ...generated])].slice(0, 30);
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
        if (event.target.matches('[data-pat-pat-enabled]') && settingsDraft) {
            settingsDraft.characterEnabled = event.target.checked;
        }
        if (event.target.matches('[data-pat-pat-immediate]') && settingsDraft) {
            settingsDraft.immediateResponseEnabled = event.target.checked;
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

    function setActionVisibility() {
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
            if (currentChatId === chat.id && currentChatType === 'private' && chat.activeArchiveId === archiveId && chat.history === history) {
                addMessageBubble(message, chat.id, 'private');
            }
            if (normalizeSettings(chat.patPatSettings).immediateResponseEnabled) {
                if (typeof getChatGeneration === 'function' && getChatGeneration(chat.id, 'private')) {
                    if (typeof showToast === 'function') showToast('当前回复结束后，角色会在后续聊天中看到这次拍一拍');
                } else if (typeof getAiReply === 'function') {
                    void getAiReply(chat.id, 'private', false, '', { patPatMessageId: message.id });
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
            button.dataset.bound = 'true';
        }
        setActionVisibility();
    }

    root.UvUPatPat = Object.assign(root.UvUPatPat || {}, {
        normalizeSettings, sanitizeSuffix, extractRoleAction, extractImmediateResponse, immediateResponsePrompt, toModelContextMessage,
        rolePrompt, eventText, createUserEventMessage,
        renderSettings, setupSettings, openSettings, setupAction, setActionVisibility, requestSuffixCandidates, sendUserAction
    });
})(typeof window !== 'undefined' ? window : globalThis);
