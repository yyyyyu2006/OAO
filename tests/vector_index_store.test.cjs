const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');
const { IDBObjectStore } = require('fake-indexeddb');
function fixture(indexedDB = new IDBFactory(), opfs, pilotEnabled = Boolean(opfs)) {
    const c = vm.createContext({ indexedDB, IDBKeyRange, console, setTimeout, clearTimeout, structuredClone,
        ...(opfs ? { navigator: { storage: opfs.storage, locks: opfs.locks }, UvUVectorOpfsPilot: pilotEnabled } : {}) });
    const file = path.join(__dirname, '../js/modules/vector_index_store.js');
    if (fs.existsSync(file)) vm.runInContext(fs.readFileSync(file, 'utf8'), c);
    return c;
}
const index = (value = 1) => ({ source: { version: 2, chunks: [{ key: 'hash', start: 0, end: 10, vector: [value, 0] }] } });
function fakeOpfs({ failWrite = false, beforeRead, beforeRemove } = {}) {
    const files = new Map(), pendingLocks = new Map();
    const locks = {
        request(key, options, task) {
            const pending = (pendingLocks.get(key) || Promise.resolve()).then(task);
            pendingLocks.set(key, pending.catch(() => {}));
            return pending;
        }
    };
    return {
        files, locks,
        storage: { async getDirectory() { return { async getDirectoryHandle() { return {
            async getFileHandle(name, options = {}) {
                if (!files.has(name) && !options.create) throw Error('file missing');
                if (!files.has(name)) files.set(name, new Uint8Array());
                return {
                    async createWritable() {
                        let content = new Uint8Array();
                        return {
                            async write(value) {
                                if (failWrite) throw Error('OPFS quota');
                                const data = value instanceof ArrayBuffer ? new Uint8Array(value) : new Uint8Array(value.data);
                                const position = value instanceof ArrayBuffer ? content.length : value.position;
                                const next = new Uint8Array(Math.max(content.length, position + data.length));
                                next.set(content); next.set(data, position); content = next;
                            },
                            async truncate(size) { const next = new Uint8Array(size); next.set(content.subarray(0, size)); content = next; },
                            async close() { files.set(name, content); }
                        };
                    },
                    async getFile() {
                        await beforeRead?.();
                        const content = files.get(name);
                        if (!content) throw Error('file missing');
                        return new Blob([content]);
                    }
                };
            },
            async removeEntry(name) { await beforeRemove?.(name); files.delete(name); }
        }; } }; } }
    };
}
test('manifest records processing versions and estimated vector bytes without copying configuration secrets', async () => {
    const store = fixture().VectorIndexStore;
    await store.commit('scope', index(), 'sources', undefined, 0, { model: 'fixed', cleanerVersion: '2', chunkerVersion: '2', taskMode: 'retrieval', key: 'PRIVATE', url: 'PRIVATE' });
    const saved = await store.read('scope'), row = (await store.listScopes())[0];
    assert.equal(saved.descriptor.model, 'fixed'); assert.equal(saved.descriptor.dimension, 2);
    assert.equal(row.estimatedVectorBytes, 16); assert.equal(JSON.stringify(row).includes('PRIVATE'), false);
    const mixed = index(); mixed.source.chunks.push({ key: 'mixed', start: 10, end: 20, vector: [1, 0, 0] });
    await assert.rejects(store.commit('scope', mixed, 'bad'), /维度/);
    assert.equal((await store.read('scope')).fingerprint, 'sources');
});

test('OPFS-backed vector generations round-trip and scope deletion removes their files', async () => {
    const opfs = fakeOpfs(), store = fixture(new IDBFactory(), opfs).VectorIndexStore;
    const input = { source: { version: 2, chunks: [
        { key: 'one', start: 0, end: 10, vector: [0.25, -0.75] },
        { key: 'two', start: 10, end: 20, vector: [0.5, 1] }
    ] }, duplicateSource: { version: 2, chunks: [
        { key: 'one', start: 20, end: 30, vector: [0.25, -0.75] }
    ] } };
    const committed = await store.commit('opfs-scope', input, 'fingerprint');
    const loaded = await store.read('opfs-scope');
    assert.deepEqual(JSON.parse(JSON.stringify(loaded.index)), input);
    assert.equal(opfs.files.size, 1);
    assert.equal((await store.listScopes())[0].chunkCount, 3);
    await store.removeScope('opfs-scope', committed.updatedAt);
    assert.equal(opfs.files.size, 0);
});

test('an existing IndexedDB generation is readable and replaced by OPFS on the next successful build', async () => {
    const factory = new IDBFactory(), legacyStore = fixture(factory).VectorIndexStore, opfs = fakeOpfs();
    await legacyStore.commit('legacy-scope', index(1), 'legacy');
    const store = fixture(factory, opfs).VectorIndexStore;
    await store.commit('legacy-scope', index(4), 'rebuilt');
    assert.equal((await store.read('legacy-scope')).index.source.chunks[0].vector[0], 4);
    assert.equal((await store.read('legacy-scope')).fingerprint, 'rebuilt');
    assert.equal(opfs.files.size, 1);
});

test('storing an independent index uses IndexedDB by default even on a browser with OPFS', async () => {
    const opfs = fakeOpfs(), store = fixture(new IDBFactory(), opfs, false).VectorIndexStore;
    await store.commit('default', index(2), 'idb');
    assert.equal((await store.read('default')).index.source.chunks[0].vector[0], 2);
    assert.equal(opfs.files.size, 0);
});

test('missing OPFS cache preserves the revision for a confirmed rebuild back to IndexedDB', async () => {
    const opfs = fakeOpfs(), context = fixture(new IDBFactory(), opfs);
    const store = context.VectorIndexStore;
    const committed = await store.commit('missing-opfs-scope', index(), 'cached');
    opfs.files.clear();
    await assert.rejects(store.read('missing-opfs-scope'), /OPFS.*缓存缺失/);
    const missing = await store.read('missing-opfs-scope', false, { allowMissingOpfs: true });
    assert.equal(missing.updatedAt, committed.updatedAt);
    assert.equal(missing.fingerprint, '');
    assert.deepEqual(Object.keys(missing.index), []);
    context.UvUVectorOpfsPilot = false;
    await store.commit('missing-opfs-scope', index(5), 'recovered', undefined, missing.updatedAt);
    assert.equal((await store.read('missing-opfs-scope')).index.source.chunks[0].vector[0], 5);
    assert.equal(opfs.files.size, 0);
});

test('scope removal waits for an in-flight OPFS read before removing its generation file', async () => {
    let onReading, resumeRead;
    const reading = new Promise(resolve => { onReading = resolve; });
    const resume = new Promise(resolve => { resumeRead = resolve; });
    const opfs = fakeOpfs({ beforeRead: () => { onReading(); return resume; } });
    const factory = new IDBFactory();
    const writer = fixture(factory, opfs).VectorIndexStore, reader = fixture(factory, opfs).VectorIndexStore;
    const committed = await writer.commit('active-read-scope', index(7), 'read');
    const pendingRead = reader.read('active-read-scope');
    await reading;
    const pendingRemoval = writer.removeScope('active-read-scope', committed.updatedAt);
    assert.equal(opfs.files.size, 1);
    resumeRead();
    const loaded = await pendingRead;
    await pendingRemoval;
    assert.equal(loaded.index.source.chunks[0].vector[0], 7);
    assert.equal(opfs.files.size, 0);
});

test('OPFS write failure falls back to the existing IndexedDB generation path', async () => {
    const opfs = fakeOpfs({ failWrite: true }), store = fixture(new IDBFactory(), opfs).VectorIndexStore;
    await store.commit('fallback-scope', index(3), 'fallback');
    const loaded = await store.read('fallback-scope');
    assert.equal(loaded.fingerprint, 'fallback');
    assert.equal(loaded.index.source.chunks[0].vector[0], 3);
    assert.equal(opfs.files.size, 0);
});

test('retired OPFS files remain retryable after a rebuild and a new page only removes retired generations', async () => {
    let deny = true;
    const opfs = fakeOpfs({ beforeRemove() { if (deny) throw new DOMException('denied', 'NotAllowedError'); } });
    const factory = new IDBFactory(), store = fixture(factory, opfs).VectorIndexStore;
    await store.commit('scope', index(1), 'old');
    await store.commit('scope', index(2), 'new');
    assert.equal(opfs.files.size, 2);
    assert.equal(await store.retryOpfsCleanup(), 1);
    deny = false;
    const reopened = fixture(factory, opfs, false).VectorIndexStore;
    assert.equal(await reopened.retryOpfsCleanup(), 0);
    assert.equal(opfs.files.size, 1);
    assert.equal((await reopened.read('scope')).index.source.chunks[0].vector[0], 2);
    assert.equal(await reopened.retryOpfsCleanup(), 0);
});

test('rollback preserves OPFS when IndexedDB runs out of quota and can be retried without re-embedding', async () => {
    const opfs = fakeOpfs(), context = fixture(new IDBFactory(), opfs);
    const store = context.VectorIndexStore;
    const committed = await store.commit('scope', index(9), 'before', undefined, 0, { model: 'test-model' });
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
        if (this.name === 'chunks') throw new DOMException('IndexedDB quota', 'QuotaExceededError');
        return put.apply(this, args);
    };
    try { await assert.rejects(store.restoreToIndexedDB(), /quota/); }
    finally { IDBObjectStore.prototype.put = put; }
    const before = await store.read('scope');
    assert.equal(before.updatedAt, committed.updatedAt);
    assert.equal(before.storage, 'opfs');
    assert.equal(opfs.files.size, 1);
    assert.deepEqual({ ...await store.restoreToIndexedDB() }, { restored: 1, pendingCleanup: 0 });
    const after = await store.read('scope');
    assert.equal(after.fingerprint, before.fingerprint);
    assert.equal(after.descriptor.model, 'test-model');
    assert.equal(after.index.source.chunks[0].vector[0], 9);
    assert.ok(after.updatedAt > before.updatedAt);
    assert.equal(opfs.files.size, 0);
    assert.deepEqual({ ...await store.restoreToIndexedDB() }, { restored: 0, pendingCleanup: 0 });
});

test('stale builders in separate pages cannot replace a newer committed scope, including first creation', async () => {
    const factory = new IDBFactory(), first = fixture(factory).VectorIndexStore, second = fixture(factory).VectorIndexStore;
    for (const seed of [false, true]) {
        const scope = 'concurrent-' + seed;
        if (seed) await first.commit(scope, index(), 'seed');
        const before = await first.read(scope), peerBefore = await second.read(scope);
        assert.equal(before.updatedAt, peerBefore.updatedAt);
        await first.commit(scope, index(2), 'latest', undefined, before.updatedAt);
        await assert.rejects(second.commit(scope, index(3), 'stale', undefined, peerBefore.updatedAt), /索引已更新/);
        const saved = await second.read(scope);
        assert.equal(saved.fingerprint, 'latest'); assert.equal(saved.index.source.chunks[0].vector[0], 2);
        await second.commit(scope, index(4), 'retry', undefined, saved.updatedAt);
        assert.equal((await first.read(scope)).index.source.chunks[0].vector[0], 4);
    }
});

test('malformed cache manifests reject promptly without deleting sources or other scopes', async () => {
    for (const entries of [{}, [null], [{ id: 'source' }], [{ id: 'source', chunks: [{ key: 'hash', start: -1, end: 10 }] }]]) {
        const factory = new IDBFactory(), store = fixture(factory).VectorIndexStore;
        await store.commit('scope', index(), 'before'); await store.commit('other', index(2), 'other');
        const database = await new Promise((resolve, reject) => { const r = factory.open('uvu-vector-index-v1'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
        await new Promise((resolve, reject) => { const tx = database.transaction('manifests', 'readwrite'); tx.objectStore('manifests').put({ id: 'scope', entries, fingerprint: 'bad', updatedAt: 1 }); tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
        await assert.rejects(store.read('scope'), /索引.*(结构|格式)/);
        assert.equal((await store.read('other')).fingerprint, 'other');
        assert.equal((await store.listScopes()).length, 2);
        database.close();
    }
});

test('scope inventory contains only cache metadata and deletion is isolated and revision guarded', async () => {
    const store = fixture().VectorIndexStore;
    await store.commit('old', index(), 'before'); await store.commit('active', index(2), 'other');
    const rows = await store.listScopes();
    assert.equal(rows.length, 2);
    const old = rows.find(row => row.id === 'old');
    assert.equal(old.chunkCount, 1); assert.equal(old.sourceCount, 1);
    assert.equal('entries' in old, false); assert.equal('index' in old, false);
    await assert.rejects(store.removeScope('old', old.updatedAt - 1), /更新/);
    assert.equal((await store.read('old')).fingerprint, 'before');
    await store.removeScope('old', old.updatedAt);
    assert.deepEqual(Object.keys((await store.read('old')).index), []);
    assert.equal((await store.read('active')).index.source.chunks[0].vector[0], 2);
    assert.deepEqual(Array.from(await store.listScopes(), row => row.id), ['active']);
    const activeBefore = (await store.listScopes())[0];
    await store.commit('active', index(3), 'revised');
    await assert.rejects(store.removeScope('active', activeBefore.updatedAt), /更新/);
});

test('late index connections close after timeout or blocked opening', async () => {
    for (const blocked of [false, true]) {
        const requests = [], timers = [];
        const c = vm.createContext({
            indexedDB: { open() { const request = {}; requests.push(request); return request; } },
            setTimeout(fn) { timers.push(fn); return timers.length; }, clearTimeout() {}
        });
        vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/modules/vector_index_store.js'), 'utf8'), c);
        const pending = c.VectorIndexStore.read('scope');
        const rejected = assert.rejects(pending, blocked ? /旧页面/ : /超时/);
        if (blocked) requests[0].onblocked(); else timers[0]();
        await rejected;
        let closed = 0;
        requests[0].result = { close() { closed++; } };
        requests[0].onsuccess();
        assert.equal(closed, 1, 'a connection arriving after rejection must close');
        const retry = c.VectorIndexStore.read('scope');
        const retryRejected = assert.rejects(retry, /超时/);
        assert.equal(requests.length, 2, 'rejected connection may be retried');
        timers[1](); await retryRejected;
    }
});
test('separate index persists only changed chunks and isolates archive/model scope', async () => {
    const c = fixture(); const store = c.VectorIndexStore;
    assert.ok(store, 'independent index store exists');
    assert.equal((await store.commit('character:c:a:model1', index(), 'sources')).written, 1);
    assert.equal((await store.commit('character:c:a:model1', index(), 'sources')).written, 0);
    assert.equal((await store.commit('character:c:a:model1', index(2), 'sources')).written, 1);
    assert.deepEqual(JSON.parse(JSON.stringify((await store.read('character:c:a:model1')).index)), index(2));
    assert.deepEqual(Object.keys((await store.read('character:c:b:model1')).index), []);
    assert.deepEqual(Object.keys((await store.read('character:c:a:model2')).index), []);
    await store.commit('character:c:a:model1', {}, 'changed');
    assert.deepEqual(Object.keys((await store.read('character:c:a:model1')).index), []);
});
test('invalid/aborted incremental update preserves previous committed index', async () => {
    const c = fixture(), store = c.VectorIndexStore; assert.ok(store);
    await store.commit('scope', index(), 'before');
    await assert.rejects(store.commit('scope', index(NaN), 'invalid'), /向量|index/i);
    await assert.rejects(store.commit('scope', index(2), 'switched', () => { throw Error('archive changed'); }), /archive changed/);
    const saved = await store.read('scope');
    assert.equal(saved.fingerprint, 'before'); assert.equal(saved.index.source.chunks[0].vector[0], 1);
});

test('quota failure after one chunk write aborts all incremental changes', async () => {
    const c = fixture(), store = c.VectorIndexStore; await store.commit('scope', index(), 'before');
    const put = IDBObjectStore.prototype.put; let writes = 0;
    IDBObjectStore.prototype.put = function (...args) {
        if (this.name === 'chunks' && ++writes === 2) throw Object.assign(Error('quota'), { name: 'QuotaExceededError' });
        return put.apply(this, args);
    };
    try {
        const next = index(3); next.source.chunks.push({ key: 'new', start: 10, end: 20, vector: [2, 1] });
        await assert.rejects(store.commit('scope', next, 'failed'), /quota/);
    } finally { IDBObjectStore.prototype.put = put; }
    const saved = await store.read('scope'); assert.equal(saved.fingerprint, 'before'); assert.equal(saved.index.source.chunks.length, 1); assert.equal(saved.index.source.chunks[0].vector[0], 1);
});

test('source guard failure during a later staging batch keeps the old generation readable and cleans the staged rows', async () => {
    const factory = new IDBFactory(), c = fixture(factory), store = c.VectorIndexStore;
    await store.commit('scope', index(), 'before');
    const large = { source: { version: 2, chunks: Array.from({ length: 130 }, (_, i) => ({ key: `k-${i}`, start: i, end: i + 1, vector: [1, i + 1] })) } };
    let calls = 0;
    await assert.rejects(store.commit('scope', large, 'staged-failure', () => {
        calls++;
        if (calls >= 5) throw Error('来源已变化');
    }), /来源已变化/);
    const saved = await store.read('scope');
    assert.equal(saved.fingerprint, 'before');
    assert.equal(saved.index.source.chunks[0].key, 'hash');
    const database = await new Promise((resolve, reject) => { const r = factory.open('uvu-vector-index-v1'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    const activeScope = await new Promise((resolve, reject) => {
        const tx = database.transaction(['manifests', 'generations'], 'readonly'), manifestRequest = tx.objectStore('manifests').get('scope');
        manifestRequest.onsuccess = () => {
            const generationRequest = tx.objectStore('generations').get(manifestRequest.result.activeGeneration);
            generationRequest.onsuccess = () => resolve(generationRequest.result.stagingScope);
            generationRequest.onerror = () => reject(generationRequest.error);
        };
        manifestRequest.onerror = () => reject(manifestRequest.error);
    });
    await new Promise((resolve, reject) => {
        const tx = database.transaction('chunks', 'readonly'), request = tx.objectStore('chunks').index('scope').openCursor();
        let staged = 0;
        request.onsuccess = () => { const cursor = request.result; if (!cursor) return resolve(staged); if (String(cursor.value.scope).startsWith('__uvu_vector_generation__') && cursor.value.scope !== activeScope) staged++; cursor.continue(); };
        request.onerror = () => reject(request.error);
    }).then(staged => assert.equal(staged, 0));
    database.close();
});

test('manifest pointer failure leaves the previous generation active', async () => {
    const c = fixture(), store = c.VectorIndexStore;
    await store.commit('scope', index(), 'before');
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
        if (this.name === 'manifests') throw Error('manifest write failed');
        return put.apply(this, args);
    };
    try { await assert.rejects(store.commit('scope', index(2), 'failed'), /manifest write failed/); }
    finally { IDBObjectStore.prototype.put = put; }
    const saved = await store.read('scope');
    assert.equal(saved.fingerprint, 'before');
    assert.equal(saved.index.source.chunks[0].vector[0], 1);
});

test('two pages building from one revision publish only one generation and preserve the winner', async () => {
    const factory = new IDBFactory(), first = fixture(factory).VectorIndexStore, second = fixture(factory).VectorIndexStore;
    await first.commit('scope', index(), 'before');
    const revision = (await first.read('scope')).updatedAt;
    const results = await Promise.allSettled([
        first.commit('scope', index(2), 'page-one', undefined, revision),
        second.commit('scope', index(3), 'page-two', undefined, revision)
    ]);
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(results.filter(result => result.status === 'rejected').length, 1);
    const saved = await first.read('scope');
    assert.ok(['page-one', 'page-two'].includes(saved.fingerprint));
    assert.equal(saved.index.source.chunks[0].vector[0], saved.fingerprint === 'page-one' ? 2 : 3);
    const database = await new Promise((resolve, reject) => { const r = factory.open('uvu-vector-index-v1'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    await new Promise((resolve, reject) => {
        const tx = database.transaction(['manifests', 'generations'], 'readonly'), manifestRequest = tx.objectStore('manifests').get('scope');
        manifestRequest.onsuccess = () => {
            const activeId = manifestRequest.result.activeGeneration, request = tx.objectStore('generations').index('scope').openCursor('scope');
            let activeCount = 0;
            request.onsuccess = () => { const cursor = request.result; if (!cursor) return resolve(activeCount); if (cursor.value.id === activeId) activeCount++; cursor.continue(); };
            request.onerror = () => reject(request.error);
        };
        manifestRequest.onerror = () => reject(manifestRequest.error);
    }).then(activeCount => assert.equal(activeCount, 1));
    database.close();
});
