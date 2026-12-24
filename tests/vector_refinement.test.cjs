const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm'), fs = require('node:fs'), path = require('node:path');
const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');
function fixture(settings = {}) {
    let factId = 0;
    const chat = { id: 'c', activeArchiveId: 'a', maxMemory: 2, history: [], memoryJournals: [], autoMemorySettings: {
        vectorSearchEnabled: true, keepRecent: 0, vectorThreshold: 0, ...settings } };
    const calls = [];
    const c = vm.createContext({ console, Date, setTimeout, clearTimeout, AbortController, TextEncoder, URL, indexedDB: new IDBFactory(), IDBKeyRange,
        db: { characters: [chat], groups: [], vectorMemoryApiSettings: { provider: 'newapi', url: 'https://test.invalid', key: 'test', embeddingModel: 'embed', batchSize: 4 } },
        document: { getElementById() { return null; } }, getRandomValue: x => x, saveData: async () => {}, characterMemoId: () => 'fact-' + ++factId,
        fetch: async (url, init) => { const body = JSON.parse(init.body); calls.push({ url, body }); const values = Array.isArray(body.input) ? body.input : [body.input];
            return { ok: true, json: async () => ({ data: values.map(() => ({ embedding: [1, 0] })) }) }; } });
    require('./helpers/api_transport.cjs')(c);
    for (const name of ['vector_index_store', 'vector_memory_tools', 'auto_memory', 'memory_fact_review']) {
        const file = path.join(__dirname, `../js/modules/${name}.js`);
        if (fs.existsSync(file)) vm.runInContext(fs.readFileSync(file, 'utf8'), c);
    }
    return { c, chat, calls };
}

async function addFactRelation(c, chat, decision = 'changed', direction = true, effectiveDate = '') {
    const [oldJournal, newJournal] = chat.memoryJournals;
    const makeFields = (journal, polarity) => ({ fact: journal.content, subject: 'user', attribute: '饮品偏好', value: '茶',
        polarity, period: 'current' });
    await c.saveMemoryFactReview(chat, oldJournal, 'add', makeFields(oldJournal, 'positive'));
    await c.saveMemoryFactReview(chat, newJournal, 'add', makeFields(newJournal, 'negative'));
    const pair = c.memoryFactSuggestions(chat, oldJournal.id)[0];
    if (direction) await c.saveMemoryFactReview(chat, oldJournal, 'relation', { ...pair, decision,
        ...(decision === 'changed' ? { supersedingKey: pair.b.key, supersededKey: pair.a.key, effectiveDate } : {}) });
    else oldJournal.memoryFactRelations = [{ key: pair.key, stamp: pair.stamp, owner: c.memoryFactOwner(chat), decision: 'changed', at: 999 }];
}

test('chat rerank accepts only complete structured or whole-string legacy permutations', async () => {
    const { c } = fixture();
    c.buildChatApiRequest = () => ({ requestBody: {}, headers: {}, endpoint: '' });
    const items = [1, 2].map(id => ({ journal: { id, content: 'synthetic' } }));
    const api = { url: 'https://test.invalid', key: 'synthetic', rerankMode: 'chat', rerankModel: 'chat' };
    for (const response of ['说明有2点：当前无法判断排序。', '2026-11-22', '2,1 正文', '[2,2]', '[2]', '[3,1]', '{"order":["2",1]}', '{"order":[2,1.5]}']) {
        c.fetchAiResponse = async () => response;
        await assert.rejects(c.rerankMemoryCandidates('test', items, api), /完整有效/);
        assert.deepEqual(items.map(x => x.journal.id), [1, 2]);
    }
    for (const response of ['{"order":[2,1]}', '[2,1]', '2, 1']) {
        c.fetchAiResponse = async () => response;
        assert.deepEqual(Array.from(await c.rerankMemoryCandidates('test', items, api), x => x.journal.id), [2, 1]);
    }
});

test('single native candidate is actually scored when the minimum gate is enabled', async () => {
    const { c, chat, calls } = fixture({ vectorRerankEnabled: true, vectorRerankThresholdEnabled: true, vectorRerankThreshold: .9 });
    Object.assign(c.db.vectorMemoryApiSettings, { rerankMode: 'native', rerankModel: 'rerank' });
    chat.memoryJournals = [{ id: 'one', content: 'synthetic fact' }];
    const embeddingFetch = c.fetch;
    c.fetch = async (url, init) => {
        if (!url.endsWith('/rerank')) return embeddingFetch(url, init);
        calls.push({ url }); return { ok: true, json: async () => ({ results: [{ index: 0, relevance_score: .1 }] }) };
    };
    assert.equal(await c.getVectorMemoryContext(chat, 'test'), '');
    assert.equal(calls.filter(call => call.url.endsWith('/rerank')).length, 1);
    const diag = c.getVectorMemoryDiagnostics(chat);
    assert.equal(diag.rerank.executed, true); assert.equal(diag.rerank.succeeded, true);
    assert.ok(diag.excluded.some(item => item.stage === 'rerank-threshold'));
    chat.autoMemorySettings.vectorRerankThresholdEnabled = false;
    assert.match(await c.getVectorMemoryContext(chat, 'test'), /synthetic fact/);
    assert.equal(c.getVectorMemoryDiagnostics(chat).rerank.executed, false);
    assert.match(c.getVectorMemoryDiagnostics(chat).rerank.skipped, /单候选/);
    assert.notEqual(c.getVectorMemoryDiagnostics(chat).ranking, '重排');
});

test('rewrites retain original query and reject loss of explicit identity, date or distance', async () => {
    const { c, chat } = fixture({ vectorRewriteEnabled: true });
    chat.realName = '晴';
    const api = { rewriteUrl: 'https://test.invalid', rewriteKey: 'synthetic', rewriteModel: 'rewrite' };
    const tools = vm.runInContext('VectorMemoryTools', c);
    c.requestVectorJson = async () => ({ choices: [{ message: { content: '{"queries":["已经见面拥抱"]}' } }] });
    const original = '晴在2026-11-22取消见面，我们异地，还没见面';
    assert.deepEqual(Array.from((await tools.rewrite(chat, original, api)).queries), [original]);
    c.requestVectorJson = async () => ({ choices: [{ message: { content: '{"queries":["寻找旧约定","第二个额外查询"]}' } }] });
    assert.deepEqual(Array.from((await tools.rewrite(chat, '旧约定', api)).queries), ['旧约定', '寻找旧约定']);
});

test('whole retrieval request budget bounds query, indexing and reranking together', async () => {
    const { c, chat, calls } = fixture({ vectorPipelineBudgetEnabled: true, vectorPipelineMaxRequests: 1, vectorRerankEnabled: true });
    chat.memoryJournals = [{ id: 'one', content: 'synthetic fact' }];
    await assert.rejects(c.getVectorMemoryContext(chat, 'test'), { name: 'TimeoutError' });
    assert.equal(calls.length, 1); assert.equal(c.getVectorMemoryDiagnostics(chat).pipelineBudget.used, 1);
    assert.equal(c.getVectorMemoryDiagnostics(chat).injectedIds?.length || 0, 0);
    assert.equal(chat.memoryJournals[0].content, 'synthetic fact');
});

test('exhausted budget before rerank is reported as unexecuted rather than a dispatched request', async () => {
    const { c, chat, calls } = fixture({ vectorPipelineBudgetEnabled: true, vectorPipelineMaxRequests: 2, vectorRerankEnabled: true });
    Object.assign(c.db.vectorMemoryApiSettings, { rerankMode: 'native', rerankModel: 'rerank' });
    chat.memoryJournals = [{ id: 'one', content: 'synthetic fact' }, { id: 'two', content: 'another fact' }];
    assert.match(await c.getVectorMemoryContext(chat, 'test'), /synthetic fact/);
    assert.equal(calls.length, 2);
    const diag = c.getVectorMemoryDiagnostics(chat);
    assert.equal(diag.rerank.executed, false); assert.equal(diag.rerank.succeeded, false);
    assert.match(diag.rerank.skipped, /预算已用尽/);
    assert.notEqual(diag.ranking, '重排');
});

test('whole retrieval timeout differs from user cancellation and frees the next queued retrieval', async () => {
    const { c, chat } = fixture({ vectorPipelineBudgetEnabled: true, vectorPipelineTimeoutMs: 100 });
    chat.memoryJournals = [{ id: 'one', content: 'synthetic fact' }];
    const normal = c.fetch;
    c.fetch = (_url, options) => new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(Object.assign(Error('abort'), { name: 'AbortError' })), { once: true }));
    await assert.rejects(c.getVectorMemoryContext(chat, 'test'), { name: 'TimeoutError' });
    const abort = new AbortController(), pending = c.getVectorMemoryContext(chat, 'test', abort.signal);
    await new Promise(setImmediate); abort.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    c.fetch = normal;
    assert.match(await c.getVectorMemoryContext(chat, 'test'), /synthetic fact/);
});

test('whole retrieval deadline also bounds time spent behind an older unbudgeted request', async () => {
    const { c, chat } = fixture(); chat.memoryJournals = [{ id: 'one', content: 'synthetic' }];
    const normal = c.fetch; let release, entered;
    const ready = new Promise(resolve => entered = resolve);
    c.fetch = async (url, init) => { entered(); await new Promise(resolve => release = resolve); return normal(url, init); };
    const first = c.getVectorMemoryContext(chat, 'one').catch(() => 'stale'); await ready;
    Object.assign(chat.autoMemorySettings, { vectorPipelineBudgetEnabled: true, vectorPipelineTimeoutMs: 100 });
    await assert.rejects(c.getVectorMemoryContext(chat, 'two'), { name: 'TimeoutError' });
    assert.equal(c.getVectorMemoryDiagnostics(chat).pipelineBudget.stage, '排队');
    c.fetch = normal; release(); await first;
    assert.match(await c.getVectorMemoryContext(chat, 'three'), /synthetic/);
});

test('candidate vectors and manual trial are isolated from live memory and its diagnostics', async () => {
    const f = fixture({ vectorExternalIndex: true, vectorRewriteEnabled: true, vectorRerankEnabled: true });
    f.chat.memoryJournals = [{ id: 'story', title: '猫猫', content: '猫猫喜欢在窗台睡觉' }];
    const controller = new AbortController(), before = f.chat.memoryVectorIndex;
    const diagnostics = JSON.stringify(f.c.getVectorMemoryDiagnostics(f.chat));
    await f.c.getVectorMemoryContext(f.chat, '猫猫', controller.signal, { candidateModel: 'candidate', indexOnly: true });
    let trial;
    await f.c.getVectorMemoryContext(f.chat, '猫猫', controller.signal, { candidateModel: 'candidate', trial: value => trial = value });
    assert.equal(trial.pendingCount, 0);
    assert.deepEqual(f.calls.map(call => call.body.model), ['candidate','candidate']);
    assert.equal(f.c.db.vectorMemoryApiSettings.embeddingModel, 'embed');
    assert.equal(f.chat.memoryVectorIndex, before);
    assert.equal(JSON.stringify(f.c.getVectorMemoryDiagnostics(f.chat)), diagnostics);
    controller.abort();
    await assert.rejects(f.c.getVectorMemoryContext(f.chat, '猫猫', controller.signal, { candidateModel: 'cancelled', indexOnly: true }), { name: 'AbortError' });
    assert.equal(f.calls.length, 2);
});
test('configured body tags extract only complete plot and strip nested excluded blocks without mutating source', () => {
    const { c, chat } = fixture({ vectorBodyTags: 'content,正文', vectorExcludeTags: 'side,小剧场' });
    const text = '外部状态<content>相约海边<side>不要记</side>。<thinking>秘密</thinking></content><status>99</status>';
    assert.equal(c.cleanVectorStoryText(chat, text), '相约海边。');
    assert.equal(c.cleanVectorStoryText(chat, '<content>完整</content><content>未闭合秘密'), '完整');
    assert.equal(c.cleanVectorStoryText(chat, '没有正文标签'), '没有正文标签');
    assert.equal(c.cleanVectorStoryText(chat, '<content>正文</content><小剧场>噪声</小剧场>'), '正文');
});

test('archive migration preview counts current and old model scopes without requests or changing the live archive', async () => {
    const { c, chat, calls } = fixture({ vectorExternalIndex: true });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/modules/memory_library.js'), 'utf8'), c);
    chat.memoryJournals = [{ id: 'a-memory', content: '当前存档约定' }];
    chat.archives = [{ id: 'a', name: '当前篇' }, { id: 'b', name: '旧篇', data: { history: [], memoryJournals: [{ id: 'b-memory', content: '旧存档约定' }] } }];
    await c.getVectorMemoryContext(chat, 'ignored', undefined, { indexOnly: true, fullIndex: true });
    const previous = c.vectorMemoryApiFingerprint(c.resolveVectorMemoryApi());
    const oldScope = JSON.stringify(['character', 'c', 'b', previous]);
    await vm.runInContext('VectorIndexStore', c).commit(oldScope, { old: { version: 2, chunks: [{ key: 'old', start: 0, end: 2, vector: [1, 0] }] } }, 'old');
    await vm.runInContext('VectorIndexStore', c).commit(JSON.stringify(['character', 'other', 'a', previous]), {}, 'other');
    c.db.vectorMemoryApiSettings.embeddingModel = 'new-model';
    const before = JSON.stringify(chat), count = calls.length;
    const rows = await c.memoryLibraryMigrationPreview(chat, 'character');
    assert.deepEqual(Array.from(rows, row => row.archiveId), ['a', 'b']);
    assert.deepEqual(Array.from(rows, row => row.oldChunks), [1, 1]);
    assert.ok(rows.every(row => row.newChunks === 1 && row.currentChunks === 0));
    assert.equal(calls.length, count); assert.equal(JSON.stringify(chat), before);
    c.db.vectorMemoryApiSettings.embeddingModel = 'embed';
    const restored = await c.memoryLibraryMigrationPreview(chat, 'character');
    assert.equal(restored[0].currentChunks, 1); assert.equal(restored[0].newChunks, 0);
});
test('stable history source keys and embedding input survive unrelated earlier deletion', () => {
    const { c, chat } = fixture({ vectorStableSources: true });
    chat.history = [{ id: 'x', role: 'user', content: '过去' }, { id: 'y', role: 'assistant', content: '海边约定' }];
    const before = c.getVectorMemoryCandidates(chat).find(j => j.sourceMessageIds?.includes('y'));
    assert.ok(before); chat.history.shift();
    const after = c.getVectorMemoryCandidates(chat).find(j => j.sourceMessageIds?.includes('y'));
    assert.equal(after.id, before.id); assert.equal(after.title, before.title); assert.equal(after.content, before.content);
});
test('manual index build avoids query embeddings and retrieval-only mode never builds missing sources', async () => {
    const { c, chat, calls } = fixture({ vectorRetrievalOnly: true }); chat.memoryJournals = [{ id: 'j', content: '海边约定' }];
    await c.getVectorMemoryContext(chat, 'ignored', undefined, { indexOnly: true, fullIndex: true });
    assert.equal(calls.length, 1); assert.match(JSON.stringify(calls[0].body.input), /海边/);
    chat.memoryJournals.push({ id: 'new', content: '尚未建库' });
    await c.getVectorMemoryContext(chat, '海边');
    assert.equal(calls.length, 2); assert.equal(c.getVectorMemoryDiagnostics(chat).pendingChunks, 1);
});
test('opt-in query cache avoids rebilling identical query and invalidates on query prefix changes', async () => {
    const { c, chat, calls } = fixture({ vectorQueryCache: true }); chat.memoryJournals = [{ id: 'j', content: '事实' }];
    await c.getVectorMemoryContext(chat, '相同问题'); await c.getVectorMemoryContext(chat, '相同问题');
    assert.equal(calls.length, 2);
    c.db.vectorMemoryApiSettings.queryPrefix = 'query: ';
    await c.getVectorMemoryContext(chat, '相同问题'); assert.equal(calls.length, 3);
});
test('hybrid recall can recover an exact rare Chinese name below vector threshold', async () => {
    const { c, chat } = fixture({ vectorHybridEnabled: true, vectorThreshold: 0.9, vectorTopK: 1 });
    chat.memoryJournals = [{ id: 'exact', title: '青岚', content: '青岚送了蓝色围巾。' }, { id: 'other', title: '午饭', content: '今天吃饭。' }];
    c.fetch = async (_u, init) => { const b = JSON.parse(init.body), texts = Array.isArray(b.input) ? b.input : [b.input];
        return { ok: true, json: async () => ({ data: texts.map(t => ({ embedding: t.includes('围巾') ? [0, 1] : [1, 0] })) }) }; };
    const context = await c.getVectorMemoryContext(chat, '青岚'); assert.match(context, /蓝色围巾/);
});

test('retrieval diagnostics distinguish passed hybrid matches excluded by final TopK from threshold failures', async () => {
    const { c, chat } = fixture({ vectorHybridEnabled: true, vectorThreshold: 0.9, vectorTopK: 1 });
    chat.memoryJournals = [{ id: 'first', title: '甲', content: '原始约定。' },
        { id: 'second', title: '乙', content: '另一项约定。' }];
    const text = await c.getVectorMemoryContext(chat, 'unrelated');
    assert.match(text, /原始约定/); assert.doesNotMatch(text, /另一项约定/);
    const excluded = c.getVectorMemoryDiagnostics(chat).excluded.find(item => item.id === 'second');
    assert.equal(excluded.stage, 'final-topk');
    assert.match(excluded.reason, /最终 TopK/);
});

test('retrieval diagnostics skip token-overbudget memories without injecting partial facts', async () => {
    const { c, chat } = fixture({ vectorTokenBudgetEnabled: true, vectorContextMaxTokens: 200 });
    chat.memoryJournals = [{ id: 'long', title: '海边', content: '我们约好海边再见。'.repeat(60) }];
    const text = await c.getVectorMemoryContext(chat, '海边');
    const diag = c.getVectorMemoryDiagnostics(chat);
    assert.equal(diag.selected.length, 0);
    assert.equal(text, '');
    assert.ok(diag.excluded.some(item => item.id === 'long' && item.stage === 'token-budget' && /跳过整条记忆/.test(item.reason)));
});
test('source dedup avoids recalling text already in the actual recent history window', async () => {
    const { c, chat } = fixture({ vectorDeduplicateSources: true, vectorStableSources: true });
    chat.history = [{ id: 'old', role: 'user', content: '旧约定' }, { id: 'now', role: 'user', content: '现在' }];
    chat.memoryJournals = [{ id: 'summary', title: '重复', content: '旧约定', sourceMessageIds: ['old'] }];
    const text = await c.getVectorMemoryContext(chat, '旧约定'); assert.equal(text, '');
});
test('confirmed current fact replacement wins current retrieval while explicit history keeps the older fact available', async () => {
    const { c, chat } = fixture({ vectorTopK: 1 });
    chat.memoryJournals = [{ id: 'old', title: '旧偏好', content: '我喜欢喝茶。' }, { id: 'new', title: '新偏好', content: '我不喜欢喝茶。' }];
    await addFactRelation(c, chat);
    const current = await c.getVectorMemoryContext(chat, '现在还喜欢喝茶吗');
    assert.match(current, /新偏好/);
    assert.doesNotMatch(current, /旧偏好/);
    assert.equal(c.getVectorMemoryDiagnostics(chat).factReplacement.queryMode, 'current');
    assert.equal(c.getVectorMemoryDiagnostics(chat).factReplacement.relations[0].oldSuppressed, true);
    const historical = await c.getVectorMemoryContext(chat, '以前当时喜欢喝茶吗');
    assert.match(historical, /旧偏好/);
    assert.equal(c.getVectorMemoryDiagnostics(chat).factReplacement.queryMode, 'historical');
    assert.equal(c.getVectorMemoryDiagnostics(chat).factReplacement.triggered, false);
    const datedHistorical = await c.getVectorMemoryContext(chat, '2025-04-03 当时喜欢喝茶吗');
    assert.match(datedHistorical, /旧偏好/);
    assert.equal(c.getVectorMemoryDiagnostics(chat).factReplacement.queryMode, 'historical');
});
test('old favorite stays unchanged and receives a bounded current-fact notice when both sides remain valid', async () => {
    const { c, chat } = fixture({ vectorTopK: 1, vectorContextBudgetEnabled: true, vectorContextMaxChars: 5000 });
    chat.memoryJournals = [{ id: 'old', title: '旧偏好'.repeat(18), content: '我喜欢喝茶。', isFavorited: true },
        { id: 'new', title: '新偏好'.repeat(18), content: '我不喜欢喝茶。' }];
    await addFactRelation(c, chat);
    const originals = chat.memoryJournals.map(item => [item.content, item.isFavorited]);
    const retrieved = await c.getVectorMemoryContext(chat, '现在还喜欢喝茶吗');
    const prompt = c.buildPromptWithVectorMemory(chat, () => 'BASE', retrieved);
    assert.match(prompt, /事实更替参考/);
    assert.match(prompt, /新偏好/);
    assert.deepEqual(chat.memoryJournals.map(item => [item.content, item.isFavorited]), originals);
    assert.equal(c.getVectorMemoryDiagnostics(chat).factReplacement.relations[0].oldAnnotated, true);
    chat.autoMemorySettings.vectorContextMaxChars = 200;
    assert.equal(c.getAutoMemorySettings(chat).vectorContextMaxChars, 200);
    assert.equal(c.getAutoMemorySettings(chat).vectorContextBudgetEnabled, true);
    assert.equal(c.fitMemoryFactReplacementNotices(chat, 'x'.repeat(300), [{ oldFavorited: true, newAvailable: true,
        superseding: { title: '新' }, superseded: { title: '旧' } }], c.getAutoMemorySettings(chat), vm.runInContext('VectorMemoryTools', c)).included.length, 0);
    const bounded = await c.getVectorMemoryContext(chat, '现在具体还喜欢喝茶吗');
    const boundedPrompt = c.buildPromptWithVectorMemory(chat, () => 'BASE', bounded);
    assert.doesNotMatch(boundedPrompt, /事实更替参考/);
    assert.notEqual(c.getVectorMemoryDiagnostics(chat).factReplacement.relations[0].oldAnnotated, true,
        'the notice is omitted when it would exceed the configured character budget');
});
test('legacy, unresolved, and coexist relations never suppress either fact', async () => {
    for (const kind of ['legacy', 'unresolved', 'coexist']) {
        const { c, chat } = fixture({ vectorTopK: 2 });
        chat.memoryJournals = [{ id: 'old', title: '旧偏好', content: '我喜欢喝茶。' }, { id: 'new', title: '新偏好', content: '我不喜欢喝茶。' }];
        await addFactRelation(c, chat, kind === 'legacy' ? 'changed' : kind, kind !== 'legacy');
        const context = await c.getVectorMemoryContext(chat, '现在喝茶吗');
        assert.match(context, /旧偏好/); assert.match(context, /新偏好/);
        assert.equal(c.getVectorMemoryDiagnostics(chat).factReplacement.triggered, false);
    }
});
test('replacement with a future effective date remains inactive until its date', async () => {
    const { c, chat } = fixture({ vectorTopK: 1 });
    chat.memoryJournals = [{ id: 'old', title: '旧偏好', content: '我喜欢喝茶。' }, { id: 'new', title: '新偏好', content: '我不喜欢喝茶。' }];
    const tomorrow = new Date(Date.now() + 86400000), date = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
    await addFactRelation(c, chat, 'changed', true, date);
    const context = await c.getVectorMemoryContext(chat, '现在喝茶吗');
    assert.match(context, /旧偏好/);
    assert.equal(c.getVectorMemoryDiagnostics(chat).factReplacement.triggered, false);
});
test('context budget truncates at complete sentence and respects total allowance', () => {
    const { c } = fixture(); const tool = vm.runInContext('VectorMemoryTools', c);
    assert.equal(tool.sentenceBudget('第一句。第二句很长很长。', 9), '第一句。');
    assert.equal(tool.sentenceBudget('没有标点很长', 3), '没有标');
    assert.equal(tool.sentenceBudget('😀😀😀', 3), '😀');
});
test('optional query rewrite falls back on failure and never sends persona or hidden text', async () => {
    const { c, chat, calls } = fixture({ vectorRewriteEnabled: true });
    chat.persona = 'SECRET PERSONA'; chat.memoryJournals = [{ id: 'j', content: '事实' }];
    c.db.vectorMemoryApiSettings = { ...c.db.vectorMemoryApiSettings, rewriteUrl: 'https://director.test/v1', rewriteKey: 'independent', rewriteModel: 'small' };
    const normal = c.fetch; c.fetch = async (u, init) => { if (u.includes('director')) { calls.push({ url: u, body: JSON.parse(init.body) }); throw Error('offline'); } return normal(u, init); };
    const context = await c.getVectorMemoryContext(chat, '那天见面'); assert.match(context, /事实/);
    assert.ok(!JSON.stringify(calls).includes('SECRET PERSONA'));
    assert.match(c.getVectorMemoryDiagnostics(chat).rewriteWarning, /原查询/);
});

test('source states use configured chunk size and malformed provenance is ignored', async () => {
    const { c, chat } = fixture({ vectorChunkSize: 200, vectorChunkOverlap: 0, vectorDeduplicateSources: true });
    chat.memoryJournals = [{ id: 'long', content: '海边约定。'.repeat(90), sourceMessageIds: {}, autoMemory: { sources: {} } }];
    assert.doesNotThrow(() => c.getVectorMemoryCandidates(chat));
    delete chat.memoryJournals[0].autoMemory;
    await c.getVectorMemoryContext(chat, 'ignored', undefined, { indexOnly: true, fullIndex: true });
    const row = c.getVectorMemorySourceStates(chat)[0]; assert.equal(row.status, 'valid'); assert.ok(row.totalChunks > 1);
});
test('F-248 index resume preview counts one embedding for five identical independent journals', async () => {
    const { c, chat, calls } = fixture({ vectorDeduplicateSources: false });
    chat.memoryJournals = Array.from({ length: 5 }, (_, i) => ({
        id: 'journal-' + i, title: '共同标题', content: '相同正文，各自保留独立来源。'
    }));
    const preview = c.getVectorMemoryIndexPreview(chat);
    assert.equal(preview.totalSources, 5);
    assert.equal(preview.newChunks, 1);
    assert.equal(preview.minimumBatches, 1);
    assert.equal(calls.length, 0);
    await c.getVectorMemoryContext(chat, 'ignored', undefined, { indexOnly: true, fullIndex: true });
    assert.equal(calls.length, preview.minimumBatches);
    const input = calls[0].body.input;
    assert.equal(Array.isArray(input) ? input.length : 1, preview.newChunks);
    assert.deepEqual(Array.from(c.getVectorMemorySourceStates(chat), row => row.status), Array(5).fill('valid'));
    assert.equal(c.getVectorMemoryIndexPreview(chat).newChunks, 0);
});

test('summary provenance covers raw floors and same-source copies while preserving unanchored independent memories', () => {
    const { c, chat } = fixture({ vectorDeduplicateSources: true, vectorStableSources: true });
    chat.maxMemory = 1;
    chat.history = [{ id: 'old', role: 'assistant', content: '曾相约海边' }, { id: 'new', role: 'user', content: '现在' }];
    chat.memoryJournals = [{ id: 'summary', content: '曾相约海边', sourceMessageIds: ['old'] }, { id: 'copy', content: '曾相约海边' }];
    assert.deepEqual(Array.from(c.getVectorMemoryCandidates(chat), x => x.id), ['summary', 'copy']);
    chat.memoryJournals[1].sourceMessageIds = ['old'];
    assert.deepEqual(Array.from(c.getVectorMemoryCandidates(chat), x => x.id), ['summary']);
    chat.memoryJournals[1].content += '，后来取消';
    assert.deepEqual(Array.from(c.getVectorMemoryCandidates(chat), x => x.id), ['summary', 'copy']);
});
test('bounded topK preserves strongest scores and tie order without sorting the full input', () => {
    const { c } = fixture(), tool = vm.runInContext('VectorMemoryTools', c);
    assert.equal(typeof tool.topK, 'function');
    const rows = [{ score: 1, id: 'a' }, { score: 3, id: 'b' }, { score: 3, id: 'c' }, { score: 0, id: 'd' }];
    assert.deepEqual(Array.from(tool.topK(rows, 2), x => x.id), ['b', 'c']); assert.equal(rows[0].id, 'a');
});
test('result cache avoids rewrite and query calls until source or settings changes', async () => {
    const { c, chat, calls } = fixture({ vectorQueryCache: true, vectorRewriteEnabled: true });
    chat.memoryJournals = [{ id: 'j', content: '过去约定' }];
    c.db.vectorMemoryApiSettings = { ...c.db.vectorMemoryApiSettings, rewriteUrl: 'https://director.test/v1', rewriteKey: 'key', rewriteModel: 'small' };
    const normal = c.fetch; c.fetch = async (url, init) => {
        if (url.includes('director')) { calls.push({ url }); return { ok: true, json: async () => ({ choices: [{ message: { content: '{"queries":["海边"]}' } }] }) }; }
        return normal(url, init);
    };
    const first = await c.getVectorMemoryContext(chat, '那天'); const n = calls.length;
    assert.equal(await c.getVectorMemoryContext(chat, '那天'), first); assert.equal(calls.length, n);
    chat.memoryJournals[0].content = '改为山顶';
    assert.match(await c.getVectorMemoryContext(chat, '那天'), /山顶/); assert.ok(calls.length > n);
});

test('optional chunk token budgets preserve text ranges and bound each embedding input', async () => {
    const { c, chat, calls } = fixture({ vectorChunkContextEnabled: true, vectorChunkTokenBudgetEnabled: true, vectorChunkMaxTokens: 100, vectorBatchMaxTokens: 200 });
    chat.memoryJournals = [{ id: 'j', title: '海边约定', timeline: '2026-03-12', category: '关系纪念',
        content: Array.from({ length: 100 }, (_, i) => `第${i}天海边约定。`).join('') }];
    await c.getVectorMemoryContext(chat, 'ignored', undefined, { indexOnly: true, fullIndex: true });
    const tool = vm.runInContext('VectorMemoryTools', c);
    assert.ok(calls.length > 1);
    for (const call of calls) {
        const texts = Array.isArray(call.body.input) ? call.body.input : [call.body.input];
        assert.ok(texts.every(text => tool.tokens(text) <= 100), 'per-document token budget');
        assert.ok(texts.reduce((n, text) => n + tool.tokens(text), 0) <= 200, 'total batch token budget');
        assert.ok(texts.every(text => text.includes('[时间线：2026-03-12 | 分类：关系纪念 | 标题：海边约定]')));
    }
    const chunks = chat.memoryVectorIndex.j.chunks;
    assert.equal(chunks[0].start, 0); assert.equal(chunks.at(-1).end, chat.memoryJournals[0].content.length);
});

test('independent index survives reloading legacy mirror and exports chat-only backups without extra embeddings', async () => {
    const { c, chat, calls } = fixture({ vectorExternalIndex: true });
    let saves = 0; c.saveData = async () => saves++;
    chat.memoryJournals = [{ id: 'j', content: '约定' }];
    await c.getVectorMemoryContext(chat, 'ignored', undefined, { indexOnly: true, fullIndex: true });
    assert.equal(saves, 0); assert.ok(chat.memoryVectorIndex.j);
    delete chat.memoryVectorIndex;
    const tool = vm.runInContext('VectorMemoryTools', c);
    const exported = { characters: [{ id: chat.id, activeArchiveId: chat.activeArchiveId, history: [], memoryJournals: structuredClone(chat.memoryJournals) }] };
    await tool.portableExport(exported);
    assert.ok(exported.characters[0].memoryVectorIndex?.j, 'chat-only backup carries independent index');
    await c.getVectorMemoryContext(chat, 'ignored', undefined, { indexOnly: true, fullIndex: true });
    assert.equal(calls.length, 1); assert.ok(chat.memoryVectorIndex.j);
    chat.activeArchiveId = 'b'; chat.memoryVectorIndex = {};
    await c.getVectorMemoryContext(chat, 'ignored', undefined, { indexOnly: true, fullIndex: true });
    assert.equal(calls.length, 2, 'different archive does not reuse unrelated index');
});
test('real storage chat-only projection materializes vectors without adding omitted contact configuration', async () => {
    const { c, chat } = fixture({ vectorExternalIndex: true }); c.window = {};
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/modules/storage.js'), 'utf8'), c);
    chat.memoryJournals = [{ id: 'j', content: '约定' }]; chat.statusPanel = { regexPattern: '<status>[\\s\\S]*?<\\/status>', currentStatusRaw: '在线' };
    await c.getVectorMemoryContext(chat, 'ignored', undefined, { indexOnly: true, fullIndex: true });
    const exported = { characters: [c.storageExportChat(chat, false, true, { includeVectorIndex: true })] };
    delete exported.characters[0].memoryVectorIndex;
    await vm.runInContext('VectorMemoryTools', c).portableExport(exported);
    assert.ok(exported.characters[0].memoryVectorIndex.j);
    assert.equal(exported.characters[0].autoMemorySettings, undefined);
    assert.equal(exported.characters[0].statusPanel.regexPattern, undefined);
});

test('total recalled token estimate includes fixed header and entry metadata', async () => {
    const { c, chat } = fixture({ vectorTokenBudgetEnabled: true, vectorContextMaxTokens: 100 });
    chat.memoryJournals = [{ id: 'j', title: '约定'.repeat(10), timeline: '未来周末', category: '往事', content: '海边约定。'.repeat(80) }];
    const context = await c.getVectorMemoryContext(chat, '约定'), tool = vm.runInContext('VectorMemoryTools', c);
    assert.ok(tool.tokens(context) <= 100, `full context uses ${tool.tokens(context)} estimated tokens`);
});

test('native rerank threshold excludes unscored omissions as well as low scores', async () => {
    const { c, chat } = fixture({ vectorRerankEnabled: true, vectorRerankThresholdEnabled: true, vectorRerankThreshold: 0.8 });
    c.db.vectorMemoryApiSettings = { ...c.db.vectorMemoryApiSettings, rerankModel: 'rank', rerankMode: 'native' };
    chat.memoryJournals = [{ id: 'a', content: '被评分的事实' }, { id: 'b', content: '未评分的事实' }];
    const normal = c.fetch; c.fetch = async (url, init) => url.includes('/rerank') ? { ok: true, json: async () => ({ results: [{ index: 0, relevance_score: 0.9 }] }) } : normal(url, init);
    const context = await c.getVectorMemoryContext(chat, '事实'); assert.match(context, /被评分/); assert.doesNotMatch(context, /未评分/);
});
test('result cache refreshes edited memory timeline and provenance', async () => {
    const { c, chat } = fixture({ vectorQueryCache: true }); chat.memoryJournals = [{ id: 'a', content: '约定', timeline: '周一' }];
    assert.match(await c.getVectorMemoryContext(chat, '约定'), /周一/);
    chat.memoryJournals[0].timeline = '周二'; assert.match(await c.getVectorMemoryContext(chat, '约定'), /周二/);
});

test('body-like tags embedded inside reasoning never become vector story text', () => {
    const { c, chat } = fixture({ vectorBodyTags: 'content' });
    assert.equal(c.cleanVectorStoryText(chat, '<thinking><content>隐藏的推理</content></thinking><content>真实剧情</content>'), '真实剧情');
});

test('portable index export rejects live edits during async read and mismatched exported source snapshots', async () => {
    for (const mutation of ['during-read', 'already-newer', 'api-change', 'settings-change']) {
        const { c, chat } = fixture({ vectorExternalIndex: true });
        chat.memoryJournals = [{ id: 'j', content: '旧约定' }];
        const exported = { characters: [structuredClone(chat)] };
        if (mutation === 'already-newer') chat.memoryJournals[0].content = '新约定';
        const fingerprint = c.vectorSourceFingerprint(chat);
        c.VectorIndexStore = { read: async () => {
            if (mutation === 'during-read') chat.memoryJournals[0].content = '新约定';
            if (mutation === 'api-change') c.db.vectorMemoryApiSettings.embeddingModel = 'new-model';
            if (mutation === 'settings-change') chat.autoMemorySettings.vectorBodyTags = 'new-tags';
            return { fingerprint: mutation === 'during-read' ? c.vectorSourceFingerprint(chat) : fingerprint, index: { j: { version: 2, chunks: [] } } };
        } };
        await vm.runInContext('VectorMemoryTools', c).portableExport(exported);
        assert.equal(exported.characters[0].memoryVectorIndex, undefined, mutation);
    }
});
test('incremental index preview counts new changed and removed chunks without embedding requests', async () => {
    const { c, chat, calls } = fixture(); chat.memoryJournals = [{ id: 'old', content: '旧事实' }, { id: 'same', content: '保留事实' }];
    await c.getVectorMemoryContext(chat, 'ignored', undefined, { indexOnly: true, fullIndex: true });
    const before = calls.length;
    chat.memoryJournals = [{ id: 'same', content: '保留事实' }, { id: 'new', content: '新增事实' }];
    const preview = c.getVectorMemoryIndexPreview(chat);
    assert.equal(preview.newChunks, 1); assert.equal(preview.reusedChunks, 1); assert.equal(preview.deletedChunks, 1); assert.equal(preview.minimumBatches, 1);
    assert.equal(calls.length, before);
    chat.memoryJournals[0].content = '修改后的事实';
    assert.equal(c.getVectorMemoryIndexPreview(chat).updatedSources, 1);
});
test('request cleaning cache reuses identical strings while deep commit guard still rejects in-place source edits', async () => {
    const { c, chat } = fixture(); chat.memoryJournals = [{ id: 'j', content: '<content>约定</content>' }];
    await c.getVectorMemoryContext(chat, '约定');
    assert.ok(c.getVectorMemoryDiagnostics(chat).cleaningCacheHits > 0);
    const normal = c.fetch;
    c.fetch = async (...args) => { const result = await normal(...args); chat.memoryJournals[0].content = '请求中被编辑'; return result; };
    await assert.rejects(c.getVectorMemoryContext(chat, '新的问题'), /变化|取消/);
    assert.equal(chat.memoryJournals[0].content, '请求中被编辑');
});
test('source permission revoked after retrieval is checked again before vector prompt injection', async () => {
    const { c, chat } = fixture(); let enabled = true;
    c.UvUStoryBridge = { allowedMemory: () => enabled };
    chat.memoryJournals = [{ id: 'j', source: 'sillytavern', bridgeReview: { status: 'approved', archiveId: 'a' }, content: '酒馆事实' }];
    const context = await c.getVectorMemoryContext(chat, '事实'); assert.match(context, /酒馆事实/);
    enabled = false;
    assert.equal(c.buildPromptWithVectorMemory(chat, () => 'BASE', context), 'BASE');
});
test('a result cache hit validates the new request identity instead of an old aborted request', async () => {
    const { c, chat, calls } = fixture({ vectorQueryCache: true });
    chat.memoryJournals = [{ id: 'j', content: '缓存中的有效约定' }];
    const old = new AbortController();
    const first = await c.getVectorMemoryContext(chat, '约定', old.signal);
    old.abort();
    const count = calls.length;
    const second = await c.getVectorMemoryContext(chat, '约定', new AbortController().signal);
    assert.equal(calls.length, count);
    assert.equal(second, first);
    assert.match(c.buildPromptWithVectorMemory(chat, () => 'BASE', second), /缓存中的有效约定/);
    chat.memoryJournals[0].content = '后来更正';
    assert.equal(c.buildPromptWithVectorMemory(chat, () => 'BASE', second), 'BASE');
});
test('failed embedding model migration keeps old versioned scope usable after restoring the old model', async () => {
    const { c, chat, calls } = fixture({ vectorExternalIndex: true }); chat.memoryJournals = [{ id: 'j', content: '约定' }];
    await c.getVectorMemoryContext(chat, 'ignored', undefined, { indexOnly: true, fullIndex: true });
    const apiBefore = structuredClone(c.db.vectorMemoryApiSettings), normal = c.fetch;
    const scope = vm.runInContext('VectorMemoryTools', c).indexScope(chat, c.vectorMemoryApiFingerprint(apiBefore));
    c.db.vectorMemoryApiSettings.embeddingModel = 'new-space'; c.fetch = async () => { throw new Error('fixture unavailable'); };
    await assert.rejects(c.getVectorMemoryContext(chat, 'ignored', undefined, { indexOnly: true, fullIndex: true }));
    assert.ok((await c.VectorIndexStore.read(scope)).index.j, 'old scope remains committed');
    c.db.vectorMemoryApiSettings = apiBefore; c.fetch = normal; const before = calls.length;
    await c.getVectorMemoryContext(chat, 'ignored', undefined, { indexOnly: true, fullIndex: true });
    assert.equal(calls.length, before, 'old vectors restored without repeating embedding');
});

test('external index rebuild detects a newer page commit and preserves its cache without paid retry', async () => {
    for (const rebuild of [false, true]) {
        const { c, chat, calls } = fixture({ vectorExternalIndex: true });
        chat.memoryJournals = [{ id: 'j', content: '约定' }];
        const scope = vm.runInContext('VectorMemoryTools', c).indexScope(chat, c.vectorMemoryApiFingerprint(c.resolveVectorMemoryApi()));
        const normal = c.fetch;
        c.fetch = async (...args) => {
            const result = await normal(...args);
            await c.VectorIndexStore.commit(scope, { peer: { version: 2, chunks: [{ key: 'peer', start: 0, end: 1, vector: [0, 1] }] } }, 'newer-page');
            return result;
        };
        await assert.rejects(c.getVectorMemoryContext(chat, 'ignored', undefined, { indexOnly: true, fullIndex: true, rebuild }), /索引已更新/);
        assert.equal(calls.length, 1); assert.equal((await c.VectorIndexStore.read(scope)).fingerprint, 'newer-page');
        assert.deepEqual(Object.keys(chat.memoryVectorIndex || {}), []); assert.equal(chat.memoryJournals[0].content, '约定');
    }
});
test('configured character chunks do not split UTF16 pairs', () => {
    const { c, chat } = fixture({ vectorChunkSize: 200, vectorChunkOverlap: 10 }), tool = vm.runInContext('VectorMemoryTools', c);
    const chunks = tool.chunks(chat, { title: '', content: 'a😀'.repeat(250) });
    for (const part of chunks) { assert.ok(!/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(part.text)); }
});

test('token chunk offsets still match source text with leading and overlapping whitespace', () => {
    const { c, chat } = fixture({ vectorChunkSize: 200, vectorChunkOverlap: 30, vectorChunkTokenBudgetEnabled: true, vectorChunkMaxTokens: 100 });
    const tool = vm.runInContext('VectorMemoryTools', c);
    const content = '   ' + ('海边约定。\n    ').repeat(60) + '终点。';
    const parts = tool.chunks(chat, { title: '', content });
    assert.ok(parts.length > 3);
    for (const part of parts) assert.equal(content.slice(part.start, part.end), part.text);
    assert.equal(parts[0].start, 3);
    assert.equal(parts.at(-1).end, content.length);
});

test('partial replacement keeps other facts and both facts remain available for mixed time queries', async () => {
    const { c, chat } = fixture({ vectorTopK: 2 });
    chat.memoryJournals = [{ id: 'old', title: '旧偏好', content: '我喜欢喝茶。' },
        { id: 'new', title: '新偏好', content: '我不喜欢喝茶。' }];
    await addFactRelation(c, chat);
    const [old, next] = chat.memoryJournals;
    const previous = old.memoryFactRelations[0];
    old.content += '我还喜欢骑车。';
    old.memoryFacts[0].sourceStamp = c.memoryFactSourceStamp(chat, old);
    const [left, right] = c.memoryFactRows(chat);
    previous.stamp = c.memoryFactSuggestions(chat, old.id)[0].stamp;
    assert.equal(left.journalId, old.id);
    assert.equal(right.journalId, next.id);
    const current = await c.getVectorMemoryContext(chat, '现在喜欢茶吗');
    assert.match(current, /我还喜欢骑车/);
    assert.doesNotMatch(current, /我喜欢喝茶/);
    assert.match(current, /我不喜欢喝茶/);
    const mixed = await c.getVectorMemoryContext(chat, '以前和现在分别喜欢茶吗');
    assert.match(mixed, /我喜欢喝茶/);
    assert.match(mixed, /我不喜欢喝茶/);
    assert.equal(c.getVectorMemoryDiagnostics(chat).factReplacement.queryMode, 'mixed');
    assert.equal(old.content, '我喜欢喝茶。我还喜欢骑车。');
});

test('an over-budget successor title is dropped instead of resurrecting an obsolete fact', async () => {
    const { c, chat } = fixture({ vectorTopK: 1, vectorContextBudgetEnabled: true, vectorContextMaxChars: 200 });
    chat.memoryJournals = [{ id: 'old', title: '旧偏好', content: '我喜欢喝茶。' },
        { id: 'new', title: '很长的新偏好标题'.repeat(30), content: '我不喜欢喝茶。' }];
    await addFactRelation(c, chat);
    const context = await c.getVectorMemoryContext(chat, '现在喜欢茶吗');
    assert.doesNotMatch(context, /我喜欢喝茶/);
    assert.match(context, /我不喜欢喝茶/);
    assert.ok(context.length <= 200);
    assert.equal(c.getVectorMemoryDiagnostics(chat).factReplacement.triggered, true);
    assert.equal(chat.memoryJournals[1].title, '很长的新偏好标题'.repeat(30));
});

test('replacement follows three facts even with reversed relation order and keeps cycles conservative', () => {
    const { c } = fixture();
    const entries = ['a', 'b', 'c'].map(id => ({journal: {id, content: id}}));
    const fact = id => ({key: id, journalId: id, fact: id});
    const relation = (from, to) => ({superseded: fact(from), superseding: fact(to)});
    const order = relations => Array.from(c.prioritizeMemoryFactEntries(entries, relations, new Map(), 'current').entries, entry => entry.journal.id);
    for (const relations of [[relation('a', 'b'), relation('b', 'c')], [relation('b', 'c'), relation('a', 'b')]]) {
        assert.deepEqual(order(relations), ['c', 'b', 'a']);
    }
    assert.deepEqual(order([relation('a', 'b'), relation('b', 'c'), relation('c', 'a')]), ['a', 'b', 'c']);
});

test('F-121 concurrent retrieval skips saving an unchanged external index', async () => {
    const { c, chat } = fixture({ vectorExternalIndex: true, vectorIndexBudgetEnabled: true, vectorIndexMaxBatches: 0 });
    chat.memoryJournals = [{ id: 'one', content: '公园约定' }, { id: 'two', content: '车站碰面' }];
    await c.getVectorMemoryContext(chat, '建立索引', undefined, { indexOnly: true, fullIndex: true });
    const scope = vm.runInContext('VectorMemoryTools', c).indexScope(chat, c.vectorMemoryApiFingerprint(c.resolveVectorMemoryApi()));
    const saved = await c.VectorIndexStore.read(scope);
    assert.deepEqual(Object.keys(saved.index), ['one', 'two']);
    await Promise.all([c.getVectorMemoryContext(chat, '公园'), c.getVectorMemoryContext(chat, '车站')]);
    assert.equal((await c.VectorIndexStore.read(scope)).updatedAt, saved.updatedAt);
    chat.memoryJournals.pop();
    await c.getVectorMemoryContext(chat, '现在还有什么约定？');
    const pruned = await c.VectorIndexStore.read(scope);
    assert.deepEqual(Object.keys(pruned.index), ['one']);
    assert.ok(pruned.updatedAt > saved.updatedAt);
});
