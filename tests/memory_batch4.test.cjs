const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { setTimeout: wait } = require('node:timers/promises');
const { recallFixture } = require('./vector_recall_benchmark.cjs');
const root = path.join(__dirname, '..');
const plain = value => JSON.parse(JSON.stringify(value));
const load = (context, name) => vm.runInContext(readFileSync(path.join(root, name), 'utf8'), context);

function continuityFixture() {
    const fixture = recallFixture('newapi');
    const { c, chat } = fixture;
    Object.assign(c, { crypto: globalThis.crypto, TextEncoder, structuredClone, prompt: () => '分支',
        showToast() {}, openChatRoom() {} });
    for (const file of ['chat_archives', 'memory_continuity', 'storage']) load(c, 'js/modules/' + file + '.js');
    c.UvUScene.close = () => {};
    c.processToastQueue = () => {};
    c.ensureChatArchives(chat);
    const continuity = c.UvUMemoryContinuity;
    const row = { id: 'note', scope: continuity.scope(chat), subjectId: chat.id, objectId: null,
        kind: 'turning-point', note: '作者私有便签', viewers: [], knowledgeState: 'author',
        sourceRefs: [continuity.messageRef(chat.history[0])], revision: 1, effectiveAt: '2026-12-22' };
    return { ...fixture, row, continuity };
}

test('author rows are scoped, linked by message revision, and isolated from attachments', async () => {
    const { chat, row, continuity } = continuityFixture();
    await continuity.save(chat, row, null, () => {});
    assert.equal(continuity.rowsFor(chat).length, 1);
    assert.equal(continuity.resolveSource(chat.history, row.sourceRefs[0]).floor, 1);
    const [original] = chat.history;
    for (const change of [{ content: '编辑' }, { isWithdrawn: true }, { isHidden: true },
        { isContextDisabled: true }, { parts: [{ inlineData: {} }] }, { forwardedChat: {} }]) {
        assert.equal(continuity.resolveSource([{ ...original, ...change }], row.sourceRefs[0]), null);
    }
    assert.equal(continuity.resolveSource([], row.sourceRefs[0]), null);
    const plainPart = { type: 'text', text: original.content };
    for (const role of ['user', 'assistant']) {
        const native = { ...original, role, parts: [plainPart] };
        const ref = continuity.messageRef(native);
        assert.ok(ref);
        assert.equal(continuity.resolveSource([native], ref).floor, 1);
        for (const change of [{ parts: [{ ...plainPart, text: '编辑' }] }, { isWithdrawn: true }]) {
            assert.equal(continuity.resolveSource([{ ...native, ...change }], ref), null);
        }
    }
    for (const change of [{ parts: [plainPart, { type: 'image', data: 'image' }] },
        { parts: [{ ...plainPart, data: 'mixed' }] }, { parts: { type: 'text' } },
        { type: 'forwarded-chat' }, { document: {} }, { scene: {} }, { storyBridge: {} }]) {
        assert.equal(continuity.messageRef({ ...original, parts: [plainPart], ...change }), null);
    }
    for (const change of [{ id: 'another' }, { activeArchiveId: 'another' }, { myPersona: '另一人设' }]) {
        assert.equal(continuity.rowsFor({ ...chat, ...change }).length, 0);
    }
    assert.throws(() => continuity.validate([{ ...row, knowledgeState: 'delivered', viewers: [chat.id], sourceRefs: [] }]));
    assert.throws(() => continuity.validate([{ ...row, viewers: ['guessed'] }]));
    assert.throws(() => continuity.validate([{ ...row, effectiveAt: '2026-02-30' }]));
});

test('role preview returns only matching, evidenced knowledge and no excluded text', () => {
    const { chat, continuity, row } = continuityFixture();
    const reference = row.sourceRefs[0];
    const entries = [
        { ...row, id: 'author', note: '仅限作者的设定' },
        { ...row, id: 'belief', note: '尚未证实的误会', knowledgeState: 'belief', viewers: [chat.id] },
        { ...row, id: 'observed', knowledgeState: 'observed', viewers: [chat.id] },
        { ...row, id: 'delivered', knowledgeState: 'delivered', viewers: [chat.id],
            transition: { before: '犹豫', after: '主动', direction: '晴 → 林' } },
        { ...row, id: 'stale', note: '失效的便签', knowledgeState: 'observed', viewers: [chat.id],
            sourceRefs: [{ ...reference, revision: 'old' }] },
        ...['archiveId', 'persona'].map(key => ({ ...row, id: key, note: '其他身份或档案',
            scope: { ...row.scope, [key]: 'elsewhere' } })),
        { ...row, id: 'chat', note: '其他角色', scope: { ...row.scope, chatId: 'elsewhere' }, subjectId: 'elsewhere' }
    ];
    chat.memoryContinuity = entries;
    const before = JSON.stringify(chat);
    const preview = continuity.rolePreview(chat, 'private');
    assert.equal(preview.status, 'ready');
    assert.deepEqual(plain(preview.excluded), { author: 1, belief: 1, source: 1 });
    assert.deepEqual(plain(preview.items.map(item => item.id)), ['observed', 'delivered']);
    assert.deepEqual(plain(preview.items[0].source), { floor: 1, text: chat.history[0].content });
    assert.doesNotMatch(JSON.stringify(preview), /仅限作者|尚未证实|其他角色|其他身份|失效的便签/);
    preview.items[1].transition.after = '只修改预览副本';
    assert.equal(JSON.stringify(chat), before);
    const restoreCase = continuity.rolePreview({ ...chat, memoryContinuity: undefined }, 'private');
    assert.deepEqual(plain(restoreCase), { status: 'ready', items: [], excluded: { author: 0, belief: 0, source: 0 } });
    for (const type of ['group', 'scene', undefined]) assert.equal(continuity.rolePreview(chat, type).status, 'unavailable');
    const malformed = { ...entries[2], viewers: ['elsewhere'] };
    assert.deepEqual(plain(continuity.rolePreview({ ...chat, memoryContinuity: [entries[2], { ...malformed, id: 'bad' }] }, 'private')),
        { status: 'unavailable', items: [], excluded: null });
});

test('role preview rechecks edit, withdrawal, duplicate sources, and active identity on every read', () => {
    const { chat, continuity, row } = continuityFixture();
    const [original] = chat.history;
    chat.memoryContinuity = [{ ...row, knowledgeState: 'delivered', viewers: [chat.id] }];
    assert.equal(continuity.rolePreview(chat, 'private').items.length, 1);
    for (const history of [[], [original, original], [{ ...original, content: '改过的原话' }],
        [{ ...original, isWithdrawn: true }], [{ ...original, isHidden: true }],
        [{ ...original, isContextDisabled: true }], [{ ...original, parts: [{ type: 'image', data: 'fixture' }] }]]) {
        const preview = continuity.rolePreview({ ...chat, history }, 'private');
        assert.equal(preview.items.length, 0);
        assert.equal(preview.excluded.source, 1);
    }
    for (const changes of [{ id: '另一角色' }, { activeArchiveId: '新存档' }, { myPersona: '新身份' }]) {
        const preview = continuity.rolePreview({ ...chat, ...changes }, 'private');
        assert.equal(preview.items.length, 0);
        assert.deepEqual(plain(preview.excluded), { author: 0, belief: 0, source: 0 });
    }
});

test('archives start independently and failed author writes roll back their original archive', async () => {
    const { c, chat, row, continuity } = continuityFixture();
    await continuity.save(chat, row, null, () => {});
    const active = chat.activeArchiveId;
    await c.createBranchArchiveAtMessage(chat.history[0].id);
    assert.notEqual(chat.activeArchiveId, active);
    assert.equal(chat.memoryContinuity, undefined);
    c.applyArchiveData(chat, chat.archives.find(archive => archive.id === active));
    assert.equal(continuity.rowsFor(chat).length, 1);
    assert.equal(c.resetArchiveRuntime({ ...chat }).memoryContinuity, undefined);
    c.saveData = async () => { c.syncChatActiveArchive(chat); throw Error('quota'); };
    const next = { ...row, revision: 2, note: '未保存的编辑' };
    await assert.rejects(continuity.save(chat, next, row, () => {}), /quota/);
    assert.deepEqual(plain(chat.memoryContinuity), [plain(row)]);
    assert.deepEqual(plain(chat.archives.find(archive => archive.id === active).data.memoryContinuity), [plain(row)]);
    chat.history[0].content = 'changed';
    await assert.rejects(continuity.save(chat, next, row, () => {}), /原话已变化/);
});

test('backup includes author rows in chats only and legacy history import clears stale rows', () => {
    const { c, chat, row } = continuityFixture();
    row.transition = { before: '回避责任', after: '愿意主动承担', reason: '得到好友信任', direction: '晴 → 林' };
    chat.memoryContinuity = [row];
    c.syncChatActiveArchive(chat);
    const exported = c.storageExportChat(chat, true, true);
    assert.deepEqual(plain(exported.memoryContinuity), [plain(row)]);
    assert.deepEqual(plain(exported.archives[0].data.memoryContinuity), [plain(row)]);
    assert.equal(c.storageExportChat(chat, true, false).memoryContinuity, undefined);
    c.storageValidateModules({ characters: [exported] });
    assert.throws(() => c.storageValidateModules({ characters: [{ ...exported, memoryContinuity: [{ ...row, revision: 0 }] }] }), /memoryContinuity/);
    for (const transition of [null, [], {}, { before: '   ' }, { reason: '长'.repeat(301) }, { inferredReverse: '林 → 晴' }]) {
        assert.throws(() => c.UvUMemoryContinuity.validate([{ ...row, transition }]), /剧情转折字段无效/);
    }
    assert.throws(() => c.UvUMemoryContinuity.validate([{ ...row, kind: 'knowledge' }]), /剧情转折字段无效/);
    const { transition, ...legacyRow } = row;
    c.storageValidateModules({ characters: [{ ...exported, memoryContinuity: [legacyRow] }] });
    const restored = { ...chat, memoryContinuity: undefined };
    c.storageMergeChats([restored], [exported], true, true);
    assert.deepEqual(plain(restored.memoryContinuity), [plain(row)]);
    c.storageMergeChats([restored], [{ id: chat.id, history: [] }], false, true);
    assert.equal(restored.memoryContinuity, undefined);
});

function cacheFixture(provider, stream = false) {
    const data = recallFixture(provider);
    const { c } = data;
    Object.assign(c, { TextEncoder, crypto: globalThis.crypto });
    c.localStorage.setItem = () => {};
    c.db.apiSettings.streamEnabled = stream;
    const source = readFileSync(path.join(root, 'js/chat.js'), 'utf8');
    vm.runInContext(source.slice(source.indexOf('function readReportedChatCacheTokens'), source.indexOf('function renderTokenUsagePanel')), c);
    load(c, 'js/modules/request_cache_observation.js');
    const wire = [];
    const finalUsage = provider === 'gemini'
        ? { promptTokenCount: 1000, cachedContentTokenCount: 0 }
        : { prompt_tokens: 1200, prompt_tokens_details: { cached_tokens: 1024 } };
    c.fetch = async (_url, init) => {
        wire.push(init.body);
        return { ok: true, json: async () => provider === 'gemini'
            ? { usageMetadata: finalUsage, candidates: [{ content: { parts: [{ text: '回复' }] } }] }
            : { usage: finalUsage, choices: [{ message: { content: '回复' } }] } };
    };
    if (stream) c.processStream = async (_response, _chat, _provider, _id, _type, _background, _current, _signal, onUsage) => {
        onUsage(finalUsage);
        return true;
    };
    return { ...data, wire };
}

async function cacheReady(c, chat) {
    for (let attempt = 0; attempt < 100; attempt++) {
        const row = c.UvURequestDiagnostics.get(chat)?.cache;
        if (row && row.state !== 'pending') return row;
        await wait(10);
    }
    assert.fail('cache observation not ready');
}

for (const [provider, stream] of [['newapi', false], ['gemini', true]]) {
    test(`author rows and opt-in cache observation preserve provider bytes: ${provider}`, async () => {
        const { c, chat, errors, wire } = cacheFixture(provider, stream);
        const diagnostic = c.UvURequestDiagnostics;
        const send = () => c.getAiReply(chat.id, 'private');
        diagnostic.setEnabled(false);
        await send();
        load(c, 'js/modules/memory_continuity.js');
        const continuity = c.UvUMemoryContinuity;
        chat.memoryContinuity = [{ id: 'note', scope: continuity.scope(chat), subjectId: chat.id, objectId: null,
            kind: 'knowledge', note: 'PRIVATE_NOTE', viewers: [], knowledgeState: 'author',
            sourceRefs: [], effectiveAt: null, revision: 1 }];
        const evidence = chat.history.map(continuity.messageRef).find(Boolean);
        assert.ok(evidence);
        chat.memoryContinuity.push({ ...chat.memoryContinuity[0], id: 'evidenced', note: 'ROLE_VIEW_NOTE',
            viewers: [chat.id], knowledgeState: 'delivered', sourceRefs: [evidence] });
        assert.equal(continuity.rolePreview(chat, 'private').items[0].note, 'ROLE_VIEW_NOTE');
        diagnostic.setEnabled(true);
        await send();
        assert.equal((await cacheReady(c, chat)).state, 'first');
        await send();
        const comparison = await cacheReady(c, chat);
        assert.equal(comparison.sharedBytes, Buffer.byteLength(wire[0]));
        assert.deepEqual(plain(comparison.usage), { read: provider === 'gemini' ? 0 : 1024,
            created: null, totalInput: provider === 'gemini' ? 1000 : 1200 });
        assert.equal(wire.length, 3);
        assert.equal(wire[0], wire[1]);
        assert.equal(wire[0], wire[2]);
        assert.doesNotMatch(JSON.stringify(diagnostic.get(chat)), /PRIVATE_NOTE|test\.invalid|Bearer/);
        c.db.apiSettings.key = 'changed';
        await send();
        assert.equal((await cacheReady(c, chat)).state, 'route-changed');
        chat.activeArchiveId = 'another';
        await send();
        assert.equal((await cacheReady(c, chat)).state, 'first');
        assert.deepEqual(errors, []);
    });
}

test('cache usage survives undelivered replies and ignores expired observation tickets', async () => {
    const { c, chat } = cacheFixture('newapi');
    const diagnostic = c.UvURequestDiagnostics;
    diagnostic.setEnabled(true);
    c.handleAiReplyContent = async () => false;
    await c.getAiReply(chat.id, 'private');
    assert.equal(diagnostic.get(chat).status, 'failed');
    assert.deepEqual(plain((await cacheReady(c, chat)).usage), { read: 1024, created: null, totalInput: 1200 });

    const start = () => {
        const body = { messages: [] };
        const ticket = diagnostic.begin(chat, 'private', body);
        diagnostic.observeCache(ticket, JSON.stringify(body), ['fixture']);
        return ticket;
    };
    const old = start();
    const current = start();
    diagnostic.finish(old, 'failed', { cache_read_input_tokens: 100 });
    assert.equal(diagnostic.get(chat).status, 'dispatched');
    diagnostic.finish(current, 'cancelled', { cache_read_input_tokens: 0 });
    diagnostic.finish(current, 'completed', { cache_read_input_tokens: 100 });
    assert.equal(diagnostic.get(chat).status, 'cancelled');
    assert.equal(diagnostic.get(chat).cache.usage.read, 0);

    const cleared = start();
    diagnostic.clear(chat);
    diagnostic.finish(cleared, 'failed', { cache_read_input_tokens: 100 });
    assert.equal(diagnostic.get(chat), null);
    const disabled = start();
    diagnostic.setEnabled(false);
    diagnostic.setEnabled(true);
    diagnostic.finish(disabled, 'failed', { cache_read_input_tokens: 100 });
    assert.equal(diagnostic.get(chat), null);
});

test('cache usage distinguishes missing, zero, and Anthropic split input accounting', () => {
    const { c } = cacheFixture('newapi');
    const { usage } = c.UvURequestCacheObservation;
    assert.deepEqual(plain(usage({ cache_read_input_tokens: 0, input_tokens: 32 })), { read: 0, created: null, totalInput: null });
    assert.deepEqual(plain(usage({ cache_read_input_tokens: 512, cache_creation_input_tokens: 32, input_tokens: 30 })),
        { read: 512, created: 32, totalInput: 574 });
});

test('the offline cache experiment keeps legacy entries and falls back outside plain private chat', () => {
    const { pair, cases, relocate, sharedBytes, judge } = require('./memory_cache_experiment.cjs');
    const ownership = cases.find(sample => sample.id === 'different-owner');
    assert.equal(judge(ownership, '[晴的消息：我存的是红色的折叠伞。]'), false);
    assert.equal(judge(ownership, '[晴的消息：我没有存伞，那是你的。]'), true);
    const { original, tail, block, options } = pair(cases[0]);
    assert.deepEqual(original.messages.slice(1, -1), tail.messages.slice(1, -1));
    assert.equal(tail.messages[0].content, original.messages[0].content.replace(block, ''));
    assert.equal(tail.messages.at(-1).content, original.messages.at(-1).content + block);
    const second = pair(cases[1]);
    assert.ok(sharedBytes(tail, second.tail) > sharedBytes(original, second.original));
    for (const flags of [{ provider: 'gemini' }, { chatType: 'group' }, { format: 'tt' }, { ordinary: false }, { actualUser: 'different' }]) {
        assert.equal(relocate(original, block, { ...options, ...flags }), original);
    }
    for (const changed of [
        { ...original, tools: [] },
        { ...original, messages: original.messages.slice(0, -1) },
        { ...original, messages: [...original.messages.slice(0, -1), { role: 'user', content: [{ type: 'image_url' }] }] },
        { ...original, messages: [...original.messages, { role: 'assistant', content: 'thinking' }] }
    ]) assert.equal(relocate(changed, block, options), changed);
});
