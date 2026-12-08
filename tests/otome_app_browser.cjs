const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const runtime = require('./helpers/browser_runtime.cjs');
const root = path.resolve(__dirname, '..');
const libs = runtime.assetMap(fs.readFileSync(path.join(root, 'index.html'), 'utf8'));
const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://local');
    const file = path.resolve(root, '.' + (url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)));
    if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
    fs.readFile(file, (error, data) => {
        if (error) return res.writeHead(404).end();
        res.setHeader('Content-Type', ({ '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' })[path.extname(file)] || 'application/octet-stream');
        res.end(data);
    });
});
(async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;
    const browser = await runtime.playwright().chromium.launch({ headless: true, executablePath: runtime.browserPath() });
    try {
        for (const width of [360, 390]) {
            const context = await browser.newContext({ viewport: { width, height: 844 }, serviceWorkers: 'block' });
            await context.addInitScript(() => { localStorage.setItem('lastSeenVersion', '1.8.9'); localStorage.setItem('storage_persist_prompted', 'true'); });
            await context.route('**/*', route => {
                const url = route.request().url();
                if (libs.has(url)) return route.fulfill({ path: libs.get(url), contentType: 'application/javascript' });
                if (url.startsWith(base) || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
                return route.abort();
            });
            const page = await context.newPage();
            await page.goto(base, { waitUntil: 'domcontentloaded' });
            const entry = page.locator('[data-id="app-otome"] .app-icon');
            await entry.waitFor(); await entry.click();
            const screen = page.locator('#uvu-otome-screen'); await screen.waitFor({ state: 'visible' });
            assert.equal(await screen.evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(255, 255, 255)');
            await screen.getByRole('button', { name: /雨停以后/ }).click();
            await page.waitForTimeout(800);
            await screen.getByRole('button', { name: '开始新故事' }).click();
            await page.waitForTimeout(800);
            await screen.getByRole('button', { name: '继续', exact: true }).click();
            await page.waitForTimeout(800);
            await screen.getByRole('button', { name: '继续', exact: true }).click();
            await page.waitForTimeout(800);
            await screen.getByRole('button', { name: '问他是否愿意一起去书店' }).click();
            await page.waitForTimeout(800);
            assert.match(await screen.innerText(), /好感 5/);
            await screen.locator('.uvu-otome-tools button').nth(1).click();
            await page.waitForTimeout(800);
            await screen.getByRole('button', { name: /存档 1/ }).waitFor();
            await page.waitForTimeout(800);
            await screen.getByRole('button', { name: /存档 1/ }).click();
            await page.waitForTimeout(800);
            await screen.getByRole('button', { name: '回退' }).click();
            await page.waitForTimeout(800);
            assert.match(await screen.innerText(), /好感 0/);
            await screen.locator('.uvu-otome-tools button').nth(2).click();
            await page.waitForTimeout(800);
            await screen.getByRole('button', { name: /存档 1/ }).waitFor();
            await page.waitForTimeout(800);
            await screen.getByRole('button', { name: /存档 1/ }).click();
            await page.waitForTimeout(800);
            assert.match(await screen.innerText(), /好感 5/);
            await screen.getByRole('button', { name: '继续', exact: true }).click();
            await page.waitForTimeout(800);
            assert.match(await screen.innerText(), /结局 · 雨停以后/);
            assert.equal(await screen.evaluate(node => node.scrollWidth <= node.clientWidth), true);
            await screen.getByRole('button', { name: '返回作品' }).click();
            await screen.locator('.uvu-otome-header button').click();
            await page.waitForTimeout(800);
            await screen.locator('.uvu-otome-header button').click();
            await page.waitForTimeout(800);
            await page.locator('.app-icon[data-target="uvu-game-hub-screen"]').click();
            await page.locator('#uvu-game-hub-screen [data-game-target="uvu-otome-screen"]').click();
            assert.equal(await screen.isVisible(), true, 'the game hall also opens the separate Otome app');
            await context.close();
        }
        console.log('文游书架、选择、存读档和回退浏览器检查通过');
    } finally { await browser.close(); server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
