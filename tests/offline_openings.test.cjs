const { test } = require('node:test');
const assert = require('node:assert/strict');
const { withStore } = require('./helpers/offline_fixture.cjs');

test('empty or duplicate alternatives retain original indices and expand only supported names', async t => {
    const {app:{prompt}, chat} = await withStore(t,'prompt');
    chat.characterCardSource = { data:{
        first_mes:' ', alternate_greetings:['', '{{char}} / {{user}}', '{{char}} / {{user}}'],
        group_only_greetings:['只在群聊'], scenario:'山顶', personality:'安静'
    }};
    const rows = prompt.openings(chat);
    assert.deepEqual(Array.from(rows,r => r.key),['alt2','alt3','group1']);
    assert.deepEqual(Array.from(prompt.greetings(chat)),['晴 / 我','晴 / 我']);
    assert.deepEqual(Array.from(prompt.greetings(chat,true)),['只在群聊']);
    assert.equal(prompt.openingText('{{ GROUP }} {{charIfNotGroup}} {{scenario}} {{personality}} {{custom}}',chat,[chat,{realName:'雨'}]),
        '晴、雨 晴、雨 山顶 安静 {{custom}}');
    chat.offlineOpenings = { first_mes:'本地开场' };
    assert.equal(prompt.greetings(chat,true)[0],'本地开场');
    assert.equal(chat.characterCardSource.data.first_mes,' ');
});

test('opening versions round-trip, follow the chosen version only, and stay out of phone references until enabled', async t => {
    const {app,story,chat,member} = await withStore(t,'prompt','continuity','floors');
    const rows = ['第一句','第二句'].map((text,index) => ({type:'alt',key:'alt'+index,index,text}));
    app.prompt.openingFloor(story,chat,rows,'alt1');
    member.shareOpenings = false;
    app.binding.link(member,chat,true);
    const saved = await app.store.save(story);
    const copy = await app.store.load(saved.id);
    const who = copy.members[0];
    assert.equal(app.continuity.storyItems(copy,who).length,0);
    assert.equal(app.continuity.fromStory(copy,who,chat).text,'');
    assert.deepEqual(Array.from(app.prompt.compile(copy,who.id).messages.filter(m => m.role === 'assistant'),m => m.content),['第二句']);
    who.shareOpenings = true;
    assert.deepEqual(Array.from(app.continuity.storyItems(copy,who),r=>r.text),['第二句']);
    copy.floors[0].selected = 0;
    assert.deepEqual(Array.from(app.continuity.storyItems(copy,who),r=>r.text),['第一句']);
    const branch = app.floors.fork(copy,0);
    assert.equal(branch.members[0].shareOpenings,false);
    assert.equal(branch.members[0].linked,false);
    copy.floors[0].hidden = true;
    assert.equal(app.continuity.storyItems(copy,who).length,0);
});

test('empty, invalid, and hand-written narrator openings have distinct outcomes', async t => {
    const {app,story,chat} = await withStore(t,'prompt');
    app.prompt.openingFloor(story,chat,[],'empty');
    assert.equal(story.floors.length,0);
    assert.throws(()=>app.prompt.openingFloor(story,chat,[],'manual'),/开场白/);
    const second = app.binding.create({...chat,id:'other'});
    story.members.push(second);
    app.prompt.openingFloor(story,chat,[{key:'manual',type:'manual',text:'远处响起钟声。'}],'manual',true);
    const v = app.prompt.selected(story.floors[0]);
    assert.equal(v.role,'narrator');
    assert.equal(v.author,'narrator');
    assert.deepEqual(Array.from(v.audience),[chat.id,second.id]);
    await app.store.save(story);
});
