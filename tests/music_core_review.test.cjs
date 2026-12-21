// Independent integration review; no real account, network or application source mutations.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const {webcrypto}=require('node:crypto');
const {harness,plain}=require('./helpers/music_harness.cjs');
function enhanced(initial={},extra={}){const h=harness(initial,{TextEncoder,crypto:webcrypto,...extra});Object.assign(h.context.window,{navigator:h.context.navigator,crypto:webcrypto,localStorage:h.context.localStorage,sessionStorage:h.context.sessionStorage});for(const n of ['runtime','library_tools','lyrics'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/modules/music_'+n+'.js'),'utf8'),h.context);return h;}
function fadeHarness(){const h=enhanced();let finish;h.context.window.UvUMusicExtensions={settings:()=>({fade:true}),audio:{attach:async()=>{},fadeOut:()=>new Promise(r=>finish=r),resetGain(){}}};return{h,finish:()=>finish(),a:h.music.importURL('https://media.test/a',{id:'a'}),b:h.music.importURL('https://media.test/b',{id:'b'})};}

test('speech begun during a pending fade prevents the next song starting over speech',async()=>{const f=fadeHarness(),{h,a,b}=f;try{await h.music.player.play(a);const next=h.music.player.play(b);const release=h.music.player.suspendVoice();f.finish();await next;assert.equal(h.music.player.snapshot().playing,false);assert.ok(h.sounds.every(s=>s.paused));await release();}finally{h.music.player.stop();}});

test('a newer manual seek cancels a pending automatic transition fade',async()=>{const f=fadeHarness(),{h,a,b}=f;try{await h.music.player.play(a);const next=h.music.player.play(b);h.music.player.seek(20);f.finish();await next;assert.equal(h.music.player.snapshot().track.id,'a');assert.equal(h.music.player.snapshot().position,20);}finally{h.music.player.stop();}});

test('enabling single-page playback on already playing audio immediately claims ownership',async()=>{const h=enhanced();let claims=0;h.context.window.UvUMusicRuntime.coordinator.acquire=async()=>{claims++;return true;};try{await h.music.player.play(h.music.importURL('https://media.test/a',{id:'a'}));assert.equal(claims,0);await h.music.configurePlayback({singlePage:true});assert.equal(claims,1);}finally{h.music.player.stop();}});

test('failed disabling settings preserves persistent checkpoint bytes and the live lease',async()=>{const h=enhanced();let releases=0;await h.music.configurePlayback({singlePage:true,persistentCheckpoint:true});h.local.set('uvu.music.position.v1:/:persistent','sentinel checkpoint');h.context.window.UvUMusicRuntime.coordinator.release=()=>releases++;h.failSave=true;await assert.rejects(h.music.configurePlayback({singlePage:false,persistentCheckpoint:false}),/disk full/);assert.equal(h.music.library().tools.playback.singlePage,true);assert.equal(h.local.get('uvu.music.position.v1:/:persistent'),'sentinel checkpoint');assert.equal(releases,0);});

test('restoring beyond a changed recording duration reports a valid actual position',async()=>{const h=enhanced(),t=h.music.importURL('https://media.test/a',{id:'a'});try{await h.music.configurePlayback({persistentCheckpoint:true});h.local.set('uvu.music.position.v1:/:persistent',JSON.stringify({track:t,position:80,queue:[t],mode:'order',at:Date.now()}));await h.music.player.resumeCheckpoint();h.sounds[0].duration=10;h.sounds[0].emit('loadedmetadata');assert.equal(h.music.player.snapshot().position,h.sounds[0].currentTime);assert.ok(h.music.player.snapshot().position<10);}finally{h.music.player.stop();}});

test('corrupt persistent checkpoint mode is ignored safely',async()=>{const h=enhanced(),t=h.music.importURL('https://media.test/a',{id:'a'});try{await h.music.configurePlayback({persistentCheckpoint:true});h.local.set('uvu.music.position.v1:/:persistent',JSON.stringify({track:t,position:5,queue:[t],mode:'corrupt',at:Date.now()}));await assert.doesNotReject(async()=>h.music.player.resumeCheckpoint());}finally{h.music.player.stop();}});

test('sleep deadline and stop-after-current rule survive reload without credentials',async()=>{const values=new Map(),storage={getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)},h=enhanced({}, {localStorage:storage});const track=h.music.importURL('https://media.test/a',{id:'sleep'});await h.music.player.play(track);h.music.player.setSleep(15);const saved=JSON.parse(values.get('uvu.music.sleep.v1:/'));assert.ok(saved.deadlineAt>Date.now());const restored=enhanced({}, {localStorage:storage});assert.equal(restored.music.player.snapshot().sleepAt,saved.deadlineAt);h.music.player.setSleep({mode:'track'});assert.equal(JSON.parse(values.get('uvu.music.sleep.v1:/')).rule.mode,'track');const restoredRule=enhanced({}, {localStorage:storage});assert.equal(restoredRule.music.player.snapshot().sleepAt,0);assert.equal(restoredRule.music.player.snapshot().sleepMode,'track');assert.equal(JSON.parse(values.get('uvu.music.sleep.v1:/')).rule.mode,'track');h.music.player.stop();});

test('expired sleep deadline clears itself on a fresh page load',()=>{const values=new Map([['uvu.music.sleep.v1:/',JSON.stringify({deadlineAt:Date.now()-1,rule:null})]]),storage={getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)},h=enhanced({}, {localStorage:storage});assert.equal(h.music.player.snapshot().sleepAt,0);assert.equal(values.has('uvu.music.sleep.v1:/'),false);});

test('offline public recording lyrics follow the cached recording despite account source preference',async()=>{const h=enhanced({musicSettings:{endpoint:'https://gateway.test',playbackSource:'account',publicSources:['gd-netease']}});const original={provider:'qq',id:'original',title:'Song',artists:['Singer'],album:'Album',duration:120},actual={...original,provider:'gd-netease',id:'cached-public'};let publicReads=0;h.context.window.UvUMusicExtensions={offline:{resolve:async()=>({blob:new Blob(['x']),offline:true,resolvedTrack:actual,resolvedKey:'gd-netease:cached-public'})}};h.context.window.UvUPublicMusic={lyrics:async t=>{publicReads++;return{lyric:'public '+t.id};}};h.fetch=async u=>u.endsWith('/session')?{token:'mock'}:{lyric:'account original'};try{await h.music.player.play(original);const lyric=await h.music.lyrics(original);assert.equal(lyric.resolvedKey,'gd-netease:cached-public');assert.equal(lyric.lyric,'public cached-public');assert.equal(publicReads,1);}finally{h.music.player.stop();}});

test('manual pause during fade still wins over the late fade completion',async()=>{const f=fadeHarness(),{h,a,b}=f;try{await h.music.player.play(a);const next=h.music.player.play(b);await h.music.player.toggle();f.finish();await next;assert.equal(h.music.player.snapshot().playing,false);assert.equal(h.sounds.length,1);}finally{h.music.player.stop();}});

test('old offline cache without recording identity does not fetch guessed original lyrics',async()=>{const h=enhanced({musicSettings:{endpoint:'https://gateway.test'}}),original={provider:'qq',id:'old-cache',title:'Song',artists:['Singer'],duration:120};h.context.window.UvUMusicExtensions={offline:{resolve:async()=>({blob:new Blob(['x']),offline:true,resolvedVersionKnown:false})}};h.fetch=async()=>{throw new Error('gateway offline');};try{await h.music.player.play(original);const before=h.calls.length,result=await h.music.lyrics(original);assert.equal(result.resolvedKey,'unknown-offline');assert.equal(result.lyric,'');assert.equal(result.sourceError,true);assert.equal(h.calls.length,before);}finally{h.music.player.stop();}});

test('failed persistent public mapping selection cannot install an unsaved in-memory override',async()=>{const h=enhanced({musicSettings:{endpoint:'https://gateway.test'}});vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/modules/music_public.js'),'utf8'),h.context);const api=h.context.window.UvUPublicMusic,original={provider:'qq',id:'q',title:'Song',artists:['Singer'],album:'',duration:120};h.fetch=async()=>[{id:'123',name:'Song',artist:['Singer'],album:'First',source:'netease'},{id:'456',name:'Song',artist:['Singer'],album:'Second',source:'netease'}];const choices=await api.candidates(original);assert.equal(choices.length,2);h.failSave=true;await assert.rejects(api.chooseMatch(original,choices[1]),/disk full/);assert.equal((h.music.library().tools?.matches||[]).length,0);await assert.rejects(api.match(original),/多个同名版本/);});

function localQueue(h, albums = ['', '', '']) {
    return albums.map((album, index) => h.music.importURL('https://media.test/' + index, { id: String(index), album }));
}

test('F-61 a manual queue edit starts durable persistence without waiting for a timer', async () => {
    const h = enhanced(), queue = localQueue(h), player = h.music.player;
    try {
        await player.play(queue[0], queue);
        await new Promise(resolve => setImmediate(resolve));
        const before = h.writes.length;
        player.remove(1);
        await new Promise(resolve => setImmediate(resolve));
        assert.ok(h.writes.length > before);
        const saved = h.writes.filter(row => row.key === 'musicLibrary').at(-1).value;
        const reopened = enhanced({ musicLibrary: saved });
        assert.deepEqual(plain(reopened.music.player.snapshot().queue.map(track => track.id)), ['0', '2']);
    } finally { player.stop(); }
});

test('F-63 a migration merges into the playing queue while preserving an edit during the write', async () => {
    const h = enhanced(), queue = localQueue(h), player = h.music.player;
    try {
        await player.play(queue[0], queue.slice(0, 2));
        await new Promise(resolve => setImmediate(resolve));
        const store = h.context.dexieDB.globalSettings;
        const put = store.put;
        let release, started;
        const writing = new Promise(resolve => { started = resolve; });
        store.put = async value => {
            store.put = put;
            started();
            await new Promise(resolve => { release = resolve; });
            await put(value);
        };
        const migration = h.music.importLibrary(library => library, [queue[2]]);
        await writing;
        player.remove(1);
        release();
        await migration;
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(plain(player.snapshot().queue.map(track => track.id)), ['0', '2']);
        assert.deepEqual(plain(h.music.library().queue.map(track => track.id)), ['0', '2']);
        assert.equal(player.snapshot().track.id, '0');
    } finally { player.stop(); }
});

test('F-73 known direct recording keeps its bound lyrics after caching and replay', async () => {
    const h = enhanced();
    const track = h.music.importURL('https://media.test/direct', { id: 'direct' });
    const source = await h.music.resolveSource(track);
    assert.equal(source.resolvedKey, h.music.key(track));
    await h.context.window.UvUMusicLyrics.bind(track, { lyric: 'Bound line' }, source.resolvedKey);
    h.context.window.UvUMusicExtensions = {
        offline: { resolve: async () => ({ ...source, offline: true, blob: new Blob(['audio']) }) }
    };
    try {
        await h.music.player.play(track);
        const lyrics = await h.music.lyrics(track);
        assert.equal(lyrics.resolvedKey, h.music.key(track));
        assert.equal(lyrics.lyric, 'Bound line');
    } finally { h.music.player.stop(); }
});

test('F-75 cached preview yields to full playback and survives temporary gateway failure', async () => {
    const h = enhanced({ musicSettings: { endpoint: 'https://gateway.test' } });
    const track = { provider: 'netease', id: '1', title: 'Preview' };
    const preview = { blob: new Blob(['preview']), availability: 'preview', resolvedTrack: track, resolvedVersionKnown: true };
    h.context.window.UvUMusicExtensions = { offline: { resolve: async () => preview } };
    h.fetch = async url => url.endsWith('/session') ? { token: 'mock' } : { url: 'https://media.test/full', availability: 'full' };
    assert.equal((await h.music.resolveSource(track)).url, 'https://media.test/full');
    h.fetch = async () => ({ availability: 'unavailable' });
    assert.equal((await h.music.resolveSource(track)).availability, 'preview');
});

test('F-82 explicit public recording excludes any incompatible cached recording', async () => {
    const h = enhanced({ musicSettings: { endpoint: 'https://gateway.test', playbackSource: 'public', publicSources: ['gd-netease'] } });
    const track = { provider: 'qq', id: 'q', title: 'Track', artists: ['Singer'] };
    const recordings = ['1', '2'].map(id => ({ ...track, provider: 'gd-netease', id }));
    let selected = recordings[1], streamCalls = 0;
    h.context.window.UvUMusicExtensions = { offline: { resolve: async () => ({
        blob: new Blob(['old']), availability: 'full', resolvedTrack: recordings[0], resolvedVersionKnown: true
    }) } };
    h.context.window.UvUPublicMusic = {
        selectedMatch: () => selected, match: async () => selected,
        stream: async () => { streamCalls++; return { url: 'https://media.test/2', availability: 'full' }; }
    };
    assert.equal((await h.music.resolveSource(track)).resolvedTrack.id, '2');
    selected = recordings[0];
    assert.equal((await h.music.resolveSource(track)).resolvedTrack.id, '1');
    assert.equal(streamCalls, 1);
});
