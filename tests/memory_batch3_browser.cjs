const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fullApp, stableUI } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    try {
        const { page, context, errors } = await app.page({ viewport: { width: 360, height: 800 } });
        const out = process.env.UVU_BROWSER_OUTPUT_DIR;
        if (out) fs.mkdirSync(out, { recursive: true });
        page.setDefaultTimeout(10000);
        await page.evaluate(() => document.addEventListener('pointerdown', () => {
            globalRescueClickCount = 0; globalRescueLastClickTime = 0;
        }, true));
        await page.evaluate(async () => {
            const chat = { id: 'memory-batch3', realName: '晴', myName: '我', myPersona: '独立身份', maxMemory: 20,
                history: [{ id: 'question', role: 'user', content: '周末去哪个咖啡馆？', timestamp: Date.now() }],
                memoryJournals: [
                    { id: 'east', title: '东桥咖啡馆', content: '东桥旧街店订了靠窗两人桌。', range: { start: 0, end: 0 } },
                    { id: 'west', title: '西桥咖啡馆', content: '西桥广场店周末不营业。', range: { start: 0, end: 0 } }
                ],
                autoMemorySettings: { vectorSearchEnabled: true, vectorTopK: 8, keepRecent: 100 } };
            db.characters = [chat]; db.cotSettings = { enabled: false };
            db.apiSettings = { provider: 'newapi', url: 'https://fixture.invalid/v1', key: 'fixture', model: 'chat', streamEnabled: false };
            db.vectorMemoryApiSettings = { provider: 'newapi', url: 'https://fixture.invalid/v1', key: 'fixture', embeddingModel: 'fixed' };
            ensureAllChatArchives();
            await saveData();
            openChatRoom(chat.id, 'private');
            GuideSystem.cleanup();
            scheduleAutoMemory = () => {};
            window.batch3 = { answer: '[1]', selected: [], ordinary: [] };
            requestMemoryEmbedding = async () => [1, 0];
            requestMemoryEmbeddings = async items => items.map(() => [1, 0]);
            const originalFetch = window.fetch;
            window.fetch = async (url, options) => {
                if (!String(url).startsWith('https://fixture.invalid/')) return originalFetch(url, options);
                const body = JSON.parse(options.body);
                const selection = body.model === 'selector-fixture';
                batch3[selection ? 'selected' : 'ordinary'].push(body);
                return Response.json({ choices: [{ message: { content: selection ? batch3.answer : '[晴的消息：知道了]' } }] });
            };
            document.getElementById('vector-memory-settings-btn').click();
        });
        const panel = page.locator('#auto-memory-modal');
        await panel.locator('summary').filter({ hasText: /^向量 API/ }).click();
        const select = panel.getByLabel('启用小模型精挑', { exact: true });
        const skip = panel.getByLabel('精挑失败时跳过记忆召回', { exact: true });
        assert.equal(await select.isChecked(), false);
        assert.equal(await skip.isChecked(), false);
        await select.check();
        await skip.check();
        await panel.getByText('独立向量 API 配置', { exact: true }).click();
        await panel.locator('#vector-api-rerank-mode').selectOption('chat');
        await panel.locator('#vector-api-rerank-model').fill('selector-fixture');
        for (const width of [360, 390]) {
            await page.setViewportSize({ width, height: 800 });
            await select.scrollIntoViewIfNeeded();
            await stableUI(page, '#auto-memory-modal .uvu-am-dialog');
            assert.ok(await panel.locator('.uvu-am-dialog').evaluate(element =>
                element.scrollWidth <= element.clientWidth + 1 && element.getBoundingClientRect().right <= innerWidth + 1));
            if (out) await page.screenshot({ path: path.join(out, 'memory-selection-' + width + '.png') });
        }
        await panel.locator('.uvu-am-footer button[type=submit]').click();
        try { await panel.waitFor({ state: 'hidden', timeout: 3500 }); }
        catch (error) {
            const status = await panel.evaluate(element => ({
                toast: document.querySelector('#toast-notification .toast-message')?.textContent,
                invalid: [...element.querySelectorAll(':invalid')].filter(node => node.willValidate).map(node => node.name || node.id),
                mode: element.querySelector('#vector-api-rerank-mode')?.value,
                model: element.querySelector('#vector-api-rerank-model')?.value
            }));
            throw new Error('Could not save selection settings: ' + JSON.stringify({ status, errors }), { cause: error });
        }
        const result = await page.evaluate(async () => {
            const chat = db.characters[0];
            const saved = await dexieDB.characters.get(chat.id);
            await getAiReply(chat.id, 'private');
            batch3.answer = '[]';
            await getAiReply(chat.id, 'private');
            batch3.answer = '[999]';
            await getAiReply(chat.id, 'private');
            return { saved: saved.autoMemorySettings, selected: batch3.selected.length, bodies: batch3.ordinary,
                rerank: getVectorMemoryDiagnostics(chat).rerank };
        });
        assert.equal(result.saved.vectorSelectionEnabled, true);
        assert.equal(result.saved.vectorSelectionEmptyOnFailure, true);
        assert.equal(result.selected, 3);
        assert.equal(result.bodies.length, 3);
        assert.match(result.bodies[0].messages[0].content, /订了靠窗两人桌/);
        assert.doesNotMatch(result.bodies[0].messages[0].content, /周末不营业/);
        for (const body of result.bodies.slice(1)) assert.doesNotMatch(body.messages[0].content, /订了靠窗两人桌|周末不营业/);
        assert.equal(result.rerank.fallback, 'empty');
        const databaseName = await page.evaluate(() => dexieDB.name);
        const probeUrl = app.origin + '/batch3-persisted-probe';
        await context.route(probeUrl, route => route.fulfill({ contentType: 'text/html', body: '<title>IndexedDB probe</title>' }));
        const sibling = await context.newPage();
        try {
            await sibling.goto(probeUrl);
            await sibling.evaluate(name => new Promise((resolve, reject) => {
                const open = indexedDB.open(name);
                open.onerror = () => reject(open.error);
                open.onsuccess = () => {
                    const connection = open.result;
                    const transaction = connection.transaction('globalSettings', 'readwrite');
                    const store = transaction.objectStore('globalSettings');
                    const get = store.get('vectorMemoryApiSettings');
                    transaction.oncomplete = () => { connection.close(); resolve(); };
                    transaction.onabort = () => { connection.close(); reject(transaction.error); };
                    get.onsuccess = () => {
                        const record = get.result;
                        record.value.rerankUrl = 'https://new-fixture.invalid/v1';
                        store.put(record);
                    };
                };
            }), databaseName);
            const stale = await page.evaluate(async () => {
                const chat = db.characters[0];
                batch3.answer = '[1]';
                const previousRequests = batch3.selected.length;
                await getAiReply(chat.id, 'private');
                return { newSelections: batch3.selected.length - previousRequests,
                    mainCount: batch3.ordinary.length, mainPrompt: batch3.ordinary.at(-1).messages[0].content };
            });
            assert.equal(stale.newSelections, 0);
            assert.equal(stale.mainCount, 4);
            assert.doesNotMatch(stale.mainPrompt, /订了靠窗两人桌|周末不营业/);
        } finally {
            await sibling.close();
        }
        assert.deepEqual(errors, []);
        console.log('PASS 360px and 390px settings, IndexedDB persistence, one selector request per turn, selection, empty and invalid fallback, and cross-tab destination revocation');
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
