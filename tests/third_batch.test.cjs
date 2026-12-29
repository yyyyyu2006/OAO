const {test}=require('node:test'), assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'../js/modules',name+'.js'),'utf8');
const moduleFrom=name=>import('data:text/javascript;base64,'+Buffer.from(read(name)).toString('base64'));
function moduleWindow(name,extra={}) {
    const window={};
    vm.runInNewContext(read(name),{window,TextEncoder,TextDecoder,URL,Uint8Array,DataView,AbortController,DOMException,setTimeout,clearTimeout,...extra});
    return window;
}
const card=moduleWindow('character_card_export').UvUCharacterCard;
for (const version of [1,2,3]) test('card source shape, missing values and explicit portable choice V'+version,()=>{
    const data={name:'小雨🌧️',description:'原文',extensions:{vendor:{nested:['🐈',{password:'PRIVATE',chat_history:'PRIVATE'}]},oao:7},
        character_book:{entries:[{content:'NOT_SELECTED'}]}};
    const source=version===1?data:{spec:'chara_card_v'+version,spec_version:version+'.1',data:{...data,nickname:'昵称'},extensions:{outer:'值'}};
    const retained=card.retain(source);
    const chat={realName:'改名',persona:'已编辑',characterCardSource:card.retain(retained),characterCardLayout:card.layoutOf(retained)};
    const scope=card.capture(chat,[]);
    const standard=card.build(scope,[],{preserve:false});
    assert.equal(standard.data.extensions.vendor,undefined);
    if(version===1){
        const upgraded=card.build(scope,[],{preserve:true,upgradeV1:true});
        assert.equal(upgraded.spec,'chara_card_v2');
        assert.equal(upgraded.data.extensions.vendor.nested[0],'🐈');
    }
    const output=card.build(scope,[],{preserve:true,version:'1.0'});
    const value=output.data || output;
    assert.equal(output.spec,source.spec);
    assert.equal(output.spec_version,source.spec_version);
    assert.equal(value.extensions.vendor.nested[0],'🐈');
    assert.equal(value.extensions.oao,7);
    assert.equal(value.name,'改名');assert.equal(value.description,'已编辑');
    assert.ok(!('first_mes' in value || 'character_version' in value));
    assert.doesNotMatch(JSON.stringify(output),/NOT_SELECTED|PRIVATE/);
    if(version>1){assert.equal(value.nickname,'昵称');assert.equal(output.extensions.outer,'值');}
    assert.match(card.extensionInfo(scope,new Set()).join(' '),/已有 oao/);
});
const planner=moduleWindow('mcp_chat').MCPChat;
for (const count of [1,20,100]) test('budget ranks final authorized candidate '+count,()=>{
    const tools=Array.from({length:count},(_,i)=>({serviceId:'allowed',name:'search'+i,description:'普通查询'.repeat(120),inputSchema:{type:'object',properties:{q:{type:'string',description:'x'.repeat(450)}}}}));
    tools.at(-1).inputSchema.properties.temperature={type:'string'};
    tools.at(-1).description='当地天气和温度';
    const catalog=planner.catalogFor(tools,'请查天气 temperature');
    assert.equal(catalog[0].toolName,'search'+(count-1));assert.ok(JSON.stringify(catalog).length<=12000);
});
require('../js/modules/backup_envelope.js');
const envelope=globalThis.OAOBackupEnvelope, input=new File(['{"data":"中文🙂"}'],'a.json');
const password=async()=>'synthetic password';
for (const encrypted of [true,false]) test('optional envelope and original bytes '+encrypted,async()=>{
    const wrap=async()=>new File([await envelope.pack(input.stream(),encrypted,password)],'b.oao');
    const file=await wrap();
    assert.equal(await (await envelope.unpack(file,password)).text(),await input.text());
    assert.equal(await envelope.unpack(input,password),input);
    if(encrypted) {
        assert.notDeepEqual(await file.arrayBuffer(),await (await wrap()).arrayBuffer());
        await assert.rejects(envelope.unpack(file,async()=>'wrong'),/口令/);
    }
    const data=new Uint8Array(await file.arrayBuffer());
    data[data.length-1]^=1;
    await assert.rejects(envelope.unpack(new Blob([data]),password));
    data[12]=127;
    await assert.rejects(envelope.unpack(new Blob([data]),password),/32 MiB/);
    await assert.rejects(envelope.unpack(file,password,AbortSignal.abort()),/取消/);
});
test('speech frame boundaries preserve odd fragments and reject incomplete streams',async()=>{
    const {decoder,sentences}=await moduleFrom('pcm_lab');
    const text='晚上好！<#0.5#>(sighs)嗯。看[读音！]这里';
    assert.equal(sentences(text).join(''),text);assert.equal(sentences(text).length,3);
    for (const channels of [1,2]) {
        const format={channels,rate:32000,format:'s16le'}, d=decoder(format), out=[];
        const values=new Uint8Array([0,128,0,64,0,0,0,32]);
        let index=0;
        for(const fragment of [values.slice(0,1),values.slice(1,4),values.slice(4,7),values.slice(7)])out.push(...d.push(fragment,index++));
        d.finish();assert.deepEqual(out,[-1,.5,0,.25]);
        const bad=decoder(format);assert.throws(()=>bad.finish());assert.throws(()=>bad.push(values,1));
        bad.push(values.slice(0,1),0);assert.throws(()=>bad.finish());
    }
    assert.throws(()=>decoder({format:'pcm'}));
});
test('follow corrects only repeated drift and restores original media rate',()=>{
    const {sync}=require('../js/modules/music_extensions.js');
    for (const rate of [.75,1.5]) {
        const seeks=[],d=sync.driftControl(p=>seeks.push(p)),audio=Object.assign(new EventTarget(),{playbackRate:rate,currentTime:1,readyState:4});
        const sample=(position,active=true)=>d.sample(audio,{position,playing:true,reliable:true,rate},active);
        sample(1.5,false);assert.equal(audio.playbackRate,rate);
        sample(1.2);assert.equal(audio.playbackRate,rate);sample(1.3);assert.equal(audio.playbackRate,rate*1.05);
        audio.dispatchEvent(new Event('waiting'));assert.equal(audio.playbackRate,rate);
        sample(1.02);sample(2);sample(2);sample(2);assert.deepEqual(seeks,[2]);d.reset();
    }
});
test('cinema two clients isolate media, order host operations and expire previous room',async t=>{
    const {connectRoom}=await moduleFrom('cinema/remote'), app=require('../services/music-sync/server.cjs').createSyncServer();
    await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(()=>app.close());
    const endpoint='http://127.0.0.1:'+app.server.address().port;
    const media=()=>Object.assign(new EventTarget(),{paused:true,currentTime:3,duration:120,playbackRate:1,title:'LOCAL_ONLY',src:'SECRET',play(){this.paused=false;},pause(){this.paused=true;}});
    const host=media(),guest=media(),notes=[];
    const config={endpoint,contentId:'cut1',host:true,media:host,current:()=>true,linkedPause:()=>true,status:s=>notes.push(s)};
    const a=connectRoom(config);t.after(()=>a.stop());
    const credentials=await a.start();
    const join={...config,...credentials,host:false,media:guest};
    await assert.rejects(connectRoom({...join,contentId:'cut2'}).start(),/版本/);
    const b=connectRoom(join);t.after(()=>b.stop());await b.start();
    host.currentTime=18;guest.currentTime=56;host.paused=false;
    host.dispatchEvent(new Event('seeked'));guest.dispatchEvent(new Event('seeked'));
    const until=async predicate=>{for(let i=0;i<100;i++){if(predicate())return;await new Promise(r=>setTimeout(r,60));}assert.fail('room timeout '+notes.join(','));};
    await until(()=>guest.currentTime>=18 && guest.currentTime<24 && !guest.paused);
    assert.doesNotMatch(JSON.stringify([...app.rooms.values()]),/SECRET|LOCAL_ONLY/);
    await b.request();await until(()=>notes.some(s=>s.includes('请求调整')));
    guest.dispatchEvent(new Event('waiting'));await until(()=>host.paused);
    a.stop();await until(()=>app.rooms.size===0);
    await until(()=>notes.some(s=>s.includes('房间已关闭')));b.stop();
});
