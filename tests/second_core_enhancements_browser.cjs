'use strict';

const assert = require('node:assert/strict');
const { fullApp } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    try {
        const { page, errors } = await app.page();
        await page.setViewportSize({ width: 390, height: 844 });
        await page.evaluate(async () => {
            const chat = {
                id: 'second-core-char', realName: '沈砚', remarkName: '沈砚', myName: '我',
                activeArchiveId: 'archive-current', history: [], memoryJournals: [], maxMemory: 20,
                worldBookIds: ['bound-book']
            };
            db.characters = [chat];
            db.groups = [];
            db.worldBooks = [
                { id: 'bound-book', type: 'entry', position: 'before', content: '你好世界' },
                { id: 'unsupported-book', type: 'entry', position: 'unsupported', content: '不应计入当前常驻条目估算'.repeat(20) }
            ];
            const base = {
                category: '生活', createdAt: Date.now() - 120 * 86400000,
                content: '两人约定周六下午在旧书店见面，带上那本蓝色封面的旅行笔记。'
            };
            chat.memoryJournals = [
                { ...base, id: 'memory-a', title: '旧书店约定' },
                { ...base, id: 'fact-tea', title: '饮品记录一', content: '我喜欢喝茶。' },
                { ...base, id: 'fact-coffee', title: '饮品记录二', content: '我喜欢喝咖啡。' },
                ...Array.from({ length: 501 }, (_, index) => ({
                    id: 'filler-' + index, title: '独立填充记忆', content: '档案记录编号 ' + index,
                    createdAt: Date.now()
                })),
                { ...base, id: 'memory-b', title: '周末行程', category: '计划' }
            ];
            chat.sceneMode = UvUScene.defaultMode();
            chat.sceneDraft = {
                version: 1, id: 'draft-fixture', sessionId: chat.sceneMode.sessionId,
                reason: '模拟截断返回', raw: '思考内容</thinking>\n{"blocks":[{"kind":"narration","text":"雨停了。"},{"kind":"dialogue","text":"我们走吧。"},{"kind":"dialogue","text":"未完整' + 'a'.repeat(400)
            };
            await saveData();
            openChatRoom(chat.id, 'private');
            for (const journal of chat.memoryJournals.slice(1, 3)) {
                await saveMemoryFactReview(chat, journal, 'add', {
                    fact: journal.content, subject: 'user', attribute: '饮品偏好',
                    value: journal.id === 'fact-tea' ? '茶' : '咖啡',
                    polarity: 'positive', period: 'current'
                });
            }
        });

        await page.evaluate(() => openMemoryLibrary());
        const library = page.locator('.memory-library');
        await library.getByRole('button', { name: '记忆体检', exact: true }).click();
        const inspection = library.locator('.memory-library-inspection');
        await inspection.getByText('疑似重复，可进入手动合并', { exact: true }).waitFor();
        await inspection.getByText('事实冲突或日期未知', { exact: true }).waitFor();
        await inspection.getByText('90 天未召回', { exact: true }).waitFor();
        await inspection.getByRole('button', { name: '查看并人工核对', exact: true }).click();
        const reader = page.locator('#draft-memory-reader');
        const facts = reader.locator('.draft-memory-original > details[open] .memory-fact-review[open]');
        await facts.locator('.memory-fact-pair > pre').filter({ hasText: '我喜欢喝咖啡' }).waitFor({ timeout: 5000 }).catch(async error => {
            console.error('reader', await reader.count(), await reader.allTextContents(), 'browser errors', errors);
            throw error;
        });
        await facts.getByLabel('生效日期（选填）').fill('2026-11-01');
        await facts.getByRole('button', { name: '对方替代本篇', exact: true }).click();
        await facts.getByText('已确认关系：对方替代本篇 · 生效日期：2026-11-01', { exact: true }).waitFor();
        await reader.getByRole('button', { name: '关闭', exact: true }).click();
        await inspection.locator('article').filter({ hasText: '旧书店约定' })
            .getByRole('button', { name: '查看原文', exact: true }).click();
        await reader.getByText('两人约定周六下午在旧书店见面，带上那本蓝色封面的旅行笔记。', { exact: true }).waitFor();
        await reader.locator('.draft-memory-original > details[open]').getByText('手动记忆，无关联聊天楼层。').waitFor();
        await reader.getByRole('button', { name: '关闭', exact: true }).click();
        await inspection.getByRole('button', { name: '选择两条并进入手动合并', exact: true }).click();
        await library.getByRole('button', { name: '确认手动合并', exact: true }).waitFor();
        assert.equal(await library.locator('.memory-library-groups .memory-library-card').count(), 1);
        await library.locator('[data-action=\"close\"]').click();

        await page.setViewportSize({ width: 320, height: 740 });
        await page.evaluate(() => {UvUScene.refresh();document.getElementById('scene-recover').click();});
        await page.getByRole('button',{name:'重试本地解析'}).click();
        assert.equal(await page.evaluate(()=>db.characters[0].history.length),0);
        const scenePreview = page.locator('#scene-draft-preview');
        assert.equal(await scenePreview.getByText('完整段落 1 · 旁白', { exact: true }).count(), 1);
        assert.match(await scenePreview.innerText(), /尾部原文未通过校验/);
        await scenePreview.getByText('查看未通过校验的尾部原文').click();
        assert.equal(await scenePreview.locator('details pre').evaluate(element => element.scrollWidth <= element.clientWidth), true);
        await scenePreview.getByRole('button', { name: '仅提取完整段落并写入', exact: true }).click();
        await page.locator('#scene-mode-modal').waitFor({ state: 'hidden' });
        await page.waitForFunction(() => db.characters[0].history.length === 1 && db.characters[0].sceneDraft?.raw.startsWith('{"kind"'));
        assert.equal(await page.evaluate(() => db.characters[0].history[0].scene.blocks.length), 2);
        await page.evaluate(()=>document.getElementById('scene-recover').click());
        await page.getByRole('button',{name:'丢弃草稿'}).click();
        assert.ok(await page.evaluate(()=>db.characters[0].sceneDraft));
        page.removeAllListeners('dialog');
        page.once('dialog',dialog=>dialog.accept());
        await page.getByRole('button',{name:'丢弃草稿'}).click();
        await page.locator('#scene-mode-modal').waitFor({state:'hidden'});
        assert.equal(await page.evaluate(()=>db.characters[0].sceneDraft),undefined);

        await page.evaluate(() => {
            const chat = db.characters[0], archiveId = chat.activeArchiveId;
            const shared = chat.memoryJournals[0].content;
            chat.memoryJournals.find(journal => journal.id === 'memory-a').content = '去年冬天下了很大的雪，前台递来了一把雨伞。' + shared;
            chat.memoryJournals.find(journal => journal.id === 'memory-b').content = '这条记录只用于前面的跨页合并测试。';
            db.uvuStoryBridgeSettings = { pendingScenes: {
                'second-core-char_scene': {
                    characterKey: 'second-core-char', archiveId,
                    title: '重复的周末剧情', partCount: 1,
                    parts: { 1: shared + '昨天下午路过电影院，忽然看见街对面摆满了白色的花。' }
                }
            } };
            UvUStoryBridge.renderReview(true);
            switchScreen('uvu-story-bridge-screen');
            document.querySelector('#uvu-story-bridge-screen').monoNavigate('review');
        });
        const review = page.locator('#uvu-bridge-review-list');
        await review.locator('details').filter({ hasText: '重复的周末剧情' }).locator(':scope > summary').click();
        await review.getByText('疑似与已有记忆重复（检测到连续重叠片段）', { exact: true }).waitFor();
        await review.getByText('展开对比已有记忆：旧书店约定', { exact: true }).click();
        assert.match(await review.locator('details pre').last().innerText(), /前台递来了一把雨伞/);

        await page.evaluate(() => switchScreen('edit-world-book-screen'));
        const tokenEstimate = page.locator('.worldbook-token-estimate');
        await page.locator('#world-book-content').fill('OpenAI 与 中文设定');
        assert.equal(await tokenEstimate.innerText(), '本条约 13 字 · 7 Token');
        await page.locator('#world-book-content').fill('九个字的设定正文哦');
        assert.equal(await tokenEstimate.innerText(), '本条约 9 字 · 9 Token');
        assert.deepEqual(errors, []);
        console.log('PASS second core enhancements: local memory inspection, validated scene recovery, archive-scoped Tavern duplicate hint, worldbook token estimate');
    } finally {
        await app.close();
    }
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
