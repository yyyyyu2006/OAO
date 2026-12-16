const assert = require('node:assert/strict');
const { fullApp } = require('./helpers/full_app_browser.cjs');
const { assetMap } = require('./helpers/browser_runtime.cjs');

const mammothUrl = 'https://unpkg.com/mammoth@1.4.21/mammoth.browser.min.js';
const fixtureText = '.message { color: #123456; }';

(async () => {
    const app = await fullApp();
    try {
        const { page, context, errors } = await app.page();
        const mammoth = assetMap('', [mammothUrl]).get(mammothUrl);
        let requests = 0;
        let requestOverride;
        await context.route(mammothUrl, route => {
            requests++;
            return requestOverride ? requestOverride(route) : route.fulfill({ path: mammoth, contentType: 'application/javascript' });
        });
        await page.reload({ waitUntil: 'load' });
        await page.waitForFunction(() => document.getElementById('message-area')?.dataset.replyGesturesBound === 'true');
        assert.equal(requests, 0, 'Mammoth should stay out of startup');
        assert.equal(await page.evaluate(() => typeof window.mammoth), 'undefined');

        const bytes = await page.evaluate(async text => Array.from(new Uint8Array(await globalCssCreateDocx(text).arrayBuffer())), fixtureText);
        const word = { name: 'word-preset.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from(bytes) };
        const plain = { name: 'plain-preset.txt', mimeType: 'text/plain', buffer: Buffer.from(fixtureText) };
        const presetPicker = page.locator('#bubble-preset-import-input');
        await presetPicker.setInputFiles(plain);
        await page.waitForFunction(name => _getBubblePresets().some(preset => preset.name === name), 'plain-preset');
        assert.equal(requests, 0, 'TXT preset import should not request Mammoth');

        await page.evaluate(async () => {
            db.characters = [{ id: 'docx-test', name: 'Word test', realName: 'Word test', history: [] }];
            ensureAllChatArchives();
            await checkRelationshipRecovery(db.characters[0]);
            await saveData();
            openChatRoom('docx-test', 'private');
            openSharedDocumentDialog();
        });
        const chatPicker = page.getByLabel('选择分享文件', { exact: true });
        await chatPicker.setInputFiles(plain);
        const content = page.getByLabel('文件正文', { exact: true });
        await page.waitForFunction(name => document.querySelector('[aria-label="文件名"]')?.value === name, plain.name, { timeout: 6000 })
            .catch(async error => { throw new Error(await page.locator('#shared-document-dialog').innerText(), { cause: error }); });
        assert.equal(await content.inputValue(), fixtureText);
        assert.equal(requests, 0, 'TXT chat import should not request Mammoth');
        await chatPicker.setInputFiles(word);
        await page.waitForFunction(name => document.querySelector('[aria-label="文件名"]')?.value === name, word.name);
        assert.equal((await content.inputValue()).trim(), fixtureText);
        assert.equal(requests, 1);
        assert.equal(await page.evaluate(() => typeof window.mammoth), 'undefined', 'chat DOCX should load Mammoth only in its worker');

        const worker = await page.evaluate(async text => {
            const file = new File([globalCssCreateDocx(text)], 'worker.docx');
            const result = await parseImportDocument(file, { images: true });
            const controller = new AbortController();
            const pending = readImportedDocx(await file.arrayBuffer(), false, controller.signal);
            controller.abort();
            const cancelled = await pending.then(() => '', error => error.name);
            return { text: result.text, cancelled };
        }, fixtureText);
        assert.deepEqual(worker, { text: fixtureText, cancelled: 'AbortError' });

        requestOverride = route => route.abort();
        await presetPicker.setInputFiles(word);
        await page.getByText(/DOCX 解析库加载失败/).waitFor();
        assert.equal(await presetPicker.inputValue(), '');
        assert.equal(await page.locator(`script[src="${mammothUrl}"]`).count(), 0);
        assert.equal(await page.evaluate(() => _getBubblePresets().some(preset => preset.name === 'word-preset')), false);
        const beforeRetry = requests;

        let releaseLibrary;
        const release = new Promise(resolve => { releaseLibrary = resolve; });
        requestOverride = async route => {
            await release;
            return route.fulfill({ path: mammoth, contentType: 'application/javascript' });
        };
        try {
            await presetPicker.setInputFiles(word);
            await page.waitForSelector(`script[src="${mammothUrl}"]`, { state: 'attached' });
            const cancellation = await page.evaluate(async text => {
                window.Worker = undefined;
                const file = new File([globalCssCreateDocx(text)], 'fallback.docx');
                const controller = new AbortController();
                const pending = parseImportDocument(file, {
                    signal: controller.signal,
                    onProgress(stage) {
                        if (stage.includes('加载 DOCX')) setTimeout(() => setTimeout(() => controller.abort(), 0), 0);
                    }
                });
                const shared = loadDocumentMammoth() === loadDocumentMammoth();
                return { shared, cancelled: await pending.then(() => '', error => error.name) };
            }, fixtureText);
            assert.deepEqual(cancellation, { shared: true, cancelled: 'AbortError' });
        } finally {
            releaseLibrary();
        }
        await page.waitForFunction(name => _getBubblePresets().some(preset => preset.name === name), 'word-preset');
        assert.equal(await page.evaluate(() => _getBubblePresets().find(preset => preset.name === 'word-preset').css.trim()), fixtureText);
        assert.equal(requests, beforeRetry + 1, 'retry and simultaneous callers should share one request');

        const fallback = await page.evaluate(async text => {
            const file = new File([globalCssCreateDocx(text)], 'fallback.docx');
            const result = await parseSharedDocument(file);
            const images = await parseImportDocument(file, { images: true });
            return { text: result.text.trim(), htmlText: images.text };
        }, fixtureText);
        assert.deepEqual(fallback, { text: fixtureText, htmlText: fixtureText });
        assert.equal(requests, beforeRetry + 1, 'subsequent imports should reuse the library');
        assert.deepEqual(errors, []);
        console.log('PASS no Mammoth on startup or TXT, chat DOCX worker, preset failure/retry, shared load, cancellation and no-worker DOCX');
    } finally {
        await app.close();
    }
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
