const test = require('node:test');
const assert = require('node:assert/strict');
const {withStore} = require('./helpers/offline_fixture.cjs');
async function scene(t, extra = []) {
    const f = await withStore(t,'prompt','group','request','generation','floors');
    const {story,chat,app,member} = f;
    chat.worldBookIds = [];
    chat.characterCardSource = {data:{
        system_prompt:'覆盖 {{original}}',post_history_instructions:'结束 {{original}}',
        first_mes:'初见',alternate_greetings:['','雨中的{{char}}'],
        mes_example:'<START>\n{{user}}: 在吗？\n{{char}}: 在。\n<START>\n{{char}}: 第二段',
        extensions:{depth_prompt:{prompt:'角色注释 {{user}}',depth:0,role:'user'}}
    }};
    story.settings = {tavern:true,cardMain:true,cardPost:true,keepTrace:true};
    story.presetEdit = app.preset.parse({name:'演示',new_chat_prompt:'开局',new_group_chat_prompt:'群组 {{group}}',
        new_example_chat_prompt:'示例',continue_nudge_prompt:'接着 {{lastChatMessage}}',impersonation_prompt:'代写 {{user}}',
        prompts:[{identifier:'main',content:'原文 {{char}}'}, {identifier:'dialogueExamples',marker:true},
            ...extra, {identifier:'chatHistory',marker:true},{identifier:'jailbreak',content:'末尾'}]});
    story.presetId = story.presetEdit.id;
    story.floors.push(app.prompt.floor(app.prompt.version(story,'assistant','你好',member.id,{greeting:true})));
    return {...f, read:(mode='reply')=>app.prompt.compile(story,member.id,{mode})};
}
const texts = plan => Array.from(plan.messages,m=>m.content);

test('Tavern templates, override controls, original, indexed greetings and named examples', async t=>{
    const {read,story,chat}=await scene(t,[{identifier:'mac',content:'{{greeting}} {{charFirstMessage::2}} {{greeting::6}}'}]);
    const p=read();
    assert.deepEqual(texts(p),['覆盖 原文 晴','示例','在吗？','在。','示例','第二段','初见 雨中的晴','开局','你好','角色注释 我','结束 末尾']);
    assert.deepEqual(Array.from(p.messages.slice(2,4),m=>[m.role,m.name]),[['system','example_user'],['system','example_assistant']]);
    assert.equal(p.messages.at(-2).role,'user');
    assert.deepEqual(texts(read('continue')).slice(-3),['结束 末尾','你好','接着 你好']);
    assert.equal(texts(read('impersonate')).at(-1),'代写 我');
    assert.equal(Object.values(p.breakdown).reduce((a,b)=>a+b,0),p.cost);
    story.presetEdit.entries[0].forbid=true;
    story.settings.cardPost=false;
    assert.equal(texts(read())[0],'原文 晴');
    assert.equal(texts(read()).at(-1),'末尾');
    chat.offlineOpenings={alternate_greetings:['','本档备选']};
    assert.ok(texts(read()).includes('本档备选'));
    story.settings.tavern=false;
    assert.ok(texts(read()).some(x=>x.includes('<START>')));
    assert.doesNotMatch(texts(read()).join(' '),/覆盖|本档备选|角色注释|开局/);
});

test('Tavern trigger and same-depth grouping in final order, legacy retained',async t=>{
    const types=['normal','continue','impersonate','regenerate','swipe'];
    const {read,story,chat}=await scene(t,[
        ...types.map(identifier=>({identifier,content:identifier,injection_trigger:[identifier]})),
        ...['system','user','assistant','user'].map((role,i)=>({identifier:'abs'+i,content:'d'+i,role,injection_position:1,injection_depth:0,injection_order:10}))
    ]);
    delete chat.characterCardSource.data.extensions;
    for(const [i,mode] of ['reply','continue','impersonate','regen','swipe'].entries()){
        const p=read(mode);
        assert.equal(p.trigger,types[i]);
        assert.deepEqual(texts(p).filter(s=>types.includes(s)),[types[i]]);
        const at=texts(p).indexOf('d2');
        assert.deepEqual(texts(p).slice(at,at+3),['d2','d1\nd3','d0']);
    }
    story.settings.tavern=false;
    assert.ok(texts(read('regen')).includes('swipe'));
});
test('Example budget is atomic, protects recent history and reports skipped blocks',async t=>{
    const {read,story,chat}=await scene(t);
    chat.characterCardSource.data.mes_example='<START>\n我: 小段\n晴: 短\n<START>\n我: 不得出现\n晴: '+'长'.repeat(900);
    story.settings.context=1400;
    assert.ok(texts(read()).includes('小段'));
    assert.doesNotMatch(texts(read()).join(''),/不得出现|长/);
    assert.ok(read().trace.some(x=>x.reason?.includes('预算')&&x.name.includes('示例')));
});
test('Swipe and explicit regeneration remove the old reply before scanning, group uses its own template',async t=>{
    const {app,story,chat,c,member}=await scene(t);
    const other={...chat,id:'other',realName:'雨'};
    c.db.characters.push(other);
    story.members.push(app.binding.create(other));
    for(const mode of ['swipe','regen']){
        app.generation.begin(story,'',{mode,source:story.floors[0].id,speakers:[member.id]});
        const saved=await app.store.save(story);
        const {plan}=app.generation.build(saved);
        assert.equal(plan.trigger,mode==='regen'?'regenerate':mode);
        assert.ok(texts(plan).includes('群组 晴, 雨'));
        assert.doesNotMatch(texts(plan).join(''),/你好/);
        Object.assign(story,saved);
        delete story.pending;
    }
});
test('Player books stay on the bound player, compete by priority, track only selected opening hits',async t=>{
    const {story,app,chat,member,read}=await scene(t);
    const before=app.preset.builtin.entries.find(e=>e.key==='worldInfoBefore');
    story.presetEdit.entries.unshift(before);
    chat.characterCardSource.data.character_book={entries:[{keys:['你好'],content:'原卡',insertion_order:300}]};
    const book=app.world.normalize({id:'demo',content:'玩家',rules:{keys:['你好']}});
    story.books=[{...book,owner:app.world.owner(member)}];
    story.settings.bookPriority='player';
    story.settings.worldBudget=6;
    assert.equal(read().messages[0].content,'玩家');
    assert.equal(read().books.find(b=>!b.reason).opening,true);
    story.books[0].owner='other';
    assert.equal(read().messages[0].content,'原卡');
    story.floors[0].versions.push(app.prompt.version(story,'assistant','再见',member.id));
    story.floors[0].selected=1;
    assert.ok(read().books.every(b=>b.reason));
});
test('Actual request summary is optional, bounded and does not contain message text',async t=>{
    const {story,app,c}=await scene(t);
    c.fetch=async()=>Response.json({choices:[{message:{content:'好的'}}],usage:{prompt_tokens:99}});
    for(const enabled of [true,false]){
        story.settings.keepTrace=enabled;
        app.generation.begin(story,'私人语句');
        const row=await app.generation.run(await app.store.save(story),{});
        assert.equal(row.pending,undefined);
        const v=app.prompt.selected(row.floors.at(-1));
        assert.equal(v.requestSummary?.trigger,enabled?'normal':undefined);
        assert.doesNotMatch(JSON.stringify(v.requestSummary||{}),/私人语句|原文|你好/);
        app.floors.revise(row.floors.at(-1),'改');
        assert.equal(app.prompt.selected(row.floors.at(-1)).requestSummary,undefined);
        Object.assign(story,row);
        delete story.pending;
    }
});
