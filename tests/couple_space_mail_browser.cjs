const assert = require('node:assert/strict');
const { fullApp } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    try {
        const { page, errors } = await app.page({ reducedMotion: 'reduce' });
        page.setDefaultTimeout(10000);
        await page.addStyleTag({ content: '#global-rescue-panel { display: none !important; }' });
        await page.evaluate(async () => {
            const chat = { id: 'mail-fixture', realName: 'Fixture', remarkName: 'Fixture', myName: 'Tester', activeArchiveId: 'mail-archive', history: [], memoryJournals: [], worldBookIds: [] };
            db.characters = [chat];
            await saveData();
            await openChatRoom(chat.id, 'private');
            const storage = UvUCoupleSpaceStorage;
            const space = await storage.createSpace({ characterId: chat.id, archiveId: chat.activeArchiveId || 'default', startDate: '2025-01-01' });
            await storage.addAnniversary(space.id, { title: 'Annual in 28 days', date: '2025-12-10', yearly: true });
            await storage.addAnniversary(space.id, { title: 'Tomorrow', date: '2026-11-13', yearly: false });
            window.mailFixture = { space, storage };
            await UvUCoupleSpace.open();
        });
        assert.match(await page.locator('.cs-panel').innerText({ timeout: 5000 }), /Tomorrow/);
        console.log('PASS F-191 home sorts by the next occurrence of annual anniversaries');

        const letters = page.locator('.cs-shortcuts [data-cs-view="letters"]');
        await letters.click();
        const compose = page.locator('[data-cs-compose="letter"]');
        await compose.focus();
        for (let step = 0; step < 16; step++) {
            await page.keyboard.press('Tab');
            assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest('#composeScene, #readerScene'))), false);
        }
        console.log('PASS F-168 real Tab navigation skips the inactive scenes');

        await compose.click();
        const title = page.locator('[name="letterTitle"]');
        const content = page.locator('[name="letterContent"]');
        await title.fill('Fixture title');
        await content.fill('Fixture letter body');
        const sound = page.locator('[data-cs-sound]');
        await sound.click();
        assert.equal(await title.inputValue(), 'Fixture title');
        assert.equal(await content.inputValue(), 'Fixture letter body');
        await sound.click();
        assert.equal(await content.inputValue(), 'Fixture letter body');
        console.log('PASS F-190 toggling mailbox sound keeps the live draft');

        await page.waitForFunction(()=>Object.keys(localStorage).some(k=>k.startsWith('oao.mail.draft.') && localStorage[k].includes('Fixture letter body')));
        await page.locator('[data-cs-compose-close]').click();
        await page.locator('[data-cs-compose="letter"]:visible').first().click();
        assert.equal(await content.inputValue(),'Fixture letter body');
        const send = page.locator('[data-cs-letter-send]');
        const button = await send.boundingBox();
        await page.mouse.dblclick(button.x + button.width / 2, button.y + button.height / 2);
        await page.locator('[data-cs-open-letter]').waitFor({ state: 'visible' });
        assert.equal(await page.evaluate(()=>Object.keys(localStorage).some(k=>k.startsWith('oao.mail.draft.'))),false);
        const before = await page.evaluate(async () => {
            const { space, storage } = window.mailFixture;
            const rows = await storage.list('letters', space.id);
            await (await storage.open()).letters.update(rows[0].id, { shareWithCharacter: true });
            await storage.archiveSpace(space.id);
            UvUCoupleSpace.close();
            await UvUCoupleSpace.open();
            return storage.list('letters', space.id);
        });
        assert.equal(before.length, 1);
        assert.equal(before[0].content, 'Fixture letter body');
        console.log('PASS F-169 a real double-click stores exactly one letter');

        await page.getByText('只读归档', { exact: true }).waitFor();
        await letters.click();
        await page.locator('[data-cs-open-letter]').click();
        await page.locator('#readerScene.is-active').getByText('Fixture letter body').waitFor();
        assert.equal(await page.locator('[data-cs-letter-role]').count(), 0);
        const after = await page.evaluate(async () => {
            const { space, storage } = window.mailFixture;
            return { letters: await storage.list('letters', space.id), requests: await storage.list('requests', space.id) };
        });
        assert.deepEqual(after, { letters: before, requests: [] });
        assert.deepEqual(errors, []);
        console.log('PASS F-189 delivered archive letters open without writes or role tasks');
    } finally {
        await app.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
