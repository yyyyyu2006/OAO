const assert = require('node:assert/strict');
const { fullApp } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    try {
        const { page } = await app.page();
        const cacheKeys = await page.evaluate(() => Object.fromEntries(['utils', 'db', 'ui', 'main'].map(name => {
            const script = [...document.scripts].find(item => new URL(item.src).pathname.endsWith(`/js/${name}.js`));
            return [name, new URL(script.src).searchParams.get('v')];
        })));
        const expectedCacheKeys = {
            utils: '20261215-startup-diagnostics',
            db: '20261215-startup-stamp-reuse',
            ui: '20261215-startup-diagnostics',
            main: '20261215-startup-diagnostics'
        };
        for (const [name, value] of Object.entries(cacheKeys)) {
            assert.equal(value, expectedCacheKeys[name], `${name}.js should use its current startup cache key`);
        }
        await page.goto(new URL('/?uvu-startup-diagnostics=1', app.origin).href, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => Boolean(window.__UvUStartupDiagnosticsReport), null, { timeout: 60000 });
        const report = await page.evaluate(() => window.__UvUStartupDiagnosticsReport);
        const names = report.phases.map(item => item.name);
        for (const name of ['data.indexeddb-read', 'data.baseline-stored-stamps', 'data.baseline-local-stamps', 'data.normalize-migrate', 'startup.load-fonts', 'module.setupHomeScreen', 'module.setupChatRoom', 'module.setupShopSystem']) {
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
        await app.close();
    }
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});

