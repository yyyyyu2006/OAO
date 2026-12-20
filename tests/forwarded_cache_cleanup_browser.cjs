'use strict';
const assert = require('node:assert/strict');
const { fullApp } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    try {
        const { page, errors } = await app.page();
        page.setDefaultTimeout(8000);
        const expected = await page.evaluate(async () => {
            const image = document.createElement('canvas').toDataURL();
            const remote = 'https://fixture.invalid/forwarded.png';
            const message = (id, content, fields = {}) => ({ id, role: 'user', content, timestamp: Date.now(), ...fields });
            const normal = message('normal', image);
            const forwarded = message('forwarded', '转发正文', {
                type: 'forwarded-chat', forwardedChat: { records: [{ text: '原文', images: [image, remote] }] }
            });
            const history = [normal, forwarded];
            const gallery = [{ url: image }];
            db.characters = [{
                id: 'cache-fixture', realName: '测试角色', history, gallery, activeArchiveId: 'current',
                archives: [
                    { id: 'current', name: '当前', data: { history: structuredClone(history), gallery: structuredClone(gallery) } },
                    { id: 'previous', name: '旧档', data: { history: [message('prior', image)], gallery: [{ url: image }] } }
                ]
            }];
            await saveData();
            switchScreen('storage-analysis-screen');
            return { chat: '(' + formatBytes(3 * image.length) + ')', gallery: '(' + formatBytes(2 * image.length) + ')', remote };
        });
        await page.locator('#open-clean-cache-btn').click();
        const form = page.locator('#clean-image-cache-form');
        await form.waitFor({ state: 'visible' });
        assert.equal(await page.locator('#size-chat-images').textContent(), expected.chat);
        assert.equal(await page.locator('#size-gallery-images').textContent(), expected.gallery);
        await form.locator('input[value="chat"]').check();
        await page.locator('#confirm-clean-btn').click();
        await form.waitFor({ state: 'hidden' });
        const result = await page.evaluate(async () => {
            const row = await dexieDB.characters.get('cache-fixture');
            return {
                content: row.history[1].content,
                runtime: row.history[1].forwardedChat.records[0].images,
                archive: row.archives.find(item => item.id === 'current').data.history[1].forwardedChat.records[0].images,
                previous: row.archives.find(item => item.id === 'previous').data.history[0].content,
                gallery: row.gallery.length
            };
        });
        assert.deepEqual(result, { content: '转发正文', runtime: [expected.remote], archive: [expected.remote],
            previous: '[图片已清理]', gallery: 1 });
        assert.deepEqual(errors, []);
        console.log('PASS F-31 active copies count once; F-46 local forwarded images are removed from persisted history');
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
