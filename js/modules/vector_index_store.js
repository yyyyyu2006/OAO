// Optional derivative cache. Original chat records and backup format remain readable.
globalThis.VectorIndexStore = (() => {
    let opening;
    const STAGING_PREFIX = '__uvu_vector_generation__';
    const STAGE_BATCH_SIZE = 128;
    const DATABASE_NAME = 'uvu-vector-index-v1';
    const VECTOR_ELEMENT_BYTES = Float64Array.BYTES_PER_ELEMENT;
    const OPFS_BATCH_BYTES = 4 * 1024 * 1024;
    const opfsBatchSize = stride => Math.floor(OPFS_BATCH_BYTES / stride);
    function open() {
        if (opening) return opening;
        opening = new Promise((resolve, reject) => {
            if (typeof indexedDB === 'undefined') return reject(Error('当前环境不支持独立向量索引'));
            const request = indexedDB.open(DATABASE_NAME, 2);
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
    const opfsFileName = generation => `uvu-vector-${generation}.bin`;

    async function getOpfsDirectory(create = false) {
        const storage = globalThis.navigator?.storage;
        if (typeof storage?.getDirectory !== 'function') return null;
        const root = await storage.getDirectory();
        return root.getDirectoryHandle(DATABASE_NAME, { create });
    }

    function withOpfsLock(generation, mode, task) {
        const locks = globalThis.navigator?.locks;
        if (typeof locks?.request !== 'function') return task();
        return locks.request(DATABASE_NAME + ':' + generation.id, { mode }, task);
    }

    function saveGeneration(db, generation, remove = false) {
        return new Promise((resolve, reject) => {
            const tx = db.transaction('generations', 'readwrite');
            const store = tx.objectStore('generations');
            if (remove) store.delete(generation.id);
            else store.put(generation);
            tx.oncomplete = resolve;
            tx.onabort = tx.onerror = () => reject(tx.error || Error('独立向量索引清理失败'));
        });
    }

    function getGeneration(db, id) {
        return new Promise((resolve, reject) => {
            const request = db.transaction('generations', 'readonly').objectStore('generations').get(id);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    function cleanupRecord({ id, scope, stagingScope, opfsFile }) {
        return { id, scope, stagingScope, opfsFile, storage: 'opfs', pendingCleanup: true };
    }

    async function cleanupOpfsGeneration(db, generation) {
        try {
            return await withOpfsLock(generation, 'exclusive', async () => {
                const current = await getGeneration(db, generation.id);
                if (!current?.pendingCleanup) return true;
                if (current.opfsFile !== opfsFileName(current.id)) return false;
                try {
                    const directory = await getOpfsDirectory();
                    if (!directory) return false;
                    await directory.removeEntry(current.opfsFile);
                } catch (error) {
                    if (error?.name !== 'NotFoundError') return false;
                }
                await saveGeneration(db, current, true);
                return true;
            });
        } catch { return false; }
    }

    async function writeOpfsGeneration(db, generation, wanted, dimension, guard) {
        const directory = await getOpfsDirectory(true);
        if (!directory) return false;
        generation.storage = 'opfs';
        generation.opfsFile = opfsFileName(generation.id);
        generation.vectorCount = wanted.size;
        generation.vectorKeys = [...wanted.keys()];
        generation.dimension = dimension;
        await saveGeneration(db, cleanupRecord(generation));
        guard();
        const handle = await directory.getFileHandle(generation.opfsFile, { create: true });
        const writer = await handle.createWritable({ keepExistingData: false });
        try {
            const vectors = [...wanted.values()];
            const stride = dimension * VECTOR_ELEMENT_BYTES, batchSize = opfsBatchSize(stride);
            for (let offset = 0; offset < vectors.length; offset += batchSize) {
                guard();
                const batch = vectors.slice(offset, offset + batchSize);
                const data = new Float64Array(batch.length * dimension);
                let cursor = 0;
                for (const vector of batch) for (const value of vector) data[cursor++] = value;
                await writer.write({ type: 'write', position: offset * stride, data: data.buffer });
            }
            await writer.truncate(wanted.size * stride);
            await writer.close();
            return true;
        } catch (error) {
            try { await writer.abort(); } catch {}
            throw error;
        }
    }

    async function readOpfsGeneration(generation) {
        const totalChunks = generation.entries.reduce((count, entry) => count + entry.chunks.length, 0);
        const dimension = generation.dimension;
        if (generation.opfsFile !== opfsFileName(generation.id) || !Array.isArray(generation.vectorKeys) || !Number.isInteger(generation.vectorCount) ||
            generation.vectorCount !== generation.vectorKeys.length || generation.vectorKeys.some(key => typeof key !== 'string') ||
            new Set(generation.vectorKeys).size !== generation.vectorKeys.length ||
            generation.vectorCount < 1 || generation.vectorCount > totalChunks || !Number.isInteger(dimension) || dimension < 1 || dimension > 65536) {
            throw Error('独立向量 OPFS 清单无效，请手动重建索引；原始记忆未删除');
        }
        const keys = new Set(generation.vectorKeys);
        if (generation.entries.some(entry => entry.chunks.some(chunk => !keys.has(chunk.key)))) {
            throw Error('独立向量 OPFS 清单缺少分块，请手动重建索引；原始记忆未删除');
        }
        const directory = await getOpfsDirectory();
        if (!directory) throw Error('当前环境无法读取 OPFS 向量缓存，请重建索引；原始记忆未删除');
        let file;
        try { file = await (await directory.getFileHandle(generation.opfsFile)).getFile(); }
        catch { throw Error('OPFS 向量缓存缺失，请重建索引；原始记忆未删除'); }
        const stride = dimension * VECTOR_ELEMENT_BYTES;
        if (file.size !== generation.vectorCount * stride) {
            throw Error('OPFS 向量缓存长度无效，请重建索引；原始记忆未删除');
        }
        const vectors = new Map(), batchSize = opfsBatchSize(stride);
        for (let offset = 0; offset < generation.vectorCount; offset += batchSize) {
            const end = Math.min(offset + batchSize, generation.vectorCount);
            const values = new Float64Array(await file.slice(offset * stride, end * stride).arrayBuffer());
            for (let index = offset; index < end; index++) {
                const start = (index - offset) * dimension;
                const vector = Array.from(values.subarray(start, start + dimension));
                if (!valid(vector)) throw Error('OPFS 向量缓存内容无效，请重建索引；原始记忆未删除');
                vectors.set(generation.vectorKeys[index], vector);
            }
        }
        const index = Object.create(null);
        for (const entry of generation.entries) {
            const chunks = entry.chunks.map(chunk => ({ ...chunk, vector: vectors.get(chunk.key) }));
            if (chunks.length) index[entry.id] = { version: 2, chunks };
        }
        return index;
    }

    async function readOpfsSnapshot(db, generation, inspect, allowMissing, retry) {
        const revision = generation.updatedAt;
        try {
            const index = await withOpfsLock(generation, 'shared', () => readOpfsGeneration(generation));
            const inventory = inspect ? generation.vectorKeys.map(key => ({
                key, valid: true, dimension: generation.dimension,
                estimatedVectorBytes: generation.dimension * Float64Array.BYTES_PER_ELEMENT
            })) : undefined;
            return { index, fingerprint: generation.opfsFingerprint ?? generation.fingerprint, updatedAt: revision, storage: 'opfs',
                descriptor: generation.descriptor || null, estimatedVectorBytes: generation.estimatedVectorBytes,
                ...(inspect ? { inventory, entries: generation.entries } : {}) };
        } catch (cause) {
            const current = await getManifest(db, generation.scope);
            // A concurrent delete may have won the lock after this reader selected the generation.
            if (retry && current?.activeGeneration !== generation.id) {
                return read(generation.scope, inspect, { allowMissingOpfs: allowMissing }, false);
            }
            if (allowMissing) return { index: Object.create(null), fingerprint: '', updatedAt: revision };
            throw Error('OPFS 向量缓存缺失或无法读取，请重建索引；原始记忆未删除', { cause });
        }
    }

    async function read(scope, inspect = false, { allowMissingOpfs = false } = {}, retry = true) {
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
                        if (generation.storage !== 'opfs') readCursor(generation.stagingScope, true, () => inspect && readCursor(scope, false));
                    };
                    generationRequest.onerror = () => rejectOnce(generationRequest.error || Error('独立向量索引读取失败'));
                } else readCursor(scope, true);
            };
            metaRequest.onerror = () => rejectOnce(metaRequest.error || Error('独立向量索引读取失败'));
            tx.onabort = tx.onerror = () => rejectOnce(tx.error || Error('独立向量索引读取失败'));
            tx.oncomplete = () => {
                const selected = generation || meta;
                if (generation?.storage === 'opfs') {
                    readOpfsSnapshot(db, generation, inspect, allowMissingOpfs, retry).then(resolve, reject);
                    return;
                }
                try {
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
        if (generation.storage === 'opfs') {
            await cleanupOpfsGeneration(db, generation);
            return;
        }
        try { await deleteScopeRows(db, generation.stagingScope); } catch {}
        try { await saveGeneration(db, generation, true); } catch {}
    }

    function getManifest(db, scope) {
        return new Promise((resolve, reject) => {
            const tx = db.transaction('manifests', 'readonly'), request = tx.objectStore('manifests').get(scope);
            request.onsuccess = () => resolve(request.result || null);
            request.onerror = () => reject(request.error || Error('独立向量索引读取失败'));
        });
    }

    async function cleanupPrevious(db, scope, previousMeta, activeGeneration) {
        if (previousMeta?.activeGeneration && previousMeta.activeGeneration !== activeGeneration) {
            try {
                const old = await getGeneration(db, previousMeta.activeGeneration);
                await cleanupGeneration(db, old);
            } catch {}
        }
        if (!previousMeta?.activeGeneration) {
            try { await deleteScopeRows(db, scope); } catch {}
        }
    }

    function publishGeneration(db, generation, guard, expectedUpdatedAt) {
        return new Promise((resolve, reject) => {
            const tx = db.transaction(['manifests', 'generations'], 'readwrite');
            const manifests = tx.objectStore('manifests'), generations = tx.objectStore('generations');
            const { scope, id, entries, fingerprint, descriptor, estimatedVectorBytes, opfsFingerprint } = generation;
            const request = manifests.get(scope);
            let thrown, previous;
            tx.onabort = tx.onerror = () => reject(thrown || tx.error || Error('独立向量索引保存失败'));
            tx.oncomplete = () => resolve(previous);
            request.onsuccess = () => {
                previous = request.result || null;
                const publish = old => {
                    try {
                        guard();
                        if (expectedUpdatedAt !== undefined && (previous?.updatedAt || 0) !== expectedUpdatedAt) throw Error('索引已更新，请刷新索引清单后重试；本次未覆盖，也未自动重新请求嵌入');
                        generation.updatedAt = Math.max(Date.now(), (previous?.updatedAt || 0) + 1);
                        if (old?.storage === 'opfs') generations.put(cleanupRecord(old));
                        generations.put(generation);
                        manifests.put({ id: scope, entries, fingerprint, descriptor, estimatedVectorBytes,
                            updatedAt: generation.updatedAt, activeGeneration: id,
                            ...(opfsFingerprint !== undefined ? { opfsFingerprint } : {}) });
                    } catch (error) { thrown = error; try { tx.abort(); } catch {} }
                };
                if (!previous?.activeGeneration) { publish(); return; }
                const old = generations.get(previous.activeGeneration);
                old.onsuccess = () => publish(old.result);
            };
        });
    }

    async function commit(scope, index, fingerprint, guard = () => {}, expectedUpdatedAt, descriptor, forceIndexedDB = false) {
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
        if (!forceIndexedDB) {
            try { before = await read(scope, false, { allowMissingOpfs: true }); } catch (error) {
                if (!/结构无效/.test(error?.message || '')) throw error;
            }
        }
        const previousMeta = await getManifest(db, scope);
        const previousVectors = new Map();
        for (const entry of Object.values(before?.index || {})) for (const chunk of entry.chunks || []) previousVectors.set(chunk.key, chunk.vector);
        let written = 0;
        for (const [key, vector] of wanted) if (!previousVectors.has(key) || !equal(previousVectors.get(key), vector)) written++;
        let removed = 0;
        for (const key of previousVectors.keys()) if (!wanted.has(key)) removed++;
        const generation = { id: generationId(), scope, stagingScope: '', entries, fingerprint, descriptor: safeDescriptor || (previousMeta?.descriptor ? { ...previousMeta.descriptor, dimension } : null), estimatedVectorBytes };
        generation.stagingScope = stagingScope(generation.id);
        try {
            let previous, storedInOpfs = false;
            if (!forceIndexedDB && wanted.size && globalThis.UvUVectorOpfsPilot === true &&
                typeof globalThis.navigator?.locks?.request === 'function') {
                storedInOpfs = await withOpfsLock(generation, 'exclusive', async () => {
                    try {
                        if (!await writeOpfsGeneration(db, generation, wanted, dimension, guard)) return false;
                    } catch { guard(); return false; }
                    // Until migrated back, an older reader should see a cache miss, never a current cache with no vectors.
                    generation.opfsFingerprint = fingerprint;
                    generation.fingerprint = '';
                    previous = await publishGeneration(db, generation, () => {
                        guard();
                        if (globalThis.UvUVectorOpfsPilot !== true) throw Error('OPFS 试点已关闭，请重试');
                    }, expectedUpdatedAt);
                    return true;
                });
                if (!storedInOpfs && generation.storage === 'opfs') {
                    await cleanupGeneration(db, generation);
                    // The failed OPFS write and the IndexedDB fallback have distinct lifetimes.
                    generation.id = generationId();
                    generation.stagingScope = stagingScope(generation.id);
                    delete generation.storage;
                    delete generation.opfsFile;
                    delete generation.vectorCount;
                    delete generation.vectorKeys;
                    delete generation.dimension;
                }
            }
            if (!storedInOpfs) {
                const rows = [...wanted.entries()];
                for (let offset = 0; offset < rows.length; offset += STAGE_BATCH_SIZE) {
                    guard();
                    await writeGenerationBatch(db, generation, rows.slice(offset, offset + STAGE_BATCH_SIZE), guard);
                }
                guard();
                previous = await publishGeneration(db, generation, guard, expectedUpdatedAt);
            }
            await cleanupPrevious(db, scope, previous, generation.id);
            return { written, removed, updatedAt: generation.updatedAt };
        } catch (error) {
            await cleanupGeneration(db, generation);
            throw error;
        }
    }

    function listOpfsGenerations(db, pendingCleanup) {
        return new Promise((resolve, reject) => {
            const tx = db.transaction('generations', 'readonly'), rows = [];
            const request = tx.objectStore('generations').openCursor();
            request.onsuccess = () => {
                const cursor = request.result;
                if (!cursor) return;
                const { id, scope, storage, pendingCleanup: pending } = cursor.value;
                if (storage === 'opfs' && Boolean(pending) === pendingCleanup) rows.push({ id, scope });
                cursor.continue();
            };
            tx.oncomplete = () => resolve(rows);
            tx.onabort = tx.onerror = () => reject(tx.error || Error('OPFS 清理记录读取失败'));
        });
    }

    async function retryOpfsCleanup() {
        const db = await open();
        let pending = 0;
        for (const generation of await listOpfsGenerations(db, true)) {
            if (!await cleanupOpfsGeneration(db, generation)) pending++;
        }
        return pending;
    }

    // Close other pilot tabs and run this on the same origin before loading an older build.
    async function restoreToIndexedDB() {
        globalThis.UvUVectorOpfsPilot = false;
        const db = await open();
        let restored = 0;
        for (const generation of await listOpfsGenerations(db, false)) {
            const meta = await getManifest(db, generation.scope);
            if (meta?.activeGeneration !== generation.id) continue;
            const saved = await read(generation.scope);
            if (saved.storage !== 'opfs') continue;
            await commit(generation.scope, saved.index, saved.fingerprint, undefined, saved.updatedAt, saved.descriptor, true);
            restored++;
        }
        if ((await listOpfsGenerations(db, false)).length) throw Error('仍有 OPFS 索引，请关闭其他试点页面后重试');
        return { restored, pendingCleanup: await retryOpfsCleanup() };
    }

    async function listScopes() {
        const db = await open();
        if (typeof globalThis.navigator?.storage?.getDirectory === 'function') void retryOpfsCleanup().catch(() => {});
        return new Promise((resolve, reject) => {
            const tx = db.transaction('manifests', 'readonly'), rows = [];
            const request = tx.objectStore('manifests').openCursor();
            request.onsuccess = () => {
                const cursor = request.result; if (!cursor) return;
                const meta = cursor.value, entries = Array.isArray(meta.entries) ? meta.entries : [];
                rows.push({ id: meta.id, sourceCount: entries.length,
                    chunkCount: entries.reduce((count, entry) => count + (Array.isArray(entry?.chunks) ? entry.chunks.length : 0), 0), updatedAt: meta.updatedAt || 0,
                    descriptor: meta.descriptor || null, estimatedVectorBytes: meta.estimatedVectorBytes ?? null, fingerprint: (meta.opfsFingerprint ?? meta.fingerprint) || '' });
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
            const opfsGenerations = [];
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
                    if (generation.storage === 'opfs') {
                        opfsGenerations.push(generation);
                        if (!generation.pendingCleanup) cursor.update(cleanupRecord(generation));
                    } else {
                        removeCursor(chunks, generation.stagingScope);
                        cursor.delete();
                    }
                    cursor.continue();
                };
            };
            request.onerror = () => { thrown = request.error || Error('独立向量索引清理失败'); try { tx.abort(); } catch {} };
            tx.oncomplete = async () => { for (const generation of opfsGenerations) await cleanupOpfsGeneration(db, generation); resolve(); };
            tx.onabort = tx.onerror = () => reject(thrown || tx.error || Error('索引清理失败'));
        });
    }
    return Object.freeze({ read, commit, listScopes, removeScope, retryOpfsCleanup, restoreToIndexedDB });
})();
