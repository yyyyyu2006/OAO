'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { fullApp } = require('./helpers/full_app_browser.cjs');

async function main() {
    const assets = process.env.UVU_LIVE2D_TEST_ASSETS;
    if (!assets) throw new Error('Set UVU_LIVE2D_TEST_ASSETS to the isolated sample and runtime folder.');
    const app = await fullApp();
    try {
        const { page, context, errors } = await app.page({ viewport: { width: 320, height: 640 } });
        for (const [pattern, name] of [
            ['**/live2dcubismcore.min.js', 'live2dcubismcore.min.js'],
            ['**/pixi.min.js', 'pixi.min.js'],
            ['**/cubism4.min.js', 'cubism4.min.js'],
            ['**/fflate@0.8.2/umd/index.js', 'fflate.js']
        ]) await context.route(pattern, route => route.fulfill({ path: path.join(assets, name),
            contentType: 'application/javascript', headers: { 'Access-Control-Allow-Origin': '*' } }));
        await page.evaluate(async () => {
            db.desktopPetSettings = { enabled: true, shape: 'circle', sizePx: 64 };
            await saveData();
        });
        await page.reload();
        const pet = page.locator('#uvu-pet-button'), menu = page.locator('#uvu-pet-menu');
        const open = async () => {
            await pet.click();
            await menu.getByRole('button', { name: '互动', exact: true }).click();
            await menu.getByRole('button', { name: '回复表情与动画' }).click();
            await menu.locator('summary').click();
        };
        await open();
        const canvas = pet.locator('canvas');
        const state = menu.locator('[data-live2d-state]');
        await menu.getByLabel(/导入 Live2D/).setInputFiles({ name: 'bad.zip', mimeType: 'application/zip', buffer: Buffer.from('invalid') });
        await page.waitForFunction(() => !document.getElementById('uvu-pet-model-zip').disabled &&
            !document.querySelector('[data-live2d-state]').textContent.includes('正在加载'));
        assert.equal(await canvas.count(), 0);
        await menu.getByLabel(/导入 Live2D/).setInputFiles(path.join(assets, 'Hiyori-local-test.zip'));
        try { await canvas.waitFor({ timeout: 12000 }); }
        catch (error) { throw new Error(await state.textContent(), { cause: error }); }
        await menu.getByRole('button', { name: '播放模型动作' }).click();
        await page.screenshot({path: path.join(assets, 'live2d-320.png')});
        assert.equal(await pet.locator('img').isHidden(), true);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await canvas.waitFor({ state: 'detached' });
        assert.equal(await pet.locator('img').isVisible(), true);
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await canvas.waitFor();
        await page.reload();
        await canvas.waitFor();
        await open();
        await menu.getByRole('button', { name: '恢复图片' }).click();
        await canvas.waitFor({ state: 'detached' });
        await page.reload();
        assert.equal(await canvas.count(), 0);
        assert.deepEqual(errors, []);
        console.log('PASS Live2D real model import, action, reduced motion, reload, removal and fallback');
    } finally { await app.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
