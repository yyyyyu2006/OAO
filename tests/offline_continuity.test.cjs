const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { withStore, load } = require('./helpers/offline_fixture.cjs');

async function linked(t, provider) {
    const f = await withStore(t, ...(provider === 'gemini' ? [provider] : []), 'prompt', 'continuity');
    const { chat, c, member, app: { binding }, story } = f;
    chat.history = [{ id: 'meet', role:'user', content:'[我的消息：六点书店见，记得带蓝伞]', timestamp:c.Date.now()-60000 }];
    binding.link(member, chat, true);
    story.settings.context = 32000;
    return f;
}
function add(f, text, props = {}) {
    const p = f.app.prompt;
    const version = p.version(f.story, 'assistant', text, f.chat.id, props);
    const floor = p.floor(version);
    f.story.floors.push(floor);
    return floor;
}

for (const provider of ['newapi', 'gemini']) {
    test('bookshop round trip without vector or summary, local T.T and provenance: ' + provider, async t => {
        const f = await linked(t, provider);
        const { c, chat, app, story, requests } = f;
        c.db.apiSettings.provider = provider;
        c.localStorage = { getItem: () => null, setItem() {} };
        load(c, 'request_memory_diagnostics');
        c.UvURequestDiagnostics.setEnabled(true);
        const before = JSON.stringify(chat.memoryJournals);
        const scene = app.prompt.compile(story, chat.id);
        assert.match(JSON.stringify(scene.messages), /六点书店见，记得带蓝伞/);
        add(f, '晴把伞借给了我。');
        add(f, '「到了告诉我。」<status>STATE_SECRET</status>');
        add(f, '心里想着INNER_SECRET');
        add(f, '「SECRET」', { audience: [] });
        add(f, '「HIDDEN」').hidden = true;
        story.note.text = 'DIRECTOR_SECRET';
        const saved = await app.store.save(story);
        chat.history.push({ id:'home', role:'user', content:'到啦', timestamp:c.Date.now() + 60000 });
        const originalHistory = JSON.stringify(chat.history);
        await c.getAiReply('c','private');
        assert.deepEqual(f.errors,[]);
        assert.equal(requests.length, 1);
        const body = JSON.stringify(requests[0]);
        assert.match(body, /<剧情记忆>.*周六见.*晴把伞借给了我.*到了告诉我.*<\/剧情记忆>.*<chat_history>/);
        assert.match(body, /到啦/);
        assert.equal(body.split('到了告诉我').length, 2);
        assert.doesNotMatch(body, /SECRET|HIDDEN|没有任何线下关系/);
        assert.equal(JSON.stringify(chat.history), originalHistory);
        assert.equal(JSON.stringify(chat.memoryJournals), before);
        assert.equal(c.db.cotSettings.promptVersion,'uwu');
        assert.equal(chat.exclusivePromptVersion,undefined);
        assert.doesNotMatch(c.generatePrivateSystemPrompt(chat), /到了告诉我/);
        const report = c.UvURequestDiagnostics.get(chat,'private');
        assert.equal(report.blocks.find(b=>b.kind==='offline').matched,true);
        assert.doesNotMatch(JSON.stringify(report),/到了告诉我/);
        const again = app.prompt.compile(saved, chat.id);
        assert.match(JSON.stringify(again.messages), /到啦/);
        assert.match(JSON.stringify(again.messages), /晴把伞借给了我/);
        chat.history[0].isWithdrawn = true;
        assert.doesNotMatch(JSON.stringify(app.prompt.compile(saved, chat.id).messages), /六点书店见/);
        const other = { ...chat, activeArchiveId:'other' };
        assert.equal(await app.continuity.capture(other), null);
        const token = await app.continuity.capture(chat);
        app.binding.link(saved.members[0], null, false);
        await app.store.save(saved);
        assert.equal(app.continuity.current(token),false);
        await c.getAiReply('c','private');
        assert.doesNotMatch(JSON.stringify(requests.at(-1)), /到了告诉我/);
        assert.match(JSON.stringify(requests.at(-1)), /没有任何线下关系/);
    });
}

test('vague, incomplete and invalid sources stay out; exact correction, relevance and budget operate on full lines', async t => {
    const f = await linked(t);
    const { app: { continuity }, member, story, chat, c } = f;
    const row = add(f, '「我道歉。」他心里还在想秘密');
    const get = limit => continuity.fromStory(story, member, chat, '', limit);
    assert.equal(get().text,'');
    member.excerpts = { [row.versions[0].id]: '「我道歉。」' };
    assert.match(get().text,/我道歉/);
    add(f, '「我还没到家，别担心。」');
    assert.doesNotMatch(get(15).text, /到家/);
    assert.match(get().text, /还没到家/);
    assert.ok(get().chars <= 400);
    for (let n = 0; n < 25; n++) chat.history.push({ role:'user', id:'x'+n, content:'无关话题', timestamp:c.Date.now()+n+1 });
    assert.equal(get().text, '');
    chat.history.at(-1).content = '到家了？';
    assert.match(get().text,/还没到家/);
    chat.myPersona = '不同的玩家';
    assert.equal(get().text,'');
});

for (const provider of ['newapi','gemini']) {
    test('M15 M22 M26: a local duplicate never displaces a pinned memo, even if the local budget is exhausted: ' + provider, async t => {
        const f = await linked(t, provider);
        const { c, chat, app, member, story, requests } = f;
        const fact = '我喜欢蓝莓派。';
        chat.characterMemos = {settings:{enabled:true,useContext:true},notes:[{
            id:'pinned',owner:c.characterMemoIdentity(chat),subject:'user',category:'偏好',
            manual:true,pinned:true,status:'approved',fact,createdAt:c.Date.now()
        }]};
        assert.match(c.getCharacterMemoContext(chat),/蓝莓派/);
        c.window.UvUCalendar = {context:()=> '\n\n【已授权日历资料】\n明天去上课。'};
        c.getEnvironmentContext = async () => '\n\n【环境】\n晴天。';
        c.window.UvUAutonomousMemos = {temporaryContext:()=> '\n\n【手记】\n要去看画展。',schedule(){},consumeTemporaryContext(){}};
        chat.exclusivePromptVersion = 'tt';
        c.db.cotSettings.enabled = true;
        c.db.cotSettings.activePresetId = 'preset';
        c.db.cotSettings.prefillEnabled = true;
        c.db.cotPresets = [{id:'preset',items:[{enabled:true,content:'原有思考预设'}]}];
        const request = async () => {
            const count = requests.length;
            await c.getAiReply(chat.id,'private');
            assert.deepEqual(f.errors,[]);
            assert.equal(requests.length,count+1);
            return JSON.stringify(requests.at(-1));
        };
        const normal = await request();
        assert.match(normal,/晴天.*明天去上课.*要去看画展.*备忘录参考.*蓝莓派/);
        story.floors.push(app.prompt.floor(app.prompt.version(story,'user',fact)));
        const row = await app.store.save(story);
        assert.ok(member.linked);
        const same = await request();
        assert.equal(same.includes('【经确认的私人备忘录参考】'),true);
        assert.equal(same === normal,true);
        row.settings.phoneLimit = 1024;
        await app.store.save(row);
        assert.equal((await request()) === normal,true);
    });
}

test('M06 M12 M15: a long scene keeps the visible action with the dialogue, without silently turning thoughts into speech', async t => {
    const f = await linked(t);
    const { app, story, chat, member, c, requests } = f;
    const intro = '外面还下着雨。'.repeat(40);
    add(f, intro + '晴把蓝伞递给了我。\n\n「到了告诉我。」<status>角落里的字</status>');
    add(f, '（心理活动：明天去码头。）');
    add(f, '他没把「我已经到家了」说出口。' + intro);
    chat.history.push({id:'arrival', role:'user', content:'到啦', timestamp:c.Date.now()+3000});
    const result = app.continuity.fromStory(story,member,chat);
    assert.match(result.text, /晴把蓝伞递给了我。\s*「到了告诉我。」/);
    assert.doesNotMatch(result.text,/角落里的字|码头|已经到家|外面还下着雨/);
    assert.ok(result.chars <= 400);
    await app.store.save(story);
    await c.getAiReply(chat.id,'private');
    const actual = JSON.stringify(requests.at(-1));
    assert.equal(actual.split('晴把蓝伞递给了我').length,2);
    assert.equal(actual.split('到了告诉我').length,2);
    assert.doesNotMatch(actual,/码头|已经到家|角落里的字/);
});

test('both scheduled paths pause before reserving a timestamp, manual chat and other archives still work', async t => {
    const f = await linked(t);
    const { c, chat, app, member, story } = f;
    const main = fs.readFileSync(path.join(__dirname,'../js/main.js'),'utf8');
    vm.runInContext(main.slice(main.indexOf('async function checkAutoReply()'),main.indexOf('async function startOao')),c);
    load(c,'real_reply');
    member.contact = 'together';
    const row = await app.store.save(story);
    chat.history = [{role:'assistant',content:'明天见',timestamp:1000}];
    await c.getAiReply('c','private');
    assert.equal(f.requests.length,1);
    const calls = [];
    let writes = 0;
    c.getAiReply = async id => calls.push(id);
    c.saveData = async () => { writes++; };
    chat.autoReply = { enabled:true, lastTriggerTime:1, interval:60 };
    const other = structuredClone(chat);
    other.id = 'other';
    c.db.characters.push(other);
    await c.checkAutoReply();
    assert.deepEqual(calls,['other']);
    assert.equal(chat.autoReply.lastTriggerTime,1);
    assert.equal(writes,1);
    chat.autoReply.enabled = false;
    chat.realReply = { enabled:true, quietEnabled:false, lastDecisionAt:1 };
    await c.checkAutoReply();
    assert.equal(chat.realReply.lastDecisionAt,1);
    assert.equal(writes,1);
    row.members[0].contact = 'apart';
    await app.store.save(row);
    await c.checkAutoReply();
    assert.equal(chat.realReply.lastDecisionAt,1, 'no backlog on leaving');
    const now = c.Date.now();
    c.Date.now = () => now + 25*3600000;
    await c.checkAutoReply();
    assert.ok(calls.includes('c'));
    assert.equal(chat.realReply.enabled,true);
});

test('M08 M11 M12: only visible questions can recall a scene, and mutual speech keeps both speakers', async t => {
    const f = await linked(t);
    const { app, story, chat, member, c } = f;
    const player = app.prompt.version(story, 'user', '「我愿意。」');
    story.floors.push(app.prompt.floor(player));
    add(f, '「我愿意。」');
    add(f, '他没有说出「只是假想的台词」，' + '雨声很轻。'.repeat(50));
    const read = () => app.continuity.fromStory(story, member, chat);
    assert.equal(read().rows.filter(row => row.text === '「我愿意。」').length, 2);
    assert.doesNotMatch(read().text, /假想/);
    const another = (content, flags = {}) => chat.history.push({
        id: 'topic-' + chat.history.length, role: 'user', content, timestamp: c.Date.now() + chat.history.length, ...flags
    });
    for (let i = 0; i < 14; i++) another('换个话题');
    for (const flags of [{isHidden:true}, {isContextDisabled:true}, {isWithdrawn:true}, {isThinking:true}]) {
        another('你还愿意吗？', flags);
        assert.equal(read().text, '');
    }
    another('你还愿意吗？');
    assert.match(read().text, /我愿意/);
});

test('M16 M18: disabling sharing while together resumes the ordinary schedule immediately', async t => {
    const { c, chat, member, story, app } = await linked(t);
    const main = fs.readFileSync(path.join(__dirname, '../js/main.js'), 'utf8');
    vm.runInContext(main.slice(main.indexOf('async function checkAutoReply()'), main.indexOf('async function startOao')), c);
    member.contact = 'together';
    const saved = await app.store.save(story);
    chat.history = [{role:'assistant', content:'昨天见', timestamp:1000}];
    chat.autoReply = {enabled:true, lastTriggerTime:1, interval:60};
    let called = 0;
    c.getAiReply = async () => { called++; };
    c.saveData = async () => {};
    await c.checkAutoReply();
    assert.equal(called, 0);
    app.binding.link(saved.members[0], null, false);
    await app.store.save(saved);
    await c.checkAutoReply();
    assert.equal(called, 1);
});

test('M17: revoking a cited scene during non-streaming reply processing invalidates the final write guard',async t => {
    const f = await linked(t);
    const { app, story, c, chat } = f;
    add(f,'借给你一支钢笔。');
    const saved = await app.store.save(story);
    const guards = [];
    c.handleAiReplyContent = async (...args) => {
        const current = args[11];
        guards.push(current());
        app.binding.link(saved.members[0],null,false);
        await app.store.save(saved);
        guards.push(current());
        return false;
    };
    await c.getAiReply(chat.id,'private');
    assert.deepEqual(guards,[true,false]);
});

test('M18: an in-flight background reply stops only for a meeting, including first-time linking',async t => {
    const {app,story,chat,c} = await linked(t);
    let row;
    let delivered = 0;
    c.handleAiReplyContent = async () => { delivered++; };
    const request = async change => {
        let sent = 0;
        c.fetch = async () => {
            sent++;
            change();
            row = await app.store.save(row || story);
            return Response.json({choices:[{message:{content:'主动问候'}}]});
        };
        await c.getAiReply(chat.id,'private',true);
        assert.equal(sent,1);
    };
    await request(() => { story.members[0].contact = 'together'; });
    assert.equal(delivered,0);
    row.members[0].contact = 'apart';
    row = await app.store.save(row);
    await request(() => { row.floors.push(app.prompt.floor(app.prompt.version(row,'user','写了一句回忆'))); });
    assert.equal(delivered,1);
    await request(() => { row.members[0].contact = 'together'; });
    assert.equal(delivered,1);
});

test('M04 M12 M16: only selected, still-authorized favorites from the bound archive may enter offline prompts', async t => {
    const { chat, member, story, app, c } = await linked(t);
    const local = {id:'local', title:'相识', content:'在海棠路认识。', isFavorited:true};
    const secret = {id:'pending', title:'待核对', content:'未核准的内容。', isFavorited:true, qualityReview:{status:'pending'}};
    const other = {id:'other', title:'另一个档', content:'另档专属。', isFavorited:true,
        memorySourceTarget:{chatId:chat.id,archiveId:'other'}};
    chat.memoryJournals = [local, secret, other];
    const request = () => JSON.stringify(app.prompt.compile(story, chat.id).messages);
    assert.doesNotMatch(request(), /在海棠路|未核准|另档专属/);
    const candidates = app.continuity.favorites(member, chat);
    assert.equal(candidates.length, 1);
    member.phoneJournals = [candidates[0].id];
    assert.match(request(), /在海棠路/);
    assert.doesNotMatch(request(), /未核准|另档专属/);
    assert.ok(app.continuity.fromPhone(story,member,chat).chars <= 400);
    local.isFavorited = false;
    assert.doesNotMatch(request(), /在海棠路/);
    local.isFavorited = true;
    local.content = '同一条记录改写后的私事。';
    assert.doesNotMatch(request(), /改写后的私事/);
    local.content = '在海棠路认识。';
    chat.activeArchiveId = 'b';
    chat.archives = [{id:member.archiveId,data:{...chat,memoryJournals:[]}}];
    assert.doesNotMatch(request(), /在海棠路/);
    chat.activeArchiveId = member.archiveId;
    app.binding.link(member,null,false);
    assert.doesNotMatch(request(), /在海棠路|六点书店/);
    assert.equal(c.db.cotSettings.promptVersion,'uwu');
});

test('M17 M19: a second window withdrawing the source before or during generation prevents stale use', async t => {
    const { c, chat, member, story, app, database } = await linked(t);
    load(c,'offline_request','offline_generation');
    const { generation, store } = app;
    const persisted = structuredClone(chat);
    persisted.history[0].isWithdrawn = true;
    await database.characters.put(persisted);
    generation.begin(story,'我到了。');
    let calls = 0;
    c.fetch = async () => {
        calls++;
        await database.characters.put(persisted);
        return Response.json({choices:[{message:{content:'失效的回应'}}]});
    };
    let row = await generation.run(await store.save(story), {});
    assert.equal(calls,0);
    assert.match(row.pending.error,/来源|私聊/);
    await database.characters.put(chat);
    generation.begin(row,'',{retry:true});
    row = await generation.run(await store.save(row), {});
    assert.equal(calls,1);
    assert.equal(row.floors.length,1);
    assert.match(row.pending.error,/来源|私聊/);
    assert.doesNotMatch(app.continuity.fromStory(row,member,chat).text,/失效的回应/);
});

test('M03 M17 U10: a stale tab with no recent phone lines must recheck the saved player and character', async t => {
    const f = await linked(t);
    const { app, c, chat, story, member, database } = f;
    load(c, 'offline_request', 'offline_generation', 'offline_review');
    chat.history = [];
    const source = add(f, '晴递过一枚书签。').versions[0].id;
    app.generation.begin(story, '我接住了。');
    const row = await app.store.save(story);
    assert.equal(app.generation.build(row).plan.recent, null);
    await database.characters.put({ ...chat, myPersona:'另一个玩家' });
    let calls = 0;
    c.fetch = async () => {
        calls++;
        await database.characters.delete(chat.id);
        return Response.json({choices:[{message:{content:'迟到的正文'}}]});
    };
    const blocked = await app.generation.run(row, {});
    assert.equal(calls, 0);
    assert.match(blocked.pending.error, /玩家身份/);
    assert.equal(await app.continuity.capture(chat), null);
    await assert.rejects(app.review.summarize(blocked, member, [source]), /玩家身份/);
    assert.equal(calls, 0);

    await database.characters.put(chat);
    app.generation.begin(blocked, '', {retry:true});
    const late = await app.generation.run(await app.store.save(blocked), {});
    assert.equal(calls, 1);
    assert.match(late.pending.error, /角色或存档/);
    assert.equal(late.floors.length, 2);
    assert.doesNotMatch(app.continuity.fromStory(late,member,chat).text, /迟到的正文/);
    assert.equal(await app.continuity.capture(chat), null);
    await assert.rejects(app.review.summarize(late, member, [source]), /角色或存档/);
    assert.equal(calls, 1);
});
