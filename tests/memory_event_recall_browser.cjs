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
            renderJournalList();
            switchScreen('memory-journal-screen');
        });
        const library = page.locator('.memory-library:not(.memory-decay-overlay)');
        const journalSwitch = page.locator('#journal-smart-memory').getByRole('switch', { name: '智能记忆' });
        const master = library.getByRole('switch', { name: '智能记忆' });
        async function checkControl(selector, width, file) {
            await page.setViewportSize({ width, height: 812 });
            await stableUI(page, selector === '#journal-smart-memory' ? '#memory-journal-screen' : '.memory-library > .feature-dialog-card');
            const info = await page.locator(selector).evaluate(el => {
                const input = el.querySelector('input'), label = el.querySelector('label').getBoundingClientRect();
                const rect = input.getBoundingClientRect(), title = el.querySelector('span').getBoundingClientRect();
                return { fits: [el,...el.querySelectorAll('label,p,span')].every(n => n.scrollWidth <= n.clientWidth + 1 &&
                    n.getBoundingClientRect().left >= 0 && n.getBoundingClientRect().right <= innerWidth),
                    target: label.height, aligned: Math.abs((title.top + title.bottom - rect.top - rect.bottom) / 2) < 1.5,
                    track: getComputedStyle(input).backgroundColor, height: rect.height };
            });
            assert.ok(info.fits && info.aligned && info.target >= 44 && info.height >= 24, JSON.stringify(info));
            if (out) await page.screenshot({ path: path.join(out, file + '-' + width + '.png'), animations: 'disabled' });
            return info;
        }
        assert.equal(await journalSwitch.isChecked(), false);
        await checkControl('#journal-smart-memory', 360, 'smart-memory-off');
        const storedSwitch = page.locator('#journal-smart-memory input'); // Behind an inert modal, not exposed in the accessibility tree.
        await journalSwitch.focus();
        await page.keyboard.press('Space');
        await page.locator('#journal-smart-memory').getByText(/向量检索待配置/).waitFor();
        assert.deepEqual(await page.evaluate(async () => {
            const stored = await dexieDB.characters.get('event-test'), s = getAutoMemorySettings(stored);
            return [smartMemoryActive(stored.autoMemorySettings), s.eventRecallMode, s.enabled,
                s.vectorSearchEnabled, s.vectorIndexBudgetEnabled, eventWire.length, UvURequestDiagnostics.isEnabled()];
        }), [true, 'on', true, false, true, 0, false]);
        await checkControl('#journal-smart-memory', 375, 'smart-memory-on');
        await page.locator('#auto-memory-settings-btn').click();
        assert.ok(await page.locator('#auto-memory-enabled').isChecked());
        assert.ok(await page.locator('#auto-memory-form [name=summarySmartBatchEnabled]').isChecked());
        await page.locator('#auto-memory-close').click();
        await page.locator('#memory-library-open').click();
        const optionView = async () => {
            await library.locator('.draft-memory-nav button[data-view="options"]').click();
            const section = library.locator('.memory-library-tuning');
            if (!await section.evaluate(el => el.open)) await section.locator('summary').first().click();
            await stableUI(page, '.memory-library-tuning select[aria-label="事件记忆"]');
        };
        const mode = library.getByLabel('事件记忆', { exact: true }), limit = library.getByLabel('事件上限（Token）', { exact: true });
        await library.locator('.draft-memory-nav button[data-view="options"]').click();
        assert.ok(await master.isChecked());
        await checkControl('#library-smart-memory', 375, 'smart-memory-options');
        const theme = await page.addStyleTag({content: ':root{--oao-switch-on:rgb(124,90,141);--app-font-scale:1.18}'});
        assert.equal((await checkControl('#library-smart-memory', 360, 'smart-memory-theme')).track, 'rgb(124, 90, 141)');
        await theme.evaluate(node => node.remove());
        await page.setViewportSize({ width: 375, height: 812 });
        await optionView();
        assert.equal(await mode.inputValue(), 'on');
        await limit.fill('220');
        await master.uncheck();
        await page.waitForFunction(() => !document.querySelector('#library-smart-memory input').disabled);
        assert.equal(await mode.inputValue(), 'off');
        assert.equal(await storedSwitch.isChecked(), false);
        assert.equal(await limit.inputValue(), '220');
        await master.check();
        await page.waitForFunction(() => !document.querySelector('#library-smart-memory input').disabled);
        assert.equal(await mode.inputValue(), 'on');
        assert.equal(await storedSwitch.isChecked(), true);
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
        const evidence = library.locator('.oao-memory-evidence');
        await evidence.locator(':scope > summary').click();
        await evidence.getByRole('button', { name: '前往诊断开关' }).click();
        assert.equal(await page.evaluate(() => UvURequestDiagnostics.isEnabled()), false);
        assert.ok(await library.getByRole('switch', {name:'记录实际请求诊断'}).evaluate(el => document.activeElement === el));
        await library.getByRole('switch', { name: '记录实际请求诊断' }).check();
        await evidence.getByText('本页尚无此存档的请求记录。').waitFor();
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
        await evidence.locator(':scope > summary').click();
        const source = evidence.locator('.oao-evidence-source').first();
        await source.waitFor();
        assert.match(await evidence.textContent(), /请求文本已匹配.*关联到后续/);
        assert.doesNotMatch(await evidence.textContent(), /白鲸|海洋馆/);
        await source.locator('summary').click();
        await source.getByText(/海洋馆临时取消了/).waitFor();
        assert.equal(await source.locator('blockquote').count(), 2);
        assert.match(await source.textContent(), /第 1 楼.*第 2 楼/);
        assert.equal(await page.evaluate(() => eventWire.length), 1);
        assert.doesNotMatch(await page.evaluate(() => JSON.stringify(UvURequestDiagnostics.get(db.characters[0]))), /白鲸|海洋馆/);
        for (const width of [375, 430]) {
            await page.setViewportSize({ width, height: 812 });
            await stableUI(page, '.oao-evidence-source > div');
            await evidence.evaluate(el => el.scrollIntoView({ block: 'center' }));
            assert.ok(await evidence.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
            if (out) await page.screenshot({ path: path.join(out, 'evidence-' + width + '.png') });
        }
        await source.locator('summary').click();
        await source.locator('blockquote').first().waitFor({state:'detached'});
        await page.evaluate(() => { db.characters[0].history[1].isWithdrawn = true; });
        await source.locator('summary').click();
        await source.getByText(/无法核对原文/).waitFor();
        assert.doesNotMatch(await source.textContent(), /白鲸|海洋馆/);
        await page.evaluate(() => { delete db.characters[0].history[1].isWithdrawn; });
        await source.locator('summary').click();
        await source.locator('summary').click();
        await source.getByText(/海洋馆临时取消了/).waitFor();
        await library.getByRole('switch', { name: '记录实际请求诊断' }).uncheck();
        assert.equal(await evidence.locator('blockquote').count(), 0);
        await page.setViewportSize({ width: 375, height: 812 });
        assert.equal(await page.evaluate(() => UvURequestDiagnostics.get(db.characters[0], 'private') == null), true);
        await optionView();
        assert.ok(await master.isChecked());
        await mode.selectOption('preview');
        await library.locator('.memory-library-tuning .memory-settings-save').click();
        await library.getByText('已退出智能记忆，恢复手动设置。', { exact: true }).waitFor();
        assert.equal(await master.isChecked(), false);
        assert.equal(await storedSwitch.isChecked(), false);
        assert.equal(await page.evaluate(async () => (await dexieDB.characters.get('event-test')).autoMemorySettings.eventRecallMode), 'preview');
        assert.deepEqual(errors, []);
        console.log('Smart memory, journal, advanced controls, stored permissions, actual message envelopes and request diagnostics passed.');
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
