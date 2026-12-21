const assert = require('node:assert/strict');
const { fullApp, stableUI } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    try {
        const { page, errors } = await app.page();
        page.setDefaultTimeout(10000);
        await page.addStyleTag({ content: '#global-rescue-panel { display: none !important; }' });
        await page.evaluate(async () => {
            const chat = { id: 'merge-fixture', realName: 'Fixture', remarkName: 'Fixture', activeArchiveId: 'merge-archive',
                history: [], worldBookIds: [], memoryJournals: ['First', 'Second'].map(title => ({
                    id: title, title, category: 'Shared', content: title + ' original', source: 'manual', createdAt: Date.now()
                })) };
            db.characters = [chat];
            await saveData();
            openChatRoom(chat.id, 'private');
            openMemoryLibrary();
        });
        await stableUI(page, '.memory-library');
        const library = page.locator('.memory-library');
        const select = library.getByRole('button', { name: '多选', exact: true });
        const first = library.locator('.memory-library-pick input').first();
        await first.waitFor({ state: 'hidden' });
        await select.click();
        await first.check();
        await library.locator('.memory-library-pick input').last().check();
        await library.getByRole('button', { name: '完成', exact: true }).click();
        assert.equal(await first.isChecked(), true);
        assert.equal(await first.isVisible(), false);
        await select.click();
        await library.getByRole('button', { name: '设置', exact: true }).click();
        const more = library.locator('.panel-library-more');
        await more.locator('summary').first().click();
        await more.getByRole('button', { name: '整合', exact: true }).click();
        await library.getByRole('button', { name: '记忆', exact: true }).click();
        await library.getByRole('button', { name: '确认手动合并' }).click();
        await page.waitForFunction(() => db.characters[0].memoryJournals.length === 3);
        const originals = await page.evaluate(() => db.characters[0].memoryJournals.filter(row => row.vectorSupersededBy)
            .map(row => row.content).sort());
        assert.deepEqual(originals, ['First original', 'Second original']);
        assert.deepEqual(errors, []);
        console.log('PASS F-123 choose two visible memories and reach the original merge workflow without editing originals');
    } finally {
        await app.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
