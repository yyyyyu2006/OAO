const assert = require('node:assert/strict');
const { fullApp } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    try {
        const { page, errors } = await app.page();
        page.setDefaultTimeout(8000);
        await page.evaluate(async () => {
            const avatar = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><circle cx="24" cy="24" r="24" fill="#d4e5ef"/></svg>');
            const chat = {
                id: 'avatar-gesture', realName: '许见青', remarkName: '许见青', myName: '小鱼', myRemarkName: '小鱼', avatar, myAvatar: avatar,
                maxMemory: 20, persona: '', myPersona: '', worldBookIds: [], memoryJournals: [],
                patPatSettings: { characterEnabled: false, addressMode: 'nickname', selectedUserSuffix: '的发梢', userSuffixes: ['的发梢'] },
                history: [
                    { id: 'gesture-thought', role: 'assistant', isThinking: true, content: '<thinking>已保存思考</thinking>', timestamp: Date.now() - 2 },
                    { id: 'gesture-reply', role: 'assistant', content: '[许见青的消息：你好]', thinkingMessageId: 'gesture-thought', timestamp: Date.now() - 1 }
                ]
            };
            db.characters = [chat]; db.groups = []; db.worldBooks = []; db.backupReminderSettings = { enabled: false };
            ensureAllChatArchives(); await saveData(); openChatRoom(chat.id, 'private'); showPanel('none');
        });
        const avatar = page.locator('[data-id="gesture-reply"] [data-thinking-avatar]');
        await avatar.click();
        await page.locator('#char-thinking-dialog').waitFor({ state: 'visible' });
        assert.equal(await page.evaluate(() => db.characters[0].history.filter(message => message.isPatPatEvent).length), 0, '单击只查看思维链，不拍一拍');
        await page.locator('#char-thinking-dialog [aria-label="关闭思考内容"]').click();
        await avatar.tap();
        await page.waitForTimeout(80);
        await avatar.tap();
        await page.waitForFunction(() => db.characters[0].history.some(message => message.isPatPatEvent && message.patPat?.direction === 'user-to-char'));
        assert.equal(await page.locator('#char-thinking-dialog').count(), 0, '双击不打开思维链');
        assert.equal(await page.evaluate(() => db.characters[0].history.filter(message => message.isPatPatEvent).length), 1, '双击只创建一次拍一拍');
        assert.deepEqual(errors, []);
        console.log('PASS full-app avatar gesture separation: single click opens saved thinking; double click creates one pat event only');
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
