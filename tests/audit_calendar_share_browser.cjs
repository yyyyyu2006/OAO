'use strict';
const assert = require('node:assert/strict');
const { fullApp, stableUI } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    try {
        const { page, errors } = await app.page();
        page.setDefaultTimeout(10000);
        await page.evaluate(async () => {
            document.addEventListener('pointerdown', () => {
                globalRescueClickCount = 0;
                globalRescueLastClickTime = 0;
            }, true);
            const avatar = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>';
            const chat = { id: 'calendar-audit', realName: '测试角色', avatar, myAvatar: avatar,
                myName: '我', history: [], memoryJournals: [], maxMemory: 20, worldBookIds: [] };
            db.characters.push(chat);
            await saveData();
            const owner = UvUCalendar.owner(chat);
            const start = UvUCalendar.today();
            await UvUCalendar.saveEvent({ owner, start, title: '测试纪念日', kind: 'anniversary' });
            await UvUCalendar.saveEvent({ owner, start, title: '取消的约会', status: 'cancelled' });
            await UvUCalendar.saveEvent({ owner, start, title: '正常的约会' });
            localStorage.setItem('uvu-calendar-view.v1', JSON.stringify({
                date: start, month: start.slice(0, 7), side: 'character:calendar-audit', mode: 'schedule'
            }));
            openEnvironmentCalendar();
        });
        const calendar = page.locator('#environment-calendar');
        await stableUI(page, '#environment-calendar');
        const preview = page.locator('#calendar-share-preview');
        const shareDay = async () => {
            const button = calendar.getByRole('button', { name: '分享当天', exact: true });
            if (!await button.isVisible()) await calendar.locator('.draft-calendar-actions > summary').click();
            await button.click();
            await preview.waitFor();
        };
        const confirm = preview.getByRole('button', { name: '保存', exact: true });
        await shareDay();
        assert.match(await preview.locator('.calendar-share-text').textContent(), /正常的约会/);
        assert.doesNotMatch(await preview.locator('.calendar-share-text').textContent(), /取消的约会/);
        page.removeAllListeners('dialog');
        page.on('dialog', dialog => dialog.accept());
        await confirm.click();
        await page.waitForFunction(() => db.characters[0].history.length === 1);
        await preview.waitFor({ state: 'hidden' });
        const sent = await page.evaluate(() => db.characters[0].history[0].calendar.text);
        assert.match(sent, /正常的约会/);
        assert.doesNotMatch(sent, /取消的约会/);
        console.log('PASS F-102 cancelled activities stay out of preview and delivery');

        await shareDay();
        await preview.getByRole('checkbox').check();
        await page.evaluate(async () => {
            const event = UvUCalendar.state().events.find(event => event.title === '测试纪念日');
            await UvUCalendar.removeEvent(event.id, event.rev);
        });
        await confirm.click();
        await page.waitForFunction(() => document.querySelector('#calendar-share-preview .calendar-feedback')
            ?.textContent.includes('重新打开分享预览'));
        assert.equal(await page.evaluate(() => db.characters[0].history.length), 1);
        console.log('PASS F-105 deleted anniversary invalidates its open share preview');
        const periodDay = await page.evaluate(() => {
            document.getElementById('calendar-share-preview').dismissForward();
            document.getElementById('environment-calendar').dismissForward();
            return UvUCalendar.today();
        });
        const mood = await page.evaluate(async date => {
            return UvUCalendar.saveMood({ owner: 'user', date, mood: 'happy', note: '先新增' });
        }, periodDay);
        await page.clock.setFixedTime(new Date('2026-11-12T04:01:00Z'));
        await page.evaluate(date => UvUCalendar.saveMood({ owner: 'user', date, mood: 'sad', note: '后新增' }), periodDay);
        await page.clock.setFixedTime(new Date('2026-11-12T04:02:00Z'));
        await page.evaluate(async original => {
            await UvUCalendar.saveMood({ ...original, note: '先新增后编辑' }, original);
            localStorage.setItem('uvu-calendar-view.v1', JSON.stringify({
                date: original.date, month: original.date.slice(0, 7), side: 'character:calendar-audit', mode: 'mood'
            }));
            openEnvironmentCalendar();
        }, mood);
        assert.match(await calendar.locator('.calendar-mood-record').first().textContent(), /先新增后编辑/);
        const shareMood = calendar.getByRole('button', { name: '分享我的心情', exact: true });
        if (!await shareMood.isVisible()) await calendar.locator('.draft-calendar-actions > summary').click();
        await shareMood.click();
        await page.waitForFunction(() => db.characters[0].history.length === 2);
        assert.match(await page.evaluate(() => db.characters[0].history.at(-1).calendar.text), /先新增后编辑/);
        assert.deepEqual(errors, []);
        console.log('PASS F-103 mood share matches the most recently edited entry shown first');
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
