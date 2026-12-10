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
                tile.innerHTML = `<button type="button" class="identity-lock-recrop" data-identity-action="crop" data-asset-id="${id}" aria-label="裁切参考图 ${index + 1}"><img src="${url}" data-object-url="${url}" alt="参考图 ${index + 1}"></button>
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
        host.insertAdjacentHTML('beforeend', '<div class="identity-lock-field-label">参考图槽位（最多 3 张，自动 1:1 压缩）</div>');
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

    function confirmCenteredCrop(file) {
        return new Promise(resolve => {
            const url = URL.createObjectURL(file);
            const modal = document.createElement('dialog');
            modal.className = 'identity-lock-crop-modal';
            modal.setAttribute('aria-label', '参考图裁切预览');
            modal.innerHTML = `<section>
                <div class="identity-lock-crop-title"><strong >参考图裁切预览</strong><button type="button" data-crop-cancel aria-label="取消裁切">取消</button></div>
                <div class="identity-lock-crop-viewport"><img alt="正方形裁切预览"></div>
                <label class="identity-lock-crop-zoom"><span>调整裁切范围</span><input type="range" min="1" max="1.8" step="0.05" value="1"><output>1.00×</output></label>
                <p>保存为 1024 × 1024 图片。可以拖动图片查看裁切范围。</p>
                <button type="button" data-crop-confirm>确认并保存</button>
            </section>`;
            const image = modal.querySelector('img');
            const slider = modal.querySelector('input[type="range"]');
            const viewport = modal.querySelector('.identity-lock-crop-viewport');
            const output = modal.querySelector('output');
            image.src = url;
            let zoom = 1, drag = null, offsetX = 0, offsetY = 0;
            const paint = () => {
                const maxOffset = viewport.clientWidth * (zoom - 1) / 2;
                offsetX = Math.max(-maxOffset, Math.min(maxOffset, offsetX));
                offsetY = Math.max(-maxOffset, Math.min(maxOffset, offsetY));
                image.style.transform = `translate(${offsetX}px, ${offsetY}px) scale(${zoom})`;
                output.value = `${zoom.toFixed(2)}×`;
            };
            slider.addEventListener('input', () => { zoom = Number(slider.value); paint(); });
            image.addEventListener('pointerdown', event => {
                drag = { x: event.clientX - offsetX, y: event.clientY - offsetY };
                image.setPointerCapture(event.pointerId);
            });
            image.addEventListener('pointermove', event => {
                if (!drag) return;
                offsetX = event.clientX - drag.x;
                offsetY = event.clientY - drag.y;
                paint();
            });
            image.addEventListener('pointerup', () => { drag = null; });
            image.addEventListener('pointercancel', () => { drag = null; });
            let crop = null;
            modal.addEventListener('close', () => {
                URL.revokeObjectURL(url);
                modal.remove();
                resolve(crop);
            }, { once: true });
            modal.querySelector('[data-crop-cancel]').addEventListener('click', () => modal.close());
            modal.querySelector('[data-crop-confirm]').addEventListener('click', () => {
                crop = { zoom, offsetX, offsetY, viewportSize: viewport.clientWidth };
                modal.close();
            });
            modal.addEventListener('click', event => { if (event.target === modal) modal.close(); });
            document.getElementById('drawing-workshop-screen').append(modal);
            modal.showModal();
            paint();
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
                const button = fileInput.closest('label');
                button?.classList.add('is-busy');
                try {
                    const crop = await confirmCenteredCrop(file);
                    if (!crop || !panel.isConnected) return;
                    await UvUIdentityLock.addAsset(panel.dataset.identityType, panel.dataset.identitySubjectId, file, crop);
                    await rerender(panel);
                } catch (error) {
                    showToast?.(`参考图未保存：${error.message}`);
                } finally {
                    if (fileInput.isConnected) fileInput.value = '';
                    button?.classList.remove('is-busy');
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
                } else if (button.dataset.identityAction === 'crop') {
                    const type = host.dataset.identityType, id = host.dataset.identitySubjectId;
                    const assets = await UvUIdentityLock.listAssets(type + ':' + id);
                    const asset = assets.find(item => item.id === button.dataset.assetId);
                    if (!asset || !host.isConnected) return;
                    const crop = await confirmCenteredCrop(asset.blob);
                    if (!crop || !host.isConnected) return;
                    await UvUIdentityLock.recropAsset(type, id, asset, crop);
                    await rerender(host);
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
