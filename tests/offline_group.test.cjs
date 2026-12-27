const test = require('node:test');
const assert = require('node:assert/strict');
const {withStore}=require('./helpers/offline_fixture.cjs');
async function setup(t) {
    const f=await withStore(t,'prompt','request','generation','continuity','group');
    const chats=['A','B','C'].map((id,i)=>({
        ...f.chat,id,realName:'人物'+id,persona:'人设'+id,worldBookIds:[],myName:'玩家',
        history:[{id:'m'+id,role:'user',content:'私聊'+id+'独有',timestamp:10+i}]
    }));
    f.c.db.characters=chats;
    await f.database.characters.bulkPut(chats);
    const members=chats.map(f.app.binding.create);
    f.story.members=members;
    members.slice(0,2).forEach((m,i)=>f.app.binding.link(m,chats[i],true));
    return {...f,chats,members};
}

test('P15 P16: deterministic one-turn selection, mute all, backstage, no surprise narrator',async t=>{
    const {app,story,members}=await setup(t);
    const [a,b,c]=members;
    a.weight=0; c.weight=0;
    assert.equal(app.group.schedule(story).speakers.join(','),'B');
    story.nextSpeaker='A';
    const preview=structuredClone(story);
    app.generation.begin(preview,'谁在？');
    app.generation.begin(story,'谁在？');
    assert.equal(story.nextSpeaker,undefined);
    assert.equal(story.pending.speakers.join(','),'A');
    assert.deepEqual(app.generation.build(preview).packet.requestBody,app.generation.build(story).packet.requestBody);
    const body=JSON.stringify(app.generation.build(story).packet.requestBody);
    assert.match(body,/人物A的身份/);
    assert.doesNotMatch(body,/人设B|人设C|私聊B|私聊C/);
    story.nextSpeaker='A';
    for(const m of members)m.muted=true;
    app.generation.begin(story,'大家听着');
    assert.equal(story.pending,undefined);
    assert.equal(story.floors.at(-1).versions[0].audience.length,3);
    b.muted=false;
    story.whisper='aside';
    app.generation.begin(story,'幕后独有词');
    assert.equal(story.pending,undefined);
    story.nextSpeaker='narrator';
    app.generation.begin(story,'今晚');
    assert.equal(story.pending.speakers.join(','),'narrator');
    const narration=JSON.stringify(app.generation.build(story).packet.requestBody);
    assert.match(narration,/旁白/);
    assert.doesNotMatch(narration,/人设A|人设B|私聊A|私聊B|幕后独有词/);
});

test('P17 P18: mute, exit, late entry, private speech, public transfer and author scope',async t=>{
    const {app,story,chats,members}=await setup(t);
    const [a,b,c]=members;
    a.muted=true;
    b.present=false;
    app.generation.begin(story,'早到的小狗');
    story.whisper='A';
    app.generation.begin(story,'给甲的暗号麦穗');
    assert.equal(story.pending,undefined);
    b.present=true;
    c.present=false;
    story.floors.push(app.prompt.floor(app.prompt.version(story,'assistant','心里想转交松果',a.id)));
    story.floors.push(app.prompt.floor(app.prompt.version(story,'assistant','打招呼<status>隐藏状态</status>',a.id)));
    story.nextSpeaker='B';
    app.generation.begin(story,'后来下雨了');
    const body=JSON.stringify(app.generation.build(story).packet.requestBody);
    assert.match(body,/人物B的身份/);
    assert.match(body,/私聊B独有/);
    assert.match(body,/打招呼/);
    assert.doesNotMatch(body,/早到的小狗|麦穗|私聊A|私聊C|松果|隐藏状态/);
    const read=i=>app.continuity.fromStory(story,members[i],chats[i]).text;
    assert.match(read(0),/早到的小狗.*\n.*麦穗/s);
    assert.match(read(0),/后来下雨/);
    assert.doesNotMatch(read(1),/麦穗|早到的小狗|松果/);
    assert.equal(read(2),'');
    assert.equal(app.prompt.visible(story,c.id).length,1);
    app.generation.begin(story,'玩家向乙转述麦穗');
    assert.match(JSON.stringify(app.generation.build(story).packet.requestBody),/玩家向乙转述麦穗/);
});

test('M03 P18: same-name speakers have stable labels for each phone recipient, even before the offline UI loads',async t=>{
    const {app,story,chats,members}=await setup(t);
    chats[0].realName = chats[1].realName = '晴';
    story.floors.push(app.prompt.floor(app.prompt.version(story,'assistant','我带了红伞。','A')));
    story.floors.push(app.prompt.floor(app.prompt.version(story,'assistant','我带了黄伞。','B')));
    delete app.group;
    const read=i=>app.continuity.fromStory(story,members[i],chats[i]).text;
    assert.match(read(0),/晴·1（自己）：我带了红伞。.*晴·2：我带了黄伞。/s);
    assert.match(read(1),/晴·1：我带了红伞。.*晴·2（自己）：我带了黄伞。/s);
});

test('P19: partial group failure retries only unsaved speaker, one input, final replies ordered',async t=>{
    const {app,story,c}=await setup(t);
    story.groupMode='round';
    app.generation.begin(story,'你好');
    const sent=[];
    c.fetch=async (url,init)=>{
        const who=init.body.match(/人设([ABC])/)[1];
        sent.push(who);
        if(sent.length===2)return new Response('',{status:429});
        if(who==='C') assert.doesNotMatch(init.body,/私聊A|私聊B/);
        return Response.json({choices:[{message:{content:who+'说你好'}}]});
    };
    const failed=await app.generation.run(await app.store.save(story),{});
    assert.equal(failed.floors.length,2);
    assert.equal(failed.pending.index,1);
    app.generation.begin(failed,'',{retry:true});
    const next=await app.generation.run(await app.store.save(failed),{});
    assert.deepEqual(sent,['A','B','B','C']);
    assert.equal(next.pending,undefined);
    assert.equal(next.floors.length,4);
    assert.equal(next.floors.slice(1).map(f=>app.prompt.selected(f).author).join(''),'ABC');
});
