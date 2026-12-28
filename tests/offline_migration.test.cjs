const test = require('node:test');
const assert = require('node:assert/strict');
const {withStore}=require('./helpers/offline_fixture.cjs');

async function fixture(t,names=['晴']) {
    const f=await withStore(t,'prompt','continuity','floors','request','generation','group','portable','jsonl');
    f.c.db.characters=names.map((realName,i)=>({...f.chat,realName,id:'m'+i,myName:'玩家'}));
    await f.database.characters.bulkPut(f.c.db.characters);
    f.story.members=f.c.db.characters.map(f.app.binding.create);
    const version=(text,author='m0',extra={})=>f.app.prompt.version(f.story,author?'assistant':'user',text,author,extra);
    return {...f,version,floor:f.app.prompt.floor};
}

test('checkpoint survives parent deletion and never inherits links or the draft',async t=>{
    const {story,app,version,floor,c}=await fixture(t);
    app.binding.link(story.members[0],c.db.characters[0],true);
    story.draft='未发送';
    story.floors.push(floor(version('起点')),floor(version('后文')));
    const original=await app.store.save(story);
    const copy=await app.store.save(app.floors.fork(original,0,null,0,'checkpoint'));
    assert.equal(copy.branchFrom.kind,'checkpoint');
    assert.equal(copy.branchFrom.floorId,original.floors[0].id);
    assert.equal(copy.members[0].linked,false);
    assert.equal(copy.draft,'');
    assert.equal((await app.store.load(original.id)).draft,'未发送');
    await app.store.remove(original);
    assert.equal((await app.store.load(copy.id)).floors.length,1);
});

test('JSONL public vs transfer, timestamps and selected swipe survive independent import',async t=>{
    const {app,story,version,floor,c}=await fixture(t);
    app.binding.link(story.members[0],c.db.characters[0],true);
    story.draft='草稿';story.settings.model='机密模型';
    story.floors.push({...floor(version('备选','m0',{time:100}),version('私语','m0',{private:true}),
        version('选中<status>状态</status>','m0',{time:300,reasoning:'想法'})),selected:2},
        floor(version('你好','')),floor(version('私密','m0',{audience:[]})),
        {...floor(version('隐藏')),hidden:true});
    const pub=app.jsonl.encode(story,false);
    assert.doesNotMatch(pub.text,/备选|swipes|私语|隐藏|私密|状态|草稿|机密模型|想法/);
    const full=app.jsonl.encode(story,true);
    assert.doesNotMatch(full.text,/私语|隐藏|私密|状态|草稿|机密模型|想法/);
    assert.equal(full.count,2);
    assert.equal(full.alternatives,1);
    const data=app.jsonl.parse('\ufeff'+full.text.replaceAll('\n','\r\n'));
    const row=await app.jsonl.create(data,story.members,'另存');
    const saved=await app.store.save(row);
    assert.notEqual(saved.id,story.id);
    assert.equal(saved.members[0].linked,false);
    assert.equal(saved.floors[0].selected,1);
    assert.deepEqual(saved.floors[0].versions.map(v=>v.time),[100,300]);
    assert.equal(app.prompt.selected(saved.floors[0]).text,'选中');
    assert.equal(app.prompt.selected(saved.floors[1]).role,'user');
});

test('ST metadata, old dates, same names with distinct avatars, failed mapping and changed player',async t=>{
    const {app,story,database}=await fixture(t,['林舟','林舟']);
    const input=[{chat_metadata:{},user_name:'unused',character_name:'unused'},
        {is_system:true,mes:'跳过'}, {name:'玩家',is_user:true,mes:'嗨',send_date:'2024-01-02 @03h 04m 05s 006ms'},
        ...['A','B'].map(id=>({name:'林舟',original_avatar:id+'.png',is_user:false,mes:id,send_date:'2024-03-01T00:00:00Z'}))];
    const data=app.jsonl.parse(input.map(x=>JSON.stringify(x)).join('\n'));
    assert.equal(data.actors.length,2);
    assert.equal(data.skipped,1);
    const [a,b]=story.members;
    await assert.rejects(app.jsonl.create(data,[a],''),/映射|选择/);
    await assert.rejects(app.jsonl.create(data,[a,a],''),/重复|不同/);
    const row=await app.jsonl.create(data,[b,a],'导入');
    assert.equal(row.floors[0].versions[0].time,new Date(2024,0,2,3,4,5,6).getTime());
    assert.equal(row.floors[1].versions[0].author,b.id);
    await database.characters.update(b.id,{myPersona:'另一身份'});
    await assert.rejects(app.jsonl.create(data,[b,a],'导入'),/玩家身份/);
    assert.equal(await database.offlineStories.count(),0);
    assert.throws(()=>app.jsonl.parse('{"chat_metadata":{}}\n{'),/2/);
});

test('natural order prioritizes explicit unique mentions, respects masks and retries, pool cycles',async t=>{
    const {app,story,version,floor}=await fixture(t,['林舟','林舟','阿岚']);
    const [a,b,c]=story.members;
    story.groupMode='natural';
    a.weight=100;b.weight=0;c.weight=0;
    const draw=(input='')=>app.group.schedule({...story},{input}).speakers.join(',');
    assert.equal(draw('林舟，来这里'),'m0');
    assert.equal(draw('林舟·2，阿岚过来'),'m1,m2,m0');
    b.muted=true;c.present=false;
    assert.equal(draw('林舟·2，阿岚过来'),'m0');
    b.muted=false;c.present=true;
    story.floors.push(floor(version('林舟·1，你好。')));
    assert.ok(!draw().includes('m0'));
    story.whisper=b.id;
    assert.equal(draw('阿岚'),'m1');
    delete story.whisper;
    const input='阿岚';
    const expected=draw(input);
    app.generation.begin(story,input);
    assert.equal(story.pending.speakers.join(','),expected);
    app.generation.begin(story,'',{retry:true});
    assert.equal(story.pending.speakers.join(','),expected);
    story.groupMode='pool';
    story.floors.push(floor(version('一')),floor(version('二','m1')));
    assert.equal(draw(),'m2');
});

test('group migration preserves per-floor audience through remapping, including silent members',async t=>{
    const {app,story,floor,version}=await fixture(t,['阿岚','晴','晴']);
    const [a,b,c]=story.members;
    b.muted=true;
    c.present=false;
    story.floors.push(floor(version('同桌吃饭'),version('不同受众','m0',{audience:[a.id]})),
        floor(version('这句是私语','m0',{private:true,audience:[a.id]})),
        floor(version('翻开书页','m1')),floor(version('窗外下雨','narrator',{role:'narrator'})));
    const file=app.jsonl.encode(story,true);
    assert.doesNotMatch(file.text,/私语|不同受众|archiveId|persona/);
    const data=app.jsonl.parse(file.text);
    assert.equal(data.actors.length,3);
    const saved=await app.store.save(await app.jsonl.create(data,[b,c,a],'迁移'));
    assert.equal(saved.members[1].muted,true);
    assert.equal(saved.members[2].present,false);
    assert.equal(saved.floors[2].versions[0].role,'narrator');
    assert.equal(saved.floors[1].versions[0].author,c.id);
    saved.members[2].present=true;
    assert.equal(app.group.scene(saved,a.id,{}).history.length,0);
    assert.equal(app.group.scene(saved,b.id,{}).history.length,3);
    const lines=file.text.split('\n').map(s=>JSON.parse(s));
    lines[1].extra.oao_audience=[99];
    assert.throws(()=>app.jsonl.parse(lines.map(s=>JSON.stringify(s)).join('\n')),/范围/);
});

test('a masked swipe stays out, an edited selected message survives, no script import',async t=>{
    const {app,story}=await fixture(t);
    const lines=[{chat_metadata:{script_injects:{foo:{value:'未授权注入'}}}},
        {name:'晴',is_user:false,mes:'最后编辑',swipes:['原文','隐藏备选'],swipe_id:1,
            swipe_info:[{}, {extra:{is_private:true}}],send_date:'2026-10-08T14:07:22.801Z'},
        {name:'晴',is_user:false,mes:'耳语',extra:{type:'whisper'}}];
    const data=app.jsonl.parse(lines.map(s=>JSON.stringify(s)).join('\n'));
    const row=await app.jsonl.create(data,story.members,'另存');
    assert.equal(app.prompt.selected(row.floors[0]).text,'最后编辑');
    assert.equal(row.floors[0].versions.length,2);
    assert.doesNotMatch(JSON.stringify(row),/隐藏备选|耳语|未授权注入/);
});

test('empty pool restarts without repeating the last speaker, unseen whispers never trigger mentions',async t=>{
    const {story,app,version,floor}=await fixture(t,['阿岚','晴']);
    story.groupMode='pool';
    story.floors.push(floor(version('第一位')),floor(version('第二位','m1')));
    assert.equal(app.group.schedule(story).speakers.join(','),'m0');
    story.groupMode='natural';
    story.members[0].weight=100;
    story.members[1].weight=0;
    story.floors.push(floor(version('晴','',{private:true,audience:['m0']})));
    assert.equal(app.group.schedule(story).speakers.join(','),'m0');
});

test('standard ST turns appended after transfer keep original audiences and new speakers distinct',async t=>{
    const {app,story,floor,version}=await fixture(t,['林舟','阿岚']);
    story.floors.push(floor(version('旧楼','m0',{audience:['m0']})));
    const file=app.jsonl.encode(story,true).text;
    const data=app.jsonl.parse(file+'\n'+JSON.stringify({name:'阿岚',is_user:false,mes:'新楼',original_avatar:'lan.png'}));
    assert.equal(data.actors.length,2);
    const row=await app.jsonl.create(data,story.members,'导回');
    assert.equal(row.floors[1].versions[0].author,'m1');
    assert.equal(app.group.scene(row,'m1',{}).history.length,1);
    assert.throws(()=>app.jsonl.parse(file.split('\n')[1]),/范围/);
});
