'use strict';
const assert = require('node:assert/strict');
const { fullApp } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    try {
        const { page, context } = await app.page();
        await context.route('**/reader_parser.js*', route => route.fulfill({ status: 200, contentType: 'application/javascript', body: 'window.readerParser = {};' }));
        await assert.rejects(page.evaluate(() => loadReaderApp()), /脚本缺少初始化入口/);
        await context.unroute('**/reader_parser.js*');
        await page.evaluate(() => loadReaderApp());
        assert.equal(await page.evaluate(() => typeof window.readerView?.loadBook), 'function');
        console.log('PASS F-134 reader load retries after a missing initialization entry');
    } finally {
        await app.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
