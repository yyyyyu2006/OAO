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
    const screenshots = process.env.UVU_OTOME_SCREENSHOTS;
    if (screenshots) fs.mkdirSync(screenshots, { recursive: true });
    try {
        for (const [width, height] of [[360, 800], [390, 844], [844, 390], [1280, 800]]) {
            const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block', reducedMotion: 'reduce' });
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
            assert.equal(await entry.locator('img').getAttribute('src'), 'assets/icons/otome.png');
            await entry.locator('img').evaluate(node => node.decode());
            assert.equal(await entry.locator('img').evaluate(node => node.naturalWidth === node.naturalHeight), true, 'the otome app icon uses a square image');
            await entry.waitFor(); await entry.click();
            const screen = page.locator('#uvu-otome-screen'); await screen.waitFor({ state: 'visible' });
            assert.equal(await screen.evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(9, 9, 11)', 'the app uses the dark monochrome treatment from the supplied draft');
            assert.equal(await screen.locator('.uvu-otome-search').isVisible(), true, 'the bookshelf search remains available in the draft layout');
            assert.equal(await screen.locator('.uvu-otome-book').evaluate(node => getComputedStyle(node, '::after').backgroundImage.includes('linear-gradient')), true, 'the book cover keeps readable text over its image');
            assert.match(await screen.locator('.uvu-otome-cover').getAttribute('src'), /assets\/home\/default-avatar\.jpg/);
            assert.equal(await screen.locator('.uvu-otome-cover').evaluate(image => image.complete && image.naturalWidth > 0), true, 'the draft character artwork loads as the bookshelf cover');
            assert.equal(await screen.locator('.uvu-otome-plaza-top').evaluate(node => getComputedStyle(node).gridTemplateColumns.split(' ').length), 3, 'the shelf toolbar keeps the back, search, and import controls on one row');
            assert.equal(await screen.locator('.uvu-otome-featured-cover').evaluate(image => image.complete && image.naturalWidth > 0), true, 'the featured banner uses the same local artwork without an external request');
            assert.ok(await screen.locator('.uvu-otome-book').evaluate(node => node.clientHeight / node.clientWidth > 1.2), 'the bookshelf entry uses a portrait poster shape');
            assert.equal(await screen.locator('.uvu-otome-bottom-nav button').count(), 4);
            assert.equal(await screen.locator('.uvu-otome-bottom-nav [aria-current="page"]').evaluate(node => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)');
            await screen.locator('.uvu-otome-search').fill('不存在的作品');
            assert.equal(await screen.locator('.uvu-otome-book').isVisible(), false, 'bookshelf search filters its work card');
            await screen.locator('.uvu-otome-search').fill('');
            await screen.getByRole('button', { name: '悬疑', exact: true }).click();
            assert.equal(await screen.locator('.uvu-otome-book').isVisible(), false, 'the genre chips filter the work card');
            await page.waitForTimeout(800);
            await screen.getByRole('button', { name: '全部', exact: true }).click();
            await page.waitForTimeout(800);
            await screen.getByRole('button', { name: '打开推荐作品 雨停以后' }).click();
            assert.equal(await screen.locator('.uvu-otome-detail-stage').isVisible(), true, 'the featured story opens the existing detail view');
            await screen.locator('.uvu-otome-detail-top').getByRole('button', { name: '返回书架' }).click();
            await screen.locator('.uvu-otome-search').blur();
            if (screenshots) await screen.screenshot({ path: path.join(screenshots, `shelf-${width}.png`) });
            await screen.getByRole('button', { name: /打开作品 雨停以后/ }).click();
            await page.waitForTimeout(800);
            assert.equal(await screen.locator('.uvu-otome-detail-cover').evaluate(node => getComputedStyle(node).position), 'absolute', 'the detail cover fills the page as a background image');
            assert.equal(await screen.locator('.uvu-otome-actions').evaluate(node => getComputedStyle(node).gridTemplateColumns.split(' ').length), 3);
            await screen.getByRole('button', { name: '读取存档' }).click();
            assert.equal(await screen.getByRole('dialog', { name: '读取存档' }).isVisible(), true, 'reading saves from the detail page works before a run is active');
            await screen.getByRole('button', { name: '取消' }).click();
            if (screenshots) await screen.screenshot({ path: path.join(screenshots, `detail-${width}.png`) });
            await screen.getByRole('button', { name: '开始新故事' }).click();
            await page.waitForTimeout(800);
            assert.equal(await screen.locator('.uvu-otome-stage-art').evaluate(image => image.complete && image.naturalWidth > 0), true, 'the story character image fills the stage');
            assert.equal(await screen.locator('.uvu-otome-dialogue').evaluate(node => getComputedStyle(node).backdropFilter !== 'none'), true, 'the dialogue panel uses the glass treatment from the draft');
            assert.equal(await screen.locator('.uvu-otome-tools button').count(), 9, 'the stage keeps the draft tools and adds explicit rollback and redo controls');
            for (const label of ['回看', '自动', '快进', '存档', '读档', '回退', '重做', '隐藏', '外观']) {
                assert.equal(await screen.getByRole('button', { name: label, exact: true }).count(), 1, `the stage exposes ${label}`);
            }
            assert.equal(await screen.locator('.uvu-otome-tools').evaluate(node => getComputedStyle(node).backgroundColor), 'rgba(12, 12, 15, 0.55)', 'the controls share a single glass bar');
            assert.equal(await screen.locator('.uvu-otome-tools button:last-child').evaluate(node => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)');
            const speaker = await screen.locator('.uvu-otome-dialogue-label').boundingBox();
            const next = await screen.locator('.uvu-otome-dialogue-top .uvu-otome-continue').boundingBox();
            assert.ok(speaker.x + speaker.width < next.x && Math.abs(speaker.y + speaker.height / 2 - next.y - next.height / 2) < 1, 'speaker and advance control flank the dialogue header');
            assert.equal(await screen.evaluate(node => node.scrollWidth <= node.clientWidth), true, 'the stage has no horizontal overflow');
            if (screenshots) await screen.screenshot({ path: path.join(screenshots, `stage-${width}.png`) });
            if (width === 390) {
                await screen.getByRole('button', { name: '外观' }).click();
                const appearance = screen.getByRole('dialog', { name: '舞台外观' });
                await appearance.getByRole('slider').fill('70');
                assert.equal(await screen.locator('.uvu-otome-dialogue').evaluate(node => getComputedStyle(node).backgroundColor), 'rgba(12, 12, 15, 0.7)');
                await appearance.getByRole('checkbox').check();
                assert.equal(await screen.locator('.uvu-otome-stage.is-reading').count(), 1);
                await screen.locator('.uvu-otome-stage-art').evaluate(image => image.decode());
                assert.match(await screen.locator('.uvu-otome-stage-art').getAttribute('src'), /assets\/home\/default-avatar\.jpg$/);
                await appearance.getByRole('button', { name: '返回剧情' }).click();
                await screen.locator('.uvu-otome-sheet').waitFor({ state: 'detached' });
                await page.waitForTimeout(800);
                await screen.getByRole('button', { name: '隐藏' }).click();
                assert.equal(await screen.locator('.uvu-otome-stage.is-ui-hidden').count(), 1);
                await screen.locator('.uvu-otome-stage').press('Enter');
                await screen.locator('.uvu-otome-stage.is-ui-hidden').waitFor({ state: 'detached' });
                await page.waitForTimeout(800);
                await screen.getByRole('button', { name: '自动', exact: true }).click();
                assert.equal(await screen.getByRole('button', { name: '自动', exact: true }).getAttribute('aria-pressed'), 'true');
                await screen.getByRole('button', { name: '问他是否愿意一起去书店' }).waitFor();
                await screen.getByRole('button', { name: '回退' }).click();
                await page.waitForTimeout(800);
                await screen.getByRole('button', { name: '回退' }).click();
                await page.waitForTimeout(800);
                await screen.getByRole('button', { name: '重做' }).click();
                await page.waitForTimeout(800);
                assert.match(await screen.innerText(), /是我的票/);
                await screen.getByRole('button', { name: '重做' }).click();
                await page.waitForTimeout(800);
                await screen.getByRole('button', { name: '问他是否愿意一起去书店' }).waitFor();
                await screen.getByRole('button', { name: '回退' }).click();
                await page.waitForTimeout(800);
                await screen.getByRole('button', { name: '快进', exact: true }).click();
                await screen.getByRole('button', { name: '问他是否愿意一起去书店' }).waitFor();
            } else {
                await screen.locator('.uvu-otome-dialogue-text').click();
                await page.waitForTimeout(800);
                await screen.getByRole('button', { name: '继续', exact: true }).click();
            }
            await page.waitForTimeout(800);
            if (screenshots) await screen.screenshot({ path: path.join(screenshots, `choice-${width}.png`) });
            await screen.getByRole('button', { name: '问他是否愿意一起去书店' }).click();
            await page.waitForTimeout(800);
            assert.match(await screen.innerText(), /好感 5/);
            await screen.getByRole('button', { name: '存档', exact: true }).click();
            assert.equal(await screen.getByRole('dialog', { name: '保存进度' }).isVisible(), true);
            await screen.getByRole('button', { name: /存档 6/ }).waitFor();
            assert.equal(await screen.locator('.uvu-otome-slot').count(), 6);
            await page.waitForTimeout(800);
            await screen.getByRole('button', { name: /存档 6/ }).click();
            await page.waitForTimeout(800);
            await screen.getByRole('button', { name: '回退' }).click();
            await page.waitForTimeout(800);
            assert.match(await screen.innerText(), /好感 0/);
            await screen.getByRole('button', { name: '读档', exact: true }).click();
            assert.equal(await screen.getByRole('dialog', { name: '读取存档' }).isVisible(), true);
            await screen.getByRole('button', { name: /存档 6/ }).waitFor();
            await page.waitForTimeout(800);
            await screen.getByRole('button', { name: /存档 6/ }).click();
            await page.waitForTimeout(800);
            assert.match(await screen.innerText(), /好感 5/);
            await screen.getByRole('button', { name: '继续', exact: true }).click();
            await page.waitForTimeout(800);
            if (await screen.getByRole('button', { name: '继续', exact: true }).count()) {
                assert.match(await screen.innerText(), /回忆 · 车站初遇/);
                await screen.getByRole('button', { name: '继续', exact: true }).click();
                await page.waitForTimeout(800);
            }
            assert.match(await screen.innerText(), /结局 · 雨停以后/);
            assert.equal(await screen.evaluate(node => node.scrollWidth <= node.clientWidth), true);
            await screen.locator('.uvu-otome-dialogue').getByRole('button', { name: '返回作品' }).click();
            await screen.locator('.uvu-otome-detail-top').getByRole('button', { name: '返回书架' }).click();
            if (width === 390) {
                await screen.getByRole('button', { name: '游玩', exact: true }).click();
                await screen.getByRole('button', { name: '返回作品' }).waitFor();
                await page.waitForTimeout(800);
                await screen.getByRole('button', { name: '返回作品' }).click();
                await page.waitForTimeout(800);
                await screen.locator('.uvu-otome-detail-top').getByRole('button', { name: '返回书架' }).click();
            }
            await page.waitForTimeout(800);
            await screen.locator('.uvu-otome-plaza-top').getByRole('button', { name: '返回手机' }).click();
            await page.waitForTimeout(800);
            await page.locator('.app-icon[data-target="uvu-game-hub-screen"]').click();
            await page.locator('#uvu-game-hub-screen [data-game-target="uvu-otome-screen"]').click();
            assert.equal(await screen.isVisible(), true, 'the game hall also opens the separate Otome app');
            await context.close();
        }
        console.log('文游书架、选择、存读档和回退浏览器检查通过');
    } finally { await browser.close(); server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
