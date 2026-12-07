const assert = require('node:assert/strict');
const path = require('node:path');
const { fullApp, root, stableUI } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    try {
        const { page, errors } = await app.page({ viewport: { width: 390, height: 844 }, hasTouch: true });
        page.setDefaultTimeout(10000);
        await page.evaluate(() => { showPanel('function'); showPanel('none'); });
        await page.evaluate(async () => {
            const chat = { id: 'couple-app-char', realName: '阿青', remarkName: '阿青', myName: '小鱼', myRemarkName: '小鱼', avatar: '', myAvatar: '', persona: '温柔、细心。', myPersona: '', history: [], memoryJournals: [], maxMemory: 20, worldBookIds: [], activeArchiveId: 'archive-one' };
            db.characters = [chat]; db.groups = []; db.worldBooks = []; db.backupReminderSettings = { enabled: false };
            await saveData(); await openChatRoom(chat.id, 'private');
            window.GuideSystem?.cleanup();
        });
        await page.locator('#toggle-expansion-btn').click();
        await page.locator('#chat-expansion-panel.visible').waitFor();
        await page.evaluate(() => window.GuideSystem?.cleanup());
        const entry = page.locator('#couple-space-action');
        await entry.waitFor({ state: 'visible' });
        const entryOrder = await page.evaluate(() => {
            const pat = document.querySelector('#pat-pat-action'), couple = document.querySelector('#couple-space-action');
            const dots = document.querySelectorAll('.function-pagination .dot');
            const style = getComputedStyle(couple);
            return { sameRow: pat?.parentElement === couple?.parentElement, patIndex: [...pat.parentElement.children].indexOf(pat), coupleIndex: [...couple.parentElement.children].indexOf(couple), pageCount: dots.length, pageIndex: [...document.querySelectorAll('.function-slide')].indexOf(couple.closest('.function-slide')), borderStyle: style.borderStyle, borderWidth: style.borderWidth, backgroundColor: style.backgroundColor };
        });
        assert.equal(entryOrder.sameRow, true);
        assert.equal(entryOrder.coupleIndex, entryOrder.patIndex + 1);
        assert.equal(entryOrder.pageCount, 3);
        assert.equal(entryOrder.pageIndex, 2);
        assert.equal(entryOrder.borderStyle, 'none');
        await entry.evaluate(el => {
            const wrapper = el.closest('.function-swiper-wrapper');
            wrapper.style.scrollBehavior = 'auto';
            wrapper.scrollLeft = wrapper.clientWidth * 2;
        });
        await stableUI(page, '#couple-space-action');
        assert.equal(await page.locator('.function-swiper-wrapper').evaluate(el => Math.round(el.scrollLeft / el.clientWidth)), 2);
        await page.screenshot({ path: path.join(root, 'outputs/couple-space-entry-local.png') });
        await entry.click();
        await stableUI(page, '#uvu-couple-space-root .cs-panel');
        await page.locator('[data-cs-form="setup"] input[name="startDate"]').fill(await page.evaluate(() => UvUCoupleSpaceStorage.localDay()));
        await page.locator('[data-cs-form="setup"] button[type="submit"]').click();
        await stableUI(page, '.cs-panel');
        const panel = await page.locator('.cs-panel').evaluate(el => {
            const box = el.getBoundingClientRect();
            return { width: box.width, height: box.height, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, background: getComputedStyle(el).backgroundColor };
        });
        assert.equal(panel.scrollWidth, panel.clientWidth);
        assert(panel.width <= 390 && panel.height <= 844);
        await page.screenshot({ path: path.join(root, 'outputs/couple-space-home-local.png') });
        await page.setViewportSize({ width: 320, height: 740 });
        await stableUI(page, '.cs-panel');
        const narrow = await page.locator('.cs-panel').evaluate(el => ({ width: el.getBoundingClientRect().width, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
        assert(narrow.width <= 320 && narrow.scrollWidth === narrow.clientWidth);
        assert.deepEqual(errors, []);
        console.log(JSON.stringify({ ok: true, entryAdjacentToPatPat: true, panel, narrow, errors }, null, 2));
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
