'use strict';
const assert = require('node:assert/strict');
const { fullApp, stableUI } = require('./helpers/full_app_browser.cjs');

(async () => {
    // One transient failure, then the normal local asset. No generation service or external image host.
    let attempts = 0, failRequest;
    const app = await fullApp({ handleRequest(req, res) {
        if (req.url.endsWith('?retry') && ++attempts === 1) {
            failRequest = () => res.writeHead(410, { 'Cache-Control': 'no-store' }).end();
            return true;
        }
    } });
    try {
        const { page, errors } = await app.page({ viewport: { width: 375, height: 812 } });
        page.setDefaultTimeout(6000);
        const url = app.origin + '/assets/home/default-friend.jpg';
        const preview = page.locator('#airdrop-preview-img');
        const container = page.locator('#airdrop-preview-container');
        const status = page.locator('#airdrop-preview-status');
        const save = page.locator('#airdrop-save-btn');
        const decoded = async () => {
            await preview.waitFor({ state: 'visible' });
            assert(await status.isHidden());
            assert(await save.isEnabled());
            return preview.evaluate(async el => { await el.decode(); return el.naturalWidth; });
        };
        const originalWidth = await page.evaluate(async url => {
            const avatar = 'assets/home/default-friend.jpg';
            db.characters = [{ id: 'a', realName: '林晚舟', remarkName: '林晚舟', myName: '我', avatar, myAvatar: avatar,
                history: [{ id: 'm', role: 'assistant', content: '午后的书店', timestamp: 1 }],
                worldBookIds: [], memoryJournals: [], maxMemory: 20 }];
            db.workshopSettings.rateLimit = 0;
            ensureAllChatArchives();
            await switchScreen('drawing-workshop-screen');
            const imageData = await parseImageResponse(new Response(JSON.stringify({ data: [{ url }] }),
                { headers: { 'Content-Type': 'application/json' } }));
            renderPreviewImage(imageData);
            const image = document.querySelector('#workshop-preview-area img');
            await image.decode();
            openChatRoom('a', 'private');
            GuideSystem.cleanup();
            window.generationCount = 0;
            generateTagsFromDescription = async () => 'bookshop';
            window.executeImageGeneration = async () => { generationCount++; return { imageData }; };
            await receiveAirDropPhoto('m');
            await document.getElementById('airdrop-accept-btn').onclick();
            return image.naturalWidth;
        }, url + '?image=one&size=original');
        assert(originalWidth > 0);
        await stableUI(page, '#airdrop-result-area');
        assert.equal(await decoded(), originalWidth);
        await container.click();
        await stableUI(page, '#full-image-modal');
        assert.equal(await page.locator('#full-image-view').getAttribute('src'), url + '?image=one&size=original');
        await page.locator('#close-full-image-btn').click();

        const data = await page.evaluate(async () => {
            const canvas = document.createElement('canvas');
            const data = canvas.toDataURL('image/jpeg');
            await saveAirDropPhoto('a', data);
            await saveAirDropPhoto('a', data.split(',')[1]);
            return data;
        });
        await page.locator('#airdrop-gallery-btn').click();
        const thumbnails = page.locator('#airdrop-history-grid input[type=image]');
        await thumbnails.nth(2).waitFor();
        assert.deepEqual((await thumbnails.evaluateAll(nodes => nodes.map(n => n.src))).sort(),
            [url + '?image=one&size=original', data, data].sort());
        await page.locator('#airdrop-history-grid input[src^="data:image/jpeg;"]').first().click();
        await stableUI(page, '#airdrop-result-area');
        assert(await decoded() > 0);
        const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#airdrop-save-btn').click()]);
        assert.match(download.suggestedFilename(), /^airdrop_\d+\.jpg$/);
        assert.equal(await download.failure(), null);

        // Hold the first response open to check that the previous image can't be saved or opened.
        const toolbarY = (await save.boundingBox()).y;
        await page.evaluate(src => showAirDropPreview({ image: src }, db.characters[0]), url + '?retry');
        await stableUI(page, '#airdrop-preview-container[aria-busy=true]');
        assert(await save.isDisabled());
        assert(await preview.isHidden());
        assert.match(await status.innerText(), /正在加载/);
        assert(Math.abs((await save.boundingBox()).y - toolbarY) < 1);
        await container.click();
        assert(await page.locator('#full-image-modal').isHidden());
        assert.equal(attempts, 1);
        failRequest();
        await status.filter({ hasText: '点按重试' }).waitFor();
        assert(await save.isDisabled());
        await container.click();
        assert.equal(await decoded(), originalWidth);
        assert.equal(attempts, 2);

        // A broken local record must not leave the next photo in the failed state.
        await page.evaluate(() => showAirDropPreview({ image: 'AQ==' }, db.characters[0]));
        await status.filter({ hasText: '数据无法读取' }).waitFor();
        assert(await save.isDisabled());
        await page.evaluate(src => showAirDropPreview({ image: src }, db.characters[0]), data);
        assert(await decoded() > 0);
        assert.equal(await container.getAttribute('aria-label'), '查看原图');
        assert.deepEqual(await page.evaluate(async () => [generationCount, await dexieDB.characterPhotos.count()]), [1, 3]);
        assert.deepEqual(errors, []);
        console.log('PASS AirDrop: workshop URL, fullscreen, album, data URL, bare JPEG, download, pending/failed photos, retry without regeneration and recovery');
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
