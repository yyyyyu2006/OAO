(function (root) {
    'use strict';

    const CONTEXT_TAG = 'visual_memory_context';
    const DEFAULT_THRESHOLD = 0.72;
    const MAX_RESULTS = 3;
    const MAX_TEXT_CHARS = 4200;
    const MAX_IMAGE_CHARS = 8 * 1024 * 1024;
    const PHOTO_REFERENCE = /图片|照片|截图|画面|图中|哪张|第[一二三四五六七八九十0-9]+张|原图|缩略图|这两张|那两张/i;
    const VISUAL_QUERY_TERMS = /图片|照片|截图|画面|图中|看起来|颜色|穿着|发型|细节|哪张|第[一二三四五六七八九十0-9]+张|对比|区别|原图|放大|看清|看一下/i;
    const DETAIL_QUERY_TERMS = /原图|放大|看清|细节|图中.+是什么|区别|对比|前后|两张|哪一张/i;
    const REFUSES_IMAGE = [
        /(?:只|仅)(?:用|要|看|给|发|回复|提供)?\s*(?:纯)?(?:文字|文本)|纯文字(?:回答|回复|描述|说明)/i,
        /(?:不要|不用|不必|不需要|无需|别|不)\s*(?:再|重新|继续|再次)?\s*(?:发(?:送)?|上传|传|附(?:带|上)?|带(?:上)?|调取|展示|显示|出示|使用|用|看)(?:给我|任何|我的|本人(?:的)?|历史|旧的?|之前的?|那[张些]|这[张些]|上次的?|\s)*(?:图片?|原图|缩略图|照片|截图|旧照|参考(?:图|照片?))/i,
        /(?:不要|不用|不必|不需要|无需|别)(?:再)?\s*把[^，。；？！,;?!\n]{0,20}(?:图片|原图|缩略图|照片|截图|参考(?:图|照片?))[^，。；？！,;?!\n]{0,12}(?:发|传|附|展示|显示|出示)/i,
        /(?:图片|原图|缩略图|照片|截图|旧照|参考(?:图|照片?))\s*(?:就|也|都)?\s*(?:别|不要|不用|无需|不必|不需要)\s*(?:再|重新|继续|再次)?\s*(?:发|上传|传|附|带上|给我看|看|展示|显示|出示|调取|使用|用)/i
    ];

    function refusesImages(text) {
        return REFUSES_IMAGE.some(pattern => pattern.test(text));
    }

    function settings() {
        return root.db?.apiSettings || {};
    }

    function modelIdentity(config = settings()) {
        return config.model && config.url ? JSON.stringify([config.provider || 'newapi', config.url, config.model]) : '';
    }

    function modelApproved(config = settings(), permissions = settings()) {
        const identity = modelIdentity(config);
        return Boolean(identity && permissions.visualReferenceImageModelEnabled === true && permissions.visualImageModelApproval === identity);
    }

    function enabled(permissions = settings()) {
        return permissions.visualMemoryEnabled === true && permissions.visualMemoryContextEnabled === true;
    }

    function permissionsFromSaved(config, saved = {}) {
        return {
            visualEnabled: enabled() && enabled(saved),
            albumEnabled: settings().visualReferenceAlbumEnabled === true && saved.visualReferenceAlbumEnabled === true,
            imagesApproved: modelApproved(config) && modelApproved(config, saved)
        };
    }

    async function readPermissions(config) {
        try {
            return permissionsFromSaved(config, await root.UvUVisualMemoryStorage?.savedSettings?.());
        } catch {
            console.warn('无法核对视觉记忆权限，本轮继续普通聊天。');
            return {};
        }
    }

    function textOf(message) {
        if (!message || typeof message !== 'object' || message.isHidden || message.isWithdrawn || message.isContextDisabled) return '';
        const values = [];
        if (typeof message.content === 'string' && !/^data:image\//i.test(message.content)) values.push(message.content);
        if (Array.isArray(message.parts)) message.parts.forEach(part => {
            if (part?.type === 'text' && typeof part.text === 'string') values.push(part.text);
            else if (part?.type === 'text' && typeof part.content === 'string') values.push(part.content);
        });
        return root.UvUVisualMemoryRetrieval?.cleanText?.(values.join('\n')) ?? values.join('\n').trim();
    }

    function queryFromHistory(history) {
        return (Array.isArray(history) ? history.slice(-4) : []).map(message => {
            const text = textOf(message);
            return text ? `${message.role || 'user'}: ${text}` : '';
        }).filter(Boolean).join('\n').slice(-4000);
    }

    function currentUserText(history) {
        const latest = Array.isArray(history) ? history.at(-1) : null;
        return latest?.role === 'user' ? textOf(latest) : '';
    }

    function threshold(options = {}) {
        const value = Number(options.threshold ?? settings().visualMemoryContextThreshold ?? DEFAULT_THRESHOLD);
        return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : DEFAULT_THRESHOLD;
    }

    function isComparisonQuery(query) {
        return /对比|区别|前后|两张|哪一张|哪张/i.test(String(query || ''));
    }

    function tierFor(query, score, options = {}) {
        if (refusesImages(query)) return 'text';
        if (options.tier === 'text' || options.tier === 'thumbnail' || options.tier === 'original') return options.tier;
        const text = String(query || '');
        if (score >= threshold(options) && DETAIL_QUERY_TERMS.test(text)) return 'original';
        if (score >= threshold(options) && VISUAL_QUERY_TERMS.test(text)) return 'thumbnail';
        return 'text';
    }

    function chooseTiers(results, query, options = {}) {
        const ranked = [...results].sort((left, right) => right.score - left.score || right.createdAt - left.createdAt);
        const selected = ranked.map(result => ({ ...result, tier: tierFor(query, result.score, options) }));
        const comparison = isComparisonQuery(query);
        let attachedCount = 0;
        let thumbnailCount = 0;
        const attachedMedia = new Set();
        return selected.map(result => {
            if (attachedMedia.has(result.mediaId)) result.tier = 'text';
            if (result.tier === 'original') {
                const limit = comparison ? 2 : 1;
                if (attachedCount >= limit) result.tier = 'text';
            }
            if (result.tier === 'thumbnail' && (thumbnailCount >= 1 || attachedCount >= (comparison ? 2 : 1))) result.tier = 'text';
            if (result.tier === 'original') attachedCount++;
            if (result.tier === 'thumbnail') { thumbnailCount++; attachedCount++; }
            if (result.tier !== 'text') attachedMedia.add(result.mediaId);
            return result;
        });
    }

    function formatResult(result) {
        const lines = ['- 历史图片记录'];
        if (result.description) lines.push(`画面描述：${String(result.description).slice(0, 900)}`);
        if (result.ocrText) lines.push(`图片文字：${String(result.ocrText).slice(0, 600)}`);
        if (result.nearbyContext) lines.push(`发图时原话：${String(result.nearbyContext).slice(0, 500)}`);
        if (result.followUpContext) lines.push(`有效补充语境：${String(result.followUpContext).slice(0, 700)}`);
        return lines.join('\n');
    }

    function formatBlock(results) {
        const lines = [
            `<${CONTEXT_TAG} priority="low">`,
            '以下为与当前话题相关的历史图片记忆，仅供参考，请勿编造未提供的画面细节：'
        ];
        let used = lines.join('\n').length;
        for (const result of results) {
            const item = formatResult(result);
            if (used + item.length + 1 > MAX_TEXT_CHARS) break;
            lines.push(item); used += item.length + 1;
        }
        lines.push(`</${CONTEXT_TAG}>`);
        return lines.join('\n');
    }

    async function blobDataUrl(blob) {
        if (typeof Blob !== 'function' || !(blob instanceof Blob)) return null;
        if (typeof root.UvUVisualMemoryStorage?.blobToDataUrl === 'function') return root.UvUVisualMemoryStorage.blobToDataUrl(blob);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let binary = '';
        for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
        return `data:${blob.type || 'application/octet-stream'};base64,${btoa(binary)}`;
    }

    async function loadAssets(results, allowImages) {
        const tables = root.UvUVisualMemoryStorage?.tables?.();
        if (!tables) return results;
        for (const result of results) {
            if (result.tier === 'text' || !allowImages) continue;
            const media = await tables.media.get(result.mediaId);
            const original = result.tier === 'original' ? media?.originalBlob : null;
            const thumbnail = media?.thumbnail;
            const fits = blob => blob instanceof Blob && blob.size <= Math.floor(MAX_IMAGE_CHARS * 0.75);
            const blob = fits(original) ? original : fits(thumbnail) ? thumbnail : null;
            const dataUrl = await blobDataUrl(blob);
            if (dataUrl) {
                result.imageDataUrl = dataUrl;
                if (blob !== original) result.tier = 'thumbnail';
            } else result.tier = 'text';
        }
        return results;
    }

    async function prepare(chat, history, options = {}) {
        if (!enabled() || !chat || !root.UvUVisualMemoryRetrieval?.search) return null;
        const archiveId = chat.activeArchiveId, sourceHistory = chat.history;
        const userText = currentUserText(history);
        const intent = String(options.query || userText).trim();
        const refusesImage = refusesImages(userText) || refusesImages(intent);
        const query = String(options.query || queryFromHistory(history)).trim();
        if (!intent || !query || (!PHOTO_REFERENCE.test(intent) && !/记得|上次|以前|当时|之前|那次|哪次|曾经/.test(intent))) return null;
        const controller = new AbortController();
        const stop = () => controller.abort();
        if (options.signal?.aborted) return null;
        options.signal?.addEventListener('abort', stop, { once: true });
        let timer;
        try {
            const deadline = new Promise(resolve => {
                timer = setTimeout(() => { stop(); resolve([]); }, 1400);
            });
            const results = await Promise.race([deadline, root.UvUVisualMemoryRetrieval.search(chat, query, {
                threshold: threshold(options), topK: Number(options.topK) || MAX_RESULTS, signal: controller.signal, readyOnly: true, forChat: true
            })]);
            if (options.signal?.aborted || controller.signal.aborted) return null;
            const high = results.filter(result => Number(result.score) >= threshold(options));
            if (!high.length) return null;
            const allowImages = !refusesImage && options.allowImages !== false && PHOTO_REFERENCE.test(intent) && modelApproved(options.apiConfig);
            const selected = await loadAssets(chooseTiers(high, intent, allowImages ? options : { ...options, tier: 'text' }), allowImages);
            return { chat, archiveId, sourceHistory, query, refusesImage, results: selected, block: formatBlock(selected), threshold: threshold(options) };
        } catch (error) {
            if (controller.signal.aborted && !options.signal?.aborted) return null;
            throw error;
        } finally {
            clearTimeout(timer);
            options.signal?.removeEventListener('abort', stop);
        }
    }

    function appendTextToSystem(requestBody, provider, block) {
        if (!block) return false;
        if (provider === 'gemini') {
            const part = requestBody?.system_instruction?.parts?.find(item => typeof item?.text === 'string');
            if (!part) return false;
            part.text += `\n\n${block}`;
            return true;
        }
        const system = requestBody?.messages?.find(message => message.role === 'system');
        if (!system) return false;
        system.content = typeof system.content === 'string' ? `${system.content}\n\n${block}` : [...(system.content || []), { type: 'text', text: `\n\n${block}` }];
        return true;
    }

    function imageDataKey(value) {
        return value.startsWith('data:') ? value.slice(value.indexOf(',') + 1) : value;
    }

    function requestImageKeys(requestBody, provider) {
        const existing = new Set();
        if (provider === 'gemini') {
            for (const message of requestBody.contents || []) {
                for (const part of message.parts || []) {
                    if (part.inline_data?.data) existing.add(part.inline_data.data);
                    if (part.inlineData?.data) existing.add(part.inlineData.data);
                }
            }
        } else {
            for (const message of requestBody.messages || []) {
                if (!Array.isArray(message.content)) continue;
                for (const part of message.content) {
                    const url = part.image_url?.url || part.image_url;
                    if (typeof url === 'string') existing.add(imageDataKey(url));
                }
            }
        }
        return existing;
    }

    function selectRequestImages(requestBody, provider, urls, maxImages, maxChars = MAX_IMAGE_CHARS, existing = requestImageKeys(requestBody, provider)) {
        const selected = [];
        let usedChars = 0;
        for (const url of urls) {
            if (!url || selected.length >= maxImages || usedChars + url.length > maxChars || existing.has(imageDataKey(url))) continue;
            existing.add(imageDataKey(url));
            selected.push(url);
            usedChars += url.length;
        }
        return selected;
    }

    function appendImages(requestBody, provider, assets, userIndex) {
        if (!assets.length) return 0;
        if (provider === 'gemini') {
            const target = userIndex === undefined ? requestBody.contents?.findLast(message => message.role === 'user') : requestBody.contents?.[userIndex];
            if (target?.role !== 'user') return 0;
            target.parts ||= [];
            target.parts.push({ text: '[按需附上的视觉记忆参考图，请仅用于核对已有文字描述]' });
            assets.forEach(url => target.parts.push({ inline_data: { mime_type: url.match(/^data:([^;]+);/)?.[1] || 'image/jpeg', data: url.split(',')[1] || '' } }));
            return assets.length;
        }
        const target = userIndex === undefined ? requestBody.messages?.findLast(message => message.role === 'user') : requestBody.messages?.[userIndex];
        if (target?.role !== 'user') return 0;
        const content = Array.isArray(target.content) ? target.content : [{ type: 'text', text: String(target.content ?? '') }];
        content.push({ type: 'text', text: '[按需附上的视觉记忆参考图，请仅用于核对已有文字描述]' });
        assets.forEach(url => content.push({ type: 'image_url', image_url: { url } }));
        target.content = content;
        return assets.length;
    }

    function cloneRequestBody(requestBody) {
        if (typeof root.structuredClone === 'function') return root.structuredClone(requestBody);
        return JSON.parse(JSON.stringify(requestBody));
    }

    async function apply(requestBody, provider, prepared, { userIndex, appendText = true, apiConfig, allowImages = true, history = [] } = {}) {
        if (!enabled() || !prepared?.results?.length) return { requestBody, attached: 0 };
        const { chat, archiveId, sourceHistory } = prepared;
        const isCurrent = () => !chat || (chat.activeArchiveId === archiveId && chat.history === sourceHistory);
        if (!isCurrent()) return { requestBody, attached: 0 };
        const revalidate = root.UvUVisualMemoryRetrieval?.revalidate;
        const results = revalidate ? await revalidate(chat, prepared.results) : prepared.results;
        if (!enabled() || !isCurrent() || !results.length) return { requestBody, attached: 0 };
        const next = cloneRequestBody(requestBody);
        const block = formatBlock(results);
        if (appendText && !appendTextToSystem(next, provider, block)) return { requestBody, attached: 0 };
        let assets = [];
        if (allowImages && !prepared.refusesImage && !refusesImages(currentUserText(history)) && modelApproved(apiConfig)) {
            const includedImages = requestImageKeys(next, provider);
            const sourceMessages = new Map(history.map(message => [String(message.id), message]));
            const candidates = results.filter(result => {
                if (!result.imageDataUrl) return false;
                const source = sourceMessages.get(String(result.messageId));
                const attachment = source?.parts?.filter(part => part.type === 'image')[result.attachmentIndex || 0];
                return typeof attachment?.data !== 'string' || !includedImages.has(imageDataKey(attachment.data));
            });
            assets = selectRequestImages(next, provider, candidates.map(result => result.imageDataUrl), 2, MAX_IMAGE_CHARS, includedImages);
        }
        const attached = appendImages(next, provider, assets, userIndex);
        const attachedChars = attached ? assets.reduce((sum, url) => sum + url.length, 0) : 0;
        return { requestBody: next, attached, attachedChars, block, count: results.length };
    }

    root.UvUVisualMemoryContext = Object.freeze({ enabled, readPermissions, permissionsFromSaved, refusesImages, prepare, apply, tierFor, chooseTiers, formatBlock, queryFromHistory, modelApproved, modelIdentity, selectRequestImages, MAX_IMAGE_CHARS });
})(globalThis);
