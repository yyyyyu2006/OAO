const { test } = require('node:test');
const assert = require('node:assert/strict');
const { evidenceFixture } = require('./helpers/memory_evidence.cjs');

function setup(raw = {}, type = 'private') {
    const app = evidenceFixture(raw, type);
    const { c, chat, load } = app;
    load('memory_library');
    const read = () => c.getAutoMemorySettings(chat);
    const toggle = on => c.saveMemoryOptions(chat, c.smartMemorySettings(chat.autoMemorySettings, on));
    const edit = updates => c.saveMemoryOptions(chat, c.mergeAutoMemorySettings(chat.autoMemorySettings, updates));
    return { ...app, read, toggle, edit };
}

test('one archive opt-in: local recall now, only configured routes later; no extra calls, diagnostics or grants on switch', async () => {
    const { c, chat, requests, embeddings, read, toggle } = setup();
    const vector = c.db.vectorMemoryApiSettings, primary = c.db.apiSettings;
    c.db.apiSettings = {}; c.db.vectorMemoryApiSettings = {};
    assert.equal(read().eventRecallMode, 'off');
    assert.ok(!read().enabled && !read().vectorSearchEnabled);
    await toggle(true);
    assert.equal(chat.autoMemorySettings.eventRecallMode, 'on');
    assert.ok(c.memoryCommitmentFeatureEnabled(chat));
    assert.ok(!read().enabled && !read().vectorSearchEnabled);
    assert.equal(read().eventRecallMaxTokens, 480);
    c.db.apiSettings = primary;
    assert.ok(read().enabled && !read().vectorSearchEnabled);
    c.db.vectorMemoryApiSettings = vector;
    const s = read();
    for (const key of ['enabled', 'summarySmartBatchEnabled', 'vectorSearchEnabled', 'smartVectorQueryEnabled',
        'vectorDeduplicateSources', 'vectorHybridEnabled', 'vectorRRFEnabled', 'vectorWeightedLexicalEnabled',
        'vectorDiversityEnabled', 'vectorEvidenceRefinementEnabled', 'vectorContextBudgetEnabled', 'vectorIndexBudgetEnabled',
        'vectorTokenBudgetEnabled', 'vectorPipelineBudgetEnabled']) assert.equal(s[key], true, key);
    for (const key of ['vectorRewriteEnabled', 'vectorRerankEnabled', 'vectorSelectionEnabled',
        'memoryDecayEnabled', 'useMemory', 'hideSummarized']) assert.equal(s[key], false, key);
    assert.equal(chat.characterMemos, undefined);
    assert.equal(c.UvURequestDiagnostics.isEnabled(), false);
    assert.equal(embeddings.length + requests.length, 0);
    assert.doesNotMatch(JSON.stringify(chat.autoMemorySettings), /test.invalid|mock/);
    await toggle(false);
    assert.equal(JSON.stringify(chat.autoMemorySettings), '{}');
    assert.ok(!c.memoryCommitmentFeatureEnabled(chat) && !read().vectorSearchEnabled);
});

test('incomplete, blocked or dormant paid options never make the preset use a different model', async () => {
    const { chat, c, read, toggle } = setup({ apiSource: 'secondary', vectorRewriteEnabled: true,
        vectorRerankEnabled: true, vectorSelectionEnabled: true, vectorRetrievalOnly: true });
    await toggle(true);
    assert.ok(!read().enabled && read().vectorSearchEnabled);
    assert.ok(!read().vectorRerankEnabled && !read().vectorSelectionEnabled && !read().vectorRewriteEnabled);
    assert.ok(read().vectorRetrievalOnly);
    c.db.apiSettings.secondary = { enabled: true, model: 'aux', key: 'fixture', url: 'https://test.invalid/aux' };
    assert.ok(read().enabled);
    c.BLOCKED_API_DOMAINS = ['test.invalid'];
    assert.ok(!read().enabled && !read().vectorSearchEnabled);
    c.BLOCKED_API_DOMAINS = [];
    c.db.vectorMemoryApiSettings.embeddingModel = '  ';
    assert.ok(!read().vectorSearchEnabled);
    await toggle(false);
    assert.ok(read().vectorSelectionEnabled && read().vectorRewriteEnabled && read().vectorRerankEnabled);
    assert.equal(chat.autoMemorySettings.apiSource, 'secondary');
});

test('a fresh chat returns to the original absent setting; explicit vector re-enable does not revive hidden paid options', async () => {
    const { chat, read, toggle, edit } = setup();
    delete chat.autoMemorySettings;
    await toggle(true);
    chat.autoMemorySettings = JSON.parse(JSON.stringify(chat.autoMemorySettings));
    await toggle(false);
    assert.equal(Object.hasOwn(chat, 'autoMemorySettings'), false);
    chat.autoMemorySettings = { vectorRewriteEnabled: true, vectorSelectionEnabled: true, vectorRerankEnabled: true };
    await toggle(true);
    await edit({ vectorSearchEnabled: false });
    await edit({ ...read(), vectorSearchEnabled: true });
    assert.ok(read().vectorSearchEnabled && !read().vectorRewriteEnabled && !read().vectorSelectionEnabled && !read().vectorRerankEnabled);
});

test('round trip preserves preview, raw legacy flags, custom limits, permissions and deliberate advanced edits', async () => {
    const raw = { eventRecallMode: 'preview', eventRecallMaxTokens: 210, summaryAutoUseMerged: false,
        summaryQualityReviewEnabled: true, useMemory: true, hideSummarized: true, contextInjectionOptIn: false,
        vectorIndexBudgetEnabled: false, vectorIndexMaxBatches: 0, vectorContextMaxTokens: 200,
        vectorExcludeTags: '私密', requirements: '不修改要求', summaryPrompt: '不修改提示词', custom: '原样保留' };
    const { c, chat, read, edit, toggle } = setup({ ...raw });
    const memos = { settings: { enabled: false, useContext: false, excludedTopics: ['私密'] }, notes: [] };
    chat.characterMemos = memos;
    await toggle(true);
    chat.autoMemorySettings = JSON.parse(JSON.stringify(chat.autoMemorySettings));
    await toggle(true);
    assert.equal(read().eventRecallMaxTokens, 210);
    assert.equal(read().vectorIndexMaxBatches, 0);
    assert.ok(read().summaryQualityReviewEnabled && !read().summaryAutoUseMerged);
    await toggle(false);
    assert.deepEqual({ ...chat.autoMemorySettings }, raw);
    await toggle(true);
    await edit({ eventRecallMode: 'on', eventRecallMaxTokens: 165, vectorIndexBudgetEnabled: true,
        vectorContextBudgetEnabled: false, enabled: false });
    assert.ok(c.smartMemoryActive(chat.autoMemorySettings) && !read().enabled && !read().vectorContextBudgetEnabled);
    await edit({ ...read(), vectorTopK: 2 });
    await toggle(false);
    assert.equal(read().eventRecallMode, 'preview');
    assert.equal(read().eventRecallMaxTokens, 165);
    assert.equal(read().vectorTopK, 2);
    assert.ok(!read().vectorIndexBudgetEnabled && !read().vectorSearchEnabled && !read().summarySmartBatchEnabled);
    for (const key of ['useMemory', 'hideSummarized', 'contextInjectionOptIn', 'vectorExcludeTags', 'summaryPrompt', 'custom'])
        assert.equal(chat.autoMemorySettings[key], raw[key]);
    assert.equal(chat.characterMemos, memos);
    await toggle(true);
    await edit({ eventRecallMode: 'off', vectorContextBudgetEnabled: true });
    assert.ok(!c.smartMemoryActive(chat.autoMemorySettings) && !read().vectorContextBudgetEnabled);
    assert.equal(read().eventRecallMode, 'off');
});

test('real request uses the cancellation, skips greetings, and stops attaching evidence after switch-off', async () => {
    const { chat, request, embeddings, say, toggle } = setup();
    chat.maxMemory = 2;
    say('user', '我们约好周六一起去海洋馆看白鲸。');
    say('user', '海洋馆临时取消了，没有去成。');
    say('assistant', '今晚吃面。');
    await toggle(true);
    assert.doesNotMatch(await request('你好呀！'), /【事件证据/);
    assert.equal(embeddings.length, 0);
    const reply = await request('白鲸那次后来怎么样了？');
    assert.match(reply, /【事件证据/);
    assert.equal((reply.match(/海洋馆临时取消了/g) || []).length, 1);
    assert.ok(embeddings.length > 0);
    const count = embeddings.length;
    await toggle(false);
    assert.doesNotMatch(await request('白鲸那次后来怎么样了？'), /【事件证据|海洋馆临时取消了/);
    assert.equal(embeddings.length, count);
    assert.equal(chat.maxMemory, 2);
});

test('master-only automatic summary still holds back high-risk results', async () => {
    const { c, chat, load, say, toggle } = setup({ threshold: 2, batchSize: 2, keepRecent: 0 });
    load('journal');
    await toggle(true);
    c.currentChatId = null;
    say('user', '海边取消了，没去。'); say('assistant', '那就待在家里。');
    c.fetchAiResponse = async () => '<title>行程</title><content>两人去了海边。</content>';
    assert.equal((await c.runAutoMemory(chat.id, 'private')).count, 1);
    assert.equal(chat.memoryJournals[0].qualityReview.status, 'pending');
    assert.equal(c.getContextMemoryJournals(chat).length, 0);
});

test('group and private archive switches are isolated, including failure during a switch and double taps', async () => {
    for (const type of ['private', 'group']) {
        const { c, chat, load, toggle, read } = setup({ eventRecallMode: 'preview' }, type);
        c.UvUScene = null; // Archive switching in this fixture has no scene UI.
        load('chat_archives');
        c.ensureChatArchives(chat);
        const original = c.getActiveArchive(chat);
        const other = { id: 'other', name: '分支', data: { history: [], memoryJournals: [], autoMemorySettings: { threshold: 9 } } };
        chat.archives.push(other);
        let fail;
        c.saveData = () => { c.syncChatActiveArchive(chat); return new Promise((_, reject) => { fail = reject; }); };
        const saving = toggle(true);
        await assert.rejects(toggle(false), /正在保存/);
        c.applyArchiveData(chat, other);
        fail(Error('storage'));
        await assert.rejects(saving, /未保存/);
        assert.equal(read().eventRecallMode, 'off');
        assert.equal(read().threshold, 9);
        c.applyArchiveData(chat, original);
        assert.equal(read().eventRecallMode, 'preview');
        c.saveData = async () => c.syncChatActiveArchive(chat);
        await toggle(true);
        c.applyArchiveData(chat, other);
        assert.equal(read().eventRecallMode, 'off');
        c.applyArchiveData(chat, original);
        assert.equal(read().eventRecallMode, 'on');
        c.currentChatId = 'different';
        await assert.rejects(toggle(false), /聊天已切换/);
        assert.equal(read().eventRecallMode, 'on');
    }
});
