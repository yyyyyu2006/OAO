const { test } = require('node:test');
const assert = require('node:assert/strict');
const { recallFixture, systemText } = require('./vector_recall_benchmark.cjs');

function setup(settings = {}) {
    const f = recallFixture('newapi'), { chat, c } = f;
    chat.history = [{ id: 'user', role: 'user', content: '下班去哪里喝茶？', timestamp: 1793808000000 }];
    chat.autoMemorySettings = { vectorSearchEnabled: true, vectorThreshold: .8, vectorTopK: 1, keepRecent: 100, ...settings };
    chat.memoryJournals = [
        { id: 'a', title: '安静的老茶馆', content: '东桥老街的茶馆周末开放。' },
        { id: 'b', title: '热闹的轻食店', content: '西桥公园的茶屋周末营业。' }
    ];
    const counts = { query: 0, documents: 0 };
    c.requestMemoryEmbedding = async () => { counts.query++; return [1, 0]; };
    c.requestMemoryEmbeddings = async texts => { counts.documents++; return texts.map(text => text.includes('东桥') ? [1, 0] : [.99, .1]); };
    c.captureChatSendTarget = () => ({ chatId: chat.id, type: 'private' });
    c.isChatTargetVisible = c.isChatSendTargetValid = () => true;
    c.showToast = () => {};
    c.showRegenerateGuidanceDialog = async () => '';
    let replies = 0;
    c.handleAiReplyContent = async (...args) => {
        const regeneration = args.at(-1);
        if (regeneration) chat.history.splice(0, chat.history.length, ...chat.history.filter(message => !regeneration.messages.has(message)));
        chat.history.push({ id: 'reply-' + ++replies, role: 'assistant', content: '知道了', timestamp: 1793808001000 + replies });
        if (regeneration) regeneration.committed = true;
        return true;
    };
    return { ...f, counts };
}

test('evidence refinement admits by original score, collapses exact same-source passages and keeps reversals', async () => {
    const { c, chat, requests, errors } = setup({ vectorEvidenceRefinementEnabled: true, vectorHybridEnabled: true, vectorRRFEnabled: true, vectorTopK: 4 });
    chat.maxMemory = 1;
    chat.history.unshift({ id: 'past', role: 'user', content: '当时提到两件事。' });
    const duplicate = { ...chat.memoryJournals[0], id: 'copy', sourceMessageIds: ['past'] };
    chat.memoryJournals[0].sourceMessageIds = ['past'];
    chat.memoryJournals.push(duplicate, { ...duplicate, id: 'cancel', content: '东桥老街的茶馆周末开放。后来通知取消了。' },
        { ...duplicate, id: 'unrelated', title: '着陆记录', content: '没有相干词的火箭档案。', sourceMessageIds: [] });
    c.requestMemoryEmbeddings = async texts => texts.map(text => text.includes('火箭') ? [0, 1] : [1, 0]);
    await c.getAiReply(chat.id, 'private');
    assert.deepEqual(errors, []);
    assert.match(systemText(requests[0], 'newapi'), /后来通知取消了/);
    assert.doesNotMatch(systemText(requests[0], 'newapi'), /火箭/);
    const diag = c.getVectorMemoryDiagnostics(chat);
    assert.ok(diag.excluded.some(item => item.id === 'copy' && item.stage === 'duplicate-source'));
    assert.ok(diag.injectedIds.includes('cancel'));
});

test('feedback is idempotent, scoped, reversible, and never demotes a named source', async () => {
    const { c, chat, errors } = setup({ vectorFeedbackOrderEnabled: true });
    c.handleAiReplyContent = async () => true;
    const recorder = c.UvURequestDiagnostics;
    await c.getAiReply(chat.id, 'private');
    const [first] = recorder.getRecalls(chat), [source] = first.sources;
    assert.equal(source.id, 'a');
    const mark = value => recorder.setRecallFeedback(chat, 'private', first.attemptId, source.id, source.revision, value);
    assert.equal(mark('useful'), true);
    assert.equal(mark('irrelevant'), true);
    assert.equal(mark('irrelevant'), true);
    assert.equal(recorder.recallFeedback(chat).size, 1);
    assert.equal(recorder.recallFeedback({ ...chat, activeArchiveId: 'other' }).size, 0);
    assert.equal(recorder.recallFeedback({ ...chat, myPersona: '另一个人设' }).size, 0);
    await c.getAiReply(chat.id, 'private');
    assert.equal(recorder.getRecalls(chat)[0].sources[0].id, 'b');
    chat.history[0].content = '你还记得安静的老茶馆吗？';
    await c.getAiReply(chat.id, 'private');
    assert.equal(recorder.getRecalls(chat)[0].sources[0].id, 'a');
    chat.history[0].content = '下班去哪里喝茶？';
    assert.equal(mark(null), true);
    await c.getAiReply(chat.id, 'private');
    assert.equal(recorder.getRecalls(chat)[0].sources[0].id, 'a');
    assert.deepEqual(errors, []);
});

test('real reroll path reuses only successful plain selections and invalidates guidance, edits and new model', async t => {
    const scenarios = [
        ['unchanged', () => {}, true], ['user edit', ({chat}) => { chat.history[0].content += '我想换个地方。'; }, false],
        ['new guidance', ({c}) => { c.showRegenerateGuidanceDialog = async () => '改成轻松一点'; }, false],
        ['new model', ({c}) => { c.db.apiSettings.model = 'other'; }, false],
        ['date rollover', ({c}) => { const now = c.Date.now() + 86400000; const Base = c.Date; c.Date = class extends Base {
            constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; }
        }; }, false],
        ['archive restored with identical current contents', ({chat}) => { chat.history = structuredClone(chat.history); }, false],
        ['same text in a different turn', ({chat}) => { chat.history[0].id = 'another-turn'; }, false],
        ['index replaced', ({chat}) => { chat.memoryVectorIndex = structuredClone(chat.memoryVectorIndex); }, false],
        ['permission', ({chat}) => { chat.memoryJournals[0].memorySourceTarget = { chatId: 'other', archiveId: 'a' }; }, false]
    ];
    for (const [label, change, reused] of scenarios) await t.test(label, async () => {
        const f = setup({ vectorReuseRegeneration: true }), { c, chat, counts, requests, errors } = f;
        await c.getAiReply(chat.id, 'private');
        const baseline = counts.query;
        assert.equal(baseline, 1);
        assert.match(systemText(requests[0], 'newapi'), /东桥/);
        change(f);
        await c.handleRegenerate();
        assert.deepEqual(errors, []);
        assert.equal(requests.length, 2);
        assert.equal(counts.query, baseline + (reused ? 0 : 1));
        assert.equal(c.getVectorMemoryDiagnostics(chat).resultCacheHit, reused);
        if (label === 'permission') assert.doesNotMatch(systemText(requests[1], 'newapi'), /东桥/);
    });
});

test('empty retrieval can be reused but a failed or cancelled reply cannot publish selection', async () => {
    const f = setup({ vectorReuseRegeneration: true, vectorThreshold: .8 }), {c, chat, requests} = f;
    c.requestMemoryEmbedding = async () => { f.counts.query++; return [0, 1]; };
    await c.getAiReply(chat.id, 'private');
    await c.handleRegenerate();
    assert.equal(f.counts.query, 1);
    assert.equal(c.getVectorMemoryDiagnostics(chat).resultCacheHit, true);
    assert.doesNotMatch(systemText(requests[1], 'newapi'), /东桥|西桥/);
    const normal = c.fetch;
    c.fetch = async () => { c.stopAiReply(); throw Object.assign(new Error('aborted'), { name: 'AbortError' }); };
    await c.handleRegenerate();
    c.fetch = normal;
    await c.handleRegenerate();
    assert.equal(f.counts.query, 2);
});

test('short notes require explicit consent, whole-word matching, private scope and current saved permissions', async () => {
    const { c, chat, requests, errors, counts } = setup({ vectorSearchEnabled: false });
    chat.characterMemos = { notes: [], settings: { enabled: true, useContext: true } };
    chat.history[0].content = 'I like decaf and cacao';
    c.handleAiReplyContent = async () => true;
    let saved;
    c.saveData = async () => { saved = structuredClone(chat); };
    c.dexieDB = { characters: { get: async () => structuredClone(saved) } };
    const fields = { keywords: 'ＣＡＦ,咖啡', enabled: true };
    const note = await c.addManualCharacterMemo(chat, { fact: '随身带白色保温杯。', shortNote: fields });
    assert.equal(note.shortNote.allowPrimary, false);
    await c.getAiReply(chat.id, 'private');
    const disabled = JSON.stringify(requests.at(-1));
    await c.changeCharacterMemo(chat, note.id, { shortNote: { ...fields, allowPrimary: true } });
    await c.getAiReply(chat.id, 'private');
    assert.equal(JSON.stringify(requests.at(-1)), disabled);
    chat.history[0].content = '今晚去喝咖啡，CAF 手冲怎么样？';
    await c.getAiReply(chat.id, 'private');
    assert.match(systemText(requests.at(-1), 'newapi'), /随身带白色保温杯/);
    assert.equal(c.UvURequestDiagnostics.get(chat).blocks.find(block => block.kind === 'shortNotes').matched, true);
    await c.getAiReply(chat.id, 'group', true);
    assert.equal(requests.length, 4);
    assert.doesNotMatch(systemText(requests.at(-1), 'newapi'), /随身带白色保温杯/);
    saved.characterMemos.notes[0].shortNote.allowPrimary = false;
    await c.getAiReply(chat.id, 'private');
    assert.doesNotMatch(systemText(requests.at(-1), 'newapi'), /随身带白色保温杯/);
    chat.activeArchiveId = 'other';
    assert.equal(c.selectCharacterShortNotes(chat, chat.history[0], '', 800).length, 0);
    chat.activeArchiveId = 'a';
    chat.myPersona = '另一个人设';
    assert.equal(c.selectCharacterShortNotes(chat, chat.history[0], '', 800).length, 0);
    assert.equal(counts.query + counts.documents, 0);
    assert.deepEqual(errors, []);
    await assert.rejects(c.addManualCharacterMemo(chat, { fact: '长'.repeat(51), shortNote: fields }), /最多 50/);
});

test('reroll checks persisted permissions again just before constructing the final request', async () => {
    const { c, chat, requests, errors, counts } = setup({ vectorReuseRegeneration: true });
    await c.getAiReply(chat.id, 'private');
    const saved = structuredClone(chat);
    let reads = 0;
    c.dexieDB = { characters: { get: async () => {
        const snapshot = structuredClone(saved);
        if (++reads >= 3) snapshot.memoryJournals.shift();
        return snapshot;
    } } };
    await c.handleRegenerate();
    assert.equal(reads, 3);
    assert.equal(counts.query, 1);
    assert.deepEqual(errors, []);
    assert.equal(requests.length, 2);
    assert.doesNotMatch(systemText(requests[1], 'newapi'), /东桥|西桥/);
});

test('rerank and memory decay preserve the same selected order in a reused turn', async () => {
    const { c, chat, requests, errors, counts } = setup({
        vectorReuseRegeneration: true, vectorRerankEnabled: true, memoryDecayEnabled: true, vectorTopK: 2
    });
    c.db.vectorMemoryApiSettings.rerankModel = 'fixture-rerank';
    let reranks = 0;
    c.rerankMemoryCandidates = async (_query, rows) => {
        reranks++;
        return rows.slice().reverse();
    };
    await c.getAiReply(chat.id, 'private');
    await c.handleRegenerate();
    assert.deepEqual(errors, []);
    assert.equal(counts.query, 1);
    assert.equal(reranks, 1);
    assert.equal(requests.length, 2);
    for (const request of requests) {
        const prompt = systemText(request, 'newapi');
        assert.match(prompt, /西桥[\s\S]*东桥/);
    }
});

test('feedback cannot demote the leading source on an explicit continuation with either smart query setting', async t => {
    for (const smartVectorQueryEnabled of [false, true]) await t.test(String(smartVectorQueryEnabled), async () => {
        const { c, chat, errors } = setup({ vectorFeedbackOrderEnabled: true, smartVectorQueryEnabled });
        await c.getAiReply(chat.id, 'private');
        const recorder = c.UvURequestDiagnostics;
        const [first] = recorder.getRecalls(chat), [source] = first.sources;
        assert.equal(source.id, 'a');
        assert.equal(recorder.setRecallFeedback(chat, 'private', first.attemptId, source.id, source.revision, 'irrelevant'), true);
        chat.history.push({ id: 'follow-up', role: 'user', content: '[我说：然后呢？]', timestamp: 1793808003000 });
        await c.getAiReply(chat.id, 'private');
        assert.deepEqual(errors, []);
        assert.equal(recorder.getRecalls(chat)[0].sources[0].id, 'a');
    });
});

test('a real reroll that misses due to model changes discards the old selection permanently', async () => {
    const { c, chat, counts, requests, errors } = setup({ vectorReuseRegeneration: true });
    const originalModel = c.db.apiSettings.model;
    await c.getAiReply(chat.id, 'private');
    assert.equal(counts.query, 1);
    c.db.apiSettings.model = 'another-model';
    await c.handleRegenerate();
    assert.equal(counts.query, 2);
    c.db.apiSettings.model = originalModel;
    await c.handleRegenerate();
    assert.equal(counts.query, 3);
    assert.equal(c.getVectorMemoryDiagnostics(chat).resultCacheHit, false);
    assert.equal(requests.length, 3);
    assert.deepEqual(errors, []);
});

test('short notes read persisted consent after the other final permission checks', async () => {
    const { c, chat, counts, requests, errors } = setup({ vectorSearchEnabled: false });
    chat.history[0].content = '要去喝咖啡吗？';
    chat.characterMemos = { notes: [], settings: { enabled: true, useContext: true } };
    let saved;
    c.saveData = async () => { saved = structuredClone(chat); };
    c.dexieDB = { characters: { get: async () => structuredClone(saved) } };
    const fact = '随身带白色保温杯。';
    await c.addManualCharacterMemo(chat, { fact, shortNote: { keywords: '咖啡', enabled: true, allowPrimary: true } });
    c.readBlockedRequestSummaries = async () => new Set();
    await c.getAiReply(chat.id, 'private');
    assert.match(systemText(requests[0], 'newapi'), /随身带白色保温杯/);
    chat.history.pop();
    let reads = 0;
    c.readBlockedRequestSummaries = async () => {
        if (++reads === 2) saved.characterMemos.notes[0].shortNote.allowPrimary = false;
        return new Set();
    };
    await c.getAiReply(chat.id, 'private');
    assert.equal(reads, 2);
    assert.equal(chat.characterMemos.notes[0].shortNote.allowPrimary, true);
    assert.equal(requests.length, 2);
    assert.doesNotMatch(systemText(requests[1], 'newapi'), /随身带白色保温杯/);
    assert.equal(counts.query + counts.documents, 0);
    assert.deepEqual(errors, []);
});
