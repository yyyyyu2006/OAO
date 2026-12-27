const { test } = require('node:test');
const assert = require('node:assert/strict');
const { withStore,load } = require('./helpers/offline_fixture.cjs');

async function start(t) {
    const f = await withStore(t,'prompt','request','continuity','review','floors');
    const {chat,app,member,story,c}=f;
    app.binding.link(member,chat,true);
    const add=(text,props={})=>{
        const v=app.prompt.version(story,'assistant',text,member.id,{time:c.Date.now()+story.floors.length,...props});
        story.floors.push(app.prompt.floor(v));
        return v.id;
    };
    const fill=()=>{
        for(let i=0;i<12;i++) add('与伞无关的第'+i+'句话。');
        chat.history=Array.from({length:15},(_,i)=>({id:'new'+i,role:'user',content:'无关话题',timestamp:c.Date.now()+5000+i}));
    };
    return {...f,add,fill};
}

test('M21–23: explicit confirmation, latest event, history, bookmark permission and deduplication',async t=>{
    const {app,story,member,chat,add,fill,c,requests}=await start(t);
    const borrowed=add('晴把蓝伞借给了我。');
    const returned=add('把蓝伞还给了晴。');
    const proposal={title:'蓝伞',phase:'open',text:'借出了蓝伞',sources:[borrowed]};
    const first=app.review.confirm(story,member,proposal);
    assert.equal(app.review.confirm(story,member,proposal).id,first.id);
    const final=app.review.confirm(story,member,{title:'蓝伞',phase:'done',text:'蓝伞已经归还',sources:[returned]});
    assert.equal(story.reviews.length,2);
    fill();
    const query=(q,occupied='')=>{
        chat.history.at(-1).content=q;
        return app.continuity.fromStory(story,member,chat,occupied).text;
    };
    assert.doesNotMatch(query('无关话题'),/蓝伞/);
    const now=query('现在蓝伞在哪里？');
    assert.match(now,/已经归还/);
    assert.doesNotMatch(now,/借出了蓝伞|与伞无关/);
    assert.match(query('那次蓝伞是怎么回事？'),/借出了蓝伞.*已经归还/s);
    assert.doesNotMatch(query('现在蓝伞在哪里？','【现有备忘录】蓝伞已经归还'),/已经归还/);
    final.favorite=false;
    assert.doesNotMatch(query('现在蓝伞在哪里？'),/已经归还/);
    final.favorite=true;
    final.allowed=false;
    assert.doesNotMatch(query('现在蓝伞在哪里？'),/已经归还/);
    final.allowed=true;
    chat.memoryJournals.push({id:'old',title:'同件事',content:'蓝伞已经归还',isFavorited:true});
    const original=JSON.stringify(chat.memoryJournals);
    let row=await app.store.save(story);
    await c.getAiReply('c','private');
    const request=JSON.stringify(requests.at(-1));
    assert.equal(request.split('蓝伞已经归还').length,2);
    assert.equal(JSON.stringify(chat.memoryJournals),original);
    row.floors[1].hidden=true;
    row=await app.store.save(row);
    assert.equal(row.reviews[1].invalidated,true);
    assert.ok(!row.reviews[0].invalidated);
    row.floors[1].hidden=false;
    row=await app.store.save(row);
    assert.equal(app.review.status(row,row.members[0],row.reviews[1]),'原句已失效');
    app.review.confirm(row,row.members[0],{...final,id:final.id,text:'归还了蓝伞'});
    assert.equal(app.review.status(row,row.members[0],row.reviews[1]),'');
    row.reviews[1].revoked=true;
    assert.equal(app.review.status(row,row.members[0],row.reviews[1]),'已撤销');
    await app.store.remove(row);
    assert.equal(await app.continuity.capture(chat),null);
});

test('M08 M14: a later question can recall a relevant recent floor without reviving every unrelated line',async t=>{
    const {app,story,member,chat,add,fill}=await start(t);
    add('很久前的银项链。');
    fill();
    add('晴在车站把绿色书签交给了我。');
    add('门口有两只小狗。');
    chat.history.at(-1).content='绿色书签呢？';
    const read=()=>app.continuity.fromStory(story,member,chat).text;
    assert.match(read(),/绿色书签/);
    assert.doesNotMatch(read(),/小狗|与伞无关/);
    chat.history.at(-1).content='银项链呢？';
    assert.equal(read(),'');
});

test('M16 M22: a privacy change applies to both review titles and corrected text, including already approved entries',async t=>{
    const {app,story,member,chat,add,fill,c,requests} = await start(t);
    const source = add('一起去了那家书店。');
    const input = {title:'城北旧书店',text:'那次见面在北街九号。',sources:[source]};
    const approved = app.review.confirm(story,member,input);
    fill();
    chat.history.at(-1).content='还记得那家书店吗？';
    await app.store.save(story);
    assert.match(app.continuity.fromStory(story,member,chat).text,/北街九号/);
    for (const topic of ['北街九号','城北旧书店']) {
        chat.characterMemos = {settings:{excludedTopics:[topic]}};
        assert.match(app.review.status(story,member,approved),/隐私/);
        assert.throws(()=>app.review.confirm(story,member,input),/可分享/);
        await c.getAiReply(chat.id,'private');
        assert.doesNotMatch(JSON.stringify(requests.at(-1)),/北街九号|城北旧书店/);
    }
    assert.equal(requests.length,2);
    assert.equal(story.reviews[0].text,input.text);
});

test('P10 M19: regenerating excludes the replaced version from summaries and acknowledgement hints', async t => {
    const {app,story,chat,member,c,add,database} = await start(t);
    load(c, 'offline_generation');
    story.settings.context = 2048;
    story.timeAnchor = '周六傍晚';
    add('很久以前的风景。'.repeat(230));
    story.floors.push(app.prompt.floor(app.prompt.version(story,'user','那把蓝伞呢？')));
    const last = add('把蓝伞给了你。「到了告诉我。」');
    app.review.confirm(story,member,{title:'蓝伞',text:'蓝伞借给玩家',sources:[last]});
    chat.history = [{id:'home',role:'user',timestamp:c.Date.now()+5000,content:'到啦'}];
    await database.characters.put(chat);
    assert.match(app.continuity.fromPhone(story,member,chat).text,/已回应/);
    const source = story.floors.at(-1).id;
    story.timeAnchor = '下周一';
    app.generation.begin(story,'',{mode:'regen',source,speakers:[member.id]});
    const preview = app.generation.build(story).packet.requestBody;
    const body = JSON.stringify(preview);
    assert.match(body,/那把蓝伞呢/);
    assert.match(body,/到啦/);
    assert.doesNotMatch(body,/蓝伞借给玩家|到了告诉我|已回应/);
    c.fetch = async (_,init) => {
        assert.equal(init.body,body);
        return Response.json({choices:[{message:{content:'伞还在书店。'}}]});
    };
    const result = await app.generation.run(await app.store.save(story),{});
    assert.equal(result.pending,undefined);
    assert.equal(app.prompt.selected(result.floors.at(-1)).anchor,'周六傍晚');
    assert.equal(result.reviews[0].invalidated,true);
    assert.equal(result.timeAnchor,'下周一');
});

test('M12 M17: a second window excluding a topic invalidates stale sharing and summary requests', async t => {
    const {app,story,chat,member,c,add,database,requests} = await start(t);
    const id = add('晴把银杏书签放在窗边。');
    const saved = await app.store.save(story);
    const restricted = {settings:{excludedTopics:['银杏书签']}};
    const pending = await app.continuity.capture(chat);
    assert.ok(pending);
    await database.characters.put({...chat, characterMemos:restricted});
    await c.getAiReply(chat.id,'private');
    assert.equal(requests.length,1);
    assert.doesNotMatch(JSON.stringify(requests[0]),/银杏书签/);
    await assert.rejects(app.review.summarize(saved,member,[id]), /隐私|来源/);
    assert.equal(requests.length,1);
    chat.characterMemos = restricted;
    assert.equal(app.continuity.current(pending),false);
    assert.equal(app.continuity.fromStory(saved,member,chat).text,'');
});

test('M23: contradiction, summary model failure, stale source and correction retain originals',async t=>{
    const {app,story,member,add,c}=await start(t);
    const id=add('我快到了。');
    const hidden=add('暗号秘密', {audience:[]});
    assert.throws(()=>app.review.evidence(story,member,[hidden]),/来源/);
    const saved=await app.store.save(story);
    c.fetch=async ()=>new Response('',{status:503});
    await assert.rejects(app.review.summarize(saved,member,[id]),/503/);
    assert.equal(saved.reviews.length,0);
    let modelCalls = 0;
    c.fetch=async (url,init)=>{
        modelCalls++;
        assert.match(init.body,/快到了/);
        assert.doesNotMatch(init.body,/暗号|历史消息|世界书|人物设定/);
        return Response.json({choices:[{message:{content:'我已到家'}}]});
    };
    const text=await app.review.summarize(saved,member,[id]);
    assert.equal(text,'我已到家');
    assert.equal(saved.reviews.length,0);
    assert.throws(()=>app.review.confirm(saved,member,{sources:[id],text}),/核对到达/);
    app.review.confirm(saved,member,{sources:[id],text:'说自己快到了'});
    assert.equal(saved.reviews.length,1);
    const next=await app.store.save(saved);
    await assert.rejects(app.review.summarize(saved,member,[id]),/档案已更新/);
    assert.equal(modelCalls,1,'a stale selection never leaves the device');
    app.floors.revise(next.floors[0],'还在路上');
    const updated=await app.store.save(next);
    assert.equal(updated.reviews[0].invalidated,true);
    assert.equal(updated.floors[0].versions[0].text,'我快到了。');
});

test('M07 M09 M10 M14: actual response, planned arrival, remote state, explicit time and revocation',async t=>{
    const {app,story,member,add,chat,c}=await start(t);
    story.timeAnchor='周六傍晚';
    add('「到了告诉我。」');
    member.contact='together';
    chat.environmentProfile={remoteEnabled:true};
    assert.equal(app.continuity.together(member,chat),false);
    member.remoteConfirmed=true;
    assert.equal(app.continuity.together(member,chat),true);
    const player={role:'user',content:'快到了',id:'arrival',timestamp:c.Date.now()+10};
    chat.history=[player];
    const phone=()=>app.continuity.fromPhone(story,member,chat).text;
    assert.doesNotMatch(phone(),/已回应/);
    player.content='到啦';
    assert.match(phone(),/已回应报平安/);
    player.isWithdrawn=true;
    assert.doesNotMatch(phone(),/已回应/);
    member.contact='apart';
    const contact=()=>app.continuity.fromStory(story,member,chat);
    assert.match(contact().journal.title,/已分别/);
    assert.match(contact().text,/周六傍晚/);
    member.contact='past';
    assert.match(contact().journal.title,/回忆/);
    member.omitVersions=[story.floors[0].versions[0].id];
    assert.equal(contact().text,'');
});

test('M15: online limit only sheds local references, diagnostics state the reason',async t=>{
    const {app,story,chat,add,c,requests}=await start(t);
    c.localStorage={getItem:()=>null,setItem(){}};
    load(c,'request_memory_diagnostics');
    c.UvURequestDiagnostics.setEnabled(true);
    add('橘色的风筝');
    story.settings.phoneLimit=1024;
    await app.store.save(story);
    await c.getAiReply('c','private');
    assert.doesNotMatch(JSON.stringify(requests.at(-1)),/橘色的风筝/);
    assert.match(JSON.stringify(requests.at(-1)),/人物设定.*周六见.*最新消息/);
    const report=c.UvURequestDiagnostics.get(chat,'private');
    assert.match(report.blocks.find(b=>b.kind==='offline').reason,/预算不足/);
});
