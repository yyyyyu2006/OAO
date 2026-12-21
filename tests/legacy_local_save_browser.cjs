const assert = require('node:assert/strict');
const fs = require('node:fs');
const zlib = require('node:zlib');
const { fullApp } = require('./helpers/full_app_browser.cjs');

async function check(app, name, verify) {
    const { page, context, errors } = await app.page();
    page.setDefaultTimeout(6000);
    try {
        await page.evaluate(() => localStorage.setItem('guide_search_entry', 'true'));
        await verify(page);
        assert.deepEqual(errors, []);
        console.log('PASS ' + name);
    } finally {
        await context.close();
    }
}

async function failSettingWrite(page, key) {
    await page.evaluate(key => {
        const hook = (changes, updatedKey) => {
            if (updatedKey === key) throw new Error('Fixture write rejected for ' + key);
        };
        dexieDB.globalSettings.hook('updating', hook);
        window.allowSettingWrite = () => dexieDB.globalSettings.hook('updating').unsubscribe(hook);
    }, key);
}

async function reloadApp(page) {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.getElementById('message-area')?.dataset.replyGesturesBound === 'true');
}

(async () => {
    const app = await fullApp();
    try {
        await check(app, 'F-226 rejected widget draft never enters storage after cancel', async page => {
            await page.evaluate(async () => {
                await initBuiltInWidgets();
                await saveData();
                openWidgetEditor();
            });
            await failSettingWrite(page, 'widgetTemplates');
            const editor = page.locator('#widget-editor-modal');
            const name = editor.locator('#widget-edit-name');
            const save = editor.locator('#widget-editor-save-btn');
            await name.fill('Rejected widget');
            const duringSave = await page.evaluate(async () => {
                let release;
                const gate = new Promise(resolve => { release = resolve; });
                runDataPersistence(() => gate);
                const form = document.getElementById('widget-editor-form');
                const button = document.getElementById('widget-editor-save-btn');
                form.requestSubmit();
                form.requestSubmit();
                const result = {
                    disabled: button.disabled,
                    memoryContainsDraft: db.widgetTemplates.some(row => row.name === 'Rejected widget')
                };
                release();
                await dataPersistenceQueue;
                return result;
            });
            assert.deepEqual(duringSave, { disabled: true, memoryContainsDraft: false });
            await page.waitForFunction(() => !document.getElementById('widget-editor-save-btn').disabled);
            assert.equal(await editor.isVisible(), true);
            assert.equal(await name.inputValue(), 'Rejected widget');
            await editor.locator('#widget-editor-cancel-btn').click();
            await page.evaluate(() => {
                window.allowSettingWrite();
                openWidgetEditor();
            });
            await name.fill('Accepted widget');
            await save.click();
            await editor.waitFor({ state: 'hidden' });
            await reloadApp(page);
            assert.deepEqual(await page.evaluate(() => db.widgetTemplates.filter(row =>
                /^Rejected widget$|^Accepted widget$/.test(row.name)).map(row => row.name)), ['Accepted widget']);
        });

        await check(app, 'F-251 same-value retry writes the background before closing', async page => {
            const oldBackground = 'https://old.example.invalid/background.png';
            const newBackground = 'https://new.example.invalid/background.png';
            await page.evaluate(async oldBackground => {
                db.moreProfileCardBg = oldBackground;
                await saveData();
                switchScreen('more-screen');
                renderMoreScreen();
                document.querySelector('.glass-background-layer').click();
            }, oldBackground);
            await failSettingWrite(page, 'moreProfileCardBg');
            const modal = page.locator('#more-card-bg-modal');
            const address = modal.locator('input[type=url]');
            const save = modal.getByRole('button', { name: '保存' });
            await address.fill(newBackground);
            await save.click();
            await page.waitForFunction(() => !document.querySelector('#more-card-bg-form button[type=submit]').disabled);
            assert.equal(await modal.isVisible(), true);
            assert.equal(await address.inputValue(), newBackground);
            assert.deepEqual(await page.evaluate(async () => [
                db.moreProfileCardBg, (await dexieDB.globalSettings.get('moreProfileCardBg')).value
            ]), [oldBackground, oldBackground]);
            await page.evaluate(() => window.allowSettingWrite());
            await save.click();
            await modal.waitFor({ state: 'hidden' });
            await reloadApp(page);
            assert.equal(await page.evaluate(() => db.moreProfileCardBg), newBackground);
        });

        await check(app, 'F-252 deletion keeps a usable home edit mode and persists removal', async page => {
            const id = 'custom-widget-save-fixture';
            await page.evaluate(async id => {
                await initBuiltInWidgets();
                db.addedWidgets = [{ id, templateId: 'builtin-ins-2x2', vars: {} }];
                db.homeLayoutSlots = {};
                db.homeLayoutPages = [['app-chat', id]];
                db.homeLayoutOrder = ['app-chat', id];
                setupHomeScreen();
                switchScreen('home-screen');
                await saveData();
                enterHomeEditMode();
                window.confirm = () => true;
            }, id);
            const remove = page.locator('.delete-widget-btn[data-id="' + id + '"]');
            await failSettingWrite(page, 'addedWidgets');
            await remove.press('Enter');
            await page.waitForFunction(id => !document.querySelector('.delete-widget-btn[data-id="' + id + '"]').disabled, id);
            assert.equal(await remove.isVisible(), true);
            assert.ok(await page.evaluate(id => db.addedWidgets.some(widget => widget.id === id), id));
            await page.evaluate(() => window.allowSettingWrite());
            await remove.press('Enter');
            await remove.waitFor({ state: 'detached' });
            const finish = page.locator('#finish-edit-btn');
            assert.equal(await finish.isVisible(), true);
            assert.equal(await page.evaluate(() => isHomeEditMode), true);
            await finish.click();
            await page.locator('#home-screen .app-icon[data-target="chat-list-screen"]').click();
            await page.locator('#chat-list-screen.active').waitFor();
            await reloadApp(page);
            assert.equal(await page.evaluate(id => db.addedWidgets.some(widget => widget.id === id), id), false);
        });

        await check(app, 'F-219 reminder failure preserves a readable download and allows retry', async page => {
            await page.evaluate(async () => {
                db.backupReminderSettings = { enabled: false, interval: 7, lastReminderTime: 42 };
                db.characters = [{ id: 'backup-fixture', realName: 'Synthetic character', history: [] }];
                await saveData();
                notificationQueue.length = 0;
            });
            await failSettingWrite(page, 'backupReminderSettings');
            const pending = page.waitForEvent('download');
            await page.evaluate(() => triggerManualBackup());
            const download = await pending;
            const payload = JSON.parse(zlib.gunzipSync(fs.readFileSync(await download.path())));
            assert.equal(payload.modules.characters[0].id, 'backup-fixture');
            const result = await page.evaluate(async () => ({
                message: notificationQueue.some(item => item === '备份已下载，提醒时间未更新'),
                exportFailure: notificationQueue.some(item => typeof item === 'string' && item.startsWith('导出失败')),
                memoryTime: db.backupReminderSettings.lastReminderTime,
                savedTime: (await dexieDB.globalSettings.get('backupReminderSettings')).value.lastReminderTime
            }));
            assert.deepEqual(result, { message: true, exportFailure: false, memoryTime: 42, savedTime: 42 });
            await page.evaluate(() => window.allowSettingWrite());
            const retry = page.waitForEvent('download');
            await page.evaluate(() => triggerManualBackup());
            assert.equal(await (await retry).failure(), null);
            assert.deepEqual(await page.evaluate(async () => (await dexieDB.globalSettings.get('backupReminderSettings')).value), {
                enabled: false, interval: 7, lastReminderTime: Date.parse('2026-11-12T04:00:00Z')
            });
        });
    } finally {
        await app.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
