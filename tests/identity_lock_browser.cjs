'use strict';
const assert = require('node:assert/strict');
const { fullApp } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    try {
        for (const width of [360, 390]) {
            const { page, context, errors } = await app.page({ viewport: { width, height: 844 } });
            await page.evaluate(async () => {
                db.characters = [{ id: 'lock-char', name: '测试角色', realName: '测试角色' }];
                db.workshopSettings.boundCharacters = [{ charId: 'lock-char', prompt: 'portrait' }];
                initWorkshopCharManagement();
                switchScreen('drawing-workshop-screen');
            });
            await page.locator('#workshop-char-tab-btn').click();
            const user = page.locator('#workshop-user-identity-lock');
            await user.getByRole('switch').check();
            await user.getByText('已开启', { exact: true }).waitFor();
            await user.getByRole('button', { name: '高还原 0.85' }).click();
            await page.waitForFunction(() => document.querySelector('#workshop-user-identity-lock output').value === '0.85');
            const anchor = user.getByText('固定外貌锚点词').locator('input');
            await anchor.fill('silver hair');
            await anchor.press('Tab');
            await page.waitForFunction(async () => (await UvUIdentityLock.getProfile('user', 'uvu-local-user'))?.anchorTraits === 'silver hair');
            const file = Buffer.from(await page.evaluate(async () => {
                const canvas = document.createElement('canvas');
                canvas.width = 80;
                canvas.height = 120;
                const context = canvas.getContext('2d');
                context.fillStyle = '#87adc4';
                context.fillRect(0, 0, 80, 120);
                const image = await new Promise(resolve => canvas.toBlob(resolve));
                return [...new Uint8Array(await image.arrayBuffer())];
            }));
            await user.locator('[data-identity-upload]').first().setInputFiles({ name: 'fixture.png', mimeType: 'image/png', buffer: file });
            await page.getByRole('dialog', { name: '参考图裁切预览' }).waitFor({ timeout: 5000 });
            await page.getByRole('button', { name: '确认并保存' }).click();
            await user.getByText('主图', { exact: true }).waitFor();
            assert.equal(await user.locator('.identity-lock-asset').count(), 3);
            await user.getByRole('button', { name: '裁切参考图 1' }).click();
            const crop = page.locator('.identity-lock-crop-modal[open]');
            await crop.waitFor({ timeout: 5000 });
            await page.keyboard.press('Escape');
            await crop.waitFor({ state: 'hidden', timeout: 5000 });
            const state = await page.evaluate(async () => {
                const plan = await UvUIdentityLock.requestPlan('{{user}} 和 {{测试角色}}', db.workshopSettings);
                const png = await UvUIdentityLock.prepareNovelReference(plan[0].assets[0].blob);
                const bitmap = await createImageBitmap(png);
                const cache = await storageExportMediaCache();
                storageValidateModules({ mediaCache: cache });
                const result = {
                    subjects: plan.map(entry => entry.subject.id),
                    dimensions: [bitmap.width, bitmap.height],
                    format: png.type,
                    backup: cache.tables.workshopIdentityAssets[0].imageData.startsWith('data:image/'),
                    overflow: document.getElementById('workshop-char-tab').scrollWidth > document.getElementById('workshop-char-tab').clientWidth
                };
                bitmap.close();
                return result;
            });
            assert.deepEqual(state, { subjects: ['uvu-local-user'], dimensions: [1024, 1536], format: 'image/png', backup: true, overflow: false });
            await page.locator('.identity-lock-details summary').click();
            await page.locator('.identity-lock-details').getByRole('switch').check();
            await page.waitForFunction(async () => (await UvUIdentityLock.getProfile('char', 'lock-char'))?.enabled === true);
            if (width === 390) {
                await page.evaluate(async () => {
                    const mediaCache = await storageExportMediaCache();
                    await UvUIdentityLock.deleteSubject('user', 'uvu-local-user');
                    await storageCommitImport({ other: true }, { mediaCache });
                    const restored = await UvUIdentityLock.requestPlan('{{user}}', db.workshopSettings);
                    if (restored[0]?.assets.length !== 1) throw new Error('Backup did not restore reference Blob');
                    Object.assign(db.characters[0], { history: [], maxMemory: 10, worldBookIds: [], memoryJournals: [], myName: '我' });
                    Object.assign(db.workshopSettings, { provider: 'gpt', gptModel: 'gpt-image-2',
                        gptApiUrl: 'https://fixture.invalid/v1', gptApiKey: 'fixture', apiPresets: {} });
                    const fetchOriginal = window.fetch.bind(window);
                    window.identityTestRequests = [];
                    window.fetch = async (url, options) => {
                        if (url !== 'https://fixture.invalid/v1/images/edits') return fetchOriginal(url, options);
                        identityTestRequests.push({ count: options.body.getAll('image[]').length, prompt: options.body.get('prompt') });
                        const canvas = document.createElement('canvas');
                        canvas.width = canvas.height = 32;
                        canvas.getContext('2d').fillRect(0, 0, 32, 32);
                        return Response.json({ data: [{ b64_json: canvas.toDataURL().split(',')[1] }] });
                    };
                    openChatRoom('lock-char', 'private');
                    document.getElementById('photo-video-btn').click();
                });
                const modal = page.locator('#send-pv-modal');
                await modal.getByLabel('AI 生图', { exact: true }).check();
                await modal.locator('#pv-text-input').fill('Portrait of {{user}}');
                await modal.locator('#pv-confirm-preview').check();
                await modal.getByRole('button', { name: '生成并发送', exact: true }).click();
                await modal.locator('#pv-generated-preview').waitFor({ timeout: 8000 });
                assert.equal(await modal.locator('[data-identity-field]').count(), 0);
                await modal.getByRole('button', { name: '确认发送', exact: true }).click();
                await modal.waitFor({ state: 'hidden', timeout: 8000 });
                const [request] = await page.evaluate(() => identityTestRequests);
                assert.equal(request.count, 1);
                assert.match(request.prompt, /silver hair/);
                assert.equal(await page.evaluate(() => identityTestRequests.length), 1);
                await page.evaluate(() => switchScreen('drawing-workshop-screen'));
            }
            await user.getByRole('button', { name: '移除参考图 1' }).click();
            await user.getByText('上传主图', { exact: true }).waitFor();
            assert.deepEqual(errors, []);
            console.log('Lock face actual workshop passed at ' + width + 'px');
            await context.close();
        }
    } finally {
        await app.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
