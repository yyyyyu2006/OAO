(function (root) {
    'use strict';

    const K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
    const rotate = (value, bits) => value >>> bits | value << 32 - bits;

    function sha256Fallback(input) {
        const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
        const bitLength = bytes.length * 8;
        const paddedLength = Math.ceil((bytes.length + 9) / 64) * 64;
        const data = new Uint8Array(paddedLength);
        data.set(bytes); data[bytes.length] = 0x80;
        const view = new DataView(data.buffer);
        view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000));
        view.setUint32(paddedLength - 4, bitLength >>> 0);
        const state = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
        const words = new Uint32Array(64);
        for (let offset = 0; offset < data.length; offset += 64) {
            for (let i = 0; i < 16; i++) words[i] = view.getUint32(offset + i * 4);
            for (let i = 16; i < 64; i++) {
                const a = words[i - 15], b = words[i - 2];
                const s0 = rotate(a, 7) ^ rotate(a, 18) ^ (a >>> 3);
                const s1 = rotate(b, 17) ^ rotate(b, 19) ^ (b >>> 10);
                words[i] = (words[i - 16] + s0 + words[i - 7] + s1) >>> 0;
            }
            let [a,b,c,d,e,f,g,h] = state;
            for (let i = 0; i < 64; i++) {
                const s1 = rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25);
                const choice = e & f ^ ~e & g;
                const t1 = (h + s1 + choice + K[i] + words[i]) >>> 0;
                const s0 = rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22);
                const majority = a & b ^ a & c ^ b & c;
                const t2 = (s0 + majority) >>> 0;
                h=g; g=f; f=e; e=(d+t1)>>>0; d=c; c=b; b=a; a=(t1+t2)>>>0;
            }
            [a,b,c,d,e,f,g,h].forEach((value, index) => { state[index] = (state[index] + value) >>> 0; });
        }
        return state.map(value => value.toString(16).padStart(8, '0')).join('');
    }

    async function sha256(input) {
        const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
        try {
            if (root.crypto?.subtle?.digest) {
                const digest = await root.crypto.subtle.digest('SHA-256', bytes);
                return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
            }
        } catch (_) {}
        return sha256Fallback(bytes);
    }

    function tables() {
        if (!root.dexieDB?.visualMedia || !root.dexieDB?.visualShares) throw new Error('视觉记忆数据库尚未初始化');
        return { media: root.dexieDB.visualMedia, shares: root.dexieDB.visualShares, referenceAlbum: root.dexieDB.visualReferenceAlbum || null };
    }

    async function savedSettings() {
        const settings = root.dexieDB?.globalSettings;
        return settings ? (await settings.get('apiSettings'))?.value || {} : root.db?.apiSettings || {};
    }

    async function saveShare(media, share, chatId = share.chatId) {
        const db = tables();
        const chatTable = share.chatType === 'group' ? root.dexieDB.groups : root.dexieDB.characters;
        const transactionTables = [db.media, db.shares, chatTable, root.dexieDB.globalSettings].filter(Boolean);
        return root.dexieDB.transaction('rw', transactionTables, async () => {
            if ((await savedSettings()).visualMemoryEnabled !== true) return null;
            if (chatTable && !await chatTable.get(chatId)) return null;
            const existing = await db.media.get(media.mediaId);
            if (!existing) await db.media.add(media);
            else if (!existing.originalBlob && media.originalBlob) {
                await db.media.update(media.mediaId, {
                    originalBlob: media.originalBlob,
                    thumbnail: existing.thumbnail || media.thumbnail,
                    mime: media.mime || existing.mime
                });
            }
            await db.shares.add(share);
            return { media: existing ? { ...existing, ...(!existing.originalBlob ? { originalBlob: media.originalBlob } : {}) } : media, share };
        });
    }

    async function claimAnalysis(mediaId, attemptId, leaseMs) {
        const { media } = tables();
        return root.dexieDB.transaction('rw', [media], async () => {
            const row = await media.get(mediaId);
            const now = Date.now();
            if (!row || row.analysisStatus === 'ready' || row.analysisLeaseUntil > now) return null;
            await media.update(mediaId, {
                analysisAttemptId: attemptId, analysisLeaseUntil: now + leaseMs,
                analysisStatus: 'analyzing', errorMessage: ''
            });
            return row;
        });
    }

    async function finishAnalysis(mediaId, attemptId, changes) {
        const { media } = tables();
        return root.dexieDB.transaction('rw', [media], async () => {
            if ((await media.get(mediaId))?.analysisAttemptId !== attemptId) return false;
            await media.update(mediaId, { ...changes, analysisAttemptId: null, analysisLeaseUntil: null });
            return true;
        });
    }

    async function sharesFor(scope) {
        const { shares } = tables();
        return shares.where('[chatId+archiveId]').equals([scope.chatId, scope.archiveId]).toArray();
    }

    async function updateShare(shareId, changes) {
        const { shares } = tables();
        await shares.update(shareId, changes);
    }

    async function removeSharesFor(scope) {
        const { shares } = tables();
        return shares.where('[chatId+archiveId]').equals([scope.chatId, scope.archiveId]).delete();
    }

    async function blobToDataUrl(blob) {
        if (!(blob instanceof Blob)) return null;
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let binary = '';
        for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
        return `data:${blob.type || 'application/octet-stream'};base64,${btoa(binary)}`;
    }

    async function makeBackup(mediaRows, shareRows, includeOriginals = false, referenceRows = []) {
        return {
            version: 1,
            media: await Promise.all(mediaRows.map(async row => {
                const { originalBlob, thumbnail, analysisAttemptId, analysisLeaseUntil, ...metadata } = row;
                if (metadata.analysisStatus === 'analyzing') metadata.analysisStatus = 'pending';
                return { ...metadata,
                    ...(includeOriginals && thumbnail ? { thumbnailData: await blobToDataUrl(thumbnail) } : {}),
                    ...(includeOriginals && originalBlob ? { originalData: await blobToDataUrl(originalBlob) } : {}) };
            })),
            shares: shareRows.map(row => ({ ...row })),
            referenceAlbum: {
                version: 1,
                items: await Promise.all(referenceRows.map(async row => {
                    const { originalBlob, thumbnail, ...metadata } = row;
                    return { ...metadata,
                        ...(includeOriginals && thumbnail ? { thumbnailData: await blobToDataUrl(thumbnail) } : {}),
                        ...(includeOriginals && originalBlob ? { originalData: await blobToDataUrl(originalBlob) } : {}) };
                }))
            }
        };
    }

    async function estimateBackupSize(media, shares, references) {
        const encoder = new TextEncoder();
        const jsonBytes = value => encoder.encode(JSON.stringify(value)).byteLength;
        let bytes = jsonBytes({ version: 1, media: [], shares: [], referenceAlbum: { version: 1, items: [] } });
        for (const share of shares) bytes += jsonBytes(share) + 1;
        const count = ({ originalBlob, thumbnail, ...metadata }) => {
            bytes += jsonBytes(metadata) + 1;
            for (const [field, blob] of [['thumbnailData', thumbnail], ['originalData', originalBlob]]) {
                if (!(blob instanceof Blob)) continue;
                const prefix = 'data:' + (blob.type || 'application/octet-stream') + ';base64,';
                bytes += jsonBytes({ [field]: prefix }) + 4 * Math.ceil(blob.size / 3);
            }
        };
        await media.each(count);
        if (references) await references.each(count);
        return bytes;
    }

    function referenceOwnerFilter(presets) {
        if (!Array.isArray(presets)) return () => true;
        const owners = new Set(presets.filter(preset => preset?.id != null).map(preset => 'persona:' + String(preset.id)));
        return record => !record.ownerKey?.startsWith('persona:') || owners.has(record.ownerKey);
    }

    root.UvUVisualMemoryStorage = { referenceOwnerFilter, sha256, sha256Fallback, tables, savedSettings, saveShare, claimAnalysis, finishAnalysis, sharesFor, updateShare, removeSharesFor, blobToDataUrl, makeBackup, estimateBackupSize };
})(globalThis);
