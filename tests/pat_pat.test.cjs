const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../js/modules/chat_pat_pat.js'), 'utf8');
const context = { window: {}, Date, Math, JSON, String, Number, Set, URLSearchParams, AbortController };
vm.runInNewContext(source, context);
const pat = context.window.UvUPatPat;

test('legacy chats default to disabled without adding settings to the source object', () => {
    const legacy = { id: 'char-1' };
    assert.deepEqual(JSON.parse(JSON.stringify(pat.normalizeSettings(legacy.patPatSettings))), {
        characterEnabled: false, immediateResponseEnabled: false, immediateResponseFrequency: 'normal', addressMode: 'pronoun', userSuffixes: [], selectedUserSuffix: ''
    });
    assert.equal(legacy.patPatSettings, undefined);
});

test('frequency normalizes old or invalid settings and keeps valid choices', () => {
    for (const value of ['', [], 'constructor', null, 'always']) {
        assert.equal(pat.normalizeSettings({ immediateResponseFrequency: value }).immediateResponseFrequency, 'normal');
    }
    for (const value of ['occasional', 'normal', 'frequent']) {
        assert.equal(pat.normalizeSettings({ immediateResponseFrequency: value }).immediateResponseFrequency, value);
    }
});

function immediateFixture(frequency, chance) {
    const pending = [];
    let now = 100_000, draws = 0;
    const chat = { id: 'role', activeArchiveId: 'first', history: [], patPatSettings: {
        immediateResponseEnabled: true, immediateResponseFrequency: frequency
    } };
    const app = {
        db: { characters: [chat] }, currentChatId: chat.id, currentChatType: 'private',
        Date: { now: () => now }, Math: { random: () => { draws += 1; return chance; } },
        document: { getElementById: () => null }, addMessageBubble() {},
        beginChatMutation() {}, saveChatMutation: async () => true,
        getAiReply(_id, _type, _background, _guidance, options) {
            const api = app.UvUPatPat;
            const event = chat.history.find(message => message.id === options.patPatMessageId);
            if (api.markImmediateRequest(chat, event)) pending.push(event);
        }
    };
    vm.runInNewContext(source, app);
    return { app, chat, pending, setNow: value => { now = value; }, draws: () => draws };
}

test('frequency gates model requests at the proposed thresholds, while saving every event', async () => {
    for (const [frequency, limit] of [['occasional', 0.2], ['normal', 0.45], ['frequent', 0.75]]) {
        for (const [chance, requests] of [[limit - 0.01, 1], [limit, 0]]) {
            const f = immediateFixture(frequency, chance);
            await f.app.UvUPatPat.sendUserAction();
            assert.equal(f.chat.history.length, 1);
            assert.equal(f.pending.length, requests, frequency + ' at ' + chance);
        }
    }
});

test('generation, cooldown and stale saves skip immediate judging without losing the event', async () => {
    const f = immediateFixture('frequent', 0.1);
    const pat = f.app.UvUPatPat, savedArchive = f.chat.history;
    f.app.getChatGeneration = () => true;
    await pat.sendUserAction();
    assert.equal(f.draws(), 1, 'pending generation only uses randomness for the event ID');
    assert.equal(f.pending.length, 0);
    f.app.getChatGeneration = () => false;
    f.setNow(101_000);
    await pat.sendUserAction();
    f.setNow(112_999);
    await pat.sendUserAction();
    assert.equal(f.pending.length, 1);
    f.setNow(113_000);
    await pat.sendUserAction();
    assert.equal(f.pending.length, 2);
    assert.equal(pat.markImmediateRequest(f.chat, f.pending[0]), false);
    f.chat.activeArchiveId = 'second';
    f.chat.history = [];
    await pat.sendUserAction();
    assert.equal(f.pending.length, 3, 'cooldown is per archive');
    assert.equal(savedArchive.length, 4);
    const beforeSwitch = f.chat.history;
    f.app.saveChatMutation = async () => {
        f.chat.activeArchiveId = 'third';
        f.chat.history = [];
        return true;
    };
    await pat.sendUserAction();
    assert.equal(f.pending.length, 3);
    assert.equal(beforeSwitch.length, 2);
    assert.deepEqual(f.chat.history, []);
});

test('suffixes are bounded, trimmed, and reject controls or markup', () => {
    assert.equal(pat.sanitizeSuffix('  的头  '), '的头');
    assert.equal(pat.sanitizeSuffix('的头\n下一条'), '');
    assert.equal(pat.sanitizeSuffix('<img src=x>'), '');
    assert.equal(pat.sanitizeSuffix('的'.repeat(100)).length, 32);
});

test('role action marker is extracted once, stripped from body, and cannot act when disabled', () => {
    const raw = '你好。<uvu_pat_pat>{"suffix":"的头"}</uvu_pat_pat>继续说';
    assert.deepEqual(JSON.parse(JSON.stringify(pat.extractRoleAction(raw, true))), {
        content: '你好。继续说', action: '', suffix: '的头'
    });
    assert.deepEqual(JSON.parse(JSON.stringify(pat.extractRoleAction(raw, false))), {
        content: raw, action: '', suffix: ''
    });
});

test('invalid marker is stripped without emitting a pat event', () => {
    const parsed = pat.extractRoleAction('回复<uvu_pat_pat>not-json</uvu_pat_pat>结束', true);
    assert.equal(parsed.content, '回复结束');
    assert.equal(parsed.suffix, '');
    const unclosed = pat.extractRoleAction('正常回复<uvu_pat_pat>{broken', true);
    assert.equal(unclosed.content, '正常回复');
});

test('event templates only substitute the designated user name slot', () => {
    assert.equal(pat.eventText({ direction: 'char-to-user', mode: 'nickname', userName: '小鱼', charName: '阿青', suffix: '的帽子' }), '阿青拍了拍小鱼的帽子');
    assert.equal(pat.eventText({ direction: 'char-to-user', mode: 'pronoun', userName: '小鱼', charName: '阿青', suffix: '的帽子' }), '阿青拍了拍你的帽子');
    assert.equal(pat.eventText({ direction: 'user-to-char', mode: 'nickname', userName: '小鱼', charName: '阿青', suffix: '的帽子' }), '小鱼拍了拍阿青的帽子');
});

test('manual pat events are persisted as user-context messages with frozen display metadata', () => {
    const chat = {
        id: 'char-1', realName: '阿青', myName: '小鱼', myRemarkName: '小鱼同学',
        patPatSettings: { addressMode: 'nickname', selectedUserSuffix: '的肩膀', userSuffixes: ['的肩膀'] }
    };
    const message = pat.createUserEventMessage(chat, 'pat-test');
    assert.equal(message.id, 'pat-test');
    assert.equal(message.role, 'user');
    assert.equal(message.content, '[system-display:小鱼同学拍了拍阿青的肩膀]');
    assert.equal(message.isPatPatEvent, true);
    assert.deepEqual(JSON.parse(JSON.stringify(message.patPat)), {
        direction: 'user-to-char', initiatorId: 'user_me', targetId: 'char-1', initiatorName: '小鱼同学', targetName: '阿青', suffix: '的肩膀',
        addressMode: 'nickname', sourceReplyId: null
    });
});

test('character prompt is absent unless enabled and never includes user suffix choices', () => {
    const settings = { characterEnabled: false, userSuffixes: ['的后缀秘密'] };
    assert.equal(pat.rolePrompt(settings), '');
    settings.characterEnabled = true;
    assert.match(pat.rolePrompt(settings), /自主决定是否/);
    assert.match(pat.rolePrompt(settings), /\"action\"/);
    assert.match(pat.rolePrompt(settings), /角色是发起者，用户是接收者/);
    assert.doesNotMatch(pat.rolePrompt(settings), /的头/);
    assert.match(pat.rolePrompt(settings), /动作.*自拟/);
    assert.match(pat.rolePrompt(settings), /用户.*后缀.*仅供用户/);
    assert.doesNotMatch(pat.rolePrompt(settings), /的后缀秘密/);
});


test('legacy settings keep immediate responses disabled unless explicitly enabled', () => {
    assert.equal(pat.normalizeSettings({}).immediateResponseEnabled, false);
    assert.equal(pat.normalizeSettings({ immediateResponseEnabled: true }).immediateResponseEnabled, true);
    assert.equal(pat.immediateResponsePrompt({ immediateResponseEnabled: false }), '');
});

test('pat event display markup is converted only in a model request copy', () => {
    const event = pat.createUserEventMessage({ id: 'char-1', realName: '阿青', myName: '小鱼' }, 'pat-model-copy');
    const requestCopy = pat.toModelContextMessage(event);
    assert.match(requestCopy.content, /发起者：用户（小鱼）；接收者：角色（阿青）/);
    assert.match(requestCopy.content, /事件描述：你拍了拍阿青/);
    assert.doesNotMatch(requestCopy.content, /system-display/);
    assert.equal(event.content, '[system-display:你拍了拍阿青]');
});

test('immediate response prompt lets roleplay choose naturally and excludes pat-back unless enabled', () => {
    const enabled = pat.immediateResponsePrompt({ immediateResponseEnabled: true, characterEnabled: true });
    assert.match(enabled, /自行决定/);
    assert.match(enabled, /uvu_pat_pat/);
    assert.match(enabled, /decision\":\"defer/);
    const noPatBack = pat.immediateResponsePrompt({ immediateResponseEnabled: true, characterEnabled: false });
    assert.doesNotMatch(noPatBack, /<uvu_pat_pat>/);
    assert.equal(pat.immediateResponsePrompt({ immediateResponseEnabled: true, characterEnabled: true }, false, false).includes('<uvu_pat_pat>'), false);
});

test('both pat options share a single usable action format and keep separate defer protocols', () => {
    const options = { characterEnabled: true, immediateResponseEnabled: true };
    const text = pat.rolePrompt(options) + pat.immediateResponsePrompt(options);
    const actions = [...text.matchAll(/<uvu_pat_pat>(.*?)<\/uvu_pat_pat>/g)];
    assert.equal(actions.length, 1);
    assert.doesNotMatch(text, /戳了戳你的脸|拉袖子|捏、轻敲/);
    const action = JSON.parse(actions[0][1]);
    assert.equal(typeof action.action, 'string');
    assert.equal(pat.extractRoleAction('收到' + actions[0][0], true).content, '收到');
    const control = text.match(/<uvu_pat_pat_control>.*?<\/uvu_pat_pat_control>/)[0];
    assert.equal(pat.extractImmediateResponse(control, true).defer, true);
    const scene = pat.immediateResponsePrompt(options, true);
    assert.doesNotMatch(scene, /<uvu_pat_pat/);
    assert.match(scene, /patPatAction/);
    assert.deepEqual(JSON.parse(scene.match(/\{.*?\}/)[0]), {version: 1, decision: 'defer', blocks: []});
    assert.doesNotMatch(pat.immediateResponsePrompt(options, true, false), /patPatAction/);
});

test('defer marker is consumed without creating an empty reply; malformed marker remains an ordinary reply', () => {
    assert.deepEqual(JSON.parse(JSON.stringify(pat.extractImmediateResponse(' <uvu_pat_pat_control>{"decision":"defer"}</uvu_pat_pat_control> ', true))), { content: '', defer: true });
    assert.deepEqual(JSON.parse(JSON.stringify(pat.extractImmediateResponse(' <uvu_pat_pat_control>{broken}</uvu_pat_pat_control> ', true))), { content: '', defer: false });
    assert.deepEqual(JSON.parse(JSON.stringify(pat.extractImmediateResponse('正文<uvu_pat_pat_control>{"decision":"defer"}</uvu_pat_pat_control>尾声', true))), { content: '正文尾声', defer: false });
});


test('character action markers accept free-form movements and produce a direction-bound event', () => {
    const raw = '笑着替你拂去肩上的雨滴。<uvu_pat_pat>{"action":"抬手替你理了理额前的碎发"}</uvu_pat_pat>';
    const parsed = pat.extractRoleAction(raw, true);
    assert.deepEqual(JSON.parse(JSON.stringify(parsed)), {
        content: '笑着替你拂去肩上的雨滴。', action: '抬手替你理了理额前的碎发', suffix: ''
    });
    const chat = { id: 'char-1', realName: '闵世律', myName: '小鱼', myRemarkName: '小鱼同学', patPatSettings: { addressMode: 'pronoun' } };
    const event = pat.createRoleEventMessage(chat, { action: parsed.action, sourceReplyId: 'reply-1', id: 'role-event' });
    assert.equal(event.content, '[system-display:闵世律抬手替你理了理额前的碎发]');
    assert.equal(event.patPat.direction, 'char-to-user');
    assert.equal(event.patPat.initiatorId, 'char-1');
    assert.equal(event.patPat.targetId, 'user_me');
    assert.equal(event.patPat.sourceReplyId, 'reply-1');
    const contextMessage = pat.toModelContextMessage(event, chat);
    assert.match(contextMessage.content, /发起者：角色（闵世律）；接收者：用户（小鱼同学）/);
    assert.match(contextMessage.content, /闵世律抬手替你理了理额前的碎发/);
});

test('direction metadata repairs inconsistent display text in model context', () => {
    const chat = { id: 'char-1', realName: '闵世律', myName: '小鱼' };
    const corrupted = { role: 'assistant', isPatPatEvent: true, content: '[system-display:你拍了拍闵世律]', patPat: {
        direction: 'char-to-user', initiatorId: 'char-1', targetId: 'user_me', initiatorName: '闵世律', targetName: '小鱼',
        action: '轻轻戳了戳你的脸', addressMode: 'pronoun'
    } };
    const contextMessage = pat.toModelContextMessage(corrupted, chat);
    assert.match(contextMessage.content, /发起者：角色（闵世律）；接收者：用户（小鱼）/);
    assert.match(contextMessage.content, /事件描述：闵世律轻轻戳了戳你的脸/);
    assert.doesNotMatch(contextMessage.content, /你拍了拍闵世律/);
});

test('immediate response permission can produce a natural reply, defer marker, or no message', () => {
    const enabled = { immediateResponseEnabled: true, characterEnabled: false };
    assert.match(pat.immediateResponsePrompt(enabled), /自行决定是否回应/);
    assert.match(pat.immediateResponsePrompt(enabled), /暂缓或沉默时只输出/);
    assert.deepEqual(JSON.parse(JSON.stringify(pat.extractImmediateResponse('<uvu_pat_pat_control>{"decision":"defer"}</uvu_pat_pat_control>', true))), { content: '', defer: true });
    assert.deepEqual(JSON.parse(JSON.stringify(pat.extractImmediateResponse('我听见了，抬头看向你。', true))), { content: '我听见了，抬头看向你。', defer: false });
    assert.deepEqual(JSON.parse(JSON.stringify(pat.extractImmediateResponse('', true))), { content: '', defer: false });
});
