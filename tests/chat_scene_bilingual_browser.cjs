const assert = require('node:assert/strict');
const { fullApp } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    try {
        const { page, errors } = await app.page();
        page.setDefaultTimeout(8000);
        await page.evaluate(async () => {
            const chat = {
                id: 'bilingual-scene', realName: '许见青', remarkName: '许见青', myName: '我', myRemarkName: '小鱼',
                avatar: '', myAvatar: '', maxMemory: 20, persona: '', myPersona: '', worldBookIds: [], memoryJournals: [],
                bilingualModeEnabled: true, bilingualBubbleStyle: 'under', history: []
            };
            db.characters = [chat]; db.groups = []; db.worldBooks = []; db.backupReminderSettings = { enabled: false };
            ensureAllChatArchives(); await saveData(); openChatRoom(chat.id, 'private');
            const message = {
                id: 'scene-message', role: 'assistant', timestamp: Date.now(), content: '',
                scene: { version: 1, sessionId: 'manual-test', turnId: 'scene-message', revision: 0,
                    restoreContent: '[许见青的消息：Hello「你好」]',
                    blocks: [{ id: 'scene-part', kind: 'dialogue', text: 'Hello「你好」' }] }
            };
            UvUScene.sync(message);
            const userMessage = {
                id: 'scene-user-quote', role: 'user', timestamp: Date.now() + 1, content: '',
                scene: { version: 1, sessionId: 'manual-test', turnId: 'scene-user-quote', revision: 0,
                    restoreContent: '[小鱼的消息：I saw 「你好」]',
                    blocks: [{ id: 'scene-user-part', kind: 'dialogue', text: 'I saw 「你好」' }] }
            };
            UvUScene.sync(userMessage); chat.history.push(message, userMessage); renderMessages();
        });
        const bilingual = page.locator('[data-id="scene-message"] .bilingual-bubble');
        assert.equal(await bilingual.count(), 1, '旁白对白双语内容仍使用双语气泡');
        assert.equal(await bilingual.locator('.bubble-content').textContent(), 'Hello', '默认只显示原文');
        const translation = page.locator('[data-id="scene-message"] .translation-text');
        assert.equal(await translation.isHidden(), true, '翻译初始隐藏');
        await bilingual.click();
        await translation.waitFor({ state: 'visible' });
        assert.equal(await translation.textContent(), '你好');
        assert.equal(await page.locator('[data-id="scene-user-quote"] .bilingual-bubble').count(), 0, '普通用户引号内容不按角色翻译格式拆分');
        assert.equal(await page.locator('[data-id="scene-user-quote"] .bubble-content').textContent(), 'I saw 「你好」');
        await page.evaluate(() => renderMessages());
        assert.equal(await page.locator('[data-id="scene-message"] .translation-text').isHidden(), true, '重新渲染后恢复折叠状态');
        assert.deepEqual(errors, []);
        console.log('PASS full-app narration dialogue preserves bilingual source-first and click-to-reveal behavior');
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
