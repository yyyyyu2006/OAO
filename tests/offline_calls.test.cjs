const { test } = require('node:test');
const assert = require('node:assert/strict');
const { withStore, load } = require('./helpers/offline_fixture.cjs');

const context = [{ role: 'user', type: 'voice', content: '到啦' }];
async function setup(t, provider = 'newapi') {
    const f = await withStore(t, ...(provider === 'gemini' ? ['gemini'] : []),
        'prompt', 'request', 'generation', 'continuity');
    const { c, chat, member, story, app } = f;
    c.processToastQueue = () => {};
    c.resolveAuxiliaryApiConfig = (_, config) => config;
    load(c, 'chat_ai_call');
    app.binding.link(member,chat,true);
    const v = app.prompt.version(story,'assistant','晴把紫伞借给了我。',chat.id);
    story.floors.push(app.prompt.floor(v));
    f.saved = await app.store.save(story);
    return f;
}

for (const provider of ['newapi','gemini']) {
    test('voice and video read only opted-in local T.T memories, never the call summary: ' + provider, async t => {
        const { c, chat, requests, app, saved } = await setup(t,provider);
        const call = async type => {
            const before = requests.length;
            const updates = [];
            await c.getCallReply(chat, type, context, reply => updates.push(reply));
            assert.equal(requests.length,before+1);
            assert.deepEqual(updates,['回复']);
            return JSON.stringify(requests.at(-1));
        };
        assert.doesNotMatch(await call('voice'),/紫伞/);
        saved.members[0].calls = true;
        const row = await app.store.save(saved);
        for (const kind of ['voice','video']) {
            const body = await call(kind);
            assert.match(body, /<剧情记忆>.*周六见.*紫伞.*<\/剧情记忆>.*<recent_chat_context>/);
            assert.equal(body.split('紫伞').length,2);
            assert.doesNotMatch(body,/没有任何线下关系/);
            const count = requests.length;
            await c.generateCallSummary(chat,context);
            assert.equal(requests.length,count+1);
            assert.doesNotMatch(JSON.stringify(requests.at(-1)), /紫伞/);
        }
        assert.ok((await app.store.load(row.id)).used.includes(row.floors[0].versions[0].id));
        assert.doesNotMatch(JSON.stringify(chat),/紫伞/);
        assert.equal(c.db.cotSettings.promptVersion,'uwu');
        chat.activeArchiveId = 'another';
        assert.doesNotMatch(await call('voice'),/紫伞/);
        chat.activeArchiveId = 'a';
        const mode = c.UvUScene.defaultMode();
        mode.enabled = true;
        chat.sceneMode = mode;
        assert.doesNotMatch(await call('video'),/紫伞/);
        assert.doesNotMatch(c.UvUScene.prompt(chat,mode),/紫伞/);
        delete chat.sceneMode;
        row.members[0].calls = false;
        await app.store.save(row);
        assert.doesNotMatch(await call('video'),/紫伞/);
    });

    test('M08 M21 M24: the live call turn, not an old private question, selects confirmed memories: ' + provider, async t => {
        const { c, chat, requests, app, saved } = await setup(t,provider);
        load(c, 'offline_review');
        const member = saved.members[0];
        member.calls = true;
        const source = saved.floors[0].versions[0].id;
        const call = async (kind, messages) => {
            const count = requests.length;
            await c.getCallReply(chat,kind,messages,()=>{});
            assert.equal(requests.length,count + 1);
            const body = requests.at(-1);
            return provider === 'gemini' ? body.system_instruction.parts[0].text : body.messages[0].content;
        };
        const question = {role:'user',type:'voice',content:'你还记得紫伞吗？'};
        const unrelated = Array.from({length:14},(_,i) => ({
            role:i%2 ? 'user':'ai',type:'voice',content:'讨论电影' + i,timestamp:c.Date.now() + i + 1
        }));
        let row = await app.store.save(saved);
        assert.doesNotMatch(await call('voice',unrelated), /晴把紫伞借给了我/);
        app.review.confirm(row,member,{title:'紫伞',text:'那把紫伞是晴借给我的。',sources:[source]});
        for (let i = 0; i < 10; i++) {
            row.floors.push(app.prompt.floor(app.prompt.version(row,'user','无关的天气' + i)));
        }
        row = await app.store.save(row);
        chat.history = unrelated.map((m,i) => ({...m,type:'text',id:'msg'+i,role:i%2?'user':'assistant'}));
        for (const kind of ['voice','video']) {
            chat.history.at(-1).content = '我们聊电影。';
            const asked = await call(kind,[question]);
            assert.match(asked, /<剧情记忆>[\s\S]*那把紫伞是晴借给我的。/);
            chat.history.at(-1).content = question.content;
            assert.doesNotMatch(await call(kind,[question,...unrelated]), /那把紫伞是晴借给我的。/);
        }
        row.members[0].calls = false;
        await app.store.save(row);
        assert.doesNotMatch(await call('voice',[question]), /那把紫伞是晴借给我的。/);
    });
}

function trackCalls(c, chat) {
    c.localStorage = { getItem: () => null, setItem() {} };
    load(c, 'request_memory_diagnostics');
    c.UvURequestDiagnostics.setEnabled(true);
    return () => c.UvURequestDiagnostics.get(chat, 'call');
}

test('M24 U06: call diagnostics finish on success, error, fallback and cancellation without retaining dialogue', async t => {
    const { c, chat, app, saved } = await setup(t);
    saved.members[0].calls = true;
    await app.store.save(saved);
    const report = trackCalls(c,chat);
    const call = signal => c.getCallReply(chat,'voice',context,()=>{},signal);
    assert.equal(await call(),'回复');
    assert.equal(report().status,'completed');
    assert.doesNotMatch(JSON.stringify(report()),/紫伞|到啦/);
    c.fetch = async () => new Response('',{status:429});
    assert.equal(await call(),null);
    assert.equal(report().status,'failed');
    const statuses = [];
    const finish = c.UvURequestDiagnostics.finish;
    c.UvURequestDiagnostics.finish = (ticket,status) => {
        statuses.push(status);
        finish(ticket,status);
    };
    const config = c.db.apiSettings;
    config._auxiliaryFallbackConfig = { ...config, model:'backup' };
    c.fetch = async (_,init) => JSON.parse(init.body).model === 'backup'
        ? Response.json({choices:[{message:{content:'备用'}}]}) : new Response('',{status:503});
    assert.equal(await call(),'备用');
    assert.deepEqual(statuses,['failed','completed']);
    const controller = new AbortController();
    c.fetch = async () => {
        controller.abort();
        throw new DOMException('cancelled','AbortError');
    };
    assert.equal(await call(controller.signal),null);
    assert.equal(report().status,'cancelled');
    c.UvURequestDiagnostics.setEnabled(false);
    await call();
    assert.equal(report(),null);
});

test('revoking call access during generation discards a delayed response', async t => {
    const { c, chat, app, saved } = await setup(t);
    const report = trackCalls(c,chat);
    saved.members[0].calls = true;
    const row = await app.store.save(saved);
    let sent = false;
    c.fetch = async () => {
        sent = true;
        row.members[0].calls = false;
        await app.store.save(row);
        return new Response('{"choices":[{"message":{"content":"迟到的回复"}}]}');
    };
    assert.equal(await c.getCallReply(chat,'voice',context,() => assert.fail('late response')),null);
    assert.equal(sent,true);
    assert.equal(report().status,'stale');
    assert.equal((await app.store.load(row.id)).used,undefined);
});

test('group, proactive replies and unapproved external material stay outside the local projection', async t => {
    const { c, chat, requests, app } = await setup(t);
    c.UvUStoryBridge = { isConnected:()=>false, allowedMemory:(_chat,j) => j.bridgeReview.status === 'approved' };
    chat.memoryJournals.push({id:'foreign',title:'外部',content:'外部雨衣',source:'sillytavern',isFavorited:true,
        bridgeReview:{archiveId:chat.activeArchiveId,status:'pending'}});
    await c.getAiReply(chat.id,'private',true);
    assert.equal(requests.length,1);
    assert.doesNotMatch(JSON.stringify(requests.at(-1)),/紫伞|外部雨衣/);
    c.currentChatType = 'group';
    await c.getAiReply(chat.id,'group');
    assert.equal(requests.length,2);
    assert.doesNotMatch(JSON.stringify(requests.at(-1)),/紫伞|外部雨衣/);
    c.currentChatType = 'private';
    for (const status of ['pending','rejected','approved']) {
        chat.memoryJournals.at(-1).bridgeReview.status = status;
        await c.getAiReply(chat.id,'private');
        const body = JSON.stringify(requests.at(-1));
        assert.match(body,/紫伞/);
        assert.equal(body.includes('外部雨衣'),status === 'approved');
    }
    assert.equal(await app.continuity.capture(chat,'journal'),null);
});

test('a relay scene and an unavailable paired relay exclude local material from both phone channels', async t => {
    const { c, app, chat, requests, saved } = await setup(t);
    saved.members[0].calls = true;
    await app.store.save(saved);
    let mode;
    c.UvUStoryBridge = {
        isConnected: () => true, getMode: async () => {
            if (mode === 'error') throw new Error('relay unavailable');
            return { mode, sceneId:'story' };
        },
        messageRecords: () => [], publishTurn: async () => {}
    };
    for (mode of ['offline','phone','error','online']) {
        const start = requests.length;
        await c.getAiReply(chat.id,'private');
        assert.equal(requests.length-start, mode === 'offline' ? 0 : 1);
        await c.getCallReply(chat,'video',context,()=>{});
        for (const request of requests.slice(start)) {
            assert.equal(JSON.stringify(request).includes('紫伞'),mode === 'online',mode);
        }
    }
});

test('a connected external scene blocks generation for its bound archive only, preserving input and retry', async t => {
    const { c, app, saved, chat } = await setup(t);
    let occupied = true, calls = 0;
    c.UvUStoryBridge = { isConnected:()=>true, getMode:async id=>({
        mode: id === chat.id && occupied ? 'offline':'online'
    }) };
    c.fetch = async () => {
        calls++;
        return new Response('{"choices":[{"message":{"content":"来了。"}}]}');
    };
    const { store, generation } = app;
    generation.begin(saved, '到了');
    const blocked = await generation.run(await store.save(saved),{});
    assert.equal(calls,0);
    assert.match(blocked.pending.error,/酒馆/);
    assert.equal(blocked.floors.length,2);
    occupied = false;
    generation.begin(blocked,'',{retry:true});
    const done = await generation.run(await store.save(blocked),{});
    assert.equal(calls,1);
    assert.equal(done.floors.length,3);
    assert.equal(done.pending,undefined);
});
