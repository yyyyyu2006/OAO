const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
function fixture(){let saved='';const c=vm.createContext({localStorage:{getItem:()=>saved,setItem:(_,v)=>saved=v},Date,console});vm.runInContext(fs.readFileSync(require('node:path').join(__dirname,'../js/modules/request_memory_diagnostics.js'),'utf8'),c);return c.UvURequestDiagnostics;}
test('actual request diagnostics default off, retain no payload, isolate archive and do not mutate request',()=>{
 const d=fixture(),chat={id:'c',activeArchiveId:'a',myPersona:'u'},body={messages:[{role:'system',content:'标题：饮食\n内容：PRIVATE_FACT\nMEMOS\nVECTOR'},{role:'user',content:[{type:'text',text:'今天'}, {type:'image_url',image_url:{url:'data:image/png;base64,SECRET'}}]}]};
 assert.equal(d.begin(chat,'private',body),null);d.setEnabled(true);const before=JSON.stringify(body);
 const ticket=d.begin(chat,'private',body,{blocks:{memo:'MEMOS',vector:'VECTOR',mcp:'absent'},journals:[{id:'j',title:'饮食',fragment:'标题：饮食\n内容：PRIVATE_FACT'},{id:'missing',fragment:'NO'}]});d.finish(ticket,'completed');
 const report=d.get(chat,'private');assert.equal(report.status,'completed');assert.equal(report.fields.length,2);assert.equal(report.opaqueParts,1);assert.equal(report.blocks.find(b=>b.kind==='mcp').matched,false);assert.equal(report.journals[0].matched,true);assert.equal(report.journals[1].matched,false);
 assert.doesNotMatch(JSON.stringify(report),/PRIVATE_FACT|MEMOS|VECTOR|SECRET/);assert.equal(JSON.stringify(body),before);
 chat.activeArchiveId='b';assert.equal(d.get(chat,'private'),null);chat.activeArchiveId='a';chat.myPersona='different';assert.equal(d.get(chat,'private'),null);
});
test('visual and sticker diagnostic blocks record attachment counts without retaining private data', () => {
    const d = fixture(), chat = { id: 'char' };
    d.setEnabled(true);
    d.begin(chat, 'private', { messages: [{ role: 'system', content: 'PIC_TEXT ALBUM_TEXT STICKER_TEXT' }] }, { blocks: {
        visualMemory: { fragment: 'PIC_TEXT', attached: 2 }, visualReferenceAlbum: { fragment: 'ALBUM_TEXT', attached: false }, stickerKnowledge: 'STICKER_TEXT'
    } });
    const report = d.get(chat);
    assert.equal(report.blocks.find(item => item.kind === 'visualMemory').attached, 2);
    assert.equal(report.blocks.find(item => item.kind === 'visualReferenceAlbum').matched, true);
    assert.equal(report.blocks.find(item => item.kind === 'stickerKnowledge').matched, true);
    assert.doesNotMatch(JSON.stringify(report), /PIC_TEXT|ALBUM_TEXT|STICKER_TEXT/);
});

test('secondary prompt sources are reported separately without retaining their text', () => {
 const d=fixture(),chat={id:'char'};d.setEnabled(true);
 const body={messages:[{role:'system',content:'AUTONOMOUS_NOTE\nCOMMITMENT_CUE\n<secondary_life_context>APP_EVENT</secondary_life_context>'}]};
 d.begin(chat,'private',body,{blocks:{autonomousMemo:'AUTONOMOUS_NOTE',memoryCommitmentCue:'COMMITMENT_CUE',lifeBus:'<secondary_life_context>APP_EVENT</secondary_life_context>'}});
 const report=d.get(chat),blocks=Object.fromEntries(report.blocks.map(item=>[item.kind,item]));
 for(const kind of ['autonomousMemo','memoryCommitmentCue','lifeBus'])assert.equal(blocks[kind].matched,true);
 assert.doesNotMatch(JSON.stringify(report),/AUTONOMOUS_NOTE|COMMITMENT_CUE|APP_EVENT/);
});

test('fact replacement diagnostic retains direction outcome and query time without fact text',()=>{
 const d=fixture(),chat={id:'c',activeArchiveId:'a'};d.setEnabled(true);
 const ticket=d.begin(chat,'private',{messages:[]},{memoryFactReplacement:{queryMode:'current',triggered:true,relations:[
  {supersedingId:'new-journal',supersededId:'old-journal',oldSuppressed:true,oldAnnotated:false,effectiveDate:'2026-03-12',fact:'PRIVATE FACT'}
 ]}});d.finish(ticket,'completed');
 const report=d.get(chat,'private');assert.equal(JSON.stringify(report.memoryFactReplacement),JSON.stringify({queryMode:'current',triggered:true,relations:[
  {supersedingId:'new-journal',supersededId:'old-journal',oldSuppressed:true,oldAnnotated:false,effectiveDate:'2026-03-12'}
 ]}));assert.doesNotMatch(JSON.stringify(report),/PRIVATE FACT/);
});
test('diagnostic clear and opt-out reject late responses; old request cannot replace latest',()=>{
 const d=fixture(),c={id:'c',activeArchiveId:'a'},body={contents:[{role:'user',parts:[{text:'chat'}]}],system_instruction:{parts:[{text:'system'}]}};d.setEnabled(true);
 const first=d.begin(c,'private',body),second=d.begin(c,'private',body);d.finish(second,'completed');d.finish(first,'failed');assert.equal(d.get(c,'private').status,'completed');
 d.clear(c,'private');d.finish(second,'failed');assert.equal(d.get(c,'private'),null);
 const last=d.begin(c,'private',body);d.setEnabled(false);d.setEnabled(true);d.finish(last,'completed');assert.equal(d.get(c,'private'),null);
});
test('diagnostics bound details while counting final Gemini fields without invoking retrieval',()=>{
 const d=fixture(),c={id:'c'};d.setEnabled(true);const body={contents:Array.from({length:600},()=>({role:'user',parts:[{text:'x'}]})),system_instruction:{parts:[{text:'VECTOR'}]}};
 d.begin(c,'private',body,{blocks:{vector:'VECTOR'}});const r=d.get(c,'private');assert.equal(r.textChars,606);assert.equal(r.fieldCount,601);assert.ok(r.fields.length<=256);assert.equal(r.truncated,true);assert.equal(r.blocks.find(b=>b.kind==='vector').matched,true);
});
test('diagnostic retention expires, bounds chat count, and limits scan without claiming absence',()=>{
 const d=fixture();d.setEnabled(true);const first={id:'first'};d.begin(first,'private',{messages:[{role:'user',content:'hello'}]});
 for(let i=0;i<16;i++)d.begin({id:String(i)},'private',{messages:[]});assert.equal(d.get(first),null);
 const chat={id:'huge'},fragment='AFTER_LIMIT';d.begin(chat,'private',{messages:[{role:'system',content:'x'.repeat(2*1024*1024)+fragment}]},{blocks:{memo:fragment}});const r=d.get(chat);assert.equal(r.truncated,true);assert.equal(r.blocks[0].matched,null);
 const now=Date.now;try{Date.now=()=>now()+3600001;assert.equal(d.get(chat),null);}finally{Date.now=now;}
});

function prepareRecall(d, chat, source = 'book') {
    const ticket = d.startRecall(chat, 'private');
    d.updateRecall(ticket, 'prepared', 'prepared', { eligible: 2, prepared: 1 });
    const body = { messages: [{ role: 'system', content: 'PRIVATE_CONTEXT' }] };
    const options = { recallTicket: ticket, blocks: { vector: 'PRIVATE_CONTEXT' },
        vectorSources: [{ id: source, revision: '1:2:3', content: 'PRIVATE_CONTENT' }] };
    return { ticket, body, options };
}

test('recall attempt compares the actual provider text and keeps only bounded metadata', () => {
    const d = fixture(), chat = { id: 'c', activeArchiveId: 'a', history: [] };
    assert.equal(d.startRecall(chat, 'private'), null);
    d.setEnabled(true);
    const missing = prepareRecall(d, chat);
    const missingBody = { messages: [{ role: 'user', content: 'PRIVATE_CONTEXT' }] };
    d.begin(chat, 'private', missingBody, missing.options);
    d.finishRecall(missing.ticket, chat, 'private', 'completed');
    const applied = prepareRecall(d, chat);
    const before = JSON.stringify(applied.body);
    const dispatch = d.begin(chat, 'private', applied.body, applied.options);
    d.finish(dispatch, 'completed');
    d.finishRecall(applied.ticket, chat, 'private', 'completed');
    const [row, noMatch] = d.getRecalls(chat);
    assert.equal(JSON.stringify(applied.body), before);
    assert.equal(row.attemptId, d.get(chat).attemptId);
    assert.equal(row.phase, 'applied');
    assert.equal(row.applied, 1);
    assert.equal(row.delivery, 'completed');
    assert.equal(noMatch.phase, 'not-applied');
    assert.equal(noMatch.applied, 0);
    assert.equal(noMatch.sources.length, 0);
    assert.doesNotMatch(JSON.stringify(row), /PRIVATE_CONTEXT|PRIVATE_CONTENT/);
    assert.equal(d.flagRecall(chat, 'private', row.attemptId, 'book', '1:2:4'), false);
    assert.equal(d.flagRecall(chat, 'private', row.attemptId, 'book', '1:2:3'), true);
    assert.equal(d.getRecalls(chat)[0].sources[0].irrelevant, true);
    assert.equal(d.flagRecall(chat, 'private', row.attemptId, 'book', '1:2:3'), false);
});

test('older dispatch and late results stay on their own attempt and cannot replace a newer request report', () => {
    const d = fixture(), chat = { id: 'c', activeArchiveId: 'a', history: [] };
    d.setEnabled(true);
    const older = prepareRecall(d, chat, 'older'), newer = prepareRecall(d, chat, 'newer');
    const newestDispatch = d.begin(chat, 'private', newer.body, newer.options);
    d.finish(newestDispatch, 'completed');
    d.finishRecall(newer.ticket, chat, 'private', 'completed');
    assert.equal(d.begin(chat, 'private', older.body, older.options), null);
    d.finishRecall(older.ticket, chat, 'private', 'failed');
    d.updateRecall(older.ticket, 'prepared', 'cache');
    assert.equal(d.get(chat).attemptId, newer.ticket.attemptId);
    const [latest, first] = d.getRecalls(chat);
    assert.equal(latest.sources[0].id, 'newer');
    assert.equal(latest.delivery, 'completed');
    assert.equal(first.sources[0].id, 'older');
    assert.equal(first.delivery, 'failed');
});

test('recall records expire, respect role and archive scope, and discard pending records when disabled', () => {
    const d = fixture(), chat = { id: 'c', activeArchiveId: 'a', myPersona: 'one', history: [] };
    d.setEnabled(true);
    const wrongBranch = prepareRecall(d, chat);
    chat.history = [];
    assert.equal(d.begin(chat, 'private', wrongBranch.body, wrongBranch.options), null);
    d.finishRecall(wrongBranch.ticket, chat, 'private', 'failed');
    assert.equal(d.getRecalls(chat)[0].phase, 'stale');
    for (let i = 0; i < 20; i++) {
        const ticket = d.startRecall(chat, 'private');
        d.finishRecall(ticket, chat, 'private', 'cancelled');
    }
    assert.equal(d.getRecalls(chat).length, 20);
    assert.ok(d.getRecalls(chat).every(row => row.phase === 'cancelled'));
    assert.equal(d.getRecalls(chat, 'group').length, 0);
    assert.equal(d.getRecalls({ ...chat, id: 'other' }).length, 0);
    assert.equal(d.getRecalls({ ...chat, activeArchiveId: 'b' }).length, 0);
    assert.equal(d.getRecalls({ ...chat, myPersona: 'two' }).length, 0);
    const pending = prepareRecall(d, chat);
    d.setEnabled(false);
    d.setEnabled(true);
    assert.equal(d.begin(chat, 'private', pending.body, pending.options), null);
    assert.equal(d.getRecalls(chat).length, 0);
    prepareRecall(d, chat);
    const now = Date.now;
    try {
        Date.now = () => now() + 3600001;
        assert.equal(d.getRecalls(chat).length, 0);
    } finally { Date.now = now; }
});

test('preserve empty outcomes and distinguish scan limits from confirmed absence', () => {
    const d = fixture(), chat = { id: 'c' };
    d.setEnabled(true);
    for (const [phase, reason] of [
        ['disabled', 'disabled'], ['skipped', 'greeting'], ['no-sources', 'no-sources'],
        ['no-pass', 'index-budget'], ['no-pass', 'similarity'], ['no-pass', 'rerank-empty'],
        ['failed', 'configuration'], ['failed', 'pipeline-budget'], ['failed', 'timeout']
    ]) {
        const ticket = d.startRecall(chat, 'private');
        d.updateRecall(ticket, phase, reason);
        d.begin(chat, 'private', { messages: [{ role: 'system', content: 'normal' }] }, { recallTicket: ticket });
        d.finishRecall(ticket, chat, 'private', 'completed');
        const [row] = d.getRecalls(chat);
        assert.equal(row.phase, phase);
        assert.equal(row.reason, reason);
        assert.equal(row.applied, 0);
    }
    const { ticket, options } = prepareRecall(d, chat);
    const body = { system_instruction: { parts: [{ text: 'x'.repeat(2 * 1024 * 1024) + 'PRIVATE_CONTEXT' }] }, contents: [] };
    d.begin(chat, 'private', body, options);
    d.finishRecall(ticket, chat, 'private', 'completed');
    assert.equal(d.getRecalls(chat)[0].reason, 'scan-limit');
});
