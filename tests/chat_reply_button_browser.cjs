// Real chat controls with isolated data and a cancellable local API fixture.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { fullApp, root, stableUI } = require('./helpers/full_app_browser.cjs');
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
                record.finish = null;
                return new Promise((resolve, reject) => {
                    record.finish = (ok = true) => resolve(new Response(JSON.stringify(ok ?
                        { choices: [{ message: { content: '正常结束' } }] } : { error: { message: 'fixture error' } }),
                        { status: ok ? 200 : 500, headers: { 'Content-Type': 'application/json' } }));
                    init.signal.addEventListener('abort', () => {
                        record.aborted = true;
                        reject(new DOMException('Cancelled', 'AbortError'));
                    }, { once: true });
                });
            };
        });
        const reply = page.locator('#get-reply-btn'), send = page.locator('#send-message-btn'), hitArea = page.locator('#reply-stop-hit-area');
        let clickTime = Date.parse('2026-11-12T05:00:00Z');
        const advance = async () => page.clock.setFixedTime(new Date(clickTime += 1000));
        const geometry = selector => page.locator(selector).evaluate(node => { const r = node.getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height}; });
        const centerCoveredBy = async selector => page.locator(selector).evaluate(node => { const r=node.getBoundingClientRect(), e=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2); return e?.id === 'reply-stop-hit-area'; });
        const input = page.locator('#message-input');
        const controls = ['#message-input', '#get-reply-btn', '#sticker-toggle-btn', '#toggle-expansion-btn'];
        const measurements = async () => {
            await stableUI(page, '#message-input-default');
            return page.locator('#message-input-default').evaluate((host, selectors) => {
                const origin = host.getBoundingClientRect();
                return selectors.map(selector => {
                    const {x, y, width, height} = host.querySelector(selector).getBoundingClientRect();
                    return {x: x - origin.x, y: y - origin.y, width, height};
                });
            }, controls);
        };
        const assertSameSlots = async (before) => {
            const after = await measurements();
            for (const [i, bounds] of before.entries()) {
                for (const key of Object.keys(bounds)) {
                    assert.ok(Math.abs(after[i][key] - bounds[key]) < 1, controls[i] + ' changes ' + key + ': ' + bounds[key] + ' -> ' + after[i][key]);
                }
            }
        };
        const begin = async () => {
            const callCount = await page.evaluate(() => replyFixtureCalls.length);
            await advance(); await reply.tap();
            await page.waitForFunction(count => replyFixtureCalls.length === count + 1 && isGenerating, callCount);
            const box = await reply.boundingBox();
            await page.waitForFunction(({ x, y, width, height }) =>
                document.elementFromPoint(x + width / 2, y + height / 2)?.id === 'reply-stop-hit-area', box);
        };
        const stop = async () => {
            const box = await reply.boundingBox();
            await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
            await page.waitForFunction(() => replyFixtureCalls.at(-1).aborted && !isGenerating && document.getElementById('reply-stop-hit-area').hidden);
        };
        const finished = () => page.waitForFunction(() => !isGenerating && document.getElementById('reply-stop-hit-area').hidden);
        for (const width of [320, 390]) {
            await page.setViewportSize({ width, height: 844 });
            await input.fill('');
            const empty = await measurements();
            assert.equal(await send.isVisible(), false);
            assert.equal(await hitArea.isVisible(), false);
            await input.fill('测试布局');
            assert.equal(await send.isVisible(), false);
            await assertSameSlots(empty);
            await input.fill('');
            await assertSameSlots(empty);
            await begin();
            const resized = width === 320 ? 390 : 320;
            await page.setViewportSize({ width: resized, height: 844 });
            await page.waitForFunction(() => {
                const r = document.getElementById('get-reply-btn').getBoundingClientRect();
                return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.id === 'reply-stop-hit-area';
            });
            const visibleIcon = await reply.innerHTML();
            await input.fill('保留草稿');
            assert.equal(await centerCoveredBy('#get-reply-btn'), true);
            for (const selector of controls.filter(selector => selector !== '#get-reply-btn')) {
                assert.equal(await centerCoveredBy(selector), false, selector + ' remains independently clickable');
            }
            if (width === 390) await page.screenshot({ path: path.join(out, 'stop-draft.png') });
            await stop();
            assert.equal(await reply.innerHTML(), visibleIcon);
            assert.equal(await input.inputValue(), '保留草稿');
            const historyBeforeSend = await page.evaluate(() => db.characters[0].history.length);
            const callsBeforeSend = await page.evaluate(() => replyFixtureCalls.length);
            await advance(); await input.press('Enter');
            await page.waitForFunction(() => messageInput.value === '');
            assert.ok(await page.evaluate(() => db.characters[0].history.length) > historyBeforeSend);
            assert.equal(await page.evaluate(() => replyFixtureCalls.length), callsBeforeSend, 'Enter sends without starting generation');
            await begin();
            await page.evaluate(() => replyFixtureCalls.at(-1).finish());
            await finished();
            assert.equal(await page.evaluate(() => replyFixtureCalls.at(-1).aborted), false);
        }

        const customTheme = process.env.UVU_COMPOSER_THEME ? fs.readFileSync(process.env.UVU_COMPOSER_THEME, 'utf8') :
            '#chat-room-screen #get-reply-btn { position: absolute; right: 8px; top: 50%; width: 28px; height: 28px; transform: translateY(-50%); }' +
            '#chat-room-screen #cancel-reply-btn { width: 13px; height: 13px; padding: 0; border-radius: 50%; background: #ababab; }';
        await page.evaluate(css => {
            const chat = db.characters[1];
            chat.customBubbleCss = css;
            chat.useCustomBubbleCss = true;
            const now = Date.now();
            chat.history.push(...['短引用', '这一条引用消息用于检查长内容。'.repeat(12)].map((content, i) =>
                ({ id: 'quote-' + i, role: 'assistant', content, timestamp: now })));
            openChatRoom('b', 'private');
        }, customTheme);
        for (const width of [320, 390]) {
            await page.setViewportSize({ width, height: 844 });
            await input.fill('');
            const empty = await measurements();
            await input.fill('主题草稿');
            assert.equal(await send.isVisible(), false);
            await assertSameSlots(empty);
            await begin();
            for (const id of ['quote-0', 'quote-1']) {
                await page.evaluate(id => startQuoteReply(id), id);
                const cross = await geometry('#cancel-reply-btn');
                const size = process.env.UVU_COMPOSER_THEME ? 22 : 13;
                assert.deepEqual([cross.width, cross.height], [size, size]);
                if (width === 390 && id === 'quote-1') await page.screenshot({ path: path.join(out, 'quote-theme-390.png') });
                await page.locator('#cancel-reply-btn').tap();
                assert.equal(await page.locator('#reply-preview-bar').isVisible(), false);
                assert.equal(await page.evaluate(() => isGenerating), true, 'cancelling the quote does not stop the reply');
            }
            await stop();
        }
        await begin();
        const hidden = await page.addStyleTag({ content: '#chat-room-screen #get-reply-btn { visibility: hidden !important; }' });
        await hitArea.waitFor({state: 'hidden'});
        await hidden.evaluate(element => element.remove());
        await hitArea.waitFor({state: 'visible'});
        await page.evaluate(() => switchScreen('chat-list-screen'));
        await hitArea.waitFor({state: 'hidden'});
        await page.evaluate(() => openChatRoom('a', 'private'));
        await hitArea.waitFor({state: 'hidden'});
        await begin();
        await stop();
        await page.evaluate(() => openChatRoom('b', 'private'));
        await hitArea.waitFor({state: 'visible'});
        await page.evaluate(() => {
            const pending = replyFixtureCalls.at(-2);
            if (pending.aborted) throw Error('stopping A must not abort B');
            pending.finish(false);
        });
        await finished();
        assert.deepEqual(errors, []);
        console.log('PASS stable 320/390px composer, Enter send, reply stop, natural/error cleanup, navigation and round quote cancel');
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
