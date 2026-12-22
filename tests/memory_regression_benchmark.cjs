// Fixed, offline scenarios run through the production chat request path.
const { run, modes, cases, providers, recallFixture, systemText } = require('./vector_recall_benchmark.cjs');
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');

async function lifecycle(provider, name, mutate, prepare = () => {}, expectRecall = true) {
    const { c, chat, requests, errors } = recallFixture(provider);
    const sourceText = '约好周五还书。';
    chat.maxMemory = 1;
    chat.history = [
        { id: 'm', role: 'user', content: sourceText, timestamp: 1793808000000 },
        { id: 'q', role: 'user', content: '还书是哪天？', timestamp: 1793808001000 }
    ];
    chat.autoMemorySettings = { vectorSearchEnabled: true, vectorThreshold: 0, keepRecent: 100, vectorDeduplicateSources: true };
    chat.memoryJournals = [{ id: 'summary', title: '约定', content: sourceText, range: { start: 1, end: 1 }, autoMemory: {
        version: 1, kind: 'summary', committed: true, sources: [{ id: 'm', hash: c.autoMemoryMessageHash(chat.history[0]) }]
    } }];
    let vectorRequests = 0;
    c.requestMemoryEmbedding = async () => { vectorRequests++; return [1, 0]; };
    c.requestMemoryEmbeddings = async texts => { vectorRequests++; return texts.map(() => [1, 0]); };

    prepare({ chat, c });
    const scope = { ...chat };
    const getContext = c.getVectorMemoryContext;
    c.getVectorMemoryContext = async (...args) => {
        const text = await getContext(...args);
        if (expectRecall) assert.ok(text.includes(sourceText), name + ': expected a prepared source');
        else assert.equal(text, '', name + ': expected no eligible source');
        mutate({ chat, c });
        return text;
    };

    const started = performance.now();
    await c.getAiReply(chat.id, 'private', true);
    const stale = name === 'changed-archive' || name === 'removed-target-character';
    const cancelled = name === 'cancelled';
    assert.deepEqual(errors, cancelled ? ['Background Auto-Reply Error:: 回复已取消'] : [], provider + '/' + name);
    assert.equal(requests.length, stale || cancelled ? 0 : 1, provider + '/' + name);
    for (const request of requests) {
        assert.ok(!systemText(request, provider).includes(sourceText), name + ': invalid source in the system prompt');
        const bytes = JSON.stringify(request);
        if (name === 'already-visible') assert.equal(bytes.split(sourceText).length - 1, 1, 'keep the original history once');
        else assert.ok(!bytes.includes(sourceText), name + ': source must not enter the request');
    }
    const [row] = c.UvURequestDiagnostics.getRecalls(scope);
    assert.equal(row.applied, 0);
    assert.equal(row.phase, !expectRecall ? 'no-sources' : cancelled ? 'cancelled' : stale ? 'stale' : 'not-applied', provider + '/' + name);
    return { case: name, provider, mode: 'source-lifecycle', hit: true, precision: null, recall: null, reciprocalRank: null,
        correctAbstention: true, falseReferences: 0, repeatedReferences: 0, estimatedTokens: 0,
        requests: requests.length + vectorRequests, vectorRequests, milliseconds: +(performance.now() - started).toFixed(2) };
}

const changes = [
    ['edited', ({ chat }) => { chat.history[0].content += '后来取消。'; }],
    ['withdrawn', ({ chat }) => { chat.history[0].isWithdrawn = true; }],
    ['hidden', ({ chat }) => { chat.history[0].isHidden = true; }],
    ['context-disabled', ({ chat }) => { chat.history[0].isContextDisabled = true; }],
    ['deleted-message', ({ chat }) => { chat.history.shift(); }],
    ['changed-archive', ({ chat }) => { chat.activeArchiveId = 'other'; }],
    ['removed-target-character', ({ c }) => { c.db.characters = [{ id: 'other', history: [], memoryJournals: [] }]; }],
    ['retrieval-disabled', ({ chat }) => { chat.autoMemorySettings.vectorSearchEnabled = false; }],
    ['cancelled', ({ c }) => { assert.equal(c.stopAiReply(), true); }]
];

(async () => {
    for (const provider of providers) {
        for (const mode of modes) for (const query of cases.queries) console.log(JSON.stringify(await run(mode, query, provider)));
        for (const [name, change] of changes) console.log(JSON.stringify(await lifecycle(provider, name, change)));
        console.log(JSON.stringify(await lifecycle(provider, 'already-visible', () => {}, ({ chat }) => { chat.maxMemory = 20; }, false)));
        console.log(JSON.stringify(await lifecycle(provider, 'same-text-other-character', () => {}, ({ chat, c }) => {
            chat.memoryJournals[0].memorySourceTarget = { chatId: 'other-character', archiveId: 'a' };
            c.db.characters.push({ id: 'other-character', activeArchiveId: 'a', history: [],
                memoryJournals: [{ id: 'summary', title: '约定', content: chat.memoryJournals[0].content }] });
        }, false)));
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
