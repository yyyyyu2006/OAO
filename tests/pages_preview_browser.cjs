'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');
const { spawnSync } = require('node:child_process'), runtime = require('./helpers/browser_runtime.cjs');
const root = path.resolve(__dirname, '..');
const testSource = path.resolve(process.env.OAO_PAGES_TEST_SOURCE || root);
(async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uvu-preview-')), site = path.join(dir, 'site');
    const build = spawnSync(process.execPath, ['tools/build_pages.cjs', '--main', root, '--test', testSource, '--out', site, '--main-sha', 'a'.repeat(40), '--test-sha', 'b'.repeat(40)], { cwd: root, encoding: 'utf8' });
    assert.equal(build.status, 0, build.stdout + build.stderr);
    const libraries = runtime.assetMap(fs.readFileSync(path.join(root, 'index.html'), 'utf8') +
        fs.readFileSync(path.join(testSource, 'index.html'), 'utf8'));
    const stalled = new Map();
    const aborted = new Set();
    const serverErrors = new Map();
    const server = http.createServer((req, res) => {
        if (serverErrors.has(req.url)) {
            serverErrors.set(req.url, true);
            return res.writeHead(503).end('Temporary origin failure');
        }
        if (stalled.has(req.url)) {
            stalled.set(req.url, true);
            res.on('close', () => aborted.add(req.url));
            if (req.url.includes('.css')) {
                res.writeHead(200, { 'Content-Type': 'text/css' });
                res.write('/* incomplete CSS');
            }
            return;
        }
        const pathname = new URL(req.url, 'http://localhost').pathname;
        if (pathname === '/storage-probe') return res.end('<!doctype html><title>Storage probe</title>');
        if (pathname === '/OAO/') return res.writeHead(200, {'Content-Type':'text/html'}).end('<title>Old path</title>');
        if (!pathname.startsWith('/OwO/')) return res.writeHead(404).end();
        const relative = pathname.slice('/OwO/'.length);
        const file = path.resolve(site, relative + (pathname.endsWith('/') ? 'index.html' : ''));
        if (!file.startsWith(site + path.sep)) return res.writeHead(403).end();
        fs.readFile(file, (error, body) => { if (error) return res.writeHead(404).end(); res.setHeader('Content-Type', ({ '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' }[path.extname(file)] || 'application/octet-stream') + '; charset=utf-8'); res.end(body); });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    const mainUrl = origin + '/OwO/', previewUrl = mainUrl + 'test/';
    let browser;
    try {
        browser = await runtime.playwright().chromium.launch({ headless: true, executablePath: runtime.browserPath() });
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
        await context.route('**/*', route => {
            const url = route.request().url(); if (libraries.has(url)) return route.fulfill({ path: libraries.get(url), contentType: 'application/javascript' });
            return url.startsWith(origin) || url.startsWith('data:') || url.startsWith('blob:') ? route.continue() : route.abort();
        });
        await context.addInitScript(require('./helpers/seen_release.cjs'));
        await context.addInitScript(() => { for (const prefix of ['', 'uvu-test:']) { localStorage.setItem(prefix + 'storage_persist_prompted', 'true'); } });
        const errors = [], stable = await context.newPage(), preview = await context.newPage(), probe = await context.newPage();
        for (const page of [stable, preview]) { page.on('pageerror', error => errors.push(error.message)); page.on('dialog', dialog => dialog.dismiss()); }
        const ready = page => page.waitForFunction(() => document.getElementById('message-area')?.dataset.replyGesturesBound === 'true');
        await stable.goto(origin + '/OAO/');
        await stable.evaluate(() => localStorage.setItem('owo-migration-probe','old-path'));
        await stable.goto(mainUrl); await ready(stable);
        assert.equal(await stable.evaluate(() => localStorage.getItem('owo-migration-probe')), 'old-path');
        assert.equal(await stable.title(), 'OωO');
        assert.equal(await stable.locator('meta[name="apple-mobile-web-app-title"]').getAttribute('content'), 'OωO');
        assert.ok(await stable.evaluate(() => ['Companion','Calendar','LifeBus','BackupEnvelope','CharacterCard'].every(key =>
            window['OwO'+key] && window['OwO'+key] === window['OAO'+key] && window['OwO'+key] === window['UvU'+key])));
        await stable.evaluate(async () => {
            const input=document.querySelector('#phone-screen .community-search-input-container input');
            const load=window.loadCommunityDetail;
            let hits=0;
            try {
                window.loadCommunityDetail=async()=>{hits++;};
                for(const query of ['OωO社区','OwO 社区','OAO社区']) {
                    input.value=query;
                    input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));
                }
                if(hits!==3) throw Error('Community alias mismatch: '+hits);
            } finally {window.loadCommunityDetail=load;input.value='';}
        });
        await stable.evaluate(async () => {
            GuideSystem.cleanup(); db.characters = [{ id: 'stable-only', realName: 'Stable fixture', history: [] }]; await saveData();
            localStorage.setItem('channel-probe', 'stable'); sessionStorage.setItem('channel-probe', 'stable-session');
        });
        await preview.goto(previewUrl); await ready(preview);
        assert.equal(await preview.title(), 'OωO 测试版');
        assert.equal(await preview.locator('meta[name="apple-mobile-web-app-title"]').getAttribute('content'), 'OωO 测试版');
        if (fs.existsSync(path.join(testSource, 'tools/pages/startup-bundles.enabled'))) {
            const assets = await preview.evaluate(() => Array.from(document.querySelectorAll('script[src], link[rel="stylesheet"]'))
                .map(tag => new URL(tag.src || tag.href).pathname)
                .filter(asset => asset.includes('/uvu-startup-')));
            assert.ok(assets.length > 0 && assets.every(asset => asset.startsWith('/OwO/test/')));
        }
        const isolated = await preview.evaluate(() => ({ ids: db.characters.map(c => c.id), local: localStorage.getItem('channel-probe'), session: sessionStorage.getItem('channel-probe'), dbName: dexieDB.name }));
        assert.deepEqual(isolated.ids, []); assert.equal(isolated.local, null); assert.equal(isolated.session, null); assert.equal(isolated.dbName, 'uvu-test:章鱼喷墨机DB_ee');
        await preview.evaluate(async () => { GuideSystem.cleanup(); db.characters = [{ id: 'test-only', realName: 'Test fixture', history: [] }]; await saveData(); localStorage.setItem('channel-probe', 'test'); });
        assert.equal(await stable.evaluate(() => localStorage.getItem('channel-probe')), 'stable');
        await preview.reload(); await ready(preview); assert.deepEqual(await preview.evaluate(() => db.characters.map(c => c.id)), ['test-only']);
        assert.deepEqual(await stable.evaluate(async () => (await dexieDB.characters.toArray()).map(c => c.id)), ['stable-only']);
        console.log('PASS full main/test apps start and persist independent IndexedDB, localStorage and sessionStorage');
        if (fs.existsSync(path.join(site, 'test/js/modules/cinema/storage.js'))) {
            const seedCinema = (page, id) => page.evaluate(async id => {
                const { openCinema, saveMovie } = await import('./js/modules/cinema/storage.js');
                const cinema = await openCinema();
                await saveMovie(cinema, { id, title: id, kind: 'direct', updatedAt: Date.now() });
                return cinema.name;
            }, id);
            const backupIds = page => page.evaluate(async () => {
                const { exportCinema } = await import('./js/modules/cinema/storage.js');
                return (await exportCinema({ existingOnly: true }))?.movies.map(movie => movie.id);
            });
            assert.equal(await seedCinema(stable, 'stable-movie'), 'OAO_CINEMA');
            assert.equal(await backupIds(preview), undefined, 'production database must not count as an existing preview database');
            assert.equal(await seedCinema(preview, 'preview-movie'), 'uvu-test:OAO_CINEMA');
            await preview.reload(); await ready(preview);
            assert.deepEqual(await backupIds(preview), ['preview-movie']);
            assert.deepEqual(await backupIds(stable), ['stable-movie']);
            console.log('PASS cinema database creation and existing-only backups are isolated');
        }
        await probe.goto(origin + '/storage-probe');
        await preview.evaluate(() => { window.storageEvents = []; window.addEventListener('storage', event => storageEvents.push({ key: event.key, value: event.newValue, ownStorage: event.storageArea === localStorage })); });
        await probe.evaluate(() => localStorage.setItem('production-event', 'stable'));
        await preview.waitForTimeout(150); assert.deepEqual(await preview.evaluate(() => storageEvents), []);
        await probe.evaluate(() => localStorage.setItem('uvu-test:test-event', 'test'));
        await preview.waitForFunction(() => storageEvents.length === 1);
        assert.deepEqual(await preview.evaluate(() => storageEvents[0]), { key: 'test-event', value: 'test', ownStorage: true });
        assert.ok(await preview.evaluate(() => Object.keys(localStorage).includes('test-event')));
        await preview.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
        assert.equal(await probe.evaluate(() => localStorage.getItem('channel-probe')), 'stable');
        assert.equal(await probe.evaluate(() => localStorage.getItem('production-event')), 'stable');
        assert.equal(await probe.evaluate(() => localStorage.getItem('uvu-test:channel-probe')), null);
        console.log('PASS test storage clear, enumeration and cross-tab events leave production keys intact');
        await preview.evaluate(() => { window.testChannel = new BroadcastChannel('channel-fixture'); window.channelMessages = []; testChannel.onmessage = event => channelMessages.push(event.data); });
        await probe.evaluate(() => { window.stableChannel = new BroadcastChannel('channel-fixture'); stableChannel.postMessage('production'); });
        await preview.waitForTimeout(150); assert.deepEqual(await preview.evaluate(() => channelMessages), []);
        await probe.evaluate(() => { window.namespacedChannel = new BroadcastChannel('uvu-test:channel-fixture'); namespacedChannel.postMessage('test'); });
        await preview.waitForFunction(() => channelMessages.length === 1); assert.deepEqual(await preview.evaluate(() => channelMessages), ['test']);
        await preview.evaluate(() => { navigator.locks.request('fixture-lock', () => new Promise(resolve => { window.releaseFixtureLock = resolve; })); });
        await preview.waitForFunction(() => typeof releaseFixtureLock === 'function');
        const locks = await probe.evaluate(async () => (await navigator.locks.query()).held.map(lock => lock.name)); assert.ok(locks.includes('uvu-test:fixture-lock')); assert.ok(!locks.includes('fixture-lock'));
        await preview.evaluate(() => releaseFixtureLock()); console.log('PASS test background channels and locks use their own namespace');
        assert.deepEqual(errors, []); await context.close(); console.log('PASS no uncaught errors in either full app');

        const offline = await browser.newContext({ viewport: { width: 390, height: 844 } });
        await offline.addInitScript(require('./helpers/seen_release.cjs'));
        await offline.addInitScript(() => {
            for (const prefix of ['', 'uvu-test:']) {
                localStorage.setItem(prefix + 'storage_persist_prompted', 'true');
            }
        });
        await offline.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
        const urls = [mainUrl, ...(fs.readFileSync(path.join(site, 'test/sw.js'), 'utf8').includes('const offlineRelease = {') ? [previewUrl] : [])];
        const pages = [];
        const failures = [];
        for (const url of urls) {
            const page = await offline.newPage();
            pages.push(page);
            page.on('pageerror', error => errors.push(error.message));
            page.on('dialog', dialog => dialog.dismiss());
            page.on('requestfailed', request => {
                if (request.url().startsWith(origin + '/')) failures.push(request.url() + ': ' + request.failure()?.errorText);
            });
            await page.goto(url); await ready(page);
            await page.waitForFunction(scope => navigator.serviceWorker.controller?.scriptURL === scope + 'sw.js', url);
            assert.equal(await page.evaluate(() => window.UvUOtomeAppLoaded), undefined, 'Otome stays lazy before going offline');
        }
        const cacheNames = await pages[0].evaluate(() => caches.keys());
        for (const url of urls) assert.equal(cacheNames.filter(name => name.startsWith('oao-offline:' + url + ':')).length, 1);
        const openOtome = async page => {
            await page.locator('#home-screen .app-icon[data-target="uvu-otome-screen"]').click();
            const screen = page.locator('#uvu-otome-screen');
            await screen.waitFor({ state: 'visible' });
            await page.waitForFunction(() => Boolean(document.querySelector('link[href*="otome_app.css"]')?.sheet));
            return screen;
        };
        const weakPage = pages[0];
        const shellAssets = await weakPage.evaluate(() => {
            const candidates = [...document.querySelectorAll('script[src], link[rel="stylesheet"]')];
            return ['script', 'link'].map(tag => {
                const element = candidates.find(node => node.localName === tag &&
                    new URL(node.src || node.href).origin === location.origin);
                const asset = new URL(element.src || element.href);
                return asset.pathname + asset.search;
            });
        });
        const shell = [new URL(mainUrl).pathname, ...shellAssets];
        for (const url of shell) stalled.set(url, false);
        const start = Date.now();
        try {
            await weakPage.reload({ timeout: 16000 });
            await ready(weakPage);
            const screen = await openOtome(weakPage);
            await screen.getByRole('button', { name: '打开作品 雨停以后' }).waitFor();
            assert.ok(Date.now() - start >= 3500);
            for (const url of shell) {
                assert.equal(stalled.get(url), true, 'network attempted: ' + url);
                assert.ok(aborted.has(url), 'stalled request aborted: ' + url);
            }
            console.log('PASS weak network falls back to cached HTML, JS and partial-response CSS and aborts all stalled fetches');
        } finally {
            stalled.clear();
        }
        for (const url of shell) serverErrors.set(url, false);
        try {
            const response = await weakPage.reload();
            assert.equal(response.status(), 200, 'cached navigation must replace the origin error');
            await ready(weakPage);
            const screen = await openOtome(weakPage);
            await screen.getByRole('button', { name: '打开作品 雨停以后' }).waitFor();
            for (const url of shell) assert.equal(serverErrors.get(url), true, 'origin 503 attempted: ' + url);
            console.log('PASS origin 503 falls back to the cached HTML, JS and CSS shell');
        } finally {
            serverErrors.clear();
        }
        await weakPage.reload();
        await ready(weakPage);
        await offline.setOffline(true);
        for (const [index, page] of pages.entries()) {
            if (await page.locator('#oao-offline-screen').count()) {
                assert.equal(await page.evaluate(() => !!OaoOffline.ui), false);
                await page.locator('#home-screen .app-icon[data-target="oao-offline-screen"]').click();
                const local = page.locator('#oao-offline-screen');
                await local.locator('#composerInput').waitFor();
                await page.waitForFunction(() => !!OaoOffline.ui.root.querySelector('link[rel="stylesheet"]').sheet);
                assert.equal(await page.evaluate(() => !!OaoOffline.portable),true);
                await page.evaluate(() => switchScreen('home-screen'));
                console.log('PASS first local story visit loads modules and styles without a network');
            }
            const screen = await openOtome(page);
            await screen.getByRole('button', { name: '打开作品 雨停以后' }).click();
            await screen.getByRole('button', { name: '开始新故事' }).click();
            await screen.locator('.uvu-otome-dialogue').waitFor({ state: 'visible' });
            await screen.locator('.uvu-otome-stage-art').evaluate(image => image.decode());
            const advance = screen.locator('.uvu-otome-dialogue-top .uvu-otome-continue');
            await advance.click();
            await advance.click();
            await page.waitForFunction(async () => await dexieDB.otomeSaves.count() > 0);
            await page.reload();
            try { await ready(page); }
            catch (error) {
                throw new Error(`Offline startup failed at ${page.url()}: ${JSON.stringify({ failures, errors })}`, { cause: error });
            }
            assert.equal(await page.evaluate(() => dexieDB.name), (index ? 'uvu-test:' : '') + '章鱼喷墨机DB_ee');
            await openOtome(page);
            await screen.getByRole('button', { name: '打开作品 雨停以后' }).click();
            await screen.getByRole('button', { name: '继续游戏' }).click();
            await screen.locator('.uvu-otome-dialogue').waitFor({ state: 'visible' });
        }
        assert.deepEqual(errors, []);
        // Simulate a second build in this temporary site. A waiting worker
        // must not take over a running game, mix lazy modules, or reload peers.
        await offline.setOffline(false);
        const current = 'a'.repeat(40) + ':' + 'a'.repeat(40), next = 'c'.repeat(40) + ':' + 'c'.repeat(40);
        const release = page => page.locator('meta[name="oao-release"]').getAttribute('content');
        assert.equal(await release(weakPage), current);
        const sibling = await offline.newPage();
        await sibling.goto(mainUrl);
        await ready(sibling);
        const oldScript = await weakPage.evaluate(() => fetch('js/modules/cinema/session.js').then(r => r.text()));
        for (const file of ['index.html', 'sw.js']) {
            const target = path.join(site, file);
            fs.writeFileSync(target, fs.readFileSync(target, 'utf8').replaceAll(current, next));
        }
        fs.appendFileSync(path.join(site, 'js/modules/cinema/session.js'), '\n// new cinema release');
        await weakPage.evaluate(async () => (await navigator.serviceWorker.ready).update());
        const notice = weakPage.locator('.oao-release-update');
        await notice.waitFor({state:'visible'});
        assert.equal(await release(weakPage), current);
        assert.equal(await weakPage.evaluate(() => fetch('js/modules/cinema/session.js').then(r => r.text())), oldScript);
        await notice.getByText('稍后').click();
        await weakPage.reload();
        await ready(weakPage);
        assert.equal(await release(weakPage), current);
        await notice.getByRole('button', {name:'刷新'}).click();
        await notice.getByText(/请先关闭其他/).waitFor();
        assert.equal(await release(sibling), current);
        await sibling.close();
        await Promise.all([weakPage.waitForEvent('load'), notice.getByRole('button', {name:'刷新'}).click()]);
        await ready(weakPage);
        assert.equal(await release(weakPage), next);
        assert.equal(await notice.count(), 0);
        assert.match(await weakPage.evaluate(() => fetch('js/modules/cinema/session.js').then(r => r.text())), /new cinema release/);
        const after = await weakPage.evaluate(() => caches.keys());
        assert.ok(!after.includes('oao-offline:' + mainUrl + ':' + current));
        assert.ok(after.includes('oao-offline:' + mainUrl + ':' + next));
        assert.deepEqual(errors, []);
        console.log('PASS release pinned until explicit refresh, other tabs protected, previous cache retired after activation');
        await offline.close();
        console.log('PASS offline first Otome launch, artwork and save recovery after a full reload');
    } finally { if (browser) await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); fs.rmSync(dir, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
