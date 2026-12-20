const {test}=require('node:test');const assert=require('node:assert/strict');
const {createSyncServer}=require('../services/music-sync/server.cjs');
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../js/modules/music_extensions.js'),'utf8');
function browser(){const local=new Map();const context=vm.createContext({URL,URLSearchParams,Response,Blob,DOMException,AbortController,TextEncoder,Uint8Array,crypto:require('node:crypto').webcrypto,fetch,setTimeout,clearTimeout,localStorage:{getItem:k=>local.get(k)||null,setItem:(k,v)=>local.set(k,v)}});vm.runInContext(source,context);context.UvUMusicExtensions.configure({sync:true});return context.UvUMusicExtensions;}
async function service(t,options={}){const s=createSyncServer(options);await new Promise(r=>s.server.listen(0,'127.0.0.1',r));t.after(()=>s.close());return {s,endpoint:'http://127.0.0.1:'+s.server.address().port};}
const song={provider:'netease',id:'1',title:'Lawful song',artists:[],duration:100};
test('real two-client room controls use host permission and per-device source resolution',async t=>{
    const {endpoint}=await service(t),a=browser(),b=browser(),events=[];const host=a.sync.createClient({endpoint}),guest=b.sync.createClient({endpoint,onState:s=>events.push(s)});
    const room=await host.create();await guest.join(room.id,room.invite);await host.publish({track:song,position:15,playing:true});const received=await guest.poll();assert.equal(received.track.id,'1');assert.ok(received.position>=15&&received.position<17);assert.equal(events.length,1);
    await assert.rejects(guest.publish({track:song,position:0,playing:false}),/房主/);let resolved,played;assert.equal(await guest.apply(received,async track=>{resolved=track;return {url:'blob:guest-owned'};},async state=>{played=state;}),true);assert.equal(resolved.id,'1');assert.equal(played.source.url,'blob:guest-owned');assert.equal(await guest.apply(received,async()=>null,()=>assert.fail('unavailable must not play')),false);
    await host.publish({track:song,position:30,playing:false});assert.equal((await guest.poll()).position,30);await guest.leave();await host.leave();
});
test('rooms reject wrong invites, a third member, invalid bearer and unsupported versions',async t=>{const {endpoint}=await service(t),e=browser(),host=e.sync.createClient({endpoint}),room=await host.create(),guest=browser().sync.createClient({endpoint});await assert.rejects(guest.join(room.id,'wrong'),/口令/);await guest.join(room.id,room.invite);await assert.rejects(browser().sync.createClient({endpoint}).join(room.id,room.invite),/两人/);assert.equal((await fetch(endpoint+'/v1/rooms/'+room.id+'/state')).status,403);const bad=await fetch(endpoint+'/v1/rooms',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({version:2})});assert.equal(bad.status,409);await guest.leave();await host.leave();});
test('same-character-length multibyte invitation is rejected without a server error',async t=>{
    const {endpoint}=await service(t),host=browser().sync.createClient({endpoint}),room=await host.create();
    const response=await fetch(endpoint+'/v1/rooms/'+room.id+'/join',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({version:1,invite:'错'.repeat(room.invite.length)})});
    assert.equal(response.status,403);assert.match((await response.json()).error,/口令/);
    const guest=browser().sync.createClient({endpoint});await guest.join(room.id,room.invite);await guest.leave();await host.leave();
});
test('cross-device playlist revisions reject stale writes and preview offline merge before saving',async t=>{
    const {endpoint}=await service(t),a=browser(),b=browser(),host=a.sync.createClient({endpoint}),guest=b.sync.createClient({endpoint}),room=await host.create();await guest.join(room.id,room.invite);const base=(await guest.load()).snapshot;
    const draft={version:1,playlists:[{id:'p',name:'Host edit',tracks:[{...song,url:'https://audio.test/?token=secret',password:'secret'}]}]};const saved=await host.save(draft,0);assert.equal(saved.revision,1);assert.ok(!JSON.stringify(saved).includes('secret'));await assert.rejects(guest.save(draft,0),/另一台/);
    const remote=await guest.load(),local={version:1,playlists:[{id:'q',name:'Guest offline',tracks:[]}]},preview=b.sync.preview(local,remote.snapshot,base),merged=b.sync.merge(preview);assert.equal(merged.length,2);assert.equal((await guest.save({version:1,playlists:merged},1)).revision,2);await host.leave();
});
test('host departure invalidates guest token and expired rooms cannot reconnect',async t=>{let clock=100000;const {endpoint}=await service(t,{now:()=>clock,ttlMs:1000}),a=browser(),host=a.sync.createClient({endpoint}),guest=browser().sync.createClient({endpoint}),room=await host.create();await guest.join(room.id,room.invite);await host.leave();await assert.rejects(guest.poll(),/关闭或过期/);const next=a.sync.createClient({endpoint}),r=await next.create();clock+=1001;await assert.rejects(next.poll(),/关闭或过期/);assert.ok(r.id);});
test('real client polling recovers after transient network failure and stops immediately when disabled',async t=>{
    const {endpoint}=await service(t),e=browser(),host=e.sync.createClient({endpoint}),room=await host.create();const statuses=[];let failOnce=true;const contextFetch=async(url,options)=>{if(url.endsWith('/state')&&failOnce){failOnce=false;throw Error('offline');}return fetch(url,options);};
    const ctx=vm.createContext({URL,URLSearchParams,Response,Blob,DOMException,AbortController,TextEncoder,Uint8Array,crypto:require('node:crypto').webcrypto,fetch:contextFetch,setTimeout,clearTimeout});vm.runInContext(source,ctx);const g=ctx.UvUMusicExtensions;g.configure({sync:true}); // This context has no persistent storage; in-memory settings must remain usable.
    let resolveReconnect;const reconnected=new Promise(r=>resolveReconnect=r);const guest=g.sync.createClient({endpoint,onEvent:(type)=>{statuses.push(type);if(type==='reconnected')resolveReconnect();}});await guest.join(room.id,room.invite);const loop=guest.start();await Promise.race([reconnected,new Promise((_,reject)=>setTimeout(()=>reject(Error('reconnect timeout')),7000))]);g.configure({sync:false});await loop;assert.ok(statuses.includes('disconnected'));assert.ok(statuses.includes('reconnected'));await host.leave();
});
test('CORS origin allowlist, bounded payload and sanitized state protect service boundaries',async t=>{const {endpoint}=await service(t,{allowedOrigins:['https://uvu.example']});assert.equal((await fetch(endpoint+'/health',{headers:{origin:'https://evil.example'}})).status,403);const allowed=await fetch(endpoint+'/health',{headers:{origin:'https://uvu.example'}});assert.equal(allowed.headers.get('access-control-allow-origin'),'https://uvu.example');const e=browser(),host=e.sync.createClient({endpoint}),r=await host.create();await host.publish({track:{...song,url:'https://platform.test/?token=SECRET',cookie:'SECRET'},position:0,playing:false});const state=await host.poll();assert.ok(!JSON.stringify(state).includes('SECRET'));const raw=await fetch(endpoint+'/v1/rooms/'+r.id+'/control',{method:'POST',headers:{authorization:'Bearer '+r.token,'content-type':'application/json'},body:JSON.stringify({version:1,position:-1,track:song})});assert.equal(raw.status,400);await host.leave();});

test('F-08 rejects a non-boolean playback flag before updating the room', async t => {
    const { endpoint } = await service(t, { now: () => 100000 });
    const host = browser().sync.createClient({ endpoint });
    const room = await host.create();
    const response = await fetch(endpoint + '/v1/rooms/' + room.id + '/control', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + room.token, 'content-type': 'application/json' },
        body: JSON.stringify({ version: 1, track: song, playing: 'false', position: 20, clientTime: 95000 })
    });
    assert.equal(response.status, 400);
    assert.equal((await host.poll()).revision, 0);
    await host.leave();
});
test('F-09 requires a JSON object when creating a room', async t => {
    const { endpoint, s } = await service(t);
    const response = await fetch(endpoint + '/v1/rooms', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: 'null'
    });
    assert.equal(response.status, 400);
    assert.equal(s.rooms.size, 0);
});
