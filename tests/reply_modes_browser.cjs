const assert = require('node:assert/strict');
const { fullApp } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    try {
        const { page, context, errors } = await app.page();
        page.setDefaultTimeout(10000);
        await page.evaluate(async () => {
            document.addEventListener('pointerdown', () => { globalRescueClickCount = 0; globalRescueLastClickTime = 0; }, true);
            db.characters = [{
                id: 'reply-mode-role', realName: '测试角色', remarkName: '测试角色', myName: '我', myRemarkName: '我',
                avatar: '', myAvatar: '', maxMemory: 20, history: [], worldBookIds: [], memoryJournals: [],
                autoReply: { enabled: false, interval: 60, lastTriggerTime: 0 },
                realReply: window.UvURealReply.normalize({})
            }];
            db.groups = []; currentChatId = 'reply-mode-role'; currentChatType = 'private';
            await saveData();
            loadSettingsToSidebar();
            switchScreen('chat-settings-screen');
        });
        await page.locator('.settings-tab-item[data-tab="setting-tab-func"]').click();
        const auto = page.locator('#setting-auto-reply-enabled');
        const real = page.locator('#setting-real-reply-enabled');
        assert.equal(await auto.isChecked(), false, 'automatic messages start disabled');
        assert.equal(await real.isChecked(), false, 'real reply starts disabled');
        const autoCard = page.locator('.feature-card[data-feature=auto-reply]');
        await autoCard.scrollIntoViewIfNeeded();
        await autoCard.click();
        assert.equal(await auto.isChecked(), true);
        assert.equal(await real.isChecked(), false, 'enabling automatic messages turns real reply off');
        const realCard = page.locator('.feature-card[data-feature=real-reply]');
        await realCard.scrollIntoViewIfNeeded();
        await realCard.click();
        assert.equal(await real.isChecked(), true);
        assert.equal(await auto.isChecked(), false, 'enabling real reply turns automatic messages off');
        await page.evaluate(() => saveSettingsFromSidebar());
        const stored = await page.evaluate(() => {
            const role = db.characters.find(item => item.id === 'reply-mode-role');
            return { auto: role.autoReply.enabled, real: role.realReply.enabled };
        });
        assert.deepEqual(stored, { auto: false, real: true }, 'only the last selected mode is saved');
        assert.deepEqual(errors, [], 'no uncaught browser errors');
        console.log('PASS reply modes start off, switch exclusively, and persist the selected mode');
        await context.close();
    } finally {
        await app.close();
    }
})().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
