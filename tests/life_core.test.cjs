const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Dexie = require('dexie');
const { indexedDB, IDBKeyRange } = require('fake-indexeddb');
const { webcrypto } = require('node:crypto');
let serial = 0;

async function fixture(t) {
    const store = new Dexie(`life-core-${Date.now()}-${serial++}`, { indexedDB, IDBKeyRange });
    store.version(1).stores({ globalSettings: 'key', lifeEvents: '&eventId, owner, type, occurredAt, expiresAt, [owner+occurredAt]', lifeReceipts: '[owner+consumer+eventId], eventId', lifeDedupe: '[owner+type+dedupeKey]' });
    await store.open(); t.after(() => store.close());
    class CustomEvent extends Event { constructor(type, options = {}) { super(type); this.detail = options.detail; } }
    const chat = { id: 'char', activeArchiveId: 'a', history: [], memoryJournals: [] };
    const context = { dexieDB: store, db: { characters: [chat] }, crypto: webcrypto, structuredClone, Event, EventTarget, CustomEvent, TextEncoder, Intl, Date, console, setTimeout,
        saveData: async () => {}, navigator: {} };
    context.window = context; context.globalThis = context;
    vm.createContext(context);
    for (const file of ['calendar_core', 'life_bus', 'life_core']) vm.runInContext(fs.readFileSync(path.join(__dirname, `../js/modules/${file}.js`), 'utf8'), context);
    await context.UvULifeBus.saveSettings({ internal: true });
    return { ...context, chat, store, B: context.UvULifeBus, C: context.UvUCalendar, L: context.UvULife, context };
}

test('life day projection is lazy, owner scoped, and idempotent', async t => {
    const { chat, B, C, L } = await fixture(t), owner = C.owner(chat), day = C.today();
    await B.publish({ owner, type: 'music.playback.started', source: 'music', payload: { title: 'Test song' } });
    assert.equal((await L.dayState(owner, day)).observations.length, 0);
    assert.equal((await L.collect(chat, day)).observations.length, 1);
    assert.equal((await L.collect(chat, day)).observations.length, 1);
    chat.activeArchiveId = 'b';
    assert.equal((await L.collect(chat, day)).observations.length, 0);
    await assert.rejects(L.dayState(owner, day), /角色或存档/);
});

test('plan extraction only accepts explicit dated times and skips cancelled plans', async t => {
    const { L } = await fixture(t);
    const plans = L.extractPlans([{ id: '1', content: '明天下午3点一起去散步' }, { id: '2', content: '有空再见' }, { id: '3', content: '明天15:00不去散步' }], '2026-12-10');
    assert.equal(plans.length, 1); assert.equal(plans[0].date, '2026-12-11'); assert.equal(plans[0].time, '15:00');
});

test('confirmation protects manual schedules and accepts new nonconflicting plans once', async t => {
    const { chat, C, L } = await fixture(t), owner = C.owner(chat), day = C.today();
    const plan = { id: 'p1', date: day, time: '17:00', endTime: '18:00', title: '一起散步', status: 'pending' };
    let state = await L.updateDay(owner, day, value => { value.proposals.push(plan); });
    const event = await C.saveEvent({ owner, start: day, title: '手动安排', time: '17:00', endTime: '18:00' });
    await assert.rejects(L.confirmPlan(chat, day, plan.id, state.revision), /手动或锁定/);
    await C.removeEvent(event.id, event.rev);
    await L.confirmPlan(chat, day, plan.id, state.revision);
    assert.equal(C.events(owner, day).filter(item => item.id === 'life:p1').length, 1);
    state = await L.dayState(owner, day);
    await assert.rejects(L.confirmPlan(chat, day, plan.id, state.revision), /已处理/);
});

test('day review writes only upon confirmation and carries independent provenance', async t => {
    const { chat, C, L } = await fixture(t), owner = C.owner(chat), day = C.today();
    const state = await L.dayState(owner, day);
    assert.equal(chat.memoryJournals.length, 0);
    const id = await L.confirmReview(chat, day, '今天一起听歌', state.revision);
    assert.equal(chat.memoryJournals.length, 1); assert.equal(chat.memoryJournals[0].source, 'life-day-review');
    assert.equal(await L.confirmReview(chat, day, '今天一起听歌', (await L.dayState(owner, day)).revision), id);
    assert.equal(chat.memoryJournals.length, 1);
});

test('A and B remain independent, disabled requests preserve object and UTF8 bytes', async t => {
    const { chat, C, B } = await fixture(t), owner = C.owner(chat), day = C.today();
    await C.saveProfile(owner, { shareSchedule: true });
    await C.saveEvent({ owner, start: day, title: '测试日程' });
    for (const internal of [false, true]) {
        const body = { messages: [{ role: 'system', content: '完整1900主段\n<消息格式库>原样</消息格式库>' }, { role: 'user', content: '你好' }], temperature: 1 };
        await B.saveSettings({ internal, chatContext: false });
        assert.equal(B.appendContext(body, chat), body);
        const bytes = Buffer.from(JSON.stringify(body));
        await B.saveSettings({ internal, chatContext: true });
        const next = await B.appendContext(body, chat);
        assert.ok(next.messages[0].content.startsWith(body.messages[0].content));
        assert.ok(next.messages[0].content.endsWith('</secondary_life_context>'));
        assert.match(next.messages[0].content, /【生活背景记录】\n日程是安排，心情是当时的感受。\n日程：测试日程/);
        assert.deepEqual(Buffer.from(JSON.stringify(body)), bytes);
        assert.deepEqual(next.messages.slice(1), body.messages.slice(1));
        const gemini = { contents: [{ role: 'user', parts: [{ text: '你好' }] }], system_instruction: { parts: [{ text: '完整原文' }] } };
        const withBackground = await B.appendContext(gemini, chat);
        assert.ok(withBackground.system_instruction.parts[0].text.startsWith('完整原文\n\n<secondary_life_context'));
        assert.equal(withBackground.system_instruction.parts[0].text.slice('完整原文'.length),
            next.messages[0].content.slice(body.messages[0].content.length));
    }
});

test('only calendar entries missing from this request can reappear in the life background', async t => {
    const { chat, C, B } = await fixture(t), owner = C.owner(chat), day = C.today();
    await B.saveSettings({ chatContext: true });
    await C.saveProfile(owner, { shareSchedule: true, shareMood: true, shareUserSchedule: true });
    await C.saveEvent({ owner, start: day, kind: 'birthday', title: '私人生日' });
    for (const time of ['09:00', '16:00']) await C.saveEvent({ owner, start: day, title: '同名安排', time });
    await C.saveEvent({ owner: 'user', start: day, title: '同名安排', time: '09:00' });
    await C.saveMood({ owner, date: day, mood: 'happy', note: '片刻的感受' });
    const covered = {};
    const calendar = C.context(chat, day, covered);
    assert.equal(calendar.match(/同名安排/g).length, 3);
    const body = { messages: [{ role: 'system', content: '原文' + calendar }] };
    assert.equal(B.appendContext(body, chat, covered), body);
    const standalone = B.appendContext({ messages: [{ role: 'system', content: '原文' }] }, chat);
    assert.doesNotMatch(standalone.messages[0].content, /私人生日/);
    assert.match(standalone.messages[0].content, /09:00 同名安排[\s\S]*16:00 同名安排/);
    const other = { ...covered, owner: 'user' };
    assert.match(B.appendContext(body, chat, other).messages[0].content, /日程：09:00 同名安排/);
});

test('calendar budget keeps complete records and life can still supply an omitted mood', async t => {
    const { chat, C, B } = await fixture(t), owner = C.owner(chat), day = C.today();
    await B.saveSettings({ chatContext: true });
    await C.saveProfile(owner, { shareSchedule: true, shareUserSchedule: true, shareMood: true });
    for (const who of [owner, 'user']) {
        for (let i = 0; i < 12; i++) {
            await C.saveEvent({ owner: who, start: day, title: '长标题' + i + '天'.repeat(100), location: '地'.repeat(200) });
        }
    }
    await C.saveMood({ owner, date: day, mood: 'happy', note: '日历备注' });
    const covered = {};
    const calendar = C.context(chat, day, covered);
    const json = calendar.split('\n').at(-1);
    assert.ok(json.length <= 6500);
    const facts = JSON.parse(json);
    assert.equal(facts.charSchedule.length, 12);
    assert.ok(facts.userSchedule.length < 12);
    const body = { system_instruction: { parts: [{ text: '原文' + calendar }] } };
    const text = B.appendContext(body, chat, covered).system_instruction.parts[0].text;
    assert.match(text, /心情：开心/);
    assert.doesNotMatch(text, /日程：长标题|日历备注/);
});

test('chat background only includes the current archive calendar fields explicitly shared', async t => {
    const { chat, C, B, L } = await fixture(t);
    const owner = C.owner(chat), day = C.today(C.timezone(chat));
    await C.saveEvent({ owner, start: day, title: '共享日程' });
    await C.saveMood({ owner, date: day, mood: 'happy', note: '本地心情备注' });
    await B.saveSettings({ internal: true, chatContext: true });
    await B.publish({ owner, type: 'music.together.started', source: 'music', payload: { title: '本地曲目', visibility: 'private' } });
    await B.publish({ owner, type: 'call.completed', source: 'call', payload: { kind: 'voice', visibility: 'public' } });
    await B.publish({ owner, type: 'battery.state.changed', source: 'battery', payload: { levelBand: 'low' } });
    const observations = (await L.collect(chat, day)).observations;
    for (const type of ['music.together.started', 'call.completed', 'battery.state.changed']) {
        assert.equal(observations.some(item => item.type === type), true);
    }
    assert.equal(observations.some(item => item.visibility === 'public'), true);
    const bodies = [
        { messages: [{ role: 'system', content: '基线正文' }] },
        { system_instruction: { parts: [{ text: '基线正文' }] } }
    ];
    for (const [shareSchedule, shareMood] of [[false, false], [true, false], [false, true], [true, true]]) {
        await C.saveProfile(owner, { shareSchedule, shareMood });
        for (const body of bodies) {
            const next = await B.appendContext(body, chat);
            if (!shareSchedule && !shareMood) assert.equal(next, body);
            const text = next.messages?.[0].content || next.system_instruction.parts[0].text;
            assert.equal(text.includes('日程：共享日程'), shareSchedule);
            assert.equal(text.includes('心情：开心'), shareMood);
            assert.doesNotMatch(text, /本地曲目|通话|电量|本地心情备注/);
        }
    }
    chat.activeArchiveId = 'other-archive';
    for (const body of bodies) assert.equal(await B.appendContext(body, chat), body);
});
