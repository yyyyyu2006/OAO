const assert = require('node:assert/strict');
const { fullApp, stableUI } = require('./helpers/full_app_browser.cjs');
(async () => {
    const app = await fullApp();
    try {
        const { page, errors } = await app.page();
        await page.evaluate(async () => {
            const chat = { id: 'pat-ui-controls', realName: '阿青', myName: '小鱼', history: [], maxMemory: 20, worldBookIds: [], memoryJournals: [], patPatSettings: {} };
            db.characters = [chat]; db.groups = []; currentChatId = chat.id; currentChatType = 'private'; await saveData();
            window.UvUPatPat.setupSettings(); window.UvUPatPat.setupAction(); loadSettingsToSidebar(); switchScreen('chat-settings-screen');
        });
        await page.locator('.settings-tab-item[data-tab="setting-tab-func"]').click();
        await page.locator('[data-open-pat-pat]').click();
        await stableUI(page, '#pat-pat-dialog');
        const controls = await page.locator('#pat-pat-dialog .pat-pat-toolbar .pat-pat-icon-button').evaluateAll(nodes => nodes.map(e => {
            const rect = e.getBoundingClientRect();
            return { width: rect.width, height: rect.height, radius: getComputedStyle(e).borderRadius, icon: Boolean(e.querySelector('svg')) };
        }));
        assert(controls.length === 3 && controls.every(c => c.width === 38 && c.height === 38 && c.radius === '50%' && c.icon), `navigation controls: ${JSON.stringify(controls)}`);
        await page.locator('[data-pat-pat-close]').click();
        await page.evaluate(async () => { await openChatRoom('pat-ui-controls', 'private'); window.UvUPatPat.setActionVisibility(); });
        const entry = await page.locator('#pat-pat-action').evaluate(e => ({
            visible: !e.hidden,
            border: getComputedStyle(e).borderStyle,
            background: getComputedStyle(e).backgroundColor,
            shadow: getComputedStyle(e).boxShadow,
            iconBackground: getComputedStyle(e.querySelector('.expansion-item-icon')).backgroundColor,
            iconShadow: getComputedStyle(e.querySelector('.expansion-item-icon')).boxShadow
        }));
        assert(entry.visible && entry.border === 'none' && entry.background === 'rgba(0, 0, 0, 0)' && entry.shadow === 'none' && entry.iconBackground === 'rgba(0, 0, 0, 0)' && entry.iconShadow === 'none', `entry tile styling: ${JSON.stringify(entry)}`);
        assert.deepEqual(errors, []);
        console.log('PASS pat-pat UI: Lucide toolbar icons, 38px circles, and borderless More entry.');
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
