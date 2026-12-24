const { test } = require('node:test');
const assert = require('node:assert/strict');
const { evidenceFixture } = require('./helpers/memory_evidence.cjs');

function eventChat(settings = {}, type = 'private', provider = 'newapi') {
    const app = evidenceFixture({ eventRecallMode: 'on', ...settings }, type, provider);
    const { c, chat, say } = app;
    chat.maxMemory = 2;
    c.localStorage = { setItem(){} };
    c.UvURequestDiagnostics.setEnabled(true);
    const report = () => c.UvURequestDiagnostics.get(chat, type);
    const pad = () => say('assistant', '今晚吃面。', type === 'group' ? { senderId: 'm' } : {});
    return { ...app, report, pad };
}
const vector = { vectorSearchEnabled: true, vectorThreshold: 0.9, vectorStableSources: true };
const eventBlock = raw => {
    const body = JSON.parse(raw);
    const text = body.system_instruction?.parts[0].text || body.messages[0].content;
    const start = text.indexOf('【事件证据');
    return start >= 0 ? text.slice(start) : '';
};

test('off and diagnostics-only leave both provider bodies and embedding counts identical, including vector mode', async () => {
    for (const provider of ['newapi', 'gemini']) {
        const results = [];
        for (const eventRecallMode of ['off','preview']) {
            const { say, request, pad, embeddings, report } = eventChat({ ...vector, eventRecallMode }, 'private', provider);
            say('user', '我的橘猫叫小满。'); pad();
            const body = await request('我的橘猫叫什么？');
            assert.equal(eventBlock(body), '');
            const actual = report();
            if (eventRecallMode === 'off') assert.ok(!('eventRecall' in actual));
            else {
                assert.equal(actual.eventRecall.selected[0].floor, 1);
                assert.ok(!actual.blocks.some(b => b.kind === 'eventMemory'));
            }
            results.push([body, embeddings.length]);
        }
        assert.deepEqual(results[0], results[1]);
    }
});

test('finds an old name beyond the original 110-message history without a summary, vector API or second model request', async () => {
    for (const provider of ['newapi', 'gemini']) {
        const { say, request, chat, report, embeddings } = eventChat({}, 'private', provider);
        chat.maxMemory = 10;
        say('user', '我给橘猫取名叫小满。');
        for (let i = 1; i < 110; i++) say(i % 2 ? 'assistant' : 'user', '晚饭想吃面。');
        const before = JSON.stringify(chat.history);
        const body = await request('我家的猫叫什么名字？');
        assert.equal((body.match(/小满/g) || []).length, 1);
        assert.equal(embeddings.length, 0);
        assert.equal(JSON.stringify(chat.history.slice(0, 110)), before);
        assert.equal(chat.maxMemory, 10);
        const actual = report();
        assert.equal(actual.eventRecall.selected[0].floor, 1);
        assert.equal(actual.blocks.find(b => b.kind === 'eventMemory').matched, true);
        assert.doesNotMatch(JSON.stringify(actual.eventRecall), /小满|名字|橘猫|晴|小禾/);
    }
});

test('nominating a vector cannot force a diary, an unrelated paragraph, an obsolete address or a false warming', async () => {
    const { say, chat, request, move, report, pad, c } = eventChat({ ...vector, memoryDecayEnabled: true });
    const { old, next } = await move();
    chat.memoryJournals.push({ id: 'unrelated', content: '不相关的家常菜。', title: '旧食谱' });
    say('user', '我住在杭州。'); pad();
    const raw = await request('我还住在杭州吗？');
    assert.match(eventBlock(raw), /我搬到了成都/);
    assert.doesNotMatch(raw, /我住在杭州|不相关的家常菜|旧食谱/);
    assert.equal(report().eventRecall.selected[0].reason, 'update');
    assert.equal(report().blocks.find(b => b.kind === 'vector').matched, false);
    assert.equal(c.getVectorMemoryDiagnostics(chat).injectedIds.length, 0);
    assert.ok(!old.recallCount && !next.recallCount);
    next.qualityReview = { status: 'pending' };
    assert.doesNotMatch(await request('我现在住在哪？'), /我住在杭州|我搬到了成都/);
});

test('past, effective day, mixed and scheduled versions are distinguished', async () => {
    for (const [question, date, old, next] of [
        ['2026年2月9日我住在哪？', '2026-02-10', true, false],
        ['2026年2月10日我住在哪？', '2026-02-10', false, true],
        ['我以前住在哪？', '2026-02-10', true, false],
        ['我以前和现在分别住在哪？', '2026-02-10', true, true],
        ['我现在住在哪？', '2099-02-10', true, false]
    ]) {
        const { request, move } = eventChat();
        await move(date);
        const text = eventBlock(await request(question));
        assert.equal(text.includes('我住在杭州'), old, question + text);
        assert.equal(text.includes('我搬到了成都'), next, question + text);
    }
});

test('event date and diary writing date are different routes; date alone does not answer a train question', async () => {
    for (const [q, found] of [['2026年5月1日小猫做了什么？',true], ['2026年10月12日小猫做了什么？',false],
        ['2026年10月12日写的日记',true], ['2026年5月1日火车去哪了？',false]]) {
        const { chat, request } = eventChat();
        chat.memoryJournals.push({ id: 'j', timeline: '2026-05-01', createdAt: new Date(2026,9,12,12).getTime(),
            content: '给小猫洗澡。那篇完全无关的另一个段落。' });
        const text = eventBlock(await request(q));
        assert.equal(text.includes('给小猫洗澡'), found, q + text);
        if (q.includes('小猫')) assert.doesNotMatch(text, /完全无关/);
    }
});

test('a question about an initial plan follows a later cancellation and short follow-up; counts do not treat it as a visit', async () => {
    const { say, pad, request, chat, report } = eventChat();
    chat.maxMemory = 4;
    say('user', '我们约好周六一起去海洋馆看白鲸。'); say('user', '票买好了。');
    say('user', '临时加班，海洋馆取消了。'); pad(); pad(); pad();
    const first = eventBlock(await request('我们那次看白鲸最后去了吗？'));
    assert.match(first, /未证实兑现.*海洋馆看白鲸.*取消/);
    assert.doesNotMatch(first, /自述发生/);
    assert.equal(report().eventRecall.selected[0].end, 3);
    pad();
    assert.match(eventBlock(await request('后来呢？')), /海洋馆取消/);
    assert.equal(eventBlock(await request('我们去过海洋馆几次？')), '');
});

test('a request for the original wording can pinpoint an intermediate action, not just the first message', async () => {
    const { say, pad, request, report } = eventChat();
    say('user', '我们约好周六一起去海洋馆看白鲸。');
    say('user', '门票订好了。');
    say('user', '海洋馆临时取消了。'); pad();
    const text = eventBlock(await request('我说门票的原话是什么？'));
    assert.match(text, /门票订好了。/);
    assert.equal(report().eventRecall.selected[0].floor, 2);
});

test('intent, speculation and third-party travel cannot become a user experience, even from the character', async () => {
    const { say, pad, request, report } = eventChat();
    say('user', '我朋友去了迪士尼。');
    say('user', '我好想去迪士尼。');
    say('user', '如果我去了迪士尼就好了。');
    say('assistant', '你已经去过迪士尼。');
    pad();
    assert.equal(eventBlock(await request('我去过迪士尼吗？')), '');
    assert.ok(report().eventRecall.excluded.actor >= 2 && report().eventRecall.excluded.uncertain >= 2);
    const third = eventBlock(await request('我的朋友去过迪士尼吗？'));
    assert.match(third, /用户说·主体朋友/);
    assert.doesNotMatch(third, /你已经|如果|好想/);
    assert.match(eventBlock(await request('我之前想去迪士尼吗？')), /愿望/);
});

test('new cancellations veto a stale plan immediately and generic shared verbs are insufficient', async () => {
    const { say, pad, request } = eventChat(vector);
    say('user', '我喜欢吃火龙果。');
    say('user', '我们约好明天一起去海洋馆。'); pad();
    assert.equal(eventBlock(await request('我喜欢吃蓝莓吗？')), '');
    assert.equal(eventBlock(await request('我们的海洋馆之行取消了。')), '');
});

test('late correction follows a name across a lexical mismatch without sending the old claim', async () => {
    const { say, pad, request } = eventChat();
    say('user', '我家的橘猫叫小满。');
    say('user', '更正，猫改名叫谷雨了。'); pad();
    const result = eventBlock(await request('小满是我家猫的名字吗？'));
    assert.match(result, /谷雨/);
    assert.doesNotMatch(result, /小满/);
});

test('group identity is explicit and no group or private greeting causes an embedding or local injection', async () => {
    const { say, request, pad, report, embeddings } = eventChat(vector, 'group');
    say('assistant', '我的橘猫叫谷雨。', { senderId: 'm' }); pad();
    await request('早安！');
    assert.equal(embeddings.length, 0);
    assert.equal(report().eventRecall.intent, 'greeting');
    assert.match(eventBlock(await request('晴的橘猫叫什么名字？')), /群成员"晴".*谷雨/);
    assert.equal(eventBlock(await request('我的橘猫叫什么名字？')), '');
});

test('only verbatim spans answer quote requests; duplicate diaries, memos, visible turns and fixed favorites are not repeated', async () => {
    const { say, request, pad, c, chat } = eventChat();
    chat.characterMemos = { settings: { enabled: true, useContext: true }, notes: [] };
    await c.addManualCharacterMemo(chat, { fact: '我喜欢蓝莓派。', subject: 'user' });
    chat.memoryJournals.push({ id: 'j', content: '我喜欢蓝莓派。另一整段私事。', title: '甜食' });
    assert.equal(eventBlock(await request('我说蓝莓派的原话是什么？')), '');
    say('user', '我喜欢蓝莓派。');
    assert.equal(eventBlock(await request('我喜欢蓝莓派吗？')), '');
    pad();
    const raw = await request('我喜欢蓝莓派吗？');
    assert.equal((raw.match(/我喜欢蓝莓派。/g) || []).length, 1);
    assert.doesNotMatch(raw, /整段私事/);
    assert.match(eventBlock(await request('我说蓝莓派的原话是什么？')), /用户说.*我喜欢蓝莓派。/);
    chat.memoryJournals[0].isFavorited = true;
    assert.equal(eventBlock(await request('我喜欢蓝莓派吗？')), '');
});

test('knowledge follows permission, effective time and revision, without copying the author text', async () => {
    const { say, pad, request, c, chat } = eventChat();
    const m = say('user', '蓝伞放在寄存柜十六格。'); pad();
    const api = c.UvUMemoryContinuity;
    const row = { id:'t', scope:api.scope(chat), objectId:null, subjectId:chat.id, revision:1, knowledgeState:'delivered',
        viewers:[chat.id], effectiveAt:null, note:'作者秘密便签', sourceRefs:[api.messageRef(m)], kind:'knowledge' };
    chat.memoryContinuity = [row];
    const raw = await request('你知道蓝伞放在哪吗？');
    assert.match(eventBlock(raw), /已告知.*十六格/);
    assert.doesNotMatch(raw, /作者秘密便签/);
    row.effectiveAt = '2099-01-01';
    assert.equal(eventBlock(await request('蓝伞放在哪？')), '');
    row.effectiveAt = null; m.content = '蓝伞放在客厅。';
    assert.equal(eventBlock(await request('蓝伞放在哪？')), '');
});

test('saved cross-tab revocation is checked after asynchronous preparation without destroying the ordinary reply', async () => {
    for (const revoke of ['message','setting','archive','local']) {
        const { say, request, pad, c, chat, report } = eventChat();
        const m = say('user', '我的橘猫叫小满。'); pad();
        c.dexieDB = { characters: { async get() {
            const copy = structuredClone(chat);
            if (revoke === 'message') copy.history[0].isHidden = true;
            if (revoke === 'setting') copy.autoMemorySettings.eventRecallMode = 'off';
            if (revoke === 'archive') copy.activeArchiveId = 'other';
            if (revoke === 'local') m.isWithdrawn = true;
            return copy;
        } } };
        assert.equal(eventBlock(await request('我的橘猫叫什么名字？')), '');
        assert.ok(report().eventRecall.excluded.revoked);
    }
});

test('limit includes framing and terminal evidence, and rejects a long plan rather than truncating cancellation', async () => {
    const { chat, say, pad, request, report } = eventChat({ eventRecallMaxTokens: 100 });
    say('user', '我们约好周末去海洋馆看白鲸，' + '沿途顺便拍照'.repeat(30) + '。');
    say('user', '海洋馆取消了。'); pad();
    assert.equal(eventBlock(await request('我们去看白鲸了吗？')), '');
    assert.equal(report().eventRecall.excluded.budget, 1);
    chat.autoMemorySettings.eventRecallMaxTokens = 480;
    assert.match(eventBlock(await request('我们去看白鲸了吗？')), /取消/);
    assert.ok(report().eventRecall.tokens > 100 && report().eventRecall.tokens <= 480);
});
