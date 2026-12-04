// Real chat controls with isolated data and a cancellable local API fixture.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { fullApp, root } = require('./helpers/full_app_browser.cjs');
const out = path.join(root, 'outputs/reply-button'); fs.mkdirSync(out, { recursive: true });
(async () => {
    const app = await fullApp();
    try {
        const { page, errors } = await app.page();
        await page.evaluate(async () => {
            db.characters = ['a', 'b'].map(id => ({ id, realName: id, remarkName: id, myName: '我', persona: '', history: [], maxMemory: 20, worldBookIds: [] }));
            ensureAllChatArchives(); db.apiSettings = { url: 'https://reply-fixture.invalid', key: 'fixture', model: 'fixture', provider: 'newapi', streamEnabled: false };
            await saveData(); openChatRoom('a', 'private');
            const original = window.fetch; window.replyFixtureCalls = [];
            window.fetch = (url, init) => {
                if (!String(url).startsWith('https://reply-fixture.invalid')) return original(url, init);
                const record = { aborted: false }; replyFixtureCalls.push(record);
                if (window.replyFixtureCompleteNext) {
                    window.replyFixtureCompleteNext = false;
                    return Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: '正常结束' } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
                }
                return new Promise((resolve, reject) => {
                    init.signal.addEventListener('abort', () => { record.aborted = true; reject(new DOMException('Cancelled', 'AbortError')); }, { once: true });
                });
            };
        });
        const reply = page.locator('#get-reply-btn'), send = page.locator('#send-message-btn'), hitArea = page.locator('#reply-stop-hit-area');
        let clickTime = Date.parse('2026-11-12T05:00:00Z');
        const advance = async () => page.clock.setFixedTime(new Date(clickTime += 1000));
        const geometry = selector => page.locator(selector).evaluate(node => { const r = node.getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height}; });
        const centerCoveredBy = async selector => page.locator(selector).evaluate(node => { const r=node.getBoundingClientRect(), e=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2); return e?.id === 'reply-stop-hit-area'; });
        for (const width of [320, 390]) {
            await page.setViewportSize({ width, height: 844 });
            await page.locator('#message-input').fill('');
            const emptyReply = await geometry('#get-reply-btn');
            assert.equal(await send.isVisible(), false);
            assert.equal(await hitArea.isVisible(), false, 'idle hit area is disabled');
            await page.locator('#message-input').fill('测试布局');
            assert.equal(await reply.isVisible(), false);
            assert.equal(await send.isVisible(), true);
            assert.equal(await page.locator('#toggle-expansion-btn').isVisible(), true, 'plus stays visible with text');
            const typedSend = await geometry('#send-message-btn');
            assert.ok(['x','y','width','height'].every(key => Math.abs(typedSend[key] - emptyReply[key]) < 1), 'send/reply controls occupy the same slot at '+width);
            await page.locator('#message-input').fill('');
            assert.equal(await reply.isVisible(), true);
            assert.equal(await send.isVisible(), false, 'clearing input restores reply control');
            await advance(); await reply.click();
            await page.waitForFunction(() => replyFixtureCalls.at(-1)?.aborted === false && isGenerating);
            assert.equal(await hitArea.isVisible(), true);
            assert.equal(await centerCoveredBy('#get-reply-btn'), true, 'transparent zone covers reply button');
            await page.setViewportSize({ width: width === 320 ? 390 : 320, height: 844 });
            assert.equal(await centerCoveredBy('#get-reply-btn'), true, 'zone follows the button after viewport resize');
            await page.setViewportSize({ width, height: 844 });
            assert.equal(await centerCoveredBy('#get-reply-btn'), true);
            const visibleIcon = await reply.innerHTML();
            await page.locator('#message-input').fill('保留草稿');
            assert.equal(await reply.isVisible(), false);
            assert.equal(await send.isVisible(), true);
            assert.equal(await page.locator('#toggle-expansion-btn').isVisible(), true);
            assert.equal(await centerCoveredBy('#send-message-btn'), true, 'zone follows visible send button with draft');
            if (width === 390) await page.screenshot({ path: path.join(out, 'stop-390.png') });
            await advance(); await hitArea.click();
            await page.waitForFunction(() => !isGenerating && document.getElementById('reply-stop-hit-area').hidden);
            assert.equal(await page.evaluate(() => replyFixtureCalls.at(-1).aborted), true);
            assert.equal(await reply.innerHTML(), visibleIcon, 'visible reply icon never changes');
            assert.equal(await page.locator('#message-input').inputValue(), '保留草稿');
            assert.equal(await send.isVisible(), true);
            const historyBeforeSend = await page.evaluate(() => db.characters[0].history.length);
            await advance(); await send.click();
            await page.waitForFunction(() => messageInput.value === '');
            assert.ok(await page.evaluate(() => db.characters[0].history.length) > historyBeforeSend, 'send button resumes normal message sending after stop');
            assert.equal(await page.locator('#toggle-expansion-btn').isVisible(), true);
            await advance(); await reply.click();
            await page.waitForFunction(() => replyFixtureCalls.length >= 2 && isGenerating);
            await advance(); await hitArea.click();
            await page.waitForFunction(() => !isGenerating && document.getElementById('reply-stop-hit-area').hidden);
            assert.equal(await page.evaluate(() => replyFixtureCalls.at(-1).aborted), true, 'a new reply can start and stop after sending');
        }
        await page.addStyleTag({ content: `#chat-room-screen #get-reply-btn {position:absolute!important;right:8px!important;top:50%!important;width:28px!important;height:28px!important;padding:0!important;border:0!important;border-radius:50%!important;transform:translateY(-50%)!important}` });
        const initialCount = await page.evaluate(() => replyFixtureCalls.length);
        await page.evaluate(() => openChatRoom('b', 'private'));
        await advance(); await reply.click();
        await page.waitForFunction(count => replyFixtureCalls.length === count + 1 && isGenerating, initialCount);
        assert.equal(await centerCoveredBy('#get-reply-btn'), true, 'custom theme reply remains stoppable');
        await page.locator('#message-input').fill('主题草稿');
        assert.equal(await centerCoveredBy('#send-message-btn'), true, 'custom theme overlay follows the visible send button');
        await advance(); await hitArea.click();
        await page.waitForFunction(() => !isGenerating && document.getElementById('reply-stop-hit-area').hidden);
        await page.locator('#message-input').fill('');
        await advance(); await reply.click();
        await page.waitForFunction(() => isGenerating);
        await advance(); await hitArea.click();
        await page.waitForFunction(() => replyFixtureCalls.at(-1).aborted && !isGenerating);
        assert.equal(await hitArea.isVisible(), false, 'stop immediately disables hit area');
        await page.evaluate(() => { window.replyFixtureCompleteNext = true; });
        await advance(); await reply.click();
        await page.waitForFunction(() => isGenerating);
        await page.waitForFunction(() => !isGenerating && document.getElementById('reply-stop-hit-area').hidden);
        assert.equal(await page.evaluate(() => replyFixtureCalls.at(-1).aborted), false, 'natural completion does not abort the request');
        assert.deepEqual(errors, []);
        console.log('PASS stable 320/390px input layout, idle pass-through, transparent reply/send hit area, cancellation, and resend');
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
