const fs = require('node:fs');
const path = require('node:path');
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
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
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

        await page.evaluate(async () => {
            db.backupReminderSettings = { enabled: false };
            db.widgetTemplates = [{
                id: 'wide-widget-template', name: 'Wide widget', size: '4x2',
                html: '<div style="width:100%;height:100%">wide</div>', css: '', js: '', defaultVars: {}
            }];
            db.addedWidgets = [{ id: 'wide-widget-instance', templateId: 'wide-widget-template', vars: {} }];
            db.homeLayoutPages = [['wide-widget-instance', 'app-chat']];
            db.homeLayoutSlots = { 'wide-widget-instance': 8, 'app-chat': 0 };
            setupHomeScreen();
            await saveData();
        });

        const assertWideWidget = async (expectedSlot, expectedNeighborSlot) => {
            const result = await page.evaluate(() => {
                const widget = document.querySelector('.home-grid-layout > [data-id="wide-widget-instance"]');
                const box = widget.getBoundingClientRect();
                return {
                    className: widget.className,
                    gridColumn: widget.style.gridColumn,
                    gridRow: widget.style.gridRow,
                    box: { width: box.width, height: box.height },
                    size: homeItemGridSize(widget),
                    occupied: homeOccupiedCells(db.homeLayoutSlots['wide-widget-instance'], homeItemGridSize(widget)),
                    slot: db.homeLayoutSlots['wide-widget-instance'],
                    neighborSlot: db.homeLayoutSlots['app-chat']
                };
            });
            assert.match(result.className, /grid-item-2x4/);
            assert.equal(result.gridColumn, `${expectedSlot % 4 + 1} / span 4`);
            assert.equal(result.gridRow, `${Math.floor(expectedSlot / 4) + 1} / span 2`);
            assert.ok(result.box.width > result.box.height * 2, '4x2 widget is rendered wide, not tall');
            assert.deepEqual(result.size, [2, 4], 'size order is rows, then columns');
            assert.deepEqual(result.occupied, Array.from({ length: 8 }, (_, index) => expectedSlot + Math.floor(index / 4) * 4 + index % 4));
            assert.equal(result.slot, expectedSlot, 'the widget retains its top-left cell');
            assert.equal(result.neighborSlot, expectedNeighborSlot, 'the nearby icon retains its cell');
        };

        await assertWideWidget(8, 0);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => db.homeLayoutSlots?.['wide-widget-instance'] === 8);
        await assertWideWidget(8, 0);

        await page.evaluate(async () => {
            db.homeLayoutPages = [['wide-widget-instance']];
            db.homeLayoutSlots = {};
            setupHomeScreen();
            await saveData();
        });
        const migratedSlots = await page.evaluate(() => ({ widget: db.homeLayoutSlots['wide-widget-instance'], chat: db.homeLayoutSlots['app-chat'] }));
        await assertWideWidget(migratedSlots.widget, migratedSlots.chat);

        const previewLayout = await page.evaluate(() => {
            const row = document.createElement('div');
            row.style.cssText = 'display:flex;align-items:flex-start;inline-size:144px;gap:0';
            const canvas = document.createElement('div');
            canvas.className = 'widget-preview-canvas';
            canvas.style.cssText = 'inline-size:144px;aspect-ratio:1;flex-basis:144px';
            const details = document.createElement('div');
            details.style.cssText = 'flex:1 1 80px;min-inline-size:0';
            row.append(canvas, details);
            document.body.append(row);
            const box = canvas.getBoundingClientRect();
            return { width: box.width, height: box.height, flexShrink: getComputedStyle(canvas).flexShrink };
        });
        assert.equal(previewLayout.flexShrink, '0', 'component previews must not flex-shrink under constrained rows');
        assert.equal(previewLayout.width, 144, 'square preview keeps its intended width');
        assert.equal(previewLayout.height, 144, 'square preview keeps the aspect-ratio height');
        assert.deepEqual(errors, []);
        console.log('Home widget checks passed: 4x2 remains 4 columns by 2 rows after save/reload and slot migration; saved cells stay correct; component preview resists flex compression.');
    } finally {
        await browser.close();
        server.close();
    }
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
