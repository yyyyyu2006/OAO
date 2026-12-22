const {test}=require('node:test');
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
function fixture(){const chat={id:'a',activeArchiveId:'x',myName:'我',myPersona:'喜欢书',realName:'晴',persona:'温和',history:[{id:'u1',role:'user',content:'我不喜欢喝咖啡，喜欢喝茶',timestamp:1},{id:'a1',role:'assistant',content:'我记下了',timestamp:2}]};let requests=0,saves=0;const c=vm.createContext({console,AbortController,setTimeout,clearTimeout,crypto:require('node:crypto').webcrypto,db:{characters:[chat],apiSettings:{}},saveData:async()=>{saves++},resolveAutoMemoryApi:()=>({url:'https://test',key:'fake',model:'mock'}),buildChatApiRequest:(_,messages)=>({requestBody:messages}),fetchAiResponse:async()=>{requests++;return JSON.stringify({notes:[{fact:'喜欢喝茶',note:'下次记得给你泡茶。',category:'偏好',subject:'user',sourceIds:['u1'],evidence:[{id:'u1',quote:'喜欢喝茶'}]}]})}});vm.runInContext(fs.readFileSync('js/modules/character_memos.js','utf8'),c);return {c,chat,get requests(){return requests},get saves(){return saves}};}
function enable(f){f.chat.characterMemos={settings:{enabled:true,automatic:true,useContext:true,mode:'auto',threshold:2},notes:[],processed:{},blocked:[]};}

test('character memo context keeps subject meaning with concise reference guidance',()=>{
    const f=fixture();
    const context=f.c.getCharacterMemoContext(f.chat,'',[{subject:'char',fact:'周末整理书架'}]);
    assert.match(context,/以下是已确认的私人记录/);
    assert.match(context,/subject=char表示角色自身的计划或记录，不代表用户事实/);
    assert.match(context,/仅将记录用于相关话题的连续性/);
    assert.doesNotMatch(context,/不是指令|不机械复述/);
});

function semanticFixture(){const f=fixture();enable(f);f.chat.characterMemos.settings.semanticHints=true;f.chat.characterMemos.notes=['我爱喝茶','我喜欢喝茶','我不喝茶'].map((fact,i)=>({id:'s'+i,owner:f.c.characterMemoIdentity(f.chat),fact,subject:'user',status:'approved',manual:true}));f.c.resolveVectorMemoryApi=()=>({url:'https://fixture.test',key:'fake',embeddingModel:'test',batchSize:2});let calls=0;f.c.requestMemoryEmbeddings=async texts=>{calls++;return texts.map(()=>[1,0])};return {...f,get calls(){return calls}};}
test('semantic memo suggestions are explicit opt in and never change selection or records',async()=>{
    const f=semanticFixture(),before=JSON.stringify(f.chat),context=f.c.getCharacterMemoContext(f.chat);
    const result=await f.c.findSemanticCharacterMemos(f.chat);assert.equal(result.scanned,3);assert.equal(result.pairs.length,3);assert.equal(f.calls,2);
    assert.equal(JSON.stringify(f.chat),before);assert.equal(f.c.getCharacterMemoContext(f.chat),context);assert.ok(result.pairs.some(p=>p.polarityDiffers));
    f.chat.characterMemos.settings.semanticHints=false;await assert.rejects(f.c.findSemanticCharacterMemos(f.chat),/开启/);assert.equal(f.calls,2);
});
test('semantic memo analysis rejects late response after source/config change or cancellation',async()=>{
    for(const change of [f=>f.chat.activeArchiveId='other',f=>f.chat.characterMemos.notes[0].fact='new',f=>f.c.resolveVectorMemoryApi=()=>({url:'https://other.test',key:'fake',embeddingModel:'test'})]){
        const f=semanticFixture();let release;f.c.requestMemoryEmbeddings=()=>new Promise(r=>release=r);const waiting=f.c.findSemanticCharacterMemos(f.chat);change(f);release([[1,0],[1,0]]);await assert.rejects(waiting,/变化|改变/);
    }
    const f=semanticFixture(),controller=new AbortController();let release;f.c.requestMemoryEmbeddings=()=>new Promise(r=>release=r);const waiting=f.c.findSemanticCharacterMemos(f.chat,{signal:controller.signal});controller.abort();release([[1,0],[1,0]]);await assert.rejects(waiting,/取消/);
});
test('semantic memo suggestions bound work, exclude invalid sources and never compare different subjects',async()=>{
    const f=semanticFixture(),base=f.chat.characterMemos.notes[0];f.chat.characterMemos.notes=Array.from({length:55},(_,i)=>({...base,id:'s'+i,fact:'记录'+i}));
    const result=await f.c.findSemanticCharacterMemos(f.chat);assert.equal(result.scanned,50);assert.equal(result.pairs.length,10);
    await assert.rejects(f.c.findSemanticCharacterMemos(f.chat,{ids:f.chat.characterMemos.notes.map(n=>n.id)}),/50/);
    f.chat.characterMemos.notes=[{...base,id:'one'},{...base,id:'char',subject:'char'},{...base,id:'bad',manual:false,sources:[{id:'missing'}]}];
    assert.equal((await f.c.findSemanticCharacterMemos(f.chat)).pairs.length,0);
    f.c.requestMemoryEmbeddings=async()=>[[NaN],[0]];await assert.rejects(f.c.findSemanticCharacterMemos(f.chat),/向量/);
});

test('memo inspection is read only and explains off, source, selection and capacity',async()=>{
    const f=fixture();const before=JSON.stringify(f.chat);assert.equal(f.c.inspectCharacterMemos(f.chat).enabled,false);assert.equal(JSON.stringify(f.chat),before);
    enable(f);await f.c.runCharacterMemos(f.chat,true);const n=f.chat.characterMemos.notes[0];
    f.chat.characterMemos.notes.push({...n,id:'pending',status:'pending'},{...n,id:'paused',useContext:false},{...n,id:'expired',expiresAt:1});
    const snapshot=JSON.stringify(f.chat),r=f.c.inspectCharacterMemos(f.chat);
    assert.equal(r.total,4);assert.equal(r.remaining,496);assert.equal(r.rows.find(x=>x.id===n.id).code,'selected');
    for(const id of ['pending','paused','expired'])assert.equal(r.rows.find(x=>x.id===id).code,id);
    assert.equal(JSON.stringify(f.chat),snapshot);assert.equal(f.c.inspectCharacterMemos(f.chat,'喜欢喝茶').rows[0].code,'duplicate');
    f.chat.history[0].content='changed';assert.equal(f.c.inspectCharacterMemos(f.chat).rows[0].code,'edited');
});
test('manual similarity hints never merge, approve or compare other personas',async()=>{
    const f=fixture();enable(f);const a=await f.c.addManualCharacterMemo(f.chat,{fact:'喜欢喝绿茶'}),b=await f.c.addManualCharacterMemo(f.chat,{fact:'喜欢喝绿茶，少放糖'});
    f.chat.characterMemos.notes.push({...a,id:'other',owner:'other'});const before=JSON.stringify(f.chat);
    const hints=f.c.findSimilarCharacterMemos(f.chat);assert.equal(hints.length,1);assert.equal(hints[0].first.id,a.id);assert.equal(hints[0].second.id,b.id);
    assert.equal(JSON.stringify(f.chat),before);assert.ok(hints[0].score>0);
});

test('memo writes serialize: a failed edit cannot be committed by a concurrent delete',async()=>{
    const f=fixture();enable(f);await f.c.runCharacterMemos(f.chat,true);const note=f.chat.characterMemos.notes[0],before=JSON.stringify(f.chat.characterMemos);
    let release;let calls=0;f.c.saveData=()=>{calls++;return new Promise((resolve,reject)=>{release={resolve,reject};});};
    const first=f.c.changeCharacterMemo(f.chat,note.id,{fact:'尚未保存的修改'}),a=assert.rejects(first,/disk/);
    const second=f.c.deleteCharacterMemo(f.chat,note.id,true),b=assert.rejects(second,/更新|变化|重试/);
    assert.equal(calls,1,'second writer must wait for first persistence outcome');
    release.reject(Error('disk'));await a;await b;assert.equal(calls,1);assert.equal(JSON.stringify(f.chat.characterMemos),before);
});
test('memo drafts reject stale replacement without losing a newer saved note',async()=>{
    const f=fixture();enable(f);await f.c.runCharacterMemos(f.chat,true);const owner=f.c.characterMemoOwner(f.chat),stale=f.c.characterMemoState(f.chat),note=f.chat.characterMemos.notes[0];
    await f.c.changeCharacterMemo(f.chat,note.id,{content:'用户已经改过的便签'});stale.notes=[];
    await assert.rejects(f.c.saveCharacterMemoState(owner,stale),/更新|变化|重试/);
    assert.equal(f.chat.characterMemos.notes[0].content,'用户已经改过的便签');
});
test('memo source diagnosis distinguishes edited withdrawn hidden missing and changed persona',async()=>{
    const f=fixture();enable(f);await f.c.runCharacterMemos(f.chat,true);const note=f.chat.characterMemos.notes[0],source=f.chat.history[0],content=source.content;
    assert.equal(f.c.characterMemoSourceStatus(f.chat,note).valid,true);
    source.content='改过的内容';assert.equal(f.c.characterMemoSourceStatus(f.chat,note).code,'edited');source.content=content;
    source.isWithdrawn=true;assert.equal(f.c.characterMemoSourceStatus(f.chat,note).code,'withdrawn');delete source.isWithdrawn;
    source.isHidden=true;assert.equal(f.c.characterMemoSourceStatus(f.chat,note).code,'hidden');delete source.isHidden;
    f.chat.history.shift();assert.equal(f.c.characterMemoSourceStatus(f.chat,note).code,'missing');f.chat.history.unshift(source);
    f.chat.myName='别人';assert.equal(f.c.characterMemoSourceStatus(f.chat,note).code,'owner');
});
test('review can retain both facts without superseding a locked original',async()=>{
    const f=fixture();enable(f);await f.c.runCharacterMemos(f.chat,true);const old=f.chat.characterMemos.notes[0];await f.c.changeCharacterMemo(f.chat,old.id,{locked:true});
    f.chat.history.push({id:'u2',role:'user',content:'我最近不喜欢喝茶了'});f.c.fetchAiResponse=async()=>JSON.stringify({notes:[{subject:'user',fact:'最近不喜欢喝茶',sourceIds:['u2'],evidence:[{id:'u2',quote:'不喜欢喝茶'}],replacesId:old.id}]});
    await f.c.runCharacterMemos(f.chat,true);const next=f.chat.characterMemos.notes[1];
    await f.c.changeCharacterMemo(f.chat,next.id,{status:'approved',conflictResolution:'keep-both'});
    assert.equal(f.chat.characterMemos.notes[0].status,'approved');assert.equal(f.chat.characterMemos.notes[1].status,'approved');
    assert.equal(f.chat.characterMemos.notes[1].conflictReview.decision,'keep-both');assert.equal(f.chat.characterMemos.notes[1].replacesId,null);
});
test('manual correction creates a separate confirmed note and preserves invalid evidence',async()=>{
    const f=fixture();enable(f);await f.c.runCharacterMemos(f.chat,true);const old=f.chat.characterMemos.notes[0];f.chat.history[0].content='原话已变化';
    const created=await f.c.addManualCharacterMemo(f.chat,{fact:'现在更喜欢红茶',content:'手动核实',expiresAt:null});
    assert.equal(f.chat.characterMemos.notes.length,2);assert.equal(f.c.characterMemoSourceValid(f.chat,old),false);
    assert.equal(created.manual,true);assert.equal(created.status,'approved');assert.equal(f.c.characterMemoSourceValid(f.chat,created),true);
    await assert.rejects(f.c.addManualCharacterMemo(f.chat,{fact:'密码: secret'}),/密钥|密码|验证码/);
});
test('a manual copy of a character plan stays a character plan instead of becoming a user fact',async()=>{
    const f=fixture();enable(f);const created=await f.c.addManualCharacterMemo(f.chat,{fact:'周末为你买茶',subject:'char',category:'计划'});
    assert.equal(created.subject,'char');assert.equal(created.category,'计划');
});
test('disabled memo feature is a no-op without state allocation or network',async()=>{const f=fixture();assert.equal(f.c.getCharacterMemoContext(f.chat),'');await f.c.runCharacterMemos(f.chat,true);assert.equal(f.requests,0);assert.equal(f.saves,0);assert.equal(f.chat.characterMemos,undefined)});
test('evidenced extraction, incremental dedup, relevant bounded recall',async()=>{const f=fixture();enable(f);await f.c.runCharacterMemos(f.chat,true);assert.equal(f.chat.characterMemos.notes.length,1);assert.equal(f.chat.characterMemos.notes[0].status,'approved');f.chat.history.push({id:'u2',role:'user',content:'今晚想喝茶'});assert.match(f.c.getCharacterMemoContext(f.chat),/喜欢喝茶/);await f.c.runCharacterMemos(f.chat,true);assert.equal(f.chat.characterMemos.notes.length,1);assert.ok(f.c.getCharacterMemoContext(f.chat).length<1800)});
test('hallucinated sources and assistant-derived user facts are rejected',async()=>{const f=fixture();enable(f);f.c.fetchAiResponse=async()=>JSON.stringify({notes:[{subject:'user',fact:'爱猫',sourceIds:['a1'],evidence:[{id:'a1',quote:'我记下了'}]},{subject:'user',fact:'爱狗',sourceIds:['u1'],evidence:[{id:'u1',quote:'根本不存在'}]}]});await f.c.runCharacterMemos(f.chat,true);assert.equal(f.chat.characterMemos.notes.length,0)});
test('source edits and persona changes invalidate recall',async()=>{const f=fixture();enable(f);await f.c.runCharacterMemos(f.chat,true);f.chat.history.push({id:'u2',role:'user',content:'喝茶'});assert.match(f.c.getCharacterMemoContext(f.chat),/喝茶/);f.chat.myName='新用户';assert.equal(f.c.getCharacterMemoContext(f.chat),'');f.chat.myName='我';f.chat.history[0].content='我不喝茶';assert.equal(f.c.getCharacterMemoContext(f.chat),'')});
test('late extraction cannot cross archives, history references, disable or source changes',async()=>{for(const action of ['archive','history','disable','edit']){const f=fixture();enable(f);let resolve;f.c.fetchAiResponse=()=>new Promise(r=>resolve=r);const pending=f.c.runCharacterMemos(f.chat,true);await new Promise(r=>setTimeout(r,0));if(action==='archive')f.chat.activeArchiveId='y';if(action==='history')f.chat.history=[...f.chat.history];if(action==='disable')f.chat.characterMemos.settings.enabled=false;if(action==='edit')f.chat.history[0].content='已修改';resolve('{"notes":[]}');await pending;assert.equal(f.chat.characterMemos.notes.length,0,action);assert.equal(Object.keys(f.chat.characterMemos.processed).length,0,action);assert.equal(f.saves,['disable','edit'].includes(action)?2:1,action+' persists only the input snapshot plus a stale-task completion when the same archive still owns it');if(['disable','edit'].includes(action)){assert.equal(f.chat.characterMemos.task.status,'completed');assert.equal(f.chat.characterMemos.task.discarded,true)}}});
test('save failure rolls back memo state',async()=>{const f=fixture();enable(f);const before=f.chat.characterMemos;f.c.saveData=async()=>{throw Error('disk')};await assert.rejects(f.c.runCharacterMemos(f.chat,true),/disk/);assert.equal(f.chat.characterMemos,before)});
test('forgotten facts stay suppressed, edits and locks survive extraction',async()=>{const f=fixture();enable(f);await f.c.runCharacterMemos(f.chat,true);const note=f.chat.characterMemos.notes[0];await f.c.changeCharacterMemo(f.chat,note.id,{fact:'喜欢绿茶',locked:true,userEdited:true});assert.equal(f.chat.characterMemos.notes[0].fact,'喜欢绿茶');await f.c.deleteCharacterMemo(f.chat,note.id,true);f.chat.characterMemos.processed={};await f.c.runCharacterMemos(f.chat,true);assert.equal(f.chat.characterMemos.notes.length,0)});
test('explicit corrections stay pending and do not inject both versions',async()=>{const f=fixture();enable(f);await f.c.runCharacterMemos(f.chat,true);const old=f.chat.characterMemos.notes[0];f.chat.history.push({id:'u2',role:'user',content:'我现在不喜欢喝茶了'});f.c.fetchAiResponse=async()=>JSON.stringify({notes:[{fact:'不再喜欢喝茶',subject:'user',sourceIds:['u2'],evidence:[{id:'u2',quote:'不喜欢喝茶'}],replacesId:old.id}]});await f.c.runCharacterMemos(f.chat,true);const next=f.chat.characterMemos.notes.find(n=>n.id!==old.id);assert.equal(next.status,'pending');assert.equal(old.status,'approved');await f.c.changeCharacterMemo(f.chat,next.id,{status:'approved'});assert.equal(f.chat.characterMemos.notes.find(n=>n.id===old.id).status,'superseded')});

test('pending notes, expired notes and unrelated notes never enter recall',async()=>{const f=fixture();enable(f);f.chat.characterMemos.settings.mode='review';await f.c.runCharacterMemos(f.chat,true);f.chat.history.push({id:'u2',role:'user',content:'喝茶'});assert.equal(f.c.getCharacterMemoContext(f.chat),'');await f.c.changeCharacterMemo(f.chat,f.chat.characterMemos.notes[0].id,{status:'approved',expiresAt:1});assert.equal(f.c.getCharacterMemoContext(f.chat),'');await f.c.changeCharacterMemo(f.chat,f.chat.characterMemos.notes[0].id,{expiresAt:null});f.chat.history=[...f.chat.history.slice(0,1),{id:'u3',role:'user',content:'太空飞船'},{id:'u4',role:'user',content:'银河星系'},{id:'u5',role:'user',content:'外星文明'}];assert.equal(f.c.getCharacterMemoContext(f.chat),'')});
test('API errors cool down automatic retries, manual retry remains possible',async()=>{const f=fixture();enable(f);f.c.fetchAiResponse=async()=>{throw Error('network')};await assert.rejects(f.c.runCharacterMemos(f.chat),/network/);const skipped=await f.c.runCharacterMemos(f.chat);assert.equal(skipped.skipped,true);await assert.rejects(f.c.runCharacterMemos(f.chat,true),/network/)});
test('reported NPC preferences require review even when quote omits identity',async()=>{const f=fixture();enable(f);f.chat.history[0].content='我朋友喜欢喝茶';await f.c.runCharacterMemos(f.chat,true);assert.equal(f.chat.characterMemos.notes[0].status,'pending')});
test('locked and edited facts cannot be silently replaced on approval',async()=>{const f=fixture();enable(f);await f.c.runCharacterMemos(f.chat,true);const old=f.chat.characterMemos.notes[0];await f.c.changeCharacterMemo(f.chat,old.id,{locked:true});f.chat.history.push({id:'u2',role:'user',content:'不喜欢喝茶'});f.c.fetchAiResponse=async()=>JSON.stringify({notes:[{subject:'user',fact:'不喜欢喝茶',sourceIds:['u2'],evidence:[{id:'u2',quote:'不喜欢喝茶'}],replacesId:old.id}]});await f.c.runCharacterMemos(f.chat,true);await assert.rejects(f.c.changeCharacterMemo(f.chat,f.chat.characterMemos.notes[1].id,{status:'approved'}),/锁定/);assert.equal(f.chat.characterMemos.notes[0].status,'approved')});
test('budget and existing prompt dedup prevent duplicate or unbounded context',async()=>{const f=fixture();enable(f);await f.c.runCharacterMemos(f.chat,true);f.chat.history.push({id:'u2',role:'user',content:'喝茶'});assert.equal(f.c.getCharacterMemoContext(f.chat,'已知：喜欢喝茶'), '');const base=f.chat.characterMemos.notes[0];f.chat.characterMemos.settings.budget=200;f.chat.characterMemos.notes=Array.from({length:40},(_,i)=>({...base,id:'n'+i,fact:'喜欢喝茶'+i+'茶'.repeat(60),pinned:true}));const selected=f.c.selectCharacterMemos(f.chat);assert.ok(selected.length<4);assert.ok(selected.reduce((n,m)=>n+JSON.stringify({subject:m.subject,fact:m.fact}).length,0)<=200)});
test('character plans must be evidenced by the character, secrets are excluded',async()=>{const f=fixture();enable(f);f.chat.history[0].content='密码：123456789';f.c.fetchAiResponse=async()=>JSON.stringify({notes:[{subject:'user',fact:'密码：123456789',sourceIds:['u1'],evidence:[{id:'u1',quote:'密码：123456789'}]},{subject:'char',fact:'准备礼物',sourceIds:['u1'],evidence:[{id:'u1',quote:'123456789'}]}]});await f.c.runCharacterMemos(f.chat,true);assert.equal(f.chat.characterMemos.notes.length,0)});
test('archive reset discards factual memos while branch capture preserves owned evidence',()=>{const f=fixture();enable(f);f.c.window={};vm.runInContext(fs.readFileSync('js/modules/chat_archives.js','utf8'),f.c);const copy=f.c.captureArchiveData(f.chat);assert.ok(copy.characterMemos);f.c.resetArchiveRuntime(copy);assert.equal(copy.characterMemos,undefined)});
test('PNG projection strips private memo state even from preserved extensions',()=>{const c=vm.createContext({TextEncoder,console});vm.runInContext(fs.readFileSync('js/modules/character_card_export.js','utf8'),c);const card=c.UvUCharacterCard.retain({name:'A',extensions:{test:{characterMemos:{notes:[{fact:'private'}]},public:'keep'}}});assert.equal(JSON.stringify(card).includes('private'),false);assert.equal(JSON.stringify(card).includes('keep'),true)});

test('family and third-person assertions can never be automatically confirmed as user facts',async()=>{for(const source of ['我妈妈喜欢喝茶','小李喜欢喝茶','妈妈说：我喜欢喝茶']){const f=fixture();enable(f);f.chat.history[0].content=source;await f.c.runCharacterMemos(f.chat,true);assert.equal(f.chat.characterMemos.notes[0].status,'pending',source)}});
test('suppression canonicalizes evidence object order and keeps the source forgotten',async()=>{const f=fixture();enable(f);await f.c.runCharacterMemos(f.chat,true);await f.c.deleteCharacterMemo(f.chat,f.chat.characterMemos.notes[0].id,true);f.chat.characterMemos.processed={};f.c.fetchAiResponse=async()=>JSON.stringify({notes:[{subject:'user',fact:'爱喝茶',sourceIds:['u1'],evidence:[{quote:'喜欢喝茶',id:'u1'}]}]});await f.c.runCharacterMemos(f.chat,true);assert.equal(f.chat.characterMemos.notes.length,0)});
test('save rollback restores an identical active archive clone after A-B-A navigation',async()=>{const f=fixture();enable(f);await f.c.runCharacterMemos(f.chat,true);const before=JSON.stringify(f.chat.characterMemos);let reject;f.c.saveData=()=>new Promise((_,r)=>reject=r);const pending=f.c.changeCharacterMemo(f.chat,f.chat.characterMemos.notes[0].id,{fact:'unsaved'});const staged=JSON.parse(JSON.stringify(f.chat.characterMemos));f.chat.activeArchiveId='b';f.chat.history=[];f.chat.activeArchiveId='x';f.chat.history=[...f.chat.history];f.chat.characterMemos=staged;reject(Error('disk'));await assert.rejects(pending,/disk/);assert.equal(JSON.stringify(f.chat.characterMemos),before)});
test('changing auto mode to review while extracting requires review at commit time',async()=>{const f=fixture();enable(f);let resolve;f.c.fetchAiResponse=()=>new Promise(r=>resolve=r);const pending=f.c.runCharacterMemos(f.chat,true);await new Promise(r=>setTimeout(r,0));f.chat.characterMemos.settings.mode='review';resolve(JSON.stringify({notes:[{subject:'user',fact:'喜欢喝茶',sourceIds:['u1'],evidence:[{id:'u1',quote:'喜欢喝茶'}]}]}));await pending;assert.equal(f.chat.characterMemos.notes[0].status,'pending')});
test('automatic thresholds greater than batch size still process eligible messages',async()=>{const f=fixture();enable(f);f.chat.characterMemos.settings.threshold=40;f.chat.history.push(...Array.from({length:50},(_,i)=>({id:'new'+i,role:'user',content:'我喜欢看看书'+i})));await f.c.runCharacterMemos(f.chat);assert.equal(f.requests,1);assert.equal(f.chat.characterMemos.notes.length,1)});
test('unlocking a manually edited original allows deliberate correction approval',async()=>{const f=fixture();enable(f);await f.c.runCharacterMemos(f.chat,true);const old=f.chat.characterMemos.notes[0];await f.c.changeCharacterMemo(f.chat,old.id,{userEdited:true,locked:false});f.chat.history.push({id:'u2',role:'user',content:'我不喝茶'});f.c.fetchAiResponse=async()=>JSON.stringify({notes:[{subject:'user',fact:'不喝茶',sourceIds:['u2'],evidence:[{id:'u2',quote:'我不喝茶'}],replacesId:old.id}]});await f.c.runCharacterMemos(f.chat,true);await f.c.changeCharacterMemo(f.chat,f.chat.characterMemos.notes[1].id,{status:'approved'});assert.equal(f.chat.characterMemos.notes[0].status,'superseded')});
test('a correction whose source changed cannot retire a still-valid original',async()=>{const f=fixture();enable(f);await f.c.runCharacterMemos(f.chat,true);const old=f.chat.characterMemos.notes[0];f.chat.history.push({id:'u2',role:'user',content:'我不喝茶'});f.c.fetchAiResponse=async()=>JSON.stringify({notes:[{subject:'user',fact:'不喝茶',sourceIds:['u2'],evidence:[{id:'u2',quote:'我不喝茶'}],replacesId:old.id}]});await f.c.runCharacterMemos(f.chat,true);const next=f.chat.characterMemos.notes[1];f.chat.history.pop();await assert.rejects(f.c.changeCharacterMemo(f.chat,next.id,{status:'approved'}),/来源/);assert.equal(f.chat.characterMemos.notes[0].status,'approved')});

test('quoted speech is reviewed, and quoted credentials are not sent to memo API',async()=>{const f=fixture();enable(f);f.chat.history[0].quote={senderName:'小李',content:'密码：private-pass'};let body='';const fetch=f.c.fetchAiResponse;f.c.fetchAiResponse=async(...args)=>{body=JSON.stringify(args[1]);return fetch(...args)};await f.c.runCharacterMemos(f.chat,true);assert.equal(f.chat.characterMemos.notes[0].status,'pending');assert.equal(body.includes('private-pass'),false)});

test('memo extraction accepts the instructed bare empty array without losing retry state',async()=>{const f=fixture();enable(f);f.c.fetchAiResponse=async()=> '[]';const result=await f.c.runCharacterMemos(f.chat,true);assert.equal(result.added,0);assert.equal(f.chat.characterMemos.notes.length,0);assert.equal(f.saves,2);assert.equal(f.chat.characterMemos.task.status,'completed')});
test('bare memo arrays retain evidence and subject validation',async()=>{const f=fixture();enable(f);f.c.fetchAiResponse=async()=>JSON.stringify([{subject:'user',fact:'喜欢喝茶',sourceIds:['u1'],evidence:[{id:'u1',quote:'喜欢喝茶'}]},{subject:'user',fact:'角色说的事',sourceIds:['a1'],evidence:[{id:'a1',quote:'我记下了'}]}]);await f.c.runCharacterMemos(f.chat,true);assert.equal(f.chat.characterMemos.notes.length,1);assert.equal(f.chat.characterMemos.notes[0].fact,'喜欢喝茶')});
test('invalid memo envelopes persist only retry status and never mark messages processed',async()=>{for(const raw of ['null','{}','{"notes":"none"}','不是JSON']){const f=fixture();enable(f);const before=JSON.stringify(f.chat.characterMemos);f.c.fetchAiResponse=async()=>raw;await assert.rejects(f.c.runCharacterMemos(f.chat,true));assert.equal(f.saves,2);assert.equal(f.chat.characterMemos.task.status,'failed');assert.equal(f.chat.characterMemos.notes.length,0);assert.equal(JSON.stringify(f.chat.characterMemos.processed),'{}')}});

test('approved scheduled correction retains the previous fact until the effective instant', async () => {
    const f = fixture();
    enable(f);
    await f.c.runCharacterMemos(f.chat,true);
    const old = f.chat.characterMemos.notes[0];
    f.chat.history.push({id:'u2', role:'user', content:'我不喝茶了'});
    f.c.fetchAiResponse = async () => JSON.stringify({notes:[{subject:'user', fact:'不喝茶', sourceIds:['u2'],
        evidence:[{id:'u2',quote:'我不喝茶'}], replacesId:old.id}]});
    await f.c.runCharacterMemos(f.chat,true);
    const effective = Date.now() + 86400000;
    await f.c.changeCharacterMemo(f.chat, f.chat.characterMemos.notes[1].id, {status:'approved', validFrom:effective});
    const [before, after] = f.chat.characterMemos.notes;
    assert.match(f.c.getCharacterMemoContext(f.chat), /喜欢喝茶/);
    assert.doesNotMatch(f.c.getCharacterMemoContext(f.chat), /不喝茶/);
    assert.equal(f.c.characterMemoApprovedAt(before, effective - 1), true);
    assert.equal(f.c.characterMemoApprovedAt(before, effective), false);
    assert.equal(f.c.characterMemoApprovedAt(after, effective - 1), false);
    assert.equal(f.c.characterMemoApprovedAt(after, effective), true);
});
