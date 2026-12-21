const assert = require('node:assert/strict');
const { fullApp } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    let releaseFontStyles;
    const fontStylesGate = new Promise(resolve => { releaseFontStyles = resolve; });
    try {
        const { page } = await app.page();
        const cacheKeys = await page.evaluate(() => Object.fromEntries(['utils', 'db', 'ui', 'main'].map(name => {
            const script = [...document.scripts].find(item => new URL(item.src).pathname.endsWith(`/js/${name}.js`));
            return [name, new URL(script.src).searchParams.get('v')];
        })));
        for (const [name, value] of Object.entries(cacheKeys)) {
            assert.ok(value?.trim(), `${name}.js has a startup cache key`);
        }
        const mainPreload = await page.locator('link[rel="preload"][as="script"][href*="js/main.js"]').getAttribute('href');
        assert.equal(new URL(mainPreload, page.url()).searchParams.get('v'), cacheKeys.main, 'the main script and preload use the same cache key');
        const mainRequests = [];
        const onDemandRequests = [];
        page.on('request', request => {
            const path = new URL(request.url()).pathname;
            if (path.endsWith('/js/main.js')) mainRequests.push(request.url());
            if (/\/(?:reader_(?:parser|html|bookshelf|view)\.js|(?:reader|couple_space)\.css)$/.test(path)) onDemandRequests.push(path);
        });
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Network.enable');
        await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
        let fontStylesRequested = false;
        const fontStyles = page.locator('link[rel="stylesheet"][href*="family=Poppins"]');
        await page.route('https://fonts.googleapis.com/css2?*', async route => {
            fontStylesRequested = true;
            await fontStylesGate;
            await route.fulfill({ contentType: 'text/css', body: ':root { --startup-test-font-css: applied; }' });
        });
        await page.goto(new URL('/?uvu-startup-diagnostics=1', app.origin).href, { waitUntil: 'domcontentloaded', timeout: 15000 });
        await page.waitForFunction(() => Boolean(window.__UvUStartupDiagnosticsReport), null, { timeout: 15000 });
        await page.locator('#home-screen.active [data-target="reader-bookshelf-screen"]').waitFor({ state: 'visible' });
        assert.equal(await fontStyles.getAttribute('media'), 'print', 'home is usable while the font stylesheet is pending');
        assert.equal(fontStylesRequested, true);
        releaseFontStyles();
        await page.waitForFunction(() =>
            getComputedStyle(document.documentElement).getPropertyValue('--startup-test-font-css').trim() === 'applied');
        assert.equal(await fontStyles.getAttribute('media'), 'all', 'the font stylesheet applies after download');
        assert.equal(mainRequests.length, 1, 'the preload and page script should share one main.js request');
        assert.deepEqual(onDemandRequests, [], 'reader and couple space assets are requested only when opened');
        const report = await page.evaluate(() => window.__UvUStartupDiagnosticsReport);
        const names = report.phases.map(item => item.name);
        for (const name of ['data.indexeddb-read', 'data.baseline-stored-stamps', 'data.baseline-local-stamps', 'data.normalize-migrate', 'startup.load-fonts', 'module.setupHomeScreen', 'module.setupChatRoom', 'module.setupShopSystem', 'data.workshop-settings']) {
            assert.ok(names.includes(name), `missing startup phase ${name}`);
        }
        assert.equal(report.enabled, true);
        console.log('STARTUP_PHASES ' + JSON.stringify(report.phases.map(item => ({
            name: item.name,
            status: item.status,
            duration: Number.isFinite(item.duration) ? Math.round(item.duration * 100) / 100 : null
        }))));
        console.log('PASS startup diagnostics is opt-in and reports data, font, home and module phases');
    } finally {
        releaseFontStyles();
        await app.close();
    }
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});

