const {test} = require('node:test');
const assert = require('node:assert/strict');
const {withStore,load} = require('./helpers/offline_fixture.cjs');

test('Prompt Manager bundle, full preset, supported fields and private connection isolation',async t=>{
    const {app,story} = await withStore(t,'prompt');
    const {preset} = app;
    const file = {version:1,type:'character',data:{
        prompts:[{identifier:'extra',name:'季节',role:'user',content:'秋',injection_position:1,
            injection_trigger:['normal'],injection_depth:3,injection_order:0,forbid_overrides:true},
            {identifier:'main',content:'改写'}],
        prompt_order:[{identifier:'main',enabled:false},{identifier:'extra',enabled:true},{identifier:'chatHistory',enabled:false}]
    }};
    const {next,ignored}=preset.mergeBundle(preset.builtin,file);
    assert.equal(ignored,1);
    assert.equal(next.entries[0].enabled,true);
    assert.equal(next.entries[0].content,preset.builtin.entries[0].content);
    assert.equal(next.entries.find(e=>e.key==='chatHistory').enabled,true);
    assert.equal(next.entries[1].key,'extra');
    assert.equal(next.entries[1].enabled,true);
    const inverted=structuredClone(file);
    inverted.data.prompt_order.reverse();
    const merged=preset.mergeBundle(preset.builtin,inverted).next;
    assert.deepEqual(Array.from(merged.entries.filter(e=>e.key!=='extra'),e=>e.key),
        Array.from(preset.builtin.entries,e=>e.key));
    assert.equal(preset.builtin.entries.length,9);
    const bundle=preset.exportPreset(next,true);
    assert.equal(bundle.data.prompts.length,1);
    assert.equal(preset.mergeBundle(next,bundle).conflicts.length,1);
    next.params.temperature=0;
    next.params.seed='PROTECTED';
    next.templates={wi_format:'abc {0}',credential:'PROTECTED'};
    next.url='PROTECTED';
    const json=JSON.stringify(preset.exportPreset(next));
    assert.doesNotMatch(json,/PROTECTED/);
    const again=preset.parse(json);
    assert.equal(again.params.temperature,0);
    assert.equal(again.templates.wi_format,'abc {0}');
    assert.deepEqual(structuredClone(again.entries[1]),structuredClone(next.entries[1]));
    assert.equal(again.entries.length,next.entries.length);
    story.presetEdit=next;
    await app.store.save(story);
    assert.throws(()=>preset.mergeBundle(next,{...file,version:2}));
    const duplicate=structuredClone(file);
    duplicate.data.prompt_order.push({identifier:'extra',enabled:false});
    assert.throws(()=>preset.mergeBundle(next,duplicate),/重复排序/);
    assert.equal(preset.dependencies({first_mes:'<UpdateVariable>',extensions:{tavern_helper:true},character_book:{entries:[{extensions:{sticky:2}}]}}).length,3);
});

test('Local display rules cannot affect book hits, request body or history, including after a reorder',async t=>{
    const {app,member,story} = await withStore(t,'prompt','request','generation','regex');
    const v=app.prompt.version(story,'user','蓝伞');
    story.floors.push(app.prompt.floor(v));
    story.books=app.world.parse({entries:[{key:['蓝伞'],content:'雨天'}]}).books;
    story.settings.tavern=true;
    story.settings.promptRegex=true;
    const compile=async()=>{
        const input=app.prompt.input(story,member.id);
        await app.regex.transform(input);
        const plan=app.preset.compile(input);
        return JSON.stringify([app.request.prepare(app.request.config(app.binding.findChat(member)),plan).requestBody,plan.books]);
    };
    const before=await compile();
    const raw={scriptName:'换色',placement:[1,2],findRegex:'蓝伞',replaceString:'红伞'};
    const {accepted,skipped}=app.regex.displayImport([raw,{...raw,placement:[1,5]},
        {...raw,promptOnly:true,markdownOnly:true},{...raw,placement:[6]},{...raw,scriptName:'另一条'}]);
    assert.equal(skipped,3);
    assert.equal(accepted.length,2);
    story.displayRules=accepted;
    story.settings.inlineStream=story.settings.richFloors=true;
    const key='local:'+accepted[0].id;
    assert.equal(app.regex.rules(story).find(r=>r.key===key).enabled,false);
    story.regexEnabled={[key]:true};
    story.displayRules.reverse();
    assert.equal(app.regex.rules(story).find(r=>r.key===key).name,'换色');
    assert.equal(app.regex.rules(story).find(r=>r.key===key).enabled,true);
    assert.equal(await compile(),before);
    assert.equal(v.text,'蓝伞');
    const saved=await app.store.save(story);
    saved.displayRules[0].promptOnly=true;
    assert.throws(()=>app.store.validateStory(saved));
});

test('Story handoff retains Markdown and display rules, imported shortcuts become drafts, restart clears the original timeline',async t=>{
    const {app,member,story,c}=await withStore(t,'prompt','regex','portable','floors');
    load(c,'backup_integrity');
    const v=app.prompt.version(story,'assistant','原档',member.id,{greeting:true,anchor:'昨日'});
    story.floors.push(app.prompt.floor(v));
    story.quickReplies=['原快捷短语'];
    story.quickActions=[{mode:'send',label:'你好',content:'早安'},{mode:'regen',label:'再试一次',content:''}];
    story.settings.richFloors=true;
    story.displayRules=app.regex.displayImport({scriptName:'颜色',findRegex:'蓝',replaceString:'紫',placement:[2]}).accepted;
    const saved=await app.store.save(story);
    const restored=await app.portable.read(JSON.stringify(await app.portable.snapshot(saved)));
    assert.equal(restored.settings.richFloors,true);
    assert.equal(restored.displayRules.length,1);
    assert.equal(restored.quickReplies[0],'原快捷短语');
    assert.ok(restored.quickActions.every(a=>a.mode==='draft' && a.content));
    const fresh=await app.store.save(app.floors.fork(saved,-1,null,-1,'rewrite'));
    assert.equal(fresh.floors.length,0);
    assert.equal(fresh.timeAnchor,'');
    assert.equal(fresh.branchFrom.floorId,story.floors[0].id);
    const original=await app.store.load(saved.id);
    assert.equal(original.quickActions[0].mode,'send');
    assert.equal(original.floors.length,1);
    original.quickActions[0].mode='unknown';
    assert.throws(()=>app.store.validateStory(original));
});
