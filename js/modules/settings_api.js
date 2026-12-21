// --- API 设置与预设管理逻辑 ---

function updateApiModelOptions(select, data, provider, selectFirst = false, retainUnlisted = true) {
    const entries = provider === 'gemini' ? data?.models : data?.data;
    if (!Array.isArray(entries)) return false;
    const models = [...new Set(entries.map(item => {
        if (provider === 'gemini') return typeof item?.name === 'string' ? item.name.replace(/^models\//, '') : '';
        return typeof item?.id === 'string' ? item.id : '';
    }).filter(Boolean))];
    if (!models.length) return false;

    const previous = select.value;
    const current = retainUnlisted || models.includes(previous) ? previous : '';
    if (current && !models.includes(current)) models.unshift(current);
    const options = models.map(model => new Option(model, model));
    if (!current && !selectFirst) options.unshift(new Option('请选择副 API 模型', ''));
    select.replaceChildren(...options);
    select.value = current || (selectFirst ? models[0] : '');
    return true;
}

async function saveVisualMemoryEnabled(enabled) {
    try {
        await runDataPersistence(async () => {
            const table = dexieDB.globalSettings;
            const previous = db.apiSettings;
            const value = await dexieDB.transaction('rw', table, async () => {
                // Apply the privacy switch to the saved settings without saving unrelated chat edits.
                const saved = (await table.get('apiSettings'))?.value || {};
                const row = { key: 'apiSettings', value: { ...saved, visualMemoryEnabled: enabled } };
                await table.put(row);
                stagePersistedRecords(table, [row], 'key');
                return row.value;
            });
            db.apiSettings = db.apiSettings === previous ? value : { ...db.apiSettings, visualMemoryEnabled: enabled };
        });
        return true;
    } catch (error) {
        console.warn('保存视觉记忆开关失败:', error);
        showToast('视觉记忆开关未保存，请重试');
        return false;
    }
}

function setupApiSettingsApp() {
    setupMiniMaxTtsSettings();
    const e = document.getElementById('api-form'), t = document.getElementById('fetch-models-btn'),
        a = document.getElementById('api-model'), n = document.getElementById('api-provider'),
        r = document.getElementById('api-url'), s = document.getElementById('api-key'), c = {
            newapi: '',
            deepseek: 'https://api.deepseek.com',
            claude: 'https://api.anthropic.com',
            gemini: 'https://generativelanguage.googleapis.com'
        };
    if (db.apiSettings) {
        n.value = db.apiSettings.provider || 'newapi';
        r.value = db.apiSettings.url || '';
        s.value = db.apiSettings.key || '';
        if (db.apiSettings.model) a.replaceChildren(new Option(db.apiSettings.model, db.apiSettings.model));
    }
    if (db.apiSettings && typeof db.apiSettings.timePerceptionEnabled !== 'undefined') { document.getElementById('time-perception-switch').checked = db.apiSettings.timePerceptionEnabled; }
    if (db.apiSettings && typeof db.apiSettings.streamEnabled !== 'undefined') { document.getElementById('stream-switch').checked = db.apiSettings.streamEnabled; } else { document.getElementById('stream-switch').checked = true; } 
    const visualMemorySwitch = document.getElementById('visual-memory-enabled');
    const visualMemoryContextSwitch = document.getElementById('visual-memory-context-enabled');
    if (visualMemorySwitch) {
        visualMemorySwitch.checked = db.apiSettings?.visualMemoryEnabled === true;
        if (!visualMemorySwitch.dataset.bound) {
            visualMemorySwitch.dataset.bound = 'true';
            visualMemorySwitch.addEventListener('change', async () => {
                const next = visualMemorySwitch.checked;
                if (next && !confirm('开启后，之后发出的图片会异步发送到已配置的副 API，生成文字描述与 OCR。是否继续？')) {
                    visualMemorySwitch.checked = false;
                    return;
                }
                const previous = db.apiSettings?.visualMemoryEnabled === true;
                if (!await saveVisualMemoryEnabled(next)) {
                    visualMemorySwitch.checked = previous;
                    return;
                }
                if (!next) globalThis.UvUVisualMemory?.cancelAnalysis?.();
                showToast(next ? '视觉记忆已开启' : '视觉记忆已关闭');
            });
        }
    }
    if (visualMemoryContextSwitch) {
        visualMemoryContextSwitch.checked = db.apiSettings?.visualMemoryContextEnabled === true;
        if (!visualMemoryContextSwitch.dataset.bound) {
            visualMemoryContextSwitch.dataset.bound = 'true';
            visualMemoryContextSwitch.addEventListener('change', async () => {
                const previous = db.apiSettings?.visualMemoryContextEnabled === true;
                const next = visualMemoryContextSwitch.checked && db.apiSettings?.visualMemoryEnabled === true;
                if (visualMemoryContextSwitch.checked && !db.apiSettings?.visualMemoryEnabled) {
                    visualMemoryContextSwitch.checked = false;
                    showToast('请先开启视觉记忆基础层');
                    return;
                }
                const apiSettings = { ...(db.apiSettings || {}), visualMemoryContextEnabled: next };
                if (!await saveLocalSettingsFields([{ target: db, values: { apiSettings } }])) {
                    visualMemoryContextSwitch.checked = previous;
                    return;
                }
                showToast(next ? '低权重视觉上下文已开启' : '低权重视觉上下文已关闭');
            });
        }
    }
    globalThis.UvUVisualReferenceAlbum?.setupSettingsPanel?.();
    
    setupKeepAliveSettings();

    const tempEnabledSwitch = document.getElementById('temperature-enabled-switch');
    const tempSlider = document.getElementById('temperature-slider');
    const tempValue = document.getElementById('temperature-value');
    
    if (tempEnabledSwitch) {
        if (db.apiSettings && typeof db.apiSettings.temperatureEnabled !== 'undefined') {
            tempEnabledSwitch.checked = db.apiSettings.temperatureEnabled;
        } else {
            tempEnabledSwitch.checked = true; // 默认开启
        }
        if (tempSlider) tempSlider.disabled = !tempEnabledSwitch.checked;
        
        tempEnabledSwitch.addEventListener('change', (e) => {
            if (tempSlider) tempSlider.disabled = !e.target.checked;
        });
    }

    if (tempSlider && tempValue) {
        const savedTemp = (db.apiSettings && db.apiSettings.temperature !== undefined) ? db.apiSettings.temperature : 1.0;
        tempSlider.value = savedTemp;
        tempValue.textContent = savedTemp;

        tempSlider.addEventListener('input', (e) => {
            tempValue.textContent = e.target.value;
        });
    }

    populateApiSelect();
    setupSecondaryApiSettings();
    if (typeof setupSearchableModelPickers === 'function') setupSearchableModelPickers();
    n.addEventListener('change', () => {
        r.value = c[n.value] || ''
    });

    // 提取为全局函数以便复用
    let modelRequestRevision = 0;
    const modelEndpoint = () => JSON.stringify([n.value, r.value.trim().replace(/\/+$/, '')]);
    let loadedModelEndpoint = modelEndpoint();
    const invalidateModels = () => { modelRequestRevision++; t.disabled = false; t.classList.remove('loading'); };
    [n, r, s, a].forEach(input => { input.addEventListener('input', invalidateModels); input.addEventListener('change', invalidateModels); });
    window.fetchAndPopulateModels = async (showToastFlag = true) => {
        const revision = ++modelRequestRevision;
        const database = db;
        const provider = n.value;
        const apiUrl = r.value.trim();
        const apiKey = s.value.trim();
        const modelSelect = a;
        const fetchBtn = t;
        const selectedModel = a.value;
        const valid = () => revision === modelRequestRevision && db === database && n.value === provider &&
            r.value.trim() === apiUrl && s.value.trim() === apiKey && a.value === selectedModel;

        if (!apiUrl || !apiKey) {
            if (showToastFlag) showToast('请先填写API地址和密钥！');
            return;
        }

        if (BLOCKED_API_DOMAINS.some(domain => apiUrl.includes(domain))) {
            if (showToastFlag) showToast('该 API 站点已被屏蔽，无法使用！');
            return;
        }

        const endpoint = resolveApiEndpoint(apiUrl, provider, 'models', {
            key: provider === 'gemini' ? getRandomValue(apiKey) : undefined
        });

        if (fetchBtn) {
            fetchBtn.classList.add('loading');
            fetchBtn.disabled = true;
        }

        try {
            const headers = provider === 'gemini' ? {} : { Authorization: `Bearer ${apiKey}` };
            const response = await fetch(endpoint, { method: 'GET', headers });
            
            if (!response.ok) {
                const error = new Error(`网络响应错误: ${response.status}`);
                error.response = response;
                throw error;
            }

            const data = await response.json();
            if (!valid()) return;
            const endpointIdentity = modelEndpoint();
            const updated = updateApiModelOptions(modelSelect, data, provider, true, endpointIdentity === loadedModelEndpoint);
            if (updated) loadedModelEndpoint = endpointIdentity;
            if (showToastFlag) showToast(updated ? '模型列表拉取成功！' : '没有可用的模型列表，可手动输入模型 ID');
        } catch (err) {
            if (!valid()) return;
            const status = err.response?.status;
            if (showToastFlag) showToast(`模型列表拉取失败${status ? `（HTTP ${status}）` : ''}，可手动输入模型 ID`);
        } finally {
            if (fetchBtn && revision === modelRequestRevision) {
                fetchBtn.classList.remove('loading');
                fetchBtn.disabled = false;
            }
        }
    };

    const primaryDraft = () => JSON.stringify([n.value, r.value, s.value, a.value, tempEnabledSwitch.checked, tempSlider.value]);
    let loadedPrimaryDraft = primaryDraft(), primaryDraftConflict = false;
    window.addEventListener('uvu-primary-api-committed', () => {
        invalidateModels();
        if (primaryDraft() !== loadedPrimaryDraft) { primaryDraftConflict = true; return; }
        const saved = db.apiSettings;
        n.value = saved.provider; r.value = saved.url; s.value = saved.key;
        a.replaceChildren(new Option(saved.model, saved.model));
        loadedModelEndpoint = modelEndpoint();
        tempEnabledSwitch.checked = saved.temperatureEnabled !== false;
        tempSlider.disabled = !tempEnabledSwitch.checked;
        tempSlider.value = saved.temperature ?? 1;
        tempValue.textContent = tempSlider.value;
        loadedPrimaryDraft = primaryDraft(); primaryDraftConflict = false;
    });
    t.addEventListener('click', () => window.fetchAndPopulateModels(true));
    e.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!a.value) return showToast('请选择模型后保存！');
        if (BLOCKED_API_DOMAINS.some(domain => r.value.includes(domain))) {
            return showToast('该 API 站点已被屏蔽，无法保存！');
        }
        const secondary = readSecondaryApiSettings();
        if (secondary.enabled && (!secondary.url || !secondary.key || !secondary.model)) {
            return showToast('请完整填写副 API 地址、密钥和模型！');
        }
        if (secondary.enabled && BLOCKED_API_DOMAINS.some(domain => secondary.url.includes(domain))) {
            return showToast('副 API 站点已被屏蔽，无法保存！');
        }
        if (primaryDraftConflict && !confirm('桌宠已经切换主 API。要用本页草稿覆盖当前主 API 吗？')) return;
        const apiSettings = {
            provider: n.value,
            url: r.value,
            key: s.value,
            model: a.value,
            timePerceptionEnabled: document.getElementById('time-perception-switch').checked,
            streamEnabled: document.getElementById('stream-switch').checked, 
            keepAliveEnabled: document.getElementById('keep-alive-switch') ? document.getElementById('keep-alive-switch').checked : false,
            keepAliveOptions: db.apiSettings?.keepAliveOptions || { screenAwake: true, compatibilityAudio: false },
            temperatureEnabled: document.getElementById('temperature-enabled-switch').checked,
            temperature: parseFloat(document.getElementById('temperature-slider').value),
            secondary,
            visualMemoryEnabled: visualMemorySwitch?.checked === true,
            visualMemoryContextEnabled: visualMemoryContextSwitch?.checked === true,
            visualReferenceAlbumEnabled: document.getElementById('visual-reference-album-enabled')?.checked === true,
            visualReferenceImageModelEnabled: db.apiSettings?.visualReferenceImageModelEnabled === true,
            visualImageModelApproval: db.apiSettings?.visualImageModelApproval || ''
        };
        if (!globalThis.UvUVisualMemoryContext?.modelApproved(apiSettings)) {
            apiSettings.visualReferenceImageModelEnabled = false;
            apiSettings.visualImageModelApproval = '';
        }
        const submittedDraft = primaryDraft();
        if (!await saveLocalSettingsFields([{ target: db, values: { apiSettings } }])) return;
        if (!apiSettings.visualMemoryEnabled) globalThis.UvUVisualMemory?.cancelAnalysis?.();
        const imageSwitch = document.getElementById('visual-reference-image-model-enabled');
        if (imageSwitch) imageSwitch.checked = apiSettings.visualReferenceImageModelEnabled;
        loadedPrimaryDraft = submittedDraft; primaryDraftConflict = false;
        showToast('API设置已保存！')
    })
}

function setupKeepAliveSettings() {
    const toggle = document.getElementById('keep-alive-switch');
    if (!toggle || toggle.dataset.keepAliveBound) return;
    toggle.dataset.keepAliveBound = 'true';
    const screen = document.getElementById('keep-alive-screen-switch');
    const sound = document.getElementById('keep-alive-audio-switch');
    const controls = [toggle, screen, sound].filter(Boolean);
    let busy = false;
    function restoreFields() {
        const saved = db.apiSettings || {}, options = saved.keepAliveOptions || {};
        toggle.checked = Boolean(saved.keepAliveEnabled);
        if (screen) screen.checked = options.screenAwake !== false;
        if (sound) sound.checked = options.compatibilityAudio === true;
    }
    restoreFields();
    const change = async () => {
        if (busy) return;
        busy = true; controls.forEach(el => { el.disabled = true; });
        const previousEnabled = db.apiSettings?.keepAliveEnabled;
        const previousOptions = db.apiSettings?.keepAliveOptions;
        const desired = toggle.checked, options = { screenAwake: screen?.checked !== false, compatibilityAudio: sound?.checked === true };
        try {
            if (!window.KeepAliveManager) throw new Error('KeepAliveUnavailable');
            await window.KeepAliveManager.setEnabled(desired, { ...options, userInitiated: true });
            db.apiSettings = db.apiSettings || {};
            db.apiSettings.keepAliveEnabled = desired; db.apiSettings.keepAliveOptions = options;
            if (await saveData() === false) throw new Error('SaveFailed');
            const status = window.KeepAliveManager.getDiagnostics();
            showToast(desired ? status.screenAwake || status.audioPlaying ? '增强设置已保存' : '已保存，保活能力受浏览器限制' : '持续运行增强已关闭');
        } catch (error) {
            db.apiSettings = db.apiSettings || {};
            if (previousEnabled === undefined) delete db.apiSettings.keepAliveEnabled; else db.apiSettings.keepAliveEnabled = previousEnabled;
            if (previousOptions === undefined) delete db.apiSettings.keepAliveOptions; else db.apiSettings.keepAliveOptions = previousOptions;
            restoreFields();
            try { await window.KeepAliveManager?.setEnabled(Boolean(previousEnabled), previousOptions || { screenAwake: true, compatibilityAudio: false }); } catch (_) {}
            showToast('增强设置保存失败，已恢复原设置');
        } finally { busy = false; controls.forEach(el => { el.disabled = false; }); }
    };
    controls.forEach(el => el.addEventListener('change', change));
}

function setupMiniMaxTtsSettings() {
    const fields = {
        endpoint: document.getElementById('minimax-tts-endpoint'),
        apiKey: document.getElementById('minimax-tts-key'),
        groupId: document.getElementById('minimax-tts-group-id'),
        model: document.getElementById('minimax-tts-model'),
        voiceId: document.getElementById('minimax-tts-voice'),
        speed: document.getElementById('minimax-tts-speed'),
        pitch: document.getElementById('minimax-tts-pitch')
    };
    const saveButton = document.getElementById('minimax-tts-save');
    const previewButton = document.getElementById('minimax-tts-preview');
    if (!saveButton || !previewButton) return;
    const speech = typeof window !== 'undefined' && window.MiniMaxSpeech;
    if (saveButton.dataset.listenerBound === 'true') {
        speech?.refreshRoles?.();
        return;
    }

    const saved = db.minimaxTtsSettings || {};
    fields.endpoint.value = saved.endpoint || 'https://api.minimaxi.com/v1/t2a_v2';
    fields.apiKey.value = saved.apiKey || '';
    fields.groupId.value = saved.groupId || '';
    fields.model.value = saved.model || 'speech-2.8-hd';
    fields.voiceId.value = saved.voiceId || '';
    fields.speed.value = saved.speed || '1';
    fields.pitch.value = saved.pitch ?? '0';
    if (typeof VoiceDirector !== 'undefined') VoiceDirector.setupSettings(saved.director);
    if (speech) speech.setupSettings(saved);

    const updateRangeLabels = () => {
        document.getElementById('minimax-tts-speed-value').textContent = Number(fields.speed.value).toFixed(1);
        document.getElementById('minimax-tts-pitch-value').textContent = fields.pitch.value;
    };
    fields.speed.addEventListener('input', updateRangeLabels);
    fields.pitch.addEventListener('input', updateRangeLabels);
    updateRangeLabels();
    document.getElementById('minimax-tts-status').textContent = saved.apiKey
        ? (saved.voiceId ? '设置已保存，可以试听或点击聊天语音播放。' : '密钥已保存，请填写音色 ID 后试听。')
        : '尚未设置 MiniMax 语音服务。';

    saveButton.dataset.listenerBound = 'true';
    saveButton.addEventListener('click', async () => {
        const endpoint = fields.endpoint.value.trim();
        if (endpoint && !/^https:\/\//i.test(endpoint)) return showToast('MiniMax API 地址必须使用 HTTPS');
        let additions = {};
        try { if (speech) { speech.endpoint(endpoint); additions = speech.fromForm(); } }
        catch (error) { return showToast(error.message); }
        const director = typeof VoiceDirector !== 'undefined' ? VoiceDirector.fromForm() : saved.director;
        if (director?.enabled) {
            try {
                const url = new URL(director.endpoint);
                if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error();
            } catch (_) { return showToast('请填写有效的导演 HTTPS API 地址，不包含查询参数'); }
            if (!director.apiKey || !director.model) return showToast('请填写导演 API 密钥和模型');
        }
        const previous = db.minimaxTtsSettings;
        db.minimaxTtsSettings = {
            endpoint: endpoint || 'https://api.minimaxi.com/v1/t2a_v2',
            apiKey: fields.apiKey.value.trim(),
            groupId: fields.groupId.value.trim(),
            model: fields.model.value.trim() || 'speech-2.8-hd',
            voiceId: fields.voiceId.value.trim(),
            speed: Number(fields.speed.value),
            pitch: Number(fields.pitch.value),
            director,
            ...additions
        };
        saveButton.disabled = true;
        try {
            await saveData();
        } catch (_) {
            db.minimaxTtsSettings = previous;
            showToast('语音设置保存失败，请检查存储空间后重试');
            return;
        } finally { saveButton.disabled = false; }
        document.getElementById('minimax-tts-status').textContent = db.minimaxTtsSettings.apiKey
            ? (db.minimaxTtsSettings.voiceId ? '设置已保存，可以试听或点击聊天语音播放。' : '密钥已保存，请填写音色 ID 后试听。')
            : '设置已保存，请填写 MiniMax API 密钥和音色 ID。';
        showToast('MiniMax 语音设置已保存');
    });
    previewButton.addEventListener('click', previewMiniMaxVoice);
}

function getDefaultSecondaryApiRoutes() {
    return {
        callReply: true,
        callSummary: true,
        journal: true,
        peek: true,
        shop: true,
        imageRecognition: true,
        batteryReminder: true,
        calendar: true,
        coupleSpace: true,
        patPat: true,
        otome: true,
        gomoku: true,
        cinemaText: true
    };
}

function readSecondaryApiSettings() {
    const enabledEl = document.getElementById('secondary-api-enabled');
    const providerEl = document.getElementById('secondary-api-provider');
    const urlEl = document.getElementById('secondary-api-url');
    const keyEl = document.getElementById('secondary-api-key');
    const modelEl = document.getElementById('secondary-api-model');
    const routes = getDefaultSecondaryApiRoutes();

    document.querySelectorAll('[data-secondary-route]').forEach(input => {
        routes[input.dataset.secondaryRoute] = input.checked;
    });

    return {
        enabled: Boolean(enabledEl && enabledEl.checked),
        provider: providerEl ? providerEl.value : 'newapi',
        url: urlEl ? urlEl.value.trim() : '',
        key: keyEl ? keyEl.value.trim() : '',
        model: modelEl ? modelEl.value : '',
        routes,
        routePreferencesVersion: 1
    };
}

function setupSecondaryApiSettings() {
    const enabledEl = document.getElementById('secondary-api-enabled');
    const panel = document.getElementById('secondary-api-panel');
    const providerEl = document.getElementById('secondary-api-provider');
    const urlEl = document.getElementById('secondary-api-url');
    const keyEl = document.getElementById('secondary-api-key');
    const modelEl = document.getElementById('secondary-api-model');
    const fetchBtn = document.getElementById('secondary-fetch-models-btn');
    if (!enabledEl || !panel || !providerEl || !urlEl || !keyEl || !modelEl || !fetchBtn) return;

    const secondary = (db.apiSettings && db.apiSettings.secondary) || {};
    const providerUrls = {
        newapi: '',
        deepseek: 'https://api.deepseek.com',
        claude: 'https://api.anthropic.com',
        gemini: 'https://generativelanguage.googleapis.com'
    };

    enabledEl.checked = Boolean(secondary.enabled);
    providerEl.value = secondary.provider || 'newapi';
    urlEl.value = secondary.url || '';
    keyEl.value = secondary.key || '';
    if (secondary.model) {
        modelEl.innerHTML = '';
        const savedModelOption = document.createElement('option');
        savedModelOption.value = secondary.model;
        savedModelOption.textContent = secondary.model;
        modelEl.appendChild(savedModelOption);
    }
    const savedRoutes = Number(secondary.routePreferencesVersion || 0) < 1
        ? getDefaultSecondaryApiRoutes()
        : { ...getDefaultSecondaryApiRoutes(), ...(secondary.routes || {}) };
    document.querySelectorAll('[data-secondary-route]').forEach(input => {
        input.checked = Boolean(savedRoutes[input.dataset.secondaryRoute]);
    });

    const updatePanelState = () => {
        panel.style.display = enabledEl.checked ? 'block' : 'none';
    };
    updatePanelState();

    if (enabledEl.dataset.listenerBound === 'true') return;
    enabledEl.dataset.listenerBound = 'true';
    enabledEl.addEventListener('change', updatePanelState);
    providerEl.addEventListener('change', () => {
        urlEl.value = providerUrls[providerEl.value] || '';
        modelEl.innerHTML = '<option value="">请重新拉取模型</option>';
    });
    let modelRequestRevision = 0;
    const invalidateModels = () => { modelRequestRevision++; fetchBtn.disabled = false; fetchBtn.classList.remove('loading'); };
    [providerEl, urlEl, keyEl, modelEl, enabledEl].forEach(input => { input.addEventListener('input', invalidateModels); input.addEventListener('change', invalidateModels); });
    fetchBtn.addEventListener('click', async () => {
        const revision = ++modelRequestRevision;
        const database = db;
        const apiUrl = urlEl.value.trim();
        const apiKey = keyEl.value.trim();
        const provider = providerEl.value;
        const selectedModel = modelEl.value;
        const valid = () => revision === modelRequestRevision && db === database && providerEl.value === provider &&
            urlEl.value.trim() === apiUrl && keyEl.value.trim() === apiKey && modelEl.value === selectedModel;
        if (!apiUrl || !apiKey) return showToast('请先填写副 API 地址和密钥！');
        if (BLOCKED_API_DOMAINS.some(domain => apiUrl.includes(domain))) {
            return showToast('副 API 站点已被屏蔽，无法使用！');
        }

        const endpoint = resolveApiEndpoint(apiUrl, provider, 'models', {
            key: provider === 'gemini' ? getRandomValue(apiKey) : undefined
        });
        fetchBtn.disabled = true;
        fetchBtn.classList.add('loading');
        try {
            const headers = provider === 'gemini' ? {} : { Authorization: `Bearer ${apiKey}` };
            const response = await fetch(endpoint, { method: 'GET', headers });
            if (!response.ok) {
                const error = new Error(`网络响应错误: ${response.status}`);
                error.response = response;
                throw error;
            }
            const data = await response.json();
            if (!valid()) return;
            const updated = updateApiModelOptions(modelEl, data, provider);
            showToast(updated ? '副 API 模型列表拉取成功！' : '没有可用的模型列表，可手动输入模型 ID');
        } catch (error) {
            if (!valid()) return;
            const status = error.response?.status;
            showToast(`副 API 模型列表拉取失败${status ? `（HTTP ${status}）` : ''}，可手动输入模型 ID`);
        } finally {
            if (revision === modelRequestRevision) {
                fetchBtn.disabled = false;
                fetchBtn.classList.remove('loading');
            }
        }
    });
}

// --- 预设管理 ---
function _getApiPresets() {
    return db.apiPresets || [];
}

function _createApiPresetId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
        return 'api_preset_' + window.crypto.randomUUID();
    }
    return 'api_preset_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10);
}

function _normalizeApiPresets(arr) {
    const usedIds = new Set();
    return (Array.isArray(arr) ? arr : []).map(preset => {
        const normalized = preset && typeof preset === 'object' ? preset : {};
        if (!normalized.id || usedIds.has(normalized.id)) {
            normalized.id = _createApiPresetId();
        }
        usedIds.add(normalized.id);
        return normalized;
    });
}

function _saveApiPresets(arr) {
    db.apiPresets = _normalizeApiPresets(arr);
    saveData();
    window.dispatchEvent(new CustomEvent('api-presets-updated'));
}

function populateApiSelect() {
    const sel = document.getElementById('api-preset-select');
    if (!sel) return;
    const needsMigration = _getApiPresets().some(p => !p || !p.id);
    const presets = _normalizeApiPresets(_getApiPresets());
    db.apiPresets = presets;
    if (needsMigration) saveData();
    sel.innerHTML = '<option value="">— 选择 API 预设 —</option>';
    presets.forEach(p => {
    const opt = document.createElement('option');
    opt.value = p.name;
    opt.textContent = p.name;
    sel.appendChild(opt);
    });
}

function saveCurrentApiAsPreset() {
    const apiKeyEl = document.querySelector('#api-key');
    const apiUrlEl = document.querySelector('#api-url');
    const providerEl = document.querySelector('#api-provider');
    const modelEl = document.querySelector('#api-model');
    const tempEnabledSwitch = document.getElementById('temperature-enabled-switch');
    const tempSlider = document.getElementById('temperature-slider');

    const data = {
        apiKey: apiKeyEl ? apiKeyEl.value : '',
        apiUrl: apiUrlEl ? apiUrlEl.value : '',
        provider: providerEl ? providerEl.value : '',
        model: modelEl ? modelEl.value : '',
        temperatureEnabled: tempEnabledSwitch ? tempEnabledSwitch.checked : false,
        temperature: tempSlider ? parseFloat(tempSlider.value) : 1.0
    };
    
    let name = prompt('为该 API 预设填写名称（会覆盖同名预设）：');
    if (!name) return;
    const presets = _getApiPresets();
    const idx = presets.findIndex(p => p.name === name);
    const preset = {id: idx >= 0 ? presets[idx].id : _createApiPresetId(), name: name, data: data};
    if (idx >= 0) presets[idx] = preset; else presets.push(preset);
    _saveApiPresets(presets);
    populateApiSelect();
    showToast('API 预设已保存');
}

async function applyApiPreset(name) {
    const presets = _getApiPresets();
    const p = presets.find(x => x.name === name);
    if (!p) return showToast('未找到该预设');
    try {
        const apiKeyEl = document.querySelector('#api-key');
        const apiUrlEl = document.querySelector('#api-url');
        const providerEl = document.querySelector('#api-provider');
        const modelEl = document.querySelector('#api-model');
        const tempEnabledSwitch = document.getElementById('temperature-enabled-switch');
        const tempSlider = document.getElementById('temperature-slider');
        const tempValue = document.getElementById('temperature-value');

        if (apiKeyEl && p.data && typeof p.data.apiKey !== 'undefined') apiKeyEl.value = p.data.apiKey;
        if (apiUrlEl && p.data && typeof p.data.apiUrl !== 'undefined') apiUrlEl.value = p.data.apiUrl;
        if (providerEl && p.data && typeof p.data.provider !== 'undefined') providerEl.value = p.data.provider;
        if (modelEl && p.data && typeof p.data.model !== 'undefined') {
            const model = String(p.data.model);
            modelEl.replaceChildren(new Option(model, model));
            modelEl.value = model;
        }
        if (tempEnabledSwitch && p.data && typeof p.data.temperatureEnabled !== 'undefined') {
            tempEnabledSwitch.checked = p.data.temperatureEnabled;
            if (tempSlider) tempSlider.disabled = !tempEnabledSwitch.checked;
        }
        if (tempSlider && p.data && typeof p.data.temperature !== 'undefined') {
            tempSlider.value = p.data.temperature;
            if (tempValue) tempValue.textContent = p.data.temperature;
        }

        showToast('已应用 API 预设');
    } catch(e) {
        console.error('applyApiPreset error', e);
    }
}

function openApiManageModal() {
    const modal = document.getElementById('api-presets-modal');
    const list = document.getElementById('api-presets-list');
    if (!modal || !list) return;
    list.replaceChildren();
    const presets = _getApiPresets();
    if (!presets.length) {
        const empty = document.createElement('p');
        empty.style.cssText = 'color:#888;margin:6px 0;';
        empty.textContent = '暂无预设';
        list.appendChild(empty);
    }
    presets.forEach((p, idx) => {
        const row = document.createElement('div');
        row.style.display = 'flex';
        row.style.justifyContent = 'space-between';
        row.style.alignItems = 'center';
        row.style.padding = '8px 6px';
        row.style.borderBottom = '1px solid #f6f6f6';

        const left = document.createElement('div');
        left.style.flex = '1';
        left.style.minWidth = '0';
        const name = document.createElement('div');
        name.style.fontWeight = '600';
        name.textContent = String(p.name ?? '');
        const provider = document.createElement('div');
        provider.style.cssText = 'font-size:12px;color:#666;margin-top:4px;';
        provider.textContent = p.data?.provider ? '提供者：' + String(p.data.provider) : '';
        left.append(name, provider);

        const btns = document.createElement('div');
        btns.style.display = 'flex';
        btns.style.gap = '6px';

        const applyBtn = document.createElement('button');
        applyBtn.className = 'btn';
        applyBtn.textContent = '应用';
        applyBtn.onclick = function(){ applyApiPreset(p.name); modal.style.display='none'; };

        const renameBtn = document.createElement('button');
        renameBtn.className = 'btn';
        renameBtn.textContent = '重命名';
        renameBtn.onclick = function(){
            const newName = prompt('输入新名称：', p.name);
            if (!newName) return;
            const all = _getApiPresets();
            if (all.some((item, index) => index !== idx && item.name === newName)) { showToast('该名称已存在，请换一个名称'); return; }
            all[idx].name = newName;
            _saveApiPresets(all);
            openApiManageModal();
            populateApiSelect();
        };

        const delBtn = document.createElement('button');
        delBtn.className = 'btn';
        delBtn.textContent = '删除';
        delBtn.onclick = function(){ if(!confirm('确定删除 "'+p.name+'" ?')) return; const all=_getApiPresets(); all.splice(idx,1); _saveApiPresets(all); openApiManageModal(); populateApiSelect(); };

        btns.appendChild(applyBtn); btns.appendChild(renameBtn); btns.appendChild(delBtn);

        row.appendChild(left); row.appendChild(btns);
        list.appendChild(row);
    });
    modal.style.display = 'flex';
}

function exportApiPresets() {
    const presets = _getApiPresets();
    const blob = new Blob([JSON.stringify(presets, null, 2)], {type: 'application/json'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'api_presets.json'; document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
}
function importApiPresets() {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'application/json';
    inp.onchange = function(e){
        const f = e.target.files[0];
        if (!f) return;
        const r = new FileReader();
        r.onload = function(){ try { const data = JSON.parse(r.result); if (Array.isArray(data)) { _saveApiPresets(data); populateApiSelect(); openApiManageModal(); } else alert('文件格式不正确'); } catch(e){ alert('导入失败：'+e.message); } };
        r.readAsText(f);
    };
    inp.click();
}
