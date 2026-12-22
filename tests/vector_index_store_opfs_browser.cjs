const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { chromium } = require('./helpers/browser_runtime.cjs').playwright();
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'js/modules/vector_index_store.js'));
const legacyFile = process.env.UVU_VECTOR_INDEX_LEGACY_SOURCE;
const server = http.createServer((req, res) => {
    if (req.url === '/vector_index_store.js') {
        res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' });
        res.end(source);
        return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><meta charset="utf-8"><title>Vector index storage test</title>');
});

(async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const browser = await chromium.launch({ headless: true, executablePath: require('./helpers/browser_runtime.cjs').browserPath() });
    try {
        const context = await browser.newContext();
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(`http://127.0.0.1:${server.address().port}/`);
        await page.addScriptTag({ url: '/vector_index_store.js' });
        const scope = 'opfs-browser-' + require('node:crypto').randomUUID();
        const result = await page.evaluate(async scope => {
            if (typeof navigator.storage?.getDirectory !== 'function') throw Error('Chromium OPFS is unavailable');
            globalThis.UvUVectorOpfsPilot = true;
            const index = {
                source: { version: 2, chunks: [
                    { key: 'same', start: 0, end: 8, vector: [0.25, -0.75, 1] },
                    { key: 'next', start: 8, end: 16, vector: [0.5, 0.125, -1] }
                ] },
                duplicate: { version: 2, chunks: [
                    { key: 'same', start: 16, end: 24, vector: [0.25, -0.75, 1] }
                ] }
            };
            const committed = await VectorIndexStore.commit(scope, index, 'browser-fingerprint');
            const opened = await new Promise((resolve, reject) => {
                const request = indexedDB.open('uvu-vector-index-v1');
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
            const generation = await new Promise((resolve, reject) => {
                const tx = opened.transaction('generations', 'readonly');
                const request = tx.objectStore('generations').index('scope').get(scope);
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
            opened.close();
            if (generation?.storage !== 'opfs') throw Error('The committed vector generation did not use OPFS');
            const loaded = await VectorIndexStore.read(scope, true);
            const roundTrip = JSON.stringify(loaded.index) === JSON.stringify(index);
            return { roundTrip, inspectCount: loaded.inventory.length, revision: committed.updatedAt, fileName: generation.opfsFile,
                legacyFingerprint: generation.fingerprint };
        }, scope);
        assert.equal(result.legacyFingerprint, '');
        const legacy = legacyFile && await context.newPage();
        if (legacy) {
            await legacy.goto(page.url());
            await legacy.addScriptTag({ path: legacyFile });
            const miss = await legacy.evaluate(async scope => {
                const saved = await VectorIndexStore.read(scope);
                return { fingerprint: saved.fingerprint, size: Object.keys(saved.index).length };
            }, scope);
            assert.deepEqual(miss, { fingerprint: '', size: 0 });
        }
        await page.reload();
        await page.addScriptTag({ url: '/vector_index_store.js' });
        const afterReload = await page.evaluate(async ({ scope, revision, fileName }) => {
            const loaded = await VectorIndexStore.read(scope);
            const rollbackScope = scope + '-rollback';
            globalThis.UvUVectorOpfsPilot = true;
            const rollbackCommit = await VectorIndexStore.commit(rollbackScope, loaded.index, loaded.fingerprint, undefined, 0, { model: 'browser-model' });
            const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle('uvu-vector-index-v1');
            const exists = name => directory.getFileHandle(name).then(() => true, error => {
                if (error.name !== 'NotFoundError') throw error;
                return false;
            });
            const removeEntry = FileSystemDirectoryHandle.prototype.removeEntry;
            FileSystemDirectoryHandle.prototype.removeEntry = async function (name, ...args) {
                if (name === fileName) throw new DOMException('Test deletion denied', 'NotAllowedError');
                return removeEntry.call(this, name, ...args);
            };
            try {
                await VectorIndexStore.removeScope(scope, revision);
                if (!await exists(fileName)) throw Error('The first deletion did not exercise the failure');
                if (Object.keys((await VectorIndexStore.read(scope)).index).length) throw Error('Deleted scope remains readable');
            } finally { FileSystemDirectoryHandle.prototype.removeEntry = removeEntry; }
            await VectorIndexStore.removeScope(scope, revision);
            const fileRemoved = !await exists(fileName);
            const migrated = await VectorIndexStore.restoreToIndexedDB();
            const saved = await VectorIndexStore.read(rollbackScope);
            return { value: loaded.index.duplicate.chunks[0].vector[2], remainingScopes: (await VectorIndexStore.listScopes()).length,
                fileRemoved, migrated, revisionAdvanced: saved.updatedAt > rollbackCommit.updatedAt, rollbackScope };
        }, { scope, revision: result.revision, fileName: result.fileName });
        assert.equal(result.roundTrip, true);
        assert.equal(result.inspectCount, 2);
        assert.equal(afterReload.value, 1);
        assert.equal(afterReload.remainingScopes, 1);
        assert.equal(afterReload.fileRemoved, true);
        assert.deepEqual(afterReload.migrated, { restored: 1, pendingCleanup: 0 });
        assert.equal(afterReload.revisionAdvanced, true);
        if (legacy) {
            const restored = await legacy.evaluate(async scope => {
                const saved = await VectorIndexStore.read(scope);
                return { value: saved.index.duplicate.chunks[0].vector[2], fingerprint: saved.fingerprint, model: saved.descriptor.model };
            }, afterReload.rollbackScope);
            assert.deepEqual(restored, { value: 1, fingerprint: 'browser-fingerprint', model: 'browser-model' });
        }
        assert.deepEqual(errors, []);
        console.log(`PASS Chromium OPFS round-trip, refresh, denied deletion retry, and migration${legacy ? ' with the previous release reader' : ''}`);
    } finally {
        await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
