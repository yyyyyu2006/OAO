(function (root) {
    'use strict';
    const scene = root.UvUScene, $ = id => document.getElementById(id);
    let panelTarget = null, panelSource = null, panelRevision = 0, returnFocus = null;
    function showHelp(visible, moveFocus = true) {
        $('scene-help').hidden = !visible;
        $('scene-mode-form').hidden = visible;
        $('scene-help-btn').setAttribute('aria-expanded', String(visible));
        $('scene-mode-modal').querySelector('.modal-window').scrollTop = 0;
        if (moveFocus) (visible ? $('scene-help') : $('scene-help-btn')).focus({ preventScroll: true });
    }
    function refresh() {
        const chat = currentChatType === 'private' && db.characters.find(item => item.id === currentChatId);
        const entry = $('scene-mode-btn'), bar = $('scene-mode-bar');
        if (entry) entry.hidden = !chat;
        if (!bar) return;
        const enabled = scene.enabled(chat), draft = !!chat?.sceneDraft;
        bar.hidden = !enabled;
        $('scene-recover').hidden = !draft;
        if (chat) $('scene-mode-title').textContent = chat.sceneMode?.scene?.name || '旁白';
        $('scene-failed-entry').hidden = !chat?.sceneDraft;
    }
    function renderDraftPreview() {
        const host = $('scene-draft-preview');
        host.replaceChildren();
        const target = panelTarget;
        const draft = target?.chat.sceneDraft;
        const raw = draft?.raw;
        if (!raw) return;
        const preview = scene.draftPreview(raw);
        const current = () => panelTarget === target && isChatTargetVisible(target) &&
            target.chat.sceneDraft === draft && JSON.stringify(target.chat.sceneMode) === panelSource;
        const retry = document.createElement('button'), discard = document.createElement('button');
        retry.type = discard.type = 'button';
        retry.textContent = '重试本地解析';
        retry.onclick = () => {
            if (!current()) return showToast('草稿或存档已变化，请重新打开');
            renderDraftPreview();
            showToast('已重新解析，未写入聊天');
        };
        discard.textContent = '丢弃草稿';
        discard.onclick = async () => {
            if (!current()) return showToast('草稿或存档已变化，请重新打开');
            if (!root.confirm('丢弃这份未完成回复？此操作无法撤销。') || !current()) return;
            const mutation = beginChatMutation(target.chat, 'private', [], ['sceneDraft']);
            delete target.chat.sceneDraft;
            try {
                if (await saveChatMutation(mutation, '丢弃未保存，草稿仍保留') && panelTarget === target) close();
            } finally { refresh(); }
        };
        const heading = document.createElement('p');
        heading.textContent = preview.blocks.length
            ? '只读预览：' + preview.blocks.length + ' 段完整内容' + (preview.residual ? '；尾部原文未通过校验' : '')
            : '只读预览：没有可安全恢复的完整段落';
        host.append(heading);
        for (const [index, block] of preview.blocks.entries()) {
            const section = document.createElement('section');
            const title = document.createElement('strong');
            title.textContent = '完整段落 ' + (index + 1) + ' · ' + (block.kind === 'dialogue' ? '对白' : '旁白');
            const text = document.createElement('pre');
            text.textContent = block.text;
            section.append(title, text);
            host.append(section);
        }
        if (preview.residual) {
            const residual = document.createElement('details');
            const title = document.createElement('summary');
            title.textContent = '查看未通过校验的尾部原文';
            const text = document.createElement('pre');
            text.textContent = preview.residual;
            residual.append(title, text);
            host.append(residual);
        }
        if (preview.blocks.length) {
            const restore = document.createElement('button');
            restore.type = 'button';
            restore.textContent = '仅提取完整段落并写入';
            restore.addEventListener('click', async () => {
                restore.disabled = true;
                try {
                    if (!current()) throw new Error('草稿或存档已变化，请重新打开');
                    await scene.restoreDraft(target, draft);
                    if (panelTarget === target) close();
                    showToast(preview.residual ? '完整段落已写入，尾部原文仍保存在草稿' : '完整段落已写入');
                } catch (error) {
                    heading.textContent = error.message;
                    restore.disabled = false;
                }
            });
            host.append(restore);
        }
        if (preview.residual) {
            const copy = document.createElement('button');
            copy.type = 'button';
            copy.textContent = '复制残余原文手动补全';
            copy.addEventListener('click', async () => {
                try { await navigator.clipboard.writeText(preview.residual); showToast('残余原文已复制'); }
                catch (_) {
                    const details = host.querySelector('details');
                    details.open = true;
                    const range = document.createRange();
                    range.selectNodeContents(details.querySelector('pre'));
                    const selection = window.getSelection();
                    selection?.removeAllRanges();
                    selection?.addRange(range);
                    showToast('请长按或按 Ctrl+C 复制残余原文');
                }
            });
            host.append(copy);
        }
        host.append(retry, discard);
    }
    function close() {
        const visible = $('scene-mode-modal').classList.contains('visible');
        panelRevision++; $('scene-mode-modal').classList.remove('visible'); panelTarget = null;
        showHelp(false, false);
        const focus = returnFocus?.isConnected && returnFocus.getClientRects().length ? returnFocus : $('toggle-expansion-btn');
        if (visible && focus?.getClientRects().length) focus.focus({ preventScroll: true });
        returnFocus = null;
    }
    function open() {
        const target = captureChatSendTarget();
        if (!target || target.type !== 'private') return;
        if (!$('scene-mode-modal').classList.contains('visible')) returnFocus = document.activeElement;
        if (typeof showPanel === 'function') showPanel('none');
        panelRevision++; panelTarget = target; panelSource = JSON.stringify(target.chat.sceneMode);
        const mode = target.chat.sceneMode ? scene.clone(target.chat.sceneMode) : scene.defaultMode();
        scene.validateMode(mode);
        $('scene-enabled').checked = mode.enabled;
        for (const key of ['name', 'place', 'time', 'background']) $('scene-' + key).value = mode.scene[key];
        for (const key of ['viewpoint', 'length']) $('scene-' + key).value = mode.preferences[key];
        $('scene-draft-group').hidden = !target.chat.sceneDraft;
        $('scene-draft-text').value = target.chat.sceneDraft?.raw || '';
        $('scene-draft-error').textContent = target.chat.sceneDraft?.reason || '';
        renderDraftPreview();
        showHelp(false, false);
        $('scene-mode-modal').classList.add('visible');
        $('scene-enabled').focus();
    }
    async function save(event) {
        event?.preventDefault();
        const target = panelTarget, ticket = ++panelRevision;
        if (!isChatTargetVisible(target) || JSON.stringify(target.chat.sceneMode) !== panelSource) {
            showToast('聊天或场景已变化，请重新打开设置；当前草稿仍保留'); return;
        }
        const before = target.chat.sceneMode, next = before ? scene.clone(before) : scene.defaultMode();
        next.enabled = $('scene-enabled').checked;
        for (const key of ['name', 'place', 'time', 'background']) next.scene[key] = $('scene-' + key).value.trim();
        for (const key of ['viewpoint', 'length']) next.preferences[key] = $('scene-' + key).value;
        next.revision++;
        try { scene.validateMode(next); } catch (error) { showToast(error.message); return; }
        scene.abort(target.chat);
        const mutation = beginChatMutation(target.chat, 'private', [], ['sceneMode']);
        target.chat.sceneMode = next;
        if (!await saveChatMutation(mutation, '场景设置未保存，请重试')) { refresh(); return; }
        refresh();
        if (ticket === panelRevision && isChatTargetVisible(target)) { close(); showToast(next.enabled ? '已开启旁白模式' : '已回到线上'); }
    }
    async function returnOnline() {
        const target = captureChatSendTarget();
        if (!isChatTargetVisible(target) || target.type !== 'private' || !scene.enabled(target.chat)) return;
        scene.abort(target.chat);
        const mutation = beginChatMutation(target.chat, 'private', [], ['sceneMode']);
        target.chat.sceneMode = { ...target.chat.sceneMode, enabled: false, revision: target.chat.sceneMode.revision + 1 };
        if (await saveChatMutation(mutation)) { close(); refresh(); showToast('已回到线上，已有旁白保留'); }
    }
    function parseBilingualDialogue(value) {
        let text = String(value || '').trim();
        const wrapped = text.match(/^\[[^\n]*?(?:消息|回复)[：:]([\s\S]*)\]$/);
        if (wrapped) text = wrapped[1].trim();
        for (const [opening, closing] of [['「', '」'], ['(', ')'], ['（', '）']]) {
            const close = text.lastIndexOf(closing);
            const open = close > -1 ? text.lastIndexOf(opening, close) : -1;
            if (open <= 0 || close <= open) continue;
            const source = text.slice(0, open).trim();
            const translation = text.slice(open + 1, close).trim();
            if (source && translation) return { source, translation };
        }
        return null;
    }
    function applyBilingualDialogue(wrapper, text, chat) {
        if (!chat?.bilingualModeEnabled) return;
        const pair = parseBilingualDialogue(text);
        if (!pair) return;
        const bubble = wrapper.querySelector('.message-bubble');
        const content = bubble?.querySelector('.bubble-content');
        if (!bubble || !content) return;
        bubble.classList.add('bilingual-bubble');
        const style = chat.bilingualBubbleStyle || 'under';
        content.textContent = pair.source;
        if (style === 'inner' || style === 'inner-no-line') {
            bubble.classList.add(style === 'inner-no-line' ? 'inner-no-line-style' : 'inner-style');
            const source = document.createElement('span'); source.textContent = pair.source;
            const translation = document.createElement('span'); translation.className = 'translation-inner'; translation.textContent = pair.translation;
            content.replaceWith(source);
            if (style === 'inner') {
                const divider = document.createElement('div'); divider.className = 'bilingual-divider';
                bubble.insertBefore(divider, bubble.querySelector('.message-time'));
            }
            bubble.insertBefore(translation, bubble.querySelector('.message-time'));
            return;
        }
        const translation = document.createElement('div');
        translation.className = 'translation-text';
        translation.textContent = pair.translation;
        wrapper.appendChild(translation);
    }
    function render(message, continuous) {
        scene.validateMessage(message);
        const chat = currentChatType === 'private' && db.characters.find(item => item.id === currentChatId);
        const container = document.createElement('div');
        container.className = 'scene-turn'; container.dataset.sceneTurnId = message.id;
        let dialogueIndex = 0;
        for (const part of message.scene.blocks) {
            let wrapper;
            if (part.kind === 'dialogue') {
                // Reuse the exact original bubble/portrait/theme DOM with an inert placeholder.
                // Never send narrative text through legacy media/HTML/command detection.
                const safe = { ...message, scene: undefined, content: '[角色的消息：场景文字]', parts: [{ type: 'text', text: '[角色的消息：场景文字]' }],
                    quote: dialogueIndex ? undefined : message.quote };
                wrapper = createBaseMessageBubbleElement(safe, continuous || dialogueIndex > 0);
                wrapper.querySelector('.bubble-content').textContent = part.text;
                if (message.role === 'assistant') applyBilingualDialogue(wrapper, part.text, chat);
                dialogueIndex++;
            } else {
                wrapper = document.createElement('div');
                wrapper.className = 'message-wrapper scene-narration' + (message.isContextDisabled ? ' context-disabled' : '');
                wrapper.dataset.id = message.id;
                const row = document.createElement('div'); row.className = 'message-bubble-row';
                const body = document.createElement('span'); body.className = 'scene-narration-text'; body.textContent = part.text;
                row.appendChild(body); wrapper.appendChild(row);
            }
            wrapper.dataset.segmentId = part.id;
            wrapper.dataset.sceneTurnId = message.id;
            wrapper.tabIndex = 0;
            wrapper.addEventListener('keydown', event => {
                if (!event.isComposing && (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10')) {
                    event.preventDefault(); const box = wrapper.getBoundingClientRect(); handleMessageLongPress(wrapper, box.x, box.y);
                }
            });
            container.appendChild(wrapper);
        }
        return container;
    }
    function setup() {
        if (!$('scene-mode-btn') || $('scene-mode-btn').dataset.bound) return;
        $('scene-mode-btn').dataset.bound = 'true';
        for (const [id, name] of [['scene-help-btn', 'circle-help'], ['scene-mode-close', 'x']]) {
            const svg = window.UvULucide?.[name];
            if (svg) $(id).innerHTML = svg;
        }
        for (const key of ['scene-mode-btn', 'scene-mode-title']) $(key).addEventListener('click', open);
        for (const id of ['scene-recover', 'scene-failed-entry']) $(id).addEventListener('click', () => {
            open();
            if (panelTarget?.chat.sceneDraft) $('scene-draft-text').focus();
        });
        $('scene-mode-form').addEventListener('submit', save);
        $('scene-mode-close').addEventListener('click', close);
        $('scene-return-online').addEventListener('click', returnOnline);
        $('scene-panel-online').addEventListener('click', returnOnline);
        $('scene-help-btn').addEventListener('click', () => {
            showHelp($('scene-help').hidden);
        });
        $('scene-help-back').addEventListener('click', () => showHelp(false));
        $('scene-mode-modal').addEventListener('keydown', event => {
            if (event.key === 'Escape') {
                event.preventDefault(); event.stopPropagation();
                if (!$('scene-help').hidden) showHelp(false); else close();
            }
            if (event.key === 'Tab') {
                const nodes = Array.from($('scene-mode-modal').querySelectorAll('button,input,textarea,select')).filter(el => !el.disabled && el.getClientRects().length);
                const first = nodes[0], last = nodes[nodes.length - 1];
                if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
                else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
            }
        });
        $('scene-copy-draft').addEventListener('click', async () => {
            try { await navigator.clipboard.writeText($('scene-draft-text').value); showToast('已复制原始回复'); }
            catch (_) { $('scene-draft-text').focus(); $('scene-draft-text').select(); showToast('请长按或按Ctrl+C复制已选原文'); }
        });
        refresh();
    }
    Object.assign(scene, { refresh, open, close, render, setup });
})(globalThis);
