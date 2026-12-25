// --- 生图核心逻辑 ---
let currentGeneratedImage = null;
let currentGeneratedPayload = null;
function workshopImageDownload(image) {
    // The workshop and AirDrop can both receive a URL, a data URL or bare Base64.
    const value = typeof image === 'string' ? image.trim() : '';
    const remote = /^https?:\/\//i.test(value);
    const type = /^data:image\/(png|jpe?g|webp|gif|avif);base64,/i.exec(value)?.[1]?.toLowerCase();
    const format = type || (value.startsWith('/9j/') ? 'jpeg' : value.startsWith('UklGR') ? 'webp' :
        value.startsWith('R0lGOD') ? 'gif' : 'png');
    const href = remote || type ? value : `data:image/${format};base64,${value}`;
    return { href, extension: format === 'jpeg' ? 'jpg' : format, remote };
}
async function workshopReadBytes(response, max = 24 * 1024 * 1024) {
    if (Number(response.headers?.get('content-length')) > max) { await response.body?.cancel(); throw new Error('图片响应过大'); }
    if (!response.body?.getReader) { const buffer = await response.arrayBuffer(); if (buffer.byteLength > max) throw new Error('图片响应过大'); return buffer; }
    const reader = response.body.getReader(), chunks = []; let total = 0;
    try { while (true) { const { value, done } = await reader.read(); if (value) { total += value.byteLength; if (total > max) throw new Error('图片响应过大'); chunks.push(value); } if (done) break; }
        const bytes = new Uint8Array(total); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; } return bytes.buffer;
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

function initWorkshopGeneration() {
    const generateBtn = document.getElementById('workshop-generate-btn');
    const saveCacheBtn = document.getElementById('workshop-save-cache-btn');
    const downloadBtn = document.getElementById('workshop-download-btn');
    const previewActions = document.getElementById('workshop-preview-actions');

    if (!generateBtn) return;
    
    // 保存到缓存按钮
    if (saveCacheBtn) {
        saveCacheBtn.addEventListener('click', async () => {
            if (!currentGeneratedImage || !currentGeneratedPayload) {
                showToast('没有可保存的图片');
                return;
            }
            try { await saveToHistory(currentGeneratedImage, currentGeneratedPayload); }
            catch (error) { showToast('保存失败，请重试：' + error.message); return; }
            showToast('已保存到缓存');
            // 保存后隐藏保存按钮，避免重复保存
            saveCacheBtn.style.display = 'none';
        });
    }

    // 下载按钮
    if (downloadBtn) {
        downloadBtn.addEventListener('click', () => {
            if (!currentGeneratedImage) {
                showToast('没有可下载的图片');
                return;
            }
            const a = document.createElement('a');
            const download = workshopImageDownload(currentGeneratedImage);
            a.href = download.href;
            if (download.remote) {
                a.target = '_blank'; // URL 可能跨域，最好在新窗口打开
                a.rel = 'noopener noreferrer';
            } else {
                a.download = `workshop_${Date.now()}.${download.extension}`;
            }
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
        });
    }
    
    generateBtn.addEventListener('click', async () => {
        if (isGenerating) {
            showToast('正在生成中，请稍候...');
            return;
        }
        
        const settings = db.workshopSettings;
        const provider = settings.provider || 'novelai';
        
        // 从当前激活的预设中获取 URL 和 Key
        let apiUrl = '';
        let apiKey = '';
        if (settings.apiPresets && settings.apiPresets[provider] && settings.activeApiPresetId && settings.activeApiPresetId[provider]) {
            const activePreset = settings.apiPresets[provider].find(p => p.id === settings.activeApiPresetId[provider]);
            if (activePreset) {
                apiUrl = activePreset.url;
                apiKey = activePreset.key;
            }
        }
        
        // 兼容旧数据
        if (!apiUrl) apiUrl = settings[provider + 'ApiUrl'];
        if (!apiKey) apiKey = settings[provider + 'ApiKey'];
        
        const model = settings[provider + 'Model'];
        
        if (!apiUrl || !apiKey) {
            showToast('请先配置 API 地址和密钥');
            return;
        }
        
        if (!model) {
            showToast('请先选择模型');
            return;
        }
        
        // 强制从输入框获取最新值
        if (provider === 'novelai') {
            const positiveInput = document.getElementById('workshop-positive-prompt');
            const characterInput = document.getElementById('workshop-character-prompt');
            const negativeInput = document.getElementById('workshop-negative-prompt');
            const ratioRadios = document.querySelectorAll('input[name="workshop-aspect-ratio"]');
            let selectedRatio = '3:4';
            ratioRadios.forEach(r => { if (r.checked) selectedRatio = r.value; });
            
            if (positiveInput) settings.positivePrompt = positiveInput.value;
            if (characterInput) settings.characterPrompt = characterInput.value;
            if (negativeInput) settings.negativePrompt = negativeInput.value;
            settings.aspectRatio = selectedRatio;
            
            if (!settings.positivePrompt) {
                showToast('请输入正面提示词');
                return;
            }
        } else if (provider === 'gpt') {
            const testPromptInput = document.getElementById('workshop-gpt-test-prompt');
            if (testPromptInput) settings.gptTestPrompt = testPromptInput.value;
            
            if (!settings.gptTestPrompt) {
                showToast('请输入测试画面描述');
                return;
            }
            
            const ratioRadios = document.querySelectorAll('input[name="workshop-gpt-aspect-ratio"]');
            let selectedRatio = '1024x1024';
            ratioRadios.forEach(r => { if (r.checked) selectedRatio = r.value; });
            settings.gptAspectRatio = selectedRatio;
            
            const qualitySelect = document.getElementById('workshop-gpt-quality');
            if (qualitySelect) settings.gptQuality = qualitySelect.value;
            
            const styleSelect = document.getElementById('workshop-gpt-style');
            if (styleSelect) settings.gptStyle = styleSelect.value;
        }
        
        isGenerating = true;
        const originalText = generateBtn.innerHTML;
        generateBtn.innerHTML = '⏳ 生成中...';
        generateBtn.disabled = true;
        
        try {
            await saveData();
            const identitySubjects = window.UvUIdentityLockUI?.getTestSubjects?.() || [];
            const { imageData, payload } = await window.executeImageGeneration(settings, null, { identitySubjects });
            
            // 暂存数据并渲染图片
            currentGeneratedImage = imageData;
            currentGeneratedPayload = payload;
            renderPreviewImage(imageData);
            
            // 显示操作按钮
            if (previewActions) {
                previewActions.style.display = 'flex';
                if (saveCacheBtn) saveCacheBtn.style.display = 'block'; // 恢复保存按钮显示
            }
            
            showToast('生成成功！请选择是否保存。');
            
        } catch (error) {
            console.error('Generation error:', error);
            showToast('生成失败: ' + error.message);
        } finally {
            isGenerating = false;
            generateBtn.innerHTML = originalText;
            generateBtn.disabled = false;
        }
    });
}

// --- 统一生图调用函数 ---
function identityAnchorText(plan) {
    return (plan || []).filter(entry => entry.anchorTraits).map(entry => {
        const label = entry.subject.kind === 'user' ? 'User' : '角色';
        return `${label}外貌保持为：${entry.anchorTraits}`;
    }).join('。');
}

function identitySubjectPrompt(plan, referencedSubjects = null) {
    if (!plan?.length) return '';
    const references = [];
    let number = 1;
    for (const entry of plan) {
        const assets = referencedSubjects
            ? (referencedSubjects.has(`${entry.subject.kind}:${entry.subject.id}`) ? entry.assets : [])
            : entry.assets;
        if (!assets.length) continue;
        const label = entry.subject.kind === 'user' ? 'User' : 'Char';
        const first = number;
        number += assets.length;
        references.push(`参考图 ${first}${assets.length > 1 ? `–${number - 1}` : ''} 只对应画面中的 ${label}，请分别保留其面部与发色特征，避免人物特征互相混合。`);
    }
    const anchors = identityAnchorText(plan);
    return [references.join(' '), anchors].filter(Boolean).join('\n');
}

function identityUserPrompt(prompt, plan) {
    return plan.some(entry => entry.subject.kind === 'user')
        ? String(prompt || '').replace(/\{\{\s*user(?:\.name)?\s*\}\}/gi, 'User')
        : prompt;
}

function appendIdentityPrompt(prompt, plan) {
    prompt = identityUserPrompt(prompt, plan);
    const identityText = identitySubjectPrompt(plan);
    return identityText ? `${prompt}\n\n${identityText}` : prompt;
}

function identityAssetsForOpenAI(plan) {
    return (plan || []).flatMap(entry => entry.assets.map(asset => ({
        subject: entry.subject.kind,
        asset
    }))).slice(0, 6);
}

function identityPlanWithoutReferences(plan) {
    return (plan || []).map(entry => ({ ...entry, assets: [] }));
}

function novelAIReferencePlan(plan, settings) {
    const policy = settings.identityLock?.novelaiConflictPolicy || 'identity-first';
    if (policy === 'vibe-first' && settings.vibe?.enabled && settings.vibe.activeImageId) {
        return identityPlanWithoutReferences(plan);
    }
    const active = (plan || []).filter(entry => entry.assets.length);
    if (!active.length) return identityPlanWithoutReferences(plan);
    const preferredKind = settings.identityLock?.dualStrategy === 'priority_user' ? 'user' : 'char';
    const selected = active.find(entry => entry.subject.kind === preferredKind) || active[0];
    const asset = selected.assets.find(item => item.id === selected.profile.primaryAssetId) || selected.assets[0];
    return (plan || []).map(entry => ({ ...entry, assets: entry === selected ? [asset] : [] }));
}

const unavailableIdentityEdits = new Map();

function resolveGPTImageEndpoint(apiUrl, operation) {
    let url = String(apiUrl || '').trim();
    const queryIndex = url.indexOf('?');
    const query = queryIndex >= 0 ? url.slice(queryIndex) : '';
    url = (queryIndex >= 0 ? url.slice(0, queryIndex) : url).replace(/\/+$/, '');
    if (/\/v1\/images\/(?:generations|edits)$/.test(url)) return url.replace(/\/(?:generations|edits)$/, `/${operation}`) + query;
    if (/\/v1\/images$/.test(url)) return `${url}/${operation}${query}`;
    if (/\/v1$/.test(url)) return `${url}/images/${operation}${query}`;
    return `${url}/v1/images/${operation}${query}`;
}

function normalizeGPTGenerationEndpoint(apiUrl) {
    let url = apiUrl;
    if (url.endsWith('/')) url = url.slice(0, -1);
    if (!url.endsWith('/v1/images/generations')) {
        if (!url.endsWith('/v1')) url += '/v1/images/generations';
        else url += '/images/generations';
    }
    return url;
}

function isEditsEndpointUnsupported(response, body) {
    if ([405, 501].includes(response.status)) return true;
    if (response.status === 404) return /(?:route|endpoint|path).{0,35}(?:not found|missing|unsupported|not supported)|(?:not found|unsupported|not supported).{0,35}(?:route|endpoint|path)/i.test(body);
    if (response.status !== 400) return false;
    return /(?:unsupported_endpoint|endpoint.{0,30}(?:not supported|unsupported)|model.{0,60}(?:does not|doesn't) support.{0,30}(?:image editing|edits|image inputs))/i.test(body);
}

function isNovelReferenceUnsupported(response, body) {
    if (![400, 404, 405, 422].includes(response.status)) return false;
    return /(?:unsupported|unknown|unexpected|unrecognized|not supported).{0,80}(?:director_reference|precise reference)|(?:director_reference|precise reference).{0,80}(?:unsupported|not supported|unknown|unexpected)/i.test(body);
}

async function blobToBase64(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    }
    return btoa(binary);
}

async function applyNovelAIIdentity(payload, plan, settings, regenerateAttempt) {
    const active = (plan || []).filter(entry => entry.assets.length);
    if (!active.length) return { payload, applied: false };
    const policy = settings.identityLock?.novelaiConflictPolicy || 'identity-first';
    if (settings.vibe?.enabled && settings.vibe.activeImageId && policy === 'vibe-first') return { payload, applied: false };
    const selected = active.find(entry => entry.subject.kind === (settings.identityLock?.dualStrategy === 'priority_user' ? 'user' : 'char')) || active[0];
    const asset = selected.assets.find(item => item.id === selected.profile.primaryAssetId) || selected.assets[0];
    const image = await blobToBase64(await window.UvUIdentityLock.prepareNovelReference(asset.blob, asset.crop));
    payload.parameters.director_reference_images = [image];
    payload.parameters.director_reference_descriptions = [{
        use_coords: false,
        use_order: false,
        legacy_uc: false,
        caption: { base_caption: 'character', char_captions: [] }
    }];
    const reduceOnRetry = regenerateAttempt && settings.identityLock?.softenOnRegenerate !== false;
    payload.parameters.director_reference_strength_values = [Math.max(0, selected.strength - (reduceOnRetry ? 0.10 : 0))];
    payload.parameters.director_reference_secondary_strength_values = [0.50];
    payload.parameters.director_reference_information_extracted = [1.0];
    delete payload.parameters.reference_image_multiple;
    delete payload.parameters.reference_information_extracted_multiple;
    delete payload.parameters.reference_strength_multiple;
    return { payload, applied: true, selected };
}

window.executeImageGeneration = async function(settings, customPrompt = null, { signal, historyDraft, identitySubjects, regenerateAttempt = 0 } = {}) {
    const checkCancelled = () => { if (signal?.aborted) throw Object.assign(new Error('生图已取消'), { name: 'AbortError' }); };
    checkCancelled();
    const provider = settings.provider || 'novelai';
    if (historyDraft && historyDraft.provider !== provider) throw new Error('生图接口已切换，请重新选择历史草稿');
    
    // 从当前激活的预设中获取 URL 和 Key
    let apiUrl = '';
    let apiKey = '';
    let activePreset = null;
    if (settings.apiPresets && settings.apiPresets[provider] && settings.activeApiPresetId && settings.activeApiPresetId[provider]) {
        activePreset = settings.apiPresets[provider].find(p => p.id === settings.activeApiPresetId[provider]);
        if (activePreset) {
            apiUrl = activePreset.url;
            apiKey = activePreset.key;
        }
    }
    
    // 兼容旧数据
    if (!apiUrl) apiUrl = settings[provider + 'ApiUrl'];
    if (!apiKey) apiKey = settings[provider + 'ApiKey'];
    
    const model = historyDraft?.model || settings[provider + 'Model'];

    if (!apiUrl || !apiKey || !model) {
        throw new Error(`未配置 ${provider.toUpperCase()} API，请先在工坊中完成设置`);
    }

    let payload;
    let identityRoute = 'text';
    let referenceOrder = [];
    let response;
    let finalApiUrl = apiUrl;
    let responseFormat = activePreset?.responseFormat || 'auto';
    const identityPlan = window.UvUIdentityLock && !historyDraft
        ? await window.UvUIdentityLock.requestPlan(customPrompt || (provider === 'gpt' ? settings.gptTestPrompt : [settings.positivePrompt, settings.characterPrompt].filter(Boolean).join(', ')), settings, identitySubjects)
        : [];
    checkCancelled();

    if (provider === 'gpt') {
        const generationUrl = identityPlan.length
            ? resolveGPTImageEndpoint(finalApiUrl, 'generations')
            : normalizeGPTGenerationEndpoint(finalApiUrl);
        const editUrl = resolveGPTImageEndpoint(finalApiUrl, 'edits');
        const editImages = identityAssetsForOpenAI(identityPlan);
        const capabilityKey = JSON.stringify([editUrl, model, activePreset?.id, activePreset?.revision]);
        const canTryEdits = !historyDraft && editImages.length > 0 && /^gpt-image-/i.test(model)
            && (unavailableIdentityEdits.get(capabilityKey) || 0) <= Date.now();
        finalApiUrl = canTryEdits ? editUrl : generationUrl;

        const promptPlan = canTryEdits ? identityPlan : identityPlanWithoutReferences(identityPlan);
        payload = historyDraft ? { model, prompt: customPrompt, n: 1, size: historyDraft.size, response_format: 'b64_json',
            ...(historyDraft.quality ? { quality: historyDraft.quality } : {}), ...(historyDraft.style ? { style: historyDraft.style } : {}) }
            : await buildGPTPayload(settings, appendIdentityPrompt(customPrompt || settings.gptTestPrompt, promptPlan));
        checkCancelled();
        if (canTryEdits) {
            const form = new FormData();
            form.append('model', payload.model);
            form.append('prompt', payload.prompt);
            form.append('n', String(payload.n || 1));
            if (payload.size) form.append('size', payload.size);
            if (payload.quality) form.append('quality', payload.quality);
            if (payload.style) form.append('style', payload.style);
            if (/^gpt-image-1(?:\.5)?$/i.test(model)) {
                const strongestReference = Math.max(...identityPlan.map(entry => entry.strength || 0));
                form.append('input_fidelity', strongestReference >= 0.55 ? 'high' : 'low');
            }
            for (const [index, { asset }] of editImages.entries()) {
                const blob = asset.crop ? await window.UvUIdentityLock.prepareEditReference(asset) : asset.blob;
                const extension = { 'image/jpeg': 'jpg', 'image/png': 'png' }[blob.type] || 'webp';
                form.append('image[]', blob, 'reference-' + (index + 1) + '.' + extension);
            }
            checkCancelled();
            response = await fetch(editUrl, {
                method: 'POST', ...(signal ? { signal } : {}),
                headers: { 'Authorization': `Bearer ${apiKey}` }, body: form
            });
            if (response.ok) {
                identityRoute = 'edits';
                referenceOrder = editImages.map(entry => entry.asset.id);
            } else {
                const errorText = await response.text();
                if (isEditsEndpointUnsupported(response, errorText)) {
                    checkCancelled();
                    if (unavailableIdentityEdits.size >= 32) unavailableIdentityEdits.delete(unavailableIdentityEdits.keys().next().value);
                    unavailableIdentityEdits.set(capabilityKey, Date.now() + 5 * 60 * 1000);
                    finalApiUrl = generationUrl;
                    responseFormat = 'json';
                    payload = await buildGPTPayload(settings, appendIdentityPrompt(customPrompt || settings.gptTestPrompt,
                        identityPlanWithoutReferences(identityPlan)));
                    if (/^gpt-image-/i.test(model)) delete payload.response_format;
                    checkCancelled();
                    response = await fetch(generationUrl, {
                        method: 'POST', ...(signal ? { signal } : {}),
                        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
                        body: JSON.stringify(payload)
                    });
                } else {
                    throw new Error(`生图 API 请求失败 (${response.status}): ${errorText}`);
                }
            }
        } else {
            if (identityPlan.length && /^gpt-image-/i.test(model)) delete payload.response_format;
            if (identityPlan.length) console.info('【统一生图】GPT 锁脸降级为外貌锚点', { model, subjects: identityPlan.map(item => item.subject.kind) });
            response = await fetch(generationUrl, {
                method: 'POST', ...(signal ? { signal } : {}),
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
                body: JSON.stringify(payload)
            });
        }
    } else if (provider === 'novelai') {
        const protocol = activePreset?.protocol || 'novelai';
        if (historyDraft && Boolean(historyDraft.size) !== (protocol === 'openai')) throw new Error('生图接口已切换，请重新选择历史草稿');
        let referencePlan = !historyDraft && protocol === 'novelai' && /nai-diffusion-4-5/.test(model)
            ? novelAIReferencePlan(identityPlan, settings)
            : identityPlanWithoutReferences(identityPlan);
        let novelaiPayload = historyDraft?.size ? null : await buildNovelAIPayload(historyDraft ? {
            novelaiModel: model, negativePrompt: '', aspectRatio: '1:1'
        } : settings, customPrompt, referencePlan);
        if (historyDraft && novelaiPayload) {
            const params = novelaiPayload.parameters;
            novelaiPayload.input = customPrompt;
            Object.assign(params, { width: historyDraft.width, height: historyDraft.height, negative_prompt: historyDraft.negative });
            if (historyDraft.seed !== undefined) params.seed = historyDraft.seed;
            if (params.v4_prompt) params.v4_prompt.caption.base_caption = customPrompt;
            if (params.v4_negative_prompt) params.v4_negative_prompt.caption.base_caption = historyDraft.negative;
        }
        checkCancelled();
        let identityApplied = false;
        const novelReferenceEligible = !historyDraft && protocol === 'novelai' && /nai-diffusion-4-5/.test(model)
            && referencePlan.some(entry => entry.assets.length);
        if (novelReferenceEligible) {
            try {
                const result = await applyNovelAIIdentity(novelaiPayload, referencePlan, settings, regenerateAttempt);
                identityApplied = result.applied;
                identityRoute = 'novelai-reference';
                referenceOrder = referencePlan.flatMap(entry => entry.assets.map(asset => asset.id));
            } catch (error) {
                checkCancelled();
                console.warn('【统一生图】人物参考无法转换，本次使用外貌锚点');
                referencePlan = identityPlanWithoutReferences(identityPlan);
                const seed = novelaiPayload.parameters.seed;
                novelaiPayload = await buildNovelAIPayload(settings, customPrompt, referencePlan);
                novelaiPayload.parameters.seed = seed;
            }
        }
        checkCancelled();
        payload = historyDraft?.size ? { model, prompt: customPrompt, n: 1, size: historyDraft.size, response_format: 'b64_json' } : protocol === 'openai'
            ? buildNovelAIOpenAICompatiblePayload(novelaiPayload)
            : novelaiPayload;
        if (!identityPlan.length) console.log('【统一生图】发送给 NovelAI 的最终提示词:', novelaiPayload?.input || customPrompt);
        if (identityApplied) console.info('【统一生图】NovelAI 人物参考已启用', { model, subjects: identityPlan.map(item => item.subject.kind) });
        else if (!identityPlan.length) console.log(`【统一生图】接口协议: ${protocol}，完整 Payload:`, JSON.stringify(payload, null, 2));

        if (protocol === 'novelai') {
            const baseUrl = apiUrl.replace(/\/ai\/generate-image-stream$/, '').replace(/\/ai\/generate-image$/, '').replace(/\/$/, '');
            const useNonStream = responseFormat === 'binary'
                || (responseFormat === 'auto' && /\/ai\/generate-image\/?$/.test(apiUrl));
            if (useNonStream) {
                finalApiUrl = `${baseUrl}/ai/generate-image`;
                responseFormat = 'binary';
            } else {
                finalApiUrl = `${baseUrl}/ai/generate-image-stream`;
                responseFormat = 'sse';
            }
        } else if (protocol === 'openai') {
            finalApiUrl = normalizeOpenAIImageUrl(apiUrl);
            responseFormat = 'json';
        } else {
            // 自定义直连：完整 URL 原样使用。
            finalApiUrl = apiUrl;
        }

        const headers = {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json'
        };

        if (responseFormat === 'sse') {
            headers['Accept'] = 'text/event-stream';
        } else if (responseFormat === 'binary') {
            headers['Accept'] = 'application/x-zip-compressed';
        } else if (responseFormat === 'json') {
            headers['Accept'] = 'application/json';
        }

        response = await fetch(finalApiUrl, {
            method: 'POST',
            ...(signal ? { signal } : {}),
            headers: headers,
            body: JSON.stringify(payload)
        });
        if (!response.ok && identityApplied) {
            const errorText = await response.text();
            if (isNovelReferenceUnsupported(response, errorText)) {
                console.info('【统一生图】NovelAI 网关未接受人物参考字段，本次改用原参数与外貌锚点');
                const fallbackPayload = await buildNovelAIPayload(settings, customPrompt, identityPlanWithoutReferences(identityPlan));
                checkCancelled();
                fallbackPayload.parameters.seed = payload.parameters.seed;
                payload = fallbackPayload;
                identityRoute = 'text';
                referenceOrder = [];
                response = await fetch(finalApiUrl, {
                    method: 'POST', ...(signal ? { signal } : {}), headers,
                    body: JSON.stringify(payload)
                });
            } else {
                throw new Error(`生图 API 请求失败 (${response.status}): ${errorText}`);
            }
        }
    }

    checkCancelled();
    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`生图 API 请求失败 (${response.status}): ${errorText}`);
    }

    let imageData = '';
    if (typeof window.parseImageResponse === 'function') {
        imageData = await window.parseImageResponse(response, responseFormat);
    } else {
        throw new Error("未找到图片解析函数");
    }

    if (identityPlan.length) {
        payload.identitySummary = { route: identityRoute, referenceOrder, subjects: identityPlan.map(entry => ({
            kind: entry.subject.kind, id: entry.subject.id, revision: entry.profile.revision
        })) };
        // Reference bytes belong to the request only, including after saving to the gallery.
        if (payload.parameters) delete payload.parameters.director_reference_images;
    }
    return { imageData, payload };
};

// --- 全局图片响应解析函数 ---
window.parseImageResponse = async function(response, expectedFormat = 'auto') {
    const contentType = response.headers.get('content-type') || '';
    console.log('Response Content-Type:', contentType);
    let imageData = '';
    
    // 处理 Server-Sent Events (SSE) 流式响应
    if (expectedFormat === 'sse' || contentType.includes('text/event-stream')) {
        const reader = response.body.getReader(), decoder = new TextDecoder();
        let buffer = '', total = 0;
        const parseLine = line => {
            if (!line.startsWith('data:')) return;
            let packet; try { packet = JSON.parse(line.slice(5).trim()); } catch (_) { return; }
            if (!packet || typeof packet !== 'object' || Array.isArray(packet)) return;
            if (packet.event_type === 'error' || packet.code) throw new Error('NovelAI 错误: ' + String(packet.message || packet.code).slice(0, 300));
            if (packet.event_type === 'intermediate') return;
            imageData = packet.b64 || packet.image || packet.images?.[0] || imageData;
        };
        try {
            while (!imageData) {
                const { value, done } = await reader.read();
                total += value?.byteLength || 0;
                if (total > 24 * 1024 * 1024) throw new Error('图片响应过大');
                buffer += decoder.decode(value, { stream: !done });
                const lines = buffer.split('\n'); buffer = lines.pop();
                if (done && buffer.trim()) lines.push(buffer);
                for (const line of lines) { parseLine(line); if (imageData) break; }
                if (done) break;
            }
        } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
    } else {
        // 非流式响应：读取为 ArrayBuffer 进行智能嗅探
        const arrayBuffer = await workshopReadBytes(response);
        const bytes = new Uint8Array(arrayBuffer);
        
        if (bytes.length === 0) {
            throw new Error('API 返回了空数据');
        }
        
        // 嗅探魔数 (Magic Numbers)
        const isZip = bytes[0] === 0x50 && bytes[1] === 0x4B && bytes[2] === 0x03 && bytes[3] === 0x04;
        const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47;
        const isJpg = bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF;
        const isWebp = bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46;
        const isJson = bytes[0] === 0x7B || bytes[0] === 0x5B; // '{' or '['
        
        if (isZip) {
            console.log('Detected ZIP file, attempting standard parsing...');
            try {
                const view = new DataView(arrayBuffer);
                let eocdOffset = -1;
                
                // 从末尾向前搜索 EOCD (0x06054b50)
                for (let i = bytes.length - 22; i >= 0; i--) {
                    if (view.getUint32(i, true) === 0x06054b50) {
                        eocdOffset = i;
                        break;
                    }
                }
                
                if (eocdOffset === -1) throw new Error("未找到 ZIP EOCD 标记");
                
                // 读取 Central Directory 信息
                const entryCount = view.getUint16(eocdOffset + 10, true);
                const cdOffset = view.getUint32(eocdOffset + 16, true);
                const unzipEntry = async (compressedData, compMethod) => {
                    if (compMethod === 0) return compressedData;
                    if (compMethod !== 8) return null;

                    const ds = new DecompressionStream('deflate-raw');
                    const stream = new Blob([compressedData]).stream().pipeThrough(ds);
                    return new Uint8Array(await workshopReadBytes(new Response(stream), 15 * 1024 * 1024));
                };
                const detectImageMime = (data) => {
                    if (data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4E && data[3] === 0x47) return 'image/png';
                    if (data[0] === 0xFF && data[1] === 0xD8 && data[2] === 0xFF) return 'image/jpeg';
                    if (data[0] === 0x52 && data[1] === 0x49 && data[2] === 0x46 && data[3] === 0x46
                        && data[8] === 0x57 && data[9] === 0x45 && data[10] === 0x42 && data[11] === 0x50) return 'image/webp';
                    return null;
                };

                let cursor = cdOffset;
                let imageBytes = null;
                let mimeType = null;
                for (let entryIndex = 0; entryIndex < entryCount; entryIndex++) {
                    if (cursor + 46 > bytes.length || view.getUint32(cursor, true) !== 0x02014b50) {
                        throw new Error(`无效的 Central Directory 条目: ${entryIndex}`);
                    }

                    const compMethod = view.getUint16(cursor + 10, true);
                    const compSize = view.getUint32(cursor + 20, true);
                    const nameLen = view.getUint16(cursor + 28, true);
                    const extraLen = view.getUint16(cursor + 30, true);
                    const commentLen = view.getUint16(cursor + 32, true);
                    const lfhOffset = view.getUint32(cursor + 42, true);
                    const fileName = new TextDecoder('utf-8').decode(bytes.slice(cursor + 46, cursor + 46 + nameLen));
                    cursor += 46 + nameLen + extraLen + commentLen;

                    if (fileName.endsWith('/')) continue;
                    if (lfhOffset + 30 > bytes.length || view.getUint32(lfhOffset, true) !== 0x04034b50) continue;

                    const localNameLen = view.getUint16(lfhOffset + 26, true);
                    const localExtraLen = view.getUint16(lfhOffset + 28, true);
                    const dataOffset = lfhOffset + 30 + localNameLen + localExtraLen;
                    if (dataOffset + compSize > bytes.length) continue;

                    const candidate = await unzipEntry(bytes.slice(dataOffset, dataOffset + compSize), compMethod);
                    const candidateMime = candidate && detectImageMime(candidate);
                    if (candidateMime) {
                        imageBytes = candidate;
                        mimeType = candidateMime;
                        break;
                    }
                }

                if (!imageBytes || !mimeType) throw new Error('ZIP 中未找到 PNG、JPEG 或 WebP 图片');
                const blob = new Blob([imageBytes], { type: mimeType });
                imageData = await new Promise((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onloadend = () => resolve(reader.result.split(',')[1]);
                    reader.onerror = reject;
                    reader.readAsDataURL(blob);
                });
            } catch (e) {
                console.error('ZIP parsing failed:', e);
                throw new Error('从 ZIP 提取图片失败: ' + e.message);
            }
        } else if (isPng || isJpg || isWebp) {
            console.log('Detected raw image stream');
            let mimeType = isPng ? 'image/png' : (isJpg ? 'image/jpeg' : 'image/webp');
            const blob = new Blob([bytes], { type: mimeType });
            imageData = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onloadend = () => resolve(reader.result.split(',')[1]);
                reader.onerror = reject;
                reader.readAsDataURL(blob);
            });
        } else if (isJson || contentType.includes('application/json')) {
            console.log('Detected JSON response');
            const text = new TextDecoder('utf-8').decode(bytes);
            const data = JSON.parse(text);
            
            // 递归查找图片
            const findImageInJson = (obj) => {
                if (typeof obj === 'string') {
                    if (/^data:image\/(png|jpeg|jpg|webp);base64,/i.test(obj)) return obj.slice(obj.indexOf(',') + 1);
                    if (obj.startsWith('iVBORw0KGgo') || obj.startsWith('/9j/') || obj.startsWith('UklGR')) return obj;
                    if (obj.startsWith('http://') || obj.startsWith('https://')) return obj;
                }
                if (Array.isArray(obj)) {
                    for (const item of obj) {
                        const res = findImageInJson(item);
                        if (res) return res;
                    }
                } else if (typeof obj === 'object' && obj !== null) {
                    // 优先匹配常见字段名
                    const keys = ['b64_json', 'image', 'url', 'image_url', 'b64', 'base64', 'images', 'data'];
                    for (const k of keys) {
                        if (obj[k]) {
                            const res = findImageInJson(obj[k]);
                            if (res) return res;
                        }
                    }
                    // 兜底遍历所有字段
                    for (const key in obj) {
                        const res = findImageInJson(obj[key]);
                        if (res) return res;
                    }
                }
                return null;
            };
            
            imageData = findImageInJson(data);
            if (!imageData) {
                throw new Error('未在 JSON 响应中找到图片数据');
            }
        } else {
            // 兜底：尝试作为文本读取，看是否是错误信息
            const text = new TextDecoder('utf-8').decode(bytes);
            if (text.length < 1000) {
                throw new Error('未知的响应格式: ' + text);
            } else {
                throw new Error('未知的响应格式，且无法解析为图片');
            }
        }
    }
    
    if (!imageData) {
        throw new Error('获取图片数据失败');
    }
    
    return imageData;
};

function normalizeOpenAIImageUrl(apiUrl) {
    let url = apiUrl.replace(/\/$/, '');
    if (url.endsWith('/v1/images/generations')) return url;
    if (url.endsWith('/images/generations')) return url;
    if (url.endsWith('/v1')) return `${url}/images/generations`;
    return `${url}/v1/images/generations`;
}

function buildNovelAIOpenAICompatiblePayload(novelaiPayload) {
    const width = novelaiPayload.parameters?.width || 1024;
    const height = novelaiPayload.parameters?.height || 1024;
    return {
        model: novelaiPayload.model,
        prompt: novelaiPayload.input,
        n: 1,
        size: `${width}x${height}`,
        response_format: 'b64_json'
    };
}

// --- GPT Payload 构建与标签替换 ---
async function buildGPTPayload(settings, rawPrompt) {
    let finalPrompt = rawPrompt;
    let stylePrompts = [];
    
    // 1. 标签检测与替换
    if (settings.gptTags && settings.gptTags.length > 0) {
        settings.gptTags.forEach(tag => {
            if (tag.enabled !== false && tag.name && tag.prompt && finalPrompt.includes(tag.name)) {
                // 移除标签
                finalPrompt = finalPrompt.split(tag.name).join('');
                // 收集风格提示词
                stylePrompts.push(tag.prompt);
            }
        });
    }
    
    // 2. 角色变量替换 (复用 NovelAI 的逻辑)
    if (settings.boundCharacters && settings.boundCharacters.length > 0) {
        settings.boundCharacters.forEach(boundChar => {
            const char = db.characters.find(c => c.id === boundChar.charId);
            if (char && boundChar.prompt) {
                finalPrompt = finalPrompt.split('{{' + char.realName + '}}').join(boundChar.prompt);
            }
        });
    }
    
    // 清理多余的逗号和空格
    finalPrompt = finalPrompt.replace(/,\s*,/g, ',').trim();
    if (finalPrompt.startsWith(',')) finalPrompt = finalPrompt.substring(1).trim();
    
    // 3. 拼接最终提示词：风格在前，描述在后
    if (stylePrompts.length > 0) {
        finalPrompt = `${stylePrompts.join(', ')}, ${finalPrompt}`;
    }

    const payload = {
        model: settings.gptModel || "dall-e-3",
        prompt: finalPrompt,
        n: 1,
        size: settings.gptAspectRatio || "1024x1024",
        response_format: "b64_json" // 强制要求返回 base64
    };
    
    // DALL-E 3 专属参数
    if (payload.model === "dall-e-3") {
        if (settings.gptQuality) payload.quality = settings.gptQuality;
        if (settings.gptStyle) payload.style = settings.gptStyle;
    }
    
    return payload;
}

// 注意：函数前面加上了 async 关键字
async function buildNovelAIPayload(settings, customCharacterPrompt = null, identityPlan = []) {
    const builtinParams = {
        steps: 28,
        scale: 5.0, 
        sampler: "k_euler",
        seed: Math.floor(Math.random() * 4294967296) 
    };
    
    const qualityTags = "best quality, very aesthetic, absurdres";
    const negativeQualityTags = "lowres, (bad), text, error, missing, extra, fewer, cropped, jpeg artifacts, worst quality, bad quality, watermark, displeasing, unfinished, chromatic aberration, scan, scan artifacts";
    
    let finalPositive = '';
    if (settings.positivePrompt) finalPositive += `${settings.positivePrompt}, `;
    
    const charPrompt = customCharacterPrompt !== null ? customCharacterPrompt : settings.characterPrompt;
    if (charPrompt) finalPositive += `${charPrompt}, `;
    const identityPrompt = identitySubjectPrompt(identityPlan);
    if (identityPrompt) finalPositive += `${identityPrompt}, `;
    
    finalPositive += qualityTags;

    const finalNegative = `${settings.negativePrompt ? settings.negativePrompt + ', ' : ''}${negativeQualityTags}`;

    let width = 832;
    let height = 1216;
    if (settings.aspectRatio === '1:1') {
        width = 1024;
        height = 1024;
    }

    const payload = {
        input: finalPositive, 
        model: settings.novelaiModel,
        action: "generate",
        parameters: {
            width: width,
            height: height,
            negative_prompt: finalNegative, 
            ...builtinParams
        }
    };

    // --- 变量替换逻辑 ---
    if (settings.boundCharacters && settings.boundCharacters.length > 0) {
        settings.boundCharacters.forEach(boundChar => {
            const char = db.characters.find(c => c.id === boundChar.charId);
            if (char && boundChar.prompt) {
                // 匹配 {{角色真名}}
                finalPositive = finalPositive.split('{{' + char.realName + '}}').join(boundChar.prompt);
            }
        });
    }

    finalPositive = identityUserPrompt(finalPositive, identityPlan);
    payload.input = finalPositive;
    if (settings.novelaiModel && settings.novelaiModel.includes('diffusion-4')) {
        payload.parameters.params_version = 3;
        payload.parameters.v4_prompt = {
            caption: {
                base_caption: finalPositive,
                char_captions: []
            },
            use_coords: false,
            use_order: true
        };
        payload.parameters.v4_negative_prompt = {
            caption: {
                base_caption: finalNegative,
                char_captions: []
            }
        };
    }
    
    // --- 核心修复：处理 Vibe 数据 (多图支持) ---
    if (settings.vibe && settings.vibe.enabled && settings.vibe.activeImageId) {
        const activeLibItem = (settings.vibeLibrary || []).find(l => l.id === settings.vibe.activeImageId);
        if (activeLibItem) {
            const refImages = [];
            const refInfoExtracted = [];
            const refStrength = [];

            if (activeLibItem.type === 'group' && activeLibItem.images && activeLibItem.images.length > 0) {
                // 处理预设组
                for (const img of activeLibItem.images) {
                    if (img.encoding) {
                        refImages.push(img.encoding);
                        refInfoExtracted.push(img.infoExtracted !== undefined ? img.infoExtracted : 1.0);
                        refStrength.push(img.refStrength !== undefined ? img.refStrength : 0.6);
                    }
                }
            } else {
                // 处理单图
                if (activeLibItem.encoding) {
                    refImages.push(activeLibItem.encoding);
                    refInfoExtracted.push(settings.vibe.infoExtracted !== undefined ? settings.vibe.infoExtracted : 1.0);
                    refStrength.push(settings.vibe.refStrength !== undefined ? settings.vibe.refStrength : 0.6);
                } else if (activeLibItem.base64) {
                    let b64 = activeLibItem.base64;
                    if (b64.includes(',')) {
                        b64 = b64.split(',')[1];
                    }
                    
                    if (b64.startsWith('/9j/')) {
                        b64 = await new Promise((resolve, reject) => {
                            const img = new Image();
                            img.onerror = () => reject(new Error('无法解码参考图片'));
                            img.onload = () => {
                                try {
                                    const canvas = document.createElement('canvas');
                                    canvas.width = img.width;
                                    canvas.height = img.height;
                                    const ctx = canvas.getContext('2d');
                                    ctx.drawImage(img, 0, 0);
                                    const encoded = canvas.toDataURL('image/png').split(',')[1];
                                    if (!encoded) throw new Error('无法转换参考图片');
                                    resolve(encoded);
                                } catch (error) {
                                    reject(error);
                                }
                            };
                            img.src = 'data:image/jpeg;base64,' + b64;
                        });
                    }
                    
                    b64 = b64.replace(/\r?\n|\r|\s/g, '');
                    
                    refImages.push(b64);
                    refInfoExtracted.push(settings.vibe.infoExtracted !== undefined ? settings.vibe.infoExtracted : 1.0);
                    refStrength.push(settings.vibe.refStrength !== undefined ? settings.vibe.refStrength : 0.6);
                }
            }

            if (refImages.length > 0) {
                payload.parameters.reference_image_multiple = refImages;
                payload.parameters.reference_information_extracted_multiple = refInfoExtracted;
                payload.parameters.reference_strength_multiple = refStrength;
            }
        }
    }
    
    return payload;
}

// 将二进制转为 base64 的辅助函数
function arrayBufferToB64(buffer) {
    let binary = '';
    const bytes = new Uint8Array(buffer);
    const len = bytes.byteLength;
    for (let i = 0; i < len; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    return window.btoa(binary);
}

function renderPreviewImage(imageData, payload) {
    currentGeneratedImage = imageData;
    if (payload !== undefined) currentGeneratedPayload = payload;
    const previewArea = document.getElementById('workshop-preview-area');
    if (!previewArea) return;
    
    const image = document.createElement('img');
    image.src = workshopImageDownload(imageData).href;
    image.style.cssText = 'max-width: 100%; max-height: 100%; object-fit: contain; border-radius: 8px;';
    previewArea.replaceChildren(image);
}
