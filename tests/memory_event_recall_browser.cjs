const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { fullApp, stableUI } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    try {
        const { page, errors } = await app.page({ viewport: { width: 375, height: 812 } });
        page.setDefaultTimeout(6000);
        const out = process.env.UVU_BROWSER_OUTPUT_DIR;
        if (out) fs.mkdirSync(out, { recursive: true });
        await page.evaluate(async () => {
            document.addEventListener('pointerdown', () => {
                globalRescueClickCount = 0; globalRescueLastClickTime = 0;
            }, true);
            const chat = { id: 'event-test', realName: '晴', remarkName: '晴', myName: '小禾', myPersona: '用户',
                history: [], maxMemory: 2, memoryJournals: [] };
            db.characters = [chat];
            db.cotSettings = { enabled: false };
            db.apiSettings = { provider: 'newapi', url: 'https://fixture.invalid/v1', key: 'fixture', model: 'chat', streamEnabled: false };
            ensureAllChatArchives();
            await saveData();
            openChatRoom(chat.id, 'private');
            GuideSystem.cleanup();
            scheduleAutoMemory = () => {};
            const original = window.fetch, wire = [];
            window.eventWire = wire;
            window.fetch = async (url, options) => {
                if (!String(url).startsWith('https://fixture.invalid/')) return original(url, options);
                wire.push(options.body);
                return Response.json({ choices: [{ message: { content: '[晴的消息：知道了]' } }] });
            };
            UvURequestDiagnostics.setEnabled(false);
            openMemoryLibrary();
        });
        const library = page.locator('.memory-library:not(.memory-decay-overlay)');
        const optionView = async () => {
            await library.locator('.draft-memory-nav button[data-view="options"]').click();
            const section = library.locator('.memory-library-tuning');
            if (!await section.evaluate(el => el.open)) await section.locator('summary').first().click();
            await stableUI(page, '.memory-library-tuning select[aria-label="事件记忆"]');
        };
        const mode = library.getByLabel('事件记忆', { exact: true }), limit = library.getByLabel('事件上限（Token）', { exact: true });
        await optionView();
        assert.equal(await mode.inputValue(), 'off');
        await mode.selectOption('on');
        await limit.fill('220');
        await library.locator('.memory-library-tuning .memory-settings-save').click();
        await library.getByText('记忆选项已保存。', { exact: true }).waitFor();
        await page.evaluate(() => {
            document.querySelector('.memory-library [data-action="close"]').click();
            openMemoryLibrary();
        });
        await optionView();
        assert.equal(await mode.inputValue(), 'on');
        assert.equal(await limit.inputValue(), '220');
        const consent = library.getByText(/相关聊天原句、日记和允许引用的备忘录/);
        await consent.scrollIntoViewIfNeeded();
        assert.ok(await consent.isVisible());
        const assertFit = async () => {
            const bounds = await library.evaluate(el => [el, ...el.querySelectorAll('select[aria-label="事件记忆"],input[aria-label="事件上限（Token）"],.memory-cache-observation [role="status"]')]
                .filter(n => n.getBoundingClientRect().height).every(n => n.getBoundingClientRect().right <= innerWidth + 1 &&
                    n.getBoundingClientRect().left >= -1 && n.scrollWidth <= n.clientWidth + 2));
            assert.ok(bounds, 'unexpected panel overflow');
        };
        await assertFit();
        if (out) await page.screenshot({ path: path.join(out, 'event-settings-375.png') });
        const diagnostics = async () => {
            await library.locator('.draft-memory-nav button[data-view="retrieval"]').click();
            await library.getByText('请求缓存观测', { exact: true }).click();
        };
        await diagnostics();
        await library.getByRole('switch', { name: '记录实际请求诊断' }).check();
        await page.evaluate(() => document.querySelector('.memory-library [data-action="close"]').click());
        const turns = ['我们约好周六一起去海洋馆看白鲸。', '海洋馆临时取消了，没有去成。', '今晚吃面。', '白鲸那次后来怎么样了？'];
        for (const [i, text] of turns.entries()) {
            // fullApp freezes Date.now; real sendMessage uses millisecond IDs.
            await page.clock.setFixedTime(new Date(Date.UTC(2026, 10, 12, 4, 0, i + 1)));
            await page.evaluate(async text => { messageInput.value = text; await sendMessage(); }, text);
        }
        await page.clock.setFixedTime(new Date(Date.UTC(2026, 10, 12, 4, 1)));
        const result = await page.evaluate(async () => {
            const chat = db.characters[0];
            await saveData();
            await getAiReply(chat.id, 'private');
            const report = UvURequestDiagnostics.get(chat, 'private');
            openMemoryLibrary();
            return { count: eventWire.length, included: eventWire.at(-1)?.includes('海洋馆临时取消了'),
                selected: report?.eventRecall, matched: report?.blocks.find(b => b.kind === 'eventMemory')?.matched };
        });
        assert.equal(result.count, 1);
        assert.ok(result.included && result.matched && result.selected.tokens <= 220 &&
            result.selected.selected[0].state === 'cancelled', JSON.stringify(result));
        await diagnostics();
        const report = library.getByText(/事件记忆 · 后续结果/);
        await report.waitFor();
        assert.match(await report.textContent(), /关联到后续/);
        assert.doesNotMatch(await report.textContent(), /白鲸|海洋馆|今晚吃面/);
        for (const width of [375, 390]) {
            await page.setViewportSize({ width, height: 812 });
            await report.scrollIntoViewIfNeeded();
            await assertFit();
            if (out) await page.screenshot({ path: path.join(out, 'event-diagnostics-' + width + '.png') });
        }
        await library.getByRole('switch', { name: '记录实际请求诊断' }).uncheck();
        assert.equal(await page.evaluate(() => UvURequestDiagnostics.get(db.characters[0], 'private') == null), true);
        assert.deepEqual(errors, []);
        console.log('Event settings, actual message envelopes, stored permissions and final request diagnostics passed.');
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
