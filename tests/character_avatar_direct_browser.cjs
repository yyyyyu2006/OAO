const assert = require('node:assert/strict');
const path = require('node:path');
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
            db.apiSettings.secondary = { enabled: true, provider: 'newapi', url: 'https://test.invalid', key: 'fake', model: 'vision', routes: { imageRecognition: true } };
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
            window.avatarApiProof = [];
            window.recognizeStickerImage = async (_image, _signal, _purpose, config) => {
                window.avatarApiProof.push({ kind: 'recognition', url: config?.url, key: config?.key, model: config?.model });
                return '一张清晰的人像照片';
            };
            window.fetchAiResponse = async (config) => {
                window.avatarApiProof.push({ kind: 'decision', url: config?.url, key: config?.key, model: config?.model });
                return '{"action":"set_user_avatar","imageId":"message:photo:0","reason":"适合作为你的头像"}';
            };
            openCharacterAvatarSettings();
        }, image);

        const panel = page.locator('[data-gemini-panel="avatar"]');
        await panel.waitFor();
        await stableUI(page, '.gp-panel');
        const directPermission = panel.locator('[name="allowDirectUserAvatarChange"]');
        assert.equal(await directPermission.isChecked(), false, 'new direct-change permission defaults off');
        await directPermission.evaluate(input => input.click());
        await panel.getByRole('button', { name: '保存', exact: true }).click();
        await page.waitForFunction(() => !derivedChatWrites.has(db.characters[0]) && characterAvatarSettings(db.characters[0]).allowDirectUserAvatarChange === true);
        const report = await page.evaluate(async () => {
            const chat = db.characters[0];
            const changed = await checkCharacterAvatar(chat);
            return { changed, changedTo: chat.myAvatar, previous: chat.myAvatarPrevious, result: chat.avatarAutonomy.lastResult,
                proof: window.avatarApiProof };
        });
        assert.equal(report.changed, true, JSON.stringify(report));
        assert.match(report.changedTo, /^data:image\/(?:png|jpeg);base64,/);
        assert.equal(report.previous, 'https://test.invalid/user-old.png');
        const apiProof = await page.evaluate(() => window.avatarApiProof);
        assert.deepEqual(apiProof.map(item => item.kind), ['recognition', 'decision']);
        assert.ok(apiProof.every(item => item.url === 'https://test.invalid' && item.key === 'fake' && item.model === 'vision'), JSON.stringify(apiProof));

        const characterChange = await page.evaluate(async image => {
            const chat = db.characters[0];
            chat.avatarAutonomy = {
                ...characterAvatarSettings(chat), enabled: true, allowImageAnalysis: true,
                candidateSources: { user: true, character: false, generated: false },
                changePolicy: 'automatic', every: 100, lastRequestKey: '', lastChangedAt: 0,
                shareRecentChat: false
            };
            chat.history = [
                { id: 'proposal', role: 'assistant', content: '我们用双胞胎头像' },
                { id: 'photo', role: 'user', content: '', parts: [{ type: 'image', data: image }] },
                { id: 'accept', role: 'user', content: '那你换' }
            ];
            window.recognizeStickerImage = async () => '适合角色使用的照片';
            window.fetchAiResponse = async (_config, body) => {
                const payload = JSON.parse(body.messages[1].content);
                if (payload.explicitRequest?.intent !== 'role_offer_followup' || payload.explicitRequest?.proposalType !== 'character_proposed_matching_avatar') {
                    throw new Error('角色提出的配对头像没有进入副 API 判断请求');
                }
                if (Object.hasOwn(payload, 'recentChat')) throw new Error('近期聊天未授权却发送了原文');
                return '{"action":"set_avatar","imageId":"message:photo:0","reason":"已按配对头像提议更换"}';
            };
            return { before: chat.avatar, changed: await checkCharacterAvatar(chat), after: chat.avatar, result: chat.avatarAutonomy.lastResult };
        }, image);
        assert.equal(characterChange.changed, true);
        assert.notEqual(characterChange.after, characterChange.before);
        assert.match(characterChange.result, /^角色已自主更换头像：/);
        await panel.locator('[data-test-avatar]').click();
        await page.waitForTimeout(250);
        const avatarTestStatus = await page.locator('.derived-status').allTextContents();
        assert.ok(avatarTestStatus.some(text => text.includes('副 API 可用')), avatarTestStatus.join(' | '));

        await panel.locator('.gp-head>button').first().click();
        await page.evaluate(() => openCharacterAvatarSettings());
        await panel.waitFor({ state: 'visible' });
        assert.equal(await panel.locator('[data-restore-user]').isVisible(), true);
        await panel.getByRole('button', { name: '撤销上次换用户头像', exact: true }).click();
        await page.waitForFunction(() => db.characters[0].myAvatar === 'https://test.invalid/user-old.png' && db.characters[0].myAvatarPrevious === '');
        await page.waitForFunction(() => document.querySelector('[data-restore-user]')?.hidden === true);
        assert.equal(await panel.locator('[data-restore-user]').isVisible(), false);
        await panel.locator('[name="allowUserAvatarChange"]').evaluate(input => input.click());
        await panel.getByRole('button', { name: '保存', exact: true }).click();
        await page.waitForFunction(() => !derivedChatWrites.has(db.characters[0]) && characterAvatarSettings(db.characters[0]).allowUserAvatarChange === true);
        const suggestion = await page.evaluate(async () => {
            const chat = db.characters[0];
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 96;
            const paint = canvas.getContext('2d');
            paint.fillStyle = '#2a763c';
            paint.fillRect(0, 0, 96, 96);
            chat.history.push({ id: 'manual-photo', role: 'user', content: '', timestamp: Date.now() + 10,
                parts: [{ type: 'image', data: canvas.toDataURL('image/png') }] });
            window.fetchAiResponse = async () => '{"action":"suggest_user_avatar","imageId":"message:manual-photo:0","reason":"合成测试建议"}';
            await checkCharacterAvatar(chat, true);
            return { pending: chat.avatarAutonomy.pendingSuggestion?.target, result: chat.avatarAutonomy.lastResult,
                readable: Boolean(await getCharacterAvatarSuggestion(chat)) };
        });
        assert.equal(suggestion.pending, 'user', JSON.stringify(suggestion));
        assert.equal(suggestion.readable, true, JSON.stringify(suggestion));
        await panel.locator('.gp-head>button').first().click();
        await page.evaluate(() => openCharacterAvatarSettings());
        await panel.getByRole('button', { name: '确认更换我的头像', exact: true }).click();
        const undo = panel.getByRole('button', { name: '撤销上次换用户头像', exact: true });
        await undo.waitFor({ state: 'visible' });
        const persisted = await page.evaluate(async () => {
            const { myAvatar, myAvatarPrevious, myAvatarUndoFingerprint } = await dexieDB.characters.get('avatar-direct-browser');
            return { hasNewAvatar: myAvatar.startsWith('data:image/'), myAvatarPrevious, myAvatarUndoFingerprint };
        });
        assert.equal(persisted.hasNewAvatar, true);
        assert.equal(persisted.myAvatarPrevious, 'https://test.invalid/user-old.png');
        assert.ok(persisted.myAvatarUndoFingerprint);
        await undo.click();
        await undo.waitFor({ state: 'hidden' });
        assert.equal(await page.evaluate(async () => (await dexieDB.characters.get('avatar-direct-browser')).myAvatar), persisted.myAvatarPrevious);
        console.log('PASS F-164: confirming a suggestion keeps undo available and restores the original avatar in IndexedDB');
        await page.setViewportSize({ width: 320, height: 640 });
        await stableUI(page, '.gp-panel');
        const bounds = await panel.evaluate(element => {
            const rect = element.getBoundingClientRect();
            const body = element.querySelector('.gp-body');
            const bodyRect = body.getBoundingClientRect();
            const overflowing = [...body.querySelectorAll('*')].filter(el => {
                const r = el.getBoundingClientRect();
                return r.width && r.right > bodyRect.right + 1;
            }).map(el => ({ tag: el.tagName, className: String(el.className), width: el.getBoundingClientRect().width }));
            return { left: rect.left, right: rect.right, width: rect.width, client: body.clientWidth,
                scroll: body.scrollWidth, overflowing };
        });
        assert(bounds.left >= 0 && bounds.right <= 320, 'avatar settings stay within a narrow viewport');
        assert.ok(bounds.scroll <= bounds.client + 1, 'avatar settings do not create horizontal overflow: ' + JSON.stringify(bounds));
        await panel.locator('.gp-disclosure > summary').filter({ hasText: '判断设置' }).click();
        const choices = panel.locator('.avatar-candidate-actions').first();
        const preferred = choices.getByRole('radio', { name: '仅此图' });
        for (const width of [320, 390]) {
            await page.setViewportSize({ width, height: 844 });
            await preferred.scrollIntoViewIfNeeded();
            const box = await preferred.evaluate(input => {
                const range = document.createRange();
                range.selectNode(input.nextSibling);
                const text = range.getBoundingClientRect();
                const radio = input.getBoundingClientRect();
                return { radioRight: radio.right, textLeft: text.left, delta: Math.abs(radio.y + radio.height / 2 - text.y - text.height / 2) };
            });
            assert.ok(box.radioRight < box.textLeft && box.delta < 3, width + 'px: radio and label align ' + JSON.stringify(box));
            if (process.env.UVU_BROWSER_OUTPUT_DIR) {
                await choices.screenshot({ path: path.join(process.env.UVU_BROWSER_OUTPUT_DIR, 'avatar-candidate-' + width + '.png') });
            }
        }
        await preferred.check();
        await choices.getByRole('checkbox', { name: '排除' }).check();
        assert.equal(await preferred.isChecked(), false);
        assert.equal(await panel.getByRole('radio', { name: '由角色在全部可用图片中选择' }).isChecked(), true);
        assert.deepEqual(errors, []);
        console.log('PASS user-avatar direct permission defaults off, persists on opt-in, changes only after explicit request, saves through the app, and remains usable at 320px.');
    } finally {
        await app.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
