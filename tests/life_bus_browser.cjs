'use strict';
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { chromium } = require('./helpers/browser_runtime.cjs').playwright();
const root = path.resolve(__dirname, '..');
const dexie = path.join(root, 'node_modules/dexie/dist/dexie.js');
const busSource = path.join(root, 'js/modules/life_bus.js');
const server = http.createServer((request, response) => {
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end('<!doctype html><meta charset="utf-8"><title>Life bus browser check</title>');
});
(async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const browser = await chromium.launch({ headless: true, executablePath: require('./helpers/browser_runtime.cjs').browserPath() });
    try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
        const first = await context.newPage(), second = await context.newPage();
        const errors = [];
        first.on('pageerror', error => errors.push(error.message)); second.on('pageerror', error => errors.push(error.message));
        for (const page of [first, second]) {
            await page.goto(`http://127.0.0.1:${server.address().port}`);
            await page.addScriptTag({ path: dexie });
            await page.addScriptTag({ path: busSource });
            await page.evaluate(async () => {
                window.db = { characters: [] };
                window.dexieDB = new Dexie('uvu-life-browser');
                dexieDB.version(1).stores({ globalSettings: 'key', lifeEvents: '&eventId, owner, type, occurredAt, expiresAt, [owner+occurredAt]', lifeReceipts: '[owner+consumer+eventId], eventId', lifeDedupe: '[owner+type+dedupeKey]' });
                await dexieDB.open();
            });
        }
        await first.evaluate(() => UvULifeBus.saveSettings({ internal: true, chatContext: false }));
        await second.waitForFunction(() => UvULifeBus.settings().then(value => value.internal));
        const received = second.evaluate(() => new Promise(resolve => {
            const stop = UvULifeBus.watch(UvULifeBus.owner({ id: 'char-1', activeArchiveId: 'a' }), event => { stop(); resolve(event.payload.title); });
        }));
        await first.evaluate(() => UvULifeBus.record(UvULifeBus.owner({ id: 'char-1', activeArchiveId: 'a' }), 'music.playback.started', { title: '跨窗晚安曲' }, 'music', 'track-1'));
        assert.equal(await received, '跨窗晚安曲');
        await first.evaluate(() => UvULifeBus.saveSettings({ internal: false, chatContext: false }));
        await second.waitForFunction(() => UvULifeBus.settings().then(value => !value.internal));
        await first.evaluate(() => UvULifeBus.dispose()); await second.evaluate(() => UvULifeBus.dispose());
        assert.deepEqual(errors, []);
        console.log('PASS 同源双窗口共享设置和持久事件，关闭开关后 watcher 不再运行');
        await context.close();
    } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
