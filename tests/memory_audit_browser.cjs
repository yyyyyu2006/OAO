const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fullApp, root, stableUI } = require('./helpers/full_app_browser.cjs');

function installShareFixture(mode) {
    const chat = db.characters.find(item => item.id === 'two-tab-audit');
    window.auditCalls = 0;
    window.auditAborted = false;
    fetchAiResponse = async (_config, _body, _headers, _endpoint, _stream, { signal }) => {
        window.auditCalls++;
        if (mode === 'hold') await new Promise(resolve => { window.releaseAudit = resolve; });
        if (mode === 'abort') await new Promise((resolve, reject) => {
            function cancel() {
                window.auditAborted = true;
                reject(signal.reason);
            }
            if (signal.aborted) cancel();
            else signal.addEventListener('abort', cancel, { once: true });
        });
        return '{"description":"测试图片","ocrText":""}';
    };
    window.auditShare = (id, bytes) => {
        const message = { id, role: 'user', content: '测试图', parts: [{ type: 'image', data: 'data:image/png;base64,YQ==' }] };
        chat.history.push(message);
        return UvUVisualMemory.saveImageShare({ chat, chatType: 'private', message,
            originalFile: new Blob([bytes], { type: 'image/png' }) });
    };
}

async function checkAnalysisAcrossTabs(app) {
    const { page, context } = await app.page();
    page.setDefaultTimeout(8000);
    await page.evaluate(async () => {
        db.characters = [{ id: 'two-tab-audit', realName: '测试角色', myName: '测试用户', history: [], maxMemory: 20 }];
        ensureAllChatArchives();
        Object.assign(db.apiSettings, {
            visualMemoryEnabled: true,
            secondary: { enabled: true, provider: 'newapi', url: 'https://fixture.invalid/v1', key: 'fixture', model: 'vision' }
        });
        await saveData();
    });

    const other = await context.newPage();
    other.setDefaultTimeout(8000);
    await other.clock.setFixedTime(new Date('2026-11-12T04:00:00Z'));
    await other.goto(app.origin, { waitUntil: 'domcontentloaded' });
    await other.waitForFunction(() => db.characters.some(item => item.id === 'two-tab-audit') &&
        document.getElementById('visual-memory-enabled')?.dataset.bound === 'true');
    await page.evaluate(installShareFixture, 'hold');
    await other.evaluate(installShareFixture, 'immediate');

    const original = await page.evaluate(() => window.auditShare('shared-first', 'identical original bytes'));
    await page.waitForFunction(() => window.auditCalls === 1);
    const duplicate = await other.evaluate(() => window.auditShare('shared-second', 'identical original bytes'));
    assert.equal(duplicate.mediaId, original.mediaId);
    assert.notEqual(duplicate.shareId, original.shareId);
    await other.evaluate(({ mediaId, shareId }) => UvUVisualMemory.retry(mediaId, shareId), duplicate);
    assert.equal(await other.evaluate(() => window.auditCalls), 0);
    assert.equal(await page.evaluate(() => dexieDB.visualMedia.count()), 1);
    assert.equal(await page.evaluate(() => dexieDB.visualShares.count()), 2);
    await page.evaluate(() => window.releaseAudit());
    await other.waitForFunction(async id => (await UvUVisualMemory.status(id))?.analysisStatus === 'ready', original.mediaId);
    await other.evaluate(({ mediaId, shareId }) => UvUVisualMemory.retry(mediaId, shareId), duplicate);
    assert.equal(await other.evaluate(() => window.auditCalls), 0);

    await other.evaluate(installShareFixture, 'abort');
    const active = await other.evaluate(() => window.auditShare('before-disable', 'distinct in-flight bytes'));
    await other.waitForFunction(() => window.auditCalls === 1);
    await page.evaluate(() => switchScreen('api-settings-screen'));
    await page.waitForFunction(() => document.getElementById('visual-memory-enabled')?.dataset.bound === 'true');
    await page.locator('#visual-memory-enabled').evaluate(input => {
        input.checked = false;
        input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForFunction(() => !UvUVisualMemory.enabled(), null, { polling: 50 });
    await other.waitForFunction(() => window.auditAborted, null, { polling: 50 });
    await other.waitForFunction(async id => (await UvUVisualMemory.status(id))?.analysisStatus === 'pending', active.mediaId);
    const blocked = await other.evaluate(() => window.auditShare('after-disable', 'new bytes after disable'));
    assert.equal(blocked, null);
    assert.equal(await other.evaluate(() => window.auditCalls), 1);
    assert.equal(await page.evaluate(() => dexieDB.visualShares.count()), 3);
    console.log('PASS two Chromium tabs: one analysis for identical bytes, shared disable aborts the active request and blocks later photo shares.');
}

async function checkChatConsentAcrossTabs(app) {
    const { page: settings, context } = await app.page();
    await settings.evaluate(async () => {
        const history = [
            { id: 'old-photo', role: 'user', content: '蓝色杯子旧照' },
            ...Array.from({ length: 8 }, (_, i) => ({ id: 'line-' + i, role: i % 2 ? 'user' : 'assistant', content: '中间对话 ' + i })),
            { id: 'query', role: 'user', content: '请放大上次的照片，也看看我的正面照，你觉得我剪短发怎么样？',
                parts: [{ type: 'image', data: 'data:image/png;base64,Y3VycmVudA==' }] }
        ];
        const chat = { id: 'consent-audit', realName: '测试角色', myName: 'User', maxMemory: 4, history, memoryJournals: [] };
        db.characters = [chat];
        ensureAllChatArchives();
        Object.assign(db.apiSettings, {
            provider: 'newapi', url: 'https://fixture.invalid/v1', key: 'fixture', model: 'vision', streamEnabled: false,
            visualMemoryEnabled: true, visualMemoryContextEnabled: true, visualReferenceAlbumEnabled: true, visualReferenceImageModelEnabled: true
        });
        db.apiSettings.visualImageModelApproval = UvUVisualMemoryContext.modelIdentity();
        db.vectorMemoryApiSettings = { provider: 'newapi', url: 'https://fixture.invalid/v1', key: 'fixture', embeddingModel: 'embed' };
        await saveData();
        const oldPhoto = new Blob(['old photo'], { type: 'image/png' });
        await dexieDB.visualMedia.put({ mediaId: 'old-media', sha256: 'fixture', originalBlob: oldPhoto, thumbnail: oldPhoto,
            analysisStatus: 'ready', description: '画面上有蓝色杯子', ocrText: '' });
        await dexieDB.visualShares.put({ shareId: 'old-share', mediaId: 'old-media', chatType: 'private', chatId: chat.id,
            archiveId: String(chat.activeArchiveId || 'default'), messageId: 'old-photo', attachmentIndex: 0, createdAt: Date.now() });
        await dexieDB.visualReferenceAlbum.put({ refId: 'portrait', ownerKey: 'identity:default', sha256: 'portrait', mime: 'image/png',
            originalBlob: new Blob(['reference portrait'], { type: 'image/png' }), tags: ['发型', '正面照'], note: '合成参考备注', enabled: true });
        requestMemoryEmbeddings = async texts => texts.map(() => [1, 0]);
        await UvUVisualMemoryRetrieval.rebuild(chat);
    });
    const chatPage = await context.newPage();
    const loadChat = async () => {
        await chatPage.clock.setFixedTime(new Date('2026-11-12T04:00:00Z'));
        await chatPage.goto(app.origin, { waitUntil: 'domcontentloaded' });
        await chatPage.waitForFunction(() => db.characters.some(char => char.id === 'consent-audit') &&
            document.getElementById('message-area')?.dataset.replyGesturesBound === 'true');
    };
    await loadChat();
    const capture = text => chatPage.evaluate(async text => {
        const nativeFetch = window.fetch;
        const turn = db.characters.find(char => char.id === 'consent-audit').history.at(-1);
        const original = turn.content;
        if (text) turn.content = text;
        let embeds = 0, body;
        requestMemoryEmbedding = async () => { embeds++; return [1, 0]; };
        window.fetch = async (url, options) => {
            if (!String(url).startsWith('https://fixture.invalid/')) return nativeFetch(url, options);
            body = options.body;
            return new Response(JSON.stringify({ choices: [{ message: { content: '' } }] }), { status: 200 });
        };
        try { await getAiReply('consent-audit', 'private', true); }
        finally { window.fetch = nativeFetch; turn.content = original; }
        const { messages } = JSON.parse(body);
        const system = messages[0].content;
        return { body, embeds, visual: system.includes('<visual_memory_context'), album: system.includes('<user_reference_context'),
            images: messages.flatMap(message => Array.isArray(message.content) ? message.content : [])
                .filter(part => part.type === 'image_url').map(part => part.image_url.url) };
    }, text);
    const currentImage = 'data:image/png;base64,Y3VycmVudA==';
    const before = await capture();
    assert.equal(before.embeds, 1);
    assert.equal(before.visual, true);
    assert.equal(before.album, true);
    assert.equal(before.images.length, 3);
    assert.ok(before.images.includes(currentImage));
    for (const phrase of [
        '之前那张照片别发原图，只用文字告诉我杯子是什么颜色',
        '之前那张照片不要再发，告诉我杯子是什么颜色',
        '上次的照片不用重新传，讲讲原图里的杯子',
        '之前那张照片不用给我看，告诉我原图里杯子什么颜色',
        '请不要附上那张旧照片，告诉我原图里杯子什么颜色'
    ]) {
        const refused = await capture(phrase);
        assert.equal(refused.visual, true, phrase);
        assert.match(JSON.parse(refused.body).messages[0].content, /画面上有蓝色杯子/, phrase);
        assert.deepEqual(refused.images, [currentImage], phrase);
    }
    const refusedBoth = await capture('不要展示我的照片。上次照片里的杯子是什么颜色？你觉得我的短发好看吗？');
    assert.equal(refusedBoth.visual, true);
    assert.equal(refusedBoth.album, false);
    assert.deepEqual(refusedBoth.images, [currentImage]);
    const disable = async (page, selector, permission) => {
        await page.evaluate(() => switchScreen('api-settings-screen'));
        await page.locator(selector).evaluate(input => {
            input.checked = false;
            input.dispatchEvent(new Event('change', { bubbles: true }));
        });
        await page.waitForFunction(async key => (await UvUVisualMemoryStorage.savedSettings())[key] === false, permission);
    };
    await disable(settings, '#visual-reference-image-model-enabled', 'visualReferenceImageModelEnabled');
    const textOnly = await capture();
    assert.equal(textOnly.visual, true);
    assert.equal(textOnly.album, true);
    assert.deepEqual(textOnly.images, [currentImage]);
    await disable(settings, '#visual-memory-context-enabled', 'visualMemoryContextEnabled');
    const noRecall = await capture();
    assert.equal(noRecall.embeds, 0);
    assert.equal(noRecall.visual, false);
    assert.equal(noRecall.album, true);
    assert.deepEqual(noRecall.images, [currentImage]);
    await disable(settings, '#visual-reference-album-enabled', 'visualReferenceAlbumEnabled');
    const off = await capture();
    assert.equal(off.album, false);
    assert.equal(off.visual, false);
    assert.deepEqual(off.images, [currentImage]);
    await loadChat();
    assert.equal(off.body, (await capture()).body);
    console.log('PASS two Chromium tabs: text-only requests and saved photo revocations prevent recalled attachments; the current user photo survives.');
}

(async () => {
    const app = await fullApp();
    try {
        const { page, errors, context } = await app.page();
        page.setDefaultTimeout(8000);
        await page.evaluate(async () => {
            document.addEventListener('pointerdown', () => { globalRescueClickCount = 0; globalRescueLastClickTime = 0; }, true);
            const chat = {
                id: 'audit', realName: '测试角色', myName: '测试用户', maxMemory: 20, worldBookIds: [],
                history: Array.from({ length: 12 }, (_, i) => ({
                    id: 'floor-' + i, role: i % 2 ? 'assistant' : 'user', content: '原始对话 ' + i, timestamp: Date.now() + i
                })),
                memoryJournals: [],
                autoMemorySettings: { enabled: true, keepRecent: 2, threshold: 4, batchSize: 4, mergeEnabled: false, mergeThreshold: 2, mergeBatchSize: 2 }
            };
            db.characters = [chat];
            ensureAllChatArchives();
            Object.assign(db.apiSettings, { provider: 'newapi', url: 'https://fixture.invalid/v1', key: 'fixture', model: 'fixture',
                visualMemoryEnabled: true, secondary: { enabled: false } });
            db.vectorMemoryApiSettings = { provider: 'newapi', url: 'https://fixture.invalid/v1', key: 'fixture', embeddingModel: 'embed' };
            requestMemoryEmbedding = async () => [1, 0];
            requestMemoryEmbeddings = async texts => texts.map(() => [1, 0]);
            fetchAiResponse = async config => config.model === 'vision'
                ? '{"description":"蓝色杯子测试","ocrText":""}'
                : '<title>测试约定</title><content>确认约定在星期天看电影。</content>';
            await saveData();
            if (!(await runAutoMemory(chat.id, 'private')).count || !(await runAutoMemory(chat.id, 'private')).count) throw Error('未生成待合并来源');
            chat.autoMemorySettings.mergeEnabled = true;
            chat.autoMemorySettings.summaryQualityReviewEnabled = true;
            const summary = await runAutoMemory(chat.id, 'private');
            if (summary.count !== 1) throw Error('大总结生成失败 ' + JSON.stringify(summary));
            const photo = { id: 'image-fixture', role: 'user', content: '[图片]', parts: [{ type: 'image', data: 'data:image/png;base64,YQ==' }], timestamp: Date.now() };
            chat.history.push(photo);
            await saveLibraryMemory(chat, { title: '手动收藏', content: '手动收藏仍然有效' });
            await saveData();
            await UvUVisualMemory.saveImageShare({ chat, chatType: 'private', message: photo,
                originalFile: new Blob(['fixture'], { type: 'image/png' }) });
            // Persist the same defaults a second tab would apply on first load.
            await loadData();
            await saveData();
            // The explicit calls above test summary generation. Keep background generation out of the reply fixture.
            scheduleAutoMemory = () => {};
            openChatRoom(chat.id, 'private');
            openMemoryLibrary();
        });
        await stableUI(page, '.memory-library');
        const promptExcerpt = async () => page.evaluate(() => generatePrivateSystemPrompt(db.characters[0]).match(/<memoir>[\s\S]*?<\/memoir>/)?.[0] || '');
        assert.match(await promptExcerpt(), /确认约定在星期天看电影/);
        const card = page.locator('.memory-library > .feature-dialog-card');
        await card.getByRole('button', { name: '设置', exact: true }).click();
        const settings = card.locator('.memory-library-tuning');
        await settings.locator(':scope > summary').click();
        const option = settings.getByRole('checkbox', { name: '大总结自动通过并引用' });
        assert.equal(await option.isChecked(), true);
        const screenshotDir = process.env.UVU_BROWSER_OUTPUT_DIR || path.join(root, 'outputs', 'memory-audit');
        fs.mkdirSync(screenshotDir, { recursive: true });
        const checkContainment = async () => assert.ok(await card.evaluate(el => {
            const rect = el.getBoundingClientRect();
            const body = el.querySelector('.mono-memory-body');
            return rect.left >= 0 && rect.right <= innerWidth + 1 && el.scrollWidth <= el.clientWidth + 1 &&
                (!body || body.scrollWidth <= body.clientWidth + 1);
        }));
        await checkContainment();
        await page.screenshot({ path: path.join(screenshotDir, 'auto-summary-390.png') });
        const staleTab = await context.newPage();
        await staleTab.clock.setFixedTime(new Date('2026-11-12T04:00:00Z'));
        await staleTab.goto(app.origin, { waitUntil: 'domcontentloaded' });
        await staleTab.waitForFunction(() => db.characters.some(char => char.id === 'audit') &&
            document.getElementById('message-area')?.dataset.replyGesturesBound === 'true');
        const openReplyFixture = () => staleTab.evaluate(() => {
            scheduleAutoMemory = () => {};
            openChatRoom('audit', 'private');
            GuideSystem.cleanup();
        });
        await openReplyFixture();
        const captureSummary = (hold, reply) => staleTab.evaluate(async ({ hold, reply }) => {
            let body;
            const nativeFetch = window.fetch;
            const originalStickerContext = getStickerSemanticContext;
            if (hold) getStickerSemanticContext = () => new Promise(resolve => {
                window.releaseSummaryRequest = () => resolve('');
            });
            window.fetch = async (url, options) => {
                if (!String(url).startsWith('https://fixture.invalid/')) return nativeFetch(url, options);
                body = JSON.parse(options.body);
                if (reply) return Response.json({ choices: [{ message: { content: '[测试角色的消息：' + reply + ']' } }] });
                throw new DOMException('Stopped after capturing the request', 'AbortError');
            };
            try { await getAiReply('audit', 'private', !reply); }
            finally {
                window.fetch = nativeFetch;
                getStickerSemanticContext = originalStickerContext;
            }
            return body?.messages[0].content;
        }, { hold, reply });
        const savedChatState = text => staleTab.evaluate(async text => {
            const row = await dexieDB.characters.get('audit');
            const archive = row.archives.find(item => item.id === row.activeArchiveId);
            const includesReply = history => history.some(message => message.role === 'assistant' && message.content.includes(text));
            return { active: includesReply(row.history), archived: includesReply(archive.data.history),
                autoUse: row.autoMemorySettings.summaryAutoUseMerged, archiveAutoUse: archive.data.autoMemorySettings.summaryAutoUseMerged };
        }, text);
        assert.match(await captureSummary(false), /确认约定在星期天看电影/);
        const pendingReply = '旧标签页正在等待的回复';
        const nextReply = '旧标签页继续对话的回复';
        const pending = captureSummary(true, pendingReply);
        void pending.catch(() => {});
        await staleTab.waitForFunction(() => typeof window.releaseSummaryRequest === 'function', undefined, { polling: 50 });
        await option.uncheck();
        await settings.getByRole('button', { name: '保存记忆选项', exact: true }).click();
        const saveStatus = settings.locator('[aria-live="polite"]').filter({ hasText: /./ });
        await saveStatus.waitFor();
        assert.equal(await saveStatus.textContent(), '记忆选项已保存。');
        assert.equal(await staleTab.evaluate(() => getAutoMemorySettings(db.characters[0]).summaryAutoUseMerged), true);
        await staleTab.evaluate(() => window.releaseSummaryRequest());
        const expectSaved = { active: true, archived: true, autoUse: false, archiveAutoUse: false };
        for (const [reply, system] of [[pendingReply, await pending], [nextReply, await captureSummary(false, nextReply)]]) {
            assert.match(system, /手动收藏仍然有效/);
            assert.doesNotMatch(system, /确认约定在星期天看电影/);
            await staleTab.locator('#message-area').getByText(reply, { exact: true }).waitFor();
            assert.deepEqual(await savedChatState(reply), expectSaved);
        }
        assert.equal(await staleTab.evaluate(() => getAutoMemorySettings(db.characters[0]).summaryAutoUseMerged), false);
        await staleTab.reload({ waitUntil: 'domcontentloaded' });
        await staleTab.waitForFunction(() => db.characters.some(char => char.id === 'audit') &&
            document.getElementById('message-area')?.dataset.replyGesturesBound === 'true');
        await openReplyFixture();
        for (const reply of [pendingReply, nextReply]) {
            await staleTab.locator('#message-area').getByText(reply, { exact: true }).waitFor();
        }
        const conflictingReply = '与另一页编辑冲突的回复';
        const conflicting = captureSummary(true, conflictingReply);
        void conflicting.catch(() => {});
        await staleTab.waitForFunction(() => typeof window.releaseSummaryRequest === 'function', undefined, { polling: 50 });
        await page.evaluate(async () => {
            await loadData();
            db.characters[0].history[0].content = '在另一页更新的聊天内容';
            await saveData();
        });
        await staleTab.evaluate(() => window.releaseSummaryRequest());
        await conflicting;
        assert.deepEqual(await savedChatState(conflictingReply), { ...expectSaved, active: false, archived: false });
        assert.equal(await staleTab.evaluate(async () => (await dexieDB.characters.get('audit')).history[0].content), '在另一页更新的聊天内容');
        await staleTab.getByText(/角色／存档已被其他页面或操作更新/).waitFor();
        await staleTab.close();
        console.log('PASS two Chromium tabs: summary permissions, two saved replies across reload, and preservation of a concurrent chat edit.');
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.getElementById('message-area')?.dataset.replyGesturesBound === 'true');
        assert.doesNotMatch(await promptExcerpt(), /确认约定在星期天看电影/);
        assert.equal(await page.evaluate(() => db.characters[0].autoMemorySettings.summaryAutoUseMerged), false);

        await page.evaluate(async () => {
            const chat = db.characters[0];
            db.apiSettings.secondary = { enabled: true, provider: 'newapi', url: 'https://fixture.invalid/v1', key: 'fixture', model: 'vision' };
            await saveData();
            requestMemoryEmbedding = async () => [1, 0];
            requestMemoryEmbeddings = async texts => texts.map(() => [1, 0]);
            fetchAiResponse = async () => '{"description":"蓝色杯子测试","ocrText":""}';
            openChatRoom(chat.id, 'private');
            openMemoryLibrary();
        });
        await stableUI(page, '.memory-library');
        await card.getByRole('button', { name: '检索', exact: true }).click();
        const diagnostics = card.locator('.memory-library-diagnostics');
        await diagnostics.locator(':scope > summary').click();
        const visual = diagnostics.locator('details').filter({ has: page.getByText('图片记忆诊断', { exact: true }) });
        await visual.locator(':scope > summary').click();
        await visual.getByText(/分析失败/).waitFor();
        await visual.getByRole('button', { name: '重试分析', exact: true }).click();
        await visual.getByText(/已分析/).waitFor();
        await page.evaluate(() => UvUVisualMemoryRetrieval.rebuild(db.characters[0]));
        await visual.getByRole('searchbox', { name: '试查图片记忆' }).fill('蓝色杯子');
        await visual.getByRole('button', { name: '请求图片向量试查', exact: true }).click();
        await visual.getByText(/1\.000 · 消息 image-fixture/).waitFor();
        await checkContainment();
        await visual.getByText(/蓝色杯子测试/).scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(screenshotDir, 'visual-diagnostics-390.png') });
        assert.deepEqual(errors, []);
        console.log('PASS full app at 390px: automatic large-summary approval and memoir use, switch saves across reload, visual analysis failure and retry, ready-index search.');
        await checkAnalysisAcrossTabs(app);
        await checkChatConsentAcrossTabs(app);
    } finally {
        await app.close();
    }
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
