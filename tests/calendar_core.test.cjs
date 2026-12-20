'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
function fixture(){const c=vm.createContext({console,Date,Intl,structuredClone,crypto:require('node:crypto').webcrypto,db:{characters:[]},window:{},saved:[],persisted:new Map(),fail:false});c.window=c;
 c.dexieDB={globalSettings:{get:async key=>c.persisted?.has(key)?structuredClone(c.persisted.get(key)):undefined,put:async row=>{if(c.fail)throw new Error('quota');const copy=structuredClone(row);c.persisted ||= new Map();c.persisted.set(row.key,copy);c.saved.push(copy);}},transaction:async(...args)=>args.at(-1)()};c.runDataPersistence=fn=>fn();
 const file=path.join(__dirname,'../js/modules/calendar_core.js');if(fs.existsSync(file))vm.runInContext(fs.readFileSync(file,'utf8'),c);return c;}
const event=(patch={})=>({owner:'user',title:'散步',start:'2026-11-07',end:'2026-11-07',time:'09:00',endTime:'10:00',...patch});

for (const operation of ['event deletion', 'mood deletion', 'profile update']) {
 test('calendar queued ' + operation + ' rejects an archive switch before persistence', async () => {
  const c=fixture(),C=c.UvUCalendar,chat={id:'queued-owner',activeArchiveId:'one'};c.db.characters=[chat];
  const owner=C.owner(chat),e=await C.saveEvent(event({owner})),m=await C.saveMood({owner,date:'2026-11-07',mood:'happy'});
  await C.saveProfile(owner,{shareSchedule:false});const before=JSON.stringify(C.state()),writes=c.saved.length;
  let flush;c.runDataPersistence=fn=>new Promise((resolve,reject)=>{flush=()=>Promise.resolve().then(fn).then(resolve,reject);});
  const pending=operation==='event deletion'?C.removeEvent(e.id,e.rev):operation==='mood deletion'?C.removeRecord('moods',m.id,m):C.saveProfile(owner,{shareSchedule:true});
  const rejected=assert.rejects(pending,/角色|存档|变化/);await new Promise(setImmediate);assert.equal(typeof flush,'function');
  chat.activeArchiveId='two';await flush();await rejected;
  assert.equal(JSON.stringify(C.state()),before);assert.equal(c.saved.length,writes);
  chat.activeArchiveId='one';c.runDataPersistence=fn=>fn();
  if(operation==='event deletion'){await C.removeEvent(e.id,e.rev);assert.equal(C.state().events.length,0);}
  else if(operation==='mood deletion'){await C.removeRecord('moods',m.id,m);assert.equal(C.state().moods.length,0);}
  else {await C.saveProfile(owner,{shareSchedule:true});assert.equal(C.profile(owner).shareSchedule,true);}
 });
}
test('cycle evidence separates calendar estimates, test results and observations without confirming ovulation',async()=>{
 const C=fixture().UvUCalendar;for(const start of ['2026-08-01','2026-08-29','2026-09-27','2026-10-25'])await C.savePeriod({start,end:C.addDays(start,4)});
 assert.equal(C.cycleEvidence('2026-11-07').status,'unknown');assert.ok(C.cycleEvidence('2026-11-07').calendar);
 const lh=await C.saveObservation({date:'2026-11-06',kind:'lh',result:'positive'});
 await C.saveObservation({date:'2026-11-06',kind:'bbt',temperature:36.5});
 let e=C.cycleEvidence('2026-11-07');assert.equal(e.tests.length,1);assert.equal(e.observations.length,1);assert.equal(e.status,'unknown');
 const negative=await C.saveObservation({date:'2026-11-06',kind:'lh',result:'negative'});e=C.cycleEvidence('2026-11-07');assert.equal(e.reason,'conflicting');assert.equal(e.calendar,null);
 assert.equal(C.predict('2026-11-07').ovulation,null);await C.removeRecord('observations',negative.id,negative);assert.ok(C.predict('2026-11-07').ovulation);
 await C.removeRecord('observations',lh.id,lh);assert.equal(C.cycleEvidence('2026-11-07').tests.length,0);
 await assert.rejects(C.saveObservation({date:C.addDays(C.today(),1),kind:'lh',result:'positive'}),/未来/);
 await assert.rejects(C.saveObservation({date:'2026-11-06',kind:'bbt',temperature:99}),/体温/);
});
test('cycle observations keep old backups compatible and isolate interrupted or old-cycle records',async()=>{
 const c=fixture(),C=c.UvUCalendar,legacy=C.state();delete legacy.observations;c.db.calendarData=legacy;c.persisted.set('calendarData',{key:'calendarData',value:structuredClone(legacy)});assert.doesNotThrow(()=>C.validate(legacy));assert.deepEqual(Array.from(C.state().observations),[]);
 for(const start of ['2026-08-01','2026-08-29','2026-09-27','2026-10-25'])await C.savePeriod({start,end:C.addDays(start,4)});
 await C.saveObservation({date:'2026-09-28',kind:'lh',result:'positive'});await C.saveObservation({date:'2026-09-28',kind:'lh',result:'negative'});assert.ok(C.predict('2026-11-07').ovulation);assert.equal(C.cycleEvidence('2026-11-07').tests.length,0);
 const disturbed=await C.saveObservation({date:'2026-11-06',kind:'bbt',temperature:36.8,disturbed:true});assert.equal(C.cycleEvidence('2026-11-07').reason,'interference');assert.equal(C.predict('2026-11-07').ovulation,null);
 await C.saveObservation({...disturbed,disturbed:false},disturbed);await assert.rejects(C.saveObservation({...disturbed,note:'stale'},disturbed),/更新/);
 c.db.characters=[{id:'a',activeArchiveId:'one'}];await C.saveProfile(C.owner(c.db.characters[0]),{shareHealth:true});assert.doesNotMatch(C.context(c.db.characters[0]),/36[.]8|temperature|positive/);assert.match(C.context(c.db.characters[0]),/ovulationStatus.*unknown/);
 c.fail=true;await assert.rejects(C.saveObservation({date:'2026-11-06',kind:'note',note:'private'}),/quota/);assert.equal(C.state().observations.length,3);
});
test('calendar civil dates reject overflow and range counts include both ends',()=>{const C=fixture().UvUCalendar;assert.ok(C,'calendar service loaded');assert.throws(()=>C.date('2026-02-29'));assert.equal(C.addDays('2024-02-28',2),'2024-03-01');assert.deepEqual(JSON.parse(JSON.stringify(C.range('2026-12-31','2026-12-29'))),{start:'2026-12-29',end:'2026-12-31',days:3});});
test('calendar recurrence skips missing month days and respects exclusions',async()=>{const c=fixture(),C=c.UvUCalendar;assert.ok(C);await C.saveEvent(event({start:'2026-01-31',end:'2026-01-31',repeat:'monthly',until:'2026-04-30'}));assert.deepEqual(Array.from(C.events('user','2026-02-01','2026-03-31'),e=>e.date),['2026-03-31']);const r=await C.saveEvent(event({repeat:'weekly',except:['2026-11-14']}));assert.deepEqual(Array.from(C.events('user','2026-11-07','2026-11-21').filter(e=>e.id===r.id),e=>e.date),['2026-11-07','2026-11-21']);});
test('calendar targeted writes roll back quota failures and serialize edits',async()=>{const c=fixture(),C=c.UvUCalendar;assert.ok(C);await Promise.all([C.saveEvent(event()),C.saveMood({owner:'user',date:'2026-11-07',mood:'happy',color:'#121212',note:'轻松'})]);assert.equal(c.saved.length,2);assert.equal(C.state().events.length,1);assert.equal(C.state().moods.length,1);c.fail=true;await assert.rejects(C.saveEvent(event({title:'未保存'})),/quota/);assert.equal(C.state().events.length,1);assert.ok(c.saved.every(row=>row.key==='calendarData'));});
test('calendar event stale editors and undo never overwrite later writes',async()=>{const C=fixture().UvUCalendar;assert.ok(C);const a=await C.saveEvent(event());await C.saveEvent({...a,title:'改过'},a.rev);await assert.rejects(C.saveEvent({...a,title:'旧编辑'},a.rev),/变化|更新/);await C.undo();assert.equal(C.state().events[0].title,'散步');await assert.rejects(C.undo(),/撤销/);});
test('period prediction uses recent completed intervals median and keeps forecasts separate',async()=>{const C=fixture().UvUCalendar;assert.ok(C);for(const start of ['2026-08-01','2026-08-29','2026-09-27','2026-10-25'])await C.savePeriod({start,end:C.addDays(start,4)});const p=C.predict('2026-11-07');assert.equal(p.expected,'2026-11-22');assert.equal(p.cycleDays,28);assert.equal(p.samples,3);assert.equal(C.state().periods.length,4);await assert.rejects(C.savePeriod({start:'2026-10-27',end:'2026-10-30'}),/重叠/);await assert.rejects(C.savePeriod({start:C.addDays(C.today(),1),end:''}),/未来/);});
test('calendar sharing is per character archive and private health is off by default',async()=>{const c=fixture(),C=c.UvUCalendar;assert.ok(C);const a={id:'a',activeArchiveId:'one',realName:'甲'},b={id:'b',activeArchiveId:'one'};c.db.characters=[a,b];const owner=C.owner(a);await C.saveEvent(event({owner}));await C.saveMood({owner:'user',date:'2026-11-07',mood:'sad',color:'#222222',note:'私人心情'});await C.savePeriod({start:'2026-11-01',end:'2026-11-04'});assert.equal(C.context(a,'2026-11-07'),'');await C.saveProfile(owner,{shareSchedule:true});assert.match(C.context(a,'2026-11-07'),/散步/);assert.doesNotMatch(C.context(a,'2026-11-07'),/私人心情|经期/);assert.equal(C.context(b,'2026-11-07'),'');a.activeArchiveId='two';assert.equal(C.context(a,'2026-11-07'),'');});
test('calendar deep validation rejects broken arrays dates owners and references',()=>{const C=fixture().UvUCalendar;assert.ok(C);const base=C.state();for(const patch of [{events:{}},{periods:[{id:'x',start:'2026-02-30',end:'2026-03-02'}]},{moods:[{id:'x',owner:'user',date:'2026-11-07',mood:'nope',color:'url(x)'}]},{profiles:[{owner:'user',shareHealth:'yes'}]}])assert.throws(()=>C.validate({...base,...patch}));assert.doesNotThrow(()=>C.validate(base));});
test('calendar period date ranges cannot become actual without an explicit save',()=>{const C=fixture().UvUCalendar;assert.ok(C);C.range('2026-11-07','2026-11-12');assert.equal(C.state().periods.length,0);assert.equal(C.predict('2026-11-07'),null);});
test('calendar bounded context only includes current authorized facts',async()=>{const c=fixture(),C=c.UvUCalendar;assert.ok(C);const a={id:'a',activeArchiveId:'one'};c.db.characters=[a];await C.saveProfile(C.owner(a),{shareMood:true});await C.saveMood({owner:C.owner(a),date:'2026-11-07',mood:'happy',color:'#000000',note:'今天开心'});await C.saveMood({owner:C.owner(a),date:'2026-11-01',mood:'sad',color:'#000000',note:'上周私事'});assert.match(C.context(a,'2026-11-07'),/今天开心/);assert.doesNotMatch(C.context(a,'2026-11-07'),/上周私事/);});
test('calendar queued save detects restored data before writing stale records',async()=>{const c=fixture(),C=c.UvUCalendar;let flush;c.runDataPersistence=fn=>new Promise((resolve,reject)=>{flush=()=>Promise.resolve().then(fn).then(resolve,reject);});const pending=C.saveEvent(event());await new Promise(setImmediate);c.db.calendarData=C.state();c.db.calendarData.revision=20;await flush();await assert.rejects(pending,/变化|更新/);assert.equal(c.saved.length,0);assert.equal(c.db.calendarData.revision,20);});
test('calendar period forecast can be disabled while keeping recorded history',async()=>{const c=fixture(),C=c.UvUCalendar;await C.savePeriod({start:'2026-11-01',end:'2026-11-05'});await C.mutate(s=>{s.prefs.predictionEnabled=false;});assert.equal(C.predict(),null);assert.equal(C.state().periods.length,1);});

test('calendar import rejects unknown top-level fields and disabled context skips record traversal',()=>{const c=fixture(),C=c.UvUCalendar;assert.throws(()=>C.validate({...C.state(),unexpected:{}}),/字段|结构/);const s=C.state();Object.defineProperty(s,'events',{get(){throw new Error('must not traverse disabled records');}});c.db.calendarData=s;assert.equal(C.context({id:'a'}),'');assert.equal(C.profile('char:["a",""]').autonomy,false);});
test('calendar stale mood and period editors cannot overwrite or resurrect records',async()=>{const C=fixture().UvUCalendar,m=await C.saveMood({owner:'user',date:'2026-11-07',mood:'happy'});await C.saveMood({...m,note:'new'},m);await assert.rejects(C.saveMood({...m,note:'stale'},m),/更新|变化/);const p=await C.savePeriod({start:'2026-11-01',end:'2026-11-05'});await C.removeRecord('periods',p.id,p);await assert.rejects(C.savePeriod({...p,note:'stale'},p),/删除|变化/);assert.equal(C.state().periods.length,0);});
test('calendar forecast stays safe at maximum supported year',async()=>{const c=fixture(),C=c.UvUCalendar;const s=C.state();s.periods=[{id:'p',start:'2200-12-20',end:'2200-12-24',note:'',symptoms:'',flow:''}];c.db.calendarData=s;assert.equal(C.predict('2200-12-25'),null);});

test('calendar dates use locations only while environment and remote mode are enabled',()=>{const c=fixture(),C=c.UvUCalendar;const chat={environmentProfile:{remoteEnabled:true,charLocation:{timezone:'Asia/Tokyo'}}};c.getEnvironmentSettings=()=>({enabled:false,userLocation:{timezone:'America/New_York'}});assert.equal(C.timezone(chat),undefined);c.getEnvironmentSettings=()=>({enabled:true,userLocation:{timezone:'America/New_York'}});assert.equal(C.timezone(),'America/New_York');assert.equal(C.timezone(chat),'Asia/Tokyo');chat.environmentProfile.remoteEnabled=false;assert.equal(C.timezone(chat),undefined);});

test('ovulation estimate needs history, uses a range and never creates actual records', async()=>{
 const C=fixture().UvUCalendar; await C.savePeriod({start:'2026-08-01',end:'2026-08-05'}); assert.equal(C.predict('2026-08-06').ovulation,null);
 for(const start of ['2026-08-29','2026-09-27','2026-10-25'])await C.savePeriod({start,end:C.addDays(start,4)});
 const p=C.predict('2026-11-07'); assert.ok(p.ovulation); assert.ok(p.ovulation.earliest < p.ovulation.latest);
 assert.ok(p.fertile.start < p.ovulation.earliest); assert.ok(p.fertile.end >= p.ovulation.latest);
 assert.equal(C.state().periods.length,4);
 await C.mutate(s=>{s.prefs.ovulationEnabled=false;}); assert.equal(C.predict('2026-11-07').ovulation,null);
});
test('irregular or ongoing cycles suppress misleading ovulation estimates',async()=>{
 const C=fixture().UvUCalendar; for(const start of ['2026-07-01','2026-08-15','2026-09-12','2026-10-25'])await C.savePeriod({start,end:C.addDays(start,4)});
 assert.equal(C.predict('2026-11-07').ovulation,null); assert.equal(C.predict('2026-11-07').irregular,true);
 assert.throws(()=>C.validate({...C.state(),prefs:{...C.state().prefs,ovulationEnabled:'yes'}}));
});

test('F-104 a calendar cannot undo a change to another owner', async () => {
 const c = fixture(), C = c.UvUCalendar, first = { id: 'a', activeArchiveId: '1' }, second = { id: 'b', activeArchiveId: '1' };
 c.db.characters.push(first, second);
 const created = await C.saveEvent(event({ owner: C.owner(first) }));
 await assert.rejects(C.undo(C.owner(second)), /其他日历/);
 assert.equal(C.state().events[0].id, created.id);
 await C.undo(C.owner(first));
 assert.equal(C.state().events.length, 0);
});
