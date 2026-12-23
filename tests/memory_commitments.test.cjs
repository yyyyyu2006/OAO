const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function fixture() {
    const chat = {
        id: 'char-1', activeArchiveId: 'archive-1',
        history: [
            { id: 'u1', role: 'user', content: '我们约好下周一起看电影。', timestamp: 1000 },
            { id: 'a1', role: 'assistant', content: '好啊，我也期待。', timestamp: 2000 }
        ],
        memoryJournals: [], autoMemorySettings: { enabled: true }
    };
    const context = vm.createContext({
        console, setTimeout, clearTimeout, AbortController,
        document: { addEventListener() {}, getElementById() { return null; } },
        window: {},
        db: { characters: [chat], groups: [], worldBooks: [] },
        saveData: async () => {}
    });
    for (const file of ['utils.js', 'modules/journal.js', 'modules/auto_memory.js']) {
        vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', file), 'utf8'), context);
    }
    return { context, chat };
}

test('mutual commitment records advance only forward and retain source evidence', () => {
    const { context, chat } = fixture();
    const record = context.createMemoryCommitment(chat, {
        kind: 'dated', category: 'A', title: '一起看电影', note: '我也期待这次约定。',
        agreement: { status: 'mutual', sourceMessageIds: ['u1', 'a1'] },
        time: { type: 'window', startAt: 100000, endAt: 200000, timezone: 'Asia/Shanghai' }
    }, 3000);

    assert.equal(record.state, 'pending');
    assert.deepEqual(Array.from(record.agreement.sourceMessageIds), ['u1', 'a1']);
    assert.equal(context.transitionMemoryCommitment(chat, record.id, 'ready', { at: 4000 }), true);
    assert.equal(context.transitionMemoryCommitment(chat, record.id, 'mentioned', { at: 5000, messageId: 'reply-1' }), true);
    assert.equal(context.transitionMemoryCommitment(chat, record.id, 'closed', { at: 6000, closeReason: 'fulfilled' }), true);
    assert.equal(record.state, 'closed');
    assert.equal(record.closeReason, 'fulfilled');
    assert.equal(context.transitionMemoryCommitment(chat, record.id, 'ready', { at: 7000 }), false);
    assert.deepEqual(Array.from(record.agreement.sourceMessageIds), ['u1', 'a1']);
});

test('unilateral, stale, cross-character, and malformed commitments are rejected', () => {
    const { context, chat } = fixture();
    const base = {
        kind: 'dated', category: 'B', title: '一起看电影', note: '期待这件事。',
        agreement: { status: 'mutual', sourceMessageIds: ['u1', 'a1'],
            sourceFingerprints: ['u1', 'a1'].map(id => context.autoMemoryMessageHash(chat.history.find(message => message.id === id))) },
        time: { type: 'date', startAt: 100000, timezone: 'Asia/Shanghai' }
    };
    assert.throws(() => context.createMemoryCommitment(chat, {
        ...base, agreement: { status: 'unilateral', sourceMessageIds: ['u1'] }
    }), /双方/);
    assert.throws(() => context.createMemoryCommitment(chat, { ...base, characterId: 'char-2' }), /角色/);
    assert.throws(() => context.createMemoryCommitment(chat, { ...base, archiveId: 'archive-2' }), /存档/);
    assert.throws(() => context.createMemoryCommitment(chat, {
        ...base, time: { type: 'date', startAt: 'not-a-date', timezone: 'Asia/Shanghai' }
    }), /时间/);

    chat.history[0].content = '改期了';
    assert.throws(() => context.createMemoryCommitment(chat, base), /来源/);
});

test('automatic extraction only accepts adjacent mutual promise exchanges with a supported time cue', () => {
    const { context, chat } = fixture();
    const records = context.extractMutualMemoryCommitments(chat, chat.history, 3000);
    assert.equal(records.length, 1);
    assert.equal(records[0].state, 'pending');
    assert.equal(records[0].kind, 'prep');
    assert.equal(records[0].category, 'B');
    assert.equal(records[0].time.type, 'relative');
    assert.deepEqual(Array.from(records[0].agreement.sourceMessageIds), ['u1', 'a1']);

    const unilateral = { ...chat, activeArchiveId: 'archive-2', history: [
        { id: 'u2', role: 'user', content: '我们约好明天见面。', timestamp: 1000 },
        { id: 'a2', role: 'assistant', content: '你刚刚提到明天。', timestamp: 2000 }
    ], memoryCommitments: { version: 1, revision: 0, items: [] } };
    assert.equal(context.extractMutualMemoryCommitments(unilateral, unilateral.history, 3000).length, 0);

    const cancelled = { ...unilateral, history: [
        { id: 'u3', role: 'user', content: '我们约好明天见面，但还是取消吧。', timestamp: 1000 },
        { id: 'a3', role: 'assistant', content: '好，取消。', timestamp: 2000 }
    ] };
    assert.equal(context.extractMutualMemoryCommitments(cancelled, cancelled.history, 3000).length, 0);

    for (const reply of ['好，但是我不能保证。', '嗯，我不想去。', '好吧，之后再说。']) {
        const rejected = { ...unilateral, history: [
            { id: 'u4', role: 'user', content: '我们约好明天见面。', timestamp: 1000 },
            { id: 'a4', role: 'assistant', content: reply, timestamp: 2000 }
        ] };
        assert.equal(context.extractMutualMemoryCommitments(rejected, rejected.history, 3000).length, 0);
    }
});

test('F-249 wrapped chat messages create a commitment whose original evidence is revalidated', () => {
    const { context, chat } = fixture();
    chat.history[0].content = '[我的消息：我们约好下周一起看电影。]';
    chat.history[1].content = '[晴的消息：好啊，我也期待。]';
    const before = JSON.stringify(chat.history);
    const records = context.extractMutualMemoryCommitments(chat, chat.history, 3000);
    assert.equal(records.length, 1);
    assert.equal(context.memoryCommitmentSourcesCurrent(chat, records[0]), true);
    assert.equal(JSON.stringify(chat.history), before);
    chat.history[1].content = '[晴的消息：好呀，我也期待。]';
    assert.equal(context.memoryCommitmentSourcesCurrent(chat, records[0]), false);
});

test('birthday extraction rejects impossible calendar dates while accepting leap day', () => {
    const { context, chat } = fixture();
    const makeChat = (id, content) => ({
        id, activeArchiveId: 'archive-1',
        history: [
            { id: `${id}-u`, role: 'user', content, timestamp: 1000 },
            { id: `${id}-a`, role: 'assistant', content: '好啊，我也期待。', timestamp: 2000 }
        ],
        memoryCommitments: { version: 1, revision: 0, items: [] }
    });
    const impossible = makeChat('impossible', '我们约好4月31日一起庆祝生日。');
    const leapDay = makeChat('leap-day', '我们约好2月29日一起庆祝生日。');

    assert.equal(context.extractMutualMemoryCommitments(impossible, impossible.history, 3000).length, 0);
    const records = context.extractMutualMemoryCommitments(leapDay, leapDay.history, 3000);
    assert.equal(records.length, 1);
    assert.equal(records[0].time.recurrence, 'yearly:02-29');
    assert.equal(chat.memoryCommitments, undefined);
});

test('A, B, and C commitment intake respects their repetition limits', () => {
    const { context, chat } = fixture();
    const now = Date.now();
    const create = (category, title, at = now, type = 'window', recurrence = null) => context.createMemoryCommitment(chat, {
        kind: category === 'A' ? 'milestone' : category === 'B' ? 'dated' : 'casual', category, title, note: title,
        agreement: { status: 'mutual', sourceMessageIds: ['u1', 'a1'] },
        time: { type, startAt: at, endAt: type === 'recurring' ? null : at + 10000, timezone: 'UTC', recurrence }
    }, at);
    assert.ok(create('B', '电影计划一'));
    assert.ok(create('B', '电影计划二'));
    assert.ok(create('B', '电影计划三'));
    assert.equal(create('B', '电影计划四'), null);
    assert.ok(create('C', '找时间散步'));
    assert.equal(create('C', '找时间喝茶'), null);
    const birthday = create('A', '生日一起庆祝', now, 'recurring', 'yearly:04-02');
    assert.equal(create('A', '生日一起庆祝', now + 86400000, 'recurring', 'yearly:04-02').id, birthday.id);
});

test('relative cues use the user message date in the agreement timezone, even when confirmed later', () => {
    for (const [timezone, expected] of [['Asia/Shanghai', '2026-12-22'], ['UTC', '2026-12-21'], ['invalid', null]]) {
        const { context, chat } = fixture();
        const now = Date.parse('2026-12-22T17:30:00Z');
        chat.history[0].timestamp = now - 86400000;
        chat.history[0].content = '我们约好明天一起看花。';
        chat.history[1].timestamp = now;
        context.createMemoryCommitment(chat, {
            kind: 'prep', category: 'B', title: '一起看花', note: chat.history[0].content,
            agreement: { status: 'mutual', sourceMessageIds: ['u1', 'a1'] },
            time: { type: 'relative', startAt: now, endAt: now + 86400000, timezone }
        }, now - 100);
        const block = context.memoryCommitmentCueBlock(chat, now);
        assert.match(block, /明天一起看花/);
        if (expected) assert.ok(block.includes(expected), block);
        else assert.doesNotMatch(block, /2026-|Invalid Date|NaN/);
    }
});

test('commitment cue is appended only for eligible context and advances after a current delivered reply', async () => {
    const { context, chat } = fixture();
    assert.equal(context.buildPromptWithVectorMemory(chat, () => 'BASE', ''), 'BASE');
    const now = Date.now();
    const record = context.createMemoryCommitment(chat, {
        kind: 'dated', category: 'B', title: '周末一起看电影', note: '我们约好周末一起看电影。',
        agreement: { status: 'mutual', sourceMessageIds: ['u1', 'a1'] },
        time: { type: 'window', startAt: now - 1000, endAt: now + 60000, timezone: 'Asia/Shanghai' }
    }, now - 100);
    const prompt = context.buildPromptWithVectorMemory(chat, () => 'BASE', 'VECTOR');
    assert.ok(prompt.indexOf('VECTOR') < prompt.indexOf('[记忆契机]'));
    assert.match(prompt, /\[记忆契机\]/);
    assert.match(prompt, /相对时间从当时算起，具体日期以明确记录为准/);
    assert.ok(prompt.includes(JSON.stringify(record.note)));
    assert.doesNotMatch(prompt, /遇到严肃、冲突|不要催促、追问/);
    assert.equal(await context.recordMemoryCommitmentCue(chat, 'archive-1', chat.history), true);
    assert.equal(record.state, 'mentioned');
    assert.equal(context.db.memoryCommitmentRuntime.lastTriggeredKey.includes(record.id), true);
    assert.equal(context.selectMemoryCommitmentCue(chat, now + 1), null);
    chat.history.push({ id: 'u2', role: 'user', content: '你今天怎么样？', timestamp: Date.now() + 1000 });
    chat.history.push({ id: 'a2', role: 'assistant', content: '我挺好的。', timestamp: Date.now() + 2000 });
    assert.equal(await context.recordMemoryCommitmentCue(chat, 'archive-1', chat.history), true);
    assert.equal(record.state, 'closed');
    assert.equal(record.closeReason, 'expired');
    assert.equal(record.stickyRemaining, 0);
});

test('disabled memory settings leave commitment storage dormant and preserve the base prompt', () => {
    const { context, chat } = fixture();
    chat.autoMemorySettings.enabled = false;
    const record = context.createMemoryCommitment(chat, {
        kind: 'dated', category: 'B', title: '一起看电影', note: '我们约好周末一起看电影。',
        agreement: { status: 'mutual', sourceMessageIds: ['u1', 'a1'] },
        time: { type: 'window', startAt: Date.now() - 1000, endAt: Date.now() + 60000, timezone: 'UTC' }
    });
    assert.equal(context.hasMemoryCommitmentCueCandidates(chat), false);
    assert.equal(context.memoryCommitmentCueBlock(chat), '');
    assert.equal(context.buildPromptWithVectorMemory(chat, () => 'BASE', ''), 'BASE');
    assert.equal(record.state, 'pending');
});

test('stale or cancelled requests release a reserved cue without changing stored state', async () => {
    const { context, chat } = fixture();
    const now = Date.now();
    const record = context.createMemoryCommitment(chat, {
        kind: 'dated', category: 'B', title: '一起看电影', note: '电影约定',
        agreement: { status: 'mutual', sourceMessageIds: ['u1', 'a1'] },
        time: { type: 'window', startAt: now - 1000, endAt: now + 60000, timezone: 'UTC' }
    }, now - 100);
    context.buildPromptWithVectorMemory(chat, () => 'BASE', '');

    assert.equal(await context.recordMemoryCommitmentCue(chat, 'archive-1', chat.history, () => false), false);
    assert.equal(record.state, 'pending');
    assert.equal(context.db.memoryCommitmentRuntime?.lastTriggeredAt ?? null, null);
    assert.match(context.buildPromptWithVectorMemory(chat, () => 'BASE', ''), /\[记忆契机\]/);
    context.releaseMemoryCommitmentCue(chat, chat.history);
});

test('an explicit cancellation closes only the matching promise after the response is delivered', async () => {
    const { context, chat } = fixture();
    const now = Date.now();
    const record = context.createMemoryCommitment(chat, {
        kind: 'dated', category: 'B', title: '周末一起看电影', note: '我们约好周末一起看电影。',
        agreement: { status: 'mutual', sourceMessageIds: ['u1', 'a1'] },
        time: { type: 'window', startAt: now - 1000, endAt: now + 60000, timezone: 'Asia/Shanghai' }
    }, now - 100);
    chat.history.push({ id: 'u2', role: 'user', content: '看电影的约定取消吧，我不去了。', timestamp: now + 100 });
    chat.history.push({ id: 'a2', role: 'assistant', content: '好，知道了。', timestamp: now + 200 });
    assert.equal(await context.recordMemoryCommitmentCue(chat, 'archive-1', chat.history), true);
    assert.equal(record.state, 'closed');
    assert.equal(record.closeReason, 'cancelled');
});

test('a confirmed fulfilled commitment becomes permanent and warms its source summary', async () => {
    const { context, chat } = fixture();
    const sourceJournal = { id: 'summary-source', title: '周末计划', content: '双方约好周末一起看电影。', createdAt: 2000,
        autoMemory: { version: 1, committed: true, kind: 'summary', sources: chat.history.map(message => ({
            id: message.id, hash: context.autoMemoryMessageHash(message)
        })) }, lastRecalledAt: 2100, recallCount: 2 };
    chat.memoryJournals = [sourceJournal];
    const now = Date.now();
    const record = context.createMemoryCommitment(chat, {
        kind: 'dated', category: 'B', title: '周末一起看电影', note: '我们约好周末一起看电影。',
        agreement: { status: 'mutual', sourceMessageIds: ['u1', 'a1'] },
        time: { type: 'window', startAt: now - 86400000, endAt: now - 3600000, timezone: 'UTC' }
    }, now - 200);
    assert.equal(record.sourceJournalId, sourceJournal.id);
    chat.history.push({ id: 'u2', role: 'user', content: '我已经完成了周末一起看电影的约定。', timestamp: now - 100 });
    chat.history.push({ id: 'a2', role: 'assistant', content: '好，完成了。', timestamp: now });
    assert.equal(await context.recordMemoryCommitmentCue(chat, 'archive-1', chat.history), true);
    assert.equal(record.state, 'closed');
    assert.equal(record.closeReason, 'fulfilled');
    const permanent = chat.memoryJournals.find(journal => journal.sourceCommitmentId === record.id);
    assert.ok(permanent);
    assert.equal(permanent.isPermanent, true);
    assert.equal(permanent.sourceJournalId, sourceJournal.id);
    assert.deepEqual(Array.from(permanent.resolutionEvidence.sourceMessageIds), ['u2', 'a2']);
    assert.equal(sourceJournal.lastRecalledAt, permanent.createdAt);
    assert.equal(sourceJournal.recallCount, 3);
    chat.history.splice(chat.history.findIndex(message => message.id === 'a2'), 1);
    assert.equal(context.memoryJournalSourcesAllowed(chat, permanent), false);
});

test('confirmed cancellation and rescheduling take precedence over an elapsed commitment window', async () => {
    for (const scenario of [
        { text: '看电影的约定取消吧，我不去了。', reply: '好，知道了。', expected: 'cancelled' },
        { text: '看电影的约定改到下周吧。', reply: '好，那就改到下周。', expected: 'superseded' }
    ]) {
        const { context, chat } = fixture();
        const now = Date.now();
        const record = context.createMemoryCommitment(chat, {
            kind: 'dated', category: 'B', title: '周末一起看电影', note: '我们约好周末一起看电影。',
            agreement: { status: 'mutual', sourceMessageIds: ['u1', 'a1'] },
            time: { type: 'window', startAt: now - 86400000, endAt: now - 3600000, timezone: 'UTC' }
        }, now - 200);
        chat.history.push({ id: 'u2', role: 'user', content: scenario.text, timestamp: now - 100 });
        chat.history.push({ id: 'a2', role: 'assistant', content: scenario.reply, timestamp: now });

        assert.equal(await context.recordMemoryCommitmentCue(chat, 'archive-1', chat.history), true);
        assert.equal(record.state, 'closed');
        assert.equal(record.closeReason, scenario.expected);
    }
});

test('serious or conflict context suppresses a ready cue without mutating commitment state', () => {
    const { context, chat } = fixture();
    const now = Date.now();
    const record = context.createMemoryCommitment(chat, {
        kind: 'dated', category: 'B', title: '周末一起看电影', note: '我们约好周末一起看电影。',
        agreement: { status: 'mutual', sourceMessageIds: ['u1', 'a1'] },
        time: { type: 'window', startAt: now - 1000, endAt: now + 60000, timezone: 'Asia/Shanghai' }
    }, now - 100);
    chat.history.push({ id: 'u2', role: 'user', content: '我现在很难过，不想说话。', timestamp: now });
    assert.equal(context.buildPromptWithVectorMemory(chat, () => 'BASE', ''), 'BASE');
    assert.equal(record.state, 'pending');
});

test('editing or withdrawing a source message suppresses its old commitment cue', () => {
    const { context, chat } = fixture();
    const now = Date.now();
    const record = context.createMemoryCommitment(chat, {
        kind: 'dated', category: 'B', title: '周末一起看电影', note: '我们约好周末一起看电影。',
        agreement: { status: 'mutual', sourceMessageIds: ['u1', 'a1'] },
        time: { type: 'window', startAt: now - 1000, endAt: now + 60000, timezone: 'Asia/Shanghai' }
    }, now - 100);
    chat.history[0].content = '我后来改口了，不再约看电影。';
    assert.equal(context.buildPromptWithVectorMemory(chat, () => 'BASE', ''), 'BASE');
    assert.equal(record.state, 'pending');
    chat.history[0].content = '我们约好下周一起看电影。';
    chat.history[0].isWithdrawn = true;
    assert.equal(context.buildPromptWithVectorMemory(chat, () => 'BASE', ''), 'BASE');
});

test('regenerating a delivered commitment cue reply restores the pending cue state', async () => {
    const { context, chat } = fixture();
    const now = Date.now();
    const previousRuntime = { version: 1, lastTriggeredAt: now - 80 * 60 * 60 * 1000, lastTriggeredKey: 'older-cue' };
    context.db.memoryCommitmentRuntime = { ...previousRuntime };
    const record = context.createMemoryCommitment(chat, {
        kind: 'dated', category: 'B', title: '周末一起看电影', note: '我们约好周末一起看电影。',
        agreement: { status: 'mutual', sourceMessageIds: ['u1', 'a1'] },
        time: { type: 'window', startAt: now - 1000, endAt: now + 60000, timezone: 'UTC' }
    }, now - 100);
    chat.history.push({ id: 'u2', role: 'user', content: '周末的电影计划还记得吗？', timestamp: now });
    assert.match(context.buildPromptWithVectorMemory(chat, () => 'BASE', ''), /\[记忆契机\]/);
    chat.history.push({ id: 'reply-1', role: 'assistant', content: '我还记得我们约好周末一起看电影。', timestamp: now + 1 });
    assert.equal(await context.recordMemoryCommitmentCue(chat, 'archive-1', chat.history, () => true, now + 1), true);
    assert.equal(record.state, 'mentioned');
    assert.equal(record.stateHistory.at(-1).messageId, 'reply-1');

    chat.history.splice(-1, 1);
    assert.equal(context.rollbackMemoryCommitmentCueForSwipe(chat, ['reply-1']), 1);
    assert.equal(record.state, 'pending');
    assert.equal(record.phaseHistory.length, 0);
    assert.deepEqual(JSON.parse(JSON.stringify(context.db.memoryCommitmentRuntime)), previousRuntime);
    assert.match(context.buildPromptWithVectorMemory(chat, () => 'BASE', ''), /\[记忆契机\]/);
});

test('regenerating a fulfillment reply removes its derived memory and restores source warmth', async () => {
    const { context, chat } = fixture();
    const now = Date.now();
    const source = { id: 'source-journal', title: '电影计划', content: '周末一起看电影', lastRecalledAt: 55, recallCount: 2 };
    chat.memoryJournals.push(source);
    const record = context.createMemoryCommitment(chat, {
        kind: 'dated', category: 'B', title: '周末一起看电影', note: '我们约好周末一起看电影。',
        agreement: { status: 'mutual', sourceMessageIds: ['u1', 'a1'] },
        time: { type: 'window', startAt: now - 60000, endAt: now - 1000, timezone: 'UTC' }
    }, now - 100);
    record.sourceJournalId = source.id;
    chat.history.push({ id: 'u2', role: 'user', content: '我已经和你一起看电影了。', timestamp: now - 1 });
    chat.history.push({ id: 'reply-fulfillment', role: 'assistant', content: '好，完成了。', timestamp: now });

    assert.equal(await context.recordMemoryCommitmentCue(chat, 'archive-1', chat.history, () => true, now), true);
    assert.equal(record.state, 'closed');
    assert.equal(record.closeReason, 'fulfilled');
    assert.equal(source.recallCount, 3);
    assert.ok(chat.memoryJournals.some(journal => journal.sourceCommitmentId === record.id));

    chat.history.splice(-1, 1);
    assert.equal(context.rollbackMemoryCommitmentCueForSwipe(chat, ['reply-fulfillment']), 1);
    assert.equal(record.state, 'pending');
    assert.equal(record.resolutionEvidence, undefined);
    assert.equal(source.recallCount, 2);
    assert.equal(source.lastRecalledAt, 55);
    assert.equal(chat.memoryJournals.some(journal => journal.sourceCommitmentId === record.id), false);
});

test('regenerating the prelude of a recurring birthday allows only that phase to be retried', async () => {
    const { context, chat } = fixture();
    const now = Date.now(), date = new Date(now);
    const month = String(date.getUTCMonth() + 1).padStart(2, '0');
    const day = String(date.getUTCDate()).padStart(2, '0');
    chat.history[0].content = '我们约好生日一起庆祝。';
    const item = context.createMemoryCommitment(chat, {
        kind: 'milestone', category: 'A', title: '生日一起庆祝', note: '我们生日一起庆祝。',
        agreement: { status: 'mutual', sourceMessageIds: ['u1', 'a1'] },
        time: { type: 'recurring', startAt: Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
            timezone: 'UTC', recurrence: `yearly:${month}-${day}`, leapDayPolicy: 'feb28' }
    }, now - 100);
    assert.match(context.buildPromptWithVectorMemory(chat, () => 'BASE', ''), /\[记忆契机\]/);
    chat.history.push({ id: 'birthday-reply', role: 'assistant', content: '生日快乐。', timestamp: now });
    assert.equal(await context.recordMemoryCommitmentCue(chat, 'archive-1', chat.history, () => true, now), true);
    assert.equal(item.state, 'mentioned');

    chat.history.pop();
    assert.equal(context.rollbackMemoryCommitmentCueForSwipe(chat, ['birthday-reply']), 1);
    assert.equal(item.state, 'pending');
    assert.equal(item.phaseHistory.length, 0);
    assert.equal(context.selectMemoryCommitmentCue(chat, now).phase.phase, 'day');
});

test('commitment sources must still show an affirmative agreement about the recorded topic', () => {
    const { context, chat } = fixture();
    const now = Date.now();
    const record = context.createMemoryCommitment(chat, {
        kind: 'dated', category: 'B', title: '一起看电影', note: '电影约定',
        agreement: { status: 'mutual', sourceMessageIds: ['u1', 'a1'] },
        time: { type: 'window', startAt: now - 1000, endAt: now + 60000, timezone: 'UTC' }
    }, now - 100);

    chat.history[1].content = '你提到了下周的天气。';
    record.agreement.sourceFingerprints = chat.history.map(context.memoryCommitmentMessageFingerprint);
    assert.equal(context.memoryCommitmentSourcesCurrent(chat, record), false);
    chat.history[1].content = '好啊，我也期待。';
    record.agreement.sourceFingerprints = chat.history.map(context.memoryCommitmentMessageFingerprint);
    record.note = '我们约好一起搬家。';
    record.title = '一起搬家';
    assert.equal(context.memoryCommitmentSourcesCurrent(chat, record), false);
    record.note = '电影约定';
    record.title = '一起看电影';
    record.agreement.sourceMessageIds = ['a1', 'u1'];
    record.agreement.sourceFingerprints = chat.history.slice().reverse().map(context.memoryCommitmentMessageFingerprint);
    assert.equal(context.memoryCommitmentSourcesCurrent(chat, record), false);
    record.agreement.sourceMessageIds = ['u1', 'a1'];
    record.agreement.sourceFingerprints = chat.history.map(context.memoryCommitmentMessageFingerprint);
    chat.history[1].isStatusUpdate = true;
    record.agreement.sourceFingerprints = chat.history.map(context.memoryCommitmentMessageFingerprint);
    assert.equal(context.memoryCommitmentSourcesCurrent(chat, record), false);
});

test('yearly milestones respect leap-day policies and expose at most one prelude plus one day phase', () => {
    const { context } = fixture();
    const template = { category: 'A', kind: 'milestone', time: { type: 'recurring', timezone: 'UTC', recurrence: 'yearly:02-29' } };
    assert.equal(context.getMemoryCommitmentPhase({ ...template, time: { ...template.time, leapDayPolicy: 'skip' } }, Date.UTC(2027, 1, 28, 12)), null);
    assert.equal(context.getMemoryCommitmentPhase({ ...template, time: { ...template.time, leapDayPolicy: 'feb28' } }, Date.UTC(2027, 1, 28, 12)).phase, 'day');
    assert.equal(context.getMemoryCommitmentPhase({ ...template, time: { ...template.time, leapDayPolicy: 'mar1' } }, Date.UTC(2027, 1, 28, 12)).phase, 'prelude');
    assert.equal(context.getMemoryCommitmentPhase(template, Date.UTC(2024, 1, 29, 12)).phase, 'day');
});

test('New Year prelude and birthday share the target year cycle in the event timezone', () => {
    const { context } = fixture();
    const item = { category: 'A', kind: 'milestone', time: { type: 'recurring', timezone: 'Asia/Shanghai', recurrence: 'yearly:01-01' } };
    const prelude = context.getMemoryCommitmentPhase(item, Date.UTC(2026, 11, 30, 12));
    const day = context.getMemoryCommitmentPhase(item, Date.UTC(2026, 11, 31, 16));
    assert.equal(prelude.phase, 'prelude');
    assert.equal(day.phase, 'day');
    assert.equal(prelude.cycle, '2027-01-01');
    assert.equal(prelude.cycle, day.cycle);
});

test('global cooldown spans characters while an A birthday can take its one daily slot', () => {
    const { context, chat } = fixture();
    const now = Date.now();
    context.db.memoryCommitmentRuntime = { version: 1, lastTriggeredAt: now - 1000, lastTriggeredKey: 'other-character' };
    const regular = { id: 'regular', characterId: chat.id, archiveId: chat.activeArchiveId, state: 'ready', category: 'B', kind: 'dated',
        title: '一起看电影', note: '约好看电影',
        agreement: { sourceMessageIds: ['u1', 'a1'], sourceFingerprints: chat.history.slice(0, 2).map(context.memoryCommitmentMessageFingerprint) },
        time: { type: 'window', startAt: now - 1000, endAt: now + 60000, timezone: 'UTC' }, phaseHistory: [] };
    chat.memoryCommitments = { version: 1, revision: 0, items: [regular] };
    assert.equal(context.selectMemoryCommitmentCue(chat, now), null);

    const date = new Date(now), month = date.getUTCMonth() + 1, day = date.getUTCDate();
    chat.history[0].content = '我们约好生日一起庆祝。';
    const birthday = { ...regular, id: 'birthday', category: 'A', kind: 'milestone',
        title: '生日一起庆祝', note: '生日一起庆祝',
        agreement: { sourceMessageIds: ['u1', 'a1'], sourceFingerprints: chat.history.map(context.memoryCommitmentMessageFingerprint) },
        time: { type: 'recurring', recurrence: `yearly:${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`, timezone: 'UTC', leapDayPolicy: 'feb28' } };
    chat.memoryCommitments.items.push(birthday);
    const selected = context.selectMemoryCommitmentCue(chat, now);
    assert.equal(selected.item.id, 'birthday');
    assert.equal(selected.phase.phase, 'day');
    birthday.phaseHistory = [{ phase: 'day', cycle: selected.phase.cycle }];
    assert.equal(context.selectMemoryCommitmentCue(chat, now), null);
});

test('an A milestone can use both its prelude and day phase in the same annual cycle', async () => {
    const { context, chat } = fixture();
    chat.history[0].content = '我们约好生日一起庆祝。';
    const now = Date.now(), eventDate = new Date(now + 2 * 86400000);
    const month = String(eventDate.getUTCMonth() + 1).padStart(2, '0'), day = String(eventDate.getUTCDate()).padStart(2, '0');
    const record = context.createMemoryCommitment(chat, {
        kind: 'milestone', category: 'A', title: '生日一起庆祝', note: '我们生日一起庆祝。',
        agreement: { status: 'mutual', sourceMessageIds: ['u1', 'a1'] },
        time: { type: 'recurring', startAt: Date.UTC(eventDate.getUTCFullYear(), eventDate.getUTCMonth(), eventDate.getUTCDate(), 12), timezone: 'UTC', recurrence: `yearly:${month}-${day}`, leapDayPolicy: 'feb28' }
    }, now - 100);
    assert.match(context.memoryCommitmentCueBlock(chat, now), /\[记忆契机\]/);
    assert.equal(record.state, 'pending');
    await context.recordMemoryCommitmentCue(chat, chat.activeArchiveId, chat.history);
    assert.equal(record.state, 'mentioned');
    assert.equal(record.phaseHistory.length, 1);
    assert.match(context.memoryCommitmentCueBlock(chat, now + 2 * 86400000), /\[记忆契机\]/);
    await context.recordMemoryCommitmentCue(chat, chat.activeArchiveId, chat.history);
    assert.equal(record.state, 'mentioned');
    assert.deepEqual(Array.from(record.phaseHistory, entry => entry.phase), ['prelude', 'day']);
    assert.equal(context.memoryCommitmentCueBlock(chat, now + 2 * 86400000), '');
});

test('production eligibility keeps an A milestone eligible after its prelude was mentioned', () => {
    const { context, chat } = fixture();
    chat.history[0].content = '我们约好生日一起庆祝。';
    const now = Date.now(), eventDate = new Date(now);
    const month = String(eventDate.getUTCMonth() + 1).padStart(2, '0'), day = String(eventDate.getUTCDate()).padStart(2, '0');
    const record = context.createMemoryCommitment(chat, {
        kind: 'milestone', category: 'A', title: '生日一起庆祝', note: '生日一起庆祝',
        agreement: { status: 'mutual', sourceMessageIds: ['u1', 'a1'] },
        time: { type: 'recurring', startAt: eventDate.getTime(), timezone: 'UTC', recurrence: `yearly:${month}-${day}` }
    }, now - 100);
    record.state = 'mentioned';
    record.phaseHistory = [{ phase: 'prelude', cycle: `${eventDate.getUTCFullYear()}-${month}-${day}`, at: now - 1 }];

    assert.equal(context.selectMemoryCommitmentCue(chat, now).phase.phase, 'day');
    assert.match(context.buildPromptWithVectorMemory(chat, () => 'BASE', ''), /\[记忆契机\]/);
});

test('cue preparation recognizes pending items and the second phase of a mentioned A milestone only', () => {
    const { context, chat } = fixture();
    const base = { category: 'B', kind: 'dated', time: { type: 'window' } };
    chat.memoryCommitments = { version: 1, revision: 0, items: [{ ...base, id: 'pending', state: 'pending' }] };
    assert.equal(context.hasMemoryCommitmentCueCandidates(chat), true);
    chat.memoryCommitments.items = [{ ...base, id: 'mentioned-b', state: 'mentioned' }];
    assert.equal(context.hasMemoryCommitmentCueCandidates(chat), false);
    chat.memoryCommitments.items = [{ ...base, id: 'mentioned-a', category: 'A', kind: 'milestone',
        time: { type: 'recurring' }, state: 'mentioned' }];
    assert.equal(context.hasMemoryCommitmentCueCandidates(chat), true);
    chat.memoryCommitments.items[0].state = 'closed';
    assert.equal(context.hasMemoryCommitmentCueCandidates(chat), false);
});

test('fulfilled commitment memories remain valid only while their source agreement remains valid', async () => {
    const { context, chat } = fixture();
    const now = Date.now();
    const record = context.createMemoryCommitment(chat, {
        kind: 'dated', category: 'B', title: '周末一起看电影', note: '我们约好周末一起看电影。',
        agreement: { status: 'mutual', sourceMessageIds: ['u1', 'a1'] },
        time: { type: 'window', startAt: now - 86400000, endAt: now - 3600000, timezone: 'UTC' }
    }, now - 200);
    chat.history.push({ id: 'u2', role: 'user', content: '我已经完成了周末一起看电影的约定。', timestamp: now - 100 });
    chat.history.push({ id: 'a2', role: 'assistant', content: '好，完成了。', timestamp: now });
    await context.recordMemoryCommitmentCue(chat, 'archive-1', chat.history, () => true, now);
    const promoted = chat.memoryJournals.find(journal => journal.sourceCommitmentId === record.id);
    assert.ok(promoted);
    assert.equal(context.memoryJournalSourcesAllowed(chat, promoted), true);

    chat.history[0].content = '我们改成下周再考虑看电影。';
    assert.equal(context.memoryJournalSourcesAllowed(chat, promoted), false);
    chat.history[0].content = '我们约好下周一起看电影。';
    assert.equal(context.memoryJournalSourcesAllowed(chat, promoted), true);
    chat.history[1].isWithdrawn = true;
    assert.equal(context.memoryJournalSourcesAllowed(chat, promoted), false);
});

test('only one character can reserve a non-birthday cue across concurrent chats', () => {
    const { context, chat } = fixture();
    const now = Date.now();
    const add = target => context.createMemoryCommitment(target, {
        kind: 'dated', category: 'B', title: '周末一起看电影', note: '我们约好周末一起看电影。',
        agreement: { status: 'mutual', sourceMessageIds: ['u1', 'a1'] },
        time: { type: 'window', startAt: now - 1000, endAt: now + 60000, timezone: 'UTC' }
    }, now - 100);
    add(chat);
    const other = { ...chat, id: 'char-2', activeArchiveId: 'archive-2', history: chat.history.map(message => ({ ...message })), memoryCommitments: undefined };
    context.db.characters.push(other);
    add(other);
    assert.match(context.memoryCommitmentCueBlock(chat), /\[记忆契机\]/);
    assert.equal(context.memoryCommitmentCueBlock(other), '');
    context.releaseMemoryCommitmentCue(chat, chat.history);
    assert.match(context.memoryCommitmentCueBlock(other), /\[记忆契机\]/);
    context.releaseMemoryCommitmentCue(other, other.history);
});

test('current memory, character-memo, and couple-space facts suppress a duplicate cue', async () => {
    const { context, chat } = fixture();
    const now = Date.now(), date = new Date(now);
    const month = String(date.getUTCMonth() + 1).padStart(2, '0'), day = String(date.getUTCDate()).padStart(2, '0');
    const item = context.createMemoryCommitment(chat, {
        kind: 'milestone', category: 'A', title: '生日一起庆祝', note: '我们生日一起庆祝。',
        agreement: { status: 'mutual', sourceMessageIds: ['u1', 'a1'] },
        time: { type: 'recurring', startAt: Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 12), timezone: 'UTC', recurrence: `yearly:${month}-${day}`, leapDayPolicy: 'feb28' }
    }, now - 100);
    context.window.UvUCoupleSpaceStorage = {
        getSpace: async () => ({ id: 'space-1', status: 'active' }),
        list: async () => [{ title: '生日一起庆祝', yearly: true, date: `${date.getUTCFullYear()}-${month}-${day}` }]
    };
    assert.equal(await context.prepareMemoryCommitmentCue(chat), false);
    assert.doesNotMatch(context.buildPromptWithVectorMemory(chat, () => 'BASE', ''), /\[记忆契机\]/);
    assert.equal(item.state, 'pending');
});

test('vector recall and approved character memos each suppress an already-covered milestone cue', async () => {
    for (const source of ['vector', 'favorite', 'character-memo']) {
        const { context, chat } = fixture();
        const now = Date.now(), date = new Date(now);
        const month = String(date.getUTCMonth() + 1).padStart(2, '0'), day = String(date.getUTCDate()).padStart(2, '0');
        context.createMemoryCommitment(chat, {
            kind: 'milestone', category: 'A', title: '生日一起庆祝', note: '我们生日一起庆祝。',
            agreement: { status: 'mutual', sourceMessageIds: ['u1', 'a1'] },
            time: { type: 'recurring', startAt: Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 12),
                timezone: 'UTC', recurrence: `yearly:${month}-${day}`, leapDayPolicy: 'feb28' }
        }, now - 100);

        if (source === 'favorite') chat.memoryJournals.push({ id: 'birthday-memory', title: '生日一起庆祝',
            content: '我们生日一起庆祝。', isFavorited: true });
        if (source === 'character-memo') context.getCharacterMemoContext = () => '【已确认备忘录】我们生日一起庆祝。';
        const vectorContext = source === 'vector' ? '生日一起庆祝' : '';

        assert.equal(await context.prepareMemoryCommitmentCue(chat, vectorContext), false, source);
        assert.equal(chat.memoryCommitments.items[0].state, 'pending', source);
    }
});

test('failed persistence rolls back a cue state transition and global cooldown', async () => {
    const { context, chat } = fixture();
    const now = Date.now();
    const record = context.createMemoryCommitment(chat, {
        kind: 'dated', category: 'B', title: '周末一起看电影', note: '我们约好周末一起看电影。',
        agreement: { status: 'mutual', sourceMessageIds: ['u1', 'a1'] },
        time: { type: 'window', startAt: now - 1000, endAt: now + 60000, timezone: 'Asia/Shanghai' }
    }, now - 100);
    context.buildPromptWithVectorMemory(chat, () => 'BASE', '');
    context.saveData = async () => { throw new Error('quota'); };
    assert.equal(await context.recordMemoryCommitmentCue(chat, 'archive-1', chat.history), false);
    assert.equal(record.state, 'pending');
    assert.equal(context.db.memoryCommitmentRuntime, undefined);
});

test('commitment backup validation accepts legacy absence and rejects invalid lifecycle data', () => {
    const context = vm.createContext({
        console, structuredClone, Blob, File, atob, window: {},
        document: { addEventListener() {} }, localStorage: { getItem() { return null; } }
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/modules/storage.js'), 'utf8'), context);
    assert.doesNotThrow(() => context.storageValidateModules({ characters: [{ id: 'legacy' }] }));
    const valid = { version: 1, revision: 1, items: [{
        id: 'commitment-1', characterId: 'char-1', archiveId: 'archive-1', kind: 'dated', category: 'A',
        state: 'pending', title: '生日', note: '一起庆祝。',
        agreement: { status: 'mutual', sourceMessageIds: ['u1', 'a1'], sourceFingerprints: ['u-hash', 'a-hash'] },
        time: { type: 'date', startAt: 100000, endAt: null, timezone: 'Asia/Shanghai', recurrence: null, leapDayPolicy: null },
        createdAt: 3000, updatedAt: 3000, mentionedAt: null, closedAt: null, closeReason: null,
        lastTriggeredCycle: null, lastTriggeredPhase: null, phaseHistory: [], stickyRemaining: 0, version: 1
    }] };
    assert.doesNotThrow(() => context.storageValidateModules({ characters: [{ id: 'char-1', memoryCommitments: valid }] }));
    assert.doesNotThrow(() => context.storageValidateModules({ memoryCommitmentRuntime: { version: 1, lastTriggeredAt: null, lastTriggeredKey: null } }));
    assert.throws(() => context.storageValidateModules({ memoryCommitmentRuntime: { version: 2, lastTriggeredAt: 'bad' } }), /版本/);
    assert.throws(() => context.storageValidateModules({ characters: [{ id: 'char-1', memoryCommitments: {
        ...valid, items: [{ ...valid.items[0], state: 'forgotten' }]
    } }] }), /状态/);
    assert.throws(() => context.storageValidateModules({ characters: [{ id: 'char-1', memoryCommitments: {
        ...valid, items: [{ ...valid.items[0], agreement: { status: 'unilateral', sourceMessageIds: ['u1'] } }]
    } }] }), /双方确认/);
});
