(() => {
    const maxFiles = 3;
    const maxUploadBytes = 12 * 1024 * 1024;
    const maxPixels = 40_000_000;
    const outputEdge = 1024;
    const maxOutputBytes = 2 * 1024 * 1024;
    const defaults = subject => ({
        id: `${subject.type}:${subject.id}`,
        schemaVersion: 1,
        subjectType: subject.type,
        subjectId: subject.id,
        enabled: false,
        revision: 1,
        referenceAssetIds: [],
        primaryAssetId: null,
        preference: { tier: 'standard', strength: 0.68 },
        anchorTraits: '',
        updatedAt: Date.now()
    });

    function database() {
        if (!window.dexieDB?.workshopIdentityProfiles || !window.dexieDB?.workshopIdentityAssets) {
            throw new Error('锁脸存储尚未就绪，请刷新后重试');
        }
        return window.dexieDB;
    }

    function makeId() {
        return globalThis.crypto?.randomUUID?.() || `identity-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    }

    async function ensureProfile(type, subjectId) {
        if (!['char', 'user'].includes(type) || typeof subjectId !== 'string' || !subjectId.trim()) {
            throw new Error('人物档案标识无效');
        }
        const id = `${type}:${subjectId}`;
        const db = database();
        let profile = await db.workshopIdentityProfiles.get(id);
        if (profile) return profile;
        const initial = defaults({ type, id: subjectId });
        try {
            await db.workshopIdentityProfiles.add(initial);
            return initial;
        } catch (error) {
            profile = await db.workshopIdentityProfiles.get(id);
            if (profile) return profile;
            throw error;
        }
    }

    async function getProfile(type, subjectId) {
        if (!subjectId) return null;
        return database().workshopIdentityProfiles.get(`${type}:${subjectId}`);
    }

    async function updateProfile(type, subjectId, patch) {
        const db = database();
        const id = `${type}:${subjectId}`;
        return db.transaction('rw', db.workshopIdentityProfiles, async () => {
            const current = await db.workshopIdentityProfiles.get(id) || defaults({ type, id: subjectId });
            const next = { ...current, ...patch, id, subjectType: type, subjectId,
                revision: (Number(current.revision) || 0) + 1, updatedAt: Date.now() };
            if (!Array.isArray(next.referenceAssetIds) || next.referenceAssetIds.length > maxFiles) {
                throw new Error('每个人物最多保存 3 张参考图');
            }
            const strength = Number(next.preference?.strength);
            next.preference = { ...next.preference, strength: Number.isFinite(strength) ? Math.max(0, Math.min(0.88, strength)) : 0.68 };
            await db.workshopIdentityProfiles.put(next);
            return next;
        });
    }

    async function listAssets(profileId) {
        return database().workshopIdentityAssets.where('profileId').equals(profileId).sortBy('createdAt');
    }

    async function decodeImage(file) {
        if (!(file instanceof Blob) || !/^image\/(png|jpeg|webp)$/i.test(file.type)) throw new Error('请选择 PNG、JPEG 或 WebP 图片');
        if (file.size <= 0 || file.size > maxUploadBytes) throw new Error('单张参考图需小于 12 MB');
        if (typeof createImageBitmap !== 'function') throw new Error('当前浏览器不支持安全处理参考图');
        const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
        if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > maxPixels) {
            bitmap.close?.();
            throw new Error('图片尺寸过大，请先缩小后上传');
        }
        return bitmap;
    }

    function cropLimits(width, height, zoom) {
        const shortEdge = Math.min(width, height);
        return {
            x: (width / shortEdge * zoom - 1) / 2,
            y: (height / shortEdge * zoom - 1) / 2
        };
    }

    function referenceRect(bitmap, crop) {
        if (!crop) return { x: 0, y: 0, width: bitmap.width, height: bitmap.height };
        const side = Math.min(bitmap.width, bitmap.height) / crop.zoom;
        return {
            x: Math.max(0, Math.min(bitmap.width - side, (bitmap.width - side) / 2 - crop.x * side)),
            y: Math.max(0, Math.min(bitmap.height - side, (bitmap.height - side) / 2 - crop.y * side)),
            width: side,
            height: side
        };
    }

    async function encodeAsset(canvas) {
        let blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.84));
        if (!blob || blob.type !== 'image/webp') blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.84));
        if (!blob || blob.size > maxOutputBytes) throw new Error('压缩后的图片仍超过 2 MB，请换一张较小的图');
        return { blob, mime: blob.type, width: canvas.width, height: canvas.height, bytes: blob.size };
    }

    async function prepareAsset(file) {
        const bitmap = await decodeImage(file);
        try {
            const scale = Math.min(1, outputEdge / Math.max(bitmap.width, bitmap.height));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(bitmap.width * scale));
            canvas.height = Math.max(1, Math.round(bitmap.height * scale));
            const context = canvas.getContext('2d', { alpha: false });
            context.fillStyle = '#fff';
            context.fillRect(0, 0, canvas.width, canvas.height);
            context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            return { ...await encodeAsset(canvas), originalPreserved: true };
        } finally {
            bitmap.close?.();
        }
    }

    async function prepareEditReference(asset) {
        if (!asset.crop) return asset.blob;
        const bitmap = await decodeImage(asset.blob);
        try {
            const rect = referenceRect(bitmap, asset.crop);
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = Math.max(1, Math.round(rect.width));
            canvas.getContext('2d').drawImage(bitmap, rect.x, rect.y, rect.width, rect.height, 0, 0, canvas.width, canvas.height);
            return (await encodeAsset(canvas)).blob;
        } finally {
            bitmap.close?.();
        }
    }

    async function prepareNovelReference(blob, crop) {
        const bitmap = await decodeImage(blob);
        try {
            const rect = referenceRect(bitmap, crop);
            const canvas = document.createElement('canvas');
            canvas.width = 1024;
            canvas.height = 1536;
            const scale = Math.min(canvas.width / rect.width, canvas.height / rect.height);
            const width = Math.max(1, Math.round(rect.width * scale));
            const height = Math.max(1, Math.round(rect.height * scale));
            canvas.getContext('2d').drawImage(bitmap, rect.x, rect.y, rect.width, rect.height,
                (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
            const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
            if (!png) throw new Error('NovelAI 参考图转换失败');
            return png;
        } finally {
            bitmap.close?.();
        }
    }

    async function addAsset(type, subjectId, file) {
        const profile = await ensureProfile(type, subjectId);
        const prepared = await prepareAsset(file);
        const db = database();
        const asset = { id: makeId(), profileId: profile.id, ...prepared, createdAt: Date.now() };
        return db.transaction('rw', db.workshopIdentityProfiles, db.workshopIdentityAssets, async () => {
            const current = await db.workshopIdentityProfiles.get(profile.id);
            if (!current) throw new Error('人物档案已移除，请重新打开后上传');
            if (current.referenceAssetIds.length >= maxFiles) throw new Error('每个人物最多保存 3 张参考图');
            await db.workshopIdentityAssets.add(asset);
            const updated = { ...current, referenceAssetIds: [...current.referenceAssetIds, asset.id],
                primaryAssetId: current.primaryAssetId || asset.id, revision: current.revision + 1, updatedAt: Date.now() };
            await db.workshopIdentityProfiles.put(updated);
            return { profile: updated, asset };
        });
    }

    async function removeAsset(type, subjectId, assetId) {
        const db = database();
        const id = `${type}:${subjectId}`;
        return db.transaction('rw', db.workshopIdentityProfiles, db.workshopIdentityAssets, async () => {
            const profile = await db.workshopIdentityProfiles.get(id);
            if (!profile?.referenceAssetIds.includes(assetId)) return profile;
            await db.workshopIdentityAssets.delete(assetId);
            const referenceAssetIds = profile.referenceAssetIds.filter(item => item !== assetId);
            const next = { ...profile, referenceAssetIds, primaryAssetId: profile.primaryAssetId === assetId ? referenceAssetIds[0] || null : profile.primaryAssetId,
                revision: profile.revision + 1, updatedAt: Date.now() };
            await db.workshopIdentityProfiles.put(next);
            return next;
        });
    }

    async function setPrimary(type, subjectId, assetId) {
        const db = database();
        return db.transaction('rw', db.workshopIdentityProfiles, async () => {
            const profile = await getProfile(type, subjectId);
            if (!profile?.referenceAssetIds.includes(assetId)) throw new Error('主参考图已不存在');
            await db.workshopIdentityProfiles.put({ ...profile, primaryAssetId: assetId,
                revision: profile.revision + 1, updatedAt: Date.now() });
        });
    }

    function recropAsset(type, subjectId, asset, crop) {
        if (crop) {
            const { zoom, x, y } = crop;
            const limit = cropLimits(asset.width, asset.height, zoom);
            if (!Number.isFinite(zoom) || zoom < 1 || zoom > 1.8 || !Number.isFinite(x) || !Number.isFinite(y) ||
                Math.abs(x) > limit.x || Math.abs(y) > limit.y) throw new Error('裁切范围无效');
        }
        return updateAsset(type, subjectId, asset, { crop });
    }

    async function replaceAsset(type, subjectId, asset, file) {
        return updateAsset(type, subjectId, asset, { ...await prepareAsset(file), crop: null });
    }

    async function updateAsset(type, subjectId, asset, patch) {
        const db = database();
        return db.transaction('rw', db.workshopIdentityProfiles, db.workshopIdentityAssets, async () => {
            const profile = await getProfile(type, subjectId);
            const stored = await db.workshopIdentityAssets.get(asset.id);
            if (!profile?.referenceAssetIds.includes(asset.id) || stored?.profileId !== profile.id ||
                stored.revision !== asset.revision) throw new Error('参考图已变更，请重新打开裁切');
            await db.workshopIdentityAssets.put({ ...stored, ...patch, revision: (stored.revision || 0) + 1 });
            await db.workshopIdentityProfiles.put({ ...profile, revision: profile.revision + 1, updatedAt: Date.now() });
        });
    }

    async function snapshot(subjects) {
        const selected = [];
        const seen = new Set();
        for (const subject of subjects || []) {
            const key = `${subject?.kind}:${subject?.id}`;
            if (!['char', 'user'].includes(subject?.kind) || typeof subject.id !== 'string' || !subject.id || seen.has(key)) continue;
            seen.add(key);
            const profile = await getProfile(subject.kind, subject.id);
            if (!profile?.enabled) continue;
            const assetIds = Array.isArray(profile.referenceAssetIds) ? profile.referenceAssetIds : [];
            const assets = [];
            if (assetIds.length) {
                const stored = await database().workshopIdentityAssets.bulkGet(assetIds.slice(0, maxFiles));
                const validAssets = new Map(stored.filter(asset => asset?.profileId === profile.id).map(asset => [asset.id, asset]));
                const ordered = assetIds.map(id => validAssets.get(id)).filter(Boolean);
                const primaryIndex = ordered.findIndex(asset => asset.id === profile.primaryAssetId);
                if (primaryIndex > 0) ordered.unshift(ordered.splice(primaryIndex, 1)[0]);
                assets.push(...ordered);
            }
            selected.push({ subject: { kind: subject.kind, id: subject.id }, profile: structuredClone(profile), assets });
        }
        return selected;
    }

    function resolveSubjects(prompt, settings, explicitSubjects) {
        const found = new Map();
        const bound = Array.isArray(settings?.boundCharacters) ? settings.boundCharacters : [];
        const chars = new Set(bound.map(item => String(item.charId)));
        for (const subject of explicitSubjects || []) {
            if (subject?.kind === 'user' && subject.id === 'uvu-local-user') found.set('user:uvu-local-user', { kind: 'user', id: 'uvu-local-user' });
            if (subject?.kind === 'char' && chars.has(String(subject.id)) && window.db?.characters?.some(character => String(character.id) === String(subject.id))) found.set(`char:${subject.id}`, { kind: 'char', id: String(subject.id) });
        }
        if (Array.isArray(explicitSubjects)) return [...found.values()];
        const text = String(prompt || '');
        const characters = (window.db?.characters || []).filter(character => chars.has(String(character.id)));
        for (const token of text.matchAll(/\{\{([^{}]+)\}\}/g)) {
            const before = text.slice(0, token.index).split(/[,，。.!！?？;；\n]/).at(-1);
            if (/(?:不要|不出现|没有|排除|示例|例如|引用|without|\bno\b|exclude|example|mention)/i.test(before) || /[“"\x27「]$/.test(before.trimEnd())) continue;
            const matches = characters.filter(character => character.realName === token[1]);
            if (/^user(?:\.name)?$/i.test(token[1].trim()) && !matches.length) {
                found.set('user:uvu-local-user', { kind: 'user', id: 'uvu-local-user' });
            } else if (matches.length === 1) {
                found.set('char:' + matches[0].id, { kind: 'char', id: String(matches[0].id) });
            }
        }
        if ([...found.values()].filter(subject => subject.kind === 'char').length > 1) return [];
        return [...found.values()].sort((a, b) => a.kind.localeCompare(b.kind));
    }

    async function requestPlan(prompt, settings, explicitSubjects, strengthDelta = 0) {
        const subjects = resolveSubjects(prompt, settings, explicitSubjects);
        if (!subjects.length) return [];
        const store = database();
        const profiles = await store.transaction('r', store.workshopIdentityProfiles, store.workshopIdentityAssets, () => snapshot(subjects));
        return profiles.map(entry => ({
            ...entry,
            strength: Math.max(0, Math.min(0.88, (Number.isFinite(Number(entry.profile.preference?.strength))
                ? Number(entry.profile.preference.strength) : 0.68) - strengthDelta)),
            anchorTraits: String(entry.profile.anchorTraits || '').trim()
        }));
    }

    async function deleteSubject(type, subjectId) {
        const db = database();
        const id = `${type}:${subjectId}`;
        return db.transaction('rw', db.workshopIdentityProfiles, db.workshopIdentityAssets, async () => {
            await db.workshopIdentityAssets.where('profileId').equals(id).delete();
            await db.workshopIdentityProfiles.delete(id);
        });
    }

    window.UvUIdentityLock = Object.freeze({ maxFiles, ensureProfile, getProfile, updateProfile, listAssets, addAsset,
        removeAsset, setPrimary, recropAsset, replaceAsset, snapshot, deleteSubject, prepareAsset, cropLimits, prepareEditReference, prepareNovelReference, resolveSubjects, requestPlan, defaults });
})();
