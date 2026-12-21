const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { IDBFactory } = require('fake-indexeddb');

const file = path.join(__dirname, '../js/modules/music_core.js');
const plain = value => JSON.parse(JSON.stringify(value));
const track = (id, extra = {}) => ({ provider: 'netease', id, title: 'Song ' + id, artists: ['Artist'], album: 'Album', duration: 120, ...extra });
const tick = () => new Promise(resolve => setImmediate(resolve));
test('playlist references recognize canonical platform links and reject unsafe or ambiguous input', () => {
    const m=harness().music;
    for(const [value,p,id] of [
        ['https://music.163.com/#/playlist?id=123&userid=42','netease','123'],
        ['分享歌单 https://music.163.com/m/playlist?id=456 （来自网易云音乐）','netease','456'],
        ['https://y.qq.com/n/ryqq/playlist/789','qq','789'],
        ['https://y.qq.com/n/yqq/playsquare/789.html','qq','789'],
        ['https://i.y.qq.com/n2/m/share/details/taoge.html?ADTAG=x&id=789','qq','789']])
        assert.deepEqual(plain(m.parsePlaylistReference(value)),{provider:p,id});
    assert.deepEqual(plain(m.parsePlaylistReference('123','qq')),{provider:'qq',id:'123'});
    for(const value of ['123','https://evil.test/playlist?id=123','https://music.163.com.evil.test/playlist?id=123','https://user:pass@music.163.com/playlist?id=123','https://music.163.com:8443/playlist?id=123','https://music.163.com/song?id=123','https://y.qq.com/n/ryqq/songDetail/123','https://music.163.com/playlist?id=12&id=34']) assert.throws(()=>m.parsePlaylistReference(value));
    assert.throws(()=>m.parsePlaylistReference('https://163cn.tv/abc'),/完整/);
    assert.throws(()=>m.parsePlaylistReference('https://c6.y.qq.com/base/fcgi-bin/u?__=abc'),/完整/);
});
test('playlist preview deduplicates pages without saving; confirmation writes one portable playlist',async()=>{
    const h=harness({musicSettings:{endpoint:'https://one.test'}}),progress=[];
    h.fetch=async url=>url.endsWith('/session')?{token:'ok'}:new URL(url).searchParams.get('page')==='1'?{tracks:[track('1'),track('2')],hasMore:true}:{tracks:[track('2'),track('3')],hasMore:false};
    const draft=await h.music.previewPlaylist('https://music.163.com/playlist?id=123','',undefined,n=>progress.push(n));
    assert.deepEqual(plain(draft.tracks.map(t=>t.id)),['1','2','3']);assert.equal(h.writes.length,0);assert.equal(draft.truncated,false);assert.ok(progress.length>=2);
    const saved=await h.music.importPlaylist({...draft,name:'我的歌单'});assert.equal(saved.name,'我的歌单');assert.equal(saved.tracks.length,3);assert.equal(h.writes.length,1);
    assert.deepEqual(Object.keys(saved).sort(),['id','name','tracks']);assert.ok(!JSON.stringify(h.db.musicLibrary).includes('https://one.test'));
});
test('playlist preview retains successful pages for explicit resume after one failed page',async()=>{const h=harness({musicSettings:{endpoint:'https://one.test'}}),pages=[];let fail=true,partial;h.fetch=async url=>{if(url.endsWith('/session'))return{token:'ok'};const page=Number(new URL(url).searchParams.get('page'));pages.push(page);if(page===2&&fail)throw Error('temporary');return{tracks:[track(String(page))],hasMore:page===1,total:2}};try{await h.music.previewPlaylist('123','netease')}catch(error){partial=error.preview}assert.ok(partial);assert.equal(partial.tracks.length,1);assert.equal(partial.nextPage,2);assert.equal(h.writes.length,0);fail=false;const result=await h.music.previewPlaylist('123','netease',undefined,undefined,partial);assert.deepEqual(pages,[1,2,1,2]);assert.deepEqual(plain(result.tracks.map(t=>t.id)),['1','2']);assert.equal(result.total,2);assert.equal(result.partial,false);assert.equal(h.writes.length,0);});
test('playlist preview failure, repeated pages, malformed data or changing gateway never create partial playlists',async()=>{
    const h=harness({musicSettings:{endpoint:'https://one.test'}});
    h.fetch=async url=>{if(url.endsWith('/session'))return{token:'ok'};if(new URL(url).searchParams.get('page')==='2')throw Error('page failed');return{tracks:[track('1')],hasMore:true};};
    await assert.rejects(h.music.previewPlaylist('123','netease'),/page failed/);assert.equal(h.music.library().playlists.length,0);
    h.fetch=async url=>url.endsWith('/session')?{token:'ok'}:{tracks:[track('1')],hasMore:true};await assert.rejects(h.music.previewPlaylist('123','netease'),/重复|分页/);
    h.fetch=async url=>url.endsWith('/session')?{token:'ok'}:{};await assert.rejects(h.music.previewPlaylist('123','netease'),/歌单/);
    h.fetch=async url=>{if(url.endsWith('/session'))return{token:'ok'};h.db.musicSettings.endpoint='https://other.test';return{tracks:[track('1')],hasMore:false};};await assert.rejects(h.music.previewPlaylist('123','netease'),{name:'AbortError'});
    assert.equal(h.writes.length,0);
});
test('playlist import cancellation, source consistency, storage rollback and caps are enforced',async()=>{
    const h=harness({musicSettings:{endpoint:'https://one.test'}}),controller=new AbortController();controller.abort();
    const draft={provider:'netease',id:'123',name:'Import',tracks:[track('1')],truncated:false};
    await assert.rejects(h.music.previewPlaylist('123','netease',controller.signal),{name:'AbortError'});assert.equal(h.calls.length,0);
    await assert.rejects(h.music.importPlaylist(draft,controller.signal),{name:'AbortError'});assert.equal(h.writes.length,0);
    await assert.rejects(h.music.importPlaylist({...draft,tracks:[track('1',{provider:'qq'})]}));
    await assert.rejects(h.music.importPlaylist({...draft,tracks:[]}));
    h.failSave=true;await assert.rejects(h.music.importPlaylist(draft),/disk full/);assert.equal(h.music.library().playlists.length,0);
    h.failSave=false;await Promise.all([h.music.importPlaylist(draft),h.music.addPlaylist('Other')]);assert.equal(h.music.library().playlists.length,2);
    h.fetch=async url=>{if(url.endsWith('/session'))return{token:'ok'};const page=Number(new URL(url).searchParams.get('page'));return{tracks:Array.from({length:30},(_,i)=>track(String((page-1)*30+i))),hasMore:true};};
    const large=await h.music.previewPlaylist('123','netease');assert.equal(large.tracks.length,1000);assert.equal(large.truncated,true);assert.ok(h.calls.length<=35);
    const limited=harness({musicLibrary:{playlists:Array.from({length:100},(_,i)=>({id:'p'+i,name:'x',tracks:[]}))}});await assert.rejects(limited.music.importPlaylist(draft),/100/);assert.equal(limited.writes.length,0);
});
test('preview provenance prevents saving after an endpoint change, including a queued change',async()=>{
    const h=harness({musicSettings:{endpoint:'https://one.test'}});
    h.fetch=async url=>url.endsWith('/session')?{token:'ok'}:{tracks:[track('1')],hasMore:false};
    const draft=await h.music.previewPlaylist('123','netease');
    const change=h.music.saveSettings({endpoint:'https://two.test'}),importing=h.music.importPlaylist({...draft,name:'Queued'});
    await change;await assert.rejects(importing,{name:'AbortError'});assert.equal(h.music.library().playlists.length,0);
    await assert.rejects(h.music.importPlaylist(draft),{name:'AbortError'});
    await h.music.saveSettings({endpoint:'https://one.test'});const saved=await h.music.importPlaylist(draft);
    assert.equal(saved.tracks.length,1);assert.ok(!JSON.stringify(saved).includes('one.test'));
});
test('closing an in-flight paginated preview cannot produce a usable partial draft',async()=>{
    const h=harness({musicSettings:{endpoint:'https://one.test'}}),pending=deferred(),controller=new AbortController();
    h.fetch=async url=>url.endsWith('/session')?{token:'ok'}:new URL(url).searchParams.get('page')==='1'?{tracks:[track('1')],hasMore:true}:pending.promise;
    const preview=h.music.previewPlaylist('123','netease',controller.signal);await tick();controller.abort();pending.resolve({tracks:[track('2')],hasMore:false});
    await assert.rejects(preview,{name:'AbortError'});assert.equal(h.writes.length,0);
});
test('volume updates current audio and carries across track changes without interrupting playback', async () => {
    const h = harness(), a = h.music.importURL('https://media.test/a', {id:'a'}), b = h.music.importURL('https://media.test/b', {id:'b'});
    await h.music.player.play(a,[a,b]); h.music.player.setVolume(.35);
    assert.equal(h.sounds.at(-1).volume,.35); assert.equal(h.music.player.snapshot().playing,true);
    await h.music.player.next(); assert.equal(h.sounds.at(-1).volume,.35);
    h.music.player.setVolume(2); assert.equal(h.music.player.snapshot().volume,1);
    h.music.player.setVolume(NaN); assert.equal(h.music.player.snapshot().volume,1);
    h.music.player.stop();
});
test('a browser refusing programmatic volume still plays audio',async()=>{
    class FixedVolumeAudio extends EventTarget {constructor(){super();this.currentTime=0;this.duration=120;}get volume(){return 1;}set volume(_){throw new Error('System volume only');}play(){return Promise.resolve();}pause(){}load(){}removeAttribute(){}}
    const h=harness({}, {Audio:FixedVolumeAudio});await h.music.player.play(h.music.importURL('https://media.test/a',{id:'a'}));
    assert.equal(h.music.player.snapshot().playing,true);h.music.player.stop();
});
function deferred() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; }

test('a late play result cannot revive audio after a native media failure', async () => {
    for (const result of ['resolve', 'reject']) {
        const h = harness(), pending = deferred(); h.playHook = () => pending.promise;
        const task = h.music.player.play(h.music.importURL('https://media.test/a', {id:'a'}));
        await tick(); const audio = h.sounds.at(-1); audio.error = {code:3}; audio.emit('error');
        assert.equal(h.music.player.snapshot().errorCode, 'decode');
        if (result === 'resolve') pending.resolve();
        else pending.reject(Object.assign(new Error('late permission rejection'), {name:'NotAllowedError'}));
        await task;
        assert.equal(h.music.player.snapshot().phase, 'error', result);
        assert.equal(h.music.player.snapshot().playing, false, result);
        assert.equal(h.music.player.snapshot().errorCode, 'decode', result);
        h.playHook = null; await h.music.player.retry();
        assert.equal(h.music.player.snapshot().phase, 'playing', 'explicit retry still works');
        h.music.player.stop();
    }
});

test('repeat-one consumes an ended transition only once while restarting playback', async () => {
    const h = harness(), song = h.music.importURL('https://media.test/a', {id:'a'});
    await h.music.player.play(song); h.music.player.setMode('one');
    const pending = deferred(), audio = h.sounds.at(-1); let restarts = 0;
    h.playHook = () => { restarts++; return pending.promise; };
    audio.emit('ended'); audio.emit('ended');
    assert.equal(restarts, 1);
    pending.resolve(); await tick(); assert.equal(h.music.player.snapshot().playing, true);
    audio.emit('ended'); await tick(); assert.equal(restarts, 2, 'the following full play can repeat again');
    h.music.player.stop();
});
test('position notifications reuse immutable queue metadata and never persist per tick',async()=>{const h=harness(),songs=Array.from({length:500},(_,i)=>h.music.importURL('https://media.test/'+i,{id:String(i)})),events=[];await h.music.player.play(songs[0],songs);const unsub=h.music.player.subscribe(state=>events.push(state)),audio=h.sounds.at(-1);for(let i=1;i<5;i++){audio.currentTime=i;audio.emit('timeupdate');}assert.equal(events.at(-1).position,4);assert.equal(events[1].queue,events[2].queue);assert.equal(events[1].track,events[2].track);assert.equal(Object.isFrozen(events[1].queue),true);unsub();h.music.player.stop();});
test('health wakeup uses no session or credentials and waits longer than normal provider requests', async () => {
    const timers = [], h = harness({musicSettings:{endpoint:'https://free.onrender.com'}}, {setTimeout(fn, ms){timers.push(ms);return setTimeout(fn,ms);}});
    h.fetch = async () => ({ok:true,ready:true,deployment:{provider:'render',ephemeral:true}});
    const health = await h.music.connect();
    assert.equal(health.deployment.ephemeral, true);
    assert.deepEqual(h.calls.map(c=>c.url), ['https://free.onrender.com/v1/health']);
    assert.equal(h.calls[0].options.headers.Authorization, undefined);
    assert.ok(timers[0] > 89000 && timers[0] <= 90000);
    h.fetch = async url => url.endsWith('/session') ? {token:'test-token'} : {accounts:[]};
    await h.music.accounts(); assert.equal(timers.at(-1),20000);
});
test('closing a cold service wakeup aborts it and a changed host cannot return old health', async () => {
    const h=harness({musicSettings:{endpoint:'https://free.onrender.com'}}), pending=deferred(), controller=new AbortController();
    h.fetch=async (url,options)=>new Promise((resolve,reject)=>{options.signal.addEventListener('abort',()=>reject(new DOMException('cancelled','AbortError')),{once:true});pending.promise.then(resolve,reject);});
    const waking=h.music.connect(controller.signal);controller.abort();await assert.rejects(waking,{name:'AbortError'});
    const late=deferred();h.fetch=()=>late.promise;const old=h.music.connect();
    await h.music.saveSettings({endpoint:'https://other.test'});late.resolve({ok:true,ready:true});
    await assert.rejects(old,{name:'AbortError'});
});

test('health wakeup retries transient Render loading failures without creating a session', async () => {
    for (const first of ['503', 'network', 'html']) {
        let count = 0;
        const h = harness({musicSettings:{endpoint:'https://free.onrender.com'}}, {
            setTimeout(fn, ms) { return setTimeout(fn, ms < 10000 ? 1 : ms); }
        });
        h.fetch = async () => {
            count++;
            if (count === 1) {
                if (first === 'network') throw new TypeError('Failed to fetch');
                if (first === 'html') throw new Error('Music gateway returned invalid JSON');
                h.status = 503; return {};
            }
            h.status = 200; return {ok:true,ready:true};
        };
        assert.equal((await h.music.connect()).ready, true);
        assert.equal(count, 2); assert.equal(h.session.size, 0);
        assert.ok(h.calls.every(c => c.url.endsWith('/health') && !c.options.headers.Authorization));
    }
});

test('health retry delay is cancellable and permanent errors are not retried', async () => {
    const controller = new AbortController(), waiting = deferred();
    const h = harness({musicSettings:{endpoint:'https://free.onrender.com'}}, {
        setTimeout(fn, ms) { if (ms < 10000) waiting.resolve(); return setTimeout(fn,ms); }
    });
    h.status = 503; h.fetch = async () => ({});
    const waking = h.music.connect(controller.signal); await waiting.promise; controller.abort();
    await assert.rejects(waking,{name:'AbortError'}); assert.equal(h.calls.length,1);
    h.status = 401;
    await assert.rejects(h.music.connect(), error => error.status === 401);
    assert.equal(h.calls.length,2);
});

test('health retries stop at a single total 90-second deadline', async () => {
    let now = 0;
    class Clock extends Date { static now() { return now; } }
    const h = harness({musicSettings:{endpoint:'https://free.onrender.com'}}, {
        Date: Clock,
        setTimeout(fn, ms) {
            return ms <= 5000 ? setTimeout(() => { now += ms; fn(); }, 1) : setTimeout(fn, ms);
        }
    });
    h.status = 503; h.fetch = async () => ({});
    await assert.rejects(h.music.connect(), /连接超时/);
    assert.equal(now, 90000); assert.ok(h.calls.length < 25);
    assert.equal(h.session.size, 0);
});
test('built-in gateway supports QR login directly without saving or manually connecting', async () => {
    const window = new EventTarget(); window.UvUMusicConfig = { endpoint: 'https://default.test/v1/' };
    const h = harness({}, { window });
    assert.equal(h.music.settings().endpoint, 'https://default.test');
    assert.equal(h.calls.length, 0, 'loading the module makes no network requests');
    h.fetch = async url => url.endsWith('/session') ? { token: 'default-token' } : { id: 'qr_default', url: 'https://music.163.com/login', expiresAt: Date.now() + 180000 };
    const qr = await h.music.createQR('netease');
    assert.equal(qr.id, 'qr_default');
    assert.deepEqual(h.calls.map(c => c.url), ['https://default.test/v1/session', 'https://default.test/v1/accounts/netease/qr']);
    assert.equal(h.writes.length, 0);
});
test('custom gateway overrides built-in and clearing it restores default without persisting default', async () => {
    const window = new EventTarget(); window.UvUMusicConfig = { endpoint: 'https://default.test' };
    const h = harness({}, { window });
    await h.music.saveSettings({ remember: true });
    assert.equal(h.db.musicSettings.endpoint, '');
    assert.equal(h.music.settings().endpoint, 'https://default.test');
    await h.music.saveSettings({ endpoint: 'https://custom.test' });
    assert.equal(h.music.gateway().customEndpoint, 'https://custom.test');
    assert.equal(h.music.gateway().usesDefault, false);
    await h.music.saveSettings({ endpoint: '' });
    assert.equal(h.music.gateway().usesDefault, true);
    assert.equal(h.music.gateway().endpoint, 'https://default.test');
    assert.equal(h.db.musicSettings.endpoint, '');
});
test('undeployed or invalid built-in gateway never contacts a placeholder', async () => {
    for (const endpoint of ['', 'http://public.test', 'https://user:secret@public.test', 'https://public.test?token=x']) {
        const window = new EventTarget(); window.UvUMusicConfig = { endpoint };
        const h = harness({}, { window });
        assert.equal(h.music.settings().endpoint, '');
        await assert.rejects(h.music.createQR('qq'), /音乐登录服务尚未配置/);
        assert.equal(h.calls.length, 0);
    }
});
test('default and custom gateways keep login tokens isolated', async () => {
    const window = new EventTarget(); window.UvUMusicConfig = { endpoint: 'https://default.test' };
    const h = harness({}, { window });
    await h.music.accounts();
    await h.music.saveSettings({ endpoint: 'https://custom.test' }); await h.music.accounts();
    await h.music.saveSettings({ endpoint: '' }); await h.music.accounts();
    const calls = h.calls.filter(c => c.url.endsWith('/accounts'));
    assert.deepEqual(calls.map(c => c.options.headers.Authorization), ['Bearer session-default.test', 'Bearer session-custom.test', 'Bearer session-default.test']);
});
function harness(initial = {}, extras = {}) {
    const sounds = [], calls = [], writes = [], session = new Map(), local = new Map(), urls = new Set();
    let playHook, failSave = false;
    class TestAudio extends EventTarget {
        constructor() { super(); this.src = ''; this.paused = true; this.currentTime = 0; this.duration = 120; sounds.push(this); }
        play() { this.paused = false; return playHook ? playHook(this) : Promise.resolve(); }
        pause() { this.paused = true; }
        load() {}
        removeAttribute() { this.src = ''; }
        emit(name) { this.dispatchEvent(new Event(name)); }
    }
    class TestURL extends URL {}
    TestURL.createObjectURL = () => { const url = 'blob:test-' + urls.size; urls.add(url); return url; };
    TestURL.revokeObjectURL = url => urls.delete(url);
    const storage = map => ({ getItem: key => map.get(key) || null, setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key) });
    const h = { sounds, calls, writes, session, local, urls, status: 200, fetch: async url => url.endsWith('/session') ? { token: 'session-' + new URL(url).hostname } : { url: 'https://media.test/song.mp3', availability: 'full' },
        set playHook(value) { playHook = value; }, set failSave(value) { failSave = value; } };
    const context = vm.createContext({ window: new EventTarget(), Event, CustomEvent: class extends Event { constructor(name, options) { super(name); this.detail = options.detail; } },
        Audio: TestAudio, URL: TestURL, Blob, TextDecoder, AbortController, DOMException, setTimeout, clearTimeout,
        sessionStorage: storage(session), localStorage: storage(local), navigator: {}, db: initial,
        runDataPersistence: async fn => fn(), dexieDB: { globalSettings: { put: async value => { if (failSave) throw new Error('disk full'); writes.push(plain(value)); } }, transaction: async (mode, table, fn) => fn() },
        fetch: async (url, options) => { calls.push({ url, options }); const body = await h.fetch(url, options); return { ok: h.status >= 200 && h.status < 300, status: h.status, headers: { get: () => null }, text: async () => JSON.stringify(body) }; }, ...extras });
    vm.runInContext(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '', context);
    h.music = context.window.UvUMusic; h.context = context; h.db = initial;
    return h;
}

test('retrying an interrupted song reloads it and restores the last position on the new media', async () => {
    const h = harness(), a = h.music.importURL('https://media.test/a', { id: 'a' });
    await h.music.player.play(a);
    h.sounds[0].currentTime = 80; h.sounds[0].emit('timeupdate'); h.sounds[0].emit('error');
    await h.music.player.retry();
    assert.equal(h.sounds.length, 2);
    h.sounds[1].emit('loadedmetadata');
    assert.equal(h.sounds[1].currentTime, 80);
    assert.equal(h.music.player.snapshot().position, 80);
});

test('native pause before ended advances, list wraps, and manual pause never advances', async () => {
    const h = harness(), a = h.music.importURL('https://media.test/a', {id:'a'}), b = h.music.importURL('https://media.test/b', {id:'b'});
    await h.music.player.play(a,[a,b]); let audio=h.sounds.at(-1); audio.ended=true;audio.paused=true;audio.emit('pause');audio.emit('ended');await tick();
    assert.equal(h.music.player.snapshot().track.id,'b');
    h.music.player.setMode('list');audio=h.sounds.at(-1);audio.ended=true;audio.paused=true;audio.emit('pause');audio.emit('ended');await tick();
    assert.equal(h.music.player.snapshot().track.id,'a');
    await h.music.player.toggle();audio=h.sounds.at(-1);audio.ended=true;audio.emit('ended');await tick();assert.equal(h.music.player.snapshot().track.id,'a');
    h.music.player.stop();
});

test('shuffle exhausts a round and previous follows actual history; explicit next has priority', async () => {
    const h=harness(), songs=['a','b','c','d'].map(id=>h.music.importURL('https://media.test/'+id,{id}));
    await h.music.player.play(songs[0],songs);h.music.player.setMode('shuffle');const heard=['a'];
    for(let i=0;i<3;i++){await h.music.player.next();heard.push(h.music.player.snapshot().track.id);}
    assert.equal(new Set(heard).size,4);await h.music.player.previous();assert.equal(h.music.player.snapshot().track.id,heard[2]);
    assert.equal(h.music.player.enqueue(songs[0],true),true);await h.music.player.next();assert.equal(h.music.player.snapshot().track.id,'a');
    h.music.player.stop();
});

test('queue reorder and clear retain current audio; repeated failure skipping stops after one bounded pass', async () => {
    const h=harness({musicSettings:{endpoint:'https://one.test'}});const songs=['a','b','c'].map(id=>track(id));await h.music.player.play(songs[1],songs);
    h.music.player.move(0,2);assert.deepEqual(plain(h.music.player.snapshot().queue.map(t=>t.id)),['b','c','a']);assert.equal(h.music.player.snapshot().index,0);
    h.music.player.clear();assert.deepEqual(plain(h.music.player.snapshot().queue.map(t=>t.id)),['b']);assert.equal(h.music.player.snapshot().playing,true);
    h.music.player.setSkipUnavailable(true);h.music.player.setMode('list');h.fetch=async url=>{if(url.endsWith('/session'))return{token:'session'};throw new Error('Network unavailable');};
    await h.music.player.play(songs[0],songs);await tick();await tick();
    assert.equal(h.music.player.snapshot().phase,'error');assert.equal(h.music.player.snapshot().playing,false);assert.ok(h.calls.length<12);
    h.music.player.stop();
});

test('playlist and local metadata edits persist, preserve binary identity and roll back failed writes', async () => {
    const h=harness();const song=h.music.importURL('https://media.test/a',{id:'a',title:'Old'});await h.music.toggleFavorite(song);const p=await h.music.addPlaylist('Old list');await h.music.addToPlaylist(p.id,song);
    await h.music.renamePlaylist(p.id,'New list');await h.music.updateLocal(song,{title:'New',artists:['Artist'],cover:'javascript:bad'});
    assert.equal(h.music.library().favorites[0].title,'New');assert.equal(h.music.library().playlists[0].tracks[0].title,'New');assert.equal(h.music.library().favorites[0].cover,'');
    h.failSave=true;await assert.rejects(h.music.renamePlaylist(p.id,'Failed'));assert.equal(h.music.library().playlists[0].name,'New list');h.music.player.stop();
});

test('lyric cache is bounded, explicitly clearable, and never bypasses cancellation',async()=>{
    const h=harness({musicSettings:{endpoint:'https://one.test'}});let count=0;h.fetch=async url=>url.endsWith('/session')?{token:'token'}:(count++,{lyric:'[00:01]Hi'});
    await h.music.lyrics(track('a'));await h.music.lyrics(track('a'));assert.equal(count,1);
    const controller=new AbortController();controller.abort();await assert.rejects(h.music.lyrics(track('a'),controller.signal),{name:'AbortError'});
    h.music.clearMetadataCache();await h.music.lyrics(track('a'));assert.equal(count,2);
});

test('fresh shuffle queues start with requested track once and permission retry reuses current audio',async()=>{
    const h=harness(),songs=['a','b','c'].map(id=>h.music.importURL('https://media.test/'+id,{id}));h.music.player.setMode('shuffle');await h.music.player.play(songs[0],songs);const heard=['a'];for(let i=0;i<2;i++){await h.music.player.next();heard.push(h.music.player.snapshot().track.id);}assert.equal(new Set(heard).size,3);
    h.playHook=()=>Promise.reject(Object.assign(new Error('blocked'),{name:'NotAllowedError'}));await h.music.player.play(songs[0]);const before=h.sounds.length;h.playHook=null;await h.music.player.retry();assert.equal(h.sounds.length,before);assert.equal(h.music.player.snapshot().playing,true);h.music.player.stop();
});

test('replacing a shuffle queue includes the previous song in its first round',async()=>{
    const h=harness({}, {Math:Object.assign(Object.create(Math),{random:()=>0})}),songs=['a','b','c'].map(id=>h.music.importURL('https://media.test/'+id,{id}));await h.music.player.play(songs[0]);h.music.player.setMode('shuffle');await h.music.player.play(songs[1],songs);const heard=['b'];for(let i=0;i<2;i++){await h.music.player.next();heard.push(h.music.player.snapshot().track.id);}assert.deepEqual(heard.sort(),['a','b','c']);h.music.player.stop();
});

test('player toggle retries a failed stream through source resolution and retains failure text',async()=>{
    const h=harness({musicSettings:{endpoint:'https://one.test'}});await h.music.player.play(track('a'));h.sounds.at(-1).emit('error');const count=h.calls.filter(c=>c.url.endsWith('/stream')).length;h.playHook=()=>Promise.reject(new Error('Network audio error'));await h.music.player.toggle();assert.equal(h.calls.filter(c=>c.url.endsWith('/stream')).length,count+1);assert.equal(h.music.player.snapshot().phase,'error');assert.ok(h.music.player.snapshot().error);h.music.player.stop();
});

test('late audio errors after manual pause never trigger automatic skipping',async()=>{
    const h=harness(),songs=['a','b'].map(id=>h.music.importURL('https://media.test/'+id,{id}));h.music.player.setSkipUnavailable(true);await h.music.player.play(songs[0],songs);await h.music.player.toggle();h.sounds.at(-1).emit('error');await tick();assert.equal(h.music.player.snapshot().track.id,'a');assert.equal(h.music.player.snapshot().playing,false);h.music.player.stop();
});

test('portable tracks allowlist fields and reject active URLs', () => {
    const h = harness(); assert.ok(h.music, 'UvUMusic global is installed');
    const value = h.music.normalizeTrack(track('1', { cookie: 'secret', url: 'https://signed.test/song?token=private', cover: 'javascript:alert(1)', pageUrl: 'https://bad.test/?token=secret', artists: ['A', 2] }));
    assert.deepEqual(plain(value), { provider: 'netease', id: '1', title: 'Song 1', artists: ['A'], album: 'Album', cover: '', duration: 120, availability: 'unknown' });
    assert.throws(() => h.music.normalizeTrack({ ...track('1'), provider: 'evil' }));
    assert.equal(h.music, h.context.UvUMusic);
});

test('library writes serialize, use partial persistence and roll back on failure', async () => {
    const h = harness();
    await Promise.all([h.music.toggleFavorite(track('1')), h.music.toggleFavorite(track('2'))]);
    assert.equal(h.music.library().favorites.length, 2);
    assert.deepEqual(h.writes.map(item => item.key), ['musicLibrary', 'musicLibrary']);
    h.failSave = true;
    await assert.rejects(h.music.toggleFavorite(track('3')), /disk full/);
    assert.deepEqual(plain(h.music.library().favorites.map(item => item.id)), ['1', '2']);
    assert.ok(!JSON.stringify(h.db).includes('session-'));
});

test('gateway tokens stay outside settings and are scoped to canonical endpoint', async () => {
    const h = harness();
    await h.music.saveSettings({ endpoint: 'https://one.test/', remember: true, cookie: 'no' });
    await h.music.accounts();
    await h.music.saveSettings({ endpoint: 'https://two.test' });
    await h.music.accounts();
    const authenticated = h.calls.filter(call => call.url.endsWith('/accounts'));
    assert.equal(authenticated[0].options.headers.Authorization, 'Bearer session-one.test');
    assert.equal(authenticated[1].options.headers.Authorization, 'Bearer session-two.test');
    assert.ok(h.calls.every(call => call.options.credentials === 'omit'));
    assert.equal(h.local.size, 2);
    assert.deepEqual(Object.keys(h.db.musicSettings).sort(), ['endpoint', 'providers', 'publicSources', 'remember']);
    assert.throws(() => h.music.request('https://other.test/accounts'));
});

test('unconfigured gateway has clear errors and cancelled requests do not create sessions', async () => {
    const h = harness();
    await assert.rejects(h.music.search('song'), /音乐登录服务尚未配置/);
    await h.music.saveSettings({ endpoint: 'https://one.test' });
    const controller = new AbortController(); controller.abort();
    await assert.rejects(h.music.search('song', ['qq'], 1, controller.signal), { name: 'AbortError' });
    assert.equal(h.calls.length, 0);
});

test('a late stream response cannot replace a newer playback intent', async () => {
    const h = harness({ musicSettings: { endpoint: 'https://one.test' } }), slow = deferred();
    h.fetch = async url => url.endsWith('/session') ? { token: 'token' } : url.includes('/1/stream') ? slow.promise : { url: 'https://media.test/two.mp3', availability: 'preview' };
    const first = h.music.player.play(track('1')); await tick();
    await h.music.player.play(track('2'));
    slow.resolve({ url: 'https://media.test/one.mp3', availability: 'full' }); await first;
    assert.equal(h.music.player.snapshot().track.id, '2');
    assert.equal(h.music.player.snapshot().track.availability, 'preview');
    assert.equal(h.sounds.filter(sound => !sound.paused).length, 1);
    assert.ok(h.sounds.at(-1).src.includes('two.mp3'));
    assert.ok(!JSON.stringify(h.music.library()).includes('media.test'));
    h.music.player.stop();
});

test('autoplay denial becomes blocked and retry reuses the loaded audio synchronously', async () => {
    const h = harness(); h.playHook = () => Promise.reject(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
    const song = h.music.importURL('https://media.test/one.mp3', { title: 'Direct' });
    await h.music.player.play(song);
    assert.equal(h.music.player.snapshot().phase, 'blocked');
    let immediate = false; h.playHook = () => { immediate = true; return Promise.resolve(); };
    const retry = h.music.player.toggle(); assert.equal(immediate, true); await retry;
    assert.equal(h.music.player.snapshot().playing, true);
    assert.equal(h.sounds.length, 1); assert.equal(h.calls.length, 0);
    h.music.player.stop();
});

test('queue is bounded, restored without autoplay and old audio events are ignored', async () => {
    const h = harness({ musicLibrary: { queue: [track('restore')], playerPrefs: { mode: 'one' } } });
    assert.equal(h.music.player.snapshot().playing, false); assert.equal(h.sounds.length, 0);
    assert.equal(h.music.player.snapshot().queue.length, 1);
    const one = h.music.importURL('https://media.test/one.mp3', { id: 'a' }), two = h.music.importURL('https://media.test/two.mp3', { id: 'b' });
    await h.music.player.play(one, [one, two]); const old = h.sounds.at(-1);
    await h.music.player.next(); old.emit('ended'); old.emit('error');
    assert.equal(h.music.player.snapshot().track.id, 'b');
    for (let i = 0; i < 510; i++) h.music.player.enqueue(track(String(i)));
    assert.equal(h.music.player.snapshot().queue.length, 500);
    h.music.player.stop();
});

test('voice resume only resumes the same uninterrupted user intent', async () => {
    const h = harness(), song = h.music.importURL('https://media.test/one.mp3');
    await h.music.player.play(song); const resume = h.music.player.suspendVoice();
    assert.equal(h.music.player.snapshot().playing, false); await resume();
    assert.equal(h.music.player.snapshot().playing, true);
    const obsolete = h.music.player.suspendVoice(); await h.music.player.toggle(); await h.music.player.toggle(); await obsolete();
    assert.equal(h.music.player.snapshot().playing, false);
    h.music.player.stop();
});

test('unsafe stream URLs fail closed and oversized JSON is rejected', async () => {
    const h = harness({ musicSettings: { endpoint: 'https://one.test' } });
    h.fetch = async url => url.endsWith('/session') ? { token: 'token' } : { url: 'javascript:alert(1)', availability: 'full' };
    await h.music.player.play(track('1'));
    assert.equal(h.music.player.snapshot().phase, 'error'); assert.equal(h.sounds.length, 0);
    h.fetch = async () => ({ lyric: 'x'.repeat(2100000) });
    await assert.rejects(h.music.lyrics(track('1')), /large|limit/i);
});

test('search preserves provider failures without exposing extra account fields', async () => {
    const h = harness({ musicSettings: { endpoint: 'https://one.test' } });
    h.fetch = async url => url.endsWith('/session') ? { token: 'token' } : url.includes('/search?')
        ? { tracks: [track('1', { cookie: 'no', url: 'https://signed.test/secret' })], errors: [{ provider: 'qq', message: 'Unavailable' }], hasMore: true }
        : { accounts: [{ provider: 'netease', loggedIn: true, cookie: 'secret', user: { id: '1', name: 'Name', avatar: 'data:text/html,evil', cookie: 'secret' } }] };
    const results = await h.music.search('Song', ['netease', 'qq']);
    assert.equal(results.tracks.length, 1); assert.equal(results.hasMore, true); assert.equal(results.errors[0].provider, 'qq');
    assert.ok(!JSON.stringify(results).includes('cookie'));
    assert.deepEqual(plain(await h.music.accounts()), { accounts: [{ provider: 'netease', loggedIn: true, user: { id: '1', name: 'Name', avatar: '' } }] });
});

test('changing remember preference migrates the current endpoint token', async () => {
    const h = harness({ musicSettings: { endpoint: 'https://one.test', remember: true } });
    await h.music.accounts(); assert.equal(h.local.size, 1);
    await h.music.saveSettings({ remember: false });
    assert.equal(h.local.size, 0); assert.equal(h.session.size, 1);
    assert.ok(!JSON.stringify(h.db).includes('session-one.test'));
});

test('voice interruption prevents pending music from beginning over speech', async () => {
    const h = harness({ musicSettings: { endpoint: 'https://one.test' } }), pending = deferred();
    let streams = 0;
    h.fetch = async url => url.endsWith('/session') ? { token: 'token' } : (++streams === 1 ? pending.promise : { url: 'https://media.test/song.mp3' });
    const playing = h.music.player.play(track('1')); await tick();
    const resume = h.music.player.suspendVoice();
    pending.resolve({ url: 'https://media.test/song.mp3' }); await playing;
    assert.equal(h.music.player.snapshot().playing, false); assert.equal(h.sounds.length, 0);
    await resume(); assert.equal(h.music.player.snapshot().playing, true);
    h.music.player.stop();
});

test('audio bytes, signed sources and imported secrets never enter portable library', async () => {
    const h = harness();
    const song = h.music.importURL('https://media.test/song?token=transient', { cookie: 'secret', title: 'Track' });
    await h.music.toggleFavorite(song); h.music.player.enqueue(song);
    const portable = h.music.normalizeLibrary({ ...h.music.portableLibrary(), cookie: 'secret', queue: [track('1', { token: 'secret' })], playerPrefs: { token: 'secret', mode: 'shuffle' } });
    const encoded = JSON.stringify(portable);
    assert.ok(!encoded.includes('secret')); assert.ok(!encoded.includes('transient')); assert.ok(!encoded.includes('media.test'));
    await assert.rejects(h.music.importLocal({ size: 30 * 1024 * 1024 + 1, type: 'audio/mpeg' }), /30 MB/);
    await assert.rejects(h.music.importLocal({ size: 2, type: 'text/html' }), /audio/);
    h.music.player.stop();
});

test('local blobs stay in separate IndexedDB and object URLs are revoked on stop', async () => {
    const indexedDB = new IDBFactory(), h = harness({}, { indexedDB });
    const file = Object.assign(new Blob(['audio'], { type: 'audio/mpeg' }), { name: 'Track.mp3' });
    const song = await h.music.importLocal(file);
    assert.equal(song.provider, 'local'); assert.equal(song.title, 'Track');
    assert.equal(h.music.library().favorites.length, 1);
    assert.ok(!JSON.stringify(h.music.portableLibrary()).includes('blob:'));
    await h.music.player.play(song); assert.equal(h.urls.size, 1);
    h.music.player.stop(); assert.equal(h.urls.size, 0);
    const reopened = harness(plain(h.db), { indexedDB });
    await reopened.music.player.play(song); assert.equal(reopened.music.player.snapshot().playing, true);
    reopened.music.player.stop();
});

test('failed library save deletes the newly imported local blob', async () => {
    const indexedDB = new IDBFactory(), h = harness({}, { indexedDB }); h.failSave = true;
    const file = Object.assign(new Blob(['audio'], { type: 'audio/mpeg' }), { name: 'Track.mp3' });
    await assert.rejects(h.music.importLocal(file), /disk full/);
    const connection = await new Promise((resolve, reject) => { const request = indexedDB.open('uvu-music-local', 1); request.onsuccess = () => resolve(request.result); request.onerror = reject; });
    const count = await new Promise((resolve, reject) => { const transaction = connection.transaction('audio'), request = transaction.objectStore('audio').count(); request.onsuccess = () => resolve(request.result); request.onerror = reject; });
    assert.equal(count, 0); assert.equal(h.music.library().favorites.length, 0); connection.close();
});
test('cancelling a local import during metadata discards bytes before database write',async()=>{const controller=new AbortController(),pending=deferred(),indexedDB=new IDBFactory(),h=harness({}, {indexedDB,window:Object.assign(new EventTarget(),{UvUMusicMetadata:{read:()=>pending.promise}})}),file=Object.assign(new Blob(['audio'],{type:'audio/mpeg'}),{name:'track.mp3'}),task=h.music.importLocal(file,{signal:controller.signal});controller.abort();pending.resolve({title:'late'});await assert.rejects(task,{name:'AbortError'});assert.equal(h.music.library().favorites.length,0);assert.equal(h.writes.length,0);});

test('sleep and repeat modes act on the player without per-second database writes', async () => {
    const h = harness(), song = h.music.importURL('https://media.test/song.mp3');
    await h.music.player.play(song); await tick();
    const writes = h.writes.length, audio = h.sounds.at(-1);
    audio.currentTime = 5; audio.emit('timeupdate'); audio.currentTime = 6; audio.emit('timeupdate');
    assert.equal(h.writes.length, writes); assert.equal(h.music.player.snapshot().position, 6);
    h.music.player.setMode('one'); audio.emit('ended'); await tick();
    assert.equal(audio.currentTime, 0); assert.equal(h.music.player.snapshot().playing, true);
    h.music.player.setSleep(0.0001); await new Promise(resolve => setTimeout(resolve, 15));
    assert.equal(h.music.player.snapshot().playing, false); assert.equal(h.music.player.snapshot().sleepAt, 0);
    h.music.player.stop();
});

test('a queued pause event from an earlier pause cannot clear a resumed player', async () => {
    const h = harness(), song = h.music.importURL('https://media.test/song.mp3');
    await h.music.player.play(song); const audio = h.sounds.at(-1);
    await h.music.player.toggle(); await h.music.player.toggle();
    audio.emit('pause');
    assert.equal(h.music.player.snapshot().playing, true);
    h.music.player.stop();
});

test('a late session response for the old endpoint cannot install credentials or run accounts', async () => {
    const h = harness({ musicSettings: { endpoint: 'https://one.test' } }), pending = deferred();
    h.fetch = async url => url.includes('one.test') ? pending.promise : { token: 'two-token' };
    const accountRequest = h.music.accounts(); await tick();
    await h.music.saveSettings({ endpoint: 'https://two.test' });
    pending.resolve({ token: 'stale-token' });
    await assert.rejects(accountRequest, { name: 'AbortError' });
    assert.equal(h.session.size, 0); assert.equal(h.local.size, 0);
    assert.equal(h.calls.length, 1);
});

test('session creation requests server persistence and explains a disabled encrypted vault', async () => {
    const h = harness({ musicSettings: { endpoint: 'https://one.test', remember: true } });
    h.status = 400; h.fetch = async () => ({ error: { code: 'persistence_disabled', message: 'Request could not be completed' } });
    await assert.rejects(h.music.accounts(), error => error.code === 'persistence_disabled' && /记住登录/.test(error.message) && /加密/.test(error.message));
    assert.deepEqual(JSON.parse(h.calls[0].options.body), { remember: true });
    assert.equal(h.local.size, 0);
});

test('structured account errors preserve safe details without replacing the music session', async () => {
    const h = harness({ musicSettings: { endpoint: 'https://one.test' } });
    h.fetch = async url => {
        if (url.endsWith('/session')) return { token: 'token' };
        h.status = 401; return { error: { code: 'account_required', message: 'Login required' } };
    };
    await assert.rejects(h.music.playlists('qq'), error => error.code === 'account_required' && /登录/.test(error.message) && error.gatewayMessage === 'Login required');
    assert.equal(h.calls.filter(call => call.url.endsWith('/session')).length, 1);
});

test('a late unauthorized response reuses the refreshed token instead of clearing it', async () => {
    const h = harness({ musicSettings: { endpoint: 'https://one.test' } }), old = [deferred(), deferred()];
    const vault = 'uvu.music.session.v1:https%3A%2F%2Fone.test';
    h.session.set(vault, 'old-token');
    let oldRequests = 0, sessions = 0;
    h.fetch = async (url, options) => {
        if (url.endsWith('/session')) { h.status = 200; return { token: 'fresh-' + (++sessions) }; }
        if (options.headers.Authorization === 'Bearer old-token') {
            await old[oldRequests++].promise; h.status = 401;
            return { error: { code: 'unauthorized', message: 'Expired' } };
        }
        h.status = 200; return { accounts: [] };
    };
    const first = h.music.accounts(), late = h.music.accounts(); await tick();
    assert.equal(oldRequests, 2);
    old[0].resolve(); await first;
    assert.equal(h.session.get(vault), 'fresh-1');
    old[1].resolve(); await late;
    assert.equal(sessions, 1, 'the late response must not create a third session');
    assert.equal(h.session.get(vault), 'fresh-1');
    assert.deepEqual(h.calls.filter(c => c.url.endsWith('/accounts')).map(c => c.options.headers.Authorization),
        ['Bearer old-token', 'Bearer old-token', 'Bearer fresh-1', 'Bearer fresh-1']);
});

test('an old endpoint unauthorized response cannot clear its token or refresh after switching gateways', async () => {
    const h = harness({ musicSettings: { endpoint: 'https://one.test' } }), old = deferred();
    const oldVault = 'uvu.music.session.v1:https%3A%2F%2Fone.test', nextVault = 'uvu.music.session.v1:https%3A%2F%2Ftwo.test';
    h.session.set(oldVault, 'old-host-token'); h.session.set(nextVault, 'new-host-token');
    h.fetch = async url => {
        if (url.endsWith('/session')) { h.status = 200; return { token: 'unwanted-session' }; }
        await old.promise; h.status = 401; return { error: { code: 'unauthorized' } };
    };
    const request = h.music.accounts(); await tick();
    await h.music.saveSettings({ endpoint: 'https://two.test' }); old.resolve();
    await assert.rejects(request, { name: 'AbortError' });
    assert.equal(h.calls.length, 1, 'a retired gateway must receive no refresh request');
    assert.equal(h.session.get(oldVault), 'old-host-token');
    assert.equal(h.session.get(nextVault), 'new-host-token');
});

test('unknown gateway error details are bounded and redact credential-looking content', async () => {
    const h = harness({ musicSettings: { endpoint: 'https://one.test' } });
    h.fetch = async url => {
        if (url.endsWith('/session')) return { token: 'token' };
        h.status = 503; return { error: { code: 'custom_failure', message: 'Try later\nBearer private-bearer token=private-token https://secret.test/a?cookie=private-cookie ' + 'x'.repeat(1000) } };
    };
    await assert.rejects(h.music.accounts(), error => error.code === 'custom_failure' && error.message.length <= 350 && !/private|secret.test/.test(error.message + error.gatewayMessage));
});

test('subscribing before loadData does not permanently discard the persisted queue', async () => {
    const h = harness(); let received;
    h.music.player.subscribe(value => { received = value; });
    assert.equal(received.queue.length, 0);
    h.db.musicLibrary = { queue: [track('restored')], playerPrefs: { mode: 'shuffle' } };
    assert.equal(h.music.player.snapshot().queue[0].id, 'restored');
    assert.equal(h.music.player.snapshot().mode, 'shuffle');
    h.music.player.enqueue(track('manual'));
    h.db.musicLibrary = { queue: [track('different')], playerPrefs: { mode: 'one' } };
    assert.deepEqual(plain(h.music.player.snapshot().queue.map(item => item.id)), ['restored', 'manual']);
    h.music.player.stop();
});

test('seeking before a stream resolves cannot strand playback in loading', async () => {
    const h = harness({ musicSettings: { endpoint: 'https://one.test' } }), pending = deferred();
    h.fetch = async url => url.endsWith('/session') ? { token: 'token' } : pending.promise;
    const playing = h.music.player.play(track('1')); await tick();
    h.music.player.seek(10);
    pending.resolve({ url: 'https://media.test/song.mp3', availability: 'full' }); await playing;
    assert.equal(h.music.player.snapshot().playing, true);
    assert.equal(h.music.player.snapshot().phase, 'playing');
    assert.equal(h.sounds.length, 1);
    h.music.player.stop();
});

test('seeking while browser play permission is pending preserves its playback generation', async () => {
    const h = harness(), pending = deferred(), song = h.music.importURL('https://media.test/song.mp3');
    h.playHook = () => pending.promise;
    const playing = h.music.player.play(song); await tick();
    h.music.player.seek(10); pending.resolve(); await playing;
    assert.equal(h.music.player.snapshot().playing, true);
    assert.equal(h.music.player.snapshot().position, 10);
    h.music.player.stop();
});

test('successful streams with unknown availability never claim full access', async () => {
    const h = harness({ musicSettings: { endpoint: 'https://one.test' } });
    h.fetch = async url => url.endsWith('/session') ? { token: 'token' } : { url: 'https://media.test/song.mp3', availability: 'unknown' };
    await h.music.player.play(track('1'));
    assert.equal(h.music.player.snapshot().track.availability, 'unknown');
    h.music.player.stop();
});

test('deleting local audio removes every metadata reference, blob and current playback', async () => {
    const indexedDB = new IDBFactory(), h = harness({}, { indexedDB });
    const file = Object.assign(new Blob(['audio'], { type: 'audio/mpeg' }), { name: 'Track.mp3' });
    const song = await h.music.importLocal(file), list = await h.music.addPlaylist('List');
    await h.music.addToPlaylist(list.id, song); await h.music.player.play(song); await tick();
    assert.equal(h.music.library().recent.length, 1); assert.equal(h.urls.size, 1);
    await h.music.deleteLocal(song);
    const saved = h.music.library();
    assert.equal(saved.favorites.length, 0); assert.equal(saved.recent.length, 0); assert.equal(saved.queue.length, 0); assert.equal(saved.playlists[0].tracks.length, 0);
    assert.equal(h.music.player.snapshot().track, null); assert.equal(h.urls.size, 0);
    const reopened = harness({}, { indexedDB }); await reopened.music.player.play(song);
    assert.equal(reopened.music.player.snapshot().phase, 'error');
});

test('failed local deletion restores the blob and library while preserving playback', async () => {
    const indexedDB = new IDBFactory(), h = harness({}, { indexedDB });
    const file = Object.assign(new Blob(['audio'], { type: 'audio/mpeg' }), { name: 'Track.mp3' });
    const song = await h.music.importLocal(file); await h.music.player.play(song); await tick();
    const before = plain(h.music.library()); h.failSave = true;
    await assert.rejects(h.music.deleteLocal(song), /disk full/);
    assert.deepEqual(plain(h.music.library()), before); assert.equal(h.music.player.snapshot().playing, true); assert.equal(h.urls.size, 1);
    const reopened = harness({}, { indexedDB }); await reopened.music.player.play(song);
    assert.equal(reopened.music.player.snapshot().playing, true);
    reopened.music.player.stop(); h.music.player.stop();
});

test('deleting transient direct audio clears its session source and rejects remote tracks', async () => {
    const h = harness(), song = h.music.importURL('https://media.test/song.mp3');
    await h.music.toggleFavorite(song); await h.music.player.play(song);
    await h.music.deleteLocal(song);
    await h.music.player.play(song); assert.equal(h.music.player.snapshot().phase, 'error');
    await assert.rejects(h.music.deleteLocal(track('remote')), /local/i);
    h.music.player.stop();
});

test('local deletion waits for metadata commit before stopping the current player', async () => {
    const indexedDB = new IDBFactory(), h = harness({}, { indexedDB }), pending = deferred();
    const file = Object.assign(new Blob(['audio'], { type: 'audio/mpeg' }), { name: 'Track.mp3' });
    const song = await h.music.importLocal(file); await h.music.player.play(song); await tick();
    h.context.dexieDB.globalSettings.put = () => pending.promise;
    const deleting = h.music.deleteLocal(song); await tick();
    assert.equal(h.music.player.snapshot().playing, true); assert.equal(h.urls.size, 1);
    pending.resolve(); await deleting;
    assert.equal(h.music.player.snapshot().playing, false); assert.equal(h.urls.size, 0);
});

test('public music requires explicit activation and keeps its provider separate from account music', async () => {
    const h = harness(); let count = 0;
    const song = track('1857979755', {provider:'gd-netease',artworkId:'109951166139384942'});
    h.context.window.UvUPublicMusic = {search:async()=>{count++;return{tracks:[song],hasMore:false,errors:[]};},lyrics:async()=>({lyric:'words'})};
    await assert.rejects(h.music.search('song',['gd-netease']), /开启/); assert.equal(count,0);
    await h.music.saveSettings({publicSources:['gd-netease','unknown']});
    assert.deepEqual(plain(h.music.settings().publicSources),['gd-netease']);
    const found = await h.music.search('song',['gd-netease']); assert.equal(found.tracks[0].provider,'gd-netease');
    assert.equal(found.tracks[0].artworkId,song.artworkId); assert.notEqual(h.music.key(song),h.music.key(track(song.id)));
    assert.equal((await h.music.lyrics(song)).lyric,'words'); assert.equal(h.calls.length,0); assert.equal(h.session.size,0);
});

test('public playback retains safe cover metadata but never stores the media URL; disabling stops playback', async () => {
    const h = harness({musicSettings:{publicSources:['gd-netease']}});
    const song = track('1857979755',{provider:'gd-netease'});
    h.context.window.UvUPublicMusic = {stream:async()=>({url:'https://m801.music.126.net/a.mp3',cover:'https://p2.music.126.net/a.jpg',availability:'unknown'})};
    await h.music.player.play(song); await tick();
    assert.equal(h.music.player.snapshot().playing,true); assert.equal(h.music.player.snapshot().track.cover,'https://p2.music.126.net/a.jpg');
    assert.ok(!JSON.stringify(h.db).includes('a.mp3')); assert.equal(h.calls.length,0);
    await h.music.saveSettings({publicSources:[]}); assert.equal(h.music.player.snapshot().playing,false);
});

test('disabling public source while a stream resolves cannot start late audio', async () => {
    const h = harness({musicSettings:{publicSources:['gd-netease']}}), pending = deferred();
    h.context.window.UvUPublicMusic = {stream:()=>pending.promise};
    const playing = h.music.player.play(track('1',{provider:'gd-netease'})); await tick();
    await h.music.saveSettings({publicSources:[]}); pending.resolve({url:'https://m801.music.126.net/a.mp3',availability:'unknown'}); await playing;
    assert.equal(h.sounds.length,0); assert.equal(h.music.player.snapshot().playing,false);
});

test('imported platform songs use public playback and matching lyrics without login or changing original IDs', async () => {
    const h=harness({musicSettings:{publicSources:['gd-netease'],playbackSource:'public'}}),seen=[];
    h.context.window.UvUPublicMusic={
        match:async value=>({...value,provider:'gd-netease',id:'987'}),
        stream:async value=>{seen.push(value);return{url:'https://m801.music.126.net/public.mp3',availability:'unknown'};},
        lyrics:async value=>{seen.push(value);return{lyric:'matching recording'};}
    };
    const original=track('QQMID',{provider:'qq'});await h.music.player.play(original);
    assert.equal(h.music.player.snapshot().playing,true);assert.equal(h.music.player.snapshot().track.provider,'qq');
    assert.equal(h.music.player.snapshot().track.id,'QQMID');assert.equal(h.music.player.snapshot().track.availability,'unknown');
    assert.equal((await h.music.lyrics(original)).lyric,'matching recording');
    assert.ok(seen.every(t=>t.provider==='gd-netease'&&t.id==='987'));assert.equal(h.calls.length,0);
    assert.ok(!JSON.stringify(h.db).includes('public.mp3'));h.music.player.stop();
});

test('switching playback source cancels pending public resolution and normal lyrics stay isolated', async () => {
    const h=harness({musicSettings:{endpoint:'https://one.test',publicSources:['gd-netease'],playbackSource:'public'}}),pending=deferred();
    h.context.window.UvUPublicMusic={match:async v=>({...v,provider:'gd-netease'}),stream:()=>pending.promise,lyrics:async()=>({lyric:'public lyrics'})};
    const song=track('123');assert.equal((await h.music.lyrics(song)).lyric,'public lyrics');
    const playing=h.music.player.play(song);await tick();await h.music.saveSettings({playbackSource:'account'});
    pending.resolve({url:'https://m801.music.126.net/late.mp3'});await playing;assert.equal(h.sounds.length,0);
    h.fetch=async url=>url.endsWith('/session')?{token:'ok'}:{lyric:'account lyrics'};
    assert.equal((await h.music.lyrics(song)).lyric,'account lyrics');
    await h.music.saveSettings({playbackSource:'public'});await h.music.saveSettings({publicSources:[]});
    assert.notEqual(h.music.settings().playbackSource,'public','disabling public source also resets public routing');
});
test('explicit source reload replaces currently loaded audio while keeping original identity and queue', async () => {
    const h=harness({musicSettings:{publicSources:['gd-netease'],playbackSource:'public'}});let selected='first';
    h.context.window.UvUPublicMusic={match:async value=>({...value,provider:'gd-netease',id:selected}),stream:async value=>({url:'https://m801.music.126.net/'+value.id+'.mp3'})};
    const original=track('QQMID',{provider:'qq'});await h.music.player.play(original,[original,track('next')]);
    selected='second';await h.music.player.play(original,undefined,{reloadSource:true});
    assert.equal(h.sounds.length,2);assert.match(h.sounds[1].src,/second\.mp3$/);
    assert.equal(h.music.player.snapshot().track.id,'QQMID');assert.equal(h.music.player.snapshot().queue.length,2);h.music.player.stop();
});

test('public matching failure offers manual search instead of a misleading network error', async () => {
    const h=harness({musicSettings:{publicSources:['gd-netease'],playbackSource:'public'}});
    h.context.window.UvUPublicMusic={match:async()=>{throw Object.assign(new Error('公共源存在多个同名版本，请在公共源中手动选择'),{code:'public_match'});}};
    await h.music.player.play(track('QQMID',{provider:'qq'}));
    assert.equal(h.music.player.snapshot().errorCode,'public_match');
    assert.match(h.music.player.snapshot().error,/手动搜索/);assert.doesNotMatch(h.music.player.snapshot().error,/网络/);
    assert.equal(h.sounds.length,0);h.music.player.stop();
});

test('resume across a reload stores only track identity and requires a new play action', async () => {
    const song=track('resume'), initial={musicSettings:{endpoint:'https://one.test'},musicLibrary:{queue:[song]}};
    const h=harness(initial);
    assert.equal(h.music.player.setCheckpoint(true),true);
    await h.music.player.play(song);
    h.sounds[0].currentTime=80;h.sounds[0].emit('timeupdate');
    const item=[...h.session.entries()].find(([key])=>key.startsWith('uvu.music.position.'));
    assert.deepEqual(JSON.parse(item[1]),{provider:song.provider,serverId:'',id:'resume',position:80});
    const reloaded=harness(plain(initial));reloaded.session.set(...item);
    assert.equal(reloaded.music.player.checkpoint().position,80);
    assert.equal(reloaded.calls.length,0);
    await reloaded.music.player.resumeCheckpoint();
    reloaded.sounds[0].emit('loadedmetadata');
    assert.equal(reloaded.sounds[0].currentTime,80);
    assert.equal(reloaded.music.player.setCheckpoint(false),true);
    assert.equal(reloaded.music.player.checkpoint(),null);
    h.music.player.stop();reloaded.music.player.stop();
});

test('legacy checkpoint with an ambiguous Navidrome song ID is skipped, while a server-scoped checkpoint resolves',()=>{
    const a=track('same',{provider:'navidrome',serverId:'home'}),b=track('same',{provider:'navidrome',serverId:'studio'});
    const h=harness({musicLibrary:{queue:[a,b]}});h.music.player.setCheckpoint(true);
    const key=[...h.session.keys()].find(value=>value.startsWith('uvu.music.position.'));assert.ok(key);
    h.session.set(key,JSON.stringify({provider:'navidrome',id:'same',position:42}));
    assert.equal(h.music.player.checkpoint(),null,'old checkpoints without serverId cannot guess between accounts');
    h.session.set(key,JSON.stringify({provider:'navidrome',serverId:'studio',id:'same',position:42}));
    assert.equal(h.music.player.checkpoint().track.serverId,'studio');
});

test('F-86 a changed playlist version with the same total requires a fresh preview', async () => {
    const h = harness({ musicSettings: { endpoint: 'https://one.test' } });
    let fail = true, revision = 'a'.repeat(64);
    h.fetch = async url => {
        if (url.endsWith('/session')) return { token: 'ok' };
        const page = Number(new URL(url).searchParams.get('page'));
        if (page === 2 && fail) throw Error('temporary');
        return { tracks: [track(String(page))], hasMore: page === 1, total: 2, revision };
    };
    let partial;
    await assert.rejects(h.music.previewPlaylist('123', 'netease'), error => {
        partial = error.preview;
        return partial.nextPage === 2 && partial.sourceRevision === revision;
    });
    fail = false;
    revision = 'b'.repeat(64);
    await assert.rejects(h.music.previewPlaylist('123', 'netease', undefined, undefined, partial), error =>
        error.preview.restartRequired && error.preview.nextPage === 1 && error.preview.tracks.length === 1);
    const fresh = await h.music.previewPlaylist('123', 'netease');
    assert.equal(fresh.tracks.length, 2);
});

test('F-88 repeat page preserves previously validated songs for a partial save', async () => {
    const h = harness({ musicSettings: { endpoint: 'https://one.test' } });
    h.fetch = async url => url.endsWith('/session') ? { token: 'ok' } : { tracks: [track('1')], hasMore: true, total: 2 };
    await assert.rejects(h.music.previewPlaylist('123', 'netease'), error =>
        error.preview.tracks.length === 1 && error.preview.nextPage === 2 && error.preview.partial);
});

test('F-89 failing to read accounts on a candidate gateway leaves the previous setting active', async () => {
    const h = harness({ musicSettings: { endpoint: 'https://old.test' } });
    let fail = true;
    h.fetch = async url => {
        if (url.endsWith('/health')) return { ok: true, ready: true };
        if (url.endsWith('/session')) return { token: 'mock' };
        if (url.endsWith('/accounts') && fail) throw Error('candidate not available');
        return { accounts: [] };
    };
    await assert.rejects(h.music.switchGateway('https://next.test', false), /candidate not available/);
    assert.equal(h.music.gateway().endpoint, 'https://old.test');
    assert.equal(h.writes.length, 0);
    fail = false;
    await h.music.switchGateway('https://next.test', false);
    assert.equal(h.music.gateway().endpoint, 'https://next.test');
});
