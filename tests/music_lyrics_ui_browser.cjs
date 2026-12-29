// Isolated browser integration for optional lyric tools and native metadata Worker.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const runtime=require('./helpers/browser_runtime.cjs'),root=path.resolve(__dirname,'..'),out=path.join(root,'outputs/music-implementation-20261122');fs.mkdirSync(out,{recursive:true});
const server=http.createServer((req,res)=>{const url=new URL(req.url,'http://fixture');if(url.pathname.endsWith('/fixture')){res.setHeader('Content-Type','text/html; charset=utf-8');return res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">'+['music.css','music_apple.css','music_v2.css'].map(s=>'<link rel="stylesheet" href="/css/modules/'+s+'">').join('')+'</head><body><button id="opener">Open</button><script src="/js/modules/music_runtime.js"></script><script src="/js/modules/music_metadata.js"></script><script src="/js/modules/music_lyrics.js"></script><script src="/js/modules/music_lyrics_ui.js"></script></body></html>');}const file=path.resolve(root,'.'+decodeURIComponent(url.pathname));if(!file.startsWith(root+path.sep))return res.writeHead(403).end();fs.readFile(file,(e,b)=>{if(e)return res.writeHead(404).end();res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/plain');res.end(b);});});
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;try{browser=await runtime.playwright().chromium.launch({headless:true,executablePath:runtime.browserPath()});const context=await browser.newContext({viewport:{width:390,height:750}}),page=await context.newPage(),errors=[],requests=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>requests.push(r.url()));await page.route('https://lrclib.net/api/search?**',route=>route.fulfill({json:[{id:1,trackName:'Studio',artistName:'Singer',albumName:'Album',duration:120,syncedLyrics:'[00:01]first'},{id:2,trackName:'Live',artistName:'Singer',albumName:'Live',duration:180,syncedLyrics:'[00:01]second'}]}));await page.goto('http://127.0.0.1:'+server.address().port+'/fixture');await page.evaluate(()=>{window.library={tools:{}};window.song={provider:'netease',id:'1',title:'歌曲',artists:['歌手'],duration:120};window.UvUMusic={key:t=>t.provider+':'+t.id,library:()=>library,mutateLibrary:async fn=>{const value=structuredClone(library);fn(value);library=value;return library;},lyrics:async(t,s)=>UvUMusicLyrics.resolved(t,{lyric:'[00:01]Original',translation:'[00:01]翻译',resolvedKey:'netease:1'},s)};document.querySelector('#opener').focus();UvUMusicLyricsUI.open(song);});await page.getByRole('status').filter({hasText:'歌词来源'}).waitFor();assert.equal(await page.getByLabel('原文和翻译同时显示').isChecked(),false);assert.equal(requests.filter(r=>r.includes('lrclib')).length,0);await page.getByRole('button',{name:'延后0.2秒',exact:true}).click();await page.waitForFunction(()=>UvUMusicLyrics.preferences().entries[UvUMusicLyrics.versionKey(song,'netease:1')]?.offsetMs===200);await page.getByLabel('原文和翻译同时显示').check();await page.getByLabel('选择本地歌词文件').setInputFiles({name:'safe.lrc',mimeType:'text/plain',buffer:Buffer.from('[00:02]本地歌词 <script>window.injected=true</script>')});await page.getByRole('status').filter({hasText:'已读入预览'}).waitFor();assert.equal(await page.evaluate(()=>window.injected),undefined);assert.equal(await page.evaluate(()=>Object.values(library.tools.lyrics.entries).some(e=>e.bound)),false);await page.getByRole('button',{name:'绑定当前歌词',exact:true}).click();await page.waitForFunction(()=>Object.values(library.tools.lyrics.entries).some(e=>e.bound&&e.lyric.includes('本地歌词')));assert.equal(await page.evaluate(()=>window.injected),undefined);await page.getByRole('button',{name:'搜索LRCLIB候选',exact:true}).click();await page.getByRole('button',{name:'绑定此候选 · Live',exact:true}).click();await page.waitForFunction(()=>Object.values(library.tools.lyrics.entries).some(e=>e.source==='LRCLIB · 2'));assert.equal(await page.getByLabel('歌词原文编辑').inputValue(),'[00:01]second');await page.screenshot({path:path.join(out,'lyrics-tools-390.png')});const dimensions=await page.locator('.um-lyrics-tools .um-sheet-card').evaluate(n=>({width:n.getBoundingClientRect().width,scroll:n.scrollWidth,client:n.clientWidth}));assert.ok(dimensions.width<=390);assert.ok(dimensions.scroll<=dimensions.client+1);await page.getByRole('button',{name:'解除绑定并删除本地歌词',exact:true}).click();await page.getByRole('status').filter({hasText:'已删除'}).waitFor();assert.equal(await page.getByLabel('歌词原文编辑').inputValue(),'[00:01]Original');await page.keyboard.press('Escape');assert.equal(await page.locator('.um-lyrics-tools').count(),0);assert.equal(await page.evaluate(()=>document.activeElement.id),'opener');
// Pending source reads cannot save a guessed version or write after this panel closes.
await page.evaluate(async()=>{await UvUMusicLyrics.setOffset(song,1000,'gd-netease:delayed');UvUMusic.lyrics=()=>new Promise(resolve=>window.delayedOffset=resolve);UvUMusicLyricsUI.open(song);});
await page.getByRole('button',{name:'延后0.2秒',exact:true}).click();
await page.evaluate(()=>delayedOffset({lyric:'[00:01]delayed',resolvedKey:'gd-netease:delayed'}));
await page.waitForFunction(()=>UvUMusicLyrics.preferences().entries[UvUMusicLyrics.versionKey(song,'gd-netease:delayed')]?.offsetMs===1200);
await page.getByRole('button',{name:'关闭',exact:true}).click();
await page.evaluate(async()=>{await UvUMusicLyrics.setOffset(song,2000,'gd-netease:draft');UvUMusic.lyrics=()=>new Promise(resolve=>window.draftOffset=resolve);UvUMusicLyricsUI.open(song);});
await page.getByLabel('当前播放版本的歌词偏移毫秒').fill('900');
await page.evaluate(()=>draftOffset({lyric:'[00:01]draft',resolvedKey:'gd-netease:draft'}));
assert.equal(await page.getByLabel('当前播放版本的歌词偏移毫秒').inputValue(),'900','loading the saved offset does not replace a manually edited draft');
await page.getByRole('button',{name:'关闭',exact:true}).click();
const before=await page.evaluate(()=>JSON.stringify(library));await page.evaluate(()=>{UvUMusic.lyrics=()=>new Promise(resolve=>window.lateLyrics=resolve);UvUMusicLyricsUI.open(song);});await page.getByLabel('歌词原文编辑').fill('[00:03]late draft');await page.getByRole('button',{name:'绑定当前歌词',exact:true}).click();await page.getByRole('button',{name:'关闭',exact:true}).click();await page.evaluate(()=>lateLyrics({lyric:'source',translation:'',resolvedKey:'gd-netease:late'}));assert.equal(await page.evaluate(()=>JSON.stringify(library)),before);await page.evaluate(()=>UvUMusicLyricsUI.open(song));await page.getByLabel('歌词原文编辑').fill('[00:04]right version');await page.getByRole('button',{name:'绑定当前歌词',exact:true}).click();await page.evaluate(()=>lateLyrics({lyric:'source',translation:'',resolvedKey:'gd-netease:late'}));await page.waitForFunction(()=>UvUMusicLyrics.bound(song,'gd-netease:late')?.lyric==='[00:04]right version');await page.getByRole('button',{name:'关闭',exact:true}).click();

// A completed write must leave a newer unsaved input intact.
await page.evaluate(() => {
    UvUMusic.lyrics = async () => ({ lyric: '[00:01]Offset source', resolvedKey: 'offset-race' });
    window.saveOffset = UvUMusicLyrics.setOffset;
    UvUMusicLyrics.setOffset = (...args) => new Promise(resolve => {
        window.finishOffset = async () => resolve(await saveOffset(...args));
    });
    UvUMusicLyricsUI.open(song);
});
await page.getByRole('status').filter({ hasText: '歌词来源' }).waitFor();
const offset = page.getByLabel('当前播放版本的歌词偏移毫秒');
await offset.fill('200');
await page.getByRole('button', { name: '保存偏移', exact: true }).click();
await page.waitForFunction(() => typeof finishOffset === 'function');
await offset.fill('900');
await page.evaluate(() => finishOffset());
await page.getByRole('status').filter({ hasText: '已保存当前歌曲' }).waitFor();
assert.equal(await offset.inputValue(), '900');
assert.equal(await page.evaluate(() => UvUMusicLyrics.preferences().entries[UvUMusicLyrics.versionKey(song, 'offset-race')].offsetMs), 200);
await page.evaluate(() => {
    UvUMusicLyrics.setOffset = saveOffset;
    window.fileResults = {};
    UvUMusicLyrics.readLocal = file => new Promise(resolve => { fileResults[file.name] = resolve; });
});
await page.getByRole('button',{name:'+50 ms',exact:true}).click();
await page.waitForFunction(()=>UvUMusicLyrics.preferences().entries[UvUMusicLyrics.versionKey(song,'offset-race')].offsetMs===950);
await page.getByRole('button',{name:'-500 ms',exact:true}).click();
await page.waitForFunction(()=>UvUMusicLyrics.preferences().entries[UvUMusicLyrics.versionKey(song,'offset-race')].offsetMs===450);
const fileInput = page.getByLabel('选择本地歌词文件');
const editor = page.getByLabel('歌词原文编辑');
for (const name of ['old.lrc', 'new.lrc']) {
    await fileInput.setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(name) });
}
await page.evaluate(() => fileResults['new.lrc']({ lyric: '[00:02]new file', source: 'new' }));
await page.getByRole('status').filter({ hasText: 'new已读入预览' }).waitFor();
await page.evaluate(() => fileResults['old.lrc']({ lyric: '[00:01]old file', source: 'old' }));
assert.equal(await editor.inputValue(), '[00:02]new file');
await fileInput.setInputFiles({ name: 'third.lrc', mimeType: 'text/plain', buffer: Buffer.from('third') });
await editor.fill('[00:03]manual draft');
await page.evaluate(() => fileResults['third.lrc']({ lyric: '[00:02]third file', source: 'third' }));
assert.equal(await editor.inputValue(), '[00:03]manual draft');
await page.getByRole('button', { name: '关闭', exact: true }).click();

// A persisted overlay comes back on the first play and reads once per recording.
await page.evaluate(() => localStorage.setItem('oao.music.lyricsOverlay.v1', JSON.stringify({ enabled: true })));
await page.reload();
await page.evaluate(() => {
    const track = { provider: 'netease', id: 'x', title: 'Overlay test' };
    window.state = { track, position: 1.1 };
    window.lyricReads = [];
    window.UvUMusic = {
        key: song => song.provider + ':' + song.id,
        player: { snapshot: () => state },
        lyrics: (song, signal) => new Promise((resolve, reject) => lyricReads.push({ song, signal, resolve, reject }))
    };
    window.tick = () => dispatchEvent(new CustomEvent('music-state', { detail: state }));
});
await page.addScriptTag({ url: '/js/modules/music_lyrics_overlay.js' });
await page.evaluate(() => { for (let i = 0; i < 7; i++) tick(); });
assert.equal(await page.evaluate(() => lyricReads.length), 1);
await page.evaluate(() => {
    state = { ...state, track: { ...state.track, resolvedKey: 'netease:live' } };
    tick();
    lyricReads[1].resolve({ lyric: '[00:01]Live lyrics' });
});
await page.locator('#oao-music-lyrics-overlay .oao-lyrics-overlay-line').filter({ hasText: 'Live lyrics' }).waitFor({ state: 'attached' });
await page.evaluate(() => { lyricReads[0].reject(Error('obsolete read')); tick(); });
assert.deepEqual(await page.evaluate(() => lyricReads.map(read => read.signal.aborted)), [true, false]);
assert.equal(await page.locator('#oao-music-lyrics-overlay .oao-lyrics-overlay-line').textContent(), 'Live lyrics');

// Exercise the real lyrics panel with a player that resolves the next recording after playback starts.
await page.evaluate(async () => {
    const studio = { provider: 'qq', id: 'studio', title: '第二首', artists: ['歌手'], duration: 20 };
    const listeners = new Set();
    const publish = () => { for (const listener of [...listeners]) listener(state); };
    state = { track: { provider: 'qq', id: 'first', title: '第一首', artists: [] }, duration: 20, position: 1.1, volume: 1 };
    UvUMusic.library = () => ({ favorites: [] });
    const prefs = UvUMusicLyrics.preferences;
    UvUMusicLyrics.preferences = () => ({...prefs(),clickSeek:true});
    UvUMusic.player.seek = time => { window.previewSeek = time; };
    UvUMusic.lyrics = async track => ({lyricOptions:UvUMusicLyrics.preferences(), lyric: track.resolvedKey ?
        '[00:01]现场版歌词\n'+Array.from({length:17},(_,i)=>'[00:'+String(i+2).padStart(2,'0')+']预览歌词'+i).join('\n') : '[00:01]录音室歌词' });
    UvUMusic.player.subscribe = callback => { listeners.add(callback); callback(state); return () => listeners.delete(callback); };
    UvUMusic.player.next = async () => {
        state = { ...state, track: studio };
        publish();
        await new Promise(resolve => { window.releaseRecording = resolve; });
        state = { ...state, track: { ...studio, resolvedKey: 'gd-netease:live' } };
        publish();
    };
    // The fixture opens the real modal directly, without mounting the unrelated catalog screens.
    Object.defineProperty(document, 'readyState', { configurable: true, value: 'loading' });
});
await page.addScriptTag({ url: '/js/modules/music_ui.js' });
await page.evaluate(() => { delete document.readyState; UvUMusicUI.nowPlaying(); });
await page.getByRole('button', { name: '歌词', exact: true }).click();
await page.getByRole('button', { name: '下一首', exact: true }).click();
const lyricSheet = page.getByLabel('歌词正文', { exact: true });
await lyricSheet.getByText('录音室歌词', { exact: true }).waitFor();
await page.evaluate(() => releaseRecording());
await lyricSheet.getByText('现场版歌词', { exact: true }).waitFor();
assert.equal(await lyricSheet.getByText('录音室歌词', { exact: true }).count(), 0);
await lyricSheet.evaluate(el=>{el.dispatchEvent(new WheelEvent('wheel')); el.scrollTop=el.scrollHeight/2;});
await page.locator('.um-lyrics-tools button').filter({hasText:/跳转至/}).click({timeout:5000});
assert.ok(await page.evaluate(()=>window.previewSeek>1));
await page.evaluate(() => UvUMusicUI.close());
// A genuine same-origin Worker parses an actual Blob and is loaded only on demand.
const title=Buffer.concat([Buffer.from([3]),Buffer.from('Worker 中文')]),frame=Buffer.alloc(10);frame.write('TIT2');frame.writeUInt32BE(title.length,4);const size=frame.length+title.length,header=Buffer.from([73,68,51,3,0,0,(size>>21)&127,(size>>14)&127,(size>>7)&127,size&127]);const metadata=await page.evaluate(async bytes=>UvUMusicMetadata.read(new File([new Uint8Array(bytes)],'fixture.mp3',{type:'audio/mpeg'})),[...Buffer.concat([header,frame,title])]);assert.equal(metadata.title,'Worker 中文');assert.ok(requests.some(r=>r.endsWith('/music_metadata_worker.js')));// Real browser tabs coordinate with Web Locks and BroadcastChannel, while /test stays isolated.
await page.evaluate(async()=>{window.yields=0;await UvUMusicRuntime.coordinator.acquire(()=>window.yields++);});const other=await page.context().newPage();await other.goto('http://127.0.0.1:'+server.address().port+'/fixture');await other.evaluate(()=>UvUMusicRuntime.coordinator.acquire(()=>{}));await page.waitForFunction(()=>window.yields===1);const isolated=await page.context().newPage();await isolated.goto('http://127.0.0.1:'+server.address().port+'/test/fixture');await isolated.evaluate(()=>UvUMusicRuntime.coordinator.acquire(()=>{}));const locks=await page.evaluate(()=>navigator.locks.query());assert.ok(locks.held.some(v=>v.name==='uvu-music-playback:main'));assert.ok(locks.held.some(v=>v.name==='uvu-music-playback:test'));await other.evaluate(()=>UvUMusicRuntime.coordinator.release());await isolated.evaluate(()=>UvUMusicRuntime.coordinator.release());await page.waitForFunction(async()=>!(await navigator.locks.query()).held.length);await other.close();await isolated.close();assert.deepEqual(errors,[]);console.log('Lyrics tools browser: passed local import/preview/bind/unbind, unsafe text, per-version offset, bilingual switch, candidates, 390px/focus/Escape, actual metadata Worker, real two-tab locks and main/test isolation.');}finally{await browser?.close();await new Promise(r=>server.close(r));}})().catch(e=>{console.error(e);process.exitCode=1;});
