const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');

const source = fs.readFileSync('js/modules/visual_memory_retrieval.js', 'utf8');

function createTable(keyPath, rows) {
    return {
        async get(key) { return rows.get(key) || null; },
        async toArray() { return [...rows.values()]; },
        where(index) {
            return { equals(value) {
                return { async toArray() {
                    return [...rows.values()].filter(row => index === '[chatId+archiveId]'
                        ? row.chatId === value[0] && row.archiveId === value[1]
                        : row[index] === value);
                } };
            } };
        }
    };
}

function setup({ media = [], shares = [], vectors, api = { provider: 'newapi', url: 'https://embed.test/v1', key: 'secret', embeddingModel: 'text-v1', batchSize: 4 } } = {}) {
    const mediaRows = new Map(media.map(row => [row.mediaId, row]));
    const shareRows = new Map(shares.map(row => [row.shareId, row]));
    const calls = [];
    const vectorFor = (text, purpose) => vectors?.(text, purpose) || (purpose === 'query'
        ? text.includes('stale-only') || text.includes('only stale token phrase') ? [0, 0, 0, 0, 1]
            : text.includes('第二张') ? [0, 0, 0, 1, 0]
                : text.includes('菜单上推荐') ? [0, 0, 1, 0, 0]
                    : text.includes('青柠苏打') ? [0, 1, 0, 0, 0] : [1, 0, 0, 0, 0]
        : text.includes('stale-only') ? [0, 0, 0, 0, 1]
            : text.includes('第二张') ? [0, 0, 0, 1, 0]
                : text.includes('青柠苏打') ? [0, 1, 1, 0, 0]
                    : text.includes('蓝色杯子') || text.includes('穿搭') ? [1, 0, 0, 0, 0] : [1, 0, 0, 0, 0]);
    const c = vm.createContext({
        indexedDB: new IDBFactory(), IDBKeyRange, console, Date, Math, JSON, Map, Set, Promise,
        db: { characters: [], groups: [] },
        dexieDB: { visualMedia: createTable('mediaId', mediaRows), visualShares: createTable('shareId', shareRows) },
        resolveVectorMemoryApi: () => api,
        vectorMemoryApiFingerprint: config => `${config.provider}:${config.embeddingModel}`,
        async requestMemoryEmbeddings(texts, config, _signal, purpose) {
            calls.push({ texts: [...texts], model: config.embeddingModel, purpose });
            return texts.map(text => vectorFor(text, purpose));
        },
        async requestMemoryEmbedding(text, config, signal, purpose) {
            calls.push({ texts: [text], model: config.embeddingModel, purpose });
            return vectorFor(text, purpose);
        },
        UvUVisualMemory: { enabled: () => true },
        setTimeout, clearTimeout,
        crypto: require('node:crypto').webcrypto
    });
    c.UvUVisualMemoryStorage = {
        savedSettings: async () => ({ visualMemoryEnabled: true, visualMemoryContextEnabled: true }),
        tables: () => ({ media: c.dexieDB.visualMedia }),
        async sharesFor(scope) {
            return [...shareRows.values()].filter(row => row.chatId === scope.chatId && row.archiveId === scope.archiveId);
        }
    };
    for (const filename of ['js/modules/vector_index_store.js', 'js/modules/visual_memory_retrieval.js']) {
        vm.runInContext(fs.readFileSync(filename, 'utf8'), c);
    }
    return { c, calls, mediaRows, shareRows };
}

function fixtures() {
    const media = [
        { mediaId: 'm-description', analysisStatus: 'ready', description: '蓝色杯子放在木桌上', ocrText: '' },
        { mediaId: 'm-ocr', analysisStatus: 'ready', description: '一张菜单', ocrText: '青柠苏打 28 元' },
        { mediaId: 'm-pending', analysisStatus: 'pending', description: '', ocrText: '' },
        { mediaId: 'm-failed', analysisStatus: 'failed', description: '', ocrText: '' },
        { mediaId: 'm-follow', analysisStatus: 'ready', description: '两张穿搭照片', ocrText: '' }
    ];
    const makeShare = (shareId, mediaId, messageId, extra = {}) => ({
        shareId, mediaId, chatId: 'char-1', archiveId: 'archive-1', messageId, withdrawn: false,
        nearbyContext: [], followUpMessageIds: [], followUpInvalidated: false, createdAt: 100, ...extra
    });
    const shares = [
        makeShare('s-description', 'm-description', 'img-1'),
        makeShare('s-ocr', 'm-ocr', 'img-2'),
        makeShare('s-pending', 'm-pending', 'img-3'),
        makeShare('s-failed', 'm-failed', 'img-4'),
        makeShare('s-withdrawn', 'm-description', 'img-5', { withdrawn: true }),
        makeShare('s-follow', 'm-follow', 'img-6', { nearbyContext: ['follow-1', 'follow-2'], followUpMessageIds: ['follow-1', 'follow-2'] }),
        makeShare('s-invalid-follow', 'm-follow', 'img-7', { nearbyContext: ['stale-only'], followUpMessageIds: ['stale-only'], followUpInvalidated: true }),
        makeShare('s-other-char', 'm-description', 'img-other', { chatId: 'char-2' }),
        makeShare('s-other-archive', 'm-description', 'img-archive', { archiveId: 'archive-2' })
    ];
    const history = [
        { id: 'img-1', role: 'user', content: '周末买的蓝色马克杯' },
        { id: 'img-2', role: 'user', content: '菜单上推荐什么饮料？' },
        { id: 'img-4', role: 'user', content: 'failed' },
        { id: 'img-5', role: 'user', content: 'withdrawn' },
        { id: 'img-6', role: 'user', parts: [{ type: 'image', data: 'must-not-index' }] },
        { id: 'follow-1', role: 'user', content: '第一张颜色太深' },
        { id: 'follow-2', role: 'user', content: '最后选第二张' },
        { id: 'img-7', role: 'user', content: 'invalid follow up' },
        { id: 'stale-only', role: 'user', content: 'only stale token phrase' }
    ];
    return { media, shares, history };
}

test('an edit during query embedding cannot reuse a vector with an older source fingerprint', async () => {
    const fixture = fixtures();
    const app = setup(fixture);
    const chat = { id: 'char-1', activeArchiveId: 'archive-1', history: fixture.history };
    const retrieval = app.c.UvUVisualMemoryRetrieval;
    await retrieval.rebuild(chat);
    const embed = app.c.requestMemoryEmbedding;
    app.c.requestMemoryEmbedding = async (...args) => {
        chat.history.find(message => message.id === 'follow-2').content = '今天选第一张';
        return embed(...args);
    };
    const hits = await retrieval.search(chat, '最后选第二张', { threshold: 0.9, readyOnly: true });
    assert.equal(hits.some(hit => hit.shareId === 's-follow'), false);
});

test('closing visual memory or deleting the scope stops later embedding batches', async () => {
    for (const stop of ['disable', 'disable-other-tab', 'delete']) {
        const fixture = fixtures();
        const app = setup(fixture);
        const chat = { id: 'char-1', activeArchiveId: 'archive-1', history: fixture.history };
        const retrieval = app.c.UvUVisualMemoryRetrieval;
        const config = { ...app.c.resolveVectorMemoryApi(), batchSize: 1 };
        const embed = app.c.requestMemoryEmbeddings;
        app.c.requestMemoryEmbeddings = async (...args) => {
            const vectors = await embed(...args);
            if (stop === 'disable') app.c.UvUVisualMemory.enabled = () => false;
            else if (stop === 'disable-other-tab') app.c.UvUVisualMemoryStorage.savedSettings = async () => ({ visualMemoryEnabled: false });
            else await retrieval.onSourceChanged({ kind: 'archive-deleted', chatId: chat.id, archiveId: chat.activeArchiveId });
            return vectors;
        };
        await assert.rejects(retrieval.rebuild(chat, { config }), /同步已停止/);
        assert.equal(app.calls.length, 1);
        assert.equal((await app.c.VectorIndexStore.listScopes()).length, 0);
    }
});

test('a stale tab cannot send a visual search query when saved chat consent is revoked', async () => {
    const fixture = fixtures();
    const app = setup(fixture);
    const chat = { id: 'char-1', activeArchiveId: 'archive-1', history: fixture.history };
    const retrieval = app.c.UvUVisualMemoryRetrieval;
    await retrieval.rebuild(chat);
    app.calls.length = 0;
    app.c.UvUVisualMemoryStorage.savedSettings = async () => ({ visualMemoryEnabled: true, visualMemoryContextEnabled: false });
    const hits = await retrieval.search(chat, '最后选第二张', { readyOnly: true, forChat: true });
    assert.equal(hits.length, 0);
    assert.equal(app.calls.length, 0);
});

test('visual retrieval indexes only ready, live shares and embeds valid descriptions, OCR, captions and follow-ups', async () => {
    const fixture = fixtures();
    const app = setup(fixture);
    const chat = { id: 'char-1', activeArchiveId: 'archive-1', history: fixture.history };
    const result = await app.c.UvUVisualMemoryRetrieval.rebuild(chat);
    assert.equal(result.indexed, 4);
    assert.ok(app.calls.some(call => call.texts.join('\n').includes('蓝色杯子放在木桌上')));
    assert.ok(app.calls.some(call => call.texts.join('\n').includes('青柠苏打 28 元')));
    const follow = app.calls.flatMap(call => call.texts).find(text => text.includes('两张穿搭照片'));
    assert.match(follow, /最后选第二张/);
    assert.doesNotMatch(follow, /must-not-index/);
});

test('search ranks exact visual-language matches and returns text-only share details', async () => {
    const fixture = fixtures();
    const app = setup(fixture);
    const chat = { id: 'char-1', activeArchiveId: 'archive-1', history: fixture.history };
    const result = await app.c.UvUVisualMemoryRetrieval.search(chat, '最后选第二张');
    assert.equal(result[0].shareId, 's-follow');
    assert.equal(result[0].score, 1);
    assert.match(result[0].description, /两张穿搭照片/);
    assert.equal('originalBlob' in result[0], false);
    assert.equal('thumbnail' in result[0], false);
    assert.equal((await app.c.UvUVisualMemoryRetrieval.search(chat, '蓝色杯子', { threshold: 0.6 }))[0].shareId, 's-description');
    assert.equal((await app.c.UvUVisualMemoryRetrieval.search(chat, '青柠苏打', { threshold: 0.6 }))[0].shareId, 's-ocr');
    assert.equal((await app.c.UvUVisualMemoryRetrieval.search(chat, '菜单上推荐', { threshold: 0.6 }))[0].shareId, 's-ocr');
    const scope = app.c.UvUVisualMemoryRetrieval.indexScope(chat, app.c.resolveVectorMemoryApi());
    const revision = (await app.c.VectorIndexStore.read(scope)).updatedAt;
    const embeddingCalls = app.calls.length;
    await app.c.UvUVisualMemoryRetrieval.search(chat, '最后选第二张');
    assert.equal(app.calls.length, embeddingCalls + 1, 'an unchanged search should embed only the query');
    assert.equal((await app.c.VectorIndexStore.read(scope)).updatedAt, revision, 'an unchanged search should not publish another index generation');
});

test('invalid follow-up text stops matching while its image description remains retrievable', async () => {
    const fixture = fixtures();
    const app = setup({ ...fixture, api: { provider: 'newapi', url: 'https://embed.test/v1', key: 'secret', embeddingModel: 'text-v1', batchSize: 4 } });
    const chat = { id: 'char-1', activeArchiveId: 'archive-1', history: fixture.history };
    const invalid = await app.c.UvUVisualMemoryRetrieval.search(chat, 'only stale token phrase', { threshold: 0.5 });
    assert.equal(invalid.some(row => row.shareId === 's-invalid-follow'), false);
    fixture.shares.find(row => row.shareId === 's-invalid-follow').followUpInvalidated = true;
    const body = await app.c.UvUVisualMemoryRetrieval.search(chat, '两张穿搭照片', { threshold: 0.5 });
    assert.ok(body.some(row => row.shareId === 's-invalid-follow'));
});

test('chat, archive and active-history membership isolate retrieval across characters, archives and branches', async () => {
    const fixture = fixtures();
    const app = setup(fixture);
    const chat = { id: 'char-1', activeArchiveId: 'archive-1', history: fixture.history };
    await app.c.UvUVisualMemoryRetrieval.rebuild(chat);
    const otherBranch = { ...chat, history: fixture.history.filter(message => message.id !== 'img-1') };
    const branchResult = await app.c.UvUVisualMemoryRetrieval.search(otherBranch, '蓝色杯子');
    assert.equal(branchResult.some(row => row.shareId === 's-description'), false);
    const otherArchive = { ...chat, activeArchiveId: 'archive-2' };
    const archiveResult = await app.c.UvUVisualMemoryRetrieval.search(otherArchive, '蓝色杯子');
    assert.equal(archiveResult.length, 0);
    const scopes = await app.c.VectorIndexStore.listScopes();
    assert.ok(scopes.every(scope => scope.id.startsWith('["visual-memory-v1"')));
    assert.equal(scopes.some(scope => scope.id.includes('memoryJournals')), false);
});

test('model change rebuilds only visual scopes and records the selected model', async () => {
    const fixture = fixtures();
    const app = setup(fixture);
    const chat = { id: 'char-1', activeArchiveId: 'archive-1', history: fixture.history };
    await app.c.VectorIndexStore.commit('memory-journals-existing', { journal: { version: 2, chunks: [{ key: 'keep', start: 0, end: 1, vector: [1, 0] }] } }, 'text-index');
    await app.c.UvUVisualMemoryRetrieval.rebuild(chat);
    const scopesBefore = await app.c.VectorIndexStore.listScopes();
    const visual = scopesBefore.find(scope => scope.id.startsWith('["visual-memory-v1"'));
    assert.equal(visual.descriptor.model, 'newapi:text-v1');
    await app.c.UvUVisualMemoryRetrieval.rebuild(chat, { force: true, config: { provider: 'newapi', url: 'https://embed.test/v1', key: 'secret', embeddingModel: 'text-v2', batchSize: 4 } });
    const after = await app.c.VectorIndexStore.listScopes();
    assert.ok(after.some(scope => scope.id === 'memory-journals-existing'));
    assert.ok(after.some(scope => scope.id.includes('text-v2')));
});
