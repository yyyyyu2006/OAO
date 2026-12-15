const assert = require('node:assert/strict');
const path = require('node:path');
const { fullApp, root } = require('./helpers/full_app_browser.cjs');
const assets = require('./browser-assets.json');

(async () => {
    const app = await fullApp();
    try {
        const { page } = await app.page();
        assert.equal(
            await page.locator('script[src^="js/modules/chat_ops.js?v="]').getAttribute('src'),
            'js/modules/chat_ops.js?v=20261215-lazy-html2canvas',
            'chat_ops cache key should change when its startup behavior changes'
        );
        const deferredStyles = [
            'otome_app.css', 'gomoku.css', 'minesweeper.css', 'reader.css', 'couple_space.css',
            'music.css', 'music_apple.css', 'music_v2.css', 'music_features.css', 'music_together_space.css', 'wallet.css'
        ];
        await page.waitForFunction(names => names.every(name => {
            const link = [...document.querySelectorAll('link[rel="stylesheet"]')]
                .find(item => new URL(item.href).pathname.endsWith('/' + name));
            return link?.media === 'all' && Boolean(link.sheet);
        }), deferredStyles);
        const loadedDeferredStyleCount = await page.evaluate(names => names.filter(name => {
            const link = [...document.querySelectorAll('link[rel="stylesheet"]')]
                .find(item => new URL(item.href).pathname.endsWith('/' + name));
            return link?.media === 'all' && Boolean(link.sheet);
        }).length, deferredStyles);
        assert.equal(loadedDeferredStyleCount, deferredStyles.length, 'all secondary app styles should activate after downloading');
        const asset = assets.find(item => item.url === 'https://cdn.bootcdn.net/ajax/libs/html2canvas/1.4.1/html2canvas.min.js');
        const file = path.join(root, 'tests/.cache/browser-assets', asset.file);
        let requests = 0;
        await page.route(asset.url, async route => {
            requests++;
            if (requests === 1) return route.abort();
            return route.fulfill({ path: file, contentType: 'application/javascript' });
        });

        assert.equal(await page.evaluate(() => typeof window.html2canvas), 'undefined');
        assert.equal(await page.locator(`script[src="${asset.url}"]`).count(), 0);
        const firstAttempt = await page.evaluate(async () => {
            const first = loadHtml2Canvas();
            const sameRequest = first === loadHtml2Canvas();
            let errorMessage = '';
            try { await first; } catch (error) { errorMessage = error.message; }
            const failedScripts = [...document.querySelectorAll('script[src*="/html2canvas.min.js"]')].map(script => ({
                src: script.src,
                connected: script.isConnected
            }));
            return { sameRequest, errorMessage, failedScripts };
        });
        assert.equal(firstAttempt.sameRequest, true, 'parallel capture requests should share one library download');
        assert.match(firstAttempt.errorMessage, /Failed to load html2canvas/);
        assert.equal(firstAttempt.failedScripts.length, 0, `a failed script should be removed before retry: ${JSON.stringify(firstAttempt.failedScripts)}`);

        const loaded = await page.evaluate(async () => typeof await loadHtml2Canvas());
        assert.equal(loaded, 'function');
        assert.equal(requests, 2, 'a failed request should be retryable on the next capture');
        assert.equal(await page.locator(`script[src="${asset.url}"]`).count(), 1);

        await page.evaluate(async () => {
            window.html2canvas = undefined;
            html2CanvasLoadPromise = null;
            db.characters = [{
                id: 'lazy-capture-char', realName: '截图测试', remarkName: '截图测试', myName: '我',
                maxMemory: 20, worldBookIds: [], memoryJournals: [],
                history: [{ id: 'lazy-capture-source', role: 'user', timestamp: Date.now(), content: '[我的消息：用于截图的消息。]', parts: [{ type: 'text', text: '[我的消息：用于截图的消息。]' }] }]
            }];
            db.groups = [];
            db.backupReminderSettings = { enabled: false };
            ensureAllChatArchives();
            await saveData();
            openChatRoom('lazy-capture-char', 'private');
        });
        await page.locator('.message-wrapper[data-id="lazy-capture-source"]').waitFor();
        await page.evaluate(id => enterMultiSelectMode(id, 'capture'), 'lazy-capture-source');
        assert.equal(await page.evaluate(() => typeof window.html2canvas), 'undefined');
        await page.evaluate(() => generateCapture());
        await page.locator('#capture-result-modal.visible').waitFor();
        assert.equal(await page.evaluate(() => typeof window.html2canvas), 'function');
        assert.match(await page.locator('#capture-preview-container img').getAttribute('src'), /^data:image\/png/);
        assert.equal(requests, 3, 'generateCapture should request the library only after the capture action');
        console.log('PASS secondary CSS activates after loading; html2canvas stays out of startup, coalesces loads, retries failures, and supports chat capture');
    } finally {
        await app.close();
    }
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
