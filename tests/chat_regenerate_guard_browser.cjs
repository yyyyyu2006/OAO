// Isolated full application; real controls and IndexedDB, with image completion held until the dialog opens.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { execFileSync } = require('node:child_process');
const { fullApp, root } = require('./helpers/full_app_browser.cjs');
const out = path.resolve(process.env.UVU_REGEN_OUT || path.join(root, 'outputs/regenerate-guard'));
fs.mkdirSync(out, { recursive: true });
(async () => {
    const app = await fullApp(), results = [];
    try {
        for (const width of [320, 390]) {
            const { page, context, errors } = await app.page({ viewport: { width, height: 740 } });
            await page.evaluate(() => { for (const key of ['guide_search_entry', 'guide_char_gallery', 'guide_group_summary', 'guide_group_notice', 'guide_group_gossip']) localStorage.setItem(key, 'true'); GuideSystem.cleanup(); });
            if (process.env.UVU_REGEN_TEST_REF) {
                const ref = process.env.UVU_REGEN_TEST_REF;
                if (!/^[a-f0-9]{40}$/.test(ref)) throw Error('UVU_REGEN_TEST_REF requires an explicit commit SHA');
                const oldSource = execFileSync('git', ['show', ref + ':js/modules/chat_ai.js'], { cwd: root, encoding: 'utf8' });
                const start = oldSource.indexOf('async function handleRegenerate('), end = oldSource.indexOf('function showRegenerateGuidanceDialog(', start);
                if (start < 0 || end < 0) throw Error('Cannot locate regeneration handler in the requested commit');
                await page.addScriptTag({ content: oldSource.slice(start, end) });
                await page.evaluate(() => { const button = document.getElementById('regenerate-btn'); const replacement = button.cloneNode(true); button.replaceWith(replacement); regenerateBtn = replacement; replacement.addEventListener('click', handleRegenerate); });
            }
            await page.evaluate(async () => {
                db.characters = [{ id: 'regen-fixture', realName: '测试角色', remarkName: '测试角色', myName: '我', persona: '', maxMemory: 20, worldBookIds: [], history: [
                    { id: 'user-source', role: 'user', content: '[我的消息：你好]', timestamp: 1 },
                    { id: 'ai-source', role: 'assistant', content: '[测试角色的消息：你好呀]', timestamp: 2 }
                ] }];
                db.groups = []; ensureAllChatArchives(); await saveData(); openChatRoom('regen-fixture', 'private');
                window.regenerateRequests = []; getAiReply = async (...args) => regenerateRequests.push(args);
                const originalCompress = compressImage;
                compressImage = (...args) => new Promise((resolve, reject) => { window.releaseFixtureImage = () => originalCompress(...args).then(resolve, reject); });
            });
            await page.locator('#image-upload-input').setInputFiles({ name: 'pixel.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64') });
            await page.waitForFunction(() => typeof releaseFixtureImage === 'function');
            await page.locator('#toggle-expansion-btn').click();
            await page.evaluate(() => GuideSystem.cleanup());
            await page.locator('#regenerate-btn').click();
            await page.locator('.regenerate-guidance-card').waitFor({ state: 'visible' });
            await page.getByLabel('回复修改方向', { exact: true }).fill('保留之前的语气');
            await page.evaluate(() => releaseFixtureImage());
            await page.waitForFunction(() => db.characters[0].history.length === 3);
            const before = await page.evaluate(() => JSON.stringify(db.characters[0].history));
            await page.locator('.regenerate-guidance-card [data-action=reroll]').click();
            await page.locator('.regenerate-guidance-card').waitFor({ state: 'detached' });
            await page.waitForFunction(() => !isGenerating);
            const result = await page.evaluate(async () => {
                const chat = db.characters[0], stored = await dexieDB.characters.get(chat.id);
                return { history: JSON.stringify(chat.history), storedMatches: JSON.stringify(stored.history) === JSON.stringify(chat.history), ids: chat.history.map(message => message.id), requests: regenerateRequests.length,
                    hasImage: chat.history.some(message => message.parts?.some(part => part.type === 'image')),
                    feedback: document.getElementById('toast-notification')?.textContent || '' };
            });
            const { history, ...summary } = result;
            results.push({ width, ...summary, unchanged: before === history, errors });
            await page.screenshot({ path: path.join(out, 'after-' + width + '.png') });
            await context.close();
        }
        fs.writeFileSync(path.join(out, 'checks.json'), JSON.stringify(results, null, 2));
        for (const result of results) {
            assert.equal(result.unchanged, true, 'newly completed image must survive stale reroll at ' + result.width);
            assert.equal(result.hasImage, true); assert.equal(result.storedMatches, true);
            assert.equal(result.requests, 0); assert.deepEqual(result.errors, []);
            assert.match(result.feedback, /聊天内容已有变化/);
        }
        console.log('PASS full application: pending image survives stale reroll at 320/390px; IndexedDB unchanged; zero requests/page errors');

        const { page, context, errors } = await app.page();
        try {
            await page.evaluate(async () => {
                db.apiSettings = { provider: 'newapi', url: 'https://reroll.test/v1', key: 'synthetic', model: 'test', streamEnabled: false };
                db.cotSettings = { enabled: false };
                db.characters = [{ id: 'live-reroll', realName: '测试角色', remarkName: '测试角色', myName: '我', persona: '',
                    maxMemory: 20, worldBookIds: [], history: [
                        { id: 'user', role: 'user', content: '[我的消息：原始问题]', timestamp: 1 },
                        { id: 'old', role: 'assistant', content: '[测试角色的消息：原始回复]', timestamp: 2 },
                        { id: 'notice', role: 'system', content: '[system-display: 已有事件]', timestamp: 3 }
                    ] }];
                ensureAllChatArchives();
                await saveData();
                openChatRoom('live-reroll', 'private');
                GuideSystem.cleanup();
                showRegenerateGuidanceDialog = async () => '';
                let returnFixture;
                const originalFetch = window.fetch;
                window.fetch = (url, init) => {
                    if (!String(url).startsWith('https://reroll.test/')) return originalFetch(url, init);
                    window.requestPayload = JSON.parse(init.body);
                    return new Promise(resolve => { returnFixture = resolve; });
                };
                window.returnReroll = (status, text) => returnFixture(new Response(
                    status === 200 ? JSON.stringify({ choices: [{ message: { content: text } }] }) : 'synthetic error',
                    { status, headers: { 'Content-Type': 'application/json' } }));
            });
            const run = async (kind, response, status = 200) => {
                await page.evaluate(() => {
                    window.requestPayload = null;
                    window.rerollPending = handleRegenerate();
                });
                await page.waitForFunction(() => Boolean(window.requestPayload));
                const during = await page.evaluate(() => ({ ids: db.characters[0].history.map(message => message.id), payload: requestPayload }));
                assert.ok(during.ids.includes('old'), kind);
                assert.doesNotMatch(JSON.stringify(during.payload), /原始回复/);
                if (kind === 'cancel') await page.evaluate(() => stopAiReply());
                if (kind === 'edited source') await page.evaluate(async () => {
                    db.characters[0].history[0].content = '[我的消息：已编辑的问题]';
                    await saveData();
                });
                if (kind === 'write failed') await page.evaluate(() => {
                    window.fixtureTransaction = dexieDB.transaction;
                    dexieDB.transaction = async () => { throw Error('synthetic quota failure'); };
                });
                await page.evaluate(([status, response]) => returnReroll(status, response), [status, response]);
                await page.evaluate(() => window.rerollPending);
                if (kind === 'write failed') await page.evaluate(() => { dexieDB.transaction = fixtureTransaction; });
                const stored = await page.evaluate(async () => {
                    const chat = db.characters[0];
                    return { live: chat.history, stored: (await dexieDB.characters.get(chat.id)).history };
                });
                assert.deepEqual(stored.live, stored.stored, kind);
                assert.ok(stored.live.some(message => message.id === 'notice'), kind);
                if (kind.endsWith('success')) {
                    assert.ok(!stored.live.some(message => message.id === 'old'), kind);
                    assert.ok(stored.live.some(message => message.role === 'assistant' && /新的回复/.test(message.content)), kind);
                } else {
                    assert.deepEqual(stored.live.map(message => message.id), ['user', 'old', 'notice'], kind);
                }
            };
            for (const kind of ['HTTP failed', 'cancel', 'edited source', 'write failed', 'online success']) {
                await run(kind, '[测试角色的消息：新的回复]', kind === 'HTTP failed' ? 500 : 200);
            }
            await page.evaluate(async () => {
                const chat = db.characters[0];
                chat.history = chat.history.filter(message => message.role !== 'assistant');
                chat.history.splice(1, 0, { id: 'old', role: 'assistant', content: '原始回复', timestamp: 2 });
                chat.sceneMode = { ...UvUScene.defaultMode(), enabled: true };
                await saveData();
            });
            await run('scene success', JSON.stringify({version: 1, blocks: [{kind: 'dialogue', text: '新的回复'}]}));
            assert.deepEqual(errors, []);
            console.log('PASS mock request reroll: HTTP failure, cancellation, edited source, write failure, online and scene replacement');
        } finally { await context.close(); }
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
