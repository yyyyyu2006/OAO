const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('js/modules/visual_memory_storage.js', 'utf8');
const memorySource = fs.readFileSync('js/modules/visual_memory.js', 'utf8');

function loadStorage(overrides = {}) {
    const context = vm.createContext({
        TextEncoder,
        Uint8Array,
        ArrayBuffer,
        Blob,
        btoa,
        console,
        ...overrides
    });
    vm.runInContext(source, context);
    return context.UvUVisualMemoryStorage;
}

test('pure JavaScript SHA-256 matches the standard empty and abc digests', async () => {
    const storage = loadStorage();
    assert.equal(await storage.sha256(new Uint8Array()), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    assert.equal(await storage.sha256(new TextEncoder().encode('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('Web Crypto and fallback return identical original-byte hashes', async () => {
    const bytes = new TextEncoder().encode('same original bytes');
    const fallback = loadStorage();
    const webCrypto = loadStorage({ crypto: require('node:crypto').webcrypto });
    assert.equal(await webCrypto.sha256(bytes), await fallback.sha256(bytes));
});

test('backup export omits original blobs unless explicitly requested', async () => {
    const storage = loadStorage();
    const media = [{ mediaId: 'm1', sha256: 'a'.repeat(64), mime: 'image/jpeg', description: 'red cup', ocrText: 'tea', originalBlob: new Blob(['image']) }];
    const shares = [{ shareId: 's1', mediaId: 'm1', chatId: 'c1', archiveId: 'a1', messageId: 'msg1' }];
    const referenceAlbum = [{ refId: 'r1', ownerKey: 'persona:p1', sha256: 'b'.repeat(64), mime: 'image/jpeg', tags: ['正面照'], note: '短发', enabled: true, createdAt: 1, originalBlob: new Blob(['portrait']), thumbnail: new Blob(['thumb']) }];
    const metadataBackup = await storage.makeBackup(media, shares, false, referenceAlbum);
    const fullBackup = await storage.makeBackup(media, shares, true, referenceAlbum);
    assert.equal(metadataBackup.media[0].originalData, undefined);
    assert.equal(metadataBackup.media[0].thumbnailData, undefined);
    assert.equal(metadataBackup.media[0].sha256, 'a'.repeat(64));
    assert.equal(metadataBackup.referenceAlbum.items[0].originalData, undefined);
    assert.equal(metadataBackup.referenceAlbum.items[0].thumbnailData, undefined);
    assert.equal(metadataBackup.referenceAlbum.items[0].note, '短发');
    assert.equal(fullBackup.media[0].originalData, 'data:application/octet-stream;base64,aW1hZ2U=');
    assert.equal(fullBackup.referenceAlbum.items[0].originalData, 'data:application/octet-stream;base64,cG9ydHJhaXQ=');
    assert.equal(fullBackup.referenceAlbum.items[0].thumbnailData, 'data:application/octet-stream;base64,dGh1bWI=');
});

function createTable(keyPath) {
    const rows = new Map();
    return {
        rows,
        filter(predicate) {
            return {
                async each(callback) { for (const row of rows.values()) if (predicate(row)) callback(row); },
                async toArray() { return [...rows.values()].filter(predicate).map(row => structuredClone(row)); }
            };
        },
        async get(key) { return rows.get(key) || null; },
        async bulkGet(keys) { return keys.map(key => rows.get(key)); },
        async delete(key) { rows.delete(key); },
        async bulkDelete(keys) { keys.forEach(key => rows.delete(key)); },
        toCollection() { return { primaryKeys: async () => [...rows.keys()] }; },
        async add(value) { rows.set(value[keyPath], structuredClone(value)); },
        async put(value) { rows.set(value[keyPath], structuredClone(value)); },
        async bulkPut(values) { values.forEach(value => rows.set(value[keyPath], structuredClone(value))); },
        async update(key, changes) {
            const value = rows.get(key);
            if (value) rows.set(key, { ...value, ...changes });
        },
        async clear() { rows.clear(); },
        async toArray() { return [...rows.values()].map(value => structuredClone(value)); },
        where(index) {
            return {
                equals(value) {
                    const match = row => index === '[chatId+archiveId]'
                        ? row.chatId === value[0] && row.archiveId === value[1]
                        : row[index] === value;
                    const query = predicate => ({
                        filter: extra => query(row => predicate(row) && extra(row)),
                        count: async () => [...rows.values()].filter(predicate).length,
                        async toArray() { return [...rows.values()].filter(predicate).map(value => structuredClone(value)); },
                        async delete() {
                            for (const [key, row] of rows) if (predicate(row)) rows.delete(key);
                        }
                    });
                    return query(match);
                }
            };
        }
    };
}

function loadMemory({ enabled = true, secondary, responseText = '{"description":"蓝色杯子","ocrText":"早安"}', fetchResponse } = {}) {
    const visualMedia = createTable('mediaId');
    const visualShares = createTable('shareId');
    const visualReferenceAlbum = createTable('refId');
    let requestCount = 0;
    class MockFileReader {
        readAsDataURL(blob) {
            blob.arrayBuffer().then(buffer => {
                this.result = `data:${blob.type};base64,${Buffer.from(buffer).toString('base64')}`;
                this.onload();
            }, error => { this.error = error; this.onerror(); });
        }
    }
    const apiSettings = {
        visualMemoryEnabled: enabled,
        secondary: secondary === undefined ? { enabled: true, url: 'https://api.example/v1', key: 'test', model: 'vision', provider: 'newapi' } : secondary
    };
    const retrievalChanges = [];
    const context = vm.createContext({
        TextEncoder, Uint8Array, ArrayBuffer, Blob, FileReader: MockFileReader, AbortController, Date, Math, JSON, Map, Set, Promise,
        setTimeout, clearTimeout, btoa, atob, console, crypto: require('node:crypto').webcrypto,
        db: { apiSettings },
        UvUVisualMemoryRetrieval: { onSourceChanged(change) { retrievalChanges.push(change); return Promise.resolve(); } },
        showToast() {},
        buildChatApiRequest(config, messages) {
            return { requestBody: { model: config.model, messages }, headers: {}, endpoint: config.url };
        },
        async fetchAiResponse() { requestCount++; return fetchResponse ? fetchResponse(requestCount) : responseText; },
        dexieDB: {
            visualMedia, visualShares, visualReferenceAlbum,
            async transaction(_mode, _tables, callback) { return callback(); }
        }
    });
    vm.runInContext(source, context);
    vm.runInContext(memorySource, context);
    return { context, visualMedia, visualShares, visualReferenceAlbum, retrievalChanges, requestCount: () => requestCount };
}

test('disabled visual memory never stores a share or calls the secondary API', async () => {
    const app = loadMemory({ enabled: false });
    const result = await app.context.UvUVisualMemory.saveImageShare({
        chat: { id: 'char-1', activeArchiveId: 'archive-1' }, chatType: 'private', message: { id: 'image-1' },
        originalFile: new Blob(['original'], { type: 'image/png' }), thumbnailDataUrl: 'data:image/png;base64,dGh1bWI='
    });
    assert.equal(result, null);
    assert.equal(app.visualMedia.rows.size, 0);
    assert.equal(app.visualShares.rows.size, 0);
    assert.equal(app.requestCount(), 0);
});

test('same original bytes reuse one media analysis but create independent shares', async () => {
    const app = loadMemory();
    const save = originalFile => app.context.UvUVisualMemory.saveImageShare({
        chat: { id: 'char-1', activeArchiveId: 'archive-1' }, chatType: 'private', message: { id: `image-${app.visualShares.rows.size}` },
        originalFile, thumbnailDataUrl: `data:image/png;base64,${app.visualShares.rows.size ? 'cHJldmlldzI=' : 'cHJldmlldzE='}`
    });
    await save(new Blob(['same source bytes'], { type: 'image/png' }));
    await save(new Blob(['same source bytes'], { type: 'image/png' }));
    const media = [...app.visualMedia.rows.values()];
    const shares = [...app.visualShares.rows.values()];
    assert.equal(media.length, 1);
    assert.equal(media[0].description, '蓝色杯子');
    assert.equal(app.requestCount(), 1);
    assert.equal(shares.length, 2);
    assert.notEqual(shares[0].shareId, shares[1].shareId);
    assert.equal(shares[0].nearbyContext.length, 0);
    assert.equal(shares[1].nearbyContext.length, 0);
    assert.deepEqual(app.retrievalChanges.filter(change => change.kind === 'media-ready').map(change => change.mediaId), [media[0].mediaId]);
});

test('follow-up messages attach within one archive and edits invalidate the linked context', async () => {
    const app = loadMemory();
    await app.context.UvUVisualMemory.saveImageShare({
        chat: { id: 'char-1', activeArchiveId: 'archive-1' }, chatType: 'private', message: { id: 'image-1' },
        originalFile: new Blob(['picture'], { type: 'image/png' }), thumbnailDataUrl: 'data:image/png;base64,cGlj'
    });
    const imageMessage = { id: 'image-1', role: 'user', parts: [{ type: 'image' }] };
    const followUps = [1, 2, 3].map(index => ({ id: `text-${index}`, role: 'user', content: `follow up ${index}` }));
    let chat = { id: 'char-1', activeArchiveId: 'archive-1', history: [imageMessage, ...followUps] };
    await app.context.UvUVisualMemory.onMessagesCommitted({ chat, type: 'private', archiveId: 'archive-1', before: [imageMessage] });
    let share = [...app.visualShares.rows.values()][0];
    assert.deepEqual(Array.from(share.followUpMessageIds), ['text-1', 'text-2', 'text-3']);
    assert.equal(share.followUpRevision, 3);
    assert.ok(app.retrievalChanges.some(change => change.kind === 'share-changed' && change.archiveId === 'archive-1'));

    const before = chat.history.slice();
    const previous = { ...followUps[1] };
    followUps[1].content = 'edited follow up';
    await app.context.UvUVisualMemory.onMessagesCommitted({ chat, type: 'private', archiveId: 'archive-1', before,
        messages: [{ message: followUps[1], before: previous }] });
    share = [...app.visualShares.rows.values()][0];
    assert.equal(share.followUpInvalidated, true);

    await app.context.UvUVisualMemory.saveImageShare({
        chat: { id: 'char-1', activeArchiveId: 'archive-2' }, chatType: 'private', message: { id: 'image-2' },
        originalFile: new Blob(['second picture'], { type: 'image/png' }), thumbnailDataUrl: 'data:image/png;base64,cGljMg=='
    });
    await app.context.UvUVisualMemory.invalidateArchive('char-1', 'archive-2');
    const branchMessage = { id: 'branch-follow-up', role: 'user', content: 'other window' };
    const branchChat = { id: 'char-1', activeArchiveId: 'archive-2', history: [branchMessage] };
    await app.context.UvUVisualMemory.onMessagesCommitted({ chat: branchChat, type: 'private', archiveId: 'archive-2', before: [] });
    const branchShare = [...app.visualShares.rows.values()].find(item => item.messageId === 'image-2');
    assert.equal(branchShare.followUpInvalidated, true);
    assert.deepEqual(Array.from(branchShare.followUpMessageIds), []);
});

test('follow-ups attach to the closest preceding image and concurrent commits preserve both links', async () => {
    const app = loadMemory();
    const visual = app.context.UvUVisualMemory;
    const images = [1, 2].map(id => ({ id: 'image-' + id, role: 'user', parts: [{ type: 'image' }] }));
    const chat = { id: 'char-1', activeArchiveId: 'archive-1', history: [...images] };
    for (const image of images) {
        await visual.saveImageShare({ chat, chatType: 'private', message: image,
            originalFile: new Blob([image.id], { type: 'image/png' }) });
    }
    const [first, second] = [1, 2].map(id => ({ id: 'text-' + id, role: 'user', content: 'follow ' + id }));
    chat.history.push(first, second);
    // The real Dexie write transaction serializes updates to the same table.
    let pending = Promise.resolve();
    app.context.dexieDB.transaction = (_mode, _tables, callback) => pending = pending.then(callback);
    const state = { chat, type: 'private', archiveId: 'archive-1', before: images };
    await Promise.all([visual.onMessagesCommitted(state, [first]), visual.onMessagesCommitted(state, [second])]);
    const [older, recent] = [...app.visualShares.rows.values()];
    assert.deepEqual(Array.from(older.followUpMessageIds), []);
    assert.deepEqual(Array.from(recent.followUpMessageIds), ['text-1', 'text-2']);
    assert.equal(recent.followUpRevision, 2);
});

test('a committed follow-up is retained when picture persistence is waiting for the original bytes', async () => {
    const app = loadMemory();
    const visual = app.context.UvUVisualMemory;
    const image = { id: 'image', role: 'user', parts: [{ type: 'image' }] };
    const follow = { id: 'follow', role: 'user', content: '选这张' };
    const chat = { id: 'char-1', activeArchiveId: 'archive-1', history: [image] };
    let release;
    const paused = new Promise(resolve => { release = resolve; });
    const storage = app.context.UvUVisualMemoryStorage;
    const digestOriginal = storage.sha256;
    storage.sha256 = async bytes => { await paused; return digestOriginal(bytes); };
    const sending = visual.saveImageShare({ chat, chatType: 'private', message: image,
        originalFile: new Blob(['fixture'], { type: 'image/png' }) });
    chat.history.push(follow);
    const linking = visual.onMessagesCommitted({ chat, type: 'private', archiveId: 'archive-1', before: [image] }, [{ ...follow }]);
    assert.equal(app.visualShares.rows.size, 0);
    release();
    await Promise.all([sending, linking]);
    assert.deepEqual(Array.from([...app.visualShares.rows.values()][0].followUpMessageIds), ['follow']);
});

test('imported visual metadata is kept when an old pending analysis returns', async () => {
    let release, received;
    const waiting = new Promise(resolve => { received = resolve; });
    const app = loadMemory({ fetchResponse: () => {
        received();
        return new Promise(resolve => { release = resolve; });
    } });
    const visual = app.context.UvUVisualMemory;
    const { mediaId, shareId } = await visual.saveImageShare({
        chat: { id: 'char-1', activeArchiveId: 'archive-1' }, chatType: 'private', message: { id: 'image-1' },
        originalFile: new Blob(['picture'], { type: 'image/png' })
    });
    await waiting;
    const pending = visual.retry(mediaId);
    await new Promise(resolve => setImmediate(resolve));
    const backup = await visual.exportBackup();
    Object.assign(backup.media[0], { description: '备份中已审核的描述', analysisStatus: 'ready' });
    assert.equal(backup.shares[0].shareId, shareId);
    await visual.importBackup(backup);
    release('{"description":"旧请求返回的文本","ocrText":""}');
    await pending;
    const media = await visual.status(mediaId);
    assert.equal(media.description, '备份中已审核的描述');
    assert.equal(media.analysisStatus, 'ready');
});

test('deleting a legacy range invalidates duplicate visual sources only in the original archive', async () => {
    const app = loadMemory();
    const visual = app.context.UvUVisualMemory;
    const deleted = { id: 'duplicate', role: 'user', parts: [{ type: 'image' }] };
    const kept = { id: 'duplicate', role: 'user', content: 'remaining legacy message' };
    const chat = { id: 'char-1', activeArchiveId: 'archive-1', history: [deleted, kept] };
    const saveShare = () => visual.saveImageShare({
        chat, chatType: 'private', message: deleted,
        originalFile: new Blob(['picture'], { type: 'image/png' }),
        thumbnailDataUrl: 'data:image/png;base64,cGlj'
    });
    const original = await saveShare();
    chat.activeArchiveId = 'archive-2';
    chat.history = [deleted];
    const other = await saveShare();
    await visual.onMessagesCommitted({
        chat, chatId: chat.id, type: 'private', archiveId: 'archive-1',
        before: [deleted, kept], deletedRange: { startIndex: 0, messages: [deleted] }
    });
    assert.equal(app.visualShares.rows.get(original.shareId).withdrawn, true);
    assert.equal(app.visualShares.rows.get(other.shareId).withdrawn, false);
    assert.deepEqual(chat.history, [deleted]);
});

test('missing secondary API marks analysis failed and retry remains available', async () => {
    const app = loadMemory({ secondary: { enabled: false } });
    const saved = await app.context.UvUVisualMemory.saveImageShare({
        chat: { id: 'char-1', activeArchiveId: 'archive-1' }, chatType: 'private', message: { id: 'image-1' },
        originalFile: new Blob(['picture'], { type: 'image/png' }), thumbnailDataUrl: 'data:image/png;base64,cGlj'
    });
    await app.context.UvUVisualMemory.retry(saved.mediaId);
    assert.equal(app.requestCount(), 0);
    assert.equal((await app.context.UvUVisualMemory.status(saved.mediaId)).analysisStatus, 'failed');
    await app.context.UvUVisualMemory.retry(saved.mediaId);
    assert.equal(app.requestCount(), 0);
    assert.equal((await app.context.UvUVisualMemory.status(saved.mediaId)).analysisStatus, 'failed');
});

test('analysis failures and timeouts are recorded and can be retried', async () => {
    const app = loadMemory({ fetchResponse: count => {
        if (count === 1) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
        return '{"description":"玻璃杯","ocrText":"晚安"}';
    } });
    const saved = await app.context.UvUVisualMemory.saveImageShare({
        chat: { id: 'char-1', activeArchiveId: 'archive-1' }, chatType: 'private', message: { id: 'image-1' },
        originalFile: new Blob(['picture'], { type: 'image/png' }), thumbnailDataUrl: 'data:image/png;base64,cGlj'
    });
    await new Promise(resolve => setTimeout(resolve, 0));
    let media = await app.context.UvUVisualMemory.status(saved.mediaId);
    assert.equal(media.analysisStatus, 'failed');
    assert.match(media.errorMessage, /超时/);
    await app.context.UvUVisualMemory.retry(saved.mediaId);
    media = await app.context.UvUVisualMemory.status(saved.mediaId);
    assert.equal(media.analysisStatus, 'ready');
    assert.equal(media.ocrText, '晚安');
    assert.equal(app.requestCount(), 2);
});

test('disabling analysis before dispatch prevents the pending original upload', async () => {
    const app = loadMemory();
    const visual = app.context.UvUVisualMemory;
    const storage = app.context.UvUVisualMemoryStorage;
    const originalClaim = storage.claimAnalysis;
    let started, release;
    const waitForStarting = new Promise(resolve => { started = resolve; });
    const deferred = new Promise(resolve => { release = resolve; });
    storage.claimAnalysis = async (...args) => {
        const claimed = await originalClaim(...args);
        started();
        await deferred;
        return claimed;
    };
    const result = await visual.saveImageShare({ chat: { id: 'char' }, chatType: 'private', message: { id: 'photo' },
        originalFile: new Blob(['picture'], { type: 'image/png' }) });
    await waitForStarting;
    app.context.db.apiSettings.visualMemoryEnabled = false;
    visual.cancelAnalysis();
    release();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(app.requestCount(), 0);
    assert.equal((await visual.status(result.mediaId)).analysisStatus, 'pending');
});

test('an expired analysis can be reclaimed without letting the previous job overwrite the result', async () => {
    const app = loadMemory();
    const storage = app.context.UvUVisualMemoryStorage;
    await app.visualMedia.put({ mediaId: 'image', analysisStatus: 'pending' });
    assert.ok(await storage.claimAnalysis('image', 'first', 120000));
    assert.equal(await storage.claimAnalysis('image', 'duplicate', 120000), null);
    const backup = await storage.makeBackup(await app.visualMedia.toArray(), [], false);
    assert.equal(backup.media[0].analysisStatus, 'pending');
    assert.equal(backup.media[0].analysisAttemptId, undefined);
    assert.equal(backup.media[0].analysisLeaseUntil, undefined);

    await app.visualMedia.update('image', { analysisLeaseUntil: Date.now() - 1 });
    assert.ok(await storage.claimAnalysis('image', 'second', 120000));
    assert.equal(await storage.finishAnalysis('image', 'first', { analysisStatus: 'failed' }), false);
    assert.equal(await storage.finishAnalysis('image', 'second', { analysisStatus: 'ready', description: '新结果' }), true);
    assert.equal(await storage.claimAnalysis('image', 'third', 120000), null);
    assert.equal((await app.visualMedia.get('image')).description, '新结果');
});

test('image backup estimate follows export ownership and never reads or encodes blobs', async () => {
    const app = loadMemory();
    class SizeOnlyBlob extends Blob {
        arrayBuffer() { throw new Error('The preview must only read Blob.size'); }
    }
    const image = new SizeOnlyBlob([new Uint8Array(3000)], { type: 'image/png' });
    app.context.btoa = () => { throw new Error('The preview must not encode base64'); };
    app.context.db.myPersonaPresets = [{ id: 'visible' }];
    await app.visualMedia.put({ mediaId: 'unshared', originalBlob: image });
    await app.visualReferenceAlbum.put({ refId: 'excluded', ownerKey: 'persona:removed', originalBlob: image });
    const visual = app.context.UvUVisualMemory;
    const empty = await visual.estimateBackupWithOriginals();
    assert.ok(empty < 100);
    await app.visualReferenceAlbum.put({ refId: 'included', ownerKey: 'persona:visible', originalBlob: image });
    const album = await visual.estimateBackupWithOriginals();
    assert.ok(album - empty > 4000 && album - empty < 4150);
    await app.visualShares.put({ shareId: 's', mediaId: 'unshared', chatId: 'c', chatType: 'private' });
    const withShares = await visual.estimateBackupWithOriginals();
    assert.ok(withShares - album > 4000 && withShares - album < 4250);
});

test('archive cleanup and backup import preserve metadata-only and full-image states', async () => {
    const app = loadMemory();
    await app.visualReferenceAlbum.put({ refId: 'ref-1', ownerKey: 'persona:p1', sha256: 'b'.repeat(64), mime: 'image/png', tags: ['正面照'], note: '短发', enabled: true, createdAt: 1, originalBlob: new Blob(['portrait'], { type: 'image/png' }), thumbnail: new Blob(['thumb'], { type: 'image/png' }) });
    const saved = await app.context.UvUVisualMemory.saveImageShare({
        chat: { id: 'char-1', activeArchiveId: 'archive-1' }, chatType: 'private', message: { id: 'image-1' },
        originalFile: new Blob(['picture'], { type: 'image/png' }), thumbnailDataUrl: 'data:image/png;base64,cGlj'
    });
    const metadata = await app.context.UvUVisualMemory.exportBackup(false);
    const full = await app.context.UvUVisualMemory.exportBackup(true);
    assert.equal(metadata.media[0].originalData, undefined);
    assert.equal(metadata.media[0].thumbnailData, undefined);
    assert.equal(metadata.referenceAlbum.items[0].originalData, undefined);
    assert.equal(metadata.referenceAlbum.items[0].thumbnailData, undefined);
    assert.equal(metadata.shares.length, 1);
    const legacy = { ...metadata };
    delete legacy.referenceAlbum;
    await app.context.UvUVisualMemory.importBackup(legacy);
    assert.equal(app.visualReferenceAlbum.rows.size, 1, '旧备份缺少相册字段时保留本机相册');
    await app.context.UvUVisualMemory.importBackup(metadata);
    assert.equal(await (await app.visualMedia.get(saved.mediaId)).originalBlob.text(), 'picture');
    assert.equal(await (await app.visualReferenceAlbum.get('ref-1')).originalBlob.text(), 'portrait');
    assert.equal(await (await app.visualReferenceAlbum.get('ref-1')).thumbnail.text(), 'thumb');

    const changedOwner = { ...metadata, referenceAlbum: { version: 1, items: [
        { ...metadata.referenceAlbum.items[0], ownerKey: 'persona:unrelated' }
    ] } };
    await app.context.UvUVisualMemory.importBackup(changedOwner);
    assert.equal((await app.visualReferenceAlbum.get('ref-1')).originalBlob, null, 'a matching ID cannot move a local photo between identities');

    await app.context.UvUVisualMemory.importBackup(full);
    assert.ok((await app.visualMedia.get(saved.mediaId)).originalBlob?.size > 0);
    assert.ok((await app.visualReferenceAlbum.get('ref-1')).originalBlob?.size > 0);
    assert.ok((await app.visualReferenceAlbum.get('ref-1')).thumbnail?.size > 0);
    assert.equal(app.visualShares.rows.size, 1);
    await app.context.UvUVisualMemory.deleteArchive('char-1', 'archive-1');
    assert.equal(app.visualShares.rows.size, 0);
    assert.equal(app.visualMedia.rows.size, 0);
    assert.ok(app.retrievalChanges.some(change => change.kind === 'archive-deleted' && change.archiveId === 'archive-1'));
});

test('visual-memory changes leave the 1900 prompt module byte-identical and isolate request integration', () => {
    const { execFileSync } = require('node:child_process');
    const promptBase = execFileSync('git', ['show', `89d6b7930271d55e3c90e5141bce520f971bee8c:js/modules/chat_ai_prompt.js`], { encoding: 'utf8' });
    assert.equal(fs.readFileSync('js/modules/chat_ai_prompt.js', 'utf8'), promptBase, '1900 prompt source changed from the 89d6b79 baseline');
    const chatSource = fs.readFileSync('js/modules/chat_ai.js', 'utf8');
    assert.match(chatSource, /UvUVisualMemoryContext/);
});

test('F-38 deleted chats lose their shares and backups exclude legacy orphan images', async () => {
    const app = loadMemory();
    const db = app.context.dexieDB;
    db.characters = createTable('id');
    db.groups = createTable('id');
    for (const id of ['delete', 'keep', 'orphan']) await db.characters.put({ id });
    const save = (id, image, messageId) => app.context.UvUVisualMemory.saveImageShare({
        chat: { id, activeArchiveId: 'archive' }, chatType: 'private',
        message: { id: messageId }, originalFile: new Blob([image], { type: 'image/png' })
    });
    const shared = await save('delete', 'shared', 'a');
    const onlyDeleted = await save('delete', 'only deleted', 'b');
    await save('keep', 'shared', 'c');
    await save('orphan', 'legacy orphan', 'd');
    await db.characters.delete('orphan');
    await app.context.UvUVisualMemory.deleteChat('delete', 'private', db.characters, () => db.characters.delete('delete'));
    assert.ok(await app.visualMedia.get(shared.mediaId));
    assert.equal(await app.visualMedia.get(onlyDeleted.mediaId), null);
    assert.equal(await save('delete', 'late image', 'e'), null);
    const exported = await app.context.UvUVisualMemory.exportBackup(true);
    assert.deepEqual(Array.from(exported.shares, share => share.chatId), ['keep']);
    assert.deepEqual(Array.from(exported.media, row => row.mediaId), [shared.mediaId]);
});
