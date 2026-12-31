const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const {fullApp,root,stableUI} = require('./helpers/full_app_browser.cjs');
const out = process.env.UVU_BROWSER_OUTPUT_DIR || path.join(root, 'outputs/companion');
fs.mkdirSync(out, {recursive:true});

(async () => {
    const app = await fullApp();
    try {
        const {page,errors} = await app.page();
        page.setDefaultTimeout(6500);
        const click = selector => page.locator(selector).click();
        const mode = name => click('#oao-companion [data-mode="' + name + '"]');
        const phase = state => page.waitForFunction(value => OAOCompanion.snapshot().phase === value, state);
        const screenshot = name => page.screenshot({path:path.join(out, name + '.png')});
        const requests = [];
        await page.evaluate(() => {
            window.addEventListener('click', () => {globalRescueClickCount = 0; globalRescueLastClickTime = 0;}, true);
            switchScreen('api-settings-screen');
        });
        await click('#keep-alive-diagnostics > summary');
        await click('#oao-companion > summary');
        await stableUI(page, '#companion-test');
        assert.equal(await page.evaluate(() => OAOCompanion.snapshot().phase), 'closed');
        const caps = await page.evaluate(() => OAOCompanion.capabilities());
        console.log(app.browser.version(), caps);
        const settings = await page.evaluate(() => JSON.stringify(db.apiSettings));
        page.on('request', req => {if (['fetch','xhr'].includes(req.resourceType())) requests.push(req.method());});
        for (const [width,height] of [[320,568],[390,420],[768,1024],[390,844]]) {
            await page.setViewportSize({width,height});
            await page.locator('#oao-companion').evaluate(el => el.scrollIntoView({block:'center'}));
            await stableUI(page,'#oao-companion');
            assert.ok(await page.locator('#keep-alive-diagnostics').evaluate(el => el.scrollWidth <= el.clientWidth+1));
            await screenshot('settings-' + height);
        }
        await page.evaluate(() => {
            db.characters.push({id:'TEST',realName:'Not public',unreadCount:1,history:[{content:'secret'}]});
            window.testIntervals = new Set();
            const set = window.setInterval, clear = window.clearInterval;
            window.setInterval = (fn, ms, ...args) => {
                const id = set(fn, ms, ...args);
                if (ms === 100 || ms === 1000) testIntervals.add(id);
                return id;
            };
            window.clearInterval = id => {testIntervals.delete(id);clear(id);};
        });
        assert.equal(await page.locator('[data-mode="panel"]').count(), 0);
        assert.equal(await page.locator('#companion-duration').inputValue(), '15');
        await click('#companion-style > summary');
        const preview = page.locator('#companion-preview');
        await page.waitForFunction(() => !document.getElementById('companion-image-button').disabled);
        const styleButtons = page.locator('#companion-image-button, #companion-reset');
        for (const width of [320, 768, 390]) {
            await page.setViewportSize({width, height:844});
            await page.locator('#oao-companion').evaluate(el => el.scrollIntoView({block:'center'}));
            await stableUI(page, '#companion-style');
            const sizes = await styleButtons.evaluateAll(buttons => buttons.map(el => ({
                width:el.offsetWidth, height:el.offsetHeight,
                fits:el.scrollWidth <= el.clientWidth && el.offsetWidth <= el.parentElement.clientWidth
            })));
            console.log('Appearance', width, sizes);
            assert.equal(sizes.length, 2);
            assert.ok(sizes.every(s => s.fits && s.width > 0 && s.width <= 156 && s.height === 34));
        }
        await screenshot('appearance-390');
        const original = await preview.evaluate(c => c.toDataURL());
        const corner = () => preview.evaluate(c=>[...c.getContext('2d').getImageData(1,1,1,1).data]);
        assert.deepEqual(await corner(), [0,0,0,0]);
        assert.deepEqual(await preview.evaluate(c=>[...c.getContext('2d').getImageData(160,160,1,1).data]),[255,255,255,255]);
        await preview.screenshot({path:path.join(out,'disc.png')});
        await click('#companion-transparent');
        assert.deepEqual(await corner(), [255,255,255,255]);
        assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('oao.companion.style.v1')).transparent),false);
        await page.locator('#companion-color').fill('#ffeedd');
        await page.locator('#companion-image').setInputFiles(path.join(root,'assets/home/default-friend.jpg'));
        await page.waitForFunction(()=>JSON.parse(localStorage.getItem('oao.companion.style.v1'))?.image);
        assert.notEqual(await preview.evaluate(c=>c.toDataURL()),original);
        await screenshot('custom');
        const customFrame = await page.evaluate(() => {
            const canvas = document.createElement('canvas');
            const view = OAOCompanionViews.canvas(canvas);
            const preview = document.createElement('canvas');
            preview.width = preview.height = 320;
            preview.getContext('2d').drawImage(document.getElementById('companion-preview'),0,0);
            // Compare the inscribed square of the portrait, avoiding antialiasing on the vinyl.
            const portrait = el => el.getContext('2d').getImageData(85,85,150,150).data;
            const first = portrait(canvas), expected = portrait(preview);
            const same = first.every((value,i) => value === expected[i]);
            const corner = [...canvas.getContext('2d').getImageData(0,0,1,1).data];
            view.render(true, 100);
            view.render(true, 600);
            const rotated = portrait(canvas).some((value,i) => value !== first[i]);
            view.remove();
            return {same, corner, rotated};
        });
        assert.deepEqual(customFrame, {same:true, corner:[255,238,221,255], rotated:true});
        await click('#companion-reset');
        await page.waitForFunction(() => {
            const style = JSON.parse(localStorage.getItem('oao.companion.style.v1'));
            return style?.image === '' && style.color === '#ffffff' && style.transparent;
        });
        assert.equal(await preview.evaluate(c => c.toDataURL()) === original, true, 'reset restores the original bunny');
        assert.ok(await page.isChecked('#companion-transparent'));
        assert.deepEqual(await corner(), [0,0,0,0]);
        // A system video window may composite transparent pixels on opaque white.
        // Check the actual frame at different display sizes, including the first frame.
        const coverage = await page.evaluate(() => {
            const source = document.createElement('canvas');
            const view = OAOCompanionViews.canvas(source);
            const display = document.createElement('canvas');
            const ctx = display.getContext('2d');
            const samples = [358, 180, 120, 284].map((side,i) => {
                if (i) view.render(true, i * 500);
                display.width = display.height = side;
                ctx.fillStyle = '#fff';
                ctx.fillRect(0,0,side,side);
                ctx.drawImage(source,0,0,side,side);
                const mid = side / 2;
                const span = data => {
                    const dark = (value, index) => index % 4 === 0 && value < 128;
                    const start = data.findIndex(dark) / 4;
                    const end = data.findLastIndex(dark) / 4;
                    if (start < 0 || Math.abs(start + end + 1 - side) > 2) return 0;
                    return (end - start + 1) / side;
                };
                return Math.min(span(ctx.getImageData(0,mid,side,1).data),
                    span(ctx.getImageData(mid,0,1,side).data));
            });
            view.remove();
            return samples;
        });
        console.log('Disc coverage', coverage);
        assert.ok(coverage.every(ratio => ratio > .94 && ratio <= 1));
        await click('#companion-style > summary');
        await page.evaluate(()=>db.characters.pop());
        await click('#companion-test');
        await page.evaluate(() => {
            const start = Date.now();
            const original = Date.now;
            Object.defineProperty(document, 'hidden', {value:true,configurable:true});
            document.dispatchEvent(new Event('visibilitychange'));
            Date.now = () => start + 60000;
            delete document.hidden;
            document.dispatchEvent(new Event('visibilitychange'));
            Date.now = original;
        });
        assert.match(await page.locator('#companion-result').innerText(), /后台共 60.0 秒，采样 0 次，最长间隔 60.0 秒/);
        await screenshot('measurement');
        assert.ok(await page.evaluate(async () => {
            const callbacks = new Map(), add = window.setInterval, clear = window.clearInterval;
            const original = Date.now;
            let ms = original();
            try {
                window.setInterval = (fn, delay) => { callbacks.set(delay, fn); return delay; };
                window.clearInterval = id => callbacks.delete(id);
                Date.now = () => ms;
                OAOCompanion.startTest();
                Object.defineProperty(document, 'hidden', {value:true, configurable:true});
                document.dispatchEvent(new Event('visibilitychange'));
                for (const gap of [1000, 1000, 42000, 1000]) {ms += gap; callbacks.get(1000)();}
                ms += 15000;
                delete document.hidden;
                document.dispatchEvent(new Event('visibilitychange'));
                return !callbacks.size && OAOCompanion.snapshot().result.includes('60.0 秒，采样 4 次，最长间隔 42.0 秒');
            } finally {
                window.setInterval = add; window.clearInterval = clear; Date.now = original;
            }
        }));
        assert.equal(await page.locator('#companion-observation').isVisible(), false);
        if (caps.interactive) {
            await mode('interactive');
            await phase('open');
            await click('#companion-test');
            await page.evaluate(() => {
                Object.defineProperty(document,'hidden',{configurable:true,value:true});
                document.dispatchEvent(new Event('visibilitychange'));
                delete document.hidden;
                document.dispatchEvent(new Event('visibilitychange'));
            });
            await click('#companion-test');
            await page.locator('#companion-observation').getByText('停住了').click();
            assert.match(await page.locator('#companion-result').innerText(), /手动记录.*停住了/);
            await click('#companion-stop');
            await phase('closed');
        }
        if (caps.interactive) {
            await mode('interactive');
            await phase('open');
            const content = await page.evaluate(() => {
                const w = documentPictureInPicture.window;
                const disc = w.document.querySelector('canvas');
                const text = disc.getAttribute('aria-label');
                if (disc.clientWidth !== Math.min(56,w.innerWidth,w.innerHeight) || disc.clientHeight !== disc.clientWidth ||
                    disc.getContext('2d').getImageData(1,1,1,1).data[3] !== 0 ||
                    w.getComputedStyle(w.document.body).backgroundColor !== 'rgba(0, 0, 0, 0)') throw Error('oversized or opaque disc');
                w.close();
                return text;
            });
            assert.match(content,/回到 OωO/);
            await phase('closed');
            await mode('interactive');
            await phase('open');
            await page.evaluate(() => {
                const canvas = documentPictureInPicture.window.document.querySelector('canvas');
                const original = Date.now;
                let time = original();
                const advance = () => {
                    time += 500;
                    window.dispatchEvent(new Event(navigator.onLine ? 'online' : 'offline'));
                    return canvas.toDataURL();
                };
                try {
                    Date.now = () => time;
                    const first = advance();
                    if (first === advance()) throw Error('record did not rotate');
                    Object.defineProperty(navigator,'onLine',{value:false,configurable:true});
                    const paused = advance();
                    if (paused !== advance()) throw Error('record rotated while offline');
                    delete navigator.onLine;
                    advance();
                    if (paused === advance()) throw Error('record did not resume');
                } finally {
                    delete navigator.onLine;
                    // Restoring immediately would rewind the clock and close the live PiP before Stop.
                    Date.now = () => Math.max(time, original());
                    window.restoreCompanionClock = () => { Date.now = original; delete window.restoreCompanionClock; };
                }
            });
            try {
                await click('#companion-stop');
                await phase('closed');
            } finally { await page.evaluate(() => window.restoreCompanionClock()); }
        }
        if (caps.video) {
            await page.evaluate(() => {
                window.releaseMedia = KeepAliveManager.suspendForMedia();
            });
            await mode('video');
            assert.match(await page.locator('#companion-notice').innerText(), /媒体/);
            await page.evaluate(() => releaseMedia());
            for (const action of ['exit', 'stop', 'pause', 'music']) {
                console.log('video', action);
                await mode('video');
                await phase('open');
                assert.ok(await page.evaluate(() => {
                    const video = document.pictureInPictureElement;
                    window.track = video.srcObject.getVideoTracks()[0];
                    return video.muted && video.playsInline && !video.srcObject.getAudioTracks().length;
                }));
                if (action === 'exit') {
                    const frame = await page.evaluate(() => {
                        const canvas = track.canvas;
                        const ctx = canvas.getContext('2d');
                        const row = ctx.getImageData(0,canvas.height/2,canvas.width,1).data;
                        const pixels = row.filter((a,i) => i%4===3 && a>=128).length;
                        return {coverage:pixels / canvas.width, corner:ctx.getImageData(0,0,1,1).data[3]};
                    });
                    console.log('Video source', frame);
                    assert.equal(frame.corner,0);
                    assert.ok(frame.coverage > .94);
                }
                if (action === 'pause') await page.evaluate(() => document.pictureInPictureElement.pause());
                if (action === 'exit') await page.evaluate(() => document.exitPictureInPicture());
                if (action === 'music') await page.evaluate(() =>
                    window.dispatchEvent(new CustomEvent('music-state', {detail:{playing:true}})));
                if (action === 'stop') await click('#companion-stop');
                await phase('closed');
                await page.waitForFunction(() => !document.pictureInPictureElement && track.readyState === 'ended');
            }
        }
        await page.evaluate(async () => {
            const other = document.createElement('video');
            Object.defineProperty(document, 'pictureInPictureElement', {value:other, configurable:true});
            try {
                await OAOCompanion.open('video');
                if (OAOCompanion.capabilities().video && !OAOCompanion.snapshot().notice.includes('已有画中画')) throw Error('conflict');
                if (document.pictureInPictureElement !== other) throw Error('other player lost PiP');
            } finally { delete document.pictureInPictureElement; }
            const original = window.setTimeout;
            window.setTimeout = (fn, delay, ...args) => original(fn, delay === 8000 ? 10 : delay, ...args);
            Object.defineProperty(window, 'documentPictureInPicture', {value:{requestWindow:() => new Promise(() => {})}, configurable:true});
            void OAOCompanion.open('interactive');
            window.setTimeout = original;
        });
        await phase('closed');
        assert.match(await page.locator('#companion-notice').innerText(), /未响应/);
        await page.evaluate(() => {
            Object.defineProperty(window, 'documentPictureInPicture', {value:{
                requestWindow: () => Promise.reject(new DOMException('blocked','NotAllowedError'))
            }, configurable:true});
        });
        await page.evaluate(() => OAOCompanion.open('interactive'));
        assert.match(await page.locator('#companion-notice').innerText(),/未允许/);
        assert.ok(await page.evaluate(async () => {
            documentPictureInPicture.requestWindow = () => new Promise(resolve => { window.finish = resolve; });
            const pending = OAOCompanion.open('interactive');
            OAOCompanion.close();
            let closed = false;
            finish({close(){closed=true;}});
            await pending;
            OAOCompanion.startTest();
            document.dispatchEvent(new Event('freeze'));
            return closed && !OAOCompanion.snapshot().testing && !testIntervals.size;
        }));
        await phase('closed');
        await page.evaluate(() => {
            Object.defineProperty(window, 'documentPictureInPicture', {value:undefined});
            Object.defineProperty(document, 'pictureInPictureEnabled', {value:false});
        });
        await click('#oao-companion > summary');
        await click('#oao-companion > summary');
        await page.locator('#oao-companion [data-mode="interactive"]').waitFor({state:'hidden'});
        assert.equal(await page.locator('#oao-companion [data-mode]:visible').count(),0);
        await page.addStyleTag({content:'#api-settings-screen button {font-family:serif;letter-spacing:1px}'});
        await page.setViewportSize({width:320,height:420});
        assert.match(await page.locator('#companion-capability').innerText(),/分屏/);
        await click('#companion-test');
        await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
        assert.equal(await page.evaluate(()=>OAOCompanion.snapshot().testing),false);
        assert.equal(await page.evaluate(() => JSON.stringify(db.apiSettings)), settings);
        assert.deepEqual(requests, []);
        assert.deepEqual(errors, []);
        // Run the same local generation with and without a companion. Opening/closing
        // the view must not modify the request, abort it, or start another one.
        const runTurn = async show => {
            const {page: chat, context, errors: turnErrors} = await app.page();
            try {
                if (show) {
                    await chat.evaluate(()=>switchScreen('api-settings-screen'));
                    await chat.locator('#keep-alive-diagnostics > summary').click();
                    await chat.locator('#oao-companion > summary').click();
                    await chat.locator('#oao-companion [data-mode="video"]').click();
                    await chat.waitForFunction(()=>OAOCompanion.snapshot().phase==='open');
                }
                await chat.evaluate(async show => {
                    db.characters = [{id:'a', realName:'a', remarkName:'a', myName:'我', persona:'',
                        history:[{role:'user',content:'hi',id:'turn',timestamp:Date.now()}],maxMemory:20,worldBookIds:[]}];
                    ensureAllChatArchives();
                    db.apiSettings = {url:'https://companion.invalid',key:'fixture',model:'fixture',provider:'newapi',streamEnabled:false};
                    await saveData();
                    openChatRoom('a','private');
                    window.bodies = [];
                    const original = window.fetch;
                    window.fetch = (url, options) => {
                        if (!String(url).startsWith('https://companion.invalid')) return original(url,options);
                        bodies.push(options.body);
                        return new Promise(resolve => {
                            window.deliver = () => {
                                if (options.signal.aborted) throw Error('unexpected cancellation');
                                resolve(Response.json({choices:[{message:{content:'正常结束'}}]}));
                            };
                        });
                    };

                    window.turn = getAiReply('a','private');
                },show);
                await chat.waitForFunction(() => !!window.deliver, null, {timeout:7000});
                const bodies = await chat.evaluate(async show => {
                    if (show) {
                        window.dispatchEvent(new Event('online'));
                        if (!chatGenerationRequests.size) throw Error('missing generation');
                        OAOCompanion.close();
                    }
                    deliver();
                    await turn;
                    return window.bodies;
                }, show);
                assert.deepEqual(turnErrors, []);
                assert.equal(bodies.length,1);
                return bodies;
            } finally { await context.close(); }
        };
        assert.deepEqual(await runTurn(true),await runTurn(false));
        console.log('Companion window checks passed');
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode=1; });
