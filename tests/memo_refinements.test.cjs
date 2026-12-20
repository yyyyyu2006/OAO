const {test}=require('node:test');
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
function fixture(){const chat={id:'a',activeArchiveId:'x',myName:'我',history:[{id:'u',role:'user',content:'我怕冷',timestamp:100}],memoryJournals:[],characterMemos:{settings:{enabled:true,useContext:true,mode:'review'},notes:[],processed:{},blocked:[]}};
const c=vm.createContext({console,AbortController,setTimeout,clearTimeout,crypto:require('node:crypto').webcrypto,db:{characters:[chat]},saveData:async()=>{},resolveAutoMemoryApi:()=>({}),buildChatApiRequest:(_,messages)=>({requestBody:messages}),fetchAiResponse:async()=>'{"notes":[]}'});vm.runInContext(fs.readFileSync('js/modules/character_memos.js','utf8'),c);return {c,chat};}
async function note(f,fields={}){return f.c.addManualCharacterMemo(f.chat,{fact:'用户怕冷',...fields});}
test('facts retain explicit identity, polarity and bounded revision history',async()=>{const f=fixture(),n=await note(f,{attribute:'温度',value:'怕冷',polarity:'negative'});assert.equal(n.entityId,'user:'+f.c.characterMemoIdentity(f.chat));assert.equal(n.polarity,'negative');await f.c.changeCharacterMemo(f.chat,n.id,{fact:'用户最近怕冷',topics:['健康'],validFrom:200,validTo:300});const updated=f.chat.characterMemos.notes[0];assert.equal(updated.revisions[0].fact,'用户怕冷');assert.equal(updated.validTo,300);assert.equal(f.c.characterMemoAt(updated,250),true);assert.equal(f.c.characterMemoAt(updated,301),false);assert.equal(f.c.selectCharacterMemos(f.chat).length,0);});
test('persistent trash restores after reopening and rejects replacement collisions; purge removes blocked evidence',async()=>{const f=fixture(),n=await note(f);await f.c.deleteCharacterMemo(f.chat,n.id,true);assert.equal(f.c.characterMemoState(f.chat).trash.length,1);await f.c.restoreCharacterMemo(f.chat,n.id);assert.equal(f.chat.characterMemos.notes.length,1);assert.equal(f.chat.characterMemos.blocked.length,0);await f.c.deleteCharacterMemo(f.chat,n.id);f.chat.characterMemos.notes.push(n);await assert.rejects(f.c.restoreCharacterMemo(f.chat,n.id),/存在|变化/);f.chat.characterMemos.notes=[];await f.c.purgeCharacterMemo(f.chat,n.id);assert.equal(f.chat.characterMemos.trash.length,0);});
test('linked journals stop on pause, local-only, fact revision and deletion',async()=>{for(const patch of [{useContext:false},{localOnly:true},{fact:'改写'}]){const f=fixture(),n=await note(f),j=f.c.characterMemoToJournal(f.chat,n);f.chat.memoryJournals=[j,{id:'merge',manualMergeSources:[j]}];assert.equal(f.c.characterMemoImpact(f.chat,n.id).linked,2);await f.c.changeCharacterMemo(f.chat,n.id,patch);assert.equal(f.c.characterMemoJournalAllowed(f.chat,j),false);}});
test('batch approval validates all selected snapshots and conflicts before one write',async()=>{const f=fixture();const a=await note(f),b=await note(f,{fact:'约定散步'});f.chat.characterMemos.notes.forEach(n=>n.status='pending');const snapshots=f.c.characterMemoBatchPreview(f.chat,[a.id,b.id]);f.chat.characterMemos.notes[1].expiresAt=1;await assert.rejects(f.c.batchCharacterMemos(f.chat,snapshots,'approve'),/变化/);assert.equal(f.chat.characterMemos.notes[0].status,'pending');const fresh=f.c.characterMemoBatchPreview(f.chat,[a.id]);await f.c.batchCharacterMemos(f.chat,fresh,'approve');assert.equal(f.chat.characterMemos.notes[0].status,'approved');});
test('exclusions apply before extraction and local-only content never enters extraction or embeddings',async()=>{const f=fixture();f.chat.characterMemos.settings.excludedTopics=['怕冷'];let called=0;f.c.fetchAiResponse=async()=>{called++;return '{"notes":[]}'};assert.equal((await f.c.runCharacterMemos(f.chat,true)).skipped,true);assert.equal(called,0);f.chat.characterMemos.settings.excludedTopics=[];await note(f,{fact:'私密计划',localOnly:true});let body;f.c.fetchAiResponse=async(_,b)=>{body=JSON.stringify(b);return '{"notes":[]}'};await f.c.runCharacterMemos(f.chat,true);assert.equal(body.includes('私密计划'),false);});
test('unfinished task is persisted without silently repeating paid calls; failure retry retains evidence',async()=>{const f=fixture();f.c.fetchAiResponse=async()=>{throw Error('offline')};await assert.rejects(f.c.runCharacterMemos(f.chat,true));assert.equal(f.chat.characterMemos.task.status,'failed');assert.equal(f.chat.characterMemos.task.inputs[0].id,'u');assert.equal(f.c.characterMemoTaskStatus(f.chat).retryable,true);f.chat.history[0].content='原话变了';assert.equal(f.c.characterMemoTaskStatus(f.chat).retryable,false);});
test('manual semantic cache is scoped and invalidates on query, settings and fact change',async()=>{const f=fixture();await note(f,{fact:'空调温度太低会难受'});f.chat.characterMemos.settings.semanticRecall=true;f.c.resolveVectorMemoryApi=()=>({url:'https://mock',key:'fake',embeddingModel:'mock'});let calls=0;f.c.requestMemoryEmbeddings=async texts=>{calls++;return texts.map(()=>[1,0])};await f.c.buildCharacterMemoRecallCache(f.chat);assert.equal(f.c.selectCharacterMemos(f.chat).length,1);const count=calls;f.c.getCharacterMemoContext(f.chat);assert.equal(calls,count);f.chat.history.push({id:'next',role:'user',content:'今天去哪里'});assert.equal(f.c.selectCharacterMemos(f.chat).length,0);});
test('fact groups preserve subject, polarity and time; relation view uses references not inferred links',async()=>{const f=fixture(),a=await note(f),b=await note(f,{fact:'用户不怕冷',polarity:'negative'});const groups=f.c.characterMemoFactGroups(f.chat);assert.equal(groups.some(g=>g.ids.includes(a.id)&&g.ids.includes(b.id)),false);assert.equal(f.c.characterMemoRelations(f.chat,a.id).subject,'user');});
test('feedback is local and resettable; browsing does not duplicate memos into journals',async()=>{const f=fixture(),n=await note(f);await f.c.recordCharacterMemoFeedback(f.chat,n.id,'irrelevant');assert.equal(f.chat.characterMemos.feedback.length,1);assert.equal(f.c.queryCharacterMemoRecords(f.chat,{topic:'偏好'}).length,0);assert.equal(f.chat.memoryJournals.length,0);await f.c.clearCharacterMemoFeedback(f.chat);assert.equal(f.chat.characterMemos.feedback.length,0);});
test('external imports are pending, isolated, bounded and never trusted as user statements',async()=>{const f=fixture();const n=await f.c.importExternalCharacterMemo(f.chat,{text:'用户喜欢茶',serviceId:'s',toolName:'read',at:10});assert.equal(n.status,'pending');assert.equal(n.assertionType,'external');assert.equal(f.c.getCharacterMemoContext(f.chat),'');await f.c.changeCharacterMemo(f.chat,n.id,{status:'approved'});assert.equal(f.chat.characterMemos.notes[0].status,'approved');f.chat.myName='其他用户';assert.equal(f.c.characterMemoSourceValid(f.chat,f.chat.characterMemos.notes[0]),false);});
test('save failures roll back trash and batches together',async()=>{const f=fixture(),n=await note(f),before=JSON.stringify(f.chat.characterMemos);f.c.saveData=async()=>{throw Error('disk')};await assert.rejects(f.c.deleteCharacterMemo(f.chat,n.id));assert.equal(JSON.stringify(f.chat.characterMemos),before);});
test('ranking comparison is local and preserves the existing weighting as default',()=>{const f=fixture(),rows=[{id:'a',vector:.99,lexical:0},{id:'b',vector:.6,lexical:1}];const r=f.c.compareCharacterMemoryRanking(rows);assert.deepEqual(Array.from(r.weighted),['b','a']);assert.equal(r.rrf.length,2);assert.equal(rows[0].id,'a');});
test('semantic cache cancellation rejects even when an adapter ignores abort',async()=>{const f=fixture();await note(f);f.chat.characterMemos.settings.semanticRecall=true;f.c.resolveVectorMemoryApi=()=>({url:'https://mock',key:'fake',embeddingModel:'mock'});f.c.requestMemoryEmbeddings=()=>new Promise(()=>{});const controller=new AbortController(),task=f.c.buildCharacterMemoRecallCache(f.chat,{signal:controller.signal});controller.abort();await assert.rejects(task,/取消/);});
test('Chinese evidence quality set distinguishes reports, quotation, hypotheses and negation',()=>{const f=fixture();let correct=0;const cases=[['我喜欢喝茶','喜欢喝茶',true],['我不喜欢咖啡','喜欢咖啡',false],['我朋友喜欢喝茶','喜欢喝茶',false],['假如我喜欢喝茶','喜欢喝茶',false],['小李说：“我喜欢喝茶”','喜欢喝茶',false],['我以前喜欢喝茶','喜欢喝茶',false],['我喜欢喝茶吗？','喜欢喝茶',false],['我最喜欢喝茶，才怪','喜欢喝茶',false],['我一直不喝咖啡','不喝咖啡',true]];for(const [content,fact,expected]of cases){const actual=f.c.characterMemoDirectAssertion(f.chat,{role:'user',content},fact,fact);if(actual===expected)correct++;else assert.fail(content);}assert.equal(correct,cases.length);});
test('batch topic edits are previewed, revisioned, atomic and preserve facts',async()=>{const f=fixture(),n=await note(f),preview=f.c.characterMemoBatchPreview(f.chat,[n.id]);await f.c.batchCharacterMemos(f.chat,preview,'tag',{topics:['生活','健康']});const updated=f.chat.characterMemos.notes[0];assert.equal(updated.fact,n.fact);assert.deepEqual(Array.from(updated.topics),['生活','健康']);assert.equal(updated.revisions.length,1);await assert.rejects(f.c.batchCharacterMemos(f.chat,preview,'tag',{topics:['旧']}),/变化/);});
test('cross-source exact facts can be reviewed as candidates without inferring unknown identities',async()=>{const f=fixture(),n=await note(f);f.chat.memoryJournals=[{id:'tavern',source:'sillytavern',content:n.fact}];const group=f.c.characterMemoFactGroups(f.chat).find(g=>g.ids.includes(n.id));assert.ok(group);assert.equal(group.needsIdentityReview,true);});
test('semantic cache rechecks evidence before each external document batch',async()=>{const f=fixture();const source={id:'char-source',role:'assistant',content:'我计划周末去书店'};f.chat.history.push(source);const n=await note(f,{fact:'角色计划周末去书店',subject:'char'});n.manual=false;n.sources=[{id:source.id,fingerprint:f.c.characterMemoFingerprint(source),quote:source.content}];f.chat.characterMemos.settings.semanticRecall=true;f.c.resolveVectorMemoryApi=()=>({url:'https://mock',key:'fake',embeddingModel:'mock'});let release,calls=0;f.c.requestMemoryEmbeddings=texts=>{calls++;return calls===1?new Promise(r=>release=r):Promise.resolve(texts.map(()=>[1,0]))};const task=f.c.buildCharacterMemoRecallCache(f.chat);source.isHidden=true;release([[1,0]]);await assert.rejects(task,/变化|来源/);assert.equal(calls,1);});
test('retry preserves the exact failed input rather than silently switching to newer history',async()=>{const f=fixture();f.c.fetchAiResponse=async()=>{throw Error('offline')};await assert.rejects(f.c.runCharacterMemos(f.chat,true));f.chat.history.push(...Array.from({length:61},(_,i)=>({id:'new'+i,role:'user',content:'我今天读书'+i})));let ids;f.c.fetchAiResponse=async(_,body)=>{ids=JSON.parse(body[1].content).records.map(x=>x.id);return '{"notes":[]}'};await f.c.retryCharacterMemoTask(f.chat);assert.deepEqual(Array.from(ids),['u']);});
test('purging a suppressed record clears its plaintext while retaining an explicit opaque block',async()=>{const f=fixture(),n=await note(f,{fact:'用户私密的个人爱好'});await f.c.deleteCharacterMemo(f.chat,n.id,true);await f.c.purgeCharacterMemo(f.chat,n.id);const state=f.chat.characterMemos;assert.equal(state.blocked.length,1);assert.ok(state.blocked[0].factHash);assert.equal(JSON.stringify(state).includes('用户私密的个人爱好'),false);});

test('semantic recall invalidates cached embeddings when effective embedding configuration changes',async()=>{
 const changes={provider:'gemini',embeddingTaskMode:'retrieval',queryPrefix:'query: ',documentPrefix:'document: ',url:'https://changed',embeddingModel:'new-model',embeddingDimensions:768,key:'other-account'};
 for(const [field,value] of Object.entries(changes)){
  const f=fixture();await note(f,{fact:'空调温度太低会难受'});f.chat.characterMemos.settings.semanticRecall=true;
  const config={provider:'openai',url:'https://mock',key:'fake',embeddingModel:'mock',embeddingDimensions:512,embeddingTaskMode:'default',queryPrefix:'',documentPrefix:''};
  f.c.resolveVectorMemoryApi=()=>({...config});let calls=0;f.c.requestMemoryEmbeddings=async texts=>{calls++;return texts.map(()=>[1,0]);};
  await f.c.buildCharacterMemoRecallCache(f.chat);assert.equal(f.c.selectCharacterMemos(f.chat).length,1,field+' before change');
  const before=config[field];config[field]=value;assert.equal(f.c.selectCharacterMemos(f.chat).length,0,field+' invalidates recall');
  config[field]=before;assert.equal(f.c.selectCharacterMemos(f.chat).length,0,field+' requires explicit cache rebuild');
  assert.equal(calls,2,field+' invalidation cannot call the API automatically');
  await f.c.buildCharacterMemoRecallCache(f.chat);assert.equal(f.c.selectCharacterMemos(f.chat).length,1,field+' rebuild');
 }
});
test('memo revision and expiry renewal preserve local-only and paused state',async()=>{
    const f=fixture(),n=await note(f,{fact:'原先的约定',expiresAt:Date.now()+3600000});
    await f.c.changeCharacterMemo(f.chat,n.id,{fact:'修改后的约定',localOnly:true,useContext:false});
    let row=f.chat.characterMemos.notes[0];
    await f.c.restoreCharacterMemoRevision(f.chat,n.id,JSON.stringify(row));
    row=f.chat.characterMemos.notes[0];assert.equal(row.fact,'原先的约定');assert.equal(row.localOnly,true);assert.equal(row.useContext,false);
    const expected=JSON.stringify(row),until=Date.now()+7200000;
    await f.c.renewCharacterMemo(f.chat,n.id,expected,until);
    row=f.chat.characterMemos.notes[0];assert.equal(row.expiresAt,until);assert.equal(row.localOnly,true);assert.equal(row.useContext,false);
    await assert.rejects(f.c.renewCharacterMemo(f.chat,n.id,expected,until+1000),/变化/);
});

test('F-199 oversized delete leaves all selected memos intact', async () => {
    const f = fixture();
    const ids = [];
    for (let i = 0; i < 55; i++) ids.push((await note(f, { fact: '合成事实 ' + i })).id);
    const preview = f.c.characterMemoBatchPreview(f.chat, ids);
    await assert.rejects(f.c.batchCharacterMemos(f.chat, preview, 'delete'), /最多删除 50 条/);
    assert.equal(f.c.characterMemoState(f.chat).notes.length, 55);
    assert.equal(f.c.characterMemoState(f.chat).trash.length, 0);
    await f.c.batchCharacterMemos(f.chat, f.c.characterMemoBatchPreview(f.chat, ids.slice(0, 50)), 'delete');
    assert.equal(f.c.characterMemoState(f.chat).notes.length, 5);
    assert.equal(f.c.characterMemoState(f.chat).trash.length, 50);
});

test('F-201 an edited source outside the first batch stays eligible for the next batch', async () => {
    const { c, chat } = fixture();
    await c.runCharacterMemos(chat, true);
    const edited = chat.history[0];
    const oldFingerprint = c.characterMemoFingerprint(edited);
    chat.history = Array.from({ length: 31 }, (_, i) =>
        ({ id: 'new' + i, role: 'user', content: '新原话 ' + i, timestamp: i + 1 }));
    edited.timestamp = 100;
    edited.content = '后来改过的原话';
    chat.history.push(edited);
    const batches = [];
    c.fetchAiResponse = async (_, body) => {
        batches.push(JSON.parse(body[1].content).records.map(row => row.id));
        return '{"notes":[]}';
    };
    await c.runCharacterMemos(chat, true);
    assert.equal(batches[0].length, 30);
    assert.ok(!batches[0].includes(edited.id));
    assert.equal(Object.values(chat.characterMemos.processed)[0][edited.id], oldFingerprint);
    await c.runCharacterMemos(chat, true);
    assert.deepEqual(batches[1], ['new30', edited.id]);
    assert.equal(Object.values(chat.characterMemos.processed)[0][edited.id], c.characterMemoFingerprint(edited));
});
