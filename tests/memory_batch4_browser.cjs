const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fullApp, stableUI } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    try {
        const { page, errors } = await app.page({ viewport: { width: 360, height: 800 } });
        const out = process.env.UVU_BROWSER_OUTPUT_DIR;
        if (out) fs.mkdirSync(out, { recursive: true });
        await page.evaluate(async () => {
            document.addEventListener('pointerdown', () => {
                globalRescueClickCount = 0; globalRescueLastClickTime = 0;
            }, true);
            const chat = { id: 'continuity-fixture', realName: '晴', myName: '我', myPersona: '独立身份', maxMemory: 20,
                history: [], memoryJournals: [] };
            db.characters = [chat];
            db.cotSettings = { enabled: false };
            db.apiSettings = { provider: 'newapi', url: 'https://fixture.invalid/v1', key: 'fixture', model: 'chat', streamEnabled: false };
            ensureAllChatArchives();
            await saveData();
            openChatRoom(chat.id, 'private');
            GuideSystem.cleanup();
            scheduleAutoMemory = () => {};
            messageInput.value = '我把蓝伞放进寄存柜十六格。';
            await sendMessage();
            if (chat.history[0]?.parts?.[0]?.type !== 'text') throw new Error('普通聊天发送未生成纯文本楼层');
            const wire = [];
            window.batch4 = { wire, history: structuredClone(chat.history), cachedTokens: 0 };
            const originalFetch = window.fetch;
            window.fetch = async (url, options) => {
                if (!String(url).startsWith('https://fixture.invalid/')) return originalFetch(url, options);
                wire.push(options.body);
                return Response.json({ choices: [{ message: { content: '[晴的消息：知道了]' } }],
                    usage: { prompt_tokens: 1300, prompt_tokens_details: { cached_tokens: batch4.cachedTokens } } });
            };
            UvURequestDiagnostics.setEnabled(false);
            await getAiReply(chat.id, 'private');
            chat.history = structuredClone(batch4.history);
            openMemoryLibrary();
        });
        const library = page.locator('.memory-library:not(.memory-decay-overlay)');
        const card = library.locator('.feature-dialog-card');
        const notes = library.locator('.memory-library-continuity');
        await notes.locator(':scope > summary').click();
        await notes.getByRole('button', { name: '新增便签' }).click();
        await notes.getByLabel('便签正文').fill('作者限定：晴第一次因为得到好友信任而决定主动承担责任。');
        assert.equal(await notes.getByLabel('方向').isVisible(), false);
        await notes.getByLabel('类型').selectOption('turning-point');
        await notes.getByLabel('前态').fill('相信自己必须独自承担');
        await notes.getByLabel('后态').fill('愿意主动寻求合作');
        await notes.getByLabel('转折原因').fill('从朋友的行动中确认了对方的信任');
        await notes.getByLabel('方向').fill('晴 → 林');
        await notes.getByLabel('认知状态').selectOption('delivered');
        await notes.getByRole('button', { name: '保存便签' }).click();
        await notes.getByText('请指定当前存档的有效原话楼层。', { exact: true }).waitFor();
        await notes.getByLabel('原话楼层（选填）').fill('1');
        await notes.getByRole('button', { name: '保存便签' }).click();
        await notes.getByText('便签已保存。', { exact: true }).waitFor();
        const entry = notes.locator('.memory-continuity-entry');
        await entry.locator(':scope > summary').click();
        await entry.getByText('对照原话', { exact: true }).click();
        await entry.getByText('第 1 楼 · [我的消息：我把蓝伞放进寄存柜十六格。]', { exact: true }).waitFor();
        await entry.getByText('方向：晴 → 林', { exact: true }).waitFor();
        await entry.getByRole('button', { name: '编辑便签' }).click();
        assert.equal(await notes.getByLabel('前态').inputValue(), '相信自己必须独自承担');
        assert.equal(await notes.getByLabel('方向').inputValue(), '晴 → 林');
        await notes.getByLabel('后态').fill('主动邀请对方共同承担决定');
        for (const width of [360, 390]) {
            await page.setViewportSize({ width, height: 800 });
            await stableUI(page, '.memory-library .memory-library-continuity');
            assert.ok(await notes.evaluate(area => area.scrollWidth <= area.clientWidth + 1));
            assert.ok(await entry.locator(':scope > summary').evaluate(summary => summary.clientWidth >= 200));
            assert.ok(await card.evaluate(area => area.getBoundingClientRect().right <= innerWidth + 1));
            const transition = notes.getByRole('group', { name: '转折详情（选填）' });
            assert.ok(await transition.evaluate(area => area.scrollWidth <= area.clientWidth + 1));
            await transition.scrollIntoViewIfNeeded();
            if (out) await page.screenshot({ path: path.join(out, `continuity-editor-${width}.png`) });
        }
        await notes.getByRole('button', { name: '保存便签' }).click();
        await notes.getByText('便签已保存。', { exact: true }).waitFor();
        await notes.getByLabel('查找角色便签').fill('共同承担');
        await entry.locator(':scope > summary').click();
        await entry.getByText('后态：主动邀请对方共同承担决定', { exact: true }).waitFor();
        assert.deepEqual(await page.evaluate(() => {
            const chat = db.characters[0];
            const [row] = chat.archives.find(archive => archive.id === chat.activeArchiveId).data.memoryContinuity;
            return { revision: row.revision, after: row.transition.after, direction: row.transition.direction };
        }), { revision: 2, after: '主动邀请对方共同承担决定', direction: '晴 → 林' });
        if (out) await page.screenshot({ path: path.join(out, 'continuity-entry-390.png') });
        await library.locator('.draft-memory-nav button[data-view="retrieval"]').click();
        await library.getByText('请求缓存观测', { exact: true }).click();
        await library.getByRole('switch', { name: '记录实际请求诊断' }).check();
        await library.getByText('尚无本页请求样本。', { exact: true }).waitFor();
        const replies = await page.evaluate(async () => {
            const chat = db.characters[0];
            for (let i = 0; i < 2; i++) {
                chat.history = structuredClone(batch4.history);
                await getAiReply(chat.id, 'private');
            }
            return { same: batch4.wire.every(body => body === batch4.wire[0]), count: batch4.wire.length,
                included: batch4.wire.some(body => body.includes('作者限定')) };
        });
        assert.deepEqual(replies, { same: true, count: 3, included: false });
        // The app snapshot captures history identity. Reopen after the test resets it.
        await page.evaluate(() => {
            document.querySelector('.memory-library [data-action="close"]')?.click();
            openMemoryLibrary();
        });
        await library.locator('.draft-memory-nav button[data-view="retrieval"]').click();
        await library.getByText('请求缓存观测', { exact: true }).click();
        await library.getByText(/读取缓存：0/).waitFor();
        await library.getByText(/创建缓存：未报告/).waitFor();
        assert.ok(await library.getByText(/JSON 共同前缀：至少/).isVisible());
        if (out) await page.screenshot({ path: path.join(out, 'cache-diagnostics-390.png') });
        await page.evaluate(async () => {
            const chat = db.characters[0];
            batch4.cachedTokens = 1024;
            const handle = handleAiReplyContent;
            handleAiReplyContent = async () => false;
            try { await getAiReply(chat.id, 'private'); }
            finally { handleAiReplyContent = handle; }
        });
        await library.getByRole('button', { name: '刷新观测' }).click();
        await library.getByText(/读取缓存：1024.*回复状态：未交付/).waitFor();
        if (out) await page.screenshot({ path: path.join(out, 'cache-undelivered-390.png') });
        await library.getByRole('switch', { name: '记录实际请求诊断' }).uncheck();
        assert.equal(await page.evaluate(() => UvURequestDiagnostics.get(db.characters[0])), null);
        assert.deepEqual(errors, []);
        console.log('Chromium 360/390: native message source, transition save/edit, cache zero/missing/undelivered, three byte-identical bodies');
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
