const test = require('node:test');
const assert = require('node:assert/strict');
const { withStore } = require('./helpers/offline_fixture.cjs');
const setup = t => withStore(t,'prompt','continuity','floors','generation','request','regex');

test('M19–20 P10: selected version, actor, corrections and citations follow the stored source',async t=>{
    const {app,story,member,chat}=await setup(t);
    app.binding.link(member,chat,true);
    const f=app.prompt.floor(app.prompt.version(story,'assistant','借蓝伞',chat.id));
    story.floors.push(f);
    const first=await app.store.save(story);
    const ticket=await app.continuity.capture(chat);
    app.continuity.project(ticket);
    await app.continuity.recordUse(ticket);
    assert.equal(app.floors.cited(await app.store.load(first.id),f.versions[0].id),true);
    app.floors.revise(first.floors[0],'改借红伞');
    const next=await app.store.save(first);
    assert.equal(app.continuity.current(ticket),false);
    const selected=app.prompt.selected(next.floors[0]);
    assert.equal(selected.author,chat.id);
    assert.equal(selected.from,f.versions[0].id);
    const read=()=>app.continuity.fromStory(next,next.members[0],chat).text;
    assert.match(read(),/红伞/);
    assert.doesNotMatch(read(),/蓝伞/);
    next.floors[0].selected=0;
    assert.match(read(),/蓝伞/);
    next.floors[0].hidden=true;
    assert.equal(read(),'');
    next.floors=[];
    assert.equal(read(),'');
});

test('P12: branch truncates private messages, approvals, future changes and active links',async t=>{
    const {app,story,member,chat}=await setup(t);
    app.binding.link(member,chat,true);
    story.used=['past'];
    story.draft='未来草稿';
    story.reviews=[{summary:'未来告白'}];
    story.note.text='未来提示';
    for (let i=0;i<10;i++) story.floors.push(app.prompt.floor(app.prompt.version(story,'user',i===9?'告白':'书店'+i,'',{time:100+i})));
    chat.history=[{id:'early',role:'user',content:'约见',timestamp:101},{id:'late',role:'user',content:'告白答复',timestamp:109}];
    const branch=app.floors.fork(story,8);
    assert.equal(branch.floors.length,9);
    assert.equal(branch.members[0].linked,false);
    assert.notEqual(branch.id,story.id);
    assert.doesNotMatch(JSON.stringify(branch),/未来|告白/);
    assert.equal(app.continuity.fromPhone(branch,branch.members[0],chat).text,'');
    app.binding.link(branch.members[0],chat,true);
    const messages=app.continuity.fromPhone(branch,branch.members[0],chat).text;
    assert.match(messages,/约见/);
    assert.doesNotMatch(messages,/告白/);
    assert.equal(story.members[0].linked,true);
    assert.equal(story.floors.length,10);
});

test('P10–11: swipe, continuation and draft each use one target; partial recovery is local',async t=>{
    const {app,story,member,c}=await setup(t);
    const f=app.prompt.floor(app.prompt.version(story,'assistant','第一版',member.id));
    story.floors.push(f);
    const run=async (row,params,text,cut=false)=>{
        app.generation.begin(row,'',params);
        const next=await app.store.save(row);
        c.fetch=async (url,init)=>{
            if(params.mode==='regen') assert.doesNotMatch(init.body,/第一版/);
            if(params.resume) assert.match(init.body,/片段/);
            return Response.json({choices:[{message:{content:text},finish_reason:cut?'length':'stop'}]});
        };
        return app.generation.run(next,{});
    };
    let row=await run(story,{mode:'regen',speakers:[member.id],source:f.id},'第二版');
    assert.equal(row.floors[0].versions.length,2,row.pending?.error);
    row=await run(row,{mode:'continue',speakers:[member.id],source:f.id},'后续');
    assert.equal(app.prompt.selected(row.floors[0]).text,'第二版后续');
    row.draft='原草稿';
    row=await run(row,{mode:'impersonate'},'玩家回应');
    assert.equal(row.floors.length,1);
    assert.equal(row.draft,'玩家回应');
    assert.equal(row.beforeImpersonate,'原草稿');
    row=await run(row,{mode:'reply'},'片段',true);
    assert.equal(row.floors.length,1);
    assert.equal(row.pending.fragment,'片段');
    row=await run(row,{retry:true,resume:true},'接续');
    assert.equal(app.prompt.selected(row.floors.at(-1)).text,'片段接续');
});

test('P13: only enabled display rules for this author, depth, edit state and placement apply',async t=>{
    const {app,story,member,chat}=await setup(t);
    const rules=[{scriptName:'隐藏',findRegex:'x',promptOnly:true},
        {scriptName:'标记',findRegex:'y',minDepth:1,maxDepth:3,runOnEdit:false}];
    chat.characterCardSource={data:{extensions:{regex_scripts:rules}}};
    const v=app.prompt.version(story,'assistant','y',member.id);
    const [skip,show]=app.regex.rules(story);
    assert.equal(app.regex.applies(skip,v,1),false);
    assert.equal(app.regex.applies(show,v,0),false);
    assert.equal(app.regex.applies(show,v,1),true);
    assert.equal(app.regex.applies(show,v,4),false);
    assert.equal(app.regex.applies(show,{...v,edited:true},1),false);
    assert.equal(app.regex.applies(show,{...v,author:'other'},1),false);
    assert.equal(app.regex.applies(show,{...v,role:'user'},1),false);
    story.regexEnabled={[show.key]:false};
    assert.equal(app.regex.rules(story)[1].enabled,false);
});

test('P12 M20: a cited opening can switch to a later edit in its own branch, never copying subsequent events', async t => {
    const { app, story, member } = await setup(t);
    const first = app.prompt.version(story, 'assistant', '蓝色开场', member.id, { time: 100 });
    story.floors.push(app.prompt.floor(first));
    story.floors.push(app.prompt.floor(app.prompt.version(story, 'user', '后来的消息', '', { time: 200 })));
    app.floors.revise(story.floors[0], '红色开场');
    story.floors[0].selected = 0;
    const branch = app.floors.fork(story, 0, floor => { floor.selected = 1; });
    assert.equal(app.prompt.selected(branch.floors[0]).text, '红色开场');
    assert.equal(branch.floors.length, 1);
    assert.equal(branch.members[0].phoneCutoff, 100);
    assert.equal(app.prompt.selected(story.floors[0]).text, '蓝色开场');
    assert.doesNotMatch(JSON.stringify(branch), /后来的消息/);
    assert.ok(await app.store.save(branch));
});
