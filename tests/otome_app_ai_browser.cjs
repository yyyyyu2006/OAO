const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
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
    const base = `http://127.0.0.1:${server.address().port}`;
    const browser = await runtime.playwright().chromium.launch({ headless: true, executablePath: runtime.browserPath() });
    const fixture = path.join(os.tmpdir(), `uvu-otome-ai-${Date.now()}.json`);
    try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
        await context.addInitScript(require('./helpers/seen_release.cjs'));
        await context.addInitScript(() => { localStorage.setItem('storage_persist_prompted', 'true'); });
        let mockCalls = 0;
        const prompts = [];
        await context.route('**/*', route => {
            const url = route.request().url();
            if (url === `${base}/mock-ai`) {
                mockCalls += 1;
                prompts.push(route.request().postDataJSON().messages?.at(-1)?.content || '');
                return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content: JSON.stringify({
                    scene: { speakerId: 'lead', text: '她看着窗外的雨，终于说出那句迟疑已久的话。', choices: [
                        { id: 'trust', text: '认真回应', effects: { variables: { bond: 3 } } },
                        { id: 'pause', text: '给她一点时间', effects: {} }
                    ] },
                    mvu_patch: { variables: { bond: mockCalls === 1 ? 2 : 0 }, flagsAdd: ['met'], flagsRemove: [], itemsAdd: [], itemsRemove: [] }
                }) } }] }) });
            }
            if (libs.has(url)) return route.fulfill({ path: libs.get(url), contentType: 'application/javascript' });
            if (url.startsWith(base) || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
            return route.abort();
        });

        const project = {
            schema: 'uvuvn-1',
            metadata: { id: 'ai-browser-story', version: 1, title: 'AI 回合验收', author: '测试' },
            entryNode: 'start', variables: { bond: { type: 'number', initial: 0, min: 0, max: 20, label: '羁绊' } },
            flags: [{ id: 'met', label: '已见面' }], items: [], routeRules: [],
            characters: [{ id: 'lead', name: '主角', portraitId: 'cover' }],
            media: [{ id: 'cover', kind: 'image', src: 'assets/home/default-avatar.jpg' }],
            settings: { aiEnabled: true, aiMode: 'live', outline: '两人重新见面，谈论迟到的约定。', prompts: {} },
            nodes: [
                { id: 'start', type: 'dialogue', speakerId: 'lead', text: '雨声停了下来。', next: 'ai-beat' },
                { id: 'ai-beat', type: 'ai', goal: '续写一次短对话，只推进当前场景。', maxTurns: 3, next: 'end' },
                { id: 'end', type: 'ending', title: '回到约定', endingType: 'HE', text: '他们决定一起走回车站。' }
            ]
        };
        fs.writeFileSync(fixture, JSON.stringify(project));
        const page = await context.newPage();
        await page.goto(base, { waitUntil: 'domcontentloaded' });
        await page.locator('[data-id="app-otome"] .app-icon img').click();
        const screen = page.locator('#uvu-otome-screen');
        await screen.waitFor({ state: 'visible' });
        await screen.locator('input[type="file"][accept*="application/json"]').setInputFiles(fixture);
        await page.waitForTimeout(100);
        await screen.getByRole('button', { name: '打开作品 AI 回合验收' }).click();
        await screen.getByRole('button', { name: '开始新故事' }).click();
        await screen.getByRole('button', { name: '继续', exact: true }).click();
        await page.evaluate(apiRoot => {
            window.db.apiSettings = { url: `${apiRoot}/configured`, key: 'test-only', model: 'mock-model', provider: 'openai' };
            window.buildChatApiRequest = (_config, messages) => ({ endpoint: `${apiRoot}/mock-ai`, headers: { 'content-type': 'application/json' }, requestBody: { messages } });
        }, base);
        await screen.getByRole('button', { name: '开始 AI 演绎' }).click();
        await screen.getByText('她看着窗外的雨，终于说出那句迟疑已久的话。').waitFor();
        assert.equal(mockCalls, 1, 'an enabled AI node makes one separate mock-provider request');

        await screen.getByRole('button', { name: '存档', exact: true }).click();
        await screen.getByRole('button', { name: /存档 1/ }).click();
        await screen.getByRole('button', { name: '继续', exact: true }).click();
        await screen.getByRole('button', { name: '认真回应' }).click();
        await screen.getByText('她看着窗外的雨，终于说出那句迟疑已久的话。').waitFor();
        assert.equal(mockCalls, 2, 'choosing an option requests the next AI scene while the configured turn budget remains');
        assert.match(prompts[1], /认真回应/, 'the next AI turn receives the previous in-game choice');
        await screen.getByRole('button', { name: '继续', exact: true }).click();
        await screen.getByRole('button', { name: '认真回应' }).click();
        await screen.getByText('她看着窗外的雨，终于说出那句迟疑已久的话。').waitFor();
        assert.equal(mockCalls, 3, 'the configured third turn is generated');
        await screen.getByRole('button', { name: '继续', exact: true }).click();
        await screen.getByRole('button', { name: '认真回应' }).click();
        assert.match(await screen.innerText(), /回到约定/);
        await screen.getByRole('button', { name: '读档', exact: true }).click();
        await screen.getByRole('button', { name: /存档 1/ }).click();
        await screen.getByText('她看着窗外的雨，终于说出那句迟疑已久的话。').waitFor();
        await screen.getByRole('button', { name: '羁绊 2' }).waitFor();
        console.log('文游实时 AI mock 生成、白名单变量结算与存档读回浏览器检查通过');
        await context.close();
    } finally {
        if (fs.existsSync(fixture)) fs.unlinkSync(fixture);
        await browser.close();
        server.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
