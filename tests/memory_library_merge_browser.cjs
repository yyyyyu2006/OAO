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
            const [first, second] = chat.memoryJournals;
            for (const journal of [first, second]) {
                await saveMemoryFactReview(chat, journal, 'add', {
                    fact: journal.content, subject: 'user', attribute: '主居住地',
                    value: journal.title, polarity: 'positive', period: 'current'
                });
            }
            const pair = memoryFactSuggestions(chat, first.id)[0];
            await saveMemoryFactReview(chat, first, 'relation', {
                key: pair.key, stamp: pair.stamp, decision: 'changed',
                supersedingKey: pair.b.key, supersededKey: pair.a.key, effectiveDate: '2026-12-14'
            });
            openMemoryLibrary();
        });
        await stableUI(page, '.memory-library');
        const library = page.locator('.memory-library');
        const filters = library.locator('.memory-library-filter-disclosure');
        await filters.locator('summary').click();
        const effective = filters.getByLabel('生效状态', {exact:true});
        await effective.selectOption('future');
        const future = library.locator('.memory-library-card[data-memory-id="Second"]');
        assert.equal(await library.locator('.memory-library-card').count(), 1);
        assert.match(await future.textContent(), /未来生效/);
        await future.getByRole('button', {name:'阅读记忆'}).click();
        const reader = page.locator('#draft-memory-reader');
        await reader.getByRole('button', {name:'查看原文'}).click();
        await reader.getByText('对照原始聊天 / 合并来源').waitFor();
        await reader.getByRole('button', {name:'关闭'}).click();
        await effective.selectOption('current');
        assert.equal(await library.locator('.memory-library-card[data-memory-id="First"]').count(), 1);
        await page.evaluate(async () => {
            const chat = db.characters[0], [first] = chat.memoryJournals;
            const third = { id: 'Third', title: 'Third', content: 'Third original', source: 'manual', createdAt: Date.now() };
            chat.memoryJournals.push(third);
            await saveMemoryFactReview(chat, third, 'add', {
                fact: third.content, subject: 'user', attribute: '现居地',
                value: third.title, polarity: 'positive', period: 'current'
            });
            const pair = memoryFactSuggestions(chat, first.id).find(item => item.b.journalId === third.id);
            third.memoryFactRelations = [{
                key: pair.key, stamp: pair.stamp, decision: 'changed', owner: memoryFactOwner(chat),
                supersedingKey: pair.b.key, supersededKey: pair.a.key, effectiveDate: '2026-12-16', at: Date.now()
            }];
        });
        await effective.selectOption('unknown');
        assert.equal(await filters.locator('.memory-filter-count').textContent(), '1');
        const conflicted = library.locator('.memory-library-card');
        assert.equal(await conflicted.count(), 3);
        for (const card of await conflicted.all()) assert.match(await card.textContent(), /日期未知/);
        await future.getByRole('button', {name:'阅读记忆'}).click();
        await reader.getByText('Second original', {exact:true}).waitFor();
        await reader.getByRole('button', {name:'查看原文'}).click();
        await reader.getByText('对照原始聊天 / 合并来源').waitFor();
        await reader.getByRole('button', {name:'关闭'}).click();
        await page.evaluate(() => db.characters[0].memoryJournals.pop());
        await effective.selectOption('');
        await filters.locator('summary').click();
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
        await more.getByRole('button', { name: '整合记忆', exact: true }).click();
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
