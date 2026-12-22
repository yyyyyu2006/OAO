const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fullApp, stableUI } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    try {
        const { page, context, errors } = await app.page({ viewport: { width: 360, height: 800 } });
        page.on('pageerror', error => console.error(error.stack));
        page.setDefaultTimeout(10000);
        await page.evaluate(() => document.addEventListener('pointerdown', () => {
            globalRescueClickCount = 0; globalRescueLastClickTime = 0;
        }, true));
        const out = process.env.UVU_BROWSER_OUTPUT_DIR;
        if (out) fs.mkdirSync(out, { recursive: true });
        const capture = async (selector, name) => {
            const panel = page.locator(selector);
            await stableUI(page, selector);
            assert.ok(await panel.evaluate(element => {
                const rect = element.getBoundingClientRect();
                return rect.left >= -1 && rect.right <= innerWidth + 1 &&
                    element.scrollWidth <= element.clientWidth + 1;
            }), name + ' overflow');
            if (out) await page.screenshot({ path: path.join(out, name + '.png') });
        };
        await page.evaluate(async () => {
            const chat = { id: 'memory-batch2', realName: '晴', myName: '我', myPersona: '独立身份', maxMemory: 20,
                history: [{ id: 'question', role: 'user', content: '[我的消息：下班去哪喝咖啡？]', timestamp: 10 }],
                memoryJournals: [{ id: 'cafe', title: '下班后的咖啡路线', content: '旧约定是去东桥的咖啡馆。', range: { start: 0, end: 0 } }],
                autoMemorySettings: { vectorSearchEnabled: true, vectorThreshold: .8, keepRecent: 100 },
                characterMemos: { notes: [], settings: { enabled: true, useContext: true } } };
            db.characters = [chat]; db.cotSettings = { enabled: false };
            db.apiSettings = { provider: 'newapi', url: 'https://fixture.invalid/v1', key: 'fixture', model: 'chat', streamEnabled: false };
            db.vectorMemoryApiSettings = { provider: 'newapi', url: 'https://fixture.invalid/v1', key: 'fixture', embeddingModel: 'fixed' };
            ensureAllChatArchives(); await saveData(); openChatRoom(chat.id, 'private'); GuideSystem.cleanup();
            scheduleAutoMemory = () => {};
            window.sent = []; window.queries = 0;
            requestMemoryEmbedding = async () => { window.queries++; return [1, 0]; };
            requestMemoryEmbeddings = async items => items.map(() => [1, 0]);
            const nativeFetch = window.fetch;
            window.fetch = async (url, init) => {
                if (!String(url).startsWith('https://fixture.invalid/')) return nativeFetch(url, init);
                sent.push(init.body);
                return Response.json({ choices: [{ message: { content: '[晴的消息：知道了]' } }] });
            };
            document.getElementById('vector-memory-settings-btn').click();
        });
        const vector = page.locator('#auto-memory-modal');
        await vector.locator("details > summary").filter({ hasText: /^检索质量/ }).click();
        for (const required of ['vectorEvidenceRefinementEnabled', 'vectorFeedbackOrderEnabled', 'vectorReuseRegeneration']) {
            const checkbox = page.locator('input[name='+required+']');
            assert.equal(await checkbox.isChecked(), false);
            await checkbox.check();
        }
        await capture('#auto-memory-modal .uvu-am-dialog', 'vector-settings-360');
        await vector.locator('.uvu-am-footer button[type=submit]').click();
        await page.waitForFunction(() => db.characters[0].autoMemorySettings.vectorReuseRegeneration === true);
        await vector.waitFor({ state: 'hidden' });

        await page.evaluate(() => openCharacterMemos(db.characters[0]));
        await page.getByRole('button', { name: '写短便签', exact: true }).click();
        const editor = page.locator('#character-memo-editor');
        const sendPermission = editor.getByRole('switch', { name: '允许命中时发送给当前聊天模型' });
        assert.equal(await sendPermission.isChecked(), false);
        await editor.getByLabel('短便签正文（最多 50 字）').fill('我想先找靠窗、安静的位置，方便下班之后坐下来整理今天的工作。');
        await editor.getByLabel('关键词（最多 10 个，逗号分隔）').fill('咖啡，ＣＡＦ');
        await sendPermission.check();
        await capture('#character-memo-editor .message-forward-dialog', 'short-note-360');
        await editor.getByRole('button', { name: '保存', exact: true }).click();
        await editor.waitFor({ state: 'detached' });
        await page.evaluate(() => document.getElementById('character-memos-dialog').dismissForward());
        await page.evaluate(async () => {
            const chat = db.characters[0];
            const persisted = await dexieDB.characters.get(chat.id);
            if (!persisted.characterMemos?.notes[0]?.shortNote?.allowPrimary) throw Error('短便签授权没有保存');
            const backup = JSON.parse(JSON.stringify(storageExportChat(chat, true, true)));
            storageValidateModules({ characters: [backup] });
            if (JSON.stringify(backup.characterMemos.notes[0]) !== JSON.stringify(persisted.characterMemos.notes[0])) throw Error('备份遗漏短便签信息');
            UvURequestDiagnostics.setEnabled(true);
            await getAiReply(chat.id, 'private');
        });
        const snapshot = () => page.evaluate(() => ({
            calls: queries, body: sent.at(-1), hit: getVectorMemoryDiagnostics(db.characters[0]).resultCacheHit,
            userMessages: db.characters[0].history.filter(message => message.role === 'user').length,
            replies: db.characters[0].history.filter(message => message.role === 'assistant').length
        }));
        let last = await snapshot();
        assert.equal(last.calls, 1);
        assert.equal(last.replies, 1);
        assert.match(last.body, /靠窗、安静/);
        assert.match(last.body, /东桥/);

        await page.setViewportSize({ width: 390, height: 844 });
        const openReroll = async () => {
            await page.evaluate(() => { GuideSystem.cleanup(); document.getElementById('regenerate-btn').click(); });
            await page.locator('.regenerate-guidance-card').waitFor();
        };
        const sendReroll = async count => {
            await page.locator('.regenerate-guidance-card [data-action=reroll]').click();
            await page.waitForFunction(n => sent.length === n && !isGenerating, count);
            return snapshot();
        };
        await openReroll();
        await capture('.regenerate-guidance-card', 'regenerate-390');
        last = await sendReroll(2);
        assert.equal(last.calls, 1);
        assert.equal(last.hit, true);
        assert.equal(last.userMessages, 1);
        assert.equal(last.replies, 1);
        assert.match(last.body, /东桥/);
        await openReroll();
        await page.getByLabel('重新选择记忆', { exact: true }).check();
        last = await sendReroll(3);
        assert.equal(last.calls, 2);
        assert.equal(last.hit, false);
        assert.deepEqual(errors, []);
        await context.close();
        console.log('PASS 360px setup/editor, 390px regeneration dialog, real reroll, explicit reselect, persisted note and validated backup');
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
