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
            await user.getByText('已保存', { exact: true }).waitFor();
            const fixture = async (width, height, mime = 'image/png') => Buffer.from(await page.evaluate(async ([width, height, mime]) => {
                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                const context = canvas.getContext('2d');
                ['red', 'green', 'blue'].forEach((color, index) => {
                    context.fillStyle = color;
                    if (width > height) context.fillRect(width * index / 3, 0, width / 3, height);
                    else context.fillRect(0, height * index / 3, width, height / 3);
                });
                const image = await new Promise(resolve => canvas.toBlob(resolve, mime));
                return [...new Uint8Array(await image.arrayBuffer())];
            }, [width, height, mime]));
            await page.evaluate(() => {
                window.identityTestPixels = async (blob, horizontal = false) => {
                    const bitmap = await createImageBitmap(blob);
                    const canvas = document.createElement('canvas');
                    canvas.width = bitmap.width;
                    canvas.height = bitmap.height;
                    const context = canvas.getContext('2d');
                    context.drawImage(bitmap, 0, 0);
                    bitmap.close();
                    const colors = [0.1, 0.5, 0.9].map(position => {
                        const x = Math.floor(canvas.width * (horizontal ? position : 0.5));
                        const y = Math.floor(canvas.height * (horizontal ? 0.5 : position));
                        const rgba = context.getImageData(x, y, 1, 1).data;
                        if (rgba[3] === 0) return 'transparent';
                        const rgb = rgba.slice(0, 3);
                        return ['red', 'green', 'blue'][rgb.indexOf(Math.max(...rgb))];
                    });
                    return [canvas.width, canvas.height, colors];
                };
            });
            const file = await fixture(400, 1200);
            await user.locator('[data-identity-upload]').first().setInputFiles({ name: 'fixture.png', mimeType: 'image/png', buffer: file });
            await user.getByText('主图', { exact: true }).waitFor();
            assert.equal(await user.locator('.identity-lock-asset').count(), 3);
            const preview = user.getByRole('button', { name: '查看参考图 1' });
            const dialog = page.getByRole('dialog', { name: '参考图预览' });
            await preview.click();
            await dialog.getByText('生图正在使用完整参考图。').waitFor();
            const displayed = await dialog.locator('img').evaluate(async image => {
                await image.decode();
                return [image.naturalWidth, image.naturalHeight, getComputedStyle(image).objectFit];
            });
            assert.deepEqual(displayed, [341, 1024, 'contain']);
            const sourceBeforeCrop = await preview.locator('img').getAttribute('src');
            const screenshots = process.env.UVU_IDENTITY_SCREENSHOTS;
            if (screenshots) await page.screenshot({ path: screenshots + '/full-' + width + '.png' });
            await page.keyboard.press('Escape');
            await dialog.waitFor({ state: 'hidden' });
            assert.equal(await preview.evaluate(button => document.activeElement === button), true);
            await preview.click();
            await dialog.getByRole('button', { name: '裁切用于生图' }).click();
            const viewport = dialog.locator('.identity-lock-crop-viewport');
            await viewport.focus();
            for (let step = 0; step < 21; step++) await page.keyboard.press('ArrowDown');
            if (screenshots) await page.screenshot({ path: screenshots + '/crop-' + width + '.png' });
            await dialog.getByRole('button', { name: '保存裁切' }).click();
            await page.waitForFunction(source => {
                const picture = document.querySelector('#workshop-user-identity-lock img[data-object-url]');
                return picture && picture.src !== source;
            }, sourceBeforeCrop);
            const full = [341, 1024, ['red', 'green', 'blue']];
            const cropped = [341, 341, ['red', 'red', 'red']];
            const state = await page.evaluate(async () => {
                const plan = await UvUIdentityLock.requestPlan('{{user}} 和 {{测试角色}}', db.workshopSettings);
                const [asset] = plan[0].assets;
                const cache = await storageExportMediaCache();
                storageValidateModules({ mediaCache: cache });
                const invalid = structuredClone(cache);
                invalid.tables.workshopIdentityAssets[0].crop.x = 1;
                try {
                    storageValidateModules({ mediaCache: invalid });
                    throw new Error('Accepted an invalid selection');
                } catch (error) {
                    if (!error.message.includes('.crop')) throw error;
                }
                await UvUIdentityLock.deleteSubject('user', 'uvu-local-user');
                await storageCommitImport({ other: true }, { mediaCache: cache });
                const [restored] = await UvUIdentityLock.listAssets('user:uvu-local-user');
                return {
                    subjects: plan.map(entry => entry.subject.id),
                    original: await identityTestPixels(restored.blob),
                    crop: await identityTestPixels(await UvUIdentityLock.prepareEditReference(restored)),
                    idKept: restored.id === asset.id,
                    overflow: document.getElementById('workshop-char-tab').scrollWidth > document.getElementById('workshop-char-tab').clientWidth
                };
            });
            assert.deepEqual(state, { subjects: ['uvu-local-user'], original: full, crop: cropped, idKept: true, overflow: false });
            await page.locator('.identity-lock-details summary').click();
            await page.locator('.identity-lock-details').getByRole('switch').check();
            await page.locator('.identity-lock-details').getByText('已开启', { exact: true }).waitFor();
            const square = await fixture(1024, 1024);
            const wide = await fixture(1200, 480);
            const character = page.locator('.identity-lock-details');
            await character.locator('[data-identity-upload]').first().setInputFiles({ name: 'old.png', mimeType: 'image/png', buffer: square });
            await character.getByText('主图', { exact: true }).waitFor();
            const legacyId = await page.evaluate(async () => {
                const [asset] = await UvUIdentityLock.listAssets('char:lock-char');
                const { originalPreserved, ...legacy } = asset;
                await dexieDB.workshopIdentityAssets.put(legacy);
                const mediaCache = await storageExportMediaCache();
                storageValidateModules({ mediaCache });
                await UvUIdentityLock.deleteSubject('char', 'lock-char');
                await storageCommitImport({ other: true }, { mediaCache });
                const [restored] = await UvUIdentityLock.listAssets('char:lock-char');
                if (restored.id !== asset.id || restored.originalPreserved !== undefined || restored.width !== 1024 || restored.height !== 1024) {
                    throw new Error('Legacy reference did not round-trip');
                }
                return asset.id;
            });
            const characterPreview = character.getByRole('button', { name: '查看参考图 1' });
            const previousSource = await characterPreview.locator('img').getAttribute('src');
            await characterPreview.click();
            await dialog.getByText(/旧版只保存了方图/).waitFor();
            await dialog.locator('input[type=file]').setInputFiles({ name: 'wide.png', mimeType: 'image/png', buffer: wide });
            await page.waitForFunction(previous => {
                const picture = document.querySelector('.identity-lock-details img[data-object-url]');
                return picture?.src && picture.src !== previous && picture.complete && picture.naturalHeight === 410;
            }, previousSource, { timeout: 5000 });
            const replacement = await page.evaluate(async () => {
                const [asset] = await UvUIdentityLock.listAssets('char:lock-char');
                const profile = await UvUIdentityLock.getProfile('char', 'lock-char');
                return [asset.id, profile.primaryAssetId, await identityTestPixels(asset.blob, true)];
            });
            assert.deepEqual(replacement, [legacyId, legacyId, [1024, 410, ['red', 'green', 'blue']]]);
            if (width === 390) {
                await page.evaluate(() => {
                    Object.assign(db.characters[0], { history: [], maxMemory: 10, worldBookIds: [], memoryJournals: [], myName: '我' });
                    Object.assign(db.workshopSettings, { provider: 'gpt', gptModel: 'gpt-image-2',
                        gptApiUrl: 'https://fixture.invalid/v1', gptApiKey: 'fixture', apiPresets: {} });
                    const fetchOriginal = window.fetch.bind(window);
                    window.identityTestRequests = [];
                    window.fetch = async (url, options) => {
                        if (url === 'https://fixture.invalid/ai/generate-image') {
                            const [image] = JSON.parse(options.body).parameters.director_reference_images;
                            const png = new Blob([Uint8Array.from(atob(image), byte => byte.charCodeAt(0))], { type: 'image/png' });
                            identityTestRequests.push({ pixels: await identityTestPixels(png) });
                            return new Response(png, { headers: { 'Content-Type': 'image/png' } });
                        }
                        if (url !== 'https://fixture.invalid/v1/images/edits') return fetchOriginal(url, options);
                        const pixels = await Promise.all(options.body.getAll('image[]').map(file => identityTestPixels(file)));
                        identityTestRequests.push({ pixels, prompt: options.body.get('prompt') });
                        const canvas = document.createElement('canvas');
                        canvas.width = canvas.height = 32;
                        canvas.getContext('2d').fillRect(0, 0, 32, 32);
                        return Response.json({ data: [{ b64_json: canvas.toDataURL().split(',')[1] }] });
                    };
                });
                await page.evaluate(() => executeImageGeneration(db.workshopSettings, 'Portrait of {{user}}'));
                assert.deepEqual(await page.evaluate(() => identityTestRequests[0].pixels), [cropped]);
                const sourceBeforeReset = await preview.locator('img').getAttribute('src');
                await preview.click();
                await dialog.getByRole('button', { name: '使用完整图' }).click();
                await page.waitForFunction(source => {
                    const picture = document.querySelector('#workshop-user-identity-lock img[data-object-url]');
                    return picture && picture.src !== source;
                }, sourceBeforeReset);
                assert.equal(await page.evaluate(async () => (await UvUIdentityLock.listAssets('user:uvu-local-user'))[0]?.crop), null);
                await page.evaluate(() => executeImageGeneration({
                    ...db.workshopSettings, provider: 'novelai', novelaiModel: 'nai-diffusion-4-5-full',
                    novelaiApiUrl: 'https://fixture.invalid/ai/generate-image', novelaiApiKey: 'fixture'
                }, 'Portrait of {{user}}'));
                assert.deepEqual(await page.evaluate(() => identityTestRequests[1].pixels), [1024, 1536, ['red', 'green', 'blue']]);
                await page.evaluate(() => {
                    openChatRoom('lock-char', 'private');
                    document.getElementById('photo-video-btn').click();
                });
                const modal = page.locator('#send-pv-modal');
                await modal.getByLabel('AI 生图', { exact: true }).check();
                await modal.locator('#pv-text-input').fill('Portrait of {{user}}');
                await modal.locator('#pv-confirm-preview').check();
                await modal.getByRole('button', { name: '生成预览', exact: true }).click();
                await modal.locator('#pv-generated-preview').waitFor({ timeout: 8000 });
                assert.equal(await modal.locator('[data-identity-field]').count(), 0);
                await modal.getByRole('button', { name: '确认发送', exact: true }).click();
                await modal.waitFor({ state: 'hidden', timeout: 8000 });
                const requests = await page.evaluate(() => identityTestRequests);
                const request = requests[2];
                assert.deepEqual(request.pixels, [full]);
                assert.match(request.prompt, /silver hair/);
                assert.equal(requests.length, 3);
                await page.evaluate(() => switchScreen('drawing-workshop-screen'));
            }
            if (width === 390) {
                const landscape = await fixture(1200, 400, 'image/jpeg');
                // Insert EXIF orientation 6 (90 degrees clockwise) into a browser-encoded JPEG.
                const exif = Buffer.from('ffe100224578696600004d4d002a00000008000101120003000000010006000000000000', 'hex');
                const rotated = Buffer.concat([landscape.subarray(0, 2), exif, landscape.subarray(2)]);
                await character.locator('[data-identity-upload]').first().setInputFiles({ name: 'rotated.jpg', mimeType: 'image/jpeg', buffer: rotated });
                await character.getByRole('button', { name: '查看参考图 2' }).waitFor();
                const image = await page.evaluate(async id => {
                    const assets = await UvUIdentityLock.listAssets('char:lock-char');
                    return identityTestPixels(assets.find(asset => asset.id !== id).blob);
                }, legacyId);
                assert.deepEqual(image, full);
            }
            await user.getByRole('button', { name: '移除参考图 1' }).click();
            await user.getByText('上传主图', { exact: true }).waitFor();
            assert.deepEqual(errors, []);
            console.log('Lock face full frame, crop, backup and requests passed at ' + width + 'px');
            await context.close();
        }
    } finally {
        await app.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
