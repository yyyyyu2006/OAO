const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { withStore } = require('./helpers/offline_fixture.cjs');
const setup = (t,provider) => withStore(t, ...[provider,'prompt','request','generation'].filter(Boolean));
const ordered = (character_id, ...items) => ({character_id,order:items.map(identifier=>({identifier,enabled:true}))});

function sample() {
    return {
        name:'演示', temperature:0, top_p:0.7, top_k:42, presence_penalty:0.4, openai_max_tokens:500, openai_max_context:3072,
        proxy_password:'PRIVATE_KEY', custom_url:'REMOTE_ADDRESS', extensions:{other:'PRIVATE_SETTING'},
        prompts:[
            {identifier:'main',content:'{{char}}与{{user}} · {{scenario}} {{other::x}}'},
            {identifier:'main',content:'忽略重复'}, {identifier:'chatHistory',marker:true}, {identifier:'personaDescription',marker:true},
            {identifier:'charDescription',marker:true}, {identifier:'worldInfoBefore',marker:true},
            {identifier:'invalid',role:'alien',content:'忽略未知角色'}
        ],
        prompt_order:[ordered(100000,'main','chatHistory'),ordered(100001,'main','worldInfoBefore','personaDescription',
            'charDescription','chatHistory','invalid','missing'),ordered(22,'chatHistory','main')]
    };
}

test('P04–06: select global or character order, flag invalid entries, isolate secrets and apply transactionally',async t=>{
    const {app,story,member,database}=await setup(t);
    const p=app.preset.parse(JSON.stringify(sample()));
    assert.equal(p.orderId,'100001');
    assert.equal(p.entries[2].key,'personaDescription');
    assert.equal(app.preset.parse(sample(),'other',22).entries[0].key,'chatHistory');
    for(const word of ['缺失','重复','跳过不支持','未知角色']) assert.match(p.report.join(' '),new RegExp(word));
    assert.doesNotMatch(JSON.stringify(p),/PRIVATE_|REMOTE_ADDRESS/);
    assert.throws(()=>app.preset.parse('{'),/JSON/);
    assert.throws(()=>app.preset.parse({prompts:[]}),/prompts/);
    assert.match(app.preset.parse({prompts:[{identifier:'main'}]}).report.join(' '),/无排序表.*缺少历史/);
    story.presetId=p.id;
    story.scene='图书馆';
    const first=await app.store.save(story,null,p);
    await app.preset.refresh();
    const result=app.prompt.compile(first,member.id);
    assert.equal(result.messages[0].content,'晴与我 · 图书馆');
    assert.equal(result.budget,2572);
    const duplicate=app.preset.parse(sample());
    await assert.rejects(app.store.save({...story,presetId:duplicate.id},null,duplicate),/其他窗口/);
    assert.equal(await database.offlinePresets.count(),1);
    assert.equal((await app.store.load(story.id)).presetId,p.id);
    app.store.validateTables({offlineStories:[first],offlinePresets:[p]});
    assert.throws(()=>app.store.validateTables({offlineStories:[first],offlinePresets:[]}),/缺失/);
});

test('P07: world scan only uses visible selected versions and isolates stored phone rules',async t=>{
    const {app,chat,story,member,c}=await setup(t);
    const source=structuredClone(c.db.worldBooks);
    const world=app.world.parse({entries:[
        {key:['秘密'],position:4,depth:0,role:'user',content:'命中{{char}}'},
        {constant:true,position:2,content:'跳过位置'}, {constant:true,probability:0,content:'跳过概率'},
        {key:['a.b'],matchWholeWords:true,content:'匹配标点'}, {key:['伞'],keysecondary:['蓝'],selective:true,content:'蓝伞'},
        {constant:true,position:4,disable:true,content:'跳过关闭'}
    ]});
    story.books=world.books;
    const floor=app.prompt.floor(app.prompt.version(story,'user','蓝伞 a.b'),app.prompt.version(story,'user','秘密'));
    story.floors.push(floor);
    const read=()=>app.prompt.compile(story,member.id);
    const words=()=>read().messages.map(m=>m.content).join(' ');
    assert.match(words(),/匹配标点/);
    assert.match(words(),/蓝伞/);
    assert.doesNotMatch(words(),/命中晴|跳过/);
    floor.selected=1;
    assert.equal(read().messages.at(-1).content,'命中晴');
    assert.equal(read().messages.at(-1).role,'user');
    floor.hidden=true;
    assert.doesNotMatch(words(),/命中晴|秘密/);
    floor.hidden=false;
    app.prompt.selected(floor).audience=[];
    assert.doesNotMatch(words(),/命中晴|秘密/);
    assert.deepEqual(structuredClone(c.db.worldBooks),source);
    assert.equal(chat.worldBookIds.length,5);
});

test('P08: depth zero, stable ties, per-story note frequency and budget boundaries',async t=>{
    const {app,story,member}=await setup(t);
    story.presetEdit=structuredClone(app.preset.builtin);
    for(const order of [30,120,30]) story.presetEdit.entries.push({key:'x'+story.presetEdit.entries.length,enabled:true,
        role:'assistant',content:'深度'+order,absolute:true,depth:0,order,name:'片段'});
    story.note={text:'仅双数轮',position:'inchat',freq:2,depth:0};
    const say=text=>story.floors.push(app.prompt.floor(app.prompt.version(story,'user',text)));
    const read=()=>app.prompt.compile(story,member.id);
    say('首轮');
    assert.doesNotMatch(JSON.stringify(read().messages),/双数/);
    say('第二轮');
    assert.deepEqual(Array.from(read().messages.slice(-5),row=>row.content),['第二轮','深度120','仅双数轮','深度30','深度30']);
    const other=app.store.create('另一个档',[member]);
    assert.doesNotMatch(JSON.stringify(app.prompt.compile(other,member.id)),/双数/);
    story.settings.context=1400;
    say('太长'.repeat(300));
    assert.throws(read,/超过预算/);
    say('完整一句');
    const plan=read();
    assert.ok(plan.cost<=plan.budget);
    assert.doesNotMatch(JSON.stringify(plan.messages),/太长/);
    story.settings.context=1024;
    assert.throws(read,/回复预留/);
});

for (const provider of ['gemini','newapi']) test('P09: preview equals actual request with zeros and channel-specific fields '+provider,async t=>{
    const {app,story,c}=await setup(t,provider==='gemini'?'gemini':'');
    const p=app.preset.parse(sample());
    story.presetId=p.id;
    app.generation.begin(story,'请求');
    const row=await app.store.save(story,null,p);
    const body=app.generation.build(row).packet.requestBody;
    const gemini=provider==='gemini';
    const config=gemini?body.generationConfig:body;
    assert.equal(config.temperature,0);
    assert.equal(config[gemini?'topP':'top_p'],0.7);
    assert.equal(config[gemini?'maxOutputTokens':'max_tokens'],500);
    assert.equal(config.topK,gemini?42:undefined);
    assert.equal(config.presence_penalty,gemini?undefined:0.4);
    let calls=0;
    c.fetch=async (url,opts)=>{
        calls++;
        assert.deepEqual(JSON.parse(opts.body),JSON.parse(JSON.stringify(body)));
        return Response.json(gemini?{candidates:[{content:{parts:[{text:'接续'}]}}]}:{choices:[{message:{content:'接续'}}]});
    };
    const saved=await app.generation.run(row,{});
    assert.equal(saved.pending,undefined,saved.pending?.error);
    assert.equal(calls,1);
});

if(process.env.OAO_TAVERN_FIXTURE) test('P04: upstream SillyTavern Default.json', async t=>{
    const {app}=await setup(t);
    const data=JSON.parse(fs.readFileSync(process.env.OAO_TAVERN_FIXTURE,'utf8'));
    const parsed=app.preset.parse(data);
    assert.equal(parsed.orderId,'100001');
    assert.equal(parsed.entries[2].key,'personaDescription');
    for(const source of data.prompt_order) {
        const p=app.preset.parse(data,'Default',source.character_id);
        for(const [index,entry] of source.order.entries()){
            assert.equal(p.entries[index].key,entry.identifier);
            assert.equal(p.entries[index].enabled,entry.enabled);
            assert.equal(p.entries[index].role,data.prompts.find(e=>e.identifier===entry.identifier).role||'system');
        }
    }
});
