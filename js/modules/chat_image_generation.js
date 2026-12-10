// On-demand photo generation, isolated from ordinary chat replies and workshop state.
const ChatImageGeneration = (() => {
    let ui, target, running, retry, historyDraft, editingPreview;
    const drafts = new Map();
    const savingHistory = new Set();
    const draftLifetime = 15 * 60 * 1000;
    const maxBytes = 15 * 1024 * 1024;
    const cancelled = () => Object.assign(new Error('已取消生成'), { name: 'AbortError' });
    const isSelected = () => ui?.aiMode.checked === true;

    function forget(draft) {
        if (draft && drafts.get(draft.target.history) === draft) drafts.delete(draft.target.history);
    }

    function remember(draft) {
        drafts.delete(draft.target.history);
        drafts.set(draft.target.history, draft);
        while (drafts.size > 3) drafts.delete(drafts.keys().next().value);
    }

    function status(text) {
        if (!ui) return;
        ui.status.textContent = text;
        ui.status.hidden = !text;
        if (ui.loadingTitle) ui.loadingTitle.textContent = text;
    }

    function refresh() {
        if (!ui) return;
        const ai = isSelected(), busy = Boolean(running);
        ui.textMode.disabled = ui.aiMode.disabled = busy;
        ui.input.readOnly = busy;
        const previewable = Boolean(ai && retry?.image && retry.target === target && retry.prompt === ui.input.value.trim());
        const ready = previewable && (!ui.editor || !busy && !editingPreview);
        if (ui.editor) {
            ui.modal.dataset.pvStage = ai ? (busy ? 'loading' : ready ? 'preview' : 'edit') : 'text';
            ui.editor.hidden = busy || ready;
            ui.loading.hidden = !busy;
            ui.close.hidden = !ai || busy || ready;
            ui.back.hidden = !ready;
            ui.title.textContent = ready ? '预览并发送' : '分享照片/视频';
            ui.input.placeholder = ai ? '描述你想生成的照片内容...' : '在这里描述你的照片或视频内容...';
            ui.inputFoot.hidden = !ai;
            ui.charCount.textContent = [...ui.input.value.trim()].length + ' 字';
            ui.loadingPrompt.textContent = ui.input.value.trim();
            if (ai) {
                const settings = db.workshopSettings || {};
                const model = settings.provider === 'gpt' ? settings.gptModel : settings.novelaiModel;
                ui.hint.title = ui.hint.textContent = model ? '工坊 API · ' + model : '使用工坊当前生图配置';
            }
        }
        ui.submit.hidden = Boolean(ui.editor && (busy || ready));
        ui.submit.disabled = busy;
        ui.submit.textContent = busy ? (running.saving ? '保存中…' : '生成中…')
             : ai ? (previewable ? '查看预览' : retry?.raw && retry.prompt === ui.input.value.trim() ? '重试取图'
                : ui.editor && ui.previewCheckbox?.checked ? '生成预览' : '生成并发送') : '发送';
        ui.cancel.hidden = !busy || Boolean(ui.editor && running?.saving);
        ui.cancel.disabled = Boolean(running?.saving);
        ui.hint.hidden = !ai;
        ui.form.setAttribute('aria-busy', String(busy));
        if (ui.preview) {
            ui.preview.hidden = !ready;
            const retryable = Boolean(ai && retry && retry.prompt === ui.input.value.trim());
            ui.draftActions.hidden = !retryable || Boolean(ui.editor && (busy || editingPreview));
            if (ui.editor) {
                ui.previewConfirm.hidden = !ready;
                ui.discard.hidden = ui.draftActions.hidden;
                if (!ui.discard.hidden) ui.close.hidden = true;
                ui.caption.textContent = ready ? '描述：' + retry.prompt : '';
            }
            ui.previewToggle.hidden = !ai;
            ui.previewCheckbox.disabled = busy;
            ui.previewConfirm.disabled = ui.previewRegenerate.disabled = busy;
            if (ready) { ui.previewImage.src = retry.image; ui.previewSave.href = retry.image; }
            else { ui.previewImage.removeAttribute('src'); ui.previewSave.removeAttribute('href'); }
        }
    }

    function cancel() {
        if (!running || running.saving) return;
        const session = running;
        running = null;
        clearTimeout(session.timer);
        session.controller.abort();
        status('已取消生成');
        refresh();
    }

    function open() {
        // A pending database commit owns its message, but no longer owns a reopened dialog.
        editingPreview = false;
        if (running?.saving) running = null;
        else cancel();
        target = captureChatSendTarget();
        historyDraft = null;
        for (const draft of drafts.values()) if (draft.expires <= Date.now() || !isChatSendTargetValid(draft.target)) forget(draft);
        const draft = target && drafts.get(target.history);
        retry = draft && !draft.saving && draft.target.chat === target.chat && draft.target.type === target.type &&
            draft.key === JSON.stringify(db.workshopSettings || {}) ? draft : null;
        if (retry) {
            retry.target = target;
            historyDraft = retry.historyDraft || null;
            retry.reopened = true;
            ui.input.value = retry.prompt;
            ui.aiMode.checked = true;
            ui.textMode.checked = false;
            if (ui.previewCheckbox) ui.previewCheckbox.checked = true;
        }
        status(retry?.unknown ? '上次生成结果未确认；可选择重新生图' : retry?.image ? '已恢复图片草稿' : retry?.raw ? '已恢复生成结果，可重试取图' : '');
        refresh();
    }

    function useHistory(item) {
        if (!ui || running || !isChatSendTargetValid(target) || !ui.modal.classList.contains('visible')) return false;
        const draft = workshopDraftFromHistory(item, db.workshopSettings);
        if (!draft) return false;
        retry = null;
        historyDraft = draft;
        editingPreview = false;
        ui.input.value = item.prompt;
        ui.aiMode.checked = true;
        ui.textMode.checked = false;
        if (ui.previewCheckbox) ui.previewCheckbox.checked = true;
        status('已回填草稿：' + [draft.model, draft.size || `${draft.width}×${draft.height}`, draft.seed === undefined ? '' : `种子 ${draft.seed}`].filter(Boolean).join(' · '));
        refresh();
        return true;
    }

    function setup() {
        if (ui) return;
        const field = id => document.getElementById(id);
        if (!field('pv-mode-ai')) return;
        ui = { modal: field('send-pv-modal'), form: field('send-pv-form'), input: field('pv-text-input'),
            textMode: field('pv-mode-text'), aiMode: field('pv-mode-ai'), submit: field('pv-send-btn'),
            cancel: field('pv-cancel-generation'), status: field('pv-generation-status'), hint: field('pv-generation-hint') };
        const editor = field('pv-panel-editor');
        if (editor) {
            Object.assign(ui, { editor, loading: field('pv-panel-loading'), title: field('pv-panel-title'),
                back: field('pv-back-edit'), close: field('pv-panel-close'), loadingTitle: field('pv-loading-title'), loadingPrompt: field('pv-loading-prompt'),
                charCount: field('pv-char-count'), inputFoot: ui.form.querySelector('.pv-input-foot') });
            ui.close.addEventListener('click', () => ui.modal.classList.remove('visible'));
            ui.back.addEventListener('click', () => {
                editingPreview = true;
                status('');
                refresh();
                ui.input.focus();
            });
        }
        for (const mode of [ui.textMode, ui.aiMode]) mode.addEventListener('change', () => {
            cancel(); editingPreview = false; retry = null; historyDraft = null; status(''); refresh();
        });
        ui.input.addEventListener('input', refresh);
        ui.cancel.addEventListener('click', cancel);
        ui.modal.addEventListener('click', event => { if (event.target === ui.modal) cancel(); });
        if (typeof MutationObserver !== 'undefined') new MutationObserver(() => {
            if (!ui.modal.classList.contains('visible')) cancel();
        }).observe(ui.modal, { attributes: true, attributeFilter: ['class'] });
        if (typeof document.createElement === 'function' && ui.hint?.insertAdjacentElement) {
            const toggle = document.createElement('label'); toggle.className = ui.editor ? 'pv-preview-choice' : 'feature-help';
            toggle.innerHTML = '<input id="pv-confirm-preview" type="checkbox"> 生成后先预览';
            ui.hint.insertAdjacentElement('afterend', toggle);
            const preview = document.createElement('div'); preview.id = 'pv-generated-preview'; preview.hidden = true;
            preview.innerHTML = '<div class="pv-preview-stage"><img alt="本次生成图片预览"><a id="pv-generated-save" download="UvU-generated-image.png">保存图片</a></div><p class="pv-preview-caption"></p>';
            const confirm = document.createElement('button');
            confirm.id = 'pv-generated-confirm';
            confirm.type = 'button';
            confirm.className = 'btn btn-primary';
            confirm.textContent = '确认发送';
            toggle.insertAdjacentElement('afterend', preview);
            const draftActions = document.createElement('div'); draftActions.id = 'pv-image-draft-actions';
            draftActions.innerHTML = '<button id="pv-generated-regenerate" type="button">重新生图</button> <button id="pv-draft-discard" type="button">丢弃草稿</button>';
            preview.insertAdjacentElement('afterend', draftActions);
            const discard = draftActions.querySelector('#pv-draft-discard');
            if (ui.editor) {
                ui.status.before(preview);
                ui.submit.before(draftActions);
                ui.submit.after(confirm);
                discard.textContent = '丢弃';
                ui.close.after(discard);
            } else {
                preview.append(confirm);
            }
            Object.assign(ui, { previewToggle: toggle, previewCheckbox: toggle.querySelector('input'), preview, draftActions,
                previewImage: preview.querySelector('img'), previewSave: preview.querySelector('a'),
                caption: preview.querySelector('.pv-preview-caption'), previewConfirm: confirm, previewRegenerate: draftActions.querySelector('#pv-generated-regenerate'),
                discard });
            ui.previewCheckbox.addEventListener('change', refresh);
            ui.previewConfirm.addEventListener('click', () => send(ui.input.value, true));
            ui.discard.addEventListener('click', () => {
                if (running) return;
                forget(retry); retry = null; editingPreview = false; status(''); refresh();
                if (ui.editor) ui.input.focus();
            });
            ui.previewRegenerate.addEventListener('click', () => {
                if (running) return;
                forget(retry); retry = null; send(ui.input.value, false, true);
            });
        }
        refresh();
    }

    function assertActive(session) {
        if (running !== session || session.controller.signal.aborted) throw cancelled();
        if (!isChatSendTargetValid(session.target)) throw new Error('聊天或存档已变化，本次图片未发送，请重新打开后重试');
    }

    async function cancellable(promise, signal) {
        let onAbort;
        const cancellation = new Promise((_, reject) => {
            onAbort = () => reject(cancelled());
            signal.addEventListener('abort', onAbort, { once: true });
            if (signal.aborted) onAbort();
        });
        try { return await Promise.race([promise, cancellation]); }
        finally { signal.removeEventListener('abort', onAbort); }
    }

    async function readImageBlob(response, signal) {
        const tooLarge = () => new Error('生成图片超过 15MB，请降低工坊图片尺寸');
        if (Number(response.headers?.get('content-length')) > maxBytes) {
            if (response.body?.cancel) Promise.resolve(response.body.cancel()).catch(() => {});
            throw tooLarge();
        }
        if (!response.body?.getReader) {
            // Without streams no bounded read is possible; do not buffer unknown-size responses.
            throw new Error('图片下载需要浏览器流式读取支持，请更新浏览器后重试');
        }
        const reader = response.body.getReader(), chunks = [];
        let bytes = 0, complete = false;
        try {
            while (true) {
                const part = await cancellable(reader.read(), signal);
                if (part.done) { complete = true; break; }
                bytes += part.value.byteLength;
                if (bytes > maxBytes) throw tooLarge();
                chunks.push(part.value);
            }
            return new Blob(chunks);
        } finally {
            if (!complete) Promise.resolve(reader.cancel()).catch(() => {});
            reader.releaseLock();
        }
    }

    async function validateDecodedImage(blob, mime, signal) {
        const bytes = new Uint8Array(await blob.arrayBuffer()), view = new DataView(bytes.buffer);
        const broken = () => new Error('生成图片损坏或不完整，请保留本次结果并重试下载');
        let width = 0, height = 0;
        if (mime === 'image/png') {
            if (bytes.length < 45 || view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452) throw broken();
            width = view.getUint32(16); height = view.getUint32(20);
            let cursor = 8, ended = false, data = false;
            while (cursor + 12 <= bytes.length) {
                const size = view.getUint32(cursor), type = view.getUint32(cursor + 4);
                if (size > bytes.length - cursor - 12) throw broken();
                data ||= type === 0x49444154;
                cursor += size + 12;
                if (type === 0x49454e44) { ended = size === 0; break; }
            }
            if (!ended || !data || cursor !== bytes.length) throw broken();
        } else if (mime === 'image/jpeg') {
            if (bytes.length < 4 || bytes[bytes.length - 2] !== 255 || bytes[bytes.length - 1] !== 217) throw broken();
            for (let i = 2; i + 8 < bytes.length;) {
                if (bytes[i++] !== 255) break;
                while (bytes[i] === 255) i++;
                const marker = bytes[i++]; if (marker === 0xda || marker === 0xd9) break;
                if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) continue;
                const size = view.getUint16(i); if (size < 2 || size > bytes.length - i) throw broken();
                if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)) { height = view.getUint16(i + 3); width = view.getUint16(i + 5); break; }
                i += size;
            }
            if (!width || !height) throw broken();
        } else if (mime === 'image/webp') {
            if (bytes.length < 30 || view.getUint32(4, true) + 8 !== bytes.length) throw broken();
            const tag = String.fromCharCode(...bytes.slice(12, 16));
            if (tag === 'VP8X') { width = 1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16); height = 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16); }
            else if (tag === 'VP8 ' && bytes[23] === 0x9d && bytes[24] === 1 && bytes[25] === 0x2a) { width = view.getUint16(26, true) & 0x3fff; height = view.getUint16(28, true) & 0x3fff; }
            else if (tag === 'VP8L' && bytes[20] === 0x2f) { const value = view.getUint32(21, true); width = (value & 0x3fff) + 1; height = ((value >>> 14) & 0x3fff) + 1; }
            if (!width || !height) throw broken();
        }
        if (!width || !height || width > 8192 || height > 8192 || width * height > 24000000) throw new Error('生成图片尺寸或像素过大（最多2400万像素、单边8192），请降低工坊尺寸');
        if (signal.aborted) throw cancelled();
        // Browser decode validates compressed content after dimensions pass. Node fixtures validate container structure.
        if (typeof createImageBitmap === 'function') {
            let bitmap;
            const decoding = createImageBitmap(new Blob([blob], { type: mime }));
            decoding.then(result => { if (signal.aborted) result.close(); }, () => {});
            try { bitmap = await cancellable(decoding, signal); if (bitmap.width !== width || bitmap.height !== height) throw broken(); }
            catch (error) { if (signal.aborted) throw cancelled(); throw broken(); }
            finally { bitmap?.close(); }
        } else if (typeof Image === 'function' && typeof URL.createObjectURL === 'function') {
            const url = URL.createObjectURL(new Blob([blob], { type: mime })), image = new Image();
            try { image.src = url; await cancellable(image.decode(), signal); if (image.naturalWidth !== width || image.naturalHeight !== height) throw broken(); }
            catch (error) { if (signal.aborted) throw cancelled(); throw broken(); }
            finally { image.src = ''; URL.revokeObjectURL(url); }
        }
    }
    async function imageData(value, signal) {
        if (typeof value !== 'string' || !value.trim()) throw new Error('生图接口没有返回有效图片');
        value = value.trim();
        let blob;
        if (/^https?:\/\//i.test(value)) {
            const url = new URL(value);
            if (url.username || url.password) throw new Error('图片下载地址无效');
            let response;
            try { response = await fetch(url.href, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' }); }
            catch (error) {
                if (signal.aborted) throw cancelled();
                throw new Error('图片已生成，但下载失败；请检查图片外链和跨域访问设置');
            }
            if (!response.ok) throw new Error(`图片下载失败（HTTP ${response.status}），请检查图片外链`);
            blob = await readImageBlob(response, signal);
        } else {
            const encoded = value.replace(/^data:image\/(?:png|jpe?g|webp);base64,/i, '').replace(/\s/g, '');
            if (encoded.length > Math.ceil(maxBytes * 4 / 3) + 4) throw new Error('生成图片超过 15MB，请降低工坊图片尺寸');
            let decoded;
            try { decoded = atob(encoded); }
            catch (_) { throw new Error('生图接口没有返回有效图片'); }
            blob = new Blob([Uint8Array.from(decoded, char => char.charCodeAt(0))]);
        }
        if (signal.aborted) throw cancelled();
        if (blob.size > maxBytes) throw new Error('生成图片超过 15MB，请降低工坊图片尺寸');
        const bytes = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
        const mime = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 ? 'image/png'
            : bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff ? 'image/jpeg'
            : bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
                bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50 ? 'image/webp' : '';
        if (!mime) throw new Error('生图接口没有返回有效的 PNG、JPEG 或 WebP 图片');
        await validateDecodedImage(blob, mime, signal);
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(new Error('生成图片读取失败，请重试'));
            reader.readAsDataURL(new Blob([blob], { type: mime }));
        });
    }

    function errorText(error, session) {
        if (session.timedOut) return '生图等待超时，本次图片未发送，请稍后重试';
        if (error.name === 'AbortError') return '已取消生成';
        if (/^(?:未配置|聊天或存档|图片|生成图片|生图接口|请先在工坊)/.test(error.message)) return error.message;
        const http = error.message?.match(/生图 API 请求失败 \((\d+)\)/);
        return http ? `生图失败（HTTP ${http[1]}），请检查工坊 API 设置` : '生图失败，请检查工坊 API 配置或网络后重试';
    }

    async function send(text, confirmPreview = false, regenerate = false) {
        text = String(text || '').trim();
        if (!text || running) return false;
        const source = target || captureChatSendTarget();
        if (!isChatSendTargetValid(source)) {
            status('聊天或存档已变化，请重新打开后重试');
            return false;
        }
        if (source.type === 'private' && typeof relationshipCanSend === 'function' && !relationshipCanSend(source.chat)) return false;
        const settings = structuredClone(db.workshopSettings || {});
        const key = JSON.stringify(settings);
        const prepared = retry?.target === source && retry.prompt === text && retry.key === key;
        if (savingHistory.has(source.history)) { status('上次发送正在保存，请稍候'); return false; }
        if (prepared && retry.unknown) { status('上次生成结果未确认；需要再次提交时，请选择重新生图'); return false; }
        // Confirmation sends exactly the prepared preview; it cannot buy a new image.
        if (confirmPreview && !(retry?.target === source && retry.prompt === text && retry.key === key && retry.image)) {
            status('预览已失效，请重新生成并预览后发送');
            refresh(); return false;
        }
        if (editingPreview && prepared && retry.image && !confirmPreview) {
            editingPreview = false;
            refresh();
            return false;
        }
        editingPreview = false;
        const session = { target: source, controller: new AbortController(), saving: false, timedOut: false, requirePreview: !!historyDraft || prepared && retry.reopened };
        running = session;
        session.timer = setTimeout(() => {
            if (running === session && !session.saving) { session.timedOut = true; session.controller.abort(); }
        }, 180000);
        status('正在生成图片…'); refresh();
        try {
            let image;
            if (retry?.target === source && retry.prompt === text && retry.key === key && retry.image) image = retry.image;
            else {
                if (retry && (retry.target !== source || retry.prompt !== text || retry.key !== key)) retry = null;
                if (typeof window.executeImageGeneration !== 'function') throw new Error('请先在工坊完成生图 API 配置，并刷新页面');
                const result = retry?.target === source && retry.prompt === text && retry.key === key && retry.raw
                    ? { imageData: retry.raw }
                    : await cancellable(window.executeImageGeneration(settings, text, {
                        signal: session.controller.signal, historyDraft,
                        regenerateAttempt: regenerate ? 1 : 0
                    }), session.controller.signal);
                assertActive(session);
                retry = { target: source, prompt: text, key, historyDraft, raw: result.imageData, reopened: session.requirePreview };
                retry.expires = Date.now() + draftLifetime; remember(retry);
                status('正在准备图片…');
                image = await cancellable(imageData(result.imageData, session.controller.signal), session.controller.signal);
                assertActive(session);
                retry = { target: source, prompt: text, key, historyDraft, image, reopened: session.requirePreview };
                retry.expires = Date.now() + draftLifetime; remember(retry);
            }
            assertActive(session);
            if ((ui?.previewCheckbox?.checked || session.requirePreview) && !confirmPreview) {
                status(ui?.editor ? '' : '图片已生成；请预览后确认发送，也可先保存图片或重新生图');
                return false;
            }
            if (source.type === 'private' && typeof relationshipCanSend === 'function' && !relationshipCanSend(source.chat)) return false;
            session.saving = true; clearTimeout(session.timer); refresh();
            savingHistory.add(source.history);
            const savingDraft = retry;
            savingDraft.saving = true;
            session.draft = savingDraft;
            const { chat, type, chatId } = source;
            const name = type === 'private' ? chat.myName : chat.me.nickname;
            const message = { id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, role: 'user',
                content: image, parts: [{ type: 'text', text: `[${name}发来了一张图片：]\n图片描述：${text}` },
                    { type: 'image', data: image }], timestamp: Date.now() };
            if (type === 'group') message.senderId = 'user_me';
            const mutation = beginChatMutation(chat, type);
            if (typeof prepareRelationshipMessage === 'function') prepareRelationshipMessage(chat, message, type);
            chat.history.push(message);
            if (isChatTargetVisible(source)) addMessageBubble(message, chatId, type);
            if (!await saveChatMutation(mutation, '图片发送未保存，请重试')) {
                if (running === session) status('图片已生成，但发送未保存；可重试发送');
                return false;
            }
            renderChatList();
            forget(savingDraft);
            if (running === session) {
                retry = null;
                ui?.modal.classList.remove('visible');
            }
            showToast('图片已发送');
            return true;
        } catch (error) {
            if (running === session && session.timedOut && !retry?.raw) {
                retry = { target: source, prompt: text, key, historyDraft, unknown: true, expires: Date.now() + draftLifetime };
                remember(retry);
            }
            if (running === session) status(errorText(error, session) + (retry?.raw ? '；生成结果已保留，可重试下载，无需重新生图' : ''));
            return false;
        } finally {
            if (session.draft) { session.draft.saving = false; savingHistory.delete(source.history); }
            clearTimeout(session.timer);
            if (running === session) { running = null; refresh(); }
        }
    }

    return { setup, open, isSelected, send, cancel, useHistory };
})();
