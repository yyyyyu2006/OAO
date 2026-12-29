
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { assetMap, browserPath, playwright } = require('./helpers/browser_runtime.cjs');
const configuredBrowser = process.env.UVU_CHROME_PATH ? { executablePath: browserPath() } : {};

const root = path.resolve(__dirname,'..');
const mime = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.svg':'image/svg+xml'};
const engine = process.env.CINEMA_WEBKIT ? 'webkit' : 'chromium';
const app = fs.readFileSync(path.join(root,'index.html'),'utf8');
const localAssets = assetMap(app);
const appVersion = "1.8.9";

async function sample(page,mime) {
    return Buffer.from(await page.evaluate(async type => {
        const canvas = document.createElement('canvas');
        canvas.width = 160;
        canvas.height = 90;
        const ctx = canvas.getContext('2d'), stream = canvas.captureStream(20), chunks = [];
        if (!MediaRecorder.isTypeSupported(type)) throw new Error('Test browser cannot encode fixture');
        const recorder = new MediaRecorder(stream,{mimeType:type});
        recorder.ondataavailable = event => chunks.push(event.data);
        const stopped = new Promise(resolve => { recorder.onstop = resolve; });
        recorder.start();
        let frame = 0;
        const timer = setInterval(() => {
            ctx.fillStyle = frame++%2 ? '#123456' : '#465872';
            ctx.fillRect(0,0,160,90);
        },45);
        await new Promise(resolve => setTimeout(resolve,5200));
        recorder.stop();
        clearInterval(timer);
        await stopped;
        stream.getTracks().forEach(track => track.stop());
        return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()));
    },mime));
}

async function main() {
    const seen = [], requests = [];
    let rejectImages = false;
    let release;
    const server = http.createServer(async (req,res) => {
        const request = new URL(req.url,'http://127.0.0.1');
        seen.push(request.pathname);
        if (request.pathname === '/v1/chat/completions') {
            let body = '';
            for await (const chunk of req) body += chunk;
            const payload = JSON.parse(body);
            requests.push(payload);
            if (release) await release;
            if (rejectImages && Array.isArray(payload.messages[1].content)) {
                return res.writeHead(400).end('This model does not support images');
            }
            return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({choices:[{message:{content:'<thinking>hidden</thinking>这一幕我也留意到了。'}}]}));
        }
        const file = path.resolve(root,'.'+decodeURIComponent(request.pathname === '/' ? '/index.html' : request.pathname));
        if (!file.startsWith(root+path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return res.writeHead(404).end();
        res.setHeader('content-type',(mime[path.extname(file)] || 'application/octet-stream')+'; charset=utf-8');
        fs.createReadStream(file).pipe(res);
    });
    await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
    const base = 'http://127.0.0.1:'+server.address().port;
    let browser;
    try {
        browser = await playwright()[engine].launch(engine === 'chromium' ? configuredBrowser : {});
        const page = await browser.newPage({viewport:{width:390,height:844}, reducedMotion:'reduce',serviceWorkers:'block'});
        page.setDefaultTimeout(12000);
        const errors = [];
        let localPlayed = false;
        page.on('pageerror',error => errors.push(error.message));
        page.on('dialog',dialog => dialog.accept());
        await page.addInitScript(version => {
            localStorage.setItem('storage_persist_prompted','true');
            localStorage.setItem('lastSeenVersion',version);
        }, appVersion);
        await page.route('**/*', route => {
            const url = route.request().url();
            if (localAssets.has(url)) return route.fulfill({path:localAssets.get(url),contentType:'text/javascript'});
            if (url.startsWith('https://player.bilibili.com/player.html')) return route.fulfill({contentType:'text/html; charset=utf-8',body:'<button>Platform control</button>'});
            return url.startsWith(base+'/') || url.startsWith('blob:'+base+'/') ? route.continue() : route.abort();
        });
        await page.goto(base,{waitUntil:'load'});
        await page.locator('.app-icon[data-target="reader-bookshelf-screen"]').waitFor();
        await page.waitForFunction(() => window.dexieDB?.isOpen());
        await page.evaluate(async origin => {
            db.characters = [
                {id:'cinema-char',realName:'林知予',myName:'你',persona:'角色喜欢安静地看片。',activeArchiveId:'archive-1',archives:[{id:'archive-1',data:{}}],history:[],memoryJournals:[]},
                {id:'cinema-other',realName:'另一角色',activeArchiveId:'archive-2',archives:[{id:'archive-2',data:{}}],history:[],memoryJournals:[]}
            ];
            db.apiSettings = {provider:'newapi',url:origin,key:'test',model:'test'};
            await saveData();
            await UvUCoupleSpaceStorage.createSpace({characterId:'cinema-char',archiveId:'archive-1',startDate:UvUCoupleSpaceStorage.localDay()});
        },base);
        const openShelf = async () => {
            const update = page.locator('#update-log-modal.visible #close-update-log-modal');
            if (await update.isVisible()) await update.click();
            const shortcut = page.locator('.app-icon[data-target="reader-bookshelf-screen"]');
            await shortcut.click();
            await page.locator('#reader-bookshelf-screen.active').waitFor();
        };
        const openCinema = async () => {
            await page.locator('button[data-tab="cinema"]').click();
            await page.locator('#view-cinema.active').waitFor();
        };
        const click = id => page.locator('#'+id).click();
        const text = id => page.locator('#'+id).innerText();

        await openShelf();
        assert.equal(await page.locator('#reader-bookshelf-screen > .app-header').evaluate(node => getComputedStyle(node).backgroundColor),'rgb(255, 255, 255)');
        await page.locator('#reader-bookshelf-screen').evaluate(shelf =>
            Promise.all(shelf.getAnimations().map(animation => animation.finished)));
        for (const width of [320,390,578]) {
            await page.setViewportSize({width,height:868});
            const layout = await page.locator('#reader-bookshelf-screen').evaluate(shelf => {
                const tabs = shelf.querySelector('.uvu-cinema-tabs').getBoundingClientRect();
                const content = shelf.querySelector('.reader-bookshelf-content').getBoundingClientRect();
                const container = shelf.getBoundingClientRect();
                const button = shelf.querySelector('button[data-tab="cinema"]').getBoundingClientRect();
                const hit = document.elementFromPoint(button.x+button.width/2,button.y+button.height/2);
                return { tabsBottom:tabs.bottom, contentBottom:content.bottom, tabsTop:tabs.top,
                    visibleBottom:Math.min(container.bottom,innerHeight), hittable:hit?.closest('button')?.dataset.tab === 'cinema' };
            });
            assert.ok(layout.tabsBottom <= layout.visibleBottom + 1, `Cinema tabs clipped at ${width}px: ${JSON.stringify(layout)}`);
            assert.ok(layout.contentBottom <= layout.tabsTop + 1, 'Bookshelf content overlaps cinema tabs');
            assert.equal(layout.hittable,true,'Cinema tab must be clickable without scrolling the bookshelf');
        }
        await page.setViewportSize({width:390,height:844});
        assert.equal(await page.evaluate(() => Dexie.exists('OAO_CINEMA')),false);
        assert.equal(seen.some(url => /\/cinema\//.test(url)),false);
        assert.equal(requests.length,0);
        await page.locator('#reader-file-upload').setInputFiles({name:'原版书架.txt',mimeType:'text/plain',buffer:Buffer.from('第一章 开始\n\n保留原版阅读体验。')});
        await page.getByRole('button',{name:'确认并导入'}).click();
        await page.locator('#bookshelf-grid .book-item').filter({hasText:'原版书架'}).click();
        await page.locator('#reader-view-screen.active').waitFor();
        await click('reader-back-btn');
        await page.locator('#reader-bookshelf-screen.active').waitFor();

        let videoFixture;
        if (engine === 'webkit') {
            const recorder = await playwright().chromium.launch(configuredBrowser);
            try { videoFixture = await sample(await recorder.newPage(),'video/mp4;codecs=avc1.42001E'); }
            finally { await recorder.close(); }
        } else videoFixture = await sample(page,'video/webm;codecs=vp8');
        await openCinema();
        await click('quick-upload-local-btn');
        await page.locator('#local-video-input').setInputFiles({name:engine === 'webkit' ? '影院短片.mp4' : '影院短片.webm',mimeType:engine === 'webkit' ? 'video/mp4' : 'video/webm',buffer:videoFixture});
        await page.locator('#subtitle-file').setInputFiles({name:'字幕.srt',mimeType:'application/x-subrip',buffer:Buffer.from('1\n00:00:00,000 --> 00:00:06,000\n本地字幕验证\n\n2\n00:00:06,500 --> 00:00:08,000\n未来字幕\n')});
        await click('save-new-movie-btn');
        await page.locator('.movie-row').filter({hasText:'影院短片'}).click();
        await page.locator('#ticket-dialog[open]').waitFor();
        assert.match(await text('ticket-guests'),/林知予/);
        assert.equal(await page.locator('#ticket-dialog input[type="checkbox"]').count(),0);
        assert.equal(await text('ticket-source'),'每 60 秒看一眼');
        assert.equal(requests.length,0,'Opening a ticket must not send anything to the model');
        if (process.env.UVU_BROWSER_OUTPUT_DIR) await page.screenshot({path:path.join(process.env.UVU_BROWSER_OUTPUT_DIR,'cinema-'+engine+'-entry.png')});
        await click('confirm-enter-room-btn');
        const player = page.locator('#real-video');
        await page.waitForFunction(() => {
            const video = document.querySelector('#uvu-cinema-root').shadowRoot.getElementById('real-video');
            return video.error || video.readyState >= 2 && !video.paused && video.currentTime > 0;
        });
        const mediaError = await player.evaluate(video => video.error && {code:video.error.code,message:video.error.message});
        if (mediaError) {
            assert.equal(engine,'webkit',JSON.stringify(mediaError));
            assert.match(await text('room-warning'),/无法加载视频/);
            console.log('WebKit did not decode the local test clip:',mediaError);
        } else {
            localPlayed = true;
            const pace = page.locator('#watch-pace');
            assert.equal(await pace.inputValue(),'60');
            assert.equal(await page.locator('#vision-strip').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
            await pace.selectOption('90');
            assert.match(await page.locator('#auto-vision-switch').getAttribute('aria-label'),/90/);
            await pace.selectOption('45');await pace.selectOption('60');
            const autoVision = page.locator('#auto-vision-switch');
            assert.equal(await autoVision.getAttribute('aria-checked'),'true');
            await autoVision.click();
            assert.equal(await autoVision.getAttribute('aria-checked'),'false');
            assert.equal(await page.locator('#trigger-auto-now-btn').isHidden(),true);
            await autoVision.click();
            assert.equal(await autoVision.getAttribute('aria-checked'),'true');
            assert.match(await text('subtitle-line'),/本地字幕验证/);
            assert.equal(await player.isVisible(),true);
            assert.equal(await page.locator('button[data-tab="cinema"]').isHidden(),true);
            assert.equal(Math.round((await player.boundingBox()).width),390);
            // Hold the next frame while the tab is backgrounded. A manual
            // capture must be cancelled too, with no text fallback request.
            const cancelled = await player.evaluate(async video => {
                let pending = false, stopped = false;
                video.requestVideoFrameCallback = () => { pending = true; return 812; };
                video.cancelVideoFrameCallback = id => { stopped = id === 812; };
                try {
                    video.getRootNode().getElementById('capture-look-btn').click();
                    Object.defineProperty(document, 'hidden', { value:true, configurable:true });
                    document.dispatchEvent(new Event('visibilitychange'));
                    await new Promise(requestAnimationFrame);
                    return [pending, stopped, video.getRootNode().querySelectorAll('#comment-feed .msg-row.user').length];
                } finally {
                    delete video.requestVideoFrameCallback;
                    delete video.cancelVideoFrameCallback;
                    delete document.hidden;
                    document.dispatchEvent(new Event('visibilitychange'));
                }
            });
            assert.deepEqual(cancelled,[true,true,0]);
            assert.equal(requests.length,0);
            await player.evaluate(video => {
                window.mediaEvents = [];
                for (const type of ['pause','waiting','stalled','seeking','emptied']) video.addEventListener(type,()=>window.mediaEvents.push(type));
            });
            let unblock;
            release = new Promise(resolve => { unblock = resolve; });
            await click('trigger-auto-now-btn');
            await page.locator('#vision-status-text').filter({hasText:'TA 正在回应'}).waitFor();
            const before = await player.evaluate(video => video.currentTime);
            await page.waitForFunction(at => document.querySelector('#uvu-cinema-root').shadowRoot.getElementById('real-video').currentTime > at + .35,before);
            assert.deepEqual(await page.evaluate(() => window.mediaEvents),[]);
            assert.ok(requests.length);
            assert.match(requests[0].messages[1].content[1].image_url.url,/^data:image\/jpeg;base64,/);
            assert.match(requests[0].messages[1].content[0].text,/本地字幕验证/);
            assert.doesNotMatch(requests[0].messages[1].content[0].text,/未来字幕/);
            unblock();
            release = null;
            await page.locator('.msg-frame-preview img').waitFor();
            assert.doesNotMatch(await text('comment-feed'),/hidden/);
            if (process.env.UVU_BROWSER_OUTPUT_DIR) await page.screenshot({path:path.join(process.env.UVU_BROWSER_OUTPUT_DIR,'cinema-'+engine+'-room.png')});
            await click('quick-pause-talk-btn');
            assert.equal(await player.evaluate(video => video.paused),true);
            assert.equal(await page.locator('#trigger-auto-now-btn').isDisabled(),true);
        }
        await click('remote-open');
        const remoteDialog=page.locator('#remote-dialog');
        assert.equal(await remoteDialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
        if(process.env.UVU_BROWSER_OUTPUT_DIR)await page.screenshot({path:path.join(process.env.UVU_BROWSER_OUTPUT_DIR,'cinema-remote.png')});
        await remoteDialog.getByText('收起').click();
        await click('open-sync-btn');
        assert.equal(await page.locator('#sync-opt-memory').isChecked(),false);
        assert.equal(await page.locator('#sync-opt-couple').isChecked(),false);
        await page.locator('#sync-opt-memory').check();
        await page.locator('#sync-opt-couple').check();
        await page.evaluate(() => {
            const write = UvUCoupleSpaceStorage.putCinemaTicketEvent;
            UvUCoupleSpaceStorage.putCinemaTicketEvent = () => {
                UvUCoupleSpaceStorage.putCinemaTicketEvent = write;
                throw new Error('simulated couple-space failure');
            };
        });
        await click('confirm-sync-btn');
        await page.locator('#sync-status').filter({hasText:'情侣空间待重试'}).waitFor();
        assert.match(await text('sync-status'),/记忆日记已同步/);
        // Close and revisit the same ticket before the previous retry fails.
        await page.evaluate(() => {
            const write = UvUCoupleSpaceStorage.putCinemaTicketEvent;
            UvUCoupleSpaceStorage.putCinemaTicketEvent = () => new Promise((_, reject) => {
                UvUCoupleSpaceStorage.putCinemaTicketEvent = write;
                window.rejectOldSync = () => reject(new Error('旧窗口同步异常'));
            });
        });
        await click('retry-couple');
        await page.waitForFunction(() => !!window.rejectOldSync);
        await page.keyboard.press('Escape');
        await page.locator('#history-list .ticket-row').click();
        await page.locator('#retry-couple').waitFor();
        assert.equal(await page.locator('#retry-couple').isEnabled(),true);
        await page.evaluate(() => window.rejectOldSync());
        await page.waitForFunction(async () => {
            const cinema = await (await UvUCinemaBackup()).openCinema();
            return (await cinema.sync.toArray()).some(r => r.destination === 'couple' && r.status === 'failed');
        });
        assert.doesNotMatch(await text('toast'),/旧窗口同步异常/);
        await click('retry-couple');
        await page.locator('#sync-status').filter({hasText:'情侣空间已同步'}).waitFor();
        assert.match(await text('sync-status'),/记忆日记已同步/);
        assert.deepEqual(await page.evaluate(async () => {
            const space = await UvUCoupleSpaceStorage.getSpace('cinema-char','archive-1');
            const events = await UvUCoupleSpaceStorage.list('events',space.id);
            return [db.characters[0].history.length,db.characters[0].memoryJournals.filter(j => j.source === 'cinema').length,
                events.filter(e => e.source === 'cinema' && !e.shareWithCharacter).length];
        }),[0,1,1]);
        await page.keyboard.press('Escape');
        await page.locator('#view-cinema.active').waitFor();
        await page.locator('#companion-select').selectOption('cinema-other');
        await page.locator('#history-list').getByText('散场后，纪念票根会留在这里。').waitFor();
        await page.locator('#companion-select').selectOption('cinema-char');

        if (localPlayed) {
            const enterLocal = async () => {
                await page.locator('.movie-row').filter({hasText:'影院短片'}).click();
                await click('confirm-enter-room-btn');
                await page.waitForFunction(() => document.querySelector('#uvu-cinema-root').shadowRoot.getElementById('real-video').currentTime > 0);
                await player.evaluate(video => video.pause());
            };
            const setPosition = offset => player.evaluate(async (video, offset) => {
                await new Promise(resolve => { video.addEventListener('seeked', resolve, {once:true}); video.currentTime = video.duration + offset; });
            }, offset);
            await enterLocal();
            await setPosition(-2.3);
            rejectImages = true;
            const beforeLocalFallback = requests.length;
            await click('capture-look-btn');
            await page.locator('#room-warning').filter({hasText:'文字陪看'}).waitFor();
            const fallback = requests.slice(beforeLocalFallback, beforeLocalFallback + 2);
            assert.equal(fallback.length, 2);
            assert.ok(Array.isArray(fallback[0].messages[1].content));
            assert.equal(typeof fallback[1].messages[1].content, 'string');
            const textOnly = JSON.parse(fallback[1].messages[1].content);
            assert.match(textOnly.字幕, /本地字幕验证/);
            assert.doesNotMatch(textOnly.字幕, /未来字幕/);
            console.log('PASS F-57 a rejected local frame retains elapsed subtitles in the image-free retry');
            rejectImages = false;
            await click('exit-room-btn');
            await enterLocal();
            assert.ok(await player.evaluate(video => video.currentTime > 2 && video.currentTime < video.duration - .5));
            await setPosition(-.76);
            await click('exit-room-btn');
            await enterLocal();
            assert.ok(await player.evaluate(video => video.currentTime > video.duration - 1.1));
            await player.evaluate(video => video.play());
            await page.waitForFunction(() => document.querySelector('#uvu-cinema-root').shadowRoot.getElementById('real-video').ended);
            await click('exit-room-btn');
            await enterLocal();
            assert.ok(await player.evaluate(video => video.currentTime < 1));
            await click('exit-room-btn');
            console.log('PASS F-56 midpoint and near-end departures resume, natural completion restarts');
        }
        const snapshot = Buffer.from(await page.evaluate(() => {
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 32;
            const context = canvas.getContext('2d');
            context.fillStyle = '#d2e2ef';
            context.fillRect(0,0,32,32);
            return canvas.toDataURL('image/png').split(',')[1];
        }),'base64');
        await click('quick-paste-link-btn');
        await page.locator('#embed-url-input').fill('https://www.bilibili.com/video/BV1xx411c7mD?p=2');
        await page.locator('#new-movie-title').fill('外链片源');
        await click('save-new-movie-btn');
        await page.locator('.movie-row').filter({hasText:'外链片源'}).click();
        await click('confirm-enter-room-btn');
        const embed = page.locator('#embed-frame');
        await embed.contentFrame().getByRole('button',{name:'Platform control'}).waitFor();
        assert.equal(await page.locator('#auto-vision-switch').isHidden(),true);
        const src = await embed.getAttribute('src');
        await click('capture-look-btn');
        assert.equal(await embed.getAttribute('src'),src);
        await embed.contentFrame().getByRole('button',{name:'Platform control'}).click();
        await page.locator('#manual-frame-time').fill('12:34');
        let unblockPhoto;
        release = new Promise(resolve => { unblockPhoto = resolve; });
        try {
            await page.locator('#paste-frame-file').setInputFiles({name:'截图.png',mimeType:'image/png',buffer:snapshot});
            await page.locator('#vision-status-text').filter({hasText:'TA 正在回应'}).waitFor();
            await embed.contentFrame().getByRole('button',{name:'Platform control'}).click();
            if (process.env.UVU_BROWSER_OUTPUT_DIR) await page.screenshot({path:path.join(process.env.UVU_BROWSER_OUTPUT_DIR,'cinema-'+engine+'-inline-frame.png')});
        } finally {
            unblockPhoto();
            release = null;
        }
        await page.locator('#comment-feed .msg-row.ai').filter({hasText:'12:34'}).waitFor();
        assert.equal(await embed.getAttribute('src'),src);
        await click('exit-room-btn');
        assert.equal(await page.locator('#embed-frame').getAttribute('src'),null);
        await page.locator('.movie-row').filter({hasText:'外链片源'}).click();
        await click('confirm-enter-room-btn');
        rejectImages = true;
        await click('capture-look-btn');
        const beforeFallback = requests.length;
        await page.locator('#paste-frame-instructions').evaluate((node, bytes) => {
            const clipboard = new DataTransfer();
            clipboard.items.add(new File([new Uint8Array(bytes)],'clipboard.png',{type:'image/png'}));
            node.dispatchEvent(new ClipboardEvent('paste',{clipboardData:clipboard,bubbles:true}));
        },[...snapshot]);
        await page.locator('#room-warning').filter({hasText:'文字陪看'}).waitFor();
        await page.locator('#comment-feed').getByText('这一幕我也留意到了。').waitFor();
        assert.equal(requests.length,beforeFallback+2);
        assert.equal(typeof requests.at(-1).messages[1].content,'string');
        let unblockLate;
        release = new Promise(resolve => { unblockLate = resolve; });
        await page.locator('#comment-input').fill('这条请求在切档后应该取消');
        await click('comment-form button[type="submit"]');
        await page.locator('#comment-feed').getByText('发送中').waitFor();
        await page.evaluate(() => { db.characters[0].activeArchiveId = 'archive-switched'; });
        await page.locator('#view-cinema.active').waitFor();
        unblockLate();
        release = null;
        await page.evaluate(() => { db.characters[0].activeArchiveId = 'archive-1'; });
        assert.equal(await page.locator('#comment-feed .msg-row').count(),0);

        assert.deepEqual(await page.evaluate(async () => {
            const data = await storageBuildRecoveryBackup({other:true});
            const blob = new Blob([JSON.stringify(data)]);
            const json = new File([blob],'backup.json');
            const ee = new File([await new Response(blob.stream().pipeThrough(new CompressionStream('gzip'))).blob()],'backup.ee');
            const selected = {other:true};
            const imported = await storageReadBackup(json,selected);
            const compressed = await storageReadBackup(ee,selected);
            const old = await storageReadBackup(new File(['{"modules":{"worldBooks":[]}}'],'old.json'),selected);
            const cinema = await UvUCinemaBackup();
            const copy = await cinema.importCinema(compressed.cinema);
            return [imported.cinema.movies.length,copy.tickets.length,old.cinema === undefined,copy.subtitles.length];
        }),[2,1,true,0]);

        for (const width of [320,360,390,430]) {
            await page.setViewportSize({width,height:780});
            assert.equal(await page.locator('#app-shell').evaluate(shell => shell.scrollWidth <= shell.clientWidth),true);
        }
        await page.locator('button[data-tab="bookshelf"]').click();
        assert.equal(await page.locator('#bookshelf-grid').isVisible(),true);
        await page.reload();
        await openShelf();
        await openCinema();
        await page.locator('.movie-row').filter({hasText:'影院短片'}).getByText('重新选择来源可续播').waitFor();
        await page.evaluate(() => { db.apiSettings = {}; });
        await page.locator('.movie-row').filter({hasText:'外链片源'}).click();
        await page.locator('#ticket-dialog[open]').waitFor();
        assert.equal(await text('ticket-source'),'文字陪看');
        await click('confirm-enter-room-btn');
        await page.locator('#view-room.active').waitFor();
        assert.equal(await page.locator('#auto-vision-switch').isHidden(),true);
        assert.equal(await text('capture-look-label'),'聊聊这一幕');
        assert.deepEqual(errors,[]);
        console.log(engine+': full OAO entry, 1900 reader, inline embed upload, independent sync retry, JSON/EE backups and vision fallback passed. Local playback/capture: '+(localPlayed ? 'passed' : 'codec fallback exercised'));
    } catch (error) {
        const page = browser?.contexts()[0]?.pages()[0];
        if (page && process.env.UVU_BROWSER_OUTPUT_DIR) await page.screenshot({path:path.join(process.env.UVU_BROWSER_OUTPUT_DIR,'cinema-'+engine+'-failure.png')}).catch(()=>{});
        throw error;
    } finally {
        await browser?.close();
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
