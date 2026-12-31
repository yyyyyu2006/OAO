const {test}=require('node:test');
const assert=require('node:assert/strict');
const {withStore,load}=require('./helpers/offline_fixture.cjs');

async function scene(t,provider='newapi') {
    const f=await withStore(t,...(provider==='gemini'?['gemini']:[]),'prompt','request','generation','group','continuity','trials','portable');
    const {app,story,chat}=f;
    chat.worldBookIds=[];
    story.settings.tavern=true;
    story.presetEdit=structuredClone(app.preset.builtin);
    const entry={key:'custom',name:'天气',content:'天气 {{random::晴::雨}} {{roll::2d6+1}} {{pick::甲::乙}} {{isodate}} {{isotime}} {{// 注释}}',
        role:'system',enabled:true,localMacros:true};
    story.presetEdit.entries.push(entry);
    return {...f,entry};
}

test('Opt-in macros, deterministic dry run, disabled compatibility and portable downgrade',async t=>{
    const {app,story,entry,c}=await scene(t);
    const when=new Date(2026,11,31,23,59);
    const value=app.trials.scope(true,when).render(story,entry);
    assert.match(value,/天气 晴 3 [甲乙] 2026-12-31 23:59/);
    assert.doesNotMatch(value,/注释/);
    const other=app.trials.scope(false,when);
    const pick={...entry,content:'{{pick::春::夏::秋::冬}}'};
    assert.equal(other.render(story,pick),app.trials.scope(true).render(story,pick));
    assert.equal(other.render(story,{...entry,key:'main'}),entry.content);
    const imported=app.preset.parse({prompts:[{identifier:'external',system_prompt:true,content:'{{date}}'}]});
    assert.equal(app.preset.pinned(imported.entries[0]),true);
    assert.equal(other.render(story,{...imported.entries[0],localMacros:true}),'{{date}}');
    assert.equal(other.render(story,{...entry,localMacros:false}),entry.content);
    const invalid='{{roll::10000d100}} {{roll::1d0}} {{setvar::x::1}}';
    assert.equal(other.render(story,{...entry,content:invalid}),invalid);
    app.generation.begin(story,'早安');
    const before=JSON.stringify(story);
    const preview=await app.generation.preview(story);
    assert.equal(JSON.stringify(story),before);
    assert.ok(preview.plan.macroSample);
    assert.match(JSON.stringify(preview.packet.requestBody),/天气 晴 3/);
    entry.localMacros=false;
    const inactive=JSON.stringify(app.generation.build(story).packet.requestBody);
    delete entry.localMacros;
    assert.equal(JSON.stringify(app.generation.build(story).packet.requestBody),inactive);
    story.settings.tavern=false;
    const old=JSON.stringify(app.generation.build(story).packet.requestBody);
    entry.localMacros=true;
    assert.equal(JSON.stringify(app.generation.build(story).packet.requestBody),old);
    delete story.pending;
    load(c,'backup_integrity');
    const row=await app.store.save(story);
    const restored=await app.portable.read(JSON.stringify(await app.portable.snapshot(row)));
    assert.equal(restored.presetEdit.entries.at(-1).localMacros,undefined);
    assert.equal(row.presetEdit.entries.at(-1).localMacros,true);
});

test('Imported stories, presets and bundles keep scoped comments inert without losing text',async t=>{
    const {app,story,entry,c}=await scene(t);
    load(c,'backup_integrity');
    entry.content='普通正文{{ // }}不可发送{{ /// }}';
    const row=await app.store.save(story);
    const before=JSON.stringify(row);
    const warnings=[];
    const copy=await app.portable.read(JSON.stringify(await app.portable.snapshot(row)),warnings);
    const preset=app.preset.parse(app.preset.exportPreset(row.presetEdit));
    const bundle=app.preset.mergeBundle(app.preset.builtin,app.preset.exportPreset(row.presetEdit,true));
    for (const p of [copy.presetEdit,preset,bundle.next]) {
        const item=p.entries.find(e=>e.key===entry.key);
        assert.equal(item.localMacros,undefined);
        assert.equal(item.enabled,false);
        assert.equal(item.content,entry.content);
        story.presetEdit=p;
        app.generation.begin(story,'你好');
        assert.doesNotMatch(JSON.stringify(app.generation.build(story).packet.requestBody),/不可发送/);
        delete story.pending;
    }
    for (const notes of [warnings,preset.report,bundle.warnings]) assert.match(notes.join(' '),/多行注释/);
    assert.equal(JSON.stringify(row),before);
});

test('Scoped comments stay out of requests and draws, including on budget fallback',async t=>{
    const {app,story,entry}=await scene(t);
    entry.content='开头{{ // }}\n不发送 {{random::甲::乙}}\n{{ /// }}结尾';
    app.generation.begin(story,'请继续');
    const sample=app.trials.scope(true);
    assert.equal(sample.render(story,entry),'开头结尾');
    const preview=await app.generation.preview(story);
    assert.doesNotMatch(JSON.stringify(preview.packet.requestBody),/不发送/);
    entry.content='{{ // }}不发送{{ /// }}{{random::'+'长'.repeat(2000)+'::短}}';
    story.settings.context=1450;
    assert.throws(()=>app.generation.build(story),/注释/);
    entry.content='正文{{ // }}未结束';
    assert.throws(()=>app.generation.build(story),/注释/);
    entry.localMacros=false;
    assert.match(JSON.stringify(app.generation.build(story).packet.requestBody),/未结束/);
});

test('World books and notes keep the old expander, and a position or budget change falls back',async t=>{
    const {app,story,entry}=await scene(t);
    story.books=app.world.parse({entries:[{key:['雨'],content:'书内{{isodate}}',position:0}]}).books;
    story.note={text:'注释{{isodate}}',freq:1,depth:0,position:'inchat'};
    app.generation.begin(story,'雨');
    const preview=()=>app.generation.build(story);
    const baseline=()=>{
        entry.localMacros=false;
        const result=preview();
        entry.localMacros=true;
        return result;
    };
    const actual=preview();
    assert.deepEqual(actual.plan.books,baseline().plan.books);
    assert.ok(actual.plan.books.some(b=>!b.reason));
    assert.match(JSON.stringify(actual.packet.requestBody),/天气 晴 3/);
    assert.doesNotMatch(JSON.stringify(actual.packet.requestBody),/(书内|注释)\d/);
    entry.content='{{isodate}}';
    story.presetEdit.entries.pop();
    story.presetEdit.entries.unshift(entry);
    assert.match(preview().plan.macroWarning,/世界书/);
    assert.deepEqual(preview().packet.requestBody,baseline().packet.requestBody);
    story.settings.context=1450;
    entry.content='天气 {{random::'+'长'.repeat(2000)+'::短}}';
    assert.match(preview().plan.macroWarning,/预算/);
    assert.deepEqual(preview().packet.requestBody,baseline().packet.requestBody);
});

test('One sample per speaker, live connection recheck, cancel, retry and continuation without echo',async t=>{
    const {app,story,chat,c,database}=await scene(t);
    const second={...chat,id:'two',realName:'阿乙'};
    c.db.characters.push(second);
    await database.characters.put(second);
    story.members.push(app.binding.create(second));
    story.groupMode='round';
    app.generation.begin(story,'来吧');
    const scope=app.trials.scope;
    let attempts=0;
    app.trials.scope=(...args)=>{attempts++;return scope(...args)};
    const packets=[];
    app.request.send=async(_config,packet,{onText})=>{
        packets.push(JSON.stringify(packet.requestBody));
        onText('回');
        return {text:'回复'};
    };
    let row=await app.generation.run(await app.store.save(story),{});
    assert.equal(row.pending,undefined);
    assert.equal(attempts,2);
    assert.equal(packets.length,2);
    assert.ok(packets.every(p=>/天气 [晴雨] \d+ [甲乙]/.test(p)));
    const last=row.floors.at(-1);
    app.generation.begin(row,'',{mode:'continue',source:last.id,speakers:[second.id]});
    const pre=await app.generation.preview(row);
    const single=app.trials.compare(pre,'single',{user:'我',assistant:'阿乙',char:'阿乙'});
    assert.match(single.messages[0].content,/晴：回复/);
    assert.doesNotMatch(single.messages[0].content,/阿乙: 晴：回复|我: 我：来吧/);
    const body=app.trials.compare(pre,'continue',{});
    assert.equal(body.messages.length,pre.plan.messages.length);
    assert.equal(body.messages.at(-1).role,'assistant');
    const controller=new AbortController();
    row=await app.generation.run(await app.store.save(row),{signal:controller.signal,onText:()=>controller.abort()});
    assert.equal(row.pending.fragment,'回');
    assert.equal(row.floors.at(-1).versions.length,1);
    app.generation.begin(row,'',{retry:true});
    row=await app.generation.run(await app.store.save(row),{});
    assert.equal(app.prompt.selected(row.floors.at(-1)).text,'回复回复');
    app.generation.begin(row,'',{mode:'impersonate'});
    row=await app.generation.run(await app.store.save(row),{onText:()=>{c.db.apiSettings.model='changed'}});
    assert.match(row.pending.error,/连接已变化/);
    assert.equal(row.draft,'');
    app.generation.begin(row,'',{retry:true});
    row=await app.generation.run(await app.store.save(row),{});
    assert.equal(row.draft,'回复');
    assert.equal(row.floors.length,3);
});

for (const provider of ['newapi','gemini']) test('Isolated role, prefill and sampling comparisons for '+provider,async t=>{
    const {app,story}=await scene(t,provider);
    app.generation.begin(story,'玩家');
    const prepared=await app.generation.preview(story);
    const bytes=JSON.stringify(prepared.packet.requestBody);
    const names={char:'晴',assistant:'晴',user:'我'};
    assert.equal(JSON.stringify(app.trials.compare(prepared,'none',names)),bytes);
    for (const mode of ['merge','semi','strict','single','prefill']) {
        const after=app.trials.compare(prepared,mode,names,'开始');
        if (mode==='single') assert.equal((after.messages||after.contents).length,1);
        if (mode==='prefill') assert.match(JSON.stringify(after),/开始/);
    }
    const params=app.trials.sampling(prepared,{seed:0,stop:['停']});
    if (provider==='gemini') {
        assert.equal(params.generationConfig.seed,0);
        assert.equal(params.generationConfig.stopSequences[0],'停');
        assert.throws(()=>app.trials.sampling(prepared,{min_p:0.5}));
    } else {
        assert.equal(params.seed,0);
        assert.equal(params.stop[0],'停');
        assert.equal(app.trials.sampling(prepared,{min_p:0}).min_p,0);
    }
    assert.throws(()=>app.trials.sampling(prepared,{seed:-1}));
    assert.throws(()=>app.trials.sampling(prepared,{stop:['']}));
    assert.equal(JSON.stringify(prepared.packet.requestBody),bytes);
    assert.doesNotMatch(bytes,/stopSequences|min_p|repetition_penalty|seed|开始/);
});
