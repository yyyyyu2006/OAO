const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '../js', file), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
test('relationship polling is singular and stops while hidden or in the page cache', () => {
    const doc = new EventTarget(), win = new EventTarget(), timers = new Set();
    const c = vm.createContext({
        document:doc, addEventListener:win.addEventListener.bind(win),
        setInterval(fn,ms) { assert.equal(ms,60000);const id = {};timers.add(id);return id; },
        clearInterval(id) { timers.delete(id); }
    });
    vm.runInContext(read('modules/chat_relationship.js'),c);
    assert.equal(timers.size,1);
    doc.visibilityState = 'hidden';
    doc.dispatchEvent(new Event('visibilitychange'));
    win.dispatchEvent(new Event('pageshow'));
    assert.equal(timers.size,0);
    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
    win.dispatchEvent(new Event('pageshow'));
    assert.equal(timers.size,1);
    win.dispatchEvent(new Event('pagehide'));
    assert.equal(timers.size,0);
    win.dispatchEvent(new Event('pageshow'));
    assert.equal(timers.size,1);
});

function fixture() {
    const chat = { id: 'c', activeArchiveId: 'a', history: [{ id: 'good', role: 'user', content: 'accepted story' }] };
    const requests = [], toasts = [];
    const c = vm.createContext({ db: { characters: [chat], groups: [], apiSettings: {} },
        currentChatId: 'c', currentChatType: 'private', AbortController, setTimeout, clearTimeout,
        showToast: message => toasts.push(message), saveData: async () => {},
        resolveAutoMemoryApi: () => ({ url: 'https://test.invalid', key: 'fake', model: 'test' }),
        buildChatApiRequest: (config, messages) => ({ requestBody: messages, endpoint: config.url, headers: {} }),
        fetchAiResponse: async (config, body) => { requests.push(body); return '{"restore":true}'; },
        filterHistoryForAI: (chat, history) => history });
    vm.runInContext(read('modules/chat_relationship.js'), c);
    c.refreshRelationshipUI = () => {};
    return { c, chat, requests, toasts };
}

test('legacy contacts default to friends; both blocking directions are independent and groups remain usable', () => {
    const { c, chat } = fixture();
    assert.equal(c.relationshipCanChat(chat), true);
    for (const side of ['self', 'peer']) for (const kind of ['blocked', 'deleted']) {
        chat.friendRelationship = { [side]: { [kind]: true } };
        assert.equal(c.relationshipCanChat(chat), false);
        assert.equal(c.relationshipCanChat(chat, 'group'), true);
        assert.equal(c.relationshipCanSend(chat), side !== 'self');
    }
});

test('failed media/text/forward messages retain data and stay excluded after recovery or context toggle', () => {
    const { c, chat } = fixture();
    for (const [kind, reason] of [['blocked', 'blocked'], ['deleted', 'deleted']]) {
        chat.friendRelationship = { peer: { [kind]: true } };
        const m = { id: 'bad', role: 'user', content: 'not delivered', parts: [{ type: 'image', data: 'data:image/png;base64,abc' }] };
        c.prepareRelationshipMessage(chat, m);
        assert.equal(m.relationshipDelivery, reason); assert.equal(m.isContextDisabled, true);
        chat.friendRelationship = {};
        c.prepareRelationshipMessage(chat, m);
        assert.equal(m.relationshipDelivery, reason);
        const utils = read('utils.js');
        vm.runInContext(utils.slice(utils.indexOf('function normalizeHistoryForAI('), utils.indexOf('function resolveAuxiliaryApiConfig(')), c);
        m.isContextDisabled = false;
        assert.equal(c.filterHistoryForAI(chat, [m], true).length, 0);
        assert.match(m.parts[0].data, /^data:/);
    }
});

test('ordinary outgoing messages do not receive relationship fields', () => {
    const { c, chat } = fixture();
    const m = { role: 'user', content: 'normal' };
    c.prepareRelationshipMessage(chat, m);
    assert.deepEqual(m, { role: 'user', content: 'normal' });
    chat.friendRelationship = { peer: { blocked: true } };
    c.prepareRelationshipMessage(chat, m, 'group');
    assert.equal(m.relationshipDelivery, undefined);
});

test('manual recovery is default and never calls an API', async () => {
    const f = fixture(); f.chat.friendRelationship = { peer: { blocked: true } };
    assert.equal(await f.c.checkRelationshipRecovery(f.chat, true), false);
    assert.equal(f.requests.length, 0);
});

test('character-led blacklist is opt-in, rate-limited, and only evaluates delivered context', async () => {
    const f = fixture();
    f.chat.history = [
        { role: 'user', content: 'A' }, { role: 'assistant', content: 'a' },
        { role: 'user', content: 'B' }, { role: 'user', content: 'rejected', relationshipDelivery: 'blocked' },
        { role: 'assistant', content: '<thinking>hidden reasoning</thinking>', isThinking: true }
    ];
    assert.equal(await f.c.checkCharacterBlacklist(f.chat), false);
    assert.equal(f.requests.length, 0);
    f.chat.friendRelationship = { autonomy: { enabled: true, everyUserMessages: 2 } };
    f.c.fetchAiResponse = async (_config, body) => { f.requests.push(body); return '{"block":true}'; };
    assert.equal(await f.c.checkCharacterBlacklist(f.chat), true);
    assert.equal(f.c.relationshipCanChat(f.chat), false);
    const sent = JSON.stringify(f.requests[0]);
    assert.match(sent, /acceptedHistory/);
    assert.doesNotMatch(sent, /rejected|hidden reasoning/);
    assert.equal(f.chat.friendRelationship.peer.blocked, true);
    assert.equal(await f.c.checkCharacterBlacklist(f.chat), false);
    assert.equal(f.requests.length, 1);
});

test('character blacklist decisions reject malformed and stale API results', async () => {
    for (const stale of [false, true]) {
        const f = fixture();
        f.chat.history = [{ role: 'user', content: 'one' }];
        f.chat.friendRelationship = { autonomy: { enabled: true, everyUserMessages: 1 } };
        if (!stale) f.c.fetchAiResponse = async () => '{"block":"true"}';
        else {
            let finish, started;
            const ready = new Promise(resolve => started = resolve);
            f.c.fetchAiResponse = async () => { started(); return new Promise(resolve => finish = resolve); };
            const pending = f.c.checkCharacterBlacklist(f.chat);
            await ready;
            f.chat.activeArchiveId = 'b';
            f.chat.history.push({ role: 'user', content: 'new message while judging' });
            finish('{"block":true}');
            assert.equal(await pending, false);
        }
        if (!stale) assert.equal(await f.c.checkCharacterBlacklist(f.chat), false);
        assert.equal(f.chat.friendRelationship.peer?.blocked, false);
    }
});

test('timed recovery restores peer relation without clearing my blacklist or deleting history', async () => {
    const f = fixture(); const history = f.chat.history;
    f.chat.friendRelationship = { self: { blocked: true }, peer: { blocked: true, deleted: true }, recovery: { mode: 'timer', restoreAt: Date.now() - 1 } };
    assert.equal(await f.c.checkRelationshipRecovery(f.chat), true);
    assert.equal(f.chat.friendRelationship.self.blocked, true);
    assert.deepEqual(plain(f.chat.friendRelationship.peer), { blocked: false, deleted: false });
    assert.equal(f.chat.history, history); assert.equal(f.requests.length, 0);
});

test('future timer does not restore early', async () => {
    const f = fixture(); f.chat.friendRelationship = { peer: { deleted: true }, recovery: { mode: 'timer', restoreAt: Date.now() + 100000 } };
    assert.equal(await f.c.checkRelationshipRecovery(f.chat), false);
    assert.equal(f.c.relationshipCanChat(f.chat), false);
});

test('conditional recovery uses independent instructions, accepted story and friend request, and respects cooldown', async () => {
    const f = fixture();
    f.chat.friendRelationship = { peer: { blocked: true }, outgoingRequest: { text: 'a sincere apology' }, recovery: { mode: 'condition', condition: 'after apology' } };
    f.chat.history.push({ id: 'bad', role: 'user', content: 'rejected secret', relationshipDelivery: 'blocked' }, { id: 'thinking', role: 'assistant', content: 'private reasoning', isThinking: true });
    f.c.fetchAiResponse = async (config, body) => { f.requests.push(body); return '{"restore":false}'; };
    assert.equal(await f.c.checkRelationshipRecovery(f.chat), false);
    const data = JSON.parse(f.requests[0][1].content);
    assert.match(data.acceptedHistory, /accepted story/);
    assert.ok(!data.acceptedHistory.includes('rejected secret'));
    assert.ok(!data.acceptedHistory.includes('private reasoning'));
    assert.equal(data.friendRequest, 'a sincere apology');
    await f.c.checkRelationshipRecovery(f.chat); assert.equal(f.requests.length, 1);
    f.c.fetchAiResponse = async () => '{"restore":true}';
    assert.equal(await f.c.checkRelationshipRecovery(f.chat, true), true);
    assert.equal(f.c.relationshipCanChat(f.chat), true);
});

test('stale conditional response after archive switch cannot restore the new story', async () => {
    const f = fixture(); f.chat.friendRelationship = { peer: { blocked: true }, recovery: { mode: 'condition', condition: 'test' } };
    let finish, begin; const ready = new Promise(resolve => begin = resolve);
    f.c.fetchAiResponse = async () => { begin(); return new Promise(resolve => finish = resolve); };
    const pending = f.c.checkRelationshipRecovery(f.chat, true); await ready;
    f.chat.activeArchiveId = 'b'; f.chat.history = [];
    f.chat.friendRelationship = { peer: { deleted: true } };
    finish('{"restore":true}'); assert.equal(await pending, false);
    assert.equal(f.chat.friendRelationship.peer.deleted, true);
});

test('conditional recovery discards decisions after same-array edits, withdrawal or deletion', async () => {
    for (const mutate of [history => { history[0].content = 'edited'; },
        history => { history[0].isWithdrawn = true; }, history => { history.splice(0, 1); }]) {
        const f = fixture();
        f.chat.friendRelationship = { peer: { blocked: true }, recovery: { mode: 'condition', condition: 'test' } };
        let finish, begin; const ready = new Promise(resolve => begin = resolve);
        f.c.fetchAiResponse = async () => { begin(); return new Promise(resolve => finish = resolve); };
        const pending = f.c.checkRelationshipRecovery(f.chat, true); await ready;
        mutate(f.chat.history); finish('{"restore":true}');
        assert.equal(await pending, false);
        assert.equal(f.chat.friendRelationship.peer.blocked, true);
    }
});

test('concurrent conditional checks share one request and changed settings invalidate the result', async () => {
    const f = fixture(); f.chat.friendRelationship = { peer: { blocked: true }, recovery: { mode: 'condition', condition: 'test' } };
    let finish, begin; const ready = new Promise(resolve => begin = resolve);
    f.c.fetchAiResponse = async () => { f.requests.push(1); begin(); return new Promise(resolve => finish = resolve); };
    const pending = f.c.checkRelationshipRecovery(f.chat, true); await ready;
    assert.equal(await f.c.checkRelationshipRecovery(f.chat, true), false);
    await f.c.updateChatRelationship(f.chat, r => { r.recovery.mode = 'manual'; });
    finish('{"restore":true}'); assert.equal(await pending, false); assert.equal(f.requests.length, 1);
});

test('relationship save failure restores live relation and archive snapshot', async () => {
    const f = fixture(); const before = { peer: { blocked: true }, revision: 3 };
    f.chat.friendRelationship = before;
    f.chat.archives = [{ id: 'a', data: {} }];
    f.c.saveData = async () => { f.chat.archives[0].data.friendRelationship = plain(f.chat.friendRelationship); throw new Error('quota'); };
    await assert.rejects(f.c.updateChatRelationship(f.chat, r => { r.peer.blocked = false; }), /保存失败/);
    assert.equal(f.chat.friendRelationship, before);
    assert.deepEqual(plain(f.chat.archives[0].data.friendRelationship), before);
    f.c.saveData = async () => {};
    await f.c.updateChatRelationship(f.chat, r => { r.peer.blocked = false; });
    assert.equal(f.c.relationshipCanChat(f.chat), true);
});

test('failed relationship save repairs the unchanged cloned state instead of leaving autonomy enabled',async()=>{
 const f=fixture();const before={autonomy:{enabled:false},revision:3};f.chat.friendRelationship=before;
 f.c.saveData=async()=>{f.chat.history=[];f.chat.friendRelationship=plain(f.chat.friendRelationship);throw Error('quota');};
 await assert.rejects(f.c.updateChatRelationship(f.chat,r=>r.autonomy.enabled=true),/保存失败/);
 assert.deepEqual(plain(f.chat.friendRelationship),before);assert.equal(f.c.getChatRelationship(f.chat).autonomy.enabled,false);
});

test('failed relationship rollback does not overwrite separately edited archive content with the same revision',async()=>{
 const f=fixture();f.chat.friendRelationship={peer:{blocked:true},revision:3};f.chat.archives=[{id:'a',data:{}}];
 f.c.saveData=async()=>{const archived=plain(f.chat.friendRelationship);archived.recovery.condition='后来另存的条件';f.chat.archives[0].data.friendRelationship=archived;throw Error('quota');};
 await assert.rejects(f.c.updateChatRelationship(f.chat,r=>r.peer.blocked=false),/保存失败/);
 assert.equal(f.chat.friendRelationship.peer.blocked,true);assert.equal(f.chat.archives[0].data.friendRelationship.recovery?.condition,'后来另存的条件');
});

test('invalid or failed recovery response never restores friendship', async () => {
    for (const response of ['oops', '{"restore":"true"}', '{}']) {
        const f = fixture(); f.chat.friendRelationship = { peer: { deleted: true }, recovery: { mode: 'condition', condition: 'test' } };
        f.c.fetchAiResponse = async () => response;
        try { await f.c.checkRelationshipRecovery(f.chat, true); } catch (_) {}
        assert.equal(f.chat.friendRelationship.peer.deleted, true);
    }
});

test('blocked and deleted chats do not reach foreground, background or reroll API paths', async () => {
    const f = fixture();
    Object.assign(f.c, { isGenerating: false, AudioManager: { unlock() {} }, console: { log() {}, error() {} } });
    vm.runInContext(read('modules/chat_ai.js'), f.c);
    for (const kind of ['blocked', 'deleted']) {
        f.chat.friendRelationship = { peer: { [kind]: true } };
        await f.c.getAiReply('c', 'private');
        await f.c.getAiReply('c', 'private', true);
        await f.c.handleRegenerate();
    }
    assert.equal(f.requests.length, 0);
    assert.equal(f.chat.history.length, 1);
});

test('rejected messages are ineligible for small summaries and vector history even if toggled', () => {
    const f = fixture(); vm.runInContext(read('modules/auto_memory.js'), f.c);
    assert.equal(f.c.isAutoMemoryFloor({ id: 'bad', role: 'user', content: 'rejected', relationshipDelivery: 'blocked' }), false);
    assert.match(read('modules/auto_memory.js'), /!message\.relationshipDelivery/);
});

test('relationship travels with chat backups and archives, never contact-only exports', () => {
    const f = fixture(); f.c.window = {};
    vm.runInContext(read('modules/storage.js'), f.c);
    vm.runInContext(read('modules/chat_archives.js'), f.c);
    f.chat.friendRelationship = { peer: { blocked: true } };
    assert.equal(f.c.storageExportChat(f.chat, true, false).friendRelationship, undefined);
    assert.equal(f.c.storageExportChat(f.chat, false, true).friendRelationship.peer.blocked, true);
    const a = f.c.captureArchiveData(f.chat);
    f.c.applyArchiveData(f.chat, { id: 'b', data: { history: [] } });
    assert.equal(f.c.relationshipCanChat(f.chat), true);
    f.c.applyArchiveData(f.chat, { id: 'a', data: a });
    assert.equal(f.c.relationshipCanChat(f.chat), false);
});

test('blacklist prevents incoming/outgoing calls and active-call reply requests', async () => {
    const f = fixture(); f.c.window = {};
    f.c.document = { getElementById: () => ({ classList: { remove() {} }, style: {} }) };
    vm.runInContext(read('modules/video_call.js'), f.c);
    const calls = f.c.window.VideoCallModule;
    calls.hideCallTypeModal = () => {};
    f.c.getCallReply = async () => { f.requests.push(1); return 'reply'; };
    f.chat.friendRelationship = { peer: { blocked: true } };
    calls.state.currentChat = f.chat;
    calls.receiveCall('voice', f.chat.id);
    await calls.startCall('voice', false, f.chat);
    assert.equal(await calls.fetchInitialAiResponse(f.chat, 'voice', false), null);
    await calls.triggerAiReply();
    await calls.sendUserAction('hello');
    assert.equal(f.requests.length, 0);
    assert.equal(calls.state.isCallActive, false);
});

test('late call opening response is discarded after relationship change', async () => {
    const f = fixture(); f.c.window = {};
    vm.runInContext(read('modules/video_call.js'), f.c);
    let finish;
    f.c.getCallReply = () => new Promise(resolve => finish = resolve);
    Object.assign(f.c.window.VideoCallModule.state, {currentChat:f.chat, isCallActive:true, callSession:{}, currentCallContext:[]});
    const pending = f.c.window.VideoCallModule.fetchInitialAiResponse(f.chat, 'voice', false);
    f.chat.friendRelationship = { peer: { blocked: true }, revision: 1 };
    finish('late response');
    assert.equal(await pending, null);
});

test('recovery excludes already withdrawn content without mutating the stored history', async () => {
    const f = fixture();
    f.chat.friendRelationship = { peer: { blocked: true }, recovery: { mode: 'condition', condition: 'test' } };
    f.chat.history.push({ id: 'withdrawn', role: 'user', content: '[撤回：WITHDRAWN_SECRET]', originalContent: 'WITHDRAWN_SECRET', isWithdrawn: true });
    const before = plain(f.chat.history);
    f.c.fetchAiResponse = async (_config, body) => { f.requests.push(body); return '{"restore":false}'; };
    await f.c.checkRelationshipRecovery(f.chat, true);
    const sent = JSON.parse(f.requests[0][1].content);
    assert.equal(sent.acceptedHistory, 'accepted story');
    assert.doesNotMatch(JSON.stringify(f.requests), /WITHDRAWN_SECRET/);
    assert.deepEqual(plain(f.chat.history), before);
});

for (const mode of ['block', 'restore']) {
    test(`${mode} discards old decisions when the submitted persona changes`, async () => {
        const f = fixture();
        f.chat.persona = 'old persona';
        f.chat.friendRelationship = mode === 'block'
            ? { autonomy: { enabled: true, everyUserMessages: 1 } }
            : { peer: { blocked: true }, recovery: { mode: 'condition', condition: 'test' } };
        let finish, begin; const ready = new Promise(resolve => begin = resolve);
        f.c.fetchAiResponse = async (_config, body) => { f.requests.push(body); begin(); return new Promise(resolve => finish = resolve); };
        const pending = mode === 'block' ? f.c.checkCharacterBlacklist(f.chat) : f.c.checkRelationshipRecovery(f.chat, true);
        await ready;
        assert.equal(JSON.parse(f.requests[0][1].content).persona, 'old persona');
        f.chat.persona = 'new persona'; await f.c.saveData();
        finish(JSON.stringify({ [mode]: true }));
        assert.equal(await pending, false);
        assert.equal(f.chat.friendRelationship.peer.blocked, mode === 'restore');
        assert.equal(f.requests.length, 1);
    });
}

test('blacklist rejects a decision for an old submitted user name', async () => {
    const f = fixture(); f.chat.myName = 'old name';
    f.chat.friendRelationship = { autonomy: { enabled: true, everyUserMessages: 1 } };
    f.c.fetchAiResponse = async () => { f.chat.myName = 'new name'; return '{"block":true}'; };
    assert.equal(await f.c.checkCharacterBlacklist(f.chat), false);
    assert.equal(f.chat.friendRelationship.peer.blocked, false);
});

test('same-object relationship input edits invalidate pending decisions', async () => {
    for (const mode of ['block', 'restore']) {
        const f = fixture();
        f.chat.friendRelationship = mode === 'block' ? { autonomy: { enabled: true, everyUserMessages: 1 } }
            : { peer: { blocked: true }, outgoingRequest: { text: 'old request' }, recovery: { mode: 'condition', condition: 'test' } };
        f.c.fetchAiResponse = async () => {
            if (mode === 'block') f.chat.friendRelationship.autonomy.condition = 'new condition';
            else f.chat.friendRelationship.outgoingRequest.text = 'new request';
            return JSON.stringify({ [mode]: true });
        };
        const applied = mode === 'block' ? await f.c.checkCharacterBlacklist(f.chat) : await f.c.checkRelationshipRecovery(f.chat, true);
        assert.equal(applied, false);
        assert.equal(f.chat.friendRelationship.peer.blocked, mode === 'restore');
    }
});

test('persona edits while preparing history cancel before sending either decision request', async () => {
    for (const mode of ['block', 'restore']) {
        const f = fixture(); f.chat.persona = 'old'; f.chat.statusPanel = { enabled: true, regexPattern: 'fixture' };
        f.chat.friendRelationship = mode === 'block' ? { autonomy: { enabled: true, everyUserMessages: 1 } }
            : { peer: { blocked: true }, recovery: { mode: 'condition', condition: 'test' } };
        f.c.prepareStatusRegexHistory = async () => { f.chat.persona = 'new'; };
        const applied = mode === 'block' ? await f.c.checkCharacterBlacklist(f.chat) : await f.c.checkRelationshipRecovery(f.chat, true);
        assert.equal(applied, false); assert.equal(f.requests.length, 0);
    }
});

test('unrelated avatar and unsent persona tail changes do not cancel valid decisions', async () => {
    for (const mode of ['block', 'restore']) {
        const f = fixture(); f.chat.persona = 'x'.repeat(8000) + 'old unsent tail';
        f.chat.friendRelationship = mode === 'block' ? { autonomy: { enabled: true, everyUserMessages: 1 } }
            : { peer: { blocked: true }, recovery: { mode: 'condition', condition: 'test' } };
        f.c.fetchAiResponse = async () => { f.chat.avatar = 'new avatar'; f.chat.persona = 'x'.repeat(8000) + 'new unsent tail'; return JSON.stringify({ [mode]: true }); };
        const applied = mode === 'block' ? await f.c.checkCharacterBlacklist(f.chat) : await f.c.checkRelationshipRecovery(f.chat, true);
        assert.equal(applied, true);
    }
});
