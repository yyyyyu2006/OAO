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
    const fixture = path.join(os.tmpdir(), `uvu-otome-import-${Date.now()}.json`);
    const screenshots = process.env.UVU_OTOME_SCREENSHOTS;
    if (screenshots) fs.mkdirSync(screenshots, { recursive: true });
    try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
        await context.addInitScript(require('./helpers/seen_release.cjs'));
        await context.addInitScript(() => { localStorage.setItem('storage_persist_prompted', 'true'); });
        await context.route('**/*', route => {
            const url = route.request().url();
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

        await screen.getByRole('button', { name: '画廊', exact: true }).click();
        assert.equal(await screen.locator('.uvu-otome-gallery').count(), 1, 'the bookshelf gallery entry opens the collection view');
        await screen.getByRole('button', { name: '返回', exact: true }).click();
        await screen.locator('.uvu-otome-detail-top').getByRole('button', { name: '返回书架' }).click();

        await screen.locator('.uvu-otome-quick-actions summary').click();
        await screen.getByRole('button', { name: '新建剧本', exact: true }).click();
        await screen.locator('.uvu-otome-workshop-body input[type="file"]').first().setInputFiles(path.join(root, 'assets/home/default-avatar.jpg'));
        await page.waitForTimeout(250);
        await screen.getByLabel('剧情资源类型').selectOption('bgm');
        await screen.locator('.uvu-otome-workshop-body input[type="file"]').nth(1).setInputFiles({
            name: 'sample-bgm.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('ID3 sample audio fixture')
        });
        await page.waitForTimeout(150);
        await screen.getByRole('button', { name: '添加角色' }).click();
        await screen.locator('.uvu-otome-node-editor summary').first().click();
        await screen.getByLabel('角色名').fill('林沐');
        await screen.getByLabel('默认立绘').selectOption('creator-cover');
        await screen.getByRole('button', { name: '添加数值属性' }).click();
        await screen.getByLabel('variable_1 显示名称').fill('信任');
        await screen.getByRole('button', { name: '添加剧情标记' }).click();
        await screen.getByLabel(/flag_.* 名称/).fill('找到线索');
        await screen.getByRole('button', { name: '添加物品' }).click();
        await screen.getByLabel(/item_.* 名称/).fill('旧车票');
        await screen.locator('.uvu-otome-workshop-steps button').nth(1).click();
        await screen.locator('.uvu-otome-node-editor summary').first().click();
        await screen.locator('select[aria-label="说话角色"]').selectOption({ label: '林沐' });
        await screen.getByLabel('背景音乐').first().selectOption({ label: 'sample-bgm.mp3' });
        await screen.getByRole('button', { name: '添加选项' }).click();
        const choiceEditor = screen.locator('.uvu-otome-node-editor').nth(1);
        const choiceNodeId = (await choiceEditor.locator('summary').first().innerText()).split(' · ')[0];
        await screen.locator('.uvu-otome-node-editor summary').first().click();
        await screen.locator('select[aria-label="下一个节点"]').first().selectOption(choiceNodeId);
        await choiceEditor.locator('summary').first().click();
        const firstChoice = choiceEditor.locator('.uvu-otome-editor-option').first();
        await firstChoice.locator('select[aria-label="选项解锁条件 条件类型"]').selectOption('compare');
        await firstChoice.locator('select[aria-label="选项解锁条件 比较变量"]').selectOption('vars.variable_1');
        await firstChoice.locator('input[aria-label="选项解锁条件 比较值"]').fill('0');
        await firstChoice.locator('.uvu-otome-editor-effects summary').click();
        await firstChoice.locator('input[aria-label="选择此项 信任 增量"]').fill('2');
        await firstChoice.locator('select[aria-label="选择此项 找到线索 变化"]').selectOption('add');
        await firstChoice.locator('input[aria-label="选择此项 旧车票 数量变化"]').fill('1');
        await screen.locator('.uvu-otome-workshop-steps button').nth(3).click();
        await page.waitForTimeout(100);
        assert.equal(await screen.locator('.uvu-otome-validation-ok').count(), 1, 'the list editor stores valid character, variable, conditional choice, and effect data');
        await screen.getByRole('button', { name: '保存草稿' }).click();
        await page.waitForTimeout(100);
        await screen.locator('.uvu-otome-workshop-toolbar').getByRole('button', { name: '返回' }).click();
        await screen.locator('.uvu-otome-quick-actions summary').click();
        await screen.getByRole('button', { name: '我的草稿', exact: true }).click();
        if (screenshots) await screen.screenshot({ path: path.join(screenshots, 'draft-list.png') });
        await screen.getByRole('button', { name: /继续编辑草稿 未命名作品/ }).click();
        assert.equal(await screen.locator('.uvu-otome-workshop').count(), 1, 'a saved unpublished draft can be reopened for editing');
        await screen.locator('.uvu-otome-workshop-steps button').nth(3).click();
        await screen.getByRole('button', { name: '从入口试玩' }).click();
        const previewArt = await screen.locator('.uvu-otome-stage-art').getAttribute('src');
        assert.match(previewArt, /^data:image\/webp;base64,/);
        assert.ok(previewArt.length < 2 * 1024 * 1024, 'creator artwork is compressed before it enters a project package');
        await screen.locator('.uvu-otome-tools').getByRole('button', { name: '播放设置' }).click();
        assert.equal(await screen.getByRole('button', { name: '播放背景音乐' }).isDisabled(), false, 'the current node exposes its selected BGM for manual playback');
        assert.equal(await screen.getByLabel('背景音乐音量').count(), 1, 'BGM volume is adjustable without enabling the default-off audio behavior');
        await screen.locator('.uvu-otome-sheet').getByRole('button', { name: '返回剧情' }).click();
        await screen.getByRole('button', { name: '继续', exact: true }).click();
        await page.waitForTimeout(100);
        const previewSaves = await page.evaluate(() => window.dexieDB.otomeSaves.count());
        assert.equal(previewSaves, 0, 'workshop preview does not write automatic saves');
        await screen.locator('.uvu-otome-choice').first().click();
        await screen.locator('.uvu-otome-game-hud-actions').getByRole('button', { name: /信任/ }).click();
        assert.match(await screen.locator('.uvu-otome-sheet-body').innerText(), /信任 2/);
        assert.match(await screen.locator('.uvu-otome-sheet-body').innerText(), /旧车票 × 1/);
        await screen.locator('.uvu-otome-sheet').getByRole('button', { name: '关闭' }).click();

        await screen.getByRole('button', { name: '返回作品' }).click();
        await screen.locator('.uvu-otome-detail-top').getByRole('button', { name: '返回书架' }).click();
        await screen.locator('.uvu-otome-quick-actions summary').click();
        await screen.getByRole('button', { name: '创作者工坊', exact: true }).click();
        await screen.locator('.uvu-otome-workshop-steps button').nth(3).click();
        assert.equal(await screen.locator('.uvu-otome-validation-ok').count(), 1, 'the starter project passes the studio graph validation');
        await screen.getByRole('button', { name: '发布到本地书架' }).click();
        await page.waitForTimeout(100);
        assert.equal(await screen.locator('.uvu-otome-book').count(), 2, 'publishing adds the new local work to the shelf');

        const imported = {
            schema: 'uvuvn-1',
            metadata: { id: 'browser-import', version: 1, title: '导入验收', author: '测试', tags: ['悬疑'] },
            entryNode: 'start', variables: {}, flags: [], items: [], routeRules: [],
            nodes: [
                { id: 'start', type: 'dialogue', speakerId: '', text: '导入的剧情。', next: 'ending' },
                { id: 'ending', type: 'ending', title: '完成', text: '结束。', endingType: 'BE' }
            ], media: []
        };
        fs.writeFileSync(fixture, JSON.stringify(imported));
        const fileInput = screen.locator('input[type="file"][accept*="application/json"]');
        await fileInput.setInputFiles(fixture);
        await page.waitForTimeout(200);
        assert.ok((await screen.locator('.uvu-otome-book').allTextContents()).some(text => text.includes('导入验收')), 'a valid JSON package becomes a local shelf item');
        console.log('文游画廊、工坊试玩隔离、作品发布和剧本包导入浏览器检查通过');
        await context.close();
    } finally {
        if (fs.existsSync(fixture)) fs.unlinkSync(fixture);
        await browser.close();
        server.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
