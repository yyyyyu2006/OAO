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
        res.setHeader('Content-Type', ({ '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png' })[path.extname(file)] || 'application/octet-stream');
        res.end(data);
    });
});

(async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const browser = await runtime.playwright().chromium.launch({ headless: true, executablePath: runtime.browserPath() });
    try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
        await context.addInitScript(require('./helpers/seen_release.cjs'));
        await context.addInitScript(() => { localStorage.setItem('storage_persist_prompted', 'true'); });
        await context.route('**/*', route => {
            const url = route.request().url();
            if (libs.has(url)) return route.fulfill({ path: libs.get(url), contentType: 'application/javascript' });
            if (url.startsWith(base) || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
            return route.abort();
        });
        const page = await context.newPage();
        await page.goto(base, { waitUntil: 'domcontentloaded' });
        await page.locator('[data-id="app-otome"] .app-icon img').click();
        const screen = page.locator('#uvu-otome-screen');
        await screen.waitFor({ state: 'visible' });
        await screen.locator('.uvu-otome-book').first().click();
        await screen.getByRole('button', { name: '开始新故事' }).click();

        const line = screen.locator('.uvu-otome-dialogue-text');
        const expectedText = '雨停在傍晚，车站的钟慢慢走向六点。你在长椅旁发现一张被雨水打湿的车票。';
        await page.waitForTimeout(80);
        const partialLength = (await line.innerText()).length;
        assert.ok(partialLength < expectedText.length, 'text starts as a typewriter reveal');

        await screen.getByRole('button', { name: '继续', exact: true }).click();
        assert.equal(await line.innerText(), expectedText, 'the first click reveals the full line');
        await screen.getByRole('button', { name: '继续', exact: true }).click();
        await page.waitForTimeout(30);
        assert.equal(await screen.locator('.uvu-otome-dialogue-label').innerText(), '沈砚', 'the next click advances the story');

        await screen.getByRole('button', { name: '播放设置' }).click();
        await screen.locator('.uvu-otome-sheet').getByLabel('直接显示全文').check();
        await page.keyboard.press('Escape');
        assert.equal(await screen.locator('.uvu-otome-dialogue-text').innerText(), '「是我的票。谢谢你，差一点就赶不上了。」他接过车票，抬眼看向你。');
        await screen.locator('.uvu-otome-stage').dispatchEvent('dblclick');
        assert.equal(await screen.locator('.uvu-otome-stage.is-ui-hidden').count(),1);
        await page.keyboard.press('Escape');
        assert.equal(await screen.locator('.uvu-otome-stage.is-ui-hidden').count(),0);
        await context.close();
        console.log('文游打字机、点按补全文本、推进与直出设置浏览器检查通过');
    } finally {
        await browser.close();
        server.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
