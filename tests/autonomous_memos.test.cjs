const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { webcrypto } = require('node:crypto');

function fixture(response = '{"decision":"skip"}') {
    const chat = {
        id: 'memo-char', activeArchiveId: 'archive-a', realName: '林间来信',
        history: [
            { id: 'u1', role: 'user', content: '雨停以后，旧书店的窗边还亮着一盏绿灯。' },
            { id: 'a1', role: 'assistant', content: '那盏灯照着店主手写的营业时间表。' }
        ]
    };
    let calls = 0, saves = 0;
    const context = vm.createContext({
        console, AbortController, setTimeout, clearTimeout, crypto: webcrypto,
        db: { characters: [chat] },
        saveData: async () => { saves++; },
        resolveAutoMemoryApi: settings => ({ ...settings, url: 'https://fixture.invalid', key: 'fake', model: 'mock' }),
        buildChatApiRequest: (api, messages) => ({ requestBody: messages, headers: {}, endpoint: api.url }),
        fetchAiResponse: async () => { calls++; return response; }
    });
    context.window = context;
    const resolveApi = context.resolveAutoMemoryApi;
    vm.runInContext(fs.readFileSync('js/modules/auto_memory.js', 'utf8'), context);
    context.resolveAutoMemoryApi = resolveApi;
    vm.runInContext(fs.readFileSync('js/modules/autonomous_memos.js', 'utf8'), context);
    chat.autonomousMemos = { settings: { enabled: true, automatic: false, apiSource: 'journal', cadence: 10, maxPerDay: 2 }, entries: [], triggers: [] };
    return { chat, context, api: context.UvUAutonomousMemos, get calls() { return calls; }, get saves() { return saves; } };
}

test('autonomous memo stays inert when disabled and does not use journal or factual memo state', async () => {
    const f = fixture();
    f.chat.autonomousMemos.settings.enabled = false;
    f.chat.memoryJournals = [{ id: 'journal', content: 'existing diary' }];
    f.chat.characterMemos = { notes: [{ id: 'fact', fact: 'existing fact' }] };
    const result = await f.api.run(f.chat, { force: true });
    assert.equal(result.skipped, true);
    assert.equal(result.reason, 'disabled');
    assert.equal(f.calls, 0);
    assert.equal(f.saves, 0);
    assert.equal(f.chat.memoryJournals[0].content, 'existing diary');
    assert.equal(f.chat.characterMemos.notes[0].fact, 'existing fact');
});

test('skip decision is validated, saved as an idempotent trigger, and never creates a page', async () => {
    const f = fixture();
    const first = await f.api.run(f.chat, { force: true, now: Date.UTC(2026, 11, 7, 12) });
    const second = await f.api.run(f.chat, { force: true, now: Date.UTC(2026, 11, 7, 12) });
    assert.equal(first.decision, 'skip');
    assert.equal(second.skipped, true);
    assert.equal(second.reason, 'duplicate-trigger');
    assert.equal(f.calls, 1);
    assert.equal(f.chat.autonomousMemos.entries.length, 0);
    assert.equal(f.chat.autonomousMemos.triggers.length, 1);
});

test('write decision cleans title and defaults to a sealed entry without exposing the body', async () => {
    const f = fixture('```json\n{"decision":"write","title":"“ 雨后的旧书店！ ","content":"店主把营业时间改在一张新纸上。","theme":"雨天","visibility":"hidden"}\n```');
    const result = await f.api.run(f.chat, { force: true, now: Date.UTC(2026, 11, 7, 12) });
    const entry = f.chat.autonomousMemos.entries[0];
    assert.equal(result.added, true);
    assert.equal(entry.title, '雨后的旧书店');
    assert.equal(entry.revealed, false);
    assert.equal(f.api.temporaryContext(f.chat), '');
    await assert.rejects(f.api.useInChat(f.chat, entry.id), /揭晓/);
    await f.api.patchEntry(f.chat, entry.id, { revealed: true });
    assert.match(f.api.temporaryContext({ ...f.chat, autonomousMemoContext: { entryId: entry.id, archive: 'archive-a', expiresAt: Date.now() + 1000, remainingTurns: 1 } }), /旧书店/);
});

test('daily limit blocks extra model calls and temporary context expires by turns, time, and archive', async () => {
    const f = fixture('{"decision":"write","title":"书店灯光","content":"窗边的绿灯照亮了手写纸条。","visibility":"public"}');
    f.chat.autonomousMemos.settings.maxPerDay = 1;
    await f.api.run(f.chat, { force: true, now: Date.UTC(2026, 11, 7, 12) });
    const blocked = await f.api.run(f.chat, { force: true, now: Date.UTC(2026, 11, 7, 13) });
    assert.equal(blocked.skipped, true);
    assert.equal(blocked.reason, 'daily-limit');
    assert.equal(f.calls, 1);
    const entry = f.chat.autonomousMemos.entries[0];
    await f.api.useInChat(f.chat, entry.id);
    assert.match(f.api.temporaryContext(f.chat), /绿灯/);
    assert.match(f.api.temporaryContext(f.chat), /写下的打算只代表那时的意愿/);
    await f.api.consumeTemporaryContext(f.chat);
    assert.equal(f.chat.autonomousMemoContext.remainingTurns, 2);
    f.chat.activeArchiveId = 'archive-b';
    assert.equal(f.api.temporaryContext(f.chat), '');
});

test('temporary context settings control budget, expiry and explicit cancellation', async () => {
    const f = fixture();
    f.chat.autonomousMemos.settings.contextBudget = 'compact';
    f.chat.autonomousMemos.settings.contextTurns = 5;
    f.chat.autonomousMemos.settings.contextTtlMinutes = 15;
    f.chat.history = Array.from({ length: 10 }, (_, index) => ({ id: `m${index}`, role: index % 2 ? 'assistant' : 'user', content: `消息 ${index}` }));
    let sentMessages;
    const context = vm.createContext({ console, AbortController, setTimeout, clearTimeout, crypto: webcrypto,
        db: { characters: [f.chat] }, saveData: async () => {},
        resolveAutoMemoryApi: () => ({ url: 'https://fixture.invalid', key: 'fake', model: 'mock' }),
        buildChatApiRequest: (_api, messages) => { sentMessages = messages; return { requestBody: messages, headers: {}, endpoint: 'https://fixture.invalid' }; },
        fetchAiResponse: async () => '{"decision":"skip"}' });
    context.window = context;
    context.unwrapMemoryModelResponse = f.context.unwrapMemoryModelResponse;
    vm.runInContext(fs.readFileSync('js/modules/autonomous_memos.js', 'utf8'), context);
    f.chat.autonomousMemos.settings.enabled = true;
    await context.UvUAutonomousMemos.run(f.chat, { force: true });
    assert.match(sentMessages[0].content, /从角色当时的视角/);
    assert.match(sentMessages[0].content, /assistant 是角色，user 是对方/);
    assert.match(sentMessages[0].content, /经历、感受和打算各自保留原来的含义/);
    assert.match(sentMessages[0].content, /没有新的内容值得记录时选择跳过/);
    assert.equal(f.chat.autonomousMemos.entries.length, 0);
    const input = JSON.parse(sentMessages[1].content);
    assert.equal(input.messages.length, 4);
    assert.equal(input.messages[0].content, '消息 6');

    const entry = { id: 'visible', title: '可回看', content: '一页手记', theme: '', visibility: 'public', revealed: true, favorite: false, createdAt: Date.now() };
    f.chat.autonomousMemos.entries.push(entry);
    const now = Date.now();
    await context.UvUAutonomousMemos.useInChat(f.chat, entry.id, now);
    assert.equal(f.chat.autonomousMemoContext.remainingTurns, 5);
    assert.equal(f.chat.autonomousMemoContext.expiresAt, now + 15 * 60 * 1000);
    await context.UvUAutonomousMemos.cancelTemporaryContext(f.chat);
    assert.equal(f.chat.autonomousMemoContext, undefined);
});

test('F-119 deleting an active memo rolls back its entry and temporary context together on save failure', async () => {
    const { chat, context, api } = fixture('{"decision":"write","title":"书店灯光","content":"窗边的绿灯","visibility":"public"}');
    await api.run(chat, { force: true });
    const [entry] = chat.autonomousMemos.entries;
    await api.useInChat(chat, entry.id);
    const previous = chat.autonomousMemoContext;
    context.saveData = async () => {
        assert.equal(chat.autonomousMemos.entries.length, 0);
        assert.equal(chat.autonomousMemoContext, undefined);
        throw new Error('storage failure');
    };
    await assert.rejects(api.patchEntry(chat, entry.id, { deleted: true }), /storage failure/);
    assert.deepEqual(chat.autonomousMemos.entries, [entry]);
    assert.equal(chat.autonomousMemoContext, previous);
    assert.match(api.temporaryContext(chat), /绿灯/);

    context.saveData = async () => {};
    await api.patchEntry(chat, entry.id, { deleted: true });
    assert.equal(chat.autonomousMemos.entries.length, 0);
    assert.equal(chat.autonomousMemoContext, undefined);
    assert.equal(api.temporaryContext(chat), '');
});

test('invalid model output is rejected without committing trigger or records', async () => {
    for (const response of ['{}', '{"decision":"write","content":"missing title only okay but title fallback"}', 'not-json']) {
        const f = fixture(response);
        if (response.includes('missing title')) {
            await f.api.run(f.chat, { force: true });
            assert.equal(f.chat.autonomousMemos.entries[0].title, '未命名手记');
        } else {
            await assert.rejects(f.api.run(f.chat, { force: true }));
            assert.equal(f.chat.autonomousMemos.triggers.length, 0);
            assert.equal(f.chat.autonomousMemos.entries.length, 0);
        }
    }
});

test('failed entry edits roll back without mutating the previously saved object', async () => {
    const f = fixture();
    f.chat.autonomousMemos.entries.push({ id: 'saved', title: '原题', content: '原文', theme: '', visibility: 'public', revealed: true, favorite: false, createdAt: Date.now() });
    const before = JSON.stringify(f.chat.autonomousMemos);
    f.chat.autonomousMemos.entries[0].favorite = false;
    const save = f.chat;
    const context = vm.createContext({ console, AbortController, setTimeout, clearTimeout, crypto: webcrypto, db: { characters: [save] },
        saveData: async () => { throw new Error('disk'); }, resolveAutoMemoryApi: () => ({}), buildChatApiRequest: () => ({}), fetchAiResponse: async () => '' });
    context.window = context;vm.runInContext(fs.readFileSync('js/modules/autonomous_memos.js','utf8'),context);
    await assert.rejects(context.UvUAutonomousMemos.patchEntry(f.chat,'saved',{favorite:true}),/disk/);
    assert.equal(JSON.stringify(f.chat.autonomousMemos),before);
});

test('deleting older floors does not delay the next memo cadence', async () => {
    const f = fixture('<thinking>草稿</thinking>\n```json\n{"decision":"skip"}\n```');
    f.chat.autonomousMemos.settings.automatic = true;
    f.chat.autonomousMemos.settings.cadence = 2;
    await f.api.run(f.chat, { force: true });
    f.chat.history.shift();
    f.chat.history.push({ id: 'u2', role: 'user', content: '新的观察' }, { id: 'a2', role: 'assistant', content: '追加细节' });
    assert.equal((await f.api.run(f.chat)).decision, 'skip');
    assert.equal(f.calls, 2);
});

test('F-120 late autonomous notes respect the current enable switches', async () => {
    for (const change of ['enabled', 'automatic']) {
        let finish;
        const f = fixture(new Promise(resolve => { finish = resolve; }));
        f.chat.autonomousMemos.settings.automatic = true;
        f.chat.autonomousMemos.settings.cadence = 2;
        const pending = f.api.run(f.chat, { force: change === 'enabled' });
        f.chat.autonomousMemos.settings[change] = false;
        finish('{"decision":"write","title":"迟到","content":"先前设置已关闭"}');
        assert.equal((await pending).reason, 'disabled');
        assert.equal(f.chat.autonomousMemos.entries.length, 0);
        assert.equal(f.saves, 0);
        assert.equal(f.calls, 1);
    }
});
