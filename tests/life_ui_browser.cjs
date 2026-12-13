'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fullApp, root, stableUI } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    const out = process.env.UVU_TEST_OUTPUT_DIR ? path.join(process.env.UVU_TEST_OUTPUT_DIR, 'life-ui') : path.join(root, 'outputs/life-ui');
    fs.mkdirSync(out, { recursive: true });
    try {
        const { page, errors } = await app.page();
        const externalRequests = [];
        page.on('request', request => {
            if (!request.url().startsWith(app.origin) && !request.url().startsWith('data:') && !request.url().startsWith('blob:')) externalRequests.push(request.url());
        });
        await page.setViewportSize({ width: 360, height: 740 });
        await page.evaluate(async () => {
            const chat = { id: 'life-ui-char', realName: '小禾', remarkName: '小禾', myName: '我', maxMemory: 20, history: [], memoryJournals: [] };
            const other = { id: 'life-ui-other', realName: '阿屿', remarkName: '阿屿', myName: '我', maxMemory: 20, history: [], memoryJournals: [] };
            db.characters = [chat, other];
            await saveData();
            await UvULifeBus.saveSettings({ internal: true, chatContext: false });
            const owner = UvUCalendar.owner(chat), day = UvUCalendar.today();
            await UvUCalendar.saveEvent({ owner, title: '晚间散步', start: day, time: '19:00', endTime: '20:00', repeat: 'none' });
            await UvULifeBus.publish({ owner, type: 'music.playback.started', source: { app: 'music', recordId: 'song-1' }, payload: { title: '雨天的歌', trackId: 'song-1' } });
            await UvULifeUI.open(chat);
            window.lifeBrowserChat = chat;
            await UvUCommunity.saveParticipants(chat, [UvUCalendar.owner(other)]);
        });
        await stableUI(page, '.uvu-life-panel');
        const daily = page.locator('.uvu-life-panel').first();
        assert.match(await daily.innerText(), /今日安排/);
        assert.match(await daily.innerText(), /晚间散步/);
        assert.match(await daily.innerText(), /听歌 雨天的歌/);
        assert.equal(await daily.evaluate(panel => panel.scrollWidth <= panel.clientWidth + 1), true);
        const dailyBounds = await daily.boundingBox();
        assert.ok(dailyBounds.width >= 328 && dailyBounds.width <= 331, 'today panel fits the standard 92vw width inside its dialog padding');
        assert.equal(Math.round(dailyBounds.height), 668, 'today panel uses the standard fixed height');
        assert.ok(await daily.evaluate(panel => panel.querySelector('.life-body').scrollHeight > panel.querySelector('.life-body').clientHeight), 'today content scrolls inside the fixed panel');
        await page.screenshot({ path: path.join(out, 'today-360.png') });

        await daily.getByRole('button', { name: '日终小结' }).click();
        const review = page.locator('.uvu-life-panel').last();
        await stableUI(page, '.uvu-life-panel[aria-label="日终小结"]');
        await review.getByLabel('日终小结内容').fill('今天散步并听了雨天的歌。');
        assert.equal(await page.evaluate(() => lifeBrowserChat.memoryJournals.length), 0, 'review draft alone does not write a journal');
        await review.getByRole('button', { name: '确认并加入日记' }).click();
        await page.waitForFunction(() => lifeBrowserChat.memoryJournals.some(item => item.source === 'life-day-review'));

        await page.evaluate(async () => {
            document.querySelectorAll('.message-forward-overlay[id^="life-panel-"]').forEach(overlay => overlay.dismissForward?.());
            await loadCommunityDetail();
        });
        await stableUI(page, '#community-detail-screen main.life-community');
        await page.locator('#community-detail-screen main.life-community .life-actions button').filter({ hasText: '发帖' }).click();
        const composer = page.locator('.uvu-life-panel').last();
        await stableUI(page, '.uvu-life-panel');
        const audience = composer.locator('section.panel-card .panel-switch-row');
        assert.equal(await audience.count(), 2, 'post visibility includes both configured character participants');
        assert.match(await audience.allInnerTexts().then(rows => rows.join(' ')), /小禾.*阿屿|阿屿.*小禾/);
        await composer.getByLabel('正文').fill('今天把日程和歌单都安排好了。');
        await composer.getByRole('button', { name: '确认发布' }).click();
        await page.getByText('今天把日程和歌单都安排好了。').waitFor();
        await page.screenshot({ path: path.join(out, 'community-360.png') });
        assert.deepEqual(errors, []);
        assert.deepEqual(externalRequests, [], 'opening and publishing local drafts does not make an external request');
        console.log('PASS 360px daily schedule, lazy event projection, explicit journal confirmation, role audience controls, community publish, no external request');
    } finally {
        await app.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
