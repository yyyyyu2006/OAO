const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fullApp, stableUI } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    try {
        const { page, context, errors } = await app.page();
        page.setDefaultTimeout(8000);
        await page.evaluate(async () => {
            const chat = { id: 'recall-ui', realName: '晴', myName: '我', maxMemory: 20,
                history: [{ id: 'question', role: 'user', content: '哪天归还借来的书？', timestamp: Date.now() }],
                memoryJournals: [{ id: 'book', title: '图书馆归还日期和下班后的计划', content: '原定这周五下班后归还借来的书。图书馆周五晚上八点关门，可以走南门进馆。带上借书证和夹在书里的归还单，路上顺便帮阿晴取她预订的杂志。若遇临时闭馆，就把书投入南门旁的自助还书箱，回来再核对借阅记录。', createdAt: Date.now() }],
                autoMemorySettings: { vectorSearchEnabled: true, vectorThreshold: .8, keepRecent: 20 } };
            db.characters = [chat];
            db.apiSettings = { provider: 'newapi', url: 'https://fixture.invalid/v1', key: 'fixture', model: 'chat' };
            db.vectorMemoryApiSettings = { provider: 'newapi', url: 'https://fixture.invalid/v1', key: 'fixture', embeddingModel: 'fixed' };
            ensureAllChatArchives();
            openChatRoom(chat.id, 'private');
            await saveData();
            scheduleAutoMemory = () => {};
            window.requestBodies = [];
            window.embeddingCalls = 0;
            window.matchRecall = true;
            requestMemoryEmbedding = async query => { window.embeddingCalls++; window.lastEmbeddingQuery = query; return window.matchRecall ? [1, 0] : [0, 1]; };
            requestMemoryEmbeddings = async texts => { window.embeddingCalls++; return texts.map(() => [1, 0]); };
            handleAiReplyContent = async () => true;
            const nativeFetch = window.fetch;
            window.fetch = async (url, options) => {
                if (!String(url).startsWith('https://fixture.invalid/')) return nativeFetch(url, options);
                requestBodies.push(options.body);
                return Response.json({ choices: [{ message: { content: '知道了' } }] });
            };
            await getAiReply(chat.id, 'private', true);
            openMemoryLibrary();
        });
        await stableUI(page, '.memory-library');
        const card = page.locator('.memory-library > .feature-dialog-card');
        await card.getByRole('button', { name: '检索', exact: true }).click();
        const history = card.locator('.memory-recall-history');
        await history.locator(':scope > summary').click();
        const checkbox = history.getByRole('switch', { name: '记录实际请求诊断' });
        assert.equal(await checkbox.isChecked(), false);
        await checkbox.check();
        const proof = await page.evaluate(async () => {
            await getAiReply('recall-ui', 'private', true);
            const chat = db.characters[0];
            return { row: UvURequestDiagnostics.getRecalls(chat)[0], report: UvURequestDiagnostics.get(chat), bodies: requestBodies };
        });
        assert.equal(proof.bodies.length, 2);
        assert.equal(proof.bodies[0], proof.bodies[1]);
        assert.match(proof.bodies[1], /原定这周五/);
        assert.equal(proof.row.phase, 'applied');
        assert.equal(proof.row.applied, 1);
        assert.equal(proof.report.attemptId, proof.row.attemptId);
        await history.getByRole('button', { name: '刷新记录' }).click();
        const round = history.locator('.memory-recall-round').first();
        await round.locator(':scope > summary').click();
        const source = round.locator('.memory-recall-source');
        await source.locator(':scope > summary').click();
        await source.getByText(/原定这周五下班后/).waitFor();
        const secondTabUrl = app.origin + '/recall-diagnostics-test-tab';
        await context.route(secondTabUrl, route => route.fulfill({ contentType: 'text/html', body:
            '<script src="/js/vendor/dexie/3.2.4/dexie.min.js"></script><script src="/js/db.js"></script>' +
            '<script src="/js/modules/request_memory_diagnostics.js"></script><script>initDatabase()</script>' }));
        const other = await context.newPage();
        await other.goto(secondTabUrl, { waitUntil: 'domcontentloaded' });
        await other.waitForFunction(() => window.UvURequestDiagnostics?.isEnabled() === true);
        await source.getByRole('button', { name: '有用', exact: true }).click();
        await source.getByRole('button', { name: '撤销有用', exact: true }).waitFor();
        await source.getByRole('button', { name: '撤销有用', exact: true }).click();
        await source.getByRole('button', { name: '有用', exact: true }).waitFor();
        await source.getByRole('button', { name: '本轮不相关' }).click();
        await source.getByRole('button', { name: '撤销不相关' }).waitFor();
        await source.getByRole('button', { name: '撤销不相关' }).click();
        await source.getByRole('button', { name: '本轮不相关' }).waitFor();
        await source.getByRole('button', { name: '更正内容' }).click();
        const editor = page.locator('.memory-library .memory-library').filter({ hasText: '编辑记忆' });
        await editor.waitFor();
        await editor.getByRole('button', { name: '关闭', exact: true }).click();
        assert.ok(await card.evaluate(el => {
            const history = el.querySelector('.memory-recall-history');
            return el.getBoundingClientRect().right <= innerWidth + 1 && history.scrollWidth <= history.clientWidth + 1;
        }));
        if (process.env.UVU_BROWSER_OUTPUT_DIR) {
            fs.mkdirSync(process.env.UVU_BROWSER_OUTPUT_DIR, { recursive: true });
            await history.locator(':scope > summary').evaluate(element => element.scrollIntoView({ block: 'start', behavior: 'instant' }));
            await page.screenshot({ path: path.join(process.env.UVU_BROWSER_OUTPUT_DIR, 'recall-history-390.png') });
        }
        await page.evaluate(() => {
            db.characters[0].memoryJournals[0].memorySourceTarget = { chatId: 'unrelated', archiveId: 'unrelated' };
        });
        await source.getByText(/失去引用权限/).waitFor();
        assert.equal(await source.getByText(/原定这周五/).count(), 0);
        assert.equal(await source.getByRole('button', { name: '更正内容' }).count(), 0);
        await page.evaluate(() => { delete db.characters[0].memoryJournals[0].memorySourceTarget; });
        await source.locator(':scope > summary').click();
        await source.locator(':scope > summary').click();
        await source.getByText(/原定这周五/).waitFor();
        await other.evaluate(async () => {
            const stored = await dexieDB.characters.get('recall-ui');
            stored.memoryJournals[0].qualityReview = { status: 'pending' };
            await dexieDB.characters.put(stored);
        });
        await source.getByText(/失去引用权限/).waitFor();
        assert.equal(await source.getByText(/原定这周五/).count(), 0);
        await other.evaluate(async () => {
            const stored = await dexieDB.characters.get('recall-ui');
            delete stored.memoryJournals[0].qualityReview;
            await dexieDB.characters.put(stored);
        });
        await source.locator(':scope > summary').click();
        await source.locator(':scope > summary').click();
        await source.getByText(/原定这周五/).waitFor();
        await page.evaluate(() => { db.characters[0].memoryJournals[0].content = '已更正。'; });
        await source.getByText(/来源已编辑/).waitFor();
        assert.equal(await source.getByText(/原定这周五/).count(), 0);
        await page.evaluate(async () => {
            window.matchRecall = false;
            db.characters[0].history[0].content = '今天太阳几点落山？';
            await getAiReply('recall-ui', 'private', true);
        });
        await history.getByRole('button', { name: '刷新记录' }).click();
        await history.getByText(/无通过候选/).waitFor().catch(async error => {
            const state = await page.evaluate(() => ({ rows: UvURequestDiagnostics.getRecalls(db.characters[0]), status: getVectorMemoryDiagnostics(db.characters[0]), sent: requestBodies.length }));
            throw new Error(JSON.stringify(state), { cause: error });
        });
        const followUp = await page.evaluate(async () => {
            const chat = db.characters[0];
            chat.autoMemorySettings.smartVectorQueryEnabled = true;
            chat.history[0].content = '还书具体是哪天？';
            window.matchRecall = true;
            handleAiReplyContent = async () => {
                chat.history.push({ id: 'last-reply', role: 'assistant', content: '那次有约定。', timestamp: Date.now() });
                return true;
            };
            await getAiReply(chat.id, 'private', true);
            chat.history.push({ id: 'follow-up', role: 'user', content: '那后来呢？', timestamp: Date.now() });
            handleAiReplyContent = async () => true;
            await getAiReply(chat.id, 'private', true);
            return { query: lastEmbeddingQuery, row: UvURequestDiagnostics.getRecalls(chat)[0], body: requestBodies.at(-1) };
        });
        assert.match(followUp.query, /上一轮已使用的记忆来源/);
        assert.equal(followUp.row.phase, 'applied');
        assert.match(followUp.body, /已更正/);
        const cancelled = await page.evaluate(async () => {
            const chat = db.characters[0], lookup = requestMemoryEmbedding;
            chat.history.at(-1).content = '这是新的查询，用来验证生成取消后的生命周期判断。';
            let entered;
            const waiting = new Promise(resolve => { entered = resolve; });
            requestMemoryEmbedding = (_query, _config, signal) => new Promise((_, reject) => {
                signal.addEventListener('abort', () => reject(signal.reason), { once: true });
                entered();
            });
            const before = requestBodies.length;
            const pending = getAiReply(chat.id, 'private', true);
            await waiting;
            stopAiReply(getChatGeneration(chat.id, 'private'));
            await pending;
            requestMemoryEmbedding = lookup;
            return { row: UvURequestDiagnostics.getRecalls(chat)[0], sent: requestBodies.length - before };
        });
        assert.equal(cancelled.row.phase, 'cancelled');
        assert.equal(cancelled.sent, 0);
        await page.evaluate(async () => {
            const chat = db.characters[0];
            chat.history.at(-1).content = '测试诊断关闭时已经开始的一轮。';
            const lookup = requestMemoryEmbedding;
            let entered;
            const waiting = new Promise(resolve => { entered = resolve; });
            requestMemoryEmbedding = async (...args) => {
                requestMemoryEmbedding = lookup;
                await new Promise(resolve => { window.resumeRecall = resolve; entered(); });
                return lookup(...args);
            };
            window.pendingOptOut = getAiReply(chat.id, 'private', true).finally(() => { requestMemoryEmbedding = lookup; });
            await waiting;
        });
        await other.evaluate(() => UvURequestDiagnostics.setEnabled(false));
        await history.getByText('诊断记录已关闭。').waitFor();
        assert.equal(await checkbox.isChecked(), false);
        assert.equal(await history.locator('.memory-recall-round').count(), 0);
        const optOut = await page.evaluate(async () => {
            const chat = db.characters[0], before = requestBodies.length;
            window.resumeRecall();
            await window.pendingOptOut;
            await getAiReply(chat.id, 'private', true);
            return { dispatched: requestBodies.length - before, records: UvURequestDiagnostics.getRecalls(chat).length,
                report: UvURequestDiagnostics.get(chat) };
        });
        assert.deepEqual(optOut, { dispatched: 2, records: 0, report: null });
        await other.evaluate(() => UvURequestDiagnostics.setEnabled(true));
        await history.getByText(/暂无记录/).waitFor();
        assert.equal(await checkbox.isChecked(), true);
        await page.evaluate(() => getAiReply(db.characters[0].id, 'private', true));
        const switched = await page.evaluate(async () => {
            const chat = db.characters[0], before = chat.activeArchiveId;
            const oldCount = UvURequestDiagnostics.getRecalls(chat).length;
            const created = await createBlankArchive();
            return { before, after: chat.activeArchiveId, created, oldCount, current: UvURequestDiagnostics.getRecalls(chat).length };
        });
        assert.equal(switched.created, true);
        assert.notEqual(switched.before, switched.after);
        assert.ok(switched.oldCount > 0);
        assert.equal(switched.current, 0);
        await history.getByRole('button', { name: '刷新记录' }).click();
        assert.equal(await history.locator('.memory-recall-round').count(), 0);
        await page.evaluate(() => {
            document.querySelector('.memory-library')?.remove();
            openMemoryLibrary();
        });
        await stableUI(page, '.memory-library');
        await card.getByRole('button', { name: '检索', exact: true }).click();
        await history.locator(':scope > summary').click();
        await history.getByText(/暂无记录/).waitFor();
        await checkbox.uncheck();
        await history.getByText('诊断记录已关闭。').waitFor();
        assert.equal(await history.locator('.memory-recall-round').count(), 0);
        await page.evaluate(() => openCharacterMemos(db.characters[0]));
        const memos = page.locator('#character-memos-dialog');
        await memos.getByRole('tab', { name: '整理设置', exact: true }).click();
        await memos.getByText('实际请求诊断', { exact: true }).click();
        const memoSwitch = memos.getByRole('switch', { name: '记录实际请求诊断' });
        assert.equal(await memoSwitch.isChecked(), false);
        await other.evaluate(() => UvURequestDiagnostics.setEnabled(true));
        await memos.getByText(/暂无记录/).waitFor();
        assert.equal(await memoSwitch.isChecked(), true);
        await other.evaluate(() => UvURequestDiagnostics.setEnabled(false));
        await memos.getByText('记录已关闭', { exact: true }).waitFor();
        assert.equal(await memoSwitch.isChecked(), false);
        await other.close();
        assert.deepEqual(errors, []);
        console.log('390px recall history: identical request bytes, feedback, correction, live and saved source revocation, cross-tab opt-out with a pending request, no hits, follow-up, cancellation and archive isolation');
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
