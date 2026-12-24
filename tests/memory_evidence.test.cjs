const { test } = require('node:test');
const assert = require('node:assert/strict');
const { evidenceFixture } = require('./helpers/memory_evidence.cjs');

test('late discovery replays cancellation; the original movie example is not evidence of a reminder', async () => {
    for (const cancelled of [true, false]) {
        const { c, chat, say, request } = evidenceFixture({ enabled: true });
        say('user', '我们约好明天一起看电影。'); say('assistant', '好啊。');
        if (cancelled) { say('user', '看电影的约定取消吧，我不去了。'); say('assistant', '好，那就取消。'); }
        for (let i = 0; i < 24; i++) { say('user', '今天晚饭吃什么？'); say('assistant', '吃面吧。'); }
        const [item] = c.extractMutualMemoryCommitments(chat, chat.history.slice(0, 30));
        assert.equal(item.closeReason, cancelled ? 'cancelled' : null);
        const body = await request('我想吃面了。');
        assert.equal(body.includes('[记忆契机]'), !cancelled);
    }
});

test('a wrapped agreement requires an explicit outcome, not mere acceptance, purchase or negation', async () => {
    for (const [text, fulfilled] of [
        ['我刚刚查了下，看电影的票还没买。', false], ['看电影的票已经买好了。', false],
        ['我自己已经看完了这部电影。', false], ['我们已经看完了电影预告片。', false],
        ['如果我们一起看完了这场电影，那该多好。', false], ['我朋友已经和你一起看电影了。', false],
        ['我已经看完了，我们这次一起看电影很开心。', true]
    ]) {
        const { c, chat, say } = evidenceFixture({ enabled: true });
        say('user', '我们约好明天一起看电影。'); say('assistant', '好呀。');
        const [item] = c.extractMutualMemoryCommitments(chat, chat.history);
        const user = say('user', text), reply = say('assistant', '好，我也很开心。');
        say('user', '晚饭呢？'); say('assistant', '吃面。');
        await c.recordMemoryCommitmentCue(chat, 'a', chat.history);
        assert.equal(item.closeReason === 'fulfilled', fulfilled, text);
        assert.equal(chat.memoryJournals.length, Number(fulfilled));
        if (fulfilled) assert.deepEqual([...item.resolutionEvidence.sourceMessageIds], [user.id, reply.id]);
    }
});

test('even before the reply is delivered, a matching cancellation cannot trigger a cue', () => {
    const { c, chat, say } = evidenceFixture({ enabled: true });
    say('user', '我们约好明天一起看白鲸。'); say('assistant', '好呀。');
    const [item] = c.extractMutualMemoryCommitments(chat, chat.history);
    say('user', '看电影取消了。');
    assert.ok(c.selectMemoryCommitmentCue(chat));
    say('user', '看白鲸也取消了。');
    assert.equal(c.selectMemoryCommitmentCue(chat), null);
    assert.equal(item.state, 'pending', 'preparation is read-only');
});

test('current address follows a confirmed edge even below threshold, but not through a revoked source', async () => {
    for (const denied of [true, false]) {
        const { chat, request, move } = evidenceFixture({ vectorSearchEnabled: true, vectorThreshold: 0.9 });
        const { next } = await move();
        if (denied) next.qualityReview = { status: 'pending' };
        const body = await request('我现在住在哪？');
        assert.doesNotMatch(body, /我住在杭州/);
        assert.equal(body.includes('我搬到了成都'), !denied);
        assert.equal(chat.memoryJournals[0].content, '我住在杭州。');
    }
});

test('copies in old message buckets cannot restore a corrected fact when the new embedding misses', async () => {
    for (const vectorStableSources of [false, true]) {
        const { chat, say, request, move } = evidenceFixture({ vectorSearchEnabled: true, vectorThreshold: 0.9, vectorStableSources });
        chat.maxMemory = 2;
        await move();
        say('user', '我住在杭州。'); say('assistant', '好呀。');
        const raw = await request('我现在住在哪？');
        assert.doesNotMatch(raw, /我住在杭州/);
        assert.match(raw, /我搬到了成都/);
    }
});

test('matching a writing day alone or the same event date alone cannot qualify a train detail', async () => {
    for (const timeline of ['2026-05-01', '2026-10-12']) {
        const { chat, request, c } = evidenceFixture({ vectorSearchEnabled: true, vectorThreshold: 0.9, smartVectorQueryEnabled: true });
        chat.memoryJournals.push({ id: 'cat', title: '宠物', content: '给小猫洗澡。', timeline, createdAt: new Date(2026, 9, 12, 12).getTime() });
        assert.doesNotMatch(await request('2026年10月12日我的火车去哪里？'), /给小猫洗澡/);
        assert.match(await c.getVectorMemoryContext(chat, '2026年10月12日写的日记'), /给小猫洗澡/);
        assert.equal(c.memoryFactQueryMode('昨天我住在哪').mode, 'historical');
        assert.equal(c.memoryFactQueryMode('上周一和现在我住在哪').mode, 'mixed');
    }
});

test('a plain greeting in a real message envelope skips both embedding and index calls', async () => {
    for (const smartVectorQueryEnabled of [false, true]) {
        const { chat, request, embeddings } = evidenceFixture({ vectorSearchEnabled: true, smartVectorQueryEnabled });
        chat.memoryJournals.push({ id: 'cat', content: '给小猫洗澡。' });
        await request('早安！');
        assert.equal(embeddings.length, 0);
    }
});

test('long keepRecent is covered without indexing hidden messages or the reply being regenerated', () => {
    for (const vectorDeduplicateSources of [false, true]) {
        const { chat, c, say } = evidenceFixture({ vectorSearchEnabled: true, vectorStableSources: true, vectorDeduplicateSources });
        chat.maxMemory = 10;
        for (let i = 0; i < 30; i++) say(i % 2 ? 'assistant' : 'user', '示例楼层' + i);
        chat.history[17].isHidden = true;
        const steps = c.vectorMemoryCandidateSteps(chat, { effectiveMessages: chat.history.slice(-10), excludedMessages: new Set([chat.history[15]]) });
        let step;
        do { step = steps.next(); } while (!step.done);
        const ids = new Set(step.value.flatMap(row => row.sourceMessageIds));
        assert.equal(ids.size, 18);
        assert.ok(ids.has('m10') && ids.has('m19') && !ids.has('m17') && !ids.has('m15'));
    }
});

test('lost cancellation or intent stays a draft, even with automatic large summaries on', async () => {
    const { chat, c, say, load } = evidenceFixture({ enabled: true, keepRecent: 0, batchSize: 2, threshold: 2,
        mergeThreshold: 2, mergeBatchSize: 2, summaryQualityReviewEnabled: true });
    load('journal');
    c.currentChatId = null; // background task, no chat DOM in this fixture
    say('user', '明天想去海边。'); say('assistant', '看天气吧。');
    say('user', '海边取消了，没去。'); say('assistant', '那就待在家里。');
    const output = ['计划去海边。', '取消计划，没去海边。', '两人去了海边。'];
    c.resolveAuxiliaryApiConfig = () => c.db.apiSettings;
    c.fetchAiResponse = async () => '<title>行程</title><content>' + output.shift() + '</content>';
    for (let i = 0; i < 2; i++) {
        assert.equal((await c.runAutoMemory(chat.id, 'private')).count, 1);
        await c.saveAutoMemoryReview(chat, chat.memoryJournals.at(-1), { action: 'approve' });
    }
    assert.equal((await c.runAutoMemory(chat.id, 'private')).count, 1);
    const draft = chat.memoryJournals.at(-1);
    assert.equal(draft.qualityReview.status, 'pending');
    assert.equal(draft.isFavorited, false);
    assert.equal(c.getContextMemoryJournals(chat).length, 0);
    assert.equal(c.getVectorMemoryCandidates(chat).some(item => item.id === draft.id), false);
    assert.equal(c.getAutoMemoryPlan(chat).merge.length, 0);
    chat.autoMemorySettings.summaryQualityReviewEnabled = false;
    assert.equal(c.getAutoMemoryPlan(chat).merge.length, 0, 'a blocked merge must not be billed again on every reply');
    assert.ok(c.memoryEvidenceRisk([{ content: '我计划明天去海边。' }], '用户已经去过海边。'));
    assert.equal(c.memoryEvidenceRisk([{ content: '我计划明天去海边。' }], '计划去海边。'), '');
    assert.ok(c.memoryEvidenceRisk([{ content: '我不喜欢喝茶。' }], '用户喜欢喝茶。'));
    assert.ok(c.memoryEvidenceRisk([{ role: 'user', content: '晚饭想吃面。' }], '两人一起去了巴黎。'));
    assert.equal(c.memoryEvidenceRisk([{ role: 'user', content: '我们昨天去了巴黎。' }], '两人一起去了巴黎。'), '');
    assert.ok(c.memoryEvidenceRisk([{ content: '我们没有取消。' }], '两人取消了约定。'));
    assert.ok(c.memoryEvidenceRisk([{ role: 'user', content: '如果明天我们去海边。' },
        { role: 'assistant', content: '我们一起去了海边。' }], '两人一起去了海边。'));
    assert.equal(c.memoryEvidenceRisk([{ content: '我不知道。' }], '晚饭吃面。'), '');
});

test('a real quotation about a plan cannot be auto-promoted to a past experience', async () => {
    const { chat, c, say } = evidenceFixture();
    chat.characterMemos = { settings: { enabled: true, automatic: true, mode: 'auto', useContext: true, threshold: 2 }, notes: [] };
    const source = say('user', '我计划明天去海边。');
    say('assistant', '注意天气。');
    c.resolveAuxiliaryApiConfig = () => c.db.apiSettings;
    c.fetchAiResponse = async () => JSON.stringify({ notes: [{ subject: 'user', category: '经历', fact: '用户已经去过海边。',
        sourceIds: [source.id], evidence: [{ id: source.id, quote: '我计划明天去海边' }] }] });
    await c.runCharacterMemos(chat, true);
    assert.equal(chat.characterMemos.notes[0].status, 'pending');
    assert.equal(c.getCharacterMemoContext(chat), '');
});
