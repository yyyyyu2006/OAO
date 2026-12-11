const assert = require('node:assert/strict');
const { fullApp, stableUI } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    try {
        const { page, errors } = await app.page();
        const image = await page.evaluate(() => {
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 96;
            const context = canvas.getContext('2d');
            context.fillStyle = '#b9def5';
            context.fillRect(0, 0, 96, 96);
            context.fillStyle = '#181818';
            context.fillText('A', 42, 52);
            return canvas.toDataURL('image/png');
        });
        await page.evaluate(async image => {
            const chat = {
                id: 'avatar-direct-browser', realName: '测试角色', remarkName: '测试角色', myName: '我',
                persona: '温和细致。', avatar: '', myAvatar: 'https://test.invalid/user-old.png', history: [], memoryJournals: [],
                maxMemory: 20, worldBookIds: [], avatarAutonomy: {
                    enabled: true, allowImageAnalysis: true, candidateSources: { user: true },
                    changePolicy: 'confirm', every: 5
                }
            };
            db.characters = [chat]; db.groups = []; db.worldBooks = [];
            currentChatId = chat.id; currentChatType = 'private';
            ensureAllChatArchives(); await saveData(); openChatRoom(chat.id, 'private');
            chat.history = [{ id: 'photo', role: 'user', content: '', timestamp: Date.now(), parts: [{ type: 'image', data: image }] },
                { id: 'request', role: 'user', timestamp: Date.now() + 1, content: '把这张换成我的头像' }];
            window.recognizeStickerImage = async () => '一张清晰的人像照片';
            window.fetchAiResponse = async () => '{"action":"set_user_avatar","imageId":"message:photo:0","reason":"适合作为你的头像"}';
            openCharacterAvatarSettings();
        }, image);

        const panel = page.locator('[data-gemini-panel="avatar"]');
        await panel.waitFor();
        await stableUI(page, '.gp-panel');
        const directPermission = panel.locator('[name="allowDirectUserAvatarChange"]');
        assert.equal(await directPermission.isChecked(), false, 'new direct-change permission defaults off');
        await directPermission.evaluate(input => input.click());
        await panel.getByRole('button', { name: '保存', exact: true }).click();
        await page.waitForFunction(() => characterAvatarSettings(db.characters[0]).allowDirectUserAvatarChange === true);
        const report = await page.evaluate(async () => {
            const chat = db.characters[0];
            const changed = await checkCharacterAvatar(chat);
            return { changed, changedTo: chat.myAvatar, previous: chat.myAvatarPrevious };
        });
        assert.equal(report.changed, true);
        assert.match(report.changedTo, /^data:image\/(?:png|jpeg);base64,/);
        assert.equal(report.previous, 'https://test.invalid/user-old.png');
        await panel.locator('.gp-head>button').first().click();
        await page.evaluate(() => openCharacterAvatarSettings());
        await panel.waitFor({ state: 'visible' });
        assert.equal(await panel.locator('[data-restore-user]').isVisible(), true);
        await panel.getByRole('button', { name: '撤销上次换用户头像', exact: true }).click();
        await page.waitForFunction(() => db.characters[0].myAvatar === 'https://test.invalid/user-old.png' && db.characters[0].myAvatarPrevious === '');
        assert.equal(await panel.locator('[data-restore-user]').isVisible(), false);
        await page.setViewportSize({ width: 320, height: 640 });
        await stableUI(page, '.gp-panel');
        const bounds = await panel.evaluate(element => {
            const rect = element.getBoundingClientRect();
            const body = element.querySelector('.gp-body');
            return { left: rect.left, right: rect.right, width: rect.width, overflow: body.scrollWidth > body.clientWidth + 1 };
        });
        assert(bounds.left >= 0 && bounds.right <= 320, 'avatar settings stay within a narrow viewport');
        assert.equal(bounds.overflow, false, 'avatar settings do not create horizontal overflow');
        assert.deepEqual(errors, []);
        console.log('PASS user-avatar direct permission defaults off, persists on opt-in, changes only after explicit request, saves through the app, and remains usable at 320px.');
    } finally {
        await app.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
