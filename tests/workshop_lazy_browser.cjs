const assert = require('node:assert/strict');
const { fullApp } = require('./helpers/full_app_browser.cjs');

const legacyUrl = 'https://legacy-image.example.invalid/v1/images/generations';
const workshopScript = /\/js\/(?:workshop(?:_html)?|modules\/image-workshop\/(?:settings|prompts|identity_ui|vibe|char))\.js$/;
const startupReady = () => window.__UvUStartupDiagnosticsReport?.phases.some(
    phase => phase.name === 'startup.init' && phase.status === 'completed');

async function seedLegacySettings(page) {
    await page.evaluate(async url => {
        await dataPersistenceQueue;
        db.workshopSettings = { provider: 'gpt', gptApiUrl: url, gptApiKey: 'fixture-image-key', gptModel: 'gpt-image-1' };
        db.characters = ['a', 'b'].map(id => ({
            id, realName: id, remarkName: id, myName: '我', maxMemory: 20, worldBookIds: [], history: [], memoryJournals: []
        }));
        await saveData();
    }, legacyUrl);
    await page.goto(new URL('?uvu-startup-diagnostics=1', page.url()).href, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(startupReady);
    await page.evaluate(() => { GuideSystem.cleanup(); GuideSystem.check = () => {}; });
}

async function openImageComposer(page, id = 'a') {
    await page.evaluate(id => openChatRoom(id, 'private'), id);
    if (!await page.locator('#chat-expansion-panel').evaluate(panel => panel.classList.contains('visible'))) {
        await page.locator('#toggle-expansion-btn').click();
    }
    await page.locator('#photo-video-btn').click();
    await page.locator('#pv-mode-ai').check();
    return page.locator('#send-pv-modal');
}

(async () => {
    const app = await fullApp();
    async function check(name, run) {
        const fixture = await app.page();
        try {
            await run(fixture.page);
            assert.deepEqual(fixture.errors, []);
            console.log('PASS ' + name);
        } finally {
            await fixture.context.close();
        }
    }
    try {
        await check('migrates legacy settings and generates chat and reader images before loading the workshop', async page => {
            const uiRequests = [];
            page.on('request', req => { if (workshopScript.test(new URL(req.url()).pathname)) uiRequests.push(req.url()); });
            await seedLegacySettings(page);
            const settings = await page.evaluate(async () => {
                await dataPersistenceQueue;
                const disk = (await dexieDB.globalSettings.get('workshopSettings')).value;
                return {
                    provider: disk.provider,
                    selectedUrl: disk.apiPresets.gpt.find(p => p.id === disk.activeApiPresetId.gpt).url,
                    selectedKey: disk.apiPresets.gpt.find(p => p.id === disk.activeApiPresetId.gpt).key,
                    standard: disk.llmPresetGroups.find(p => p.id === disk.activeLlmPresetGroupId).prompts.length,
                    gpt: disk.gptLlmPresetGroups.find(p => p.id === disk.activeGptLlmPresetGroupId).prompts.length,
                    tags: disk.gptTags.map(tag => tag.name)
                };
            });
            assert.deepEqual(settings, { provider: 'gpt', selectedUrl: legacyUrl, selectedKey: 'fixture-image-key',
                standard: 18, gpt: 18, tags: ['#人像#', '#截图#', '#软件界面#', '#生活拍照#'] });
            const image = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1]);
            const imageRequests = [];
            await page.route(legacyUrl, async route => {
                imageRequests.push({ body: route.request().postDataJSON(), header: route.request().headers().authorization });
                await route.fulfill({ json: { data: [{ b64_json: image }] } });
            });

            const modal = await openImageComposer(page);
            await modal.locator('#pv-text-input').fill('窗边的一杯茶');
            await modal.locator('#pv-confirm-preview').uncheck();
            await modal.getByRole('button', { name: '生成并发送', exact: true }).click();
            await page.waitForFunction(() => db.characters[0].history.some(item => item.parts?.some(part => part.type === 'image')));
            assert.equal(imageRequests[0].body.prompt, '窗边的一杯茶');

            let llmBody;
            await page.route('https://reader-llm.example.invalid/v1/chat/completions', async route => {
                llmBody = route.request().postDataJSON();
                await route.fulfill({ json: { choices: [{ message: {
                    content: '<image001><原文段落>窗边的茶杯</原文段落><image>a white teacup</image></image001>'
                } }] } });
            });
            await page.evaluate(async () => {
                await dexieDB.reader_books.put({ id: 'book', title: 'Fixture' });
                await dexieDB.reader_chapters.put({ id: 'chapter', bookId: 'book', index: 0, title: 'Chapter', content: '窗边的茶杯' });
                db.apiSettings = { ...db.apiSettings, url: 'https://reader-llm.example.invalid/v1', key: 'fixture-llm-key', model: 'fixture-llm', provider: 'newapi' };
                await switchScreen('reader-view-screen');
                await readerView.loadBook('book');
                document.getElementById('reader-generate-illustration-btn').click();
            });
            await page.locator('#reader-text-content .reader-inline-comment-icon').waitFor({ state: 'attached' });
            assert.equal(await page.evaluate(async () => (await dexieDB.reader_comments.toArray())[0].bookId), 'book');
            assert.ok(llmBody.messages.some(message => message.content.includes('小说插图专属格式')));
            assert.equal(imageRequests[1].body.prompt, 'a white teacup');
            assert.deepEqual(imageRequests.map(request => [request.body.model, request.header]), [
                ['gpt-image-1', 'Bearer fixture-image-key'], ['gpt-image-1', 'Bearer fixture-image-key']
            ]);
            assert.equal(await page.locator('#drawing-workshop-screen').count(), 0);
            assert.deepEqual(uiRequests, []);
        });

        await check('retains navigation on load failure and deduplicates retries and openings', async page => {
            await page.evaluate(() => { GuideSystem.check = () => {}; switchScreen('more-screen'); });
            let attempts = 0;
            let releaseRetry;
            const retryGate = new Promise(resolve => { releaseRetry = resolve; });
            const requests = new Map();
            page.on('request', req => {
                const path = new URL(req.url()).pathname;
                if (workshopScript.test(path)) requests.set(path, (requests.get(path) || 0) + 1);
            });
            await page.route('**/js/modules/image-workshop/prompts.js?*', async route => {
                attempts++;
                if (attempts === 1) return route.abort();
                await retryGate;
                return route.continue();
            });
            const menu = page.locator('[data-action="drawing-workshop"]');
            await menu.click();
            await page.getByText('绘图工坊暂时无法载入，请稍后重试', { exact: true }).waitFor();
            assert.equal(await page.locator('#more-screen.active').count(), 1);
            assert.equal(await page.locator('#drawing-workshop-screen').count(), 0);
            await menu.click();
            await menu.click();
            await page.evaluate(() => switchScreen('home-screen'));
            releaseRetry();
            await page.waitForFunction(() => workshopUiReady);
            assert.equal(await page.locator('#home-screen.active').count(), 1);
            assert.equal(await page.locator('#drawing-workshop-screen.active').count(), 0);
            await page.evaluate(() => switchScreen('more-screen'));
            await menu.click();
            await page.locator('#drawing-workshop-screen.active').waitFor();
            await page.locator('#workshop-char-tab-btn').click();
            assert.equal(await page.locator('#workshop-char-tab').isVisible(), true);
            assert.equal(requests.size, 7);
            for (const [path, count] of requests) assert.equal(count, path.endsWith('/prompts.js') ? 2 : 1, path);
        });

        await check('first open from chat discards a closed dialog and lends controls on reopen', async page => {
            await seedLegacySettings(page);
            let releaseScript;
            const gate = new Promise(resolve => { releaseScript = resolve; });
            await page.route('**/js/workshop_html.js?*', async route => {
                await gate;
                return route.continue();
            });
            let modal = await openImageComposer(page);
            await modal.getByRole('button', { name: '设置', exact: true }).click();
            const settings = page.locator('#draft-image-settings');
            await settings.getByRole('status').waitFor();
            await page.evaluate(() => openChatRoom('b', 'private'));
            await settings.waitFor({ state: 'detached' });
            releaseScript();
            await page.waitForFunction(() => workshopUiReady);
            assert.equal(await page.locator('#drawing-workshop-screen #workshop-api-url').count(), 1);
            assert.equal(await settings.count(), 0);
            modal = await openImageComposer(page, 'b');
            await modal.getByRole('button', { name: '设置', exact: true }).click();
            await settings.getByText('快速修改', { exact: true }).click();
            assert.equal(await settings.getByLabel('API 地址').inputValue(), legacyUrl);
            assert.equal(await page.locator('#drawing-workshop-screen #workshop-provider-gpt').isChecked(), true);
            await settings.getByRole('button', { name: '完成设置' }).click();
            assert.equal(await page.locator('#drawing-workshop-screen #workshop-api-url').count(), 1);
            await modal.getByRole('button', { name: '设置', exact: true }).click();
            await settings.getByRole('button', { name: '完整工坊设置' }).click();
            await page.locator('#drawing-workshop-screen.active').waitFor();
            assert.equal(await page.locator('#drawing-workshop-screen').count(), 1);
        });
    } finally {
        await app.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
