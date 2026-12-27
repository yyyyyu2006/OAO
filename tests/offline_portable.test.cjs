const { test } = require('node:test');
const assert = require('node:assert/strict');
const { withStore, load } = require('./helpers/offline_fixture.cjs');

async function sample(t) {
    const f = await withStore(t,'prompt','continuity','review','group','request','generation','portable');
    const { app, chat, member, story, c } = f;
    load(c,'backup_integrity');
    c.db.apiSettings.key = 'test-credential-only';
    story.note.text = '作者自己的注释';
    story.settings.route = 'preset:private';
    story.theme.themeId = 'night';
    story.draft = '草稿';
    app.binding.link(member,chat,true);
    member.calls = true;
    member.contact = 'together';
    const v = (text, props = {}) => app.prompt.version(story,'assistant',text,member.id,props);
    const blue = v('蓝伞归还。<status>状态栏</status>');
    const first = app.prompt.floor(blue,v('未选红伞'));
    story.floors.push(first, {...app.prompt.floor(v('隐藏楼层')),hidden:true},
        app.prompt.floor(v('私人耳语',{private:true})),app.prompt.floor(v('心声内容')));
    app.review.confirm(story,member,{title:'物品',text:'蓝伞已归还。',sources:[blue.id],phase:'done'});
    const preset = app.preset.parse({name:'书店',prompts:[{identifier:'main',content:'本档文本'}]});
    story.presetId = preset.id;
    f.saved = await app.store.save(story,null,preset);
    return f;
}

test('single-story handoff: public text, separate local backup, provenance, no ambient phone access or duplicate facts',async t=>{
    const { app, saved, chat, database } = await sample(t);
    const { portable, store } = app;
    const plain = portable.transcript(saved);
    assert.equal(plain,'晴：蓝伞归还。');
    const before = JSON.stringify(saved);
    const exported = JSON.stringify(await portable.snapshot(saved));
    assert.equal(JSON.stringify(saved),before);
    assert.match(exported,/未选红伞/);
    assert.match(exported,/私人耳语/);
    assert.match(exported,/作者自己的注释/);
    assert.doesNotMatch(exported,/test-credential-only|preset:private|最新消息|历史消息/);
    const row = await portable.read(exported);
    assert.ok((await portable.restore(row)).duplicate);
    assert.equal((await store.linked(chat)).id,saved.id);
    await store.remove(saved);
    await database.offlinePresets.clear();
    await app.preset.refresh();
    const imported = await portable.restore(row);
    assert.equal(imported.duplicate,false);
    const copy = imported.story;
    assert.equal(copy.members[0].linked,false);
    assert.equal(copy.members[0].calls,false);
    assert.equal(copy.members[0].contact,'unknown');
    assert.equal(copy.reviews[0].allowed,false);
    assert.equal(copy.draft,'草稿');
    assert.equal(copy.theme.themeId,'night');
    assert.equal(copy.floors[0].versions.length,2);
    assert.equal(app.preset.active(copy).name,'书店');
    assert.equal(await store.linked(chat), null);
    assert.equal((await portable.restore(row)).duplicate,true);
    assert.equal((await store.list()).length,1);
    await assert.rejects(portable.restore({...row,stamp:'conflict'}),/另一版本/);
    assert.equal((await store.load(saved.id)).stamp,copy.stamp);
    assert.equal((await database.offlinePresets.count()),0);
});

test('malformed files, markup, foreign identities and pending jobs are checked before replacing any tables',async t=>{
    const { app:{portable,store}, saved, database, c } = await sample(t);
    const file = await portable.snapshot(saved);
    await assert.rejects(portable.read('{'),/JSON/);
    await assert.rejects(portable.read(JSON.stringify({modules:{}})),/单档/);
    file.story.title = 'damaged';
    await assert.rejects(portable.read(JSON.stringify(file)),/校验/);
    for(const change of [
        r=>{r.pending={id:'job',mode:'reply',speakers:['other'],index:0};},
        r=>{r.members[0].excerpts=true;},
        r=>{r.floors[0].versions[1].audience=['other'];},
        r=>{r.floors[0].versions[1].id=r.floors[1].versions[0].id;},
        r=>{r.reviews[0].member='other';},
        r=>{r.presetEdit.entries[0].role='unknown';},
        r=>{r.books=[{id:'one',content:'a',keys:[false],secondary:[]}];},
        r=>{r.settings.model=123;},
        r=>{r.targets=['another'];}
    ]){
        const bad=structuredClone(file);
        change(bad.story);
        bad.integrity=await c.UvUBackupIntegrity.create({story:bad.story});
        await assert.rejects(portable.read(JSON.stringify(bad)),/线下剧情/);
    }
    assert.equal((await database.offlineStories.count()),1);
    assert.equal((await store.load(saved.id)).stamp,saved.stamp);
});

test('a story about payments and appointments never executes phone actions or writes into other apps', async t => {
    const { app, c, saved, database } = await sample(t);
    saved.settings.route = 'inherit';
    const content='[晴的转账：200元] [发动态：书店开业] [添加日程：明晚见]';
    let calls=0;
    c.fetch=async()=>{calls++;return new Response(JSON.stringify({choices:[{message:{content}}]}));};
    const actions=[];
    for(const name of ['handleAiReplyContent','saveData','postMoment','addCalendarEntry','processTransfer']) {
        c[name]=()=>actions.push(name);
    }
    const tables = database.tables.filter(t=>!t.name.startsWith('offline'));
    const state=async()=>JSON.stringify([c.db,await Promise.all(tables.map(t=>t.toArray()))]);
    const before=await state();
    app.generation.begin(saved,'你要去哪里？');
    const row=await app.generation.run(await app.store.save(saved),{});
    assert.equal(row.pending?.error,undefined);
    assert.equal(calls,1);
    assert.equal(app.prompt.selected(row.floors.at(-1)).text,content);
    assert.deepEqual(actions,[]);
    assert.equal(await state(),before);
    assert.doesNotMatch(app.continuity.fromStory(row,row.members[0],c.db.characters[0]).text,/转账|书店开业|添加日程/);
});
