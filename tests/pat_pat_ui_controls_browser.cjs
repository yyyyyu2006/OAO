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
        assert(controls.length === 3 && controls.every(c => c.width === 36 && c.height === 36 && c.radius === '50%' && c.icon), `navigation controls: ${JSON.stringify(controls)}`);
        await page.locator('[data-pat-pat-close]').click();
        await page.evaluate(() => document.getElementById('auto-memory-settings-btn').click());
        await stableUI(page, '#auto-memory-modal .uvu-am-dialog');
        const summaryNav = await page.locator('#auto-memory-modal .uvu-am-topbar .uvu-am-icon, #auto-memory-modal .uvu-am-help > summary').evaluateAll(nodes => nodes.map(e => { const r = e.getBoundingClientRect(); return [r.width, r.height, getComputedStyle(e).borderRadius]; }));
        assert(summaryNav.length >= 2 && summaryNav.every(([w,h,r]) => w === 36 && h === 36 && r === '50%'), `summary navigation: ${JSON.stringify(summaryNav)}`);
        await page.locator('#auto-memory-close').click();
        await page.evaluate(() => UvUMusicUI.accounts());
        await stableUI(page, '[data-gemini-panel=accounts]');
        const accountNav = await page.locator('[data-gemini-panel=accounts] .gp-head > .gp-icon-button').evaluateAll(nodes => nodes.map(e => { const r = e.getBoundingClientRect(); return [r.width, r.height, getComputedStyle(e).borderRadius]; }));
        assert(accountNav.length >= 1 && accountNav.every(([w,h,r]) => w === 36 && h === 36 && r === '50%'), `derived panel navigation: ${JSON.stringify(accountNav)}`);
        await page.locator('[data-gemini-panel=accounts] .gp-head > .gp-icon-button').first().click();
        await page.evaluate(async () => { await openChatRoom('pat-ui-controls', 'private'); window.UvUPatPat.setActionVisibility(); });
        const entry = await page.locator('#pat-pat-action').evaluate(e => ({
            visible: !e.hidden,
            border: getComputedStyle(e).borderStyle,
            background: getComputedStyle(e).backgroundColor,
            shadow: getComputedStyle(e).boxShadow,
            iconBackground: getComputedStyle(e.querySelector('.expansion-item-icon')).backgroundColor,
            iconShadow: getComputedStyle(e.querySelector('.expansion-item-icon')).boxShadow
        }));
        assert(entry.visible && entry.border === 'none' && entry.background === 'rgba(0, 0, 0, 0)' && entry.shadow === 'none' && entry.iconBackground !== entry.background && entry.iconShadow !== 'none', `entry tile styling: ${JSON.stringify(entry)}`);
        assert.deepEqual(errors, []);
        console.log('PASS pat-pat UI: Lucide toolbar icons, 36px circles, and a More icon tile without an outer border.');
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
