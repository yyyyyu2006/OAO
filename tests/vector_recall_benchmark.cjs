// No real APIs. Synthetic quality contract, not a provider leaderboard.
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks'), cases = require('./fixtures/vector-recall-cases.json');
const { fixture, current } = require('./helpers/chat_request_fixture.cjs');
const providers = ['newapi', 'gemini'];
const vectorOrigin = 'https://fixture.invalid';
function recallFixture(provider) {
    const scenario = fixture(current, provider, 'uwu', 'private');
    const { c, chat, errors } = scenario;
    chat.id = c.currentChatId = 'fixture';
    c.URL = URL;
    c.console.error = (label, error) => errors.push(String(label) + ': ' + (error?.message || error));
    c.localStorage = { getItem: () => 'true' };
    vm.runInContext(fs.readFileSync(path.join(current, 'js/modules/request_memory_diagnostics.js'), 'utf8'), c);
    c.db.vectorMemoryApiSettings = { provider: 'newapi', url: vectorOrigin, key: 'fixture', embeddingModel: 'fixed', batchSize: 16 };
    c.saveData = async () => {};
    c.handleAiReplyContent = async () => true;
    return scenario;
}
function systemText(body, provider) {
    return provider === 'gemini' ? body.system_instruction.parts.map(part => part.text).join('\n') :
        body.messages.filter(message => message.role === 'system').map(message => message.content).join('\n');
}
async function run(mode, query, provider = 'newapi') {
    const { c, chat, requests, errors } = recallFixture(provider);
    chat.history = [{ id: 'query', role: 'user', content: query.text, timestamp: 1793808000000 }];
    chat.memoryJournals = cases.documents.map(({ vector, ...journal }) => journal);
    chat.autoMemorySettings = { vectorSearchEnabled: true, vectorTopK: query.topK || 1, vectorThreshold: query.threshold ?? .8, keepRecent: 1,
        vectorHybridEnabled: mode !== 'cosine', vectorRerankEnabled: mode === 'hybrid+rerank', vectorRewriteEnabled: mode === 'hybrid+rewrite',
        vectorRRFEnabled: mode.includes('rrf'), vectorWeightedLexicalEnabled: mode.includes('weighted') };
    Object.assign(c.db.vectorMemoryApiSettings, {
        ...(mode === 'hybrid+rerank' ? { rerankModel: 'fixture-rerank', rerankMode: 'native' } : {}),
        rewriteUrl: vectorOrigin, rewriteKey: 'fixture', rewriteModel: 'fixture-rewrite'
    });
    const fetchChat = c.fetch;
    let vectorRequests = 0;
    c.fetch = async (url, init) => {
        if (new URL(url).origin !== vectorOrigin) return fetchChat(url, init);
        vectorRequests++;
        const body = JSON.parse(init.body);
        let payload;
        if (url.endsWith('/chat/completions')) {
            payload = { choices: [{ message: { content: JSON.stringify({ queries: [query.text] }) } }] };
        } else if (url.endsWith('/rerank')) {
            payload = { results: body.documents.map((text, index) => ({ index, relevance_score: cases.documents.some(doc =>
                query.expected.includes(doc.id) && text.includes(doc.content)) ? .95 : .1 })) };
        } else {
            assert.ok(url.endsWith('/embeddings'), url);
            const values = Array.isArray(body.input) ? body.input : [body.input];
            payload = { data: values.map(text => ({ embedding: cases.documents.find(doc => text.includes(doc.content))?.vector || query.vector })) };
        }
        return { ok: true, json: async () => payload };
    };
    const started = performance.now();
    await c.getAiReply(chat.id, 'private', true);
    assert.deepEqual(errors, []);
    assert.equal(requests.length, 1, '(' + provider + ') ' + query.kind);
    const prompt = systemText(requests[0], provider);
    const diagnostic = c.UvURequestDiagnostics.get(chat);
    const [row] = c.UvURequestDiagnostics.getRecalls(chat);
    assert.equal(diagnostic.attemptId, row.attemptId);
    assert.equal(row.delivery, 'completed');
    const expected = new Set(query.expected);
    const found = cases.documents.filter(doc => prompt.includes(doc.content)).map(doc => doc.id);
    const vector = c.getVectorMemoryDiagnostics(chat).injectedContext || '';
    if (vector) assert.ok(prompt.includes(vector));
    const sources = Array.from(row.sources, source => source.id);
    assert.deepEqual([...sources].sort(), [...found].sort(), 'diagnostic sources differ from assembled request');
    const order = found.sort((a, b) => sources.indexOf(a) - sources.indexOf(b));
    assert.equal(found.length, expected.size, [provider, mode, query.kind, row.phase, row.reason, c.getVectorMemoryDiagnostics(chat).error].join(' / '));
    assert.ok(found.every(id => expected.has(id)), 'false reference ' + query.kind + '/' + mode);
    const relevant = found.filter(id => expected.has(id)).length, first = order.findIndex(id => expected.has(id));
    const repeatedReferences = cases.documents.reduce((sum, doc) => sum + Math.max(0, prompt.split(doc.content).length - 2), 0);
    assert.equal(repeatedReferences, 0, query.kind + '/' + mode);
    return { case: query.kind, provider, mode, hit: expected.size ? found.some(id => expected.has(id)) : found.length === 0,
        precision: found.length ? relevant / found.length : null, recall: expected.size ? relevant / expected.size : null,
        reciprocalRank: first >= 0 ? 1 / (first + 1) : expected.size ? 0 : null, correctAbstention: !expected.size && !found.length,
        falseReferences: found.filter(id => !expected.has(id)).length,
        repeatedReferences,
        eligible: row.eligible, prepared: row.prepared, applied: row.applied,
        estimatedTokens: vm.runInContext('VectorMemoryTools', c).tokens(vector), requests: requests.length + vectorRequests, vectorRequests,
        milliseconds: +(performance.now() - started).toFixed(2) };
}
const modes = ['cosine', 'hybrid', 'hybrid+rerank', 'hybrid+rewrite', 'hybrid+weighted', 'hybrid+rrf', 'hybrid+rrf+weighted'];
module.exports = { run, modes, cases, providers, recallFixture, systemText };
if (require.main === module) (async () => { for (const provider of providers) for (const mode of modes) for (const query of cases.queries) console.log(JSON.stringify(await run(mode, query, provider))); })().catch(error => { console.error(error); process.exitCode = 1; });
