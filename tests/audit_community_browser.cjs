'use strict';
const assert = require('node:assert/strict');
const { fullApp, stableUI } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    try {
        const { page, context, errors } = await app.page();
        page.setDefaultTimeout(10000);
        await page.evaluate(async origin => {
            const chat = { id: 'community-recheck-chat', realName: '主角', remarkName: '主角', myName: '我', persona: '主角人设', maxMemory: 20, history: [], memoryJournals: [] };
            const other = { id: 'community-recheck-other', realName: '旁观者', remarkName: '旁观者', myName: '我', persona: '旁观者人设', maxMemory: 20, history: [], memoryJournals: [] };
            db.characters = [chat, other]; db.groups = [];
            await saveData();
            await UvULifeBus.saveSettings({ internal: true, chatContext: false });
            await UvUMoments.configure(chat, { enabled: true, charReplies: true });
            await UvUCommunity.saveParticipants(chat, [UvUCalendar.owner(other)]);
            const post = await UvUCommunity.publish(chat, { content: '社区迟到回包测试', mode: 'anonymous', actorRef: { kind: 'user', id: chat.id }, audience: [{ kind: 'character', id: other.id }] });
            window.__communityRecheck = { chat, post };
            db.apiSettings = { ...(db.apiSettings || {}), secondary: { enabled: true, url: origin + '/fixture-api', model: 'fixture', key: 'fixture-key' } };
        }, app.origin);

        let apiStarted = false;
        let releaseApi;
        const apiReady = new Promise(resolve => { releaseApi = resolve; });
        await context.route('**/*', async route => {
            if (!route.request().url().includes('/fixture-api')) return route.continue();
            apiStarted = true;
            await apiReady;
            await route.fulfill({ status: 200, json: { content: '不应写入的迟到评论' } });
        });

        await page.evaluate(async () => {
            const { chat, post } = window.__communityRecheck;
            window.__communityController = new AbortController();
            window.__communityPending = UvUCommunity.react(chat, post.id, window.__communityController.signal);
        });
        await new Promise((resolve, reject) => {
            const started = () => apiStarted ? resolve() : setTimeout(started, 10);
            const timeout = setTimeout(() => reject(new Error('社区夹具 API 未收到请求')), 5000);
            const check = () => { if (apiStarted) { clearTimeout(timeout); resolve(); } else setTimeout(check, 10); };
            check();
        });
        await page.evaluate(() => window.__communityController.abort());
        releaseApi();
        await page.evaluate(async () => { try { await window.__communityPending; } catch (_) {} });
        const afterAbort = await page.evaluate(async () => {
            const state = await UvUCommunity.read(window.__communityRecheck.chat);
            return state.posts.find(item => item.id === window.__communityRecheck.post.id).comments.length;
        });
        assert.equal(afterAbort, 0, 'a late community response must not write after cancellation');

        await page.evaluate(() => {
            const container = document.createElement('section');
            container.id = 'community-recheck-container';
            container.innerHTML = '<main></main>';
            document.body.append(container);
            window.__communityMountContainer = container;
            window.__communityReadCount = 0;
            const original = UvUCommunity.read;
            window.__communityOriginalRead = original;
            UvUCommunity.read = async (...args) => { window.__communityReadCount++; return original(...args); };
        });
        await page.evaluate(async () => {
            await UvUCommunityUI.mount(window.__communityMountContainer);
            await UvUCommunityUI.mount(window.__communityMountContainer);
        });
        await page.evaluate(() => { window.__communityReadCount = 0; });
        await page.evaluate(async () => { await UvULifeBus.saveSettings({ internal: true, chatContext: false }); });
        await page.waitForTimeout(80);
        const reads = await page.evaluate(() => window.__communityReadCount);
        assert.equal(reads, 1, 'remounting community should leave one settings subscription');

        await page.evaluate(() => {
            const original = UvUCommunity.draft;
            window.__communityOriginalDraft = original;
            UvUCommunity.draft = () => new Promise(resolve => { window.__resolveCommunityDraft = () => resolve({ content: '模型生成的社区草稿' }); });
            UvUCommunityUI.compose(window.__communityRecheck.chat);
        });
        const composer = page.getByRole('dialog', { name: '社区草稿', exact: true });
        await composer.getByLabel('正文').fill('生成前的初稿');
        await composer.getByRole('button', { name: '生成草稿', exact: true }).evaluate(button => button.click());
        await page.waitForFunction(() => typeof window.__resolveCommunityDraft === 'function');
        await composer.getByLabel('正文').fill('用户正在继续写的内容');
        await page.evaluate(() => window.__resolveCommunityDraft());
        await page.waitForFunction(() => [...document.querySelectorAll('[role=dialog] [aria-live]')]
            .some(node => node.textContent.includes('保留')));
        assert.equal(await composer.getByLabel('正文').inputValue(), '用户正在继续写的内容');
        await composer.getByRole('button', { name: '采用生成草稿', exact: true }).click();
        assert.equal(await composer.getByLabel('正文').inputValue(), '模型生成的社区草稿');
        await page.evaluate(() => { UvUCommunity.draft = window.__communityOriginalDraft; UvULifeUI.close?.(); });
        assert.deepEqual(errors.filter(message => !/signal is aborted without reason/i.test(message)), []);
        console.log('PASS F-110 draft preservation, F-139 late community response cancellation and F-140 duplicate mount cleanup');
    } finally {
        await app.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
