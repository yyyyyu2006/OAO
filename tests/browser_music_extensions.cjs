const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require('playwright');const {createSyncServer}=require('../services/music-sync/server.cjs');
const root=path.resolve(__dirname,'..');
(async()=>{
    let external=0;const room=createSyncServer(),server=http.createServer(async(req,res)=>{try{if(req.url==='/'||req.url==='/test/'){res.setHeader('content-type','text/html');return res.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/css/modules/music.css"><link rel="stylesheet" href="/css/modules/music_v2.css"><link rel="stylesheet" href="/css/modules/music_apple.css"><body><button id="open">音乐扩展</button>${req.url==='/test/'?'<script src="/tools/pages/test_storage.js"></script>':''}<script>
window.db={};let library={playlists:[]};const state={track:{provider:'netease',id:'1',title:'本机测试音频',artists:['测试'],duration:60},position:12,playing:false,phase:'paused'},subscribers=new Set();const emit=()=>subscribers.forEach(fn=>fn({...state}));
window.UvUMusic={key:t=>t.provider+':'+t.id,library:()=>library,mutateLibrary:async fn=>{library=fn(library);return library;},resolveSource:async()=>({blob:new Blob(['test-audio'],{type:'audio/mpeg'}),availability:'full'}),toggleFavorite:async()=>{},player:{syncMedia:()=>window.mockMedia,snapshot:()=>({...state}),play:async t=>{state.track=t;state.playing=true;emit();},toggle:async()=>{state.playing=!state.playing;},seek:n=>state.position=n,subscribe:fn=>{subscribers.add(fn);fn({...state});return()=>subscribers.delete(fn);}}};
</script><script src="/js/modules/music_extensions.js"></script><script src="/js/modules/music_extensions_ui.js"></script><script>document.querySelector('#open').onclick=()=>UvUMusicExtensionsUI.open();</script></body></html>`);}const file=path.join(root,decodeURIComponent(req.url.split('?')[0]));if(!file.startsWith(root+path.sep))throw Error('path');res.setHeader('content-type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'image/svg+xml');res.end(await fs.readFile(file));}catch(_){res.statusCode=404;res.end();}});
    await new Promise(r=>server.listen(0,'127.0.0.1',r));await new Promise(r=>room.server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port,endpoint='http://127.0.0.1:'+room.server.address().port;
    const browser=await chromium.launch({headless:true});try{
        const one=await browser.newContext({viewport:{width:390,height:844}}),two=await browser.newContext({viewport:{width:390,height:844}}),a=await one.newPage(),b=await two.newPage();const errors=[];for(const page of [a,b]){page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(!r.url().startsWith(origin)&&!r.url().startsWith(endpoint))external++;});await page.goto(origin);await page.getByRole('button',{name:'音乐扩展',exact:true}).click();}
        assert.equal(external,0);assert.equal(await a.locator('.um-check input:checked').count(),0);await a.getByRole('button',{name:'扩展使用说明'}).click();assert.equal(await a.getByText(/声音：下一次载入/).isVisible(),true);await a.getByRole('button',{name:'扩展使用说明'}).click();
        await a.getByText('开启授权音频缓存',{exact:true}).click();await a.getByText('我确认有权离线保存这首音频',{exact:true}).click();await a.getByRole('button',{name:'保存当前歌曲',exact:true}).click();await a.getByRole('status').filter({hasText:'完整音频已保存'}).waitFor();assert.equal(await a.locator('.um-settings-pane:visible .um-track').count(),1);await a.getByRole('button',{name:'删除',exact:true}).click();await a.getByText('尚未保存音频',{exact:true}).waitFor();
        for(const page of [a,b]){await page.getByRole('tab',{name:'跨设备',exact:true}).click();await page.getByText('开启跨设备与真人一起听',{exact:true}).click();await page.getByLabel('同步服务地址',{exact:true}).fill(endpoint);}
        await a.getByRole('button',{name:'创建房间',exact:true}).click();await a.getByRole('status').filter({hasText:'房间已创建'}).waitFor();const id=await a.getByLabel('房间码',{exact:true}).inputValue(),invite=await a.getByLabel('邀请口令',{exact:true}).inputValue();await b.getByLabel('房间码',{exact:true}).fill(id);await b.getByLabel('邀请口令',{exact:true}).fill(invite);await b.getByRole('button',{name:'加入房间',exact:true}).click();await b.getByRole('status').filter({hasText:'已加入房间'}).waitFor();await a.getByRole('button',{name:'发当前曲目',exact:true}).click();await a.getByRole('status').filter({hasText:'已发送当前曲目'}).waitFor();await b.getByRole('button',{name:'对齐播放',exact:true}).click();await b.getByRole('status').filter({hasText:'已按房主'}).waitFor();
        assert.equal(await b.evaluate(()=>UvUMusic.player.snapshot().position),12);assert.equal(await b.evaluate(()=>UvUMusic.player.snapshot().playing),false);assert.equal(external,0);assert.deepEqual(errors,[]);
        assert.equal(await b.getByLabel('跟随时自动纠偏（实验）').isChecked(),false);
        await b.evaluate(()=>{
            window.mockMedia=Object.assign(new EventTarget(),{playbackRate:1.5,currentTime:9,readyState:4,paused:false});
            state.position=9;state.playing=true;
        });
        await a.evaluate(()=>{window.mockMedia={playbackRate:1.5};state.position=22;state.playing=true;});
        await a.getByRole('button',{name:'发当前曲目',exact:true}).click();
        await b.getByLabel('跟随时自动纠偏（实验）').check();
        await b.getByLabel('自动跟随房主播放').check();
        await b.waitForFunction(()=>state.position>=22,null,{timeout:7000});
        await b.getByLabel('自动跟随房主播放').uncheck();
        assert.equal(await b.evaluate(()=>mockMedia.playbackRate),1.5);
        assert.deepEqual(errors,[]);
        const overflow=await a.evaluate(()=>({body:document.documentElement.scrollWidth>innerWidth,card:document.querySelector('.um-sheet-card').getBoundingClientRect().bottom>innerHeight+1}));assert.deepEqual(overflow,{body:false,card:false});
        const out=path.resolve(process.env.UVU_BROWSER_OUTPUT_DIR||'outputs/music-implementation-20261122');await fs.mkdir(out,{recursive:true});await a.screenshot({path:path.join(out,'extensions-mobile.png'),fullPage:true});await a.getByRole('button',{name:'关闭',exact:true}).click();await b.getByRole('button',{name:'关闭',exact:true}).click();
        // Same browser context and origin: exercise the real shared CacheStorage, not separate-context storage.
        const testPage=await one.newPage();testPage.on('pageerror',e=>errors.push(e.message));await testPage.goto(origin+'/test/');
        const save=(page,body)=>page.evaluate(async text=>{const e=UvUMusicExtensions;e.configure({offline:true});await e.offline.cache({provider:'netease',id:'isolation',title:'Shared identity'},{authorized:true,blob:new Blob([text],{type:'audio/mpeg'})});},body);
        const read=page=>page.evaluate(async()=>{const r=await UvUMusicExtensions.offline.resolve({provider:'netease',id:'isolation'});return r?await r.blob.text():null;});
        await save(a,'MAIN AUDIO');await save(testPage,'TEST AUDIO');assert.equal(await read(a),'MAIN AUDIO');assert.equal(await read(testPage),'TEST AUDIO');
        const keys=await a.evaluate(async()=>({main:(await UvUMusicExtensions.offline.list())[0].key,names:await caches.keys()}));const testKey=await testPage.evaluate(async()=>(await UvUMusicExtensions.offline.list())[0].key);assert.ok(keys.main.includes('/main/'));assert.ok(testKey.includes('/test/'));assert.ok(keys.names.includes('uvu-music-authorized-v1-main'));assert.ok(keys.names.includes('uvu-music-authorized-v1-test'));
        await testPage.evaluate(()=>UvUMusicExtensions.offline.remove('https://uvu-music.invalid/main/netease//isolation'));assert.equal(await read(a),'MAIN AUDIO');
        await testPage.evaluate(()=>UvUMusicExtensions.offline.clear());assert.equal(await read(a),'MAIN AUDIO');assert.equal(await read(testPage),null);
        await save(testPage,'TEST AGAIN');await a.evaluate(()=>UvUMusicExtensions.offline.clear());assert.equal(await read(testPage),'TEST AGAIN');assert.equal(await read(a),null);assert.deepEqual(errors,[]);await testPage.close();
        const status = (page, text) => page.getByRole('status').filter({ hasText: text }).waitFor();
        await a.getByRole('button', { name: '音乐扩展', exact: true }).click();
        const permission = a.getByLabel('我确认有权离线保存这首音频');
        const storeCurrent = a.getByRole('button', { name: '保存当前歌曲', exact: true });
        await a.evaluate(() => UvUMusic.player.play({ provider: 'netease', id: 'permission-1', title: 'First' }));
        await permission.check();
        await a.evaluate(() => UvUMusic.player.play({ provider: 'netease', id: 'permission-2', title: 'Second' }));
        await storeCurrent.click();
        assert.equal(await permission.isChecked(), false);
        await permission.check();
        await storeCurrent.click();
        await status(a, '完整音频已保存');
        assert.equal(await permission.isChecked(), false);
        await a.getByRole('button', { name: '清空音频缓存', exact: true }).click();
        await status(a, '音频缓存已清空');
        await a.getByRole('button', { name: '关闭', exact: true }).click();
        const sameSite = await one.newPage();
        await sameSite.goto(origin);
        await a.evaluate(() => UvUMusicExtensions.configure({ offline: true, maxCacheMB: 1 }));
        const startSave = (page, id) => page.evaluate(id => {
            const realFetch = window.fetch;
            window.fetch = async () => {
                window.fetch = realFetch;
                await new Promise(resolve => { window.releaseAudio = resolve; });
                return new Response(new Uint8Array(600044), { headers: { 'content-type': 'audio/mpeg' } });
            };
            window.releaseAudio = null;
            window.audioSave = UvUMusicExtensions.offline.cache({ provider: 'netease', id }, {
                authorized: true, url: location.origin + '/audio', availability: 'preview'
            }).then(() => 'saved', error => error.message);
        }, id);
        const releaseSave = page => page.evaluate(() => { window.releaseAudio(); return window.audioSave; });
        const list = page => page.evaluate(() => UvUMusicExtensions.offline.list());
        await Promise.all([startSave(a, 'before-a'), startSave(sameSite, 'before-b')]);
        await Promise.all([a.waitForFunction(() => !!window.releaseAudio), sameSite.waitForFunction(() => !!window.releaseAudio)]);
        const results = await Promise.all([releaseSave(a), releaseSave(sameSite)]);
        assert.equal(results.filter(result => result === 'saved').length, 1);
        assert.match(results.find(result => result !== 'saved'), /空间不足/);
        const entries = await list(a);
        assert.equal(entries.length, 1);
        assert.equal(entries[0].size, 600044);
        assert.equal(entries[0].availability, 'preview');
        await a.evaluate(() => UvUMusicExtensions.offline.clear());
        await startSave(sameSite, 'old-download');
        await sameSite.waitForFunction(() => !!window.releaseAudio);
        await a.evaluate(() => UvUMusicExtensions.offline.clear());
        assert.match(await releaseSave(sameSite), /缓存已清空/);
        assert.deepEqual(await list(a), []);
        await save(sameSite, 'NEW DOWNLOAD');
        assert.equal(await read(a), 'NEW DOWNLOAD');
        await sameSite.close();
        console.log('PASS F-71 F-72 F-74 cross-tab quota, clear epoch, one-use current-track confirmation');
        console.log('PASS music extensions browser: defaults, help, authorized cache/delete, real two-window room/control, 390px containment, same-origin main/test CacheStorage isolation, no external requests or page errors');
    }finally{await browser.close();await room.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
