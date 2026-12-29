const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const runtime = require('./helpers/browser_runtime.cjs');

const root = path.resolve(__dirname, '..');
const libs = runtime.assetMap(fs.readFileSync(path.join(root, 'index.html'), 'utf8'));
const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://local');
    const file = path.resolve(root, '.' + (url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)));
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
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
        await context.addInitScript(require('./helpers/seen_release.cjs'));
        await context.addInitScript(() => {
            localStorage.setItem('storage_persist_prompted', 'true');
        });
        let mockCalls = 0;
        await context.route('**/*', route => {
            const url = route.request().url();
            if (url === `${base}/mock-ai`) {
                mockCalls += 1;
                const content = mockCalls === 1 ? JSON.stringify({ script: 'alert(1)' }) : JSON.stringify({});
                return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content } }] }) });
            }
            if (libs.has(url)) return route.fulfill({ path: libs.get(url), contentType: 'application/javascript' });
            if (url.startsWith(base) || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
            return route.abort();
        });

        const page = await context.newPage();
        page.on('pageerror', error => console.error('PAGE ERROR:', error.message));
        await page.goto(base, { waitUntil: 'domcontentloaded' });
        await page.locator('[data-id="app-otome"] .app-icon img').click();
        const screen = page.locator('#uvu-otome-screen');
        await screen.waitFor({ state: 'visible' });
        await screen.locator('.uvu-otome-quick-actions summary').click();
        await screen.getByRole('button', { name: '新建剧本', exact: true }).click();
        await screen.locator('.uvu-otome-workshop-steps button').nth(2).click();
        await screen.locator('.uvu-otome-ai-toggle input').check();
        await page.evaluate(apiRoot => {
            window.db.apiSettings = { url: `${apiRoot}/configured`, key: 'test-only', model: 'mock-model', provider: 'openai' };
            window.buildChatApiRequest = (_config, messages) => ({
                endpoint: `${apiRoot}/mock-ai`, headers: { 'content-type': 'application/json' }, requestBody: { messages }
            });
        }, base);

        const prompt = screen.getByLabel('① 设定与变量表 Prompt 模板');
        await prompt.fill('临时补充要求');
        await screen.getByRole('button', { name: '恢复默认模板' }).first().click();
        assert.equal(await prompt.inputValue(), await page.evaluate(() => window.UvUOtomeAI.stageTemplate('setting')));

        const generate = screen.locator('.uvu-otome-ai-stage-row').first().getByRole('button', { name: '生成候选' });
        await generate.click();
        await screen.locator('.uvu-otome-ai-status').getByText(/不支持的字段/).waitFor();
        assert.equal(await screen.getByRole('button', { name: '采纳当前提案' }).isVisible(), false, 'an invalid proposal cannot be accepted');

        await generate.click();
        await screen.locator('.uvu-otome-ai-status').getByText(/尚未写入作品/).waitFor();
        assert.equal(await mockCalls, 2, 'the two creator requests use only the explicit mock endpoint');
        await screen.getByRole('button', { name: '采纳当前提案' }).click();
        await screen.locator('.uvu-otome-ai-status').getByText('模型输出只会先显示为待审核提案。').waitFor();
        assert.equal(await screen.locator('.uvu-otome-ai-output').innerText(), '', 'accepted proposals are cleared from the review UI');
        assert.equal(await screen.locator('.uvu-otome-ai-accept').isVisible(), false, 'an accepted proposal cannot be applied again');
        assert.equal(await page.evaluate(() => window.dexieDB.otomeProjects.count()), 0, 'proposal review does not publish or persist the work without the separate save action');
        console.log('文游四步编剧入口、Prompt 恢复、AI 提案预校验与显式采纳浏览器检查通过');
        await context.close();
    } finally {
        await browser.close();
        server.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
