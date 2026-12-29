const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const runtime = require('./helpers/browser_runtime.cjs');

const root = path.resolve(__dirname, '..');
const libs = runtime.assetMap(fs.readFileSync(path.join(root, 'index.html'), 'utf8'));
const server = require('node:http').createServer((request, response) => {
    const url = new URL(request.url, 'http://local');
    const relativePath = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
    const file = path.resolve(root, '.' + relativePath);
    if (!file.startsWith(root + path.sep)) return response.writeHead(403).end();
    fs.readFile(file, (error, data) => {
        if (error) return response.writeHead(404).end();
        response.setHeader('Content-Type', ({ '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' })[path.extname(file)] || 'application/octet-stream');
        response.end(data);
    });
});

(async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const browser = await runtime.playwright().chromium.launch({ headless: true, executablePath: runtime.browserPath() });
    try {
        const context = await browser.newContext({ serviceWorkers: 'block' });
        await context.addInitScript(require('./helpers/seen_release.cjs'));
        await context.addInitScript(() => {
            localStorage.setItem('storage_persist_prompted', 'true');
        });
        const stylesheet = '/css/modules/otome_app.css';
        let styleRequests = 0;
        let releaseStyles;
        const stylesReady = new Promise(resolve => { releaseStyles = resolve; });
        await context.route('**/*', async route => {
            const url = route.request().url();
            if (url.startsWith(base) && new URL(url).pathname === stylesheet) {
                if (++styleRequests === 1) return route.abort();
                await stylesReady;
            }
            if (libs.has(url)) return route.fulfill({ path: libs.get(url), contentType: 'application/javascript' });
            if (url.startsWith(base) || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
            return route.abort();
        });
        const page = await context.newPage();
        await page.goto(base, { waitUntil: 'domcontentloaded' });
        const entry = page.locator('#home-screen .app-icon[data-target="uvu-otome-screen"]');
        await entry.waitFor();
        assert.equal(styleRequests, 0, 'Otome CSS stays out of home startup');
        await entry.click();
        await page.getByText('文游暂时无法载入，请检查网络后重试').waitFor();
        assert.equal(await page.locator('#uvu-otome-screen').evaluate(node => node.classList.contains('active')), false, 'a failed load leaves the current screen in place');

        const retry = page.waitForRequest(request => new URL(request.url()).pathname === stylesheet);
        await entry.click();
        await retry;
        assert.equal(await page.locator('#uvu-otome-screen').evaluate(node => node.classList.contains('active')), false, 'a pending stylesheet keeps the screen hidden');
        await page.evaluate(() => switchScreen('home-screen'));
        releaseStyles();
        await page.waitForFunction(() => window.UvUOtomeAppLoaded === true);
        assert.equal(await page.locator('#uvu-otome-screen').evaluate(node => node.classList.contains('active')), false, 'a late load does not interrupt navigation away');

        await entry.click();
        assert.equal(await page.locator('#uvu-otome-screen').evaluate(node => node.classList.contains('active')), true, 'the loaded app opens on retry');
        assert.equal(await page.locator('script[src*="otome_app.js"]').count(), 1, 'retry loads the script only once');
        assert.equal(await page.locator('link[href*="otome_app.css"]').evaluate(link => Boolean(link.sheet)), true);
        assert.equal(styleRequests, 2, 'a successful stylesheet is reused when opening again');
        await context.close();
        console.log('文游延迟加载失败重试与离开页面竞态检查通过');
    } finally {
        await browser.close();
        server.close();
    }
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
