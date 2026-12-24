'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
function fixture(){const c=vm.createContext({Date,Intl,console,structuredClone,AbortController,DOMException,setTimeout,clearTimeout,crypto:require('node:crypto').webcrypto,db:{characters:[],apiSettings:{url:'https://fixture.test',key:'fixture',model:'test'}},calls:0,persisted:new Map()});c.window=c;c.dexieDB={globalSettings:{get:async key=>c.persisted.has(key)?structuredClone(c.persisted.get(key)):undefined,put:async row=>{const copy=structuredClone(row);c.persisted.set(row.key,copy);}},transaction:async(...a)=>a.at(-1)()};c.runDataPersistence=f=>f();c.buildChatApiRequest=(api,messages)=>({requestBody:{messages},headers:{},endpoint:api.url});c.fetchAiResponse=async()=>{c.calls++;return JSON.stringify({events:[{title:'备课',start:'2026-11-07',end:'2026-11-07',time:'09:00',endTime:'10:00'}],mood:{mood:'calm'}});};
for(const f of ['calendar_core.js','calendar_ai.js']){const p=path.join(__dirname,'../js/modules',f);if(fs.existsSync(p))vm.runInContext(fs.readFileSync(p,'utf8'),c);}c.chat={id:'a',activeArchiveId:'one',persona:'教师',realName:'甲',history:[{id:'m1',role:'user',content:'明天见'}]};c.db.characters=[c.chat];return c;}
test('calendar AI disabled after-reply path makes zero external calls',async()=>{const c=fixture();assert.ok(c.UvUCalendarAI);await c.UvUCalendarAI.afterReply(c.chat);assert.equal(c.calls,0);assert.equal(c.UvUCalendar.context(c.chat),'');});
test('calendar distinguishes a real planning timeout from a newly edited conversation', async () => {
    const c = fixture(), C = c.UvUCalendar, A = c.UvUCalendarAI, key = C.owner(c.chat);
    await C.saveProfile(key, {autonomy:true});
    let expire;
    c.setTimeout = (fn, ms) => { if (ms === 45000) expire = fn; };
    c.fetchAiResponse = async (...args) => {
        const {signal} = args.at(-1);
        expire();
        signal.throwIfAborted();
    };
    await assert.rejects(A.afterReply(c.chat), { name:'TimeoutError' });
    assert.match(A.status(key), /超时/);
    c.fetchAiResponse = async () => { c.chat.history[0].content = '计划改变'; return '{"events":[]}'; };
    await assert.rejects(A.afterReply(c.chat), { name:'AbortError' });
    assert.match(A.status(key), /取消/);
    assert.deepEqual(Array.from(C.state().events),[]);
});

test('calendar generation and adjustment allow a free day without copying a fixed occupation', async () => {
    const c = fixture(), C = c.UvUCalendar, A = c.UvUCalendarAI;
    const owner = C.owner(c.chat), date = C.addDays(C.today(), 1);
    c.chat.persona = '夜班摄影师';
    await C.saveProfile(owner, { autonomy: true, routine: '上午休息' });
    let messages;
    c.fetchAiResponse = async (_api, body) => {
        messages = body.messages;
        return '{"events":[]}';
    };
    for (const update of [false, true]) {
        const proposal = await A.generate(c.chat, date, undefined, { update });
        const instruction = messages[0].content, input = JSON.parse(messages[1].content);
        assert.doesNotMatch(instruction, /备课/);
        assert.match(instruction, /日程表示计划/);
        assert.ok(instruction.includes('{"events":[]}'));
        assert.match(instruction, update ? /对话明确支持/ : /只新增/);
        assert.equal(input.character.persona, c.chat.persona);
        assert.equal(input.routine, '上午休息');
        assert.equal(input.recentConversation.length, update ? 1 : 0);
        assert.equal(proposal.events.length, 0);
        assert.equal(proposal.mood, null);
        const result = await A.apply(c.chat, proposal);
        assert.equal(result.saved, 0);
        assert.equal(C.state().events.length, 0);
        assert.equal(C.state().moods.length, 0);
        assert.equal(C.profile(owner).generatedDates.includes(date), false);
    }
});

test('important dates stay out of planner input and never block a scheduled activity',async()=>{
 const c=fixture(), C=c.UvUCalendar, owner=C.owner(c.chat);
 await C.saveEvent({owner,title:'private birthday',kind:'birthday',start:'2020-11-07',repeat:'yearly'});
 let messages;c.fetchAiResponse=async(api,body)=>{messages=body.messages;return JSON.stringify({events:[{title:'work',time:'09:00',endTime:'10:00'}]});};
 const proposal=await c.UvUCalendarAI.generate(c.chat,'2026-11-07');assert.doesNotMatch(JSON.stringify(messages),/private birthday/);
 const result=await c.UvUCalendarAI.apply(c.chat,proposal);assert.equal(result.saved,1);assert.equal(result.skipped,0);assert.equal(C.state().events.length,2);
});
test('autonomy cannot delete an unlocked future important date by guessed identifier',async()=>{
 const c=fixture(),C=c.UvUCalendar,owner=C.owner(c.chat),date=C.addDays(C.today(),1);
 const e=await C.saveEvent({owner,title:'private',kind:'important',start:date});await C.saveProfile(owner,{autonomy:true});
 c.fetchAiResponse=async()=>JSON.stringify({events:[{action:'delete',id:e.id}]});
 const p=await c.UvUCalendarAI.generate(c.chat,date,undefined,{update:true});await assert.rejects(c.UvUCalendarAI.apply(c.chat,p),/重要日/);assert.equal(C.state().events.length,1);
});
test('calendar AI proposals require explicit apply and cannot replace locked events',async()=>{const c=fixture(),C=c.UvUCalendar,A=c.UvUCalendarAI;assert.ok(A);await C.saveEvent({owner:C.owner(c.chat),title:'锁定工作',start:'2026-11-07',end:'2026-11-07',time:'11:00',endTime:'12:00',locked:true});const p=await A.generate(c.chat,'2026-11-07');assert.equal(C.state().events.length,1);await A.apply(c.chat,p);assert.deepEqual(Array.from(C.state().events,e=>e.title),['锁定工作','备课']);await assert.rejects(A.apply(c.chat,p),/失效|保存|变化/);});
test('calendar AI archive switch and manual edits invalidate in-flight proposals',async()=>{const c=fixture(),A=c.UvUCalendarAI,C=c.UvUCalendar;assert.ok(A);const p=await A.generate(c.chat,'2026-11-07');c.chat.activeArchiveId='two';await assert.rejects(A.apply(c.chat,p),/变化|失效/);c.chat.activeArchiveId='one';const q=await A.generate(c.chat,'2026-11-07');await C.saveMood({owner:'user',date:'2026-11-07',mood:'happy'});await assert.rejects(A.apply(c.chat,q),/变化|失效/);});
test('calendar AI rejects foreign updates and never lets response fields enable sharing',async()=>{const c=fixture(),A=c.UvUCalendarAI,C=c.UvUCalendar;assert.ok(A);c.fetchAiResponse=async()=>JSON.stringify({events:[{owner:'user',title:'越权',start:'2026-11-07',end:'2026-11-07'}],shareHealth:true});const p=await A.generate(c.chat,'2026-11-07');await A.apply(c.chat,p);assert.equal(C.state().events[0].owner,C.owner(c.chat));assert.equal(C.profile(C.owner(c.chat)).shareHealth,false);});
test('calendar AI malformed output leaves records unchanged',async()=>{const c=fixture(),A=c.UvUCalendarAI;assert.ok(A);c.fetchAiResponse=async()=>'{bad';await assert.rejects(A.generate(c.chat,'2026-11-07'),/格式|JSON/);assert.equal(c.UvUCalendar.state().events.length,0);});

test('calendar AI preview date cannot be changed before applying',async()=>{const c=fixture(),A=c.UvUCalendarAI,p=await A.generate(c.chat,'2026-11-07');await assert.rejects(A.apply(c.chat,{...p,date:'2026-11-08'}),/变化|失效/);assert.equal(c.UvUCalendar.state().events.length,0);});
test('calendar AI rejects malformed candidate times before preview and reports conflicts',async()=>{const c=fixture(),A=c.UvUCalendarAI,C=c.UvUCalendar;c.fetchAiResponse=async()=>JSON.stringify({events:[{title:'bad',time:'29:00',endTime:'30:00'}]});await assert.rejects(A.generate(c.chat,'2026-11-07'),/时间/);c.fetchAiResponse=async()=>JSON.stringify({events:[{title:'conflict',time:'09:00',endTime:'10:00'}]});await C.saveEvent({owner:C.owner(c.chat),title:'existing',start:'2026-11-07',time:'09:00',endTime:'10:00'});const p=await A.generate(c.chat,'2026-11-07');const result=await A.apply(c.chat,p);assert.equal(result.skipped,1);assert.match(A.status(C.owner(c.chat)),/跳过1/);assert.equal(C.state().events.length,1);});

test('calendar AI rechecks owner after waiting in shared persistence queue',async()=>{const c=fixture(),A=c.UvUCalendarAI,p=await A.generate(c.chat,'2026-11-07');let flush;c.runDataPersistence=f=>new Promise((resolve,reject)=>{flush=()=>Promise.resolve().then(f).then(resolve,reject);});const saving=A.apply(c.chat,p);await new Promise(setImmediate);c.chat.activeArchiveId='two';await flush();await assert.rejects(saving,/变化|存档/);assert.equal(c.db.calendarData,undefined);});

test('calendar autonomy tolerates a director without its internal cleaner',async()=>{const c=fixture(),C=c.UvUCalendar;c.VoiceDirector={};await C.saveProfile(C.owner(c.chat),{autonomy:true});c.fetchAiResponse=async()=>JSON.stringify({events:[]});await c.UvUCalendarAI.generate(c.chat,'2026-11-07',undefined,{update:true});assert.equal(c.calls,0);});
test('manual proposal can opt out of AI mood independently of events',async()=>{const c=fixture(),p=await c.UvUCalendarAI.generate(c.chat,'2026-11-07');await c.UvUCalendarAI.apply(c.chat,{...p,includeMood:false});assert.equal(c.UvUCalendar.state().events.length,1);assert.equal(c.UvUCalendar.state().moods.length,0);});

test('optional schedule review queues automatic proposals without changing records or repeating calls',async()=>{
    const c=fixture(),C=c.UvUCalendar,A=c.UvUCalendarAI,key=C.owner(c.chat);
    await C.saveProfile(key,{autoGenerate:true,reviewChanges:true});
    await A.afterReply(c.chat);
    assert.equal(C.state().events.length,0);assert.equal(C.state().moods.length,0);
    const proposals=A.pending(c.chat);assert.equal(proposals.length,1);
    proposals[0].events[0].title='tampered';assert.equal(A.pending(c.chat)[0].events[0].title,'备课');
    c.chat.history.push({id:'next',role:'assistant',content:'新回复'});
    await A.afterReply(c.chat);assert.equal(A.pending(c.chat).length,1,'obsolete proposal replaced after new conversation');
    const current=A.pending(c.chat)[0];await A.apply(c.chat,{...current,includeMood:false});
    assert.equal(C.state().events.length,1);assert.equal(A.pending(c.chat).length,0);
});
test('pending calendar review can be discarded and is invalidated by archive and manual changes',async()=>{
    const c=fixture(),C=c.UvUCalendar,A=c.UvUCalendarAI,key=C.owner(c.chat);
    await C.saveProfile(key,{autoGenerate:true,reviewChanges:true});await A.afterReply(c.chat);
    const p=A.pending(c.chat)[0];A.discard(c.chat,p.token);assert.equal(A.pending(c.chat).length,0);assert.equal(C.state().events.length,0);
    c.chat.history.push({id:'next',role:'user',content:'安排'});await A.afterReply(c.chat);
    c.chat.activeArchiveId='two';assert.equal(A.pending(c.chat).length,0);c.chat.activeArchiveId='one';
    await C.saveMood({owner:'user',date:C.today(),mood:'happy'});assert.equal(A.pending(c.chat).length,0);
});
test('duplicate selected calendar action cannot be applied twice',async()=>{
    const c=fixture(),A=c.UvUCalendarAI,p=await A.generate(c.chat,'2026-11-07');
    await assert.rejects(A.apply(c.chat,{...p,events:[p.events[0],p.events[0]]}),/重复|变化/);
    assert.equal(c.UvUCalendar.state().events.length,0);
});

test('changing user persona invalidates pending independent schedule analysis',async()=>{
    const c=fixture(),A=c.UvUCalendarAI;let release;c.fetchAiResponse=()=>new Promise(r=>release=r);
    const waiting=A.generate(c.chat,'2026-11-07');c.chat.myPersona='另一位用户';release(JSON.stringify({events:[{title:'旧用户的约定'}]}));
    await assert.rejects(waiting,/角色|记录|变化/);assert.equal(c.UvUCalendar.state().events.length,0);
});

function calendarSession(c){
    const values=new Map();c.sessionStorage={getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
    const reload=()=>{c.db=JSON.parse(JSON.stringify(c.db));c.chat=c.db.characters[0];vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/modules/calendar_ai.js'),'utf8'),c);};
    return {values,reload};
}
test('an empty automatic day completes once per archive and day, with or without review', async () => {
    for (const reviewChanges of [true, false]) {
        const c = fixture(), session = calendarSession(c), C = c.UvUCalendar, owner = C.owner(c.chat);
        await C.saveProfile(owner, { autoGenerate: true, reviewChanges });
        delete c.db.calendarData.profiles[0].generatedDates;
        c.persisted.get('calendarData').value = structuredClone(c.db.calendarData);
        const first = C.today();
        c.fetchAiResponse = async () => { c.calls++; return '{"events":[]}'; };
        await c.UvUCalendarAI.afterReply(c.chat);
        assert.equal(c.UvUCalendarAI.pending(c.chat).length, 0);
        assert.equal(session.values.size, 0);
        assert.deepEqual(Array.from(C.profile(owner).generatedDates), [first]);
        const revision = C.state().revision;
        c.chat.history.push({ id: 'new', role: 'assistant', content: '晚安' });
        await c.UvUCalendarAI.afterReply(c.chat);
        session.reload();
        await c.UvUCalendarAI.afterReply(c.chat);
        assert.equal(c.calls, 1);
        assert.equal(C.state().revision, revision);
        assert.equal(C.state().events.length + C.state().moods.length, 0);
        C.today = () => C.addDays(first, 1);
        await c.UvUCalendarAI.afterReply(c.chat);
        assert.equal(c.calls, 2);
        assert.deepEqual(Array.from(C.profile(owner).generatedDates), [first, C.today()]);
        c.chat.activeArchiveId = 'two';
        await C.saveProfile(C.owner(c.chat), { autoGenerate: true, reviewChanges });
        await c.UvUCalendarAI.afterReply(c.chat);
        assert.equal(c.calls, 3);
        assert.deepEqual(Array.from(C.profile(C.owner(c.chat)).generatedDates), [C.today()]);
    }
});

test('empty adjustments avoid reviews and writes, while manual mood wins over a daily suggestion', async () => {
    const c = fixture(), C = c.UvUCalendar, A = c.UvUCalendarAI, owner = C.owner(c.chat);
    await C.saveProfile(owner, { autoGenerate: true, autonomy: true, reviewChanges: true });
    await C.saveMood({ owner, date: C.today(), mood: 'happy', note: '手动记录' });
    c.fetchAiResponse = async () => '{"events":[],"mood":{"mood":"tired"}}';
    await A.afterReply(c.chat);
    assert.equal(A.pending(c.chat).length, 0);
    assert.equal(C.profile(owner).generatedDates.includes(C.today()), true);
    const saved = C.state();
    assert.equal(saved.moods[0].note, '手动记录');
    c.fetchAiResponse = async () => { c.calls++; return '{"events":[]}'; };
    for (const id of ['a2', 'a3']) {
        c.chat.history.push({ id, role: 'assistant', content: '有空再说' });
        await Promise.all([A.afterReply(c.chat), A.afterReply(c.chat)]);
        assert.equal(A.pending(c.chat).length, 0);
    }
    assert.equal(c.calls, 2);
    assert.deepEqual(C.state(), saved);
    await A.apply(c.chat, await A.generate(c.chat, C.addDays(C.today(), 1)));
    assert.deepEqual(C.state(), saved);
});

test('automatic days with only overlapping proposals keep existing events and stop retrying after acceptance', async () => {
    for (const reviewChanges of [false, true]) {
        const c = fixture(), session = calendarSession(c), C = c.UvUCalendar, owner = C.owner(c.chat);
        await C.saveProfile(owner, { autoGenerate: true, reviewChanges });
        await C.saveEvent({ owner, title: '上课', start: C.today(), time: '09:00', endTime: '10:00', locked: true });
        const original = C.state().events;
        c.fetchAiResponse = async () => {
            c.calls++;
            return '{"events":[{"title":"研讨","time":"09:30","endTime":"10:30"}]}';
        };
        await c.UvUCalendarAI.afterReply(c.chat);
        if (reviewChanges) {
            assert.equal(C.profile(owner).generatedDates.includes(C.today()), false);
            session.reload();
            const [proposal] = c.UvUCalendarAI.pending(c.chat);
            const result = await c.UvUCalendarAI.apply(c.chat, proposal);
            assert.equal(result.skipped, 1);
        }
        c.chat.history.push({ id: 'another', role: 'assistant', content: '回头见' });
        await c.UvUCalendarAI.afterReply(c.chat);
        assert.equal(c.calls, 1);
        assert.deepEqual(C.state().events, original);
        assert.equal(c.UvUCalendarAI.pending(c.chat).length, 0);
        assert.equal(C.profile(owner).generatedDates.includes(C.today()), true);
    }
});

test('invalid or failed automatic results remain retryable and never mark a day as complete', async () => {
    const c = fixture(), C = c.UvUCalendar, A = c.UvUCalendarAI, owner = C.owner(c.chat);
    await C.saveProfile(owner, { autoGenerate: true });
    const before = C.state();
    for (const response of ['bad', '{"events":[],"mood":{"mood":"unknown"}}']) {
        c.fetchAiResponse = async () => response;
        await assert.rejects(A.afterReply(c.chat), /日程/);
        assert.deepEqual(C.state(), before);
    }
    c.fetchAiResponse = async () => '{"events":[]}';
    c.runDataPersistence = async () => { throw new Error('模拟写入失败'); };
    await assert.rejects(A.afterReply(c.chat), /写入失败/);
    assert.deepEqual(C.state(), before);
    c.runDataPersistence = task => task();
    await A.afterReply(c.chat);
    assert.equal(C.profile(owner).generatedDates.includes(C.today()), true);
});

test('an automatic mood by itself still requires approval and an unchecked preview remains eligible', async () => {
    const c = fixture(), C = c.UvUCalendar, A = c.UvUCalendarAI, owner = C.owner(c.chat);
    await C.saveProfile(owner, { autoGenerate: true, reviewChanges: true });
    c.fetchAiResponse = async () => '{"events":[],"mood":{"mood":"happy"}}';
    const before = C.state();
    await A.afterReply(c.chat);
    assert.equal(A.pending(c.chat).length, 1);
    await A.apply(c.chat, { ...A.pending(c.chat)[0], includeMood: false });
    assert.deepEqual(C.state(), before);
    c.chat.history.push({ id: 'another', role: 'assistant', content: '下次见' });
    await A.afterReply(c.chat);
    await A.apply(c.chat, A.pending(c.chat)[0]);
    assert.equal(C.state().moods.length, 1);
    assert.equal(C.profile(owner).generatedDates.includes(C.today()), true);
});

test('calendar pending review survives same-tab reload without another request and clears after apply',async()=>{
    const c=fixture(),session=calendarSession(c),key=c.UvUCalendar.owner(c.chat);
    await c.UvUCalendar.saveProfile(key,{autoGenerate:true,reviewChanges:true});await c.UvUCalendarAI.afterReply(c.chat);
    const token=c.UvUCalendarAI.pending(c.chat)[0].token;session.reload();
    const restored=c.UvUCalendarAI.pending(c.chat);assert.equal(restored.length,1);assert.equal(restored[0].token,token);assert.equal(c.calls,1);
    await c.UvUCalendarAI.apply(c.chat,restored[0]);session.reload();assert.equal(c.UvUCalendarAI.pending(c.chat).length,0);assert.equal(c.UvUCalendar.state().events.length,1);
});
test('restored calendar review rejects changed sources, revision, owner and malformed storage',async()=>{
    for(const change of [c=>c.chat.myPersona='new',c=>c.chat.persona='new',c=>c.chat.history[0].isWithdrawn=true,c=>c.chat.activeArchiveId='two',c=>c.db.calendarData.revision++]){
        const c=fixture(),session=calendarSession(c);await c.UvUCalendar.saveProfile(c.UvUCalendar.owner(c.chat),{autoGenerate:true,reviewChanges:true});await c.UvUCalendarAI.afterReply(c.chat);
        change(c);session.reload();assert.equal(c.UvUCalendarAI.pending(c.chat).length,0);assert.equal(c.UvUCalendar.state().events.length,0);
    }
    const c=fixture(),session=calendarSession(c);await c.UvUCalendar.saveProfile(c.UvUCalendar.owner(c.chat),{autoGenerate:true,reviewChanges:true});await c.UvUCalendarAI.afterReply(c.chat);
    assert.equal(session.values.size,1);const key=[...session.values.keys()][0];session.values.set(key,'{bad');session.reload();assert.equal(c.UvUCalendarAI.pending(c.chat).length,0);
});
test('calendar deferred review tolerates unavailable storage and discard never resurrects on reload',async()=>{
    const c=fixture(),session=calendarSession(c);await c.UvUCalendar.saveProfile(c.UvUCalendar.owner(c.chat),{autoGenerate:true,reviewChanges:true});await c.UvUCalendarAI.afterReply(c.chat);
    const p=c.UvUCalendarAI.pending(c.chat)[0];c.UvUCalendarAI.discard(c.chat,p.token);session.reload();assert.equal(c.UvUCalendarAI.pending(c.chat).length,0);
    c.sessionStorage={getItem(){throw Error('denied')},setItem(){throw Error('quota')},removeItem(){throw Error('denied')}};session.reload();
    await c.UvUCalendarAI.afterReply(c.chat);assert.equal(c.UvUCalendarAI.pending(c.chat).length,1);assert.match(c.UvUCalendarAI.status(c.UvUCalendar.owner(c.chat)),/仅本页/);
});
test('calendar restored proposals reject malformed actions and expired storage',async()=>{
    for(const mutate of [r=>r.proposal.events[0].time='99:00',r=>r.proposal.events[0].action='delete',r=>r.proposal.mood={mood:'unknown',note:''},r=>r.at-=25*60*60*1000]){
        const c=fixture(),session=calendarSession(c);await c.UvUCalendar.saveProfile(c.UvUCalendar.owner(c.chat),{autoGenerate:true,reviewChanges:true});await c.UvUCalendarAI.afterReply(c.chat);
        const key=[...session.values.keys()][0],data=JSON.parse(session.values.get(key));mutate(data.items[0]);session.values.set(key,JSON.stringify(data));session.reload();assert.equal(c.UvUCalendarAI.pending(c.chat).length,0);assert.equal(c.UvUCalendar.state().events.length,0);
    }
});


test('invalid calendar actions never enter preview or the persisted review queue',async()=>{
    for(const [update,events] of [
        [true,[{action:'update',title:'Missing ID'}]],
        [true,[{action:'delete',id:123}]],
        [false,[{action:'delete',id:'unexpected-in-create-mode'}]],
        [true,[{action:'delete',id:'same'},{action:'delete',id:'same'}]],
    ]){
        const c=fixture(), C=c.UvUCalendar, A=c.UvUCalendarAI, session=calendarSession(c), owner=C.owner(c.chat);
        await C.saveProfile(owner, {autonomy:update,autoGenerate:!update,reviewChanges:true});
        c.fetchAiResponse=async()=>JSON.stringify({events});
        await assert.rejects(A.afterReply(c.chat), /日程操作|日程返回/);
        assert.equal(A.pending(c.chat).length,0);
        assert.equal(session.values.size,0);
        assert.equal(C.state().events.length,0);
        assert.match(A.status(owner),/安排失败/);
    }
});

test('F-106 a planner cannot move a different day or truncate a multi-day event', async () => {
    const c = fixture(), C = c.UvUCalendar, A = c.UvUCalendarAI, owner = C.owner(c.chat);
    const target = C.addDays(C.today(), 2), next = C.addDays(target, 1);
    await C.saveProfile(owner, { autonomy: true });
    for (const start of [target, next]) {
        const event = await C.saveEvent({ owner, title: '保留', start, end: next });
        c.fetchAiResponse = async () => JSON.stringify({ events: [{ id: event.id, action: 'update', title: '错日期' }] });
        await assert.rejects(A.apply(c.chat, await A.generate(c.chat, target, undefined, { update: true })), /本次日期/);
        assert.equal(C.state().events.find(row => row.id === event.id).end, next);
    }
});
test('F-107 saving a fully unchecked preview leaves the day eligible for scheduling', async () => {
    const c = fixture(), C = c.UvUCalendar, A = c.UvUCalendarAI, owner = C.owner(c.chat);
    const first = await A.generate(c.chat, '2026-11-07');
    await A.apply(c.chat, { ...first, events: [], includeMood: false });
    assert.equal(C.profile(owner).generatedDates.includes(first.date), false);
    const second = await A.generate(c.chat, first.date);
    await A.apply(c.chat, { ...second, events: [] });
    assert.equal(C.profile(owner).generatedDates.includes(first.date), true, 'saving the mood counts as a change');
});
