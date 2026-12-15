// Optional derivative cache. Original chat records and backup format remain readable.
globalThis.VectorIndexStore = (() => {
    let opening;
    const STAGING_PREFIX = '__uvu_vector_generation__';
    const STAGE_BATCH_SIZE = 128;
    function open() {
        if (opening) return opening;
        opening = new Promise((resolve, reject) => {
            if (typeof indexedDB === 'undefined') return reject(Error('当前环境不支持独立向量索引'));
            const request = indexedDB.open('uvu-vector-index-v1', 2);
            let settled = false;
            const fail = error => {
                if (settled) return;
                settled = true; clearTimeout(timer); reject(error);
            };
            const timer = setTimeout(() => fail(Error('独立向量索引打开超时')), 5000);
            request.onupgradeneeded = () => {
                const db = request.result;
                if (!db.objectStoreNames.contains('manifests')) {
                    db.createObjectStore('manifests', { keyPath: 'id' });
                }
                if (!db.objectStoreNames.contains('chunks')) {
                    db.createObjectStore('chunks', { keyPath: 'id' }).createIndex('scope', 'scope');
                }
                if (!db.objectStoreNames.contains('generations')) db.createObjectStore('generations', { keyPath: 'id' }).createIndex('scope', 'scope');
            };
            request.onsuccess = () => { const db = request.result;
                if (settled) { db.close(); return; }
                settled = true; clearTimeout(timer);
                db.onversionchange = () => { db.close(); opening = null; }; resolve(db); };
            request.onerror = () => fail(request.error);
            request.onblocked = () => fail(Error('请关闭其他旧页面后重试索引'));
        }).catch(error => { opening = null; throw error; });
        return opening;
    }
    const equal = (a, b) => a?.length === b?.length && a.every((n, i) => n === b[i]);
    const valid = v => Array.isArray(v) && v.length > 0 && v.length <= 65536 && v.every(Number.isFinite) && v.some(n => n !== 0);
    const validEntries = entries => Array.isArray(entries) && entries.every(entry => entry && typeof entry.id === 'string' && Array.isArray(entry.chunks) && entry.chunks.every(chunk => chunk && typeof chunk.key === 'string' && Number.isInteger(chunk.start) && chunk.start >= 0 && Number.isInteger(chunk.end) && chunk.end >= chunk.start));
    const generationId = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const stagingScope = generation => `${STAGING_PREFIX}${generation}`;

    async function read(scope, inspect = false) {
        const db = await open();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(['manifests', 'chunks', 'generations'], 'readonly');
            const metaRequest = tx.objectStore('manifests').get(scope);
            const vectors = new Map(), inventory = [], inventoryKeys = new Set();
            let meta, generation;
            const rejectOnce = error => { try { tx.abort(); } catch {} reject(error); };
            const readCursor = (key, includeVectors, done) => {
                const cursorRequest = tx.objectStore('chunks').index('scope').openCursor(key);
                cursorRequest.onsuccess = () => {
                    const cursor = cursorRequest.result;
                    if (!cursor) return done?.();
                    const row = cursor.value, usable = valid(row.vector);
                    if (includeVectors && usable) vectors.set(row.key, row.vector);
                    if (inspect && !inventoryKeys.has(row.key)) {
                        inventoryKeys.add(row.key);
                        inventory.push({ key: row.key, valid: usable, dimension: Array.isArray(row.vector) ? row.vector.length : 0,
                            estimatedVectorBytes: Array.isArray(row.vector) ? row.vector.length * 8 : 0 });
                    }
                    cursor.continue();
                };
                cursorRequest.onerror = () => rejectOnce(cursorRequest.error || Error('独立向量索引读取失败'));
            };
            metaRequest.onsuccess = () => {
                meta = metaRequest.result;
                if (meta && !validEntries(meta.entries)) return rejectOnce(Error('独立向量索引结构无效，请检查索引清单后手动重建；原始记忆未删除'));
                if (!meta) return;
                if (meta.activeGeneration) {
                    const generationRequest = tx.objectStore('generations').get(meta.activeGeneration);
                    generationRequest.onsuccess = () => {
                        generation = generationRequest.result;
                        if (!generation || generation.scope !== scope || typeof generation.stagingScope !== 'string' || !validEntries(generation.entries)) return rejectOnce(Error('独立向量索引结构无效，请检查索引清单后手动重建；原始记忆未删除'));
                        readCursor(generation.stagingScope, true, () => inspect && readCursor(scope, false));
                    };
                    generationRequest.onerror = () => rejectOnce(generationRequest.error || Error('独立向量索引读取失败'));
                } else readCursor(scope, true);
            };
            metaRequest.onerror = () => rejectOnce(metaRequest.error || Error('独立向量索引读取失败'));
            tx.onabort = tx.onerror = () => rejectOnce(tx.error || Error('独立向量索引读取失败'));
            tx.oncomplete = () => {
                try {
                    const selected = generation || meta;
                    const index = Object.create(null);
                    if (selected && !validEntries(selected.entries)) throw Error('独立向量索引结构无效，请检查索引清单后手动重建；原始记忆未删除');
                    for (const entry of selected?.entries || []) {
                        const chunks = entry.chunks.flatMap(chunk => vectors.has(chunk.key) ? [{ ...chunk, vector: vectors.get(chunk.key) }] : []);
                        if (chunks.length) index[entry.id] = { version: 2, chunks };
                    }
                    resolve({ index, fingerprint: selected?.fingerprint || '', updatedAt: selected?.updatedAt || 0,
                        descriptor: selected?.descriptor || null, estimatedVectorBytes: selected?.estimatedVectorBytes ?? null,
                        ...(inspect ? { inventory, entries: selected?.entries || [] } : {}) });
                } catch (error) { reject(error); }
            };
        });
    }

    function writeGenerationBatch(db, generation, rows, guard) {
        guard();
        return new Promise((resolve, reject) => {
            const tx = db.transaction('chunks', 'readwrite'), chunks = tx.objectStore('chunks');
            let thrown;
            tx.onabort = tx.onerror = () => reject(thrown || tx.error || Error('独立向量索引暂存失败'));
            tx.oncomplete = resolve;
            try {
                for (const [key, vector] of rows) chunks.put({ id: [generation.stagingScope, key], scope: generation.stagingScope, key, vector });
            } catch (error) { thrown = error; try { tx.abort(); } catch {} }
        });
    }

    function deleteScopeRows(db, scope) {
        return new Promise((resolve, reject) => {
            const tx = db.transaction('chunks', 'readwrite'), request = tx.objectStore('chunks').index('scope').openCursor(scope);
            request.onsuccess = () => { const cursor = request.result; if (!cursor) return; cursor.delete(); cursor.continue(); };
            request.onerror = () => { try { tx.abort(); } catch {} };
            tx.oncomplete = resolve;
            tx.onabort = tx.onerror = () => reject(tx.error || Error('独立向量索引清理失败'));
        });
    }

    async function cleanupGeneration(db, generation) {
        if (!generation) return;
        try { await deleteScopeRows(db, generation.stagingScope); } catch {}
        try {
            await new Promise((resolve, reject) => {
                const tx = db.transaction('generations', 'readwrite');
                tx.objectStore('generations').delete(generation.id);
                tx.oncomplete = resolve; tx.onabort = tx.onerror = () => reject(tx.error || Error('独立向量索引清理失败'));
            });
        } catch {}
    }

    async function cleanupPrevious(db, scope, previousMeta, activeGeneration) {
        if (previousMeta?.activeGeneration && previousMeta.activeGeneration !== activeGeneration) {
            try {
                const old = await new Promise((resolve, reject) => {
                    const tx = db.transaction('generations', 'readonly'), request = tx.objectStore('generations').get(previousMeta.activeGeneration);
                    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
                });
                await cleanupGeneration(db, old);
            } catch {}
        }
        if (!previousMeta?.activeGeneration) {
            try { await deleteScopeRows(db, scope); } catch {}
        }
    }

    async function commit(scope, index, fingerprint, guard = () => {}, expectedUpdatedAt, descriptor) {
        guard();
        const wanted = new Map(), entries = [];
        let dimension = 0;
        for (const [id, entry] of Object.entries(index)) {
            if (entry?.version !== 2 || !Array.isArray(entry.chunks)) throw Error('独立向量 index 结构无效');
            const chunks = entry.chunks.map(chunk => {
                if (!valid(chunk.vector) || typeof chunk.key !== 'string' || !Number.isInteger(chunk.start) || chunk.start < 0 || !Number.isInteger(chunk.end) || chunk.end < chunk.start) throw Error('独立向量 index 分块无效');
                if (dimension && dimension !== chunk.vector.length) throw Error('同一索引的向量维度不一致，本次未覆盖旧索引');
                dimension = chunk.vector.length;
                wanted.set(chunk.key, chunk.vector); return { key: chunk.key, start: chunk.start, end: chunk.end };
            });
            entries.push({ id, chunks });
        }
        const estimatedVectorBytes = [...wanted.values()].reduce((bytes, vector) => bytes + vector.length * 8, 0);
        const safeDescriptor = descriptor ? Object.fromEntries(['model', 'provider', 'cleanerVersion', 'chunkerVersion', 'taskMode', 'documentPrefixHash', 'chunkSettingsHash']
            .map(key => [key, String(descriptor[key] || '').slice(0, 200)])) : null;
        if (safeDescriptor) { safeDescriptor.version = 1; safeDescriptor.dimension = dimension; }
        const db = await open();
        guard();
        let before;
        try { before = await read(scope); } catch (error) { if (!/结构无效/.test(error?.message || '')) throw error; }
        const previousMeta = await new Promise((resolve, reject) => {
            const tx = db.transaction('manifests', 'readonly'), request = tx.objectStore('manifests').get(scope);
            request.onsuccess = () => resolve(request.result || null); request.onerror = () => reject(request.error || Error('独立向量索引读取失败'));
        });
        const previousVectors = new Map();
        for (const entry of Object.values(before?.index || {})) for (const chunk of entry.chunks || []) previousVectors.set(chunk.key, chunk.vector);
        let written = 0;
        for (const [key, vector] of wanted) if (!previousVectors.has(key) || !equal(previousVectors.get(key), vector)) written++;
        let removed = 0;
        for (const key of previousVectors.keys()) if (!wanted.has(key)) removed++;
        const generation = { id: generationId(), scope, stagingScope: '', entries, fingerprint, descriptor: safeDescriptor || (previousMeta?.descriptor ? { ...previousMeta.descriptor, dimension } : null), estimatedVectorBytes };
        generation.stagingScope = stagingScope(generation.id);
        try {
            const rows = [...wanted.entries()];
            for (let offset = 0; offset < rows.length; offset += STAGE_BATCH_SIZE) {
                guard();
                await writeGenerationBatch(db, generation, rows.slice(offset, offset + STAGE_BATCH_SIZE), guard);
            }
            guard();
            const committed = await new Promise((resolve, reject) => {
                const tx = db.transaction(['manifests', 'generations'], 'readwrite');
                const manifests = tx.objectStore('manifests'), generations = tx.objectStore('generations');
                const request = manifests.get(scope); let thrown;
                tx.onabort = tx.onerror = () => reject(thrown || tx.error || Error('独立向量索引保存失败'));
                tx.oncomplete = () => resolve({ updatedAt: generation.updatedAt });
                request.onsuccess = () => {
                    try {
                        guard();
                        const current = request.result || null;
                        if (expectedUpdatedAt !== undefined && (current?.updatedAt || 0) !== expectedUpdatedAt) throw Error('索引已更新，请刷新索引清单后重试；本次未覆盖，也未自动重新请求嵌入');
                        generation.updatedAt = Math.max(Date.now(), (current?.updatedAt || 0) + 1);
                        generations.put(generation);
                        manifests.put({ id: scope, entries, fingerprint, descriptor: generation.descriptor,
                            estimatedVectorBytes, updatedAt: generation.updatedAt, activeGeneration: generation.id });
                    } catch (error) { thrown = error; try { tx.abort(); } catch {} }
                };
                request.onerror = () => { thrown = request.error || Error('独立向量索引保存失败'); try { tx.abort(); } catch {} };
            });
            await cleanupPrevious(db, scope, previousMeta, generation.id);
            return { written, removed, updatedAt: committed.updatedAt };
        } catch (error) {
            await cleanupGeneration(db, generation);
            throw error;
        }
    }

    async function listScopes() {
        const db = await open();
        return new Promise((resolve, reject) => {
            const tx = db.transaction('manifests', 'readonly'), rows = [];
            const request = tx.objectStore('manifests').openCursor();
            request.onsuccess = () => {
                const cursor = request.result; if (!cursor) return;
                const meta = cursor.value, entries = Array.isArray(meta.entries) ? meta.entries : [];
                rows.push({ id: meta.id, sourceCount: entries.length,
                    chunkCount: entries.reduce((count, entry) => count + (Array.isArray(entry?.chunks) ? entry.chunks.length : 0), 0), updatedAt: meta.updatedAt || 0,
                    descriptor: meta.descriptor || null, estimatedVectorBytes: meta.estimatedVectorBytes ?? null, fingerprint: meta.fingerprint || '' });
                cursor.continue();
            };
            tx.oncomplete = () => resolve(rows);
            tx.onabort = tx.onerror = () => reject(tx.error || Error('索引清单读取失败'));
        });
    }

    async function removeScope(scope, expectedUpdatedAt) {
        const db = await open();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(['manifests', 'chunks', 'generations'], 'readwrite'); let thrown;
            const manifests = tx.objectStore('manifests'), chunks = tx.objectStore('chunks'), generations = tx.objectStore('generations');
            const request = manifests.get(scope);
            request.onsuccess = () => {
                if (request.result && request.result.updatedAt !== expectedUpdatedAt) {
                    thrown = Error('索引已更新，请刷新清单后重试'); try { tx.abort(); } catch {} return;
                }
                manifests.delete(scope);
                const removeCursor = (store, key) => {
                    const cursorRequest = store.index('scope').openCursor(key);
                    cursorRequest.onsuccess = () => { const cursor = cursorRequest.result; if (!cursor) return; cursor.delete(); cursor.continue(); };
                };
                removeCursor(chunks, scope);
                const generationCursor = generations.index('scope').openCursor(scope);
                generationCursor.onsuccess = () => {
                    const cursor = generationCursor.result; if (!cursor) return;
                    const generation = cursor.value;
                    removeCursor(chunks, generation.stagingScope);
                    cursor.delete(); cursor.continue();
                };
            };
            request.onerror = () => { thrown = request.error || Error('独立向量索引清理失败'); try { tx.abort(); } catch {} };
            tx.oncomplete = resolve;
            tx.onabort = tx.onerror = () => reject(thrown || tx.error || Error('索引清理失败'));
        });
    }
    return Object.freeze({ read, commit, listScopes, removeScope });
})();
