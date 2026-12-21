(function (root) {
    'use strict';

    const pending = new Map();
    const MAX_FOLLOW_UPS = 6;
    const FOLLOW_UP_WINDOW_MS = 24 * 60 * 60 * 1000;
    const apiSettings = () => root.db?.apiSettings || {};
    const enabled = () => apiSettings().visualMemoryEnabled === true;
    function notifyRetrieval(change) {
        root.UvUVisualMemoryRetrieval?.onSourceChanged?.(change)?.catch?.(error =>
            console.warn('视觉向量同步通知失败:', error.message));
    }

    function dataUrlToBlob(value) {
        const match = String(value || '').match(/^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=]+)$/i);
        if (!match) throw new Error('图片格式无法保存到视觉记忆');
        const binary = atob(match[2]);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        return new Blob([bytes], { type: match[1].toLowerCase() });
    }

    function captureScope(chat, type) {
        return { chatId: String(chat.id), chatType: type, archiveId: String(chat.activeArchiveId || 'default') };
    }

    async function saveImageShare({ chat, chatType, archiveId = chat?.activeArchiveId, message, originalFile, thumbnailDataUrl, attachmentIndex = 0 }) {
        if (!enabled() || !originalFile || !message?.id) return null;
        const originalBlob = originalFile instanceof Blob ? originalFile : new Blob([originalFile]);
        const sha256 = await root.UvUVisualMemoryStorage.sha256(new Uint8Array(await originalBlob.arrayBuffer()));
        const mediaId = `sha256:${sha256}`;
        const scope = { chatId: String(chat.id), chatType, archiveId: String(archiveId || 'default') };
        const sourceHistory = String(chat.activeArchiveId || 'default') === scope.archiveId ? chat.history :
            chat.archives?.find(archive => archive.id === scope.archiveId)?.data?.history;
        if (Array.isArray(chat.history) && !sourceHistory?.some(source => source.id === message.id &&
            !source.isWithdrawn && !source.isHidden && !source.isContextDisabled)) return null;
        const media = {
            mediaId, sha256, hashScope: 'original-bytes', hashAlgorithm: 'SHA-256', mime: originalBlob.type || 'application/octet-stream',
            thumbnail: thumbnailDataUrl ? dataUrlToBlob(thumbnailDataUrl) : null, originalBlob,
            description: '', ocrText: '', analyzedAt: null, analysisStatus: 'pending', errorMessage: ''
        };
        const share = {
            shareId: `visual-share:${crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`}`,
            mediaId, ...scope, messageId: String(message.id), attachmentIndex,
            nearbyContext: [], followUpMessageIds: [], followUpRevision: 0,
            followUpWindowEnd: Date.now() + FOLLOW_UP_WINDOW_MS, followUpInvalidated: false,
            withdrawn: false, createdAt: Date.now()
        };
        const saved = await root.UvUVisualMemoryStorage.saveShare(media, share, chat.id);
        if (!saved) return null;
        notifyRetrieval({ kind: 'share-changed', chatId: scope.chatId, archiveId: scope.archiveId });
        if (saved.media.analysisStatus !== 'ready') queueAnalysis(saved.media);
        return { mediaId, shareId: share.shareId };
    }

    function secondaryVisionConfig() {
        const settings = apiSettings().secondary;
        const routeEnabled = Number(settings?.routePreferencesVersion || 0) < 1 || settings?.routes?.imageRecognition === true;
        if (!settings?.enabled || !routeEnabled || !settings.url || !settings.key || !settings.model) return null;
        return { ...apiSettings(), ...settings, provider: settings.provider || 'newapi', _auxiliaryFallbackConfig: null };
    }

    async function requestDescription(media, config) {
        const controller = new AbortController();
        let timer;
        try {
            const dataUrl = await new Promise((resolve, reject) => {
                const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject;
                reader.readAsDataURL(media.originalBlob);
            });
            timer = setTimeout(() => controller.abort(), 30000);
            const messages = [
                { role: 'system', content: '只描述图片中可见且有把握的客观内容，并识别清晰可读的图片文字。不要推断身份、关系、地点或无法确认的事实。严格返回 JSON：{"description":"...","ocrText":"..."}。' },
                { role: 'user', content: [
                    { type: 'text', text: '请描述这张图并提取可见文字。' },
                    { type: 'image_url', image_url: { url: dataUrl } }
                ] }
            ];
            const requestConfig = { ...config, streamEnabled: false, _auxiliaryFallbackConfig: null };
            const request = root.buildChatApiRequest(requestConfig, messages, { temperature: 0.2 });
            const text = await root.fetchAiResponse(requestConfig, request.requestBody, request.headers,
                request.endpoint, false, { signal: controller.signal });
            const json = text.match(/\{[\s\S]*\}/)?.[0];
            if (!json) throw new Error('副 API 没有返回可读取的图片描述');
            const parsed = JSON.parse(json);
            if (typeof parsed.description !== 'string' || typeof parsed.ocrText !== 'string') throw new Error('副 API 图片描述格式不完整');
            return { description: parsed.description.slice(0, 3000), ocrText: parsed.ocrText.slice(0, 2000) };
        } finally { if (timer) clearTimeout(timer); }
    }

    function queueAnalysis(media) {
        if (pending.has(media.mediaId)) return pending.get(media.mediaId);
        if (!enabled()) return Promise.resolve({ skipped: true, reason: 'disabled' });
        const config = secondaryVisionConfig();
        if (!config) {
            const failed = root.UvUVisualMemoryStorage.updateMedia(media.mediaId, { analysisStatus: 'failed', errorMessage: '请先启用并配置支持图片输入的副 API。' })
                .catch(error => console.warn('视觉记忆状态保存失败:', error.message));
            pending.set(media.mediaId, failed.finally(() => pending.delete(media.mediaId)));
            root.showToast?.('视觉记忆已保存图片，但副 API 尚未配置，分析未执行');
            return pending.get(media.mediaId);
        }
        const task = (async () => {
            try {
                await root.UvUVisualMemoryStorage.updateMedia(media.mediaId, { analysisStatus: 'analyzing', errorMessage: '' });
                const result = await requestDescription(media, config);
                await root.UvUVisualMemoryStorage.updateMedia(media.mediaId, { ...result, analyzedAt: Date.now(), analysisStatus: 'ready', errorMessage: '' });
                notifyRetrieval({ kind: 'media-ready', mediaId: media.mediaId });
            } catch (error) {
                const message = error.name === 'AbortError' ? '副 API 分析超时，可以重试。' : String(error.message || '图片分析失败').slice(0, 300);
                await root.UvUVisualMemoryStorage.updateMedia(media.mediaId, { analysisStatus: 'failed', errorMessage: message });
            }
        })().finally(() => pending.delete(media.mediaId));
        pending.set(media.mediaId, task);
        return task;
    }

    async function retry(mediaId) {
        if (!enabled()) throw new Error('请先开启视觉记忆，再重试图片分析');
        const media = await root.dexieDB.visualMedia.get(mediaId);
        if (!media) throw new Error('找不到这张视觉记忆图片');
        if (!(media.originalBlob instanceof Blob)) throw new Error('这条备份没有原图，无法重新分析');
        return queueAnalysis(media);
    }

    async function onMessagesCommitted(state) {
        if (state?.deletedRange) {
            const { chatId, type, archiveId, deletedRange } = state;
            const scope = { chatId: String(chatId), chatType: type, archiveId: String(archiveId || 'default') };
            // A surviving duplicate ID cannot identify which legacy message a visual source came from.
            const removedIds = new Set(deletedRange.messages.filter(message => message.id != null).map(message => String(message.id)));
            for (const messageId of removedIds) {
                await invalidateFollowUp(scope, messageId);
                await withdrawImageShareInScope(scope, messageId);
            }
            return;
        }
        if (!state?.chat || state.chat.activeArchiveId !== state.archiveId) return;
        const previous = new Map(state.before.map(message => [String(message.id), JSON.stringify(message)]));
        const added = state.chat.history.filter(message => !previous.has(String(message.id)) && message.role !== 'system');
        const changed = state.chat.history.filter(message => previous.has(String(message.id)) && previous.get(String(message.id)) !== JSON.stringify(message));
        const currentIds = new Set(state.chat.history.map(message => String(message.id)));
        const removed = state.before.filter(message => !currentIds.has(String(message.id)));
        const scope = captureScope(state.chat, state.type);
        for (const message of changed) {
            await invalidateFollowUp(scope, String(message.id));
            if (message.parts?.some(part => part.type === 'image')) {
                await invalidateShareFollowUps(scope, String(message.id));
            }
        }
        for (const message of removed) {
            await invalidateFollowUp(scope, String(message.id));
            await withdrawImageShare(state.chat, state.type, String(message.id));
        }
        const shares = await root.UvUVisualMemoryStorage.sharesFor(scope);
        if (!enabled()) return;
        const openShares = shares.filter(share => !share.withdrawn && !share.followUpInvalidated && Date.now() <= share.followUpWindowEnd && share.followUpMessageIds.length < MAX_FOLLOW_UPS);
        const followUps = added.filter(message => !message.parts?.some(part => part.type === 'image'));
        for (const share of openShares) {
            const eligible = followUps.filter(message => share.messageId !== String(message.id));
            if (!eligible.length) continue;
            const ids = [...share.followUpMessageIds];
            for (const message of eligible) {
                if (ids.length >= MAX_FOLLOW_UPS) break;
                const id = String(message.id);
                if (!ids.includes(id)) ids.push(id);
            }
            await root.UvUVisualMemoryStorage.updateShare(share.shareId, {
                followUpMessageIds: ids,
                nearbyContext: ids,
                followUpRevision: (share.followUpRevision || 0) + (ids.length - share.followUpMessageIds.length)
            });
            notifyRetrieval({ kind: 'share-changed', chatId: scope.chatId, archiveId: scope.archiveId });
        }
    }

    async function invalidateFollowUp(scope, messageId) {
        const shares = await root.UvUVisualMemoryStorage.sharesFor(scope);
        for (const share of shares) if (share.followUpMessageIds?.includes(messageId)) {
            await root.UvUVisualMemoryStorage.updateShare(share.shareId, { followUpInvalidated: true, followUpRevision: (share.followUpRevision || 0) + 1 });
            notifyRetrieval({ kind: 'share-changed', chatId: scope.chatId, archiveId: scope.archiveId });
        }
    }

    async function invalidateShareFollowUps(scope, messageId) {
        const shares = await root.UvUVisualMemoryStorage.sharesFor(scope);
        for (const share of shares) if (share.messageId === messageId && !share.followUpInvalidated) {
            await root.UvUVisualMemoryStorage.updateShare(share.shareId, {
                followUpInvalidated: true,
                followUpRevision: (share.followUpRevision || 0) + 1
            });
            notifyRetrieval({ kind: 'share-changed', chatId: scope.chatId, archiveId: scope.archiveId });
        }
    }

    async function withdrawImageShare(chat, type, messageId) {
        return withdrawImageShareInScope(captureScope(chat, type), messageId);
    }

    async function withdrawImageShareInScope(scope, messageId) {
        const shares = await root.UvUVisualMemoryStorage.sharesFor(scope);
        for (const share of shares) if (share.messageId === String(messageId)) {
            await root.UvUVisualMemoryStorage.updateShare(share.shareId, { withdrawn: true, followUpInvalidated: true, followUpRevision: (share.followUpRevision || 0) + 1 });
            notifyRetrieval({ kind: 'share-changed', chatId: scope.chatId, archiveId: scope.archiveId });
        }
    }

    async function deleteArchive(chatId, archiveId) {
        const { shares } = root.UvUVisualMemoryStorage.tables();
        await shares.where('[chatId+archiveId]').equals([String(chatId), String(archiveId)]).delete();
        notifyRetrieval({ kind: 'archive-deleted', chatId: String(chatId), archiveId: String(archiveId) });
    }

    async function invalidateArchive(chatId, archiveId) {
        const shares = await root.UvUVisualMemoryStorage.sharesFor({ chatId: String(chatId), archiveId: String(archiveId) });
        for (const share of shares) {
            if (!share.followUpInvalidated) {
                await root.UvUVisualMemoryStorage.updateShare(share.shareId, {
                    followUpInvalidated: true,
                    followUpRevision: (share.followUpRevision || 0) + 1
                });
            }
        }
        notifyRetrieval({ kind: 'share-changed', chatId: String(chatId), archiveId: String(archiveId) });
    }

    async function deleteChat(chatId, chatType, entityTable, deleteEntity) {
        const { shares, media } = root.UvUVisualMemoryStorage.tables();
        const tables = [shares, media, ...(entityTable ? [entityTable] : [])];
        await root.dexieDB.transaction('rw', tables, async () => {
            if (deleteEntity) await deleteEntity();
            const matches = shares.where('chatId').equals(String(chatId))
                .filter(share => !chatType || !share.chatType || share.chatType === chatType);
            const records = await matches.toArray();
            await shares.bulkDelete(records.map(share => share.shareId));
            const mediaIds = new Set(records.map(share => share.mediaId));
            for (const mediaId of mediaIds) {
                if (!await shares.where('mediaId').equals(mediaId).count()) await media.delete(mediaId);
            }
        });
        notifyRetrieval({ kind: 'chat-deleted', chatId: String(chatId), archiveId: '*' });
    }

    async function exportBackup(includeOriginals = false) {
        const { media, shares, referenceAlbum } = root.UvUVisualMemoryStorage.tables();
        const { characters, groups } = root.dexieDB;
        const transactionTables = [media, shares, referenceAlbum, characters, groups].filter(Boolean);
        const [mediaRows, shareRows, referenceRows, privateIds, groupIds] = await root.dexieDB.transaction('r', transactionTables, () =>
            Promise.all([
                media.toArray(), shares.toArray(), referenceAlbum ? referenceAlbum.toArray() : [],
                characters?.toCollection().primaryKeys(), groups?.toCollection().primaryKeys()
            ]));
        const owners = { private: privateIds && new Set(privateIds.map(String)), group: groupIds && new Set(groupIds.map(String)) };
        const mediaById = new Set(mediaRows.map(row => row.mediaId));
        const liveShares = shareRows.filter(row => {
            if (!mediaById.has(row.mediaId)) return false;
            const ids = owners[row.chatType];
            if (ids) return ids.has(row.chatId);
            return row.chatType === 'private' || row.chatType === 'group' ||
                !privateIds || !groupIds || owners.private.has(row.chatId) || owners.group.has(row.chatId);
        });
        const liveMedia = new Set(liveShares.map(row => row.mediaId));
        const liveReference = root.UvUVisualMemoryStorage.referenceOwnerFilter(root.db?.myPersonaPresets);
        return root.UvUVisualMemoryStorage.makeBackup(mediaRows.filter(row => liveMedia.has(row.mediaId)), liveShares, includeOriginals, referenceRows.filter(liveReference));
    }

    async function importBackup(value) {
        const { media, shares, referenceAlbum } = root.UvUVisualMemoryStorage.tables();
        const payload = value || { version: 1, media: [], shares: [] };
        if (payload.version !== 1 || !Array.isArray(payload.media) || !Array.isArray(payload.shares)) throw new Error('视觉记忆备份格式无效');
        const transactionTables = [media, shares, ...(referenceAlbum && payload.referenceAlbum ? [referenceAlbum] : [])];
        await root.dexieDB.transaction('rw', transactionTables, () => replaceBackup(payload));
    }

    async function replaceBackup(payload) {
        const { media, shares, referenceAlbum } = root.UvUVisualMemoryStorage.tables();
        await replaceImageRows(media, payload.media, 'mediaId', (row, local) => row.sha256 === local.sha256);
        await shares.clear();
        if (payload.shares.length) await shares.bulkPut(payload.shares);
        if (referenceAlbum && payload.referenceAlbum) {
            await replaceImageRows(referenceAlbum, payload.referenceAlbum.items, 'refId',
                (row, local) => row.sha256 === local.sha256 && row.ownerKey === local.ownerKey);
        }
    }

    async function replaceImageRows(table, rows, key, sameImage) {
        const localRows = await table.bulkGet(rows.map(row => row[key]));
        const next = rows.map(({ originalData, thumbnailData, ...metadata }, index) => {
            const existing = localRows[index];
            const local = existing && sameImage(metadata, existing) ? existing : null;
            return { ...metadata,
                originalBlob: originalData ? dataUrlToBlob(originalData) : local?.originalBlob || null,
                thumbnail: thumbnailData ? dataUrlToBlob(thumbnailData) : local?.thumbnail || null };
        });
        await table.clear();
        if (next.length) await table.bulkPut(next);
    }

    root.UvUVisualMemory = { replaceBackup, enabled, saveImageShare, retry, onMessagesCommitted, withdrawImageShare, invalidateFollowUp, invalidateArchive, deleteArchive, deleteChat, exportBackup, importBackup,
        status: async mediaId => root.dexieDB.visualMedia.get(mediaId) };
})(globalThis);
