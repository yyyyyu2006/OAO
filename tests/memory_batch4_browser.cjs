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

        await page.evaluate(async () => {
            const chat = db.characters[0];
            const template = chat.memoryContinuity[0];
            const save = (row) => UvUMemoryContinuity.save(chat, {
                ...template, id: createArchiveId(), kind: 'knowledge', revision: 1,
                transition: undefined, sourceRefs: [], ...row
            }, null, () => {});
            await save({ knowledgeState: 'author', viewers: [], note: '仅作者可见的未公开安排' });
            await save({ knowledgeState: 'belief', note: '尚未证实的角色猜想' });
        });
        await library.locator('.draft-memory-nav button[data-view="main"]').click();
        await notes.locator(':scope > summary').click();
        const trigger = notes.getByRole('button', { name: '角色视角' });
        const firstTitle = entry.locator(':scope > summary').first();
        assert.equal(await firstTitle.evaluate(node => getComputedStyle(node).fontWeight), '400');
        assert.equal(await firstTitle.evaluate(node => getComputedStyle(node).listStyleType), 'none');
        if (out) {
            await trigger.evaluate(node => node.scrollIntoView({ block: 'center' }));
            await page.screenshot({ path: path.join(out, 'role-entry-390.png') });
        }
        await trigger.click();
        const role = library.locator('.memory-library-role-preview');
        await role.getByText('已明确告知', { exact: true }).waitFor();
        assert.equal(await role.getByText('仅作者可见的未公开安排').count(), 0);
        assert.equal(await role.getByText('尚未证实的角色猜想').count(), 0);
        assert.equal(await library.locator('.draft-memory-nav').isVisible(), false);
        const heading = card.locator('.mono-page-title');
        const back = library.getByRole('button', { name: '返回上一级' });
        const close = library.getByRole('button', { name: '关闭' });
        const headerLayout = await heading.evaluate(node => [...node.parentElement.children].map(child => ({
            classes: child.className, x: child.getBoundingClientRect().x, order: getComputedStyle(child).order,
            position: getComputedStyle(child).position
        })));
        assert.ok((await back.boundingBox()).x < (await heading.boundingBox()).x, JSON.stringify(headerLayout));
        assert.ok((await close.boundingBox()).x > (await heading.boundingBox()).x);
        assert.equal((await back.boundingBox()).width, 32);
        await role.getByText('转折详情', { exact: true }).click();
        await role.getByText('主动邀请对方共同承担决定', { exact: true }).waitFor();
        const evidence = role.getByText('对照原话', { exact: true });
        assert.equal(await evidence.evaluate(node => getComputedStyle(node).textAlign), 'left');
        await evidence.press('Enter');
        assert.equal(await evidence.evaluate(node => getComputedStyle(node, '::before').transform), 'matrix(0, 1, -1, 0, 0, 0)');
        await role.getByText('[我的消息：我把蓝伞放进寄存柜十六格。]', { exact: true }).waitFor();
        const excluded = role.locator('.memory-role-excluded');
        await excluded.locator('summary').click();
        await excluded.getByText('仅作者可见 1 条', { exact: true }).waitFor();
        await excluded.getByText('角色判断未证实 1 条', { exact: true }).waitFor();
        assert.deepEqual(await excluded.evaluate(node => {
            const style = getComputedStyle(node);
            return [style.backgroundColor, style.borderTopWidth];
        }), ['rgb(255, 255, 255)', '1px']);
        for (const width of [360, 390]) {
            await page.setViewportSize({ width, height: 800 });
            await stableUI(page, '.memory-library .memory-library-role-preview');
            assert.ok(await role.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
            assert.ok(await card.evaluate(node => node.getBoundingClientRect().right <= innerWidth + 1));
            if (out) await page.screenshot({ path: path.join(out, `role-view-${width}.png`) });
        }
        await library.getByRole('button', { name: '使用说明' }).click();
        const guidance = page.locator('#panel-explanation-dialog');
        await guidance.getByText(/这里只展示当前角色/).waitFor();
        await guidance.locator('.message-forward-close').click();
        await library.getByRole('button', { name: '返回上一级' }).click();
        assert.equal(await trigger.evaluate(node => node === document.activeElement), true);
        assert.equal(await role.locator('article').count(), 0);

        await trigger.click();
        const original = role.getByText('[我的消息：我把蓝伞放进寄存柜十六格。]', { exact: true });
        const emptyRole = role.getByText('当前角色没有符合条件的便签', { exact: true });
        await evidence.click();
        await original.waitFor();
        await page.evaluate(async () => {
            const chat = db.characters[0];
            window.originalRoleSource = chat.history[0].content;
            chat.history[0].content = '原话已修改';
            await saveData();
        });
        await emptyRole.waitFor({ timeout: 3500 });
        assert.equal(await original.count(), 0);
        assert.equal(await role.locator('article').count(), 0);
        const invalidSummary = role.locator('.memory-role-excluded summary');
        await invalidSummary.click();
        await role.getByText('原话失效 1 条', { exact: true }).waitFor();
        await page.evaluate(() => { db.characters[0].history[0].content = window.originalRoleSource; });
        await library.getByRole('button', { name: '返回上一级' }).click();
        await trigger.click();
        await role.getByText('已明确告知', { exact: true }).waitFor();

        await evidence.press('Enter');
        await original.waitFor();
        await page.evaluate(async () => {
            const chat = db.characters[0];
            window.preWithdrawal = structuredClone(chat.history[0]);
            await withdrawMessage(chat.history[0].id);
            if (!chat.history[0].isWithdrawn) throw new Error('Fixture source was not withdrawn');
        });
        await emptyRole.waitFor({ timeout: 3500 });
        assert.equal(await original.count(), 0);
        assert.equal(await role.locator('article').count(), 0);
        await page.evaluate(() => { db.characters[0].history[0] = structuredClone(window.preWithdrawal); });
        await back.click();
        await trigger.click();
        await role.getByText('已明确告知', { exact: true }).waitFor();

        await page.evaluate(async () => {
            const chat = db.characters[0];
            const continuity = UvUMemoryContinuity;
            const historyRow = { ...chat.history[0], id: 'role-still-valid', content: '另一条有效原话' };
            chat.history.push(historyRow);
            await continuity.save(chat, {
                ...chat.memoryContinuity[0], id: 'role-still-valid', kind: 'knowledge',
                note: '这条便签不受影响', knowledgeState: 'observed', transition: undefined,
                sourceRefs: [continuity.messageRef(historyRow)], revision: 1,
            }, null, () => {});
        });
        const retainedCard = role.locator('.memory-role-card').filter({ hasText: '这条便签不受影响' });
        const retainedDisclosure = retainedCard.getByText('对照原话', { exact: true });
        await retainedDisclosure.press('Enter');
        await retainedCard.getByText('另一条有效原话', { exact: true }).waitFor();
        await page.evaluate(() => { db.characters[0].history[0].content = '第一条原话已修改'; });
        await role.getByText('已明确告知', { exact: true }).waitFor({ state: 'detached', timeout: 3500 });
        assert.equal(await retainedCard.getByText('另一条有效原话', { exact: true }).isVisible(), true);
        assert.equal(await retainedDisclosure.evaluate(node => node === document.activeElement), true);
        await page.evaluate(() => { db.characters[0].history[0].content = window.preWithdrawal.content; });
        await role.getByText('已明确告知', { exact: true }).waitFor({ timeout: 3500 });

        for (const change of ['archive', 'character']) {
            await page.evaluate(kind => {
                const chat = db.characters[0];
                window.roleReturn = { archiveId: chat.activeArchiveId, chatId: currentChatId };
                if (kind === 'archive') chat.activeArchiveId = 'different-archive';
                else currentChatId = 'different-character';
            }, change);
            await role.getByText('暂时无法核对便签', { exact: true }).waitFor();
            assert.equal(await role.locator('.memory-role-card, .memory-role-excluded, .memory-role-scope').count(), 0);
            await page.evaluate(() => {
                db.characters[0].activeArchiveId = window.roleReturn.archiveId;
                currentChatId = window.roleReturn.chatId;
            });
            await back.click();
            await trigger.click();
            await role.getByText('已明确告知', { exact: true }).waitFor();
        }

        await page.evaluate(() => { db.characters[0].myPersona = '另一位用户'; });
        await role.getByText('暂时无法核对便签', { exact: true }).waitFor();
        assert.equal(await role.locator('.memory-role-card, .memory-role-excluded, .memory-role-scope').count(), 0);
        await library.getByRole('button', { name: '关闭' }).click();
        await library.waitFor({ state: 'detached' });
        await page.evaluate(() => openMemoryLibrary());
        await notes.locator(':scope > summary').click();
        await trigger.click();
        await role.getByText('当前角色没有符合条件的便签', { exact: true }).waitFor();
        assert.equal(await role.locator('.memory-role-card, .memory-role-excluded').count(), 0);
        assert.deepEqual(errors, []);
        console.log('Chromium 360/390: live source invalidation, preserved disclosure, role isolation, cache observation and three byte-identical request bodies');
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
