const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { evidenceFixture } = require('./helpers/memory_evidence.cjs');

function setup(type = 'private') {
    const app = evidenceFixture({ eventRecallMode: 'on' }, type);
    const { c, chat } = app;
    return { ...app, index: (history, now) => c.UvUMemoryEventIndex.build(chat, type, history, now) };
}

test('index is opt-in, scoped, reusable and rebuilt after inline edits, hiding, recall and duplicate IDs', () => {
    const { chat, say, index } = setup();
    delete chat.autoMemorySettings.eventRecallMode;
    const a = say('user', '我养的橘猫叫小满。');
    assert.equal(index(), null);
    chat.autoMemorySettings.eventRecallMode = 'preview';
    const snapshot = JSON.stringify(chat);
    const first = index();
    assert.equal(first.reused, 0);
    assert.equal(index().reused, 1);
    assert.equal(JSON.stringify(chat), snapshot);
    const b = say('user', '我的生日是六月二日。');
    assert.equal(index().reused, 1);
    a.content = a.parts[0].text = '[小禾的消息：我养的橘猫叫谷雨。]';
    assert.ok(index().terms.has('谷雨') && !index().terms.has('小满'));
    chat.activeArchiveId = 'new';
    const switched = index();
    assert.notEqual(switched.owner, first.owner);
    assert.equal(switched.reused, 0);
    chat.myPersona = '另一身份';
    assert.equal(index().reused, 0);
    b.isHidden = true;
    a.isWithdrawn = true;
    assert.equal(index().messageCount, 0);
    a.isWithdrawn = false;
    chat.history.push({ ...a });
    assert.equal(index().messageCount, 0);
});

test('chain ties proposal, preparations, change and cancellation to exact speakers, days and source messages', () => {
    const { say, index, c } = setup();
    const when = new Date(2026, 0, 31, 23, 30).getTime();
    say('user', '我们约好明天去海洋馆看白鲸。', { timestamp: when });
    say('assistant', '我去过海洋馆了。');
    say('user', '门票买好了。');
    say('user', '海洋馆改到下周日了。');
    say('user', '加班，海洋馆取消了。');
    say('user', '下次一起去海洋馆吧。');
    say('user', '海洋馆去过几次');
    const x = index(), first = x.chains[0];
    assert.equal(x.chains.length, 3);
    assert.deepEqual(Array.from(first.nodes, n => n.state), ['agreed', 'progress', 'rescheduled', 'cancelled']);
    assert.equal(first.first.day, '2026-01-31');
    assert.equal(first.first.eventDay, '2026-02-01');
    assert.equal(first.last.floor, 5);
    assert.equal(first.last.revision, c.autoMemoryMessageHash(c.db.characters[0].history[4]));
    assert.equal(first.state, 'cancelled');
    assert.ok(x.links.get('m4').has(first) && x.terms.get('白鲸').has(first));
    assert.equal(x.chains[2].state, 'plan');
});

test('a vague follow-up cannot close multiple plans; wish, counterfactual and recollection have different meaning', () => {
    const { say, index } = setup();
    for (const line of ['明天去动物园。','下周去海洋馆。','那次取消了。','好想去海洋馆。','如果去了海洋馆就好了。',
        '我朋友去过海洋馆。','记得我们曾经去过海洋馆。','我可能看过白鲸。','我们没有取消。']) say('user', line);
    const x = index();
    assert.deepEqual(Array.from(x.chains, ch => ch.state), ['plan', 'plan', 'cancelled', 'wish', 'hypothesis', 'completed', 'recalled', 'uncertain', 'stated']);
    assert.equal(x.chains[5].first.actor, 'third:朋友');
    assert.equal(x.chains[5].first.speaker, 'user');
});

test('version history is half-open for addresses, with date of change distinct from date of writing', async () => {
    const { say, index, move } = setup();
    say('user', '我住在杭州。', { timestamp: new Date(2026,0,2,12).getTime() });
    say('user', '我想搬到宁波。', { timestamp: new Date(2026,0,3,12).getTime() });
    say('user', '昨天我搬到了成都。', { timestamp: new Date(2026,1,11,12).getTime() });
    const { next } = await move();
    const x = index(), m = x.chains[0].first;
    assert.equal(m.validUntil, '2026-02-10');
    assert.equal(x.nodes.get(m.successor).first.validFrom, '2026-02-10');
    const old = x.chains.find(ch => ch.first.journalId === 'old').first;
    assert.equal(x.nodes.get(old.successor).first.previous, old.id);
    assert.equal(old.validUntil, '2026-02-10');
    next.qualityReview = { status: 'pending' };
    assert.ok(index().invalidFacts.has(old.id));
});

test('only permitted linked originals enter the index; a private note is never itself an event', () => {
    const { chat, say, index, c } = setup(), api = c.UvUMemoryContinuity;
    chat.memoryContinuity = ['author','belief','observed','delivered','observed'].map((state, i) => {
        const m = say('user', '第' + i + '条白鲸原文。');
        return { id: 't' + i, revision: 1, scope: api.scope(chat), subjectId: chat.id, objectId: null,
            kind: 'knowledge', note: '幕后笔记', knowledgeState: state, viewers: state === 'author' ? [] : [chat.id],
            effectiveAt: i === 4 ? '2099-01-01' : null, sourceRefs: [api.messageRef(m)] };
    });
    assert.deepEqual(Array.from(index().chains, ch => ch.first.knowledge), ['observed','delivered']);
    assert.ok(!index().terms.has('幕后'));
    chat.history[2].content = '错版白鲸';
    assert.equal(index().chains.length, 1);
    chat.myPersona = '不同身份';
    assert.equal(index().chains.length, 0);
});

test('unknown members, system, forwarded, hidden, multimedia and disallowed sources are not searchable', () => {
    const { chat, say, index } = setup('group');
    chat.characterMemos = { settings: { excludedTopics: ['避开'] } };
    say('assistant', '我养了一只猫。', { senderId: 'm' });
    say('assistant', '别的群成员。', { senderId: 'x' });
    for (const flags of [{ isSystem: true }, { isThinking: true }, { relationshipDelivery: true }, { isHidden: true },
        { isContextDisabled: true }, { scene: {} }, { forwardedChat: {} }, { storyBridge: {} }, { quote: {} },
        { document: {} }, { type: 'image' }, { parts: [{ type: 'image' }] }]) say('user', '不应出现。', flags);
    say('user', '避开那件事。');
    const x = index();
    assert.equal(x.chains.length, 1);
    assert.equal(x.chains[0].first.speaker, 'member:m');
});

test('cooperative warm-up rechecks edits, permissions and cancellation before using a cached parse', async () => {
    const { c, chat, say, index } = setup();
    for (let i = 0; i < 580; i++) say('user', '这一条是第' + i + '条。');
    let yields = 0;
    c.scheduler = { async yield() {
        yields++;
        chat.history[0].isContextDisabled = true;
        chat.history[1].content = '重新编辑后，猫叫春分。';
    } };
    await c.UvUMemoryEventIndex.warm(chat, 'private', chat.history, () => true);
    const x = index();
    assert.ok(yields && x.reused >= 570);
    assert.ok(x.terms.has('春分') && !x.links.has('m0'));
});

test('creating a branch inside a plan cannot inherit its later outcome or zero-floor future entries; original retained', async () => {
    const { chat, say, index, c, load } = setup();
    Object.assign(c, { prompt: () => '过去分支', openChatRoom(){}, UvUScene: null });
    vm.runInContext('processToastQueue=()=>{}', c);
    load('chat_archives'); load('memory_library');
    const start = say('user', '明天约好一起看电影。');
    say('user', '电影取消了。');
    c.ensureChatArchives(chat);
    await c.saveLibraryMemory(chat, { title: '决赛', content: '后来拿到冠军。' });
    const original = chat.activeArchiveId;
    assert.equal(index().chains[0].state, 'cancelled');
    await c.createBranchArchiveAtMessage(start.id);
    assert.notEqual(original, chat.activeArchiveId);
    assert.equal(index().chains[0].state, 'agreed');
    assert.equal(chat.memoryJournals.length, 0);
    const source = chat.archives.find(a => a.id === original).data;
    assert.equal(source.memoryJournals.length, 1);
    assert.equal(source.history.length, 2);
});

test('a pre-existing fork quarantines only inherited future notes, not new work in this branch', () => {
    const { chat, c, say, load, index } = setup();
    load('chat_archives');
    const m = say('user', '出发。', {timestamp: 100});
    chat.archives = [{ id: chat.activeArchiveId, origin: { messageId: m.id, createdAt: 500 } }];
    chat.memoryJournals = [50,300,700].map(createdAt => ({ id: 'j' + createdAt, createdAt, content: '手记' + createdAt,
        manualMemory: true, isFavorited: true, range: { start: 0, end: 0 } }));
    assert.deepEqual(Array.from(c.getContextMemoryJournals(chat), j => j.id), ['j50','j700']);
    assert.ok(!index().journals.has('j300'));
    chat.autoMemorySettings.eventRecallMode = 'off';
    assert.equal(c.getContextMemoryJournals(chat).length, 3);
});
