'use strict';
const assert = require('node:assert/strict');
const { fullApp } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    const failures = [];
    try {
        async function check(name, run) {
            const { page, context, errors } = await app.page();
            page.setDefaultTimeout(8000);
            try {
                await page.evaluate(async () => {
                    db.myStickers = [{ id: 'existing', name: '原名称', data: 'data:image/png;base64,AA==', group: '旧组' }];
                    await saveData();
                });
                await run(page);
                assert.deepEqual(errors, []);
                console.log('PASS ' + name);
            } catch (error) {
                failures.push(name + ': ' + error.message);
                console.error('FAIL ' + name + ': ' + error.message);
            } finally { await context.close(); }
        }
        async function openAdd(page) {
            await page.evaluate(() => { document.getElementById('sticker-menu-btn').click(); document.getElementById('menu-add-new-btn').click(); });
            await page.locator('#add-sticker-modal').waitFor({ state: 'visible' });
        }
        async function openBatch(page) {
            await page.evaluate(() => { document.getElementById('sticker-menu-btn').click(); document.getElementById('menu-batch-import-btn').click(); });
            await page.locator('#batch-add-sticker-modal').waitFor({ state: 'visible' });
        }
        async function waitForSubmit(page, selector) {
            await page.evaluate(selector => {
                const form = document.querySelector(selector);
                form.requestSubmit();
            }, selector);
            await page.waitForTimeout(30);
        }
        await check('新增保存失败后回滚新增表情', async page => {
            await openAdd(page);
            await page.evaluate(() => {
                document.getElementById('sticker-name').value = '新表情';
                const image = document.createElement('img'); image.src = 'data:image/png;base64,AA==';
                document.getElementById('sticker-preview').replaceChildren(image);
                dexieDB.transaction = async () => { throw new Error('fixture failure'); };
            });
            await waitForSubmit(page, '#add-sticker-form');
            assert.deepEqual(await page.evaluate(() => db.myStickers.map(item => item.id)), ['existing']);
            assert.match(await page.locator('#toast-notification').textContent(), /失败|重试/);
        });
        await check('编辑保存失败后恢复原表情', async page => {
            await openAdd(page);
            await page.evaluate(() => {
                document.getElementById('sticker-edit-id').value = 'existing';
                document.getElementById('sticker-name').value = '被修改的名称';
                const image = document.createElement('img'); image.src = 'data:image/png;base64,AQ==';
                document.getElementById('sticker-preview').replaceChildren(image);
                dexieDB.transaction = async () => { throw new Error('fixture failure'); };
            });
            await waitForSubmit(page, '#add-sticker-form');
            assert.deepEqual(await page.evaluate(() => db.myStickers.map(item => ({ id: item.id, name: item.name, data: item.data, group: item.group }))),
                [{ id: 'existing', name: '原名称', data: 'data:image/png;base64,AA==', group: '旧组' }]);
            assert.match(await page.locator('#toast-notification').textContent(), /失败|重试/);
        });
        await check('批量导入保存失败后清除本次新增表情', async page => {
            await openBatch(page);
            await page.locator('#sticker-urls-textarea').fill('新表情:https://example.invalid/new.png');
            await page.evaluate(() => { dexieDB.transaction = async () => { throw new Error('fixture failure'); }; });
            await waitForSubmit(page, '#batch-add-sticker-form');
            assert.deepEqual(await page.evaluate(() => db.myStickers.map(item => item.id)), ['existing']);
            assert.match(await page.locator('#toast-notification').textContent(), /失败|重试/);
        });
        await check('表情说明编辑保存失败不会覆盖并发修改', async page => {
            await page.evaluate(() => {
                db.characters = [{ id: 'sticker-editor-char', activeArchiveId: 'archive', history: [], maxMemory: 20 }];
                currentChatType = 'private'; currentChatId = 'sticker-editor-char';
                openStickerDescriptionEditor();
            });
            const editor = page.locator('.draft-sticker-editor');
            await editor.waitFor({ state: 'visible' });
            await editor.locator('input[aria-label="表情名称"]').fill('本次编辑名称');
            await editor.locator('textarea[aria-label="画面说明"]').fill('本次编辑说明');
            await page.evaluate(() => {
                dexieDB.transaction = () => new Promise((_, reject) => setTimeout(() => {
                    db.myStickers[0].name = '并发名称';
                    db.myStickers[0].description = '并发说明';
                    reject(new Error('fixture failure'));
                }, 10));
            });
            await editor.locator('footer button').click();
            await page.waitForTimeout(40);
            assert.equal(await page.evaluate(() => db.myStickers[0].name), '并发名称');
            assert.equal(await page.evaluate(() => db.myStickers[0].description), '并发说明');
        });
        await check('保存失败回滚不删除保存期间新增的其他表情', async page => {
            await openAdd(page);
            await page.evaluate(() => {
                document.getElementById('sticker-name').value = '本次表情';
                const image = document.createElement('img'); image.src = 'data:image/png;base64,Ag==';
                document.getElementById('sticker-preview').replaceChildren(image);
                window.stickerFailureCalls = 0; dexieDB.transaction = () => new Promise((_, reject) => setTimeout(() => {
                    if (++window.stickerFailureCalls === 1) db.myStickers.push({ id: 'concurrent', name: '并发表情', data: 'https://example.invalid/concurrent.png' });
                    reject(new Error('fixture failure'));
                }, 10));
            });
            await waitForSubmit(page, '#add-sticker-form');
            assert.deepEqual(await page.evaluate(() => db.myStickers.map(item => item.id)), ['existing', 'concurrent']);
        });
    } finally { await app.close(); }
    if (failures.length) process.exitCode = 1;
})().catch(error => { console.error(error); process.exitCode = 1; });



