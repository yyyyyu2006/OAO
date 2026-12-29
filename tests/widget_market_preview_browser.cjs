const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const assert = require('node:assert/strict');
const runtime = require('./helpers/browser_runtime.cjs');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const libs = runtime.assetMap(html);
const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://test').pathname;
    const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : decodeURIComponent(pathname)));
    if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
    fs.readFile(file, (error, data) => {
        if (error) return res.writeHead(404).end();
        res.setHeader('Content-Type', ({ '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }[path.extname(file)] || 'application/octet-stream') + '; charset=utf-8');
        res.end(data);
    });
});

(async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const browser = await runtime.playwright().chromium.launch({ headless: true, executablePath: runtime.browserPath() });
    try {
        for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 600 }]) {
            const context = await browser.newContext({ viewport, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
            await context.addInitScript(require('./helpers/seen_release.cjs'));
            await context.addInitScript(() => {
                localStorage.setItem('storage_persist_prompted', 'true');
            });
            await context.route('**/*', route => {
                const url = route.request().url();
                if (libs.has(url)) return route.fulfill({ path: libs.get(url), contentType: 'application/javascript' });
                return url.startsWith(base) || url.startsWith('data:') || url.startsWith('blob:') ? route.continue() : route.abort();
            });
            const page = await context.newPage();
            const errors = [];
            page.on('pageerror', error => errors.push(error.message));
            await page.goto(base, { waitUntil: 'domcontentloaded' });
            await page.waitForFunction(() => document.getElementById('message-area')?.dataset.replyGesturesBound === 'true');
            await page.evaluate(() => {
                db.backupReminderSettings = { enabled: false };
                const sizes = ['4x2', '4x4', '2x2', '1x1', '4x2', '4x4', '2x2', '1x1'];
                db.widgetTemplates = sizes.map((size, index) => ({
                    id: `preview-wide-${index}`,
                    name: `Wide preview ${index}`,
                    size,
                    html: '<div style="box-sizing:border-box;width:100%;height:100%;display:grid;place-items:center">FULL PREVIEW</div>',
                    css: '', js: '', defaultVars: {}
                }));
                renderWidgetAddModal();
                document.getElementById('widget-add-modal').classList.add('visible');
            });

            const layout = await page.evaluate(async () => {
                await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                const sheet = document.querySelector('#widget-add-modal .bottom-sheet-window');
                const list = document.getElementById('widget-add-list');
                const card = list.querySelector('.widget-market-card');
                const canvas = card.querySelector('.widget-preview-canvas');
                const wrapper = canvas.querySelector('.widget-true-scale-wrapper');
                const frame = wrapper.querySelector('iframe');
                const squareCard = list.querySelector('.widget-market-card[data-size="4x4"]');
                const squareCanvas = squareCard.querySelector('.widget-preview-canvas');
                const squareWrapper = squareCanvas.querySelector('.widget-true-scale-wrapper');
                return {
                    sheet: { height: sheet.clientHeight, maxHeight: getComputedStyle(sheet).maxHeight, scrollHeight: sheet.scrollHeight },
                    list: { height: list.clientHeight, scrollHeight: list.scrollHeight, overflowY: getComputedStyle(list).overflowY, scrollTop: list.scrollTop },
                    canvas: { width: canvas.clientWidth, height: canvas.clientHeight },
                    wrapper: { width: wrapper.getBoundingClientRect().width, height: wrapper.getBoundingClientRect().height, transform: getComputedStyle(wrapper).transform },
                    frame: { width: frame.getBoundingClientRect().width, height: frame.getBoundingClientRect().height },
                    square: { canvasWidth: squareCanvas.clientWidth, canvasHeight: squareCanvas.clientHeight, previewWidth: squareWrapper.getBoundingClientRect().width, previewHeight: squareWrapper.getBoundingClientRect().height },
                    cardCount: list.querySelectorAll('.widget-market-card').length
                };
            });

            assert.equal(layout.cardCount, 8, 'all preview cards should render');
            assert.ok(layout.list.scrollHeight > layout.list.height, 'the list should have vertical overflow');
            assert.equal(layout.list.overflowY, 'auto', 'the list should be vertically scrollable');
            assert.ok(layout.list.height > 0 && layout.list.height < layout.sheet.height, 'the list should receive the remaining sheet height');
            assert.ok(layout.wrapper.width >= layout.canvas.width * 0.9, `wide preview should use almost the full canvas width: ${JSON.stringify(layout)}`);
            assert.ok(layout.wrapper.height >= layout.canvas.height * 0.9, `wide preview should use almost the full canvas height: ${JSON.stringify(layout)}`);
            assert.ok(layout.square.previewWidth >= layout.square.canvasWidth * 0.9, '4x4 preview should use almost the full canvas width');
            assert.ok(layout.square.previewHeight >= layout.square.canvasHeight * 0.9, '4x4 preview should use almost the full canvas height');
            assert.deepEqual(errors.filter(error => !error.includes("document is sandboxed and lacks the 'allow-same-origin' flag")), []);
            const list = page.locator('#widget-add-list');
            const bounds = await list.boundingBox();
            await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
            await page.mouse.wheel(0, 500);
            await page.waitForFunction(() => document.getElementById('widget-add-list').scrollTop > 0);
            assert.ok(await list.evaluate(node => node.scrollTop > 0), 'the list should respond to vertical scrolling input');
            await page.evaluate(() => { document.getElementById('widget-add-list').scrollTop = 0; });
            await page.waitForTimeout(450);
            await page.screenshot({ path: path.join(os.tmpdir(), `uvu-widget-preview-${viewport.width}.png`) });
            await context.close();
        }
        console.log('Widget market preview checks passed: 4x2/4x4 previews fill the canvas and the mobile component list scrolls vertically at 390x844 and 320x600.');
    } finally {
        await browser.close();
        server.close();
    }
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
