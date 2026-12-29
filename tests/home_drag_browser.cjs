// Real Sortable + touch input: the preview must follow the finger, and sorting must persist.
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), assert = require('node:assert/strict');
const { chromium } = require('./helpers/browser_runtime.cjs').playwright();
const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const libs = require('./helpers/browser_runtime.cjs').assetMap(html);
const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://test').pathname;
    const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : decodeURIComponent(pathname)));
    if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
    fs.readFile(file, (error, data) => {
        if (error) return res.writeHead(404).end();
        res.setHeader('Content-Type', ({ '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }[path.extname(file)] || 'application/octet-stream') + '; charset=utf-8');
        res.end(data);
    });
});
(async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;
    const browser = await chromium.launch({ headless: true, executablePath: require('./helpers/browser_runtime.cjs').browserPath() });
    try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, serviceWorkers: 'block' });
        await context.addInitScript(require('./helpers/seen_release.cjs'));
        await context.addInitScript(() => { localStorage.setItem('storage_persist_prompted', 'true'); });
        await context.route('**/*', route => {
            const url = route.request().url();
            if (libs.has(url)) return route.fulfill({ path: libs.get(url), contentType: 'application/javascript' });
            return url.startsWith(base) || url.startsWith('data:') || url.startsWith('blob:') ? route.continue() : route.abort();
        });
        const page = await context.newPage(), errors = [];
        page.on('pageerror', error => errors.push(error.message)); page.on('dialog', dialog => dialog.accept());
        await page.goto(base, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.getElementById('message-area')?.dataset.replyGesturesBound === 'true');
        await page.evaluate(async () => {
            db.backupReminderSettings = { enabled: false };
            db.homeLayoutPages = [['app-chat', 'app-worldbook', 'app-api', 'app-customize', 'app-uvu-music'], ['app-placeholder', 'app-reader', 'app-wallpaper', 'app-tutorial', 'app-console', 'app-widget-market']];
            setupHomeScreen(); await saveData();
        });
        const cdp = await context.newCDPSession(page);
        const center = async id => { const b = await page.locator('[data-id="' + id + '"] .icon-img').boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
        const original = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.home-grid-layout > [data-id]')].map(item => {
            const box=item.getBoundingClientRect(), grid=item.closest('.home-grid-layout');
            return [item.dataset.id, homeGridSlotAt(grid, box.x + box.width / 2, box.y + box.height / 2)];
        })));
        const start = await center('app-uvu-music');
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
        await page.waitForTimeout(1000);
        for (let i = 1; i <= 10; i++) {
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: start.x + (160 - start.x) * i / 10, y: start.y + (470 - start.y) * i / 10 }] });
            await page.waitForTimeout(60);
        }
        const preview = await page.locator('.sortable-fallback').boundingBox();
        assert.ok(preview && Math.abs(preview.x + preview.width / 2 - 160) < 35 && Math.abs(preview.y + preview.height / 2 - 470) < 35, 'drag preview follows the finger rather than staying at the original icon');
        const target = await center('app-chat');
        for (let i = 1; i <= 12; i++) {
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 160 + (target.x - 160) * i / 12, y: 470 + (target.y - 470) * i / 12 }] });
            await page.waitForTimeout(60);
        }
        const motionPreview = await page.evaluate(() => ({
            active: document.body.classList.contains('uvu-home-drag-active'),
            marker: !!document.querySelector('.uvu-home-drop-marker.is-visible'),
            rippleCount: document.querySelectorAll('.uvu-home-ripple-item').length,
            markerPointerEvents: document.querySelector('.uvu-home-drop-marker') && getComputedStyle(document.querySelector('.uvu-home-drop-marker')).pointerEvents,
            markerBorderWidth: document.querySelector('.uvu-home-drop-marker') && getComputedStyle(document.querySelector('.uvu-home-drop-marker')).borderTopWidth,
            markerBackground: document.querySelector('.uvu-home-drop-marker') && getComputedStyle(document.querySelector('.uvu-home-drop-marker')).backgroundColor
        }));
        assert.equal(motionPreview.active, true, 'drag state is active while the pointer is down');
        assert.equal(motionPreview.marker, true, 'valid destinations show a placement hint');
        assert.ok(motionPreview.rippleCount > 0, 'nearby items respond to the drop target');
        assert.equal(motionPreview.markerPointerEvents, 'none', 'the visual hint never intercepts touch input');
        assert.equal(motionPreview.markerBorderWidth, '0px', 'the drop hint has no nested rounded frame');
        assert.equal(motionPreview.markerBackground, 'rgba(0, 0, 0, 0)', 'the drop hint has no filled card behind it');
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await page.waitForFunction(slot => db.homeLayoutSlots?.['app-uvu-music'] === slot, original['app-chat']);
        await page.waitForFunction(() => !document.body.classList.contains('uvu-home-drag-active'));
        const motionCleanup = await page.evaluate(() => ({ active: document.body.classList.contains('uvu-home-drag-active'), marker: !!document.querySelector('.uvu-home-drop-marker'), rippleCount: document.querySelectorAll('.uvu-home-ripple-item').length }));
        assert.deepEqual(motionCleanup, { active: false, marker: false, rippleCount: 0 }, 'drop removes transient motion state');
        assert.equal(await page.evaluate(() => db.homeLayoutSlots['app-chat']), original['app-uvu-music'], 'occupied app cell swaps with the dragged icon');
        for (const [id, slot] of Object.entries(original)) if (!['app-chat','app-uvu-music'].includes(id) && await page.locator('.home-grid-layout > [data-id="' + id + '"]').evaluate(item => item.matches('.grid-item-1x1'))) assert.equal(await page.evaluate(key => db.homeLayoutSlots[key], id), slot, id + ' keeps its original grid cell');
        assert.equal(await page.evaluate(() => document.querySelector('.screen.active')?.id), 'home-screen', 'drag does not open music');
        await page.waitForFunction(async slot => (await dexieDB.globalSettings.get('homeLayoutSlots'))?.value?.['app-uvu-music'] === slot, original['app-chat']);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(slot => {
            const icon=document.querySelector('[data-id="app-uvu-music"]'), grid=icon?.closest('.home-grid-layout'), box=icon?.getBoundingClientRect();
            return icon && homeGridSlotAt(grid, box.x + box.width / 2, box.y + box.height / 2) === slot;
        }, original['app-chat']);
        const originalApiSlot = await page.evaluate(() => db.homeLayoutSlots['app-api']);
        const apiStart = await center('app-api');
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [apiStart] });
        await page.waitForTimeout(1000);
        const empty = await page.evaluate(() => {
            const grid=document.querySelector('.home-grid-layout'), tracks=homeGridTracks(grid);
            const occupied=new Set([...grid.querySelectorAll(':scope > [data-id]')].flatMap(item => {
                const box=item.getBoundingClientRect(), size=homeItemGridSize(item);
                const col=homeGridTrackAt(tracks[0],box.left+1),row=homeGridTrackAt(tracks[1],box.top+1);
                return homeOccupiedCells(row*HOME_GRID_COLUMNS+col,size);
            }));
            for(let slot=0;slot<24;slot++) if(!occupied.has(slot)) return {slot,x:(tracks[0][slot%4][0]+tracks[0][slot%4][1])/2,y:(tracks[1][Math.floor(slot/4)][0]+tracks[1][Math.floor(slot/4)][1])/2};
            return null;
        });
        assert.ok(empty,'the first home page has a free icon cell');
        for (let i = 1; i <= 12; i++) {
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: apiStart.x + (empty.x - apiStart.x) * i / 12, y: apiStart.y + (empty.y - apiStart.y) * i / 12 }] });
            await page.waitForTimeout(50);
        }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await page.waitForFunction(slot => db.homeLayoutSlots?.['app-api'] === slot, empty.slot);
        assert.equal(await page.evaluate(slot => db.homeLayoutPages[0].filter(id => id !== 'app-api').some(id => db.homeLayoutSlots[id] === slot), originalApiSlot), false, 'the icon leaves a persistent empty cell behind');

        // Rebuilding the home screen after a page-two drag must restore that page
        // immediately instead of animating from the newly rendered page one.
        await page.evaluate(async () => {
            db.homeLayoutPages = [['app-chat'], ['app-api', 'app-wallpaper', 'app-tutorial']];
            db.homeLayoutOrder = db.homeLayoutPages.flat();
            db.homeLayoutSlots = { 'app-chat': 0, 'app-api': 0, 'app-wallpaper': 1, 'app-tutorial': 2 };
            setupHomeScreen(); await saveData(); enterHomeEditMode();
            const swiper = document.getElementById('home-screen-swiper');
            swiper.style.scrollBehavior = 'auto'; swiper.scrollLeft = swiper.clientWidth; swiper.style.scrollBehavior = '';
        });
        const pageRestore = await page.evaluate(async () => {
            const swiper = document.getElementById('home-screen-swiper'), grid = document.getElementById('home-grid-layout-2');
            const moving = grid.querySelector('[data-id="app-api"]'), box = moving.getBoundingClientRect(), tracks = homeGridTracks(grid), slot = 4;
            const point = { x: (tracks[0][slot % 4][0] + tracks[0][slot % 4][1]) / 2, y: (tracks[1][Math.floor(slot / 4)][0] + tracks[1][Math.floor(slot / 4)][1]) / 2 };
            homeSortables[1].option('onStart')({ item: moving, to: grid, originalEvent: { type: 'mousedown', clientX: box.left + box.width / 2, clientY: box.top + box.height / 2, target: moving } });
            const hit = document.elementFromPoint(point.x, point.y)?.closest('.home-grid-layout');
            await homeSortables[1].option('onEnd')({ item: moving, from: grid, to: hit || grid, originalEvent: { type: 'mouseup', clientX: point.x, clientY: point.y, target: moving } });
            const nextSwiper = document.getElementById('home-screen-swiper');
            return { page: Math.round(nextSwiper.scrollLeft / nextSwiper.clientWidth), indicator: document.querySelector('.page-indicator .dot.active') === document.querySelectorAll('.page-indicator .dot')[1] };
        });
        assert.deepEqual(pageRestore, { page: 1, indicator: true }, 'dragging on page two restores page two immediately with its indicator active');

        // Moving the final icon in the built-in layout keeps the page's ID order
        // unchanged. Finishing edit mode must still honor its saved grid slot.
        await page.evaluate(async () => {
            const preset = window.UvUDefaultHome.createSettings(db);
            db.homeLayoutPages = JSON.parse(JSON.stringify(preset.homeLayoutPages));
            db.homeLayoutOrder = preset.homeLayoutOrder.slice();
            db.homeLayoutSlots = null;
            db.widgetTemplates = preset.widgetTemplates;
            db.addedWidgets = preset.addedWidgets;
            db.homeWidgetSettings = preset.homeWidgetSettings;
            db.homeSignature = preset.homeSignature;
            setupHomeScreen(); await saveData(); enterHomeEditMode();
        });
        const defaultIconSlots = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.home-grid-layout:first-of-type > .grid-item-1x1[data-id]')].map(item => {
            const box=item.getBoundingClientRect(), grid=item.closest('.home-grid-layout');
            return [item.dataset.id, homeGridSlotAt(grid, box.left + 1, box.top + 1)];
        })));
        const lastDefaultIcon = await center('app-placeholder');
        const defaultEmpty = await page.evaluate(() => {
            const grid=document.querySelector('.home-grid-layout'), tracks=homeGridTracks(grid);
            const occupied=new Set([...grid.querySelectorAll(':scope > [data-id]')].flatMap(item => {
                const box=item.getBoundingClientRect(), size=homeItemGridSize(item);
                const col=homeGridTrackAt(tracks[0],box.left+1),row=homeGridTrackAt(tracks[1],box.top+1);
                return homeOccupiedCells(row*HOME_GRID_COLUMNS+col,size);
            }));
            const columns = tracks[0].length;
            const slot = Array.from({length: columns * tracks[1].length}, (_, index) => index)
                .find(index => index > Math.max(...occupied) && !occupied.has(index));
            if (slot === undefined) return null;
            const [left, right] = tracks[0][slot % columns];
            const [top, bottom] = tracks[1][Math.floor(slot / columns)];
            return {slot, x:(left + right) / 2, y:(top + bottom) / 2};
        });
        assert.ok(defaultEmpty, 'the default home page has an empty cell below its icons');
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [lastDefaultIcon] });
        await page.waitForTimeout(900);
        for (let i = 1; i <= 12; i++) {
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: lastDefaultIcon.x + (defaultEmpty.x - lastDefaultIcon.x) * i / 12, y: lastDefaultIcon.y + (defaultEmpty.y - lastDefaultIcon.y) * i / 12 }] });
            await page.waitForTimeout(50);
        }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await page.waitForFunction(slot => db.homeLayoutSlots?.['app-placeholder'] === slot, defaultEmpty.slot);
        await page.locator('#finish-edit-btn').click();
        await page.waitForFunction(() => !isHomeEditMode);
        const afterFinish = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.home-grid-layout:first-of-type > .grid-item-1x1[data-id]')].map(item => {
            const box=item.getBoundingClientRect(), grid=item.closest('.home-grid-layout');
            return [item.dataset.id, homeGridSlotAt(grid, box.left + 1, box.top + 1)];
        })));
        assert.equal(afterFinish['app-placeholder'], defaultEmpty.slot, 'finishing edit mode keeps the moved final icon in its selected cell');
        for (const [id, slot] of Object.entries(defaultIconSlots)) if (id !== 'app-placeholder') assert.equal(afterFinish[id], slot, `${id} remains at its original default cell`);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(slot => {
            const icon=document.querySelector('[data-id="app-placeholder"]'), grid=icon?.closest('.home-grid-layout'), box=icon?.getBoundingClientRect();
            return icon && homeGridSlotAt(grid, box.left + 1, box.top + 1) === slot;
        }, defaultEmpty.slot);

        await page.evaluate(async () => {
            const preset = window.UvUDefaultHome.createSettings(db);
            db.homeLayoutPages = [['custom-drag-widget', 'app-chat']];
            db.homeLayoutOrder = db.homeLayoutPages.flat();
            db.homeLayoutSlots = { 'custom-drag-widget': 0, 'app-chat': 2 };
            db.widgetTemplates = [{ id: 'drag-template', name: 'Drag widget', size: '1x1', html: '<div>widget</div>', css: '', js: '', defaultVars: {} }];
            db.addedWidgets = [{ id: 'custom-drag-widget', templateId: 'drag-template', vars: {} }];
            setupHomeScreen(); await saveData(); enterHomeEditMode();
        });
        const widgetDragStart = await page.locator('[data-id="custom-drag-widget"] .custom-widget-container').boundingBox();
        const widgetPoint = { x: widgetDragStart.x + widgetDragStart.width / 2, y: widgetDragStart.y + widgetDragStart.height / 2 };
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [widgetPoint] });
        await page.waitForTimeout(900);
        const cloneButtons = await page.locator('.sortable-fallback .delete-widget-btn').count();
        const sourceButtonDisplay = await page.locator('[data-id="custom-drag-widget"] > .custom-widget-container > .delete-widget-btn').evaluate(button => getComputedStyle(button).display);
        assert.equal(cloneButtons, 0, 'fallback drag clone must not carry the edit-only delete button');
        assert.equal(sourceButtonDisplay, 'flex', 'the original widget keeps its edit-only delete button');
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await page.waitForTimeout(100);

        const placementRules = await page.evaluate(() => {
            const pg=items=>({items}), icon=(id,slot)=>({id,slot,size:[1,1],isIcon:true});
            const w={id:'widget',slot:8,size:[1,1],isIcon:false}, other={id:'other-widget',slot:12,size:[2,2],isIcon:false};
            const swap=planHomeDrop(pg([w]),pg([other]),w,12,12);
            const big={id:'big',slot:8,size:[2,2],isIcon:false}; const refill=planHomeDrop(pg([]),pg([big,icon('i1',8),icon('i2',9)]),big,8,9);
            return {swap:swap?.map(x=>[x.item.id,x.slot]),refill:refill?.slice(1).map(x=>[x.item.id,x.slot])};
        });
        assert.deepEqual(placementRules.swap,[['widget',12],['other-widget',8]],'widgets exchange anchor slots');
        assert.deepEqual(placementRules.refill,[['i1',4],['i2',5]],'icons displaced by a widget move into open cells above');
        // A post-save render failure must never roll back the in-memory layout
        // or claim that IndexedDB persistence failed.
        const renderFailureDebug = await page.evaluate(async () => {
            setupHomeScreen(); enterHomeEditMode();
            const grid = document.querySelector('.home-grid-layout'), moving = grid.querySelector('[data-id="custom-drag-widget"]');
            const start = moving.getBoundingClientRect(), tracks = homeGridTracks(grid), slot = 2;
            const point = { x: (tracks[0][slot % 4][0] + tracks[0][slot % 4][1]) / 2, y: (tracks[1][Math.floor(slot / 4)][0] + tracks[1][Math.floor(slot / 4)][1]) / 2 };
            homeSortables[0].option('onStart')({ item: moving, to: grid, originalEvent: { clientX: start.left + 1, clientY: start.top + 1, target: moving } });
            window.__setupThrowCalled = false;
            window.setupHomeScreen = () => { window.__setupThrowCalled = true; throw new Error('simulated post-save render failure'); };
            const hit = document.elementFromPoint(point.x, point.y)?.closest('.home-grid-layout');
            await homeSortables[0].option('onEnd')({ item: moving, from: grid, to: hit || grid, originalEvent: { type: 'mouseup', clientX: point.x, clientY: point.y, target: moving } });
            return { startSlot: homeGridSlotAt(grid, start.left + 1, start.top + 1), targetSlot: homeGridSlotAt(hit || grid, point.x, point.y), hit: hit?.id || null, setupThrowCalled: window.__setupThrowCalled };
        });
        assert.equal(renderFailureDebug.startSlot, 0, 'the simulated drag starts in the widget’s saved cell');
        assert.equal(renderFailureDebug.targetSlot, 2, 'the simulated drag targets the occupied app cell');
        assert.ok(renderFailureDebug.hit, 'the target coordinate resolves to a home grid');
        assert.equal(renderFailureDebug.setupThrowCalled, true, 'the test forces the post-save screen rebuild to fail');
        const savedSlot = await page.evaluate(async () => ({ memory: db.homeLayoutSlots['custom-drag-widget'], persisted: (await dexieDB.globalSettings.get('homeLayoutSlots'))?.value?.['custom-drag-widget'], toast: document.querySelector('#toast-notification .toast-message')?.textContent }));
        assert.equal(savedSlot.memory, 2, 'saved layout remains applied when UI reconstruction fails');
        assert.equal(savedSlot.persisted, 2, 'the layout transaction committed before the simulated render failure');
        assert.match(savedSlot.toast, /排序已保存.*主页.*更新失败/, 'the message distinguishes committed data from a display refresh failure');
        assert.deepEqual(errors, []);
        console.log('Home drag checks passed: occupied-cell swap, widget swap and icon refill, fixed neighbors, empty-cell persistence, default-layout edit exit, reload persistence, fallback clone controls, post-save render failure messaging, and navigation isolation.');
    } finally { await browser.close(); server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
