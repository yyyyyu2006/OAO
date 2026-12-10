(() => {
    const presets = [
        { label: '轻度', value: 0.40 },
        { label: '标准', value: 0.68 },
        { label: '高还原', value: 0.85 }
    ];
    const escape = value => typeof escapeDisplayHtml === 'function'
        ? escapeDisplayHtml(String(value ?? ''))
        : String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
    let listenersReady = false;
    let testMode = 'off';

    function identitySettings() {
        if (!db.workshopSettings.identityLock) {
            db.workshopSettings.identityLock = { dualStrategy: 'priority_char', novelaiConflictPolicy: 'identity-first', softenOnRegenerate: true };
        }
        return db.workshopSettings.identityLock;
    }

    function refreshTestSubjects() {
        if (typeof db === 'undefined') return;
        if (!db.workshopSettings) db.workshopSettings = {};
        const select = document.getElementById('identity-lock-test-character');
        if (select) {
            const previous = select.value;
            const bound = db.workshopSettings?.boundCharacters || [];
            select.replaceChildren(...bound.map(item => {
                const character = db.characters?.find(entry => String(entry.id) === String(item.charId));
                if (!character) return null;
                const option = document.createElement('option');
                option.value = String(character.id);
                option.textContent = character.remarkName || character.name || '角色';
                return option;
            }).filter(Boolean));
            if ([...select.options].some(option => option.value === previous)) select.value = previous;
            select.hidden = !['char', 'dual'].includes(testMode) || !select.options.length;
        }
        document.querySelectorAll('[data-identity-test-mode]').forEach(button => {
            button.setAttribute('aria-pressed', String(button.dataset.identityTestMode === testMode));
        });
        const labels = { off: '关闭', char: '角色', user: 'User', dual: '双人' };
        const status = document.getElementById('identity-lock-test-label');
        if (status) status.textContent = labels[testMode];
        document.querySelectorAll('[data-identity-setting]').forEach(input => {
            const value = identitySettings()[input.dataset.identitySetting];
            if (input.type === 'checkbox') input.checked = value !== false;
            else if (value) input.value = value;
        });
    }

    function getTestSubjects() {
        const subjects = [];
        const select = document.getElementById('identity-lock-test-character');
        if (['char', 'dual'].includes(testMode) && select?.value) subjects.push({ kind: 'char', id: select.value });
        if (['user', 'dual'].includes(testMode)) subjects.push({ kind: 'user', id: 'uvu-local-user' });
        return subjects;
    }

    function releaseImages(host) {
        host.querySelectorAll('img[data-object-url]').forEach(image => URL.revokeObjectURL(image.dataset.objectUrl));
    }

    function renderAssets(container, profile, assets) {
        container.className = 'identity-lock-assets';
        assets.sort((a, b) => Number(b.id === profile.primaryAssetId) - Number(a.id === profile.primaryAssetId));
        for (let index = 0; index < UvUIdentityLock.maxFiles; index++) {
            const asset = assets[index];
            const tile = document.createElement(asset ? 'div' : 'label');
            tile.className = asset ? 'identity-lock-asset' : 'identity-lock-asset identity-lock-upload';
            if (asset) {
                const url = URL.createObjectURL(asset.blob);
                const id = escape(asset.id);
                const primary = asset.id === profile.primaryAssetId;
                tile.innerHTML = `<button type="button" class="identity-lock-recrop" data-identity-action="preview" data-asset-id="${id}" aria-label="查看参考图 ${index + 1}"><img src="${url}" data-object-url="${url}" alt="参考图 ${index + 1}"></button>
                    ${primary ? '<span class="identity-lock-badge">主图</span>' : `<button type="button" class="identity-lock-badge" data-identity-action="primary" data-asset-id="${id}">设为主图</button>`}
                    <button type="button" class="identity-lock-remove" data-identity-action="remove" data-asset-id="${id}" aria-label="移除参考图 ${index + 1}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>`;
            } else {
                tile.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><span>${index === 0 ? '上传主图' : '补充角度'}</span><input type="file" accept="image/png,image/jpeg,image/webp" data-identity-upload aria-label="上传参考图 ${index + 1}">`;
            }
            container.append(tile);
        }
    }

    async function mount(type, subjectId, host, label) {
        if (!host || !window.UvUIdentityLock) return;
        const stamp = (Number(host.dataset.identityRenderStamp) || 0) + 1;
        host.dataset.identityRenderStamp = String(stamp);
        const profile = await UvUIdentityLock.getProfile(type, String(subjectId)) || UvUIdentityLock.defaults({ type, id: String(subjectId) });
        const assets = await UvUIdentityLock.listAssets(profile.id);
        if (host.dataset.identityRenderStamp !== String(stamp)) return;
        if (!host.isConnected) return;
        releaseImages(host);
        host.replaceChildren();
        host.classList.add('identity-lock-panel');
        host.dataset.identityType = type;
        host.dataset.identitySubjectId = String(subjectId);
        const header = document.createElement('div');
        header.className = 'identity-lock-header';
        header.innerHTML = `<div><strong>${type === 'user' ? '我的锁脸档案 (User)' : '锁脸参考'}</strong><span class="identity-lock-chip" data-enabled="${profile.enabled}">${profile.enabled ? '已开启' : '未开启'}</span></div><label class="identity-lock-toggle"><input type="checkbox" role="switch" aria-label="开启${escape(label)}锁脸" data-identity-field="enabled" ${profile.enabled ? 'checked' : ''}></label>`;
        host.append(header);
        host.insertAdjacentHTML('beforeend', '<div class="identity-lock-field-label">参考图槽位（最多 3 张）</div>');
        const assetRegion = document.createElement('div');
        renderAssets(assetRegion, profile, assets);
        host.append(assetRegion);
        const controls = document.createElement('div');
        controls.className = 'identity-lock-controls';
        const strength = Math.round(Math.max(0.20, Math.min(0.88, profile.preference?.strength ?? 0.68)) * 100);
        controls.innerHTML = `<div class="identity-lock-strength-heading"><span>锁脸程度</span><output>${(strength / 100).toFixed(2)}</output></div><div class="identity-lock-presets">${presets.map(item => `<button type="button" data-identity-action="preset" data-strength="${item.value}" aria-pressed="${Math.abs(item.value - strength / 100) < 0.005}"><strong>${item.label}</strong><small>${item.value.toFixed(2)}</small></button>`).join('')}</div><input type="range" min="20" max="88" step="1" value="${strength}" data-identity-field="strength" aria-label="锁脸程度"><label class="identity-lock-anchor">固定外貌锚点词<input type="text" maxlength="500" data-identity-field="anchorTraits" placeholder="例如：黑短发，灰蓝眼，左耳黑钉" value="${escape(profile.anchorTraits || '')}"></label><div class="identity-lock-save-status" aria-live="polite">已保存</div>`;
        host.append(controls);
        if (profile.enabled && assets.length === 0) {
            const note = document.createElement('p');
            note.className = 'identity-lock-empty-note';
            note.textContent = '当前没有可用参考图。生图时只会使用已填写的外貌锚点词。';
            host.append(note);
        }
    }

    async function rerender(host) {
        const type = host.dataset.identityType;
        const subjectId = host.dataset.identitySubjectId;
        const label = host.dataset.identityLabel || (type === 'user' ? 'User' : '角色');
        await mount(type, subjectId, host, label);
    }

    async function patchFrom(host, patch) {
        const status = host.querySelector('.identity-lock-save-status');
        if (status) status.textContent = '保存中…';
        try {
            const profile = await UvUIdentityLock.updateProfile(host.dataset.identityType, host.dataset.identitySubjectId, patch);
            if ('enabled' in patch) {
                const chip = host.querySelector('.identity-lock-chip');
                chip.textContent = profile.enabled ? '已开启' : '未开启';
                chip.dataset.enabled = String(profile.enabled);
            }
            if ('preference' in patch) {
                host.querySelector('output').value = profile.preference.strength.toFixed(2);
                host.querySelector('[data-identity-field="strength"]').value = Math.round(profile.preference.strength * 100);
                host.querySelectorAll('[data-identity-action="preset"]').forEach(button => {
                    button.setAttribute('aria-pressed', String(Number(button.dataset.strength) === profile.preference.strength));
                });
            }
            if (status) status.textContent = '已保存';
        } catch (error) {
            if (status) status.textContent = '保存失败';
            if ('enabled' in patch) host.querySelector('[data-identity-field="enabled"]').checked = !patch.enabled;
            showToast?.(`锁脸设置未保存：${error.message}`);
        }
    }

    function showReferencePreview(asset) {
        return new Promise(resolve => {
            const url = URL.createObjectURL(asset.blob);
            const modal = document.createElement('dialog');
            modal.className = 'identity-lock-crop-modal';
            modal.setAttribute('aria-labelledby', 'identity-reference-title');
            modal.innerHTML = `<section>
                <div class="identity-lock-crop-title"><strong id="identity-reference-title">参考图预览</strong><button type="button" data-crop-cancel autofocus>关闭</button></div>
                <div class="identity-lock-crop-viewport"><img alt="当前参考图"></div>
                <label class="identity-lock-crop-zoom" hidden><span>缩放</span><input type="range" min="1" max="1.8" step="0.05"><output></output></label>
                <div class="identity-lock-preview-actions">
                    <button type="button" data-crop-start>裁切用于生图</button>
                    <button type="button" data-crop-reset hidden>使用完整图</button>
                    <button type="button" data-crop-confirm hidden>保存裁切</button>
                    <button type="button" data-crop-replace>重新导入原图</button>
                    <input type="file" accept="image/png,image/jpeg,image/webp" hidden>
                </div>
                <p data-crop-note></p>
            </section>`;
            const image = modal.querySelector('img');
            const slider = modal.querySelector('input[type="range"]');
            const fileInput = modal.querySelector('input[type="file"]');
            const viewport = modal.querySelector('.identity-lock-crop-viewport');
            const output = modal.querySelector('output');
            const start = modal.querySelector('[data-crop-start]');
            const save = modal.querySelector('[data-crop-confirm]');
            const reset = modal.querySelector('[data-crop-reset]');
            const note = modal.querySelector('[data-crop-note]');
            const legacy = asset.originalPreserved !== true;
            image.src = url;
            note.textContent = legacy ? '旧版只保存了方图。重新导入原图即可补回画面。'
                : asset.crop ? '生图正在使用裁切选区。这里显示完整参考图。' : '生图正在使用完整参考图。';
            reset.textContent = legacy ? '使用已保存图' : '使用完整图';
            reset.hidden = !asset.crop;

            let { zoom, x, y } = asset.crop || { zoom: 1, x: 0, y: 0 };
            let editing = false, drag = null, result = null;
            slider.value = zoom;
            const shortEdge = Math.min(asset.width, asset.height);
            const paint = () => {
                const limits = UvUIdentityLock.cropLimits(asset.width, asset.height, zoom);
                x = Math.max(-limits.x, Math.min(limits.x, x));
                y = Math.max(-limits.y, Math.min(limits.y, y));
                image.style.width = (asset.width / shortEdge * zoom * 100) + '%';
                image.style.height = (asset.height / shortEdge * zoom * 100) + '%';
                image.style.left = (50 + x * 100) + '%';
                image.style.top = (50 + y * 100) + '%';
                output.value = zoom.toFixed(2) + '×';
            };
            start.addEventListener('click', () => {
                editing = true;
                viewport.classList.add('is-cropping');
                viewport.tabIndex = 0;
                viewport.setAttribute('aria-label', '裁切选区，可用方向键移动图片');
                slider.closest('label').hidden = save.hidden = false;
                start.hidden = true;
                note.textContent = '拖动或用方向键移动图片，方框内的画面用于生图。';
                paint();
                slider.focus();
            });
            slider.addEventListener('input', () => { zoom = Number(slider.value); paint(); });
            viewport.addEventListener('pointerdown', event => {
                if (!editing || drag || event.button !== 0) return;
                drag = { id: event.pointerId, startX: event.clientX, startY: event.clientY, x, y, size: viewport.clientWidth };
                viewport.setPointerCapture(event.pointerId);
            });
            viewport.addEventListener('pointermove', event => {
                if (drag?.id !== event.pointerId) return;
                x = drag.x + (event.clientX - drag.startX) / drag.size;
                y = drag.y + (event.clientY - drag.startY) / drag.size;
                paint();
            });
            viewport.addEventListener('lostpointercapture', () => { drag = null; });
            viewport.addEventListener('keydown', event => {
                const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
                if (!editing || !move) return;
                event.preventDefault();
                x += move[0] * 0.05;
                y += move[1] * 0.05;
                paint();
            });
            save.addEventListener('click', () => { result = { crop: { zoom, x, y } }; modal.close(); });
            reset.addEventListener('click', () => { result = { crop: null }; modal.close(); });
            modal.querySelector('[data-crop-replace]').addEventListener('click', () => fileInput.click());
            fileInput.addEventListener('change', () => {
                const file = fileInput.files?.[0];
                if (file) { result = { file }; modal.close(); }
            });
            modal.querySelector('[data-crop-cancel]').addEventListener('click', () => modal.close());
            modal.addEventListener('click', event => { if (event.target === modal) modal.close(); });
            modal.addEventListener('close', () => {
                URL.revokeObjectURL(url);
                modal.remove();
                resolve(result);
            }, { once: true });
            document.getElementById('drawing-workshop-screen').append(modal);
            modal.showModal();
        });
    }

    function bindEvents() {
        if (listenersReady) return;
        listenersReady = true;
        document.addEventListener('change', async event => {
            const field = event.target.closest('[data-identity-field]');
            const host = field?.closest('.identity-lock-panel');
            if (host && field.dataset.identityField === 'enabled') {
                await patchFrom(host, { enabled: field.checked });
            } else if (host && field.dataset.identityField === 'strength') {
                await patchFrom(host, { preference: { tier: 'custom', strength: Math.min(0.88, Number(field.value) / 100) } });
            }
            const fileInput = event.target.closest('[data-identity-upload]');
            const panel = fileInput?.closest('.identity-lock-panel');
            const file = fileInput?.files?.[0];
            if (panel && file) {
                const type = panel.dataset.identityType, id = panel.dataset.identitySubjectId;
                const status = panel.querySelector('.identity-lock-save-status');
                if (status) status.textContent = '保存参考图…';
                fileInput.disabled = true;
                try {
                    await UvUIdentityLock.addAsset(type, id, file);
                    if (panel.isConnected) await rerender(panel);
                } catch (error) {
                    if (status) status.textContent = '保存失败';
                    showToast?.(`参考图未保存：${error.message}`);
                } finally {
                    fileInput.value = '';
                    fileInput.disabled = false;
                }
            }
        });
        document.addEventListener('input', event => {
            const input = event.target.closest('[data-identity-field="strength"]');
            if (!input) return;
            const output = input.closest('.identity-lock-controls')?.querySelector('output');
            if (output) output.value = (Math.min(88, Number(input.value)) / 100).toFixed(2);
        });
        document.addEventListener('change', async event => {
            const textarea = event.target.closest('[data-identity-field="anchorTraits"]');
            const host = textarea?.closest('.identity-lock-panel');
            if (host) await patchFrom(host, { anchorTraits: textarea.value.trim() });
        });
        document.addEventListener('click', async event => {
            const modeButton = event.target.closest('[data-identity-test-mode]');
            if (modeButton) {
                testMode = modeButton.dataset.identityTestMode;
                refreshTestSubjects();
                return;
            }
            const button = event.target.closest('[data-identity-action]');
            const host = button?.closest('.identity-lock-panel');
            if (!button || !host) return;
            try {
                if (button.dataset.identityAction === 'preset') {
                    await patchFrom(host, { preference: { tier: 'preset', strength: Number(button.dataset.strength) } });
                } else if (button.dataset.identityAction === 'preview') {
                    const type = host.dataset.identityType, id = host.dataset.identitySubjectId;
                    const assets = await UvUIdentityLock.listAssets(type + ':' + id);
                    const asset = assets.find(item => item.id === button.dataset.assetId);
                    if (!asset || !button.isConnected) return;
                    const result = await showReferencePreview(asset);
                    if (!result || !host.isConnected) return;
                    if (result.file) await UvUIdentityLock.replaceAsset(type, id, asset, result.file);
                    else await UvUIdentityLock.recropAsset(type, id, asset, result.crop);
                    await rerender(host);
                    [...host.querySelectorAll('[data-identity-action="preview"]')]
                        .find(control => control.dataset.assetId === asset.id)?.focus();
                } else if (button.dataset.identityAction === 'primary') {
                    await UvUIdentityLock.setPrimary(host.dataset.identityType, host.dataset.identitySubjectId, button.dataset.assetId);
                    await rerender(host);
                } else if (button.dataset.identityAction === 'remove') {
                    await UvUIdentityLock.removeAsset(host.dataset.identityType, host.dataset.identitySubjectId, button.dataset.assetId);
                    await rerender(host);
                }
            } catch (error) {
                showToast?.(`锁脸设置未保存：${error.message}`);
            }
        });
        document.addEventListener('change', async event => {
            const input = event.target.closest('[data-identity-setting]');
            if (!input) return;
            const settings = identitySettings();
            const key = input.dataset.identitySetting;
            const value = input.type === 'checkbox' ? input.checked : input.value;
            const next = { ...settings, [key]: value };
            if (!await saveLocalSettingsFields([{ target: db.workshopSettings, values: { identityLock: next } }])) {
                input.type === 'checkbox' ? input.checked = settings[key] !== false : input.value = settings[key];
                showToast?.('锁脸协同设置未保存，请重试');
                return;
            }
            db.workshopSettings.identityLock = next;
        });
        document.addEventListener('change', event => {
            if (event.target.id === 'identity-lock-test-character') refreshTestSubjects();
        });
    }

    function createHost(type, subjectId, label) {
        bindEvents();
        const host = document.createElement('section');
        host.dataset.identityLabel = label;
        mount(type, subjectId, host, label).catch(error => {
            host.textContent = `锁脸档案加载失败：${error.message}`;
        });
        return host;
    }

    window.UvUIdentityLockUI = Object.freeze({ createHost, releaseImages, refreshTestSubjects, getTestSubjects });
})();
