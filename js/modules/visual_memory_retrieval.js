(function (root) {
    'use strict';

    const NAMESPACE = 'visual-memory-v1';
    const scheduledScopes = new Map();

    function visualMemoryEnabled() {
        return root.UvUVisualMemory?.enabled?.() === true;
    }

    function resolveChatType(chat) {
        return root.db?.groups?.includes(chat) ? 'group' : 'character';
    }

    function archiveId(chat) {
        return String(chat?.activeArchiveId || 'default');
    }

    function resolveConfig(override) {
        const config = override || root.resolveVectorMemoryApi?.();
        if (!config?.url || !config?.key || !config?.embeddingModel) {
            throw new Error('请先配置独立向量 API 和嵌入模型');
        }
        return config;
    }

    function modelFingerprint(config) {
        if (typeof root.vectorMemoryApiFingerprint === 'function') return root.vectorMemoryApiFingerprint(config);
        const identity = [config.provider || 'newapi', config.url, config.embeddingModel, config.documentPrefix || '', config.embeddingTaskMode || 'default'];
        return typeof root.autoMemoryFingerprint === 'function' ? root.autoMemoryFingerprint(identity) : JSON.stringify(identity);
    }

    function modelDescriptor(config) {
        return {
            model: `${config.provider || 'newapi'}:${config.embeddingModel}`,
            provider: config.provider || 'newapi',
            taskMode: config.embeddingTaskMode || 'default',
            documentPrefixHash: typeof root.autoMemoryFingerprint === 'function'
                ? root.autoMemoryFingerprint(config.documentPrefix || '') : ''
        };
    }

    function indexScope(chat, config) {
        return JSON.stringify([NAMESPACE, resolveChatType(chat), String(chat.id), archiveId(chat), modelFingerprint(config)]);
    }

    function visibleMessage(message) {
        return Boolean(message && !message.isWithdrawn && !message.isHidden && !message.isContextDisabled);
    }

    function cleanText(value) {
        return String(value || '').replace(/data:image\/[\w.+-]+;base64,[a-z\d+/=]+/gi, '').trim();
    }

    function messageText(message) {
        if (!visibleMessage(message)) return '';
        const values = [];
        if (typeof message.content === 'string') values.push(message.content);
        if (Array.isArray(message.parts)) {
            for (const part of message.parts) {
                if (part?.type === 'text' && typeof part.text === 'string') values.push(part.text);
                else if (part?.type === 'text' && typeof part.content === 'string') values.push(part.content);
            }
        }
        return values.map(cleanText).filter(Boolean).join('\n').slice(0, 3000);
    }

    function activeHistory(chat) {
        if (!Array.isArray(chat?.history)) return null;
        return { messages: chat.history, byId: new Map(chat.history.map(message => [String(message?.id), message])) };
    }

    function sourceText(media, share, history) {
        const caption = messageText(history.byId.get(String(share.messageId)));
        const followUpIds = share.followUpInvalidated === true ? [] : [...new Set([
            ...(Array.isArray(share.followUpMessageIds) ? share.followUpMessageIds : []),
            ...(Array.isArray(share.nearbyContext) ? share.nearbyContext : [])
        ].map(String))];
        const followUps = followUpIds.map(id => messageText(history.byId.get(id))).filter(Boolean).slice(0, 6);
        const description = cleanText(media.description).slice(0, 3000);
        const ocrText = cleanText(media.ocrText).slice(0, 2000);
        const followUpContext = followUps.join('\n').slice(0, 3000);
        const text = [description, ocrText, caption, followUpContext].filter(Boolean).join('\n').slice(0, 9000);
        if (!text) return null;
        return { text, description, ocrText, nearbyContext: caption, followUpContext, followUpMessageIds: followUpIds };
    }

    async function collectSources(chat) {
        const history = activeHistory(chat);
        if (!history) throw new Error('当前聊天没有可检索的活动分支历史');
        const tables = root.UvUVisualMemoryStorage?.tables?.();
        if (!tables) throw new Error('视觉记忆存储尚未初始化');
        const shares = await root.UvUVisualMemoryStorage.sharesFor({ chatId: String(chat.id), archiveId: archiveId(chat) });
        const rows = [];
        for (const share of shares) {
            if (share.withdrawn === true || share.chatId !== String(chat.id) || share.archiveId !== archiveId(chat) ||
                !visibleMessage(history.byId.get(String(share.messageId)))) continue;
            const media = await tables.media.get(share.mediaId);
            if (!media || media.analysisStatus !== 'ready') continue;
            const content = sourceText(media, share, history);
            if (!content) continue;
            rows.push({ share, media, ...content, createdAt: Number(share.createdAt) || 0, messageId: String(share.messageId) });
        }
        return rows;
    }

    function textFingerprint(text) {
        return typeof root.autoMemoryFingerprint === 'function'
            ? root.autoMemoryFingerprint(text)
            : Array.from(text).reduce((hash, character) => Math.imul(hash ^ character.charCodeAt(0), 16777619) >>> 0, 2166136261).toString(16);
    }

    function sourceSignature(rows) {
        return JSON.stringify(rows.map(row => [row.share.shareId, row.media.mediaId, row.media.analysisStatus,
            row.share.followUpRevision || 0, row.share.followUpInvalidated === true, row.textFingerprint]));
    }

    async function ensureCurrent(chat, expectedHistory, expectedArchive) {
        if (archiveId(chat) !== expectedArchive || chat.history !== expectedHistory) throw new Error('聊天分支或存档已切换，本次视觉索引未写入');
    }

    async function rebuild(chat, options = {}) {
        if (!visualMemoryEnabled()) throw new Error('请先开启视觉记忆');
        if (!chat?.id) throw new Error('缺少当前聊天角色');
        if (typeof root.VectorIndexStore === 'undefined' || typeof root.requestMemoryEmbeddings !== 'function') {
            throw new Error('视觉向量检索依赖尚未加载');
        }
        const config = resolveConfig(options.config);
        const expectedHistory = chat.history;
        const expectedArchive = archiveId(chat);
        const rows = await collectSources(chat);
        for (const row of rows) row.textFingerprint = textFingerprint(row.text);
        const signature = sourceSignature(rows);
        const scope = indexScope(chat, config);
        const existing = await root.VectorIndexStore.read(scope);
        const expectedUpdatedAt = existing.updatedAt;
        const nextIndex = Object.create(null);
        const pending = [];
        for (const row of rows) {
            const key = `${row.share.shareId}:${row.textFingerprint}`;
            const saved = existing.index[row.share.shareId]?.chunks?.find(chunk => chunk.key === key);
            if (!options.force && saved) {
                nextIndex[row.share.shareId] = { version: 2, chunks: [{ key, start: 0, end: row.text.length, vector: saved.vector }] };
            } else pending.push({ row, key });
        }
        if (!options.force && existing.fingerprint === signature && pending.length === 0) {
            return { indexed: rows.length, embedded: 0, written: 0, removed: 0, model: modelDescriptor(config).model };
        }
        const batchSize = Math.max(1, Math.min(16, Math.floor(Number(config.batchSize) || 4)));
        for (let start = 0; start < pending.length; start += batchSize) {
            await ensureCurrent(chat, expectedHistory, expectedArchive);
            const batch = pending.slice(start, start + batchSize);
            const vectors = await root.requestMemoryEmbeddings(batch.map(item => item.row.text), config, options.signal, 'document');
            batch.forEach((item, offset) => {
                const vector = vectors[offset];
                if (!Array.isArray(vector) || !vector.length || !vector.every(Number.isFinite) || !vector.some(value => value !== 0)) {
                    throw new Error('嵌入 API 返回了无效视觉向量');
                }
                nextIndex[item.row.share.shareId] = { version: 2, chunks: [{ key: item.key, start: 0, end: item.row.text.length, vector }] };
            });
        }
        await ensureCurrent(chat, expectedHistory, expectedArchive);
        const latestRows = await collectSources(chat);
        for (const row of latestRows) row.textFingerprint = textFingerprint(row.text);
        if (sourceSignature(latestRows) !== signature) throw new Error('视觉记忆内容在索引期间发生变化，请重新同步');
        const saved = await root.VectorIndexStore.commit(scope, nextIndex, signature,
            () => { if (archiveId(chat) !== expectedArchive || chat.history !== expectedHistory) throw new Error('聊天分支或存档已切换'); },
            expectedUpdatedAt, modelDescriptor(config));
        return { indexed: rows.length, embedded: pending.length, written: saved.written, removed: saved.removed, model: modelDescriptor(config).model };
    }

    function cosineSimilarity(left, right) {
        if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return -1;
        let dot = 0, leftNorm = 0, rightNorm = 0;
        for (let index = 0; index < left.length; index++) {
            dot += left[index] * right[index]; leftNorm += left[index] ** 2; rightNorm += right[index] ** 2;
        }
        if (!leftNorm || !rightNorm) return -1;
        return dot / Math.sqrt(leftNorm * rightNorm);
    }

    async function search(chat, query, options = {}) {
        if (!visualMemoryEnabled()) return [];
        const cleanQuery = cleanText(query);
        if (!cleanQuery) return [];
        const sync = await rebuild(chat, { config: options.config, signal: options.signal });
        if (!sync.indexed) return [];
        const expectedHistory = chat.history, expectedArchive = archiveId(chat);
        const config = resolveConfig(options.config);
        const queryVector = await root.requestMemoryEmbedding(cleanQuery, config, options.signal, 'query');
        const scope = indexScope(chat, config);
        const stored = await root.VectorIndexStore.read(scope);
        const rows = await collectSources(chat);
        await ensureCurrent(chat, expectedHistory, expectedArchive);
        const current = new Map(rows.map(row => [row.share.shareId, row]));
        const threshold = Number.isFinite(Number(options.threshold)) ? Number(options.threshold) : 0.2;
        const limit = Math.max(1, Math.min(50, Math.floor(Number(options.topK) || 5)));
        const results = [];
        for (const [shareId, entry] of Object.entries(stored.index)) {
            const row = current.get(shareId);
            if (!row) continue;
            const chunk = entry.chunks?.[0];
            if (!chunk) continue;
            const score = cosineSimilarity(queryVector, chunk.vector);
            if (score < threshold) continue;
            results.push({ shareId, mediaId: row.media.mediaId, description: row.description, ocrText: row.ocrText,
                nearbyContext: row.nearbyContext, followUpContext: row.followUpContext, createdAt: row.createdAt,
                messageId: row.messageId, score, contextStamp: sourceSignature([{ ...row, textFingerprint: row.text }]), ...(options.diagnostic ? { sources: {
                    description: Boolean(row.description), ocrText: Boolean(row.ocrText), nearbyContext: Boolean(row.nearbyContext),
                    followUpContext: Boolean(row.followUpContext), model: modelDescriptor(config).model
                } } : {}) });
        }
        results.sort((left, right) => right.score - left.score || right.createdAt - left.createdAt);
        return results.slice(0, limit);
    }

    async function diagnose(chat, query, options = {}) {
        const config = resolveConfig(options.config);
        const results = await search(chat, query, { ...options, diagnostic: true });
        return { namespace: NAMESPACE, model: modelDescriptor(config).model, count: results.length, results };
    }

    async function removeScope(chatId, targetArchiveId) {
        if (!root.VectorIndexStore) return 0;
        const scopes = await root.VectorIndexStore.listScopes();
        const matches = scopes.filter(scope => {
            try {
                const value = JSON.parse(scope.id);
                return value[0] === NAMESPACE && value[2] === String(chatId) && (targetArchiveId === '*' || value[3] === String(targetArchiveId));
            } catch { return false; }
        });
        for (const scope of matches) await root.VectorIndexStore.removeScope(scope.id, scope.updatedAt);
        return matches.length;
    }

    function findChat(chatId, archive) {
        for (const [type, chats] of [['character', root.db?.characters], ['group', root.db?.groups]]) {
            const chat = chats?.find(item => String(item.id) === String(chatId));
            if (chat && archiveId(chat) === String(archive)) return { chat, type };
        }
        return null;
    }

    async function onSourceChanged(change) {
        if (!change || !visualMemoryEnabled()) return;
        if (change.kind === 'archive-deleted' || change.kind === 'chat-deleted') {
            await removeScope(change.chatId, change.archiveId);
            return;
        }
        if (change.kind === 'media-ready') {
            const { shares } = root.UvUVisualMemoryStorage.tables();
            const rows = await shares.where('mediaId').equals(change.mediaId).toArray();
            for (const row of rows) scheduleScope(row.chatId, row.archiveId);
            return;
        }
        if (change.chatId && change.archiveId) scheduleScope(change.chatId, change.archiveId);
    }

    function scheduleScope(chatId, targetArchiveId) {
        const key = `${chatId}:${targetArchiveId}`;
        if (scheduledScopes.has(key)) return;
        const timer = setTimeout(async () => {
            scheduledScopes.delete(key);
            const target = findChat(chatId, targetArchiveId);
            if (!target) return;
            try { await rebuild(target.chat); }
            catch (error) { console.warn('视觉向量增量同步失败:', error.message); }
        }, 0);
        scheduledScopes.set(key, timer);
    }

    async function revalidate(chat, results) {
        if (!visualMemoryEnabled()) return [];
        const history = chat.history, archive = archiveId(chat);
        const rows = await collectSources(chat);
        if (chat.history !== history || archiveId(chat) !== archive) return [];
        const latest = new Map(rows.map(row => [row.share.shareId, row]));
        return results.filter(result => {
            const row = latest.get(result.shareId);
            return row && visibleMessage(history.find(message => String(message.id) === row.messageId)) &&
                result.contextStamp === sourceSignature([{ ...row, textFingerprint: row.text }]);
        });
    }

    root.UvUVisualMemoryRetrieval = Object.freeze({ search, rebuild, diagnose, removeScope, onSourceChanged, indexScope, revalidate, cleanText });
})(globalThis);
