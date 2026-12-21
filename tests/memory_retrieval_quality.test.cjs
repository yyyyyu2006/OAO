const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm'), fs = require('node:fs'), path = require('node:path');
function fixture(settings = {}) {
    const chat = { id: 'quality', activeArchiveId: 'a', realName: '晴', myName: '我', maxMemory: 2,
        history: [], memoryJournals: [], autoMemorySettings: { enabled: true, keepRecent: 0, threshold: 1, batchSize: 3,
            mergeEnabled: false, ...settings } };
    const calls = [];
    const c = vm.createContext({ console, Date, URL, setTimeout, clearTimeout, AbortController,
        window: {}, document: { getElementById() { return null; }, addEventListener() {} },
        db: { characters: [chat], groups: [], worldBooks: [], apiSettings: { provider: 'newapi', url: 'https://fixture.invalid/v1', key: 'synthetic', model: 'summary' },
            vectorMemoryApiSettings: { provider: 'newapi', url: 'https://fixture.invalid/v1', key: 'synthetic', embeddingModel: 'fixed', batchSize: 16 } },
        saveData: async () => {}, getRandomValue: x => x,
        fetch: async (url, init) => { const body = JSON.parse(init.body); calls.push({ url, body });
            return { ok: true, json: async () => ({ data: (Array.isArray(body.input) ? body.input : [body.input]).map(() => ({ embedding: [1, 0] })) }) }; } });
    for (const name of ['utils', 'modules/journal', 'modules/vector_memory_tools', 'modules/auto_memory'])
        vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/' + name + '.js'), 'utf8'), c);
    c.fetchAiResponse = async () => { calls.push({ summary: true }); return '<title>测试</title><content>完整且保留来源的合成总结。</content>'; };
    return { c, chat, calls, tools: vm.runInContext('VectorMemoryTools', c) };
}
const ids = items => Array.from(items, x => x.id);
function history(chat, count) {
    chat.history = Array.from({ length: count }, (_, i) => ({ id: 'm' + i, role: i % 2 ? 'assistant' : 'user', content: '合成消息' + i, timestamp: 1700000000000 + i }));
}

test('smart manual ranges repartition by complete exchanges, explicit events and full input limits', () => {
    const { c, chat, calls } = fixture({ summarySmartBatchEnabled: true, batchSize: 4, summaryInputMaxTokens: 6000 }); history(chat, 8);
    const batches = c.planAutoMemoryRange(chat, 1, 8, 1, '5').batches;
    assert.deepEqual(Array.from(batches, rows => ids(rows)), [['m0', 'm1', 'm2', 'm3'], ['m4', 'm5', 'm6', 'm7']]);
    const split = c.planAutoMemoryRange(chat, 1, 8, 3).batches;
    assert.deepEqual(Array.from(split, rows => rows.length), [4, 4], 'requested count is a target; complete answers stay together');
    assert.throws(() => c.planAutoMemoryRange(chat, 1, 8, 2, '9'), /本次待整理来源/);
    assert.throws(() => c.planAutoMemoryRange(chat, 1, 8, 2, '5abc'), /整数/);
    chat.history[0].content = '很长的消息'.repeat(4000);
    assert.throws(() => c.planAutoMemoryRange(chat, 1, 8, 2), /不会截断或发出请求/);
    assert.equal(calls.length, 0);
});

test('confirmed alias dictionaries apply only to optional local lexical scoring and exact English names', async () => {
    const { tools } = fixture(), settings = { vectorVocabularyEnabled: true, vectorAliases: '许见青=小青,见青\nAnn=安', vectorWorkTerms: '量子海\n2026-11-22' };
    assert.equal(tools.lexical('小青', '许见青', settings), 1);
    assert.equal(tools.lexical('小青', '许见青'), 0);
    assert.ok(tools.lexical('安', 'Ann', settings) > 0);
    assert.equal(tools.lexical('安', 'Anna', settings), 0);
    assert.equal(tools.lexical('2026年11月22日', '2026-11-22', settings), 1);
    assert.ok((await tools.weightedLexical('小青', ['许见青在量子海。', '其他角色。'], () => {}, settings))[0] > 0);
    assert.throws(() => tools.vocabulary({ vectorAliases: '甲=小青\n乙=小青' }), /不同标准名/);
    assert.throws(() => tools.vocabulary({ vectorAliases: '缺少等号' }), /每行/);
});

test('source-aware coverage retains independent text, and anchored manual summaries recover source identity', () => {
    const { tools, chat } = fixture(); history(chat, 3);
    const journal = { content: '约好周五。后来取消。', startMessageId: 'm0', endMessageId: 'm1' };
    assert.deepEqual(ids(tools.sourceIds(journal, chat).map(id => ({ id }))), ['m0', 'm1']);
    assert.equal(tools.coveredBy(journal, [{ content: '约好周五。', sourceMessageIds: ['m0', 'm1'] }], chat), false);
    assert.equal(tools.coveredBy(journal, [{ content: journal.content, sourceMessageIds: ['other'] }], chat), false);
    assert.equal(tools.coveredBy(journal, [{ content: journal.content, sourceMessageIds: ['m0', 'm1'] }], chat), true);
});
test('smart summary batches preserve adjacent Q&A and keep legacy batches when disabled', () => {
    const { c, chat } = fixture(); history(chat, 6);
    assert.deepEqual(ids(c.getAutoMemoryPlan(chat).batch), ['m0', 'm1', 'm2']);
    chat.autoMemorySettings.summarySmartBatchEnabled = true;
    assert.deepEqual(ids(c.getAutoMemoryPlan(chat).batch), ['m0', 'm1']);
    chat.autoMemorySettings.batchSize = 1;
    assert.equal(c.getAutoMemoryPlan(chat).batch.length, 0);
    assert.match(c.getAutoMemoryPlan(chat).batchWarning, /连续问答/);
    assert.equal(chat.history.length, 6);
});
test('summary budget blocks oversized automatic and explicit-range calls without covering or truncating a message', async () => {
    const { c, chat, calls } = fixture({ summarySmartBatchEnabled: true, summaryInputMaxTokens: 500 }); history(chat, 2);
    chat.history[0].content = '原文不可截断。'.repeat(600);
    const original = JSON.stringify(chat.history);
    assert.equal(c.getAutoMemoryPlan(chat).batch.length, 0);
    const result = await c.runAutoMemory(chat.id, 'private', { force: true });
    assert.equal(result.count, 0); assert.equal(calls.length, 0);
    await c.runAutoMemory(chat.id, 'private', { range: { start: 1, end: 2, parts: 1 }, reviewOnly: true });
    assert.equal(calls.length, 0); assert.equal(chat.memoryJournals.length, 0);
    assert.equal(JSON.stringify(chat.history), original);
});
test('summary batch waits when answer is in recent protected region', () => {
    const { c, chat } = fixture({ summarySmartBatchEnabled: true, keepRecent: 1 }); history(chat, 2);
    assert.equal(c.getAutoMemoryPlan(chat).batch.length, 0);
    assert.match(c.getAutoMemoryPlan(chat).batchWarning, /保留区/);
});
test('offline summary fidelity cases retain source history and expose an omitted cancellation for review', async () => {
    const source = [
        { id: 'm1', role: 'user', content: '我答应于2026-12-10归还蓝色的书。', timestamp: 1700000000000 },
        { id: 'm2', role: 'assistant', content: '后来因我出差，取消归还安排。小林仍需联系图书馆。', timestamp: 1700000001000 }
    ];
    const criteria = ['2026-12-10', '取消归还安排', '小林仍需联系图书馆'];
    const cases = [
        { name: 'faithful', output: '我答应于2026-12-10归还蓝色的书。后来因我出差，取消归还安排。小林仍需联系图书馆。', expectedCoverage: 1 },
        { name: 'cancellation-omitted', output: '我答应于2026-12-10归还蓝色的书。小林仍需联系图书馆。', expectedCoverage: 2 / 3, warning: /否定|取消/ },
        { name: 'date-omitted', output: '我答应归还蓝色的书。后来因我出差，取消归还安排。小林仍需联系图书馆。', expectedCoverage: 2 / 3, warning: /日期/ },
        { name: 'owner-omitted', output: '我答应于2026-12-10归还蓝色的书。后来因我出差，取消归还安排。', expectedCoverage: 2 / 3, warning: /说话人/ }
    ];

    for (const item of cases) {
        const { c, chat } = fixture({ keepRecent: 0, threshold: 1, summaryQualityReviewEnabled: true });
        c.db.apiSettings.secondary = { enabled: true, url: 'https://summary.test/v1', key: 'synthetic', model: 'fixed', provider: 'newapi' };
        chat.history = structuredClone(source);
        const originalHistory = JSON.stringify(chat.history);
        c.fetchAiResponse = async () => `<title>事件记录</title><content>${item.output}</content>`;
        const result = await c.runAutoMemory(chat.id, 'private', {
            range: { start: 1, end: 2, parts: 1 }, reviewOnly: true, focus: 'commitments'
        });
        assert.equal(result.count, 1, `${item.name}: ${JSON.stringify(result)}`);
        const draft = chat.memoryJournals[0];
        const coverage = criteria.filter(fact => draft.content.includes(fact)).length / criteria.length;
        assert.equal(coverage, item.expectedCoverage, item.name);
        assert.equal(draft.qualityReview.status, 'pending', item.name);
        assert.equal(draft.autoMemory.committed, false, item.name);
        assert.equal(JSON.stringify(chat.history), originalHistory, item.name);
        assert.equal(c.getAutoMemoryState(chat).covered.size, 0, item.name);
        if (item.warning) {
            assert.ok(draft.qualityReview.warnings.some(warning => item.warning.test(warning)), item.name);
            assert.ok(draft.qualityReview.warnings.some(warning => /前后时间/.test(warning)));
        }
    }
});
test('weighted Chinese lexical scoring favors precise rare words and penalizes unrelated long text without padding no-match', async () => {
    const { tools } = fixture();
    const texts = ['明天约定去青鹭书店。', '明天约定。' + '无关背景。'.repeat(80), '明天约定去另一个地方。', '音乐设置'];
    const scores = await tools.weightedLexical('明天青鹭书店', texts);
    assert.ok(scores[0] > scores[1]); assert.ok(scores[0] > scores[2]); assert.equal(scores[3], 0);
    assert.ok(scores.every(n => Number.isFinite(n) && n >= 0 && n <= 1));
    const dates = await tools.weightedLexical('2026-11-22', ['2026-11-22', '2026-11-23']);
    assert.ok(dates[0] > dates[1]);
});
test('RRF fuses independent ranked routes with deterministic ties and never replaces cosine gate', async () => {
    const { c, chat, tools } = fixture({ vectorSearchEnabled: true, vectorHybridEnabled: true, vectorRRFEnabled: true, vectorThreshold: 1 });
    const hits = [ { id: 'vector', vectorScore: .99, lexical: .1 }, { id: 'both', vectorScore: .9, lexical: .8 }, { id: 'lexical', vectorScore: .1, lexical: .9 }, { id: 'middle', vectorScore: .5, lexical: .5 } ];
    const result = tools.fuseRanks(hits);
    assert.equal(result.sort((a,b) => b.score - a.score)[0].id, 'both');
    assert.equal(hits[0].score, undefined);
    chat.memoryJournals = [{ id: 'none', content: '音乐设置' }];
    c.fetch = async () => ({ ok: true, json: async () => ({ data: [{ embedding: [0, 1] }] }) });
    // Index and query vectors are deliberately orthogonal.
    let n = 0; c.requestMemoryEmbeddings = async () => [[0, 1]]; c.requestMemoryEmbedding = async () => { n++; return [1, 0]; };
    assert.equal(await c.getVectorMemoryContext(chat, '青鹭书店'), ''); assert.equal(n, 1);
    assert.equal(c.getVectorMemoryDiagnostics(chat).ranking, 'RRF名次融合');
});
test('opt-in exact date and title hints can rescue and rank the intended memory above the vector threshold', async () => {
    const { c, chat } = fixture({ vectorSearchEnabled: true, smartVectorQueryEnabled: true, vectorTopK: 1, vectorThreshold: 0.83 });
    chat.memoryJournals = [
        { id: 'event', title: '海边烟火', timeline: '2026-12-02T20:00:00+08:00', content: '那晚我们在海边看见烟火。' },
        { id: 'other', title: '另一段往事', timeline: '2026-12-03', content: '这是另一段与海边无关的回忆。' }
    ];
    c.scoreVectorMemoryChunks = async (_query, hits) => hits.map(hit => hit.journal.id === 'event' ? 0.75 : 0.82);
    const context = await c.getVectorMemoryContext(chat, '2026年12月2日，海边烟火');
    assert.match(context, /那晚我们在海边看见烟火/);
    assert.doesNotMatch(context, /另一段与海边无关/);
    assert.equal(c.getVectorMemoryDiagnostics(chat).selected[0].dateMatch, true);
    assert.equal(c.getVectorMemoryDiagnostics(chat).selected[0].titleMatch, true);
});
test('Chinese month/day and date-marked dotted shorthand use the same calendar key', () => {
    const { tools } = fixture();
    assert.equal(tools.resolveDateQuery('三月十二号').cacheKey, 'month-day:03-12');
    assert.equal(tools.resolveDateQuery('3.12日').cacheKey, 'month-day:03-12');
    assert.equal(tools.resolveDateQuery('版本 3.12'), null);
    for (const query of ['版本 2026.3.12 还能装吗', 'v2026.3.12 需要更新吗', '2026.3.12-beta 有问题吗', 'Windows 版本 2026.3.12.4 是什么']) {
        assert.equal(tools.resolveDateQuery(query), null, query);
    }
    assert.equal(tools.resolveDateQuery('2026.3.12 的照片').cacheKey, 'date:2026-03-12');
    assert.equal(tools.resolveDateQuery('版本 2026.3.12，3月13日安装的').cacheKey, 'month-day:03-13');
    assert.equal(tools.resolveDateQuery('二月三十日'), null);
});

test('date hints retain their bounded boost after RRF replaces the base relevance score', async () => {
    const { c, chat } = fixture({ vectorSearchEnabled: true, smartVectorQueryEnabled: true, vectorHybridEnabled: true,
        vectorRRFEnabled: true, vectorTopK: 1, vectorThreshold: 0.75 });
    chat.memoryJournals = [
        { id: 'other', title: '另一段回忆', timeline: '2026-12-03', content: '这段内容不包含日期线索。' },
        { id: 'event', title: '那场烟火', timeline: '2026-12-02', content: '这是目标回忆。' }
    ];
    c.scoreVectorMemoryChunks = async (_query, hits) => hits.map(hit => hit.journal.id === 'other' ? 0.9 : 0.8);
    const context = await c.getVectorMemoryContext(chat, '2026-12-02');
    assert.match(context, /这是目标回忆/);
    assert.doesNotMatch(context, /不包含日期线索/);
});
test('exact date hints do not bypass an enabled native rerank minimum score', async () => {
    const { c, chat } = fixture({ vectorSearchEnabled: true, smartVectorQueryEnabled: true, vectorRerankEnabled: true,
        vectorRerankThresholdEnabled: true, vectorRerankThreshold: 0.8, vectorThreshold: 0.95 });
    chat.memoryJournals = [{ id: 'event', title: '一段往事', timeline: '2026-12-02', content: '低相关的目标日期回忆。' }];
    c.db.vectorMemoryApiSettings.rerankModel = 'rank';
    c.db.vectorMemoryApiSettings.rerankMode = 'native';
    c.scoreVectorMemoryChunks = async (_query, hits) => hits.map(() => 0.2);
    const normal = c.fetch;
    c.fetch = async (url, init) => url.includes('/rerank') ? { ok: true, json: async () => ({ results: [{ index: 0, relevance_score: 0.2 }] }) } : normal(url, init);
    assert.equal(await c.getVectorMemoryContext(chat, '2026-12-02'), '');
});
test('smart date result cache invalidates when retrieval-only createdAt metadata changes', async () => {
    const { c, chat } = fixture({ vectorSearchEnabled: true, smartVectorQueryEnabled: true, vectorQueryCache: true, vectorThreshold: 0.9 });
    chat.memoryJournals = [{ id: 'event', title: '一件事', createdAt: new Date(2026, 11, 2, 12).getTime(), content: '日期命中的合成回忆。' }];
    c.scoreVectorMemoryChunks = async (_query, hits) => hits.map(() => 0.3);
    assert.match(await c.getVectorMemoryContext(chat, '2026-12-02'), /日期命中的合成回忆/);
    chat.memoryJournals[0].createdAt = new Date(2026, 11, 3, 12).getTime();
    assert.equal(await c.getVectorMemoryContext(chat, '2026-12-02'), '');
    assert.notEqual(c.getVectorMemoryDiagnostics(chat).resultCacheHit, true);
});
test('date-only recall uses source-validated confirmed facts and rejects invalidated annotations', async () => {
    async function lookup(factIsCurrent) {
        const { c, chat } = fixture({ vectorSearchEnabled: true, smartVectorQueryEnabled: true, vectorThreshold: 0.9 });
        const fact = { confirmed: true, period: 'range', from: '2026-03-10', to: '2026-03-15' };
        chat.memoryJournals = [{ id: 'event', title: '某段往事', createdAt: new Date(2026, 2, 1).getTime(),
            memoryFacts: [fact], content: '与春日安排有关的合成回忆。' }];
        c.memoryFactValid = (_chat, source, candidate) => factIsCurrent && source.id === 'event' && candidate === fact;
        c.scoreVectorMemoryChunks = async (_query, hits) => hits.map(() => 0.3);
        return c.getVectorMemoryContext(chat, '2026-03-12');
    }
    assert.match(await lookup(true), /与春日安排有关/);
    assert.equal(await lookup(false), '');
});
test('disabling smart query leaves date hints out of the legacy vector threshold path', async () => {
    const { c, chat } = fixture({ vectorSearchEnabled: true, vectorThreshold: 0.9 });
    chat.memoryJournals = [{ id: 'event', title: '海边烟火', timeline: '2026-12-02', content: '日期命中的合成回忆。' }];
    c.scoreVectorMemoryChunks = async (_query, hits) => hits.map(() => 0.3);
    assert.equal(await c.getVectorMemoryContext(chat, '2026-12-02 海边烟火'), '');
});
test('decay reorders only the enabled vector result and bypasses stale final result cache', async () => {
    async function retrieve(decayEnabled) {
        const { c, chat } = fixture({ vectorSearchEnabled: true, vectorThreshold: 0, vectorTopK: 1,
            memoryDecayEnabled: decayEnabled, memoryDecayGraceDays: 0, memoryDecayHalfLifeDays: 1, memoryDecayFloor: 0.1 });
        const now = Date.now();
        chat.memoryJournals = [
            { id: 'old', title: '旧事', content: '合成的共同主题旧记忆', createdAt: now - 100 * 86400000 },
            { id: 'new', title: '新事', content: '合成的共同主题新记忆', createdAt: now }
        ];
        c.scoreVectorMemoryChunks = async (_query, hits) => hits.map(hit => hit.journal.id === 'old' ? 0.9 : 0.8);
        const context = await c.getVectorMemoryContext(chat, '合成共同主题');
        return { c, chat, context };
    }
    const unchanged = await retrieve(false), adjusted = await retrieve(true);
    assert.match(unchanged.context, /共同主题旧记忆/);
    assert.match(adjusted.context, /共同主题新记忆/);
    const oldWeight = adjusted.c.getMemoryDecayWeight(adjusted.chat.memoryJournals[0], adjusted.c.getAutoMemorySettings(adjusted.chat));
    assert.equal(oldWeight < 0.2, true);
    assert.equal(adjusted.c.getVectorMemoryDiagnostics(adjusted.chat).selected[0].decayWeight > 0.99, true);
    assert.equal(adjusted.c.getVectorMemoryDiagnostics(adjusted.chat).selected[0].effectiveScore > 0.7, true);
    await adjusted.c.getVectorMemoryContext(adjusted.chat, '合成共同主题');
    assert.notEqual(adjusted.c.getVectorMemoryDiagnostics(adjusted.chat).resultCacheHit, true);
});
test('decay remains effective after reranking and trial retrieval never changes recall metadata', async () => {
    const { c, chat } = fixture({ vectorSearchEnabled: true, vectorThreshold: 0, vectorTopK: 1,
        vectorRerankEnabled: true, memoryDecayEnabled: true, memoryRecallRefreshEnabled: true,
        memoryDecayGraceDays: 0, memoryDecayHalfLifeDays: 1, memoryDecayFloor: 0.1 });
    const now = Date.now();
    const old = { id: 'old', title: '旧事', content: '同一主题的旧记忆', createdAt: now - 100 * 86400000 };
    const fresh = { id: 'fresh', title: '新事', content: '同一主题的新记忆', createdAt: now };
    chat.memoryJournals = [old, fresh];
    c.scoreVectorMemoryChunks = async (_query, hits) => hits.map(hit => hit.journal.id === 'old' ? 0.9 : 0.8);
    c.rerankMemoryCandidates = async (_query, ranked, _config, _signal, state) => {
        state.executed = true;
        return [...ranked].sort((a, b) => a.journal.id === 'old' ? -1 : 1).map(item => ({ ...item, rerankScore: 0.9 }));
    };
    const reranked = await c.getVectorMemoryContext(chat, '同一主题');
    assert.match(reranked, /同一主题的新记忆/);
    assert.equal(old.recallCount, undefined);
    assert.equal(old.lastRecalledAt, undefined);

    const before = chat.memoryJournals.map(item => ({ ...item }));
    let report;
    await c.getVectorMemoryContext(chat, '同一主题', undefined, { trial: result => { report = result; } });
    assert.ok(report);
    assert.deepEqual(chat.memoryJournals, before, 'trial lookup must leave stored metadata untouched');
});
test('source diversity offers another source before a second copy and does not permanently discard unique content', async () => {
    const { c, chat } = fixture({ vectorSearchEnabled: true, vectorDiversityEnabled: true, vectorTopK: 2, vectorThreshold: 0 });
    chat.memoryJournals = [ { id: 'a', sourceMessageIds: ['s'], content: '约定地点' }, { id: 'b', sourceMessageIds: ['s'], content: '约定时间' }, { id: 'c', sourceMessageIds: ['t'], content: '另一件事' } ];
    await c.getVectorMemoryContext(chat, '约定');
    assert.deepEqual(ids(c.getVectorMemoryDiagnostics(chat).selected), ['a', 'c']);
    chat.memoryJournals.pop(); await c.getVectorMemoryContext(chat, '约定');
    assert.deepEqual(ids(c.getVectorMemoryDiagnostics(chat).selected), ['a', 'b']);
});
test('source links do not erase details lost by summaries or an explicitly favorited copy', () => {
    const { c, chat } = fixture({ vectorDeduplicateSources: true, vectorStableSources: true }); chat.maxMemory = 1;
    chat.history = [{ id: 'old', role: 'user', content: '约定周日归还蓝色的书。后来取消了归还安排。' }, { id: 'new', role: 'user', content: '现在' }];
    chat.memoryJournals = [{ id: 'short', content: '约定周日归还蓝色的书。', sourceMessageIds: ['old'] },
        { id: 'favorite', content: '约定周日归还蓝色的书。', sourceMessageIds: ['old'], isFavorited: true }];
    assert.ok(ids(c.getVectorMemoryCandidates(chat)).includes('message:old'));
    assert.ok(ids(c.getVectorMemoryCandidates(chat)).includes('favorite'));
    chat.maxMemory = 2; chat.memoryJournals[0].content = '约定周日归还蓝色的书。另有独有事实。';
    assert.ok(ids(c.getVectorMemoryCandidates(chat)).includes('short'));
});
test('neighbor expansion retains following cancellation, bounds readable old-message neighbors and applies an atomic budget', async () => {
    const { c, chat, tools } = fixture({ vectorSearchEnabled: true, vectorThreshold: 0, vectorStableSources: true, vectorNeighborExpansionEnabled: true });
    const source = '前一件事。周日归还蓝色的书。后来取消了归还安排。其他内容。';
    const start = source.indexOf('周日'), end = source.indexOf('后来');
    const range = tools.expandRange(source, { start, end });
    assert.match(source.slice(range.start, range.end), /后来取消/);
    history(chat, 4); chat.maxMemory = 0;
    chat.history[1].isWithdrawn = true; chat.history[2].content = '答应。'; chat.history[3].content = '后来取消。';
    const candidates = c.getVectorMemoryCandidates(chat), pair = candidates.find(row => row.id === 'message:m2');
    assert.deepEqual(Array.from(pair.sourceMessageIds), ['m2', 'm3']);
    chat.memoryJournals = [{ id: 'large', content: '答应。' + '后来取消安排。'.repeat(40) }]; chat.history = [];
    Object.assign(chat.autoMemorySettings, { vectorContextBudgetEnabled: true, vectorContextMaxChars: 200 });
    assert.equal(await c.getVectorMemoryContext(chat, '答应'), '');
    assert.ok(c.getVectorMemoryDiagnostics(chat).excluded.some(item => /跳过整条记忆/.test(item.reason)));
});
test('character and token budgets skip an oversized memory as a whole and continue with a shorter source', async () => {
    for (const budget of [
        { vectorContextBudgetEnabled: true, vectorContextMaxChars: 200 },
        { vectorTokenBudgetEnabled: true, vectorContextMaxTokens: 300 }
    ]) {
        const { c, chat } = fixture({ vectorSearchEnabled: true, vectorThreshold: 0, vectorTopK: 2, ...budget });
        const long = { id: 'long', title: '长记忆', content: '事情曾约定周五完成。后来双方取消了原计划。' + '附加背景。'.repeat(80) };
        const short = { id: 'short', title: '短记忆', content: '独立事实已确认。' };
        chat.memoryJournals = [long, short];
        c.scoreVectorMemoryChunks = async (_query, hits) => hits.map(hit => hit.journal.id === 'long' ? 0.99 : 0.9);

        const context = await c.getVectorMemoryContext(chat, '约定与事实');
        const diagnostics = c.getVectorMemoryDiagnostics(chat);

        assert.doesNotMatch(context, /事情曾约定|后来双方取消|附加背景/);
        assert.match(context, /独立事实已确认/);
        assert.deepEqual(Array.from(diagnostics.selected, item => item.id), ['short']);
        assert.ok(diagnostics.excluded.some(item => item.id === 'long' && /完整记忆|整条记忆/.test(item.reason)));
    }
});
test('default TopK backfills after favorite deduplication or a complete memory is rejected by budget', async () => {
    for (const mode of ['favorite', 'character-budget']) {
        const { c, chat } = fixture({ vectorSearchEnabled: true, vectorTopK: 1, vectorThreshold: 0,
            vectorDeduplicateSources: true, vectorContextBudgetEnabled: mode === 'character-budget', vectorContextMaxChars: 200 });
        chat.memoryJournals = [
            { id: 'first', title: '第一候选', content: mode === 'favorite' ? '已经收藏的完整事实。' : '超预算的完整记忆。'.repeat(60), isFavorited: mode === 'favorite' },
            { id: 'second', title: '可用候选', content: '符合预算且可注入的完整事实。' }
        ];
        c.scoreVectorMemoryChunks = async (_query, hits) => hits.map(hit => hit.journal.id === 'first' ? 0.99 : 0.90);

        const context = await c.getVectorMemoryContext(chat, '查询相关记忆');
        c.buildPromptWithVectorMemory(chat, () => 'BASE', context);

        assert.match(c.getInjectedVectorMemoryContext(chat, context), /可用候选/);
        assert.deepEqual(Array.from(c.getVectorMemoryDiagnostics(chat).injectedIds), ['second']);
    }
});
test('a backfilled replacement suppresses its favorited source during the same prompt build', async () => {
    const { c, chat } = fixture({ vectorSearchEnabled: true, vectorTopK: 1, vectorThreshold: 0, vectorDeduplicateSources: true });
    chat.memoryJournals = [
        { id: 'favorite-candidate', title: '已收藏候选', content: '已收藏候选事实。', isFavorited: true },
        { id: 'old-favorite', title: '旧收藏', content: '旧事实。', isFavorited: true, vectorSupersededBy: 'replacement' },
        { id: 'replacement', title: '新替代记忆', content: '已确认的新事实。' }
    ];
    c.scoreVectorMemoryChunks = async (_query, hits) => hits.map(hit => hit.journal.id === 'favorite-candidate' ? 0.99 : 0.90);

    const context = await c.getVectorMemoryContext(chat, '查询相关记忆');
    const prompt = c.buildPromptWithVectorMemory(chat, () => {
        const favorites = c.getContextMemoryJournals(chat);
        return `BASE ${favorites.map(item => item.id).join(',')}`;
    }, context);

    assert.match(c.getInjectedVectorMemoryContext(chat, context), /已确认的新事实/);
    assert.doesNotMatch(prompt, /old-favorite/);
    assert.deepEqual(Array.from(c.getVectorMemoryDiagnostics(chat).injectedIds), ['replacement']);
});
test('new empty retrieval and cache reuse cannot inherit an earlier assembled injection state', async () => {
    const { c, chat } = fixture({ vectorSearchEnabled: true, vectorThreshold: 0, vectorQueryCache: true });
    chat.memoryJournals = [{ id: 'note', content: '合成事实' }];
    const context = await c.getVectorMemoryContext(chat, '合成');
    c.buildPromptWithVectorMemory(chat, () => 'BASE', context);
    assert.equal(c.getVectorMemoryDiagnostics(chat).injectedIds.length, 1);
    await c.getVectorMemoryContext(chat, '合成');
    assert.equal(c.getVectorMemoryDiagnostics(chat).resultCacheHit, true);
    assert.equal(c.getVectorMemoryDiagnostics(chat).injectedIds.length, 0);
    chat.memoryJournals = []; await c.getVectorMemoryContext(chat, '合成');
    assert.equal(c.getVectorMemoryDiagnostics(chat).selected.length, 0);
    assert.equal(c.getVectorMemoryDiagnostics(chat).injectedIds.length, 0);
});
test('a skipped greeting clears the previous prepared retrieval sources without a second lookup', async () => {
    const { c, chat, calls } = fixture({ vectorSearchEnabled: true, vectorThreshold: 0 });
    chat.memoryJournals = [{ id: 'note', title: '旧事', content: '过去的合成事实' }];
    const context = await c.getVectorMemoryContext(chat, '合成事实');
    const prompt = c.buildPromptWithVectorMemory(chat, () => 'BASE', context);
    assert.equal(c.getPreparedVectorMemorySources(chat, prompt).length, 1);
    const embeddingsBeforeSkip = calls.length;

    c.clearPreparedVectorMemoryRecall(chat, 'plain-greeting-or-symbol');

    assert.equal(c.getPreparedVectorMemorySources(chat, prompt).length, 0);
    assert.equal(calls.length, embeddingsBeforeSkip);
    assert.equal(c.getVectorMemoryDiagnostics(chat).queryState, 'skipped');
    assert.equal(c.getVectorMemoryDiagnostics(chat).injectedIds.length, 0);
});
test('copy report strips all raw text and configuration secrets and source navigation refuses edited originals', async () => {
    const { c, chat } = fixture({ vectorSearchEnabled: true, vectorThreshold: 0 });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/modules/memory_library.js'), 'utf8'), c);
    chat.memoryJournals = [{ id: 'PERSONAL-ID', title: 'PRIVATE-TITLE', content: 'PRIVATE-CONTENT' }];
    c.db.vectorMemoryApiSettings.key = 'PRIVATE-KEY';
    const context = await c.getVectorMemoryContext(chat, 'PRIVATE-QUERY');
    const diag = c.getVectorMemoryDiagnostics(chat), report = JSON.stringify(c.getRedactedVectorMemoryReport(chat));
    for (const word of ['PERSONAL-ID', 'PRIVATE-TITLE', 'PRIVATE-CONTENT', 'PRIVATE-KEY', 'PRIVATE-QUERY', 'fixture.invalid']) assert.ok(!report.includes(word));
    assert.equal(c.getRedactedVectorMemoryReport(chat).preparedSourceKeys.length, 0);
    assert.match(c.memoryVectorSourcePreview(chat, diag.selected[0], diag.sourceSnapshot), /PRIVATE-CONTENT/);
    c.buildPromptWithVectorMemory(chat, () => 'BASE', context);
    assert.equal(c.getRedactedVectorMemoryReport(chat).preparedSourceKeys.length, 1);
    chat.memoryJournals[0].content = 'UPDATED';
    assert.match(c.memoryVectorSourcePreview(chat, diag.selected[0], diag.sourceSnapshot), /已变化/);
    assert.equal(c.getRedactedVectorMemoryReport(chat).sourceSnapshotCurrent, false);
});
test('redacted report summarizes memory review and source validity without exporting source details', () => {
    const { c, chat } = fixture();
    chat.history = [{ id: 'private-message-id', role: 'user', content: 'PRIVATE-SOURCE-TEXT' }];
    const validHash = c.autoMemoryMessageHash(chat.history[0]);
    chat.memoryJournals = [
        { id: 'private-summary-id', title: 'PRIVATE-SUMMARY-TITLE', content: 'PRIVATE-SUMMARY-TEXT', range: { start: 1, end: 1 },
            autoMemory: { version: 1, kind: 'summary', committed: true, sources: [{ id: 'private-message-id', hash: validHash }] },
            qualityReview: { status: 'approved' } },
        { id: 'private-pending-id', title: 'PRIVATE-PENDING-TITLE', content: 'PRIVATE-PENDING-TEXT',
            autoMemory: { version: 1, kind: 'summary', committed: false, sources: [{ id: 'private-message-id', hash: validHash }] },
            qualityReview: { status: 'pending' } },
        { id: 'private-manual-id', title: 'PRIVATE-MANUAL-TITLE', content: 'PRIVATE-MANUAL-TEXT' }
    ];
    const report = c.getRedactedVectorMemoryReport(chat), serialized = JSON.stringify(report);
    assert.deepEqual(JSON.parse(JSON.stringify(report.memoryOverview)), {
        total: 3,
        byOrigin: { summary: 2, merged: 0, manual: 1, sillytavern: 0, characterMemo: 0, other: 0 },
        byReview: { pending: 1, approved: 1, notRequired: 1 },
        automaticValidity: { valid: 1, invalid: 1 },
        sourceAccess: { allowed: 3, unavailable: 0 }
    });
    for (const privateValue of ['private-message-id', 'private-summary-id', 'PRIVATE-SOURCE-TEXT', 'PRIVATE-SUMMARY-TITLE', 'PRIVATE-SUMMARY-TEXT', 'PRIVATE-PENDING-TEXT', 'PRIVATE-MANUAL-TEXT']) {
        assert.ok(!serialized.includes(privateValue), `report must not include ${privateValue}`);
    }
});
