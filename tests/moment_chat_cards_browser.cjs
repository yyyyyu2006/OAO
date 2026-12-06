const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { fullApp, root, stableUI } = require('./helpers/full_app_browser.cjs');

const evidence = path.resolve(process.env.UVU_MOMENT_CARD_EVIDENCE || path.join(root, 'outputs/moment-chat-cards'));
fs.mkdirSync(evidence, { recursive: true });

async function run() {
    const app = await fullApp();
    try {
        const { page, errors } = await app.page();
        page.removeAllListeners('dialog');
        page.on('dialog', dialog => dialog.accept());
        const card = page.locator('#message-area .uvu-moment-card');
        const cardWith = text => card.filter({ hasText: text });
        const openChat = () => page.evaluate(() => openChatRoom('moments-fixture', 'private'));
        await page.evaluate(async () => {
            window.whenNearby = Date.now();
            const chat = {
                id: 'moments-fixture', realName: '江屿', myName: '小满', persona: '喜欢在周末散步。',
                avatar: 'assets/home/default-friend.jpg', myAvatar: 'assets/home/default-avatar.jpg',
                showStatusUpdateMsg: false, history: [], maxMemory: 8, worldBookIds: []
            };
            db.characters = [chat];
            ensureAllChatArchives();
            db.apiSettings = { provider: 'newapi', url: 'https://moment-fixture.invalid', key: 'fixture', model: 'fixture', streamEnabled: false };
            await UvUMoments.configure(chat, { enabled: true, charReplies: false, npcsEnabled: false });
        });
        await openChat();
        assert.equal(await card.count(), 0);
        await page.evaluate(() => { switchScreen('moments-screen'); renderMomentsScreen(); });
        await page.getByRole('button', { name: '动态互动设置' }).click();
        const settings = page.locator('.ms-overlay');
        assert.equal(await settings.getByLabel('聊天内动态卡片').isChecked(), false);
        await settings.getByLabel('聊天内动态卡片').check();
        await settings.getByRole('button', { name: '保存', exact: true }).click();
        await settings.waitFor({ state: 'detached' });
        await page.getByRole('button', { name: '发动态', exact: true }).click();
        await settings.getByLabel('正文', { exact: true }).fill('今天出门散步。');
        await page.getByRole('button', { name: '发布', exact: true }).click();
        await settings.waitFor({ state: 'detached' });
        await page.evaluate(() => switchScreen('chat-room-screen'));
        const plain = cardWith('今天出门散步。');
        await plain.waitFor();
        assert.equal(await page.evaluate(() => db.characters[0].history.length), 0);
        const colors = locator => locator.evaluate(el => {
            const css = getComputedStyle(el);
            return [css.backgroundColor, css.color, css.fontSize];
        });
        const fallback = ['rgb(255, 255, 255)', 'rgb(0, 0, 0)', '15px'];
        assert.deepEqual(await colors(plain), fallback);

        const outcomes = await page.evaluate(async () => {
            const chat = db.characters[0];
            const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
            const preview = new URL('assets/home/default-photo.jpg', location.href).href;
            chat.history.push({ id: 'anchor', role: 'user', content: '窗外天气很好。', timestamp: whenNearby });
            renderMessages(false, true);
            const publish = input => UvUMoments.publish(chat, input);
            const cover = await publish({ content: '真实首图', images: [preview, png], submissionId: 'cover' });
            const retry = await publish({ content: '真实首图', images: [preview, png], submissionId: 'cover' });
            await publish({ content: '首图已失效', images: [new URL('assets/missing-card-cover.jpg', location.href).href, preview] });
            const old = dexieDB.transaction;
            dexieDB.transaction = () => Promise.reject(new Error('fixture save failure'));
            let failed = false;
            try { await publish({ content: '失败后不显示', submissionId: 'retry-after-failure' }); } catch { failed = true; }
            finally { dexieDB.transaction = old; }
            const rolledBack = !chat.moments.some(post => post.content === '失败后不显示') && chat.momentChatCards.length === 3;
            const recovered = await publish({ content: '失败重试成功', submissionId: 'retry-after-failure' });
            return { same: cover.id === retry.id, preview, coverId: cover.id, failed, rolledBack, recovered: !!recovered };
        });
        assert.deepEqual([outcomes.same, outcomes.failed, outcomes.rolledBack, outcomes.recovered], [true, true, true, true]);
        assert.equal(await card.count(), 4);
        const covered = cardWith('真实首图');
        await covered.locator('.uvu-moment-card-cover').evaluate(async el => { await el.decode(); });
        assert.equal(await covered.locator('.uvu-moment-card-cover').getAttribute('src'), outcomes.preview);
        assert.deepEqual((await colors(covered)).slice(1), ['rgb(255, 255, 255)', '15px']);
        const broken = cardWith('首图已失效');
        await broken.locator('.uvu-moment-card-cover').waitFor({ state: 'detached' });
        assert.deepEqual(await colors(broken), fallback);
        await page.locator('#toast-notification.show').waitFor({ state: 'detached' });
        await stableUI(page, '#message-area');
        await page.locator('#message-area').screenshot({ path: path.join(evidence, 'chat-390.png') });
        await page.setViewportSize({ width: 320, height: 740 });
        assert.equal(await page.locator('#message-area').evaluate(el => el.scrollWidth <= el.clientWidth), true);
        const bubbleWidth = () => page.locator('[data-id="anchor"] .message-bubble').evaluate(el => el.getBoundingClientRect().width);
        const originalWidth = await bubbleWidth();

        await covered.focus();
        await page.keyboard.press('Enter');
        const detail = page.getByRole('dialog', { name: '动态详情' });
        await detail.waitFor();
        assert.match(await detail.textContent(), /小满/);
        assert.equal(await detail.getByAltText('动态配图').count(), 2);
        await page.screenshot({ path: path.join(evidence, 'detail-320.png') });
        await page.keyboard.press('Escape');
        await detail.waitFor({ state: 'detached' });
        assert.equal(await covered.evaluate(el => el === document.activeElement), true);

        await page.evaluate(async () => {
            const chat = db.characters[0];
            await UvUMoments.configure(chat, { momentChatCardsEnabled: false });
            window.sentMomentBodies = [];
            const normalFetch = window.fetch;
            window.fetch = (url, init) => {
                if (!String(url).startsWith('https://moment-fixture.invalid')) return normalFetch(url, init);
                sentMomentBodies.push(JSON.parse(init.body));
                return Promise.resolve(new Response(JSON.stringify({
                    choices: [{ message: { content: '[江屿 发布了一条带图动态：山间清晨|早上去山里走了一圈。]' } }]
                }), { headers: { 'Content-Type': 'application/json' } }));
            };
            window.savedMomentFixture = structuredClone(chat);
            await getAiReply(chat.id, 'private');
        });
        assert.equal(await card.count(), 0);
        assert.equal(await bubbleWidth(), originalWidth);
        await page.clock.setFixedTime(new Date('2026-11-12T04:00:00Z'));
        await page.evaluate(async () => {
            Object.assign(db.characters[0], structuredClone(savedMomentFixture));
            await UvUMoments.configure(db.characters[0], { momentChatCardsEnabled: true });
            openChatRoom(db.characters[0].id, 'private');
            await getAiReply(db.characters[0].id, 'private');
        });
        assert.equal(await page.evaluate(() => sentMomentBodies.length), 2);
        const [disabledBody, enabledBody] = await page.evaluate(() => sentMomentBodies);
        assert.deepEqual(enabledBody, disabledBody, 'the full provider request must stay identical');
        const role = cardWith('早上去山里走了一圈。');
        await role.waitFor();
        assert.deepEqual(await colors(role), fallback, 'description alone is not an image');
        assert.equal(await page.evaluate(() => db.characters[0].history.filter(item => item.role === 'system').length), 1);
        await page.evaluate(() => {
            const chat = db.characters[0];
            chat.showStatusUpdateMsg = true;
            renderMessages(false, true);
        });
        assert.equal(await role.evaluate(el => el.parentElement.classList.contains('system-notification')), true);

        await role.click();
        await detail.waitFor();
        await page.evaluate(async () => {
            const chat = db.characters[0], post = chat.moments.find(item => item.content.includes('走了一圈'));
            await UvUMoments.updatePost(chat, post.id, { content: '已限制可见', audience: [{ kind: 'character', id: chat.id }] });
        });
        await detail.waitFor({ state: 'detached' });
        await page.getByText('这条动态已无法查看').waitFor();
        await page.evaluate(async id => { await UvUMoments.removePost(db.characters[0], id); }, outcomes.coverId);
        assert.equal(await covered.count(), 0);

        await page.evaluate(async () => {
            const chat = db.characters[0];
            const archiveId = chat.activeArchiveId;
            const active = chat.archives.find(item => item.id === archiveId);
            for (let i = 0; i < MESSAGES_PER_PAGE * 2; i++) {
                chat.history.push({ id: 'recent-' + i, role: 'user', content: '消息 ' + i, timestamp: Date.now() + i });
            }
            await saveData();
            chat.archives.push({ ...active, id: 'comparison-archive', data: captureArchiveData(chat) });
            assertFixtureScopes();
            function assertFixtureScopes() {
                const copy = storageExportChat(chat, true, true);
                if (copy.archives.find(item => item.id === 'comparison-archive').data.momentChatCards) throw Error('cross-archive export');
                for (const mode of [[true, false], [false, true]]) {
                    const partial = storageExportChat(chat, ...mode);
                    if (JSON.stringify(partial).includes('"momentChatCards')) throw Error('partial export leaked card fields');
                }
            }
            window.originalMomentArchive = archiveId;
            openChatRoom(chat.id, 'private');
        });
        assert.equal(await card.count(), 0, 'cards must stay with their older page');
        await page.getByRole('button', { name: '加载更早的消息' }).click();
        await page.getByRole('button', { name: '加载更早的消息' }).click();
        assert.equal(await card.count(), 3);
        await page.evaluate(() => switchChatArchive('comparison-archive'));
        assert.equal(await card.count(), 0);
        await page.evaluate(() => switchChatArchive(originalMomentArchive));
        await page.getByRole('button', { name: '加载更早的消息' }).click();
        await page.getByRole('button', { name: '加载更早的消息' }).click();
        assert.equal(await card.count(), 3);

        await page.evaluate(() => {
            Object.keys(selectedModules).forEach(key => selectedModules[key] = ['contacts', 'chats'].includes(key));
            Object.keys(selectedImportModules).forEach(key => selectedImportModules[key] = ['contacts', 'chats'].includes(key));
            switchScreen('storage-analysis-screen');
        });
        const [download] = await Promise.all([
            page.waitForEvent('download', { timeout: 8000 }),
            page.evaluate(() => handleExport())
        ]).catch(async error => {
            const message = await page.locator('#storage-backup-progress').textContent();
            throw new Error('备份未下载。' + message, { cause: error });
        });
        const bytes = fs.readFileSync(await download.path());
        const payload = JSON.parse(zlib.gunzipSync(bytes));
        const exported = payload.modules.characters[0];
        assert.match(download.suggestedFilename(), /\.ee$/);
        assert.equal(exported.momentChatCardsEnabled, true);
        assert.equal(exported.momentChatCards.length, 4);
        await page.evaluate(async () => {
            const chat = db.characters[0];
            delete chat.momentChatCards;
            delete chat.momentChatCardsEnabled;
            await saveData();
        });
        await page.locator('#storage-import-file').setInputFiles({ name: 'moment-cards.ee', mimeType: 'application/octet-stream', buffer: bytes });
        await page.waitForFunction(() => document.getElementById('storage-backup-progress')?.textContent.includes('导入已成功提交'));
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => db.characters[0]?.momentChatCards?.length === 4);
        await openChat();
        await page.getByRole('button', { name: '加载更早的消息' }).click();
        await page.getByRole('button', { name: '加载更早的消息' }).click();
        assert.equal(await card.count(), 3);
        await page.evaluate(async () => {
            const chat = db.characters[0], previous = chat.activeArchiveId;
            if (!await createBranchArchiveAtMessage('anchor')) throw Error('fixture branch failed');
            if (chat.momentChatCardsEnabled || chat.momentChatCards) throw Error('branch inherited card settings or entries');
            await switchChatArchive(previous);
        });
        await page.evaluate(async () => {
            const chat = db.characters[0], origin = chat.activeArchiveId;
            const transaction = dexieDB.transaction;
            let release;
            const barrier = new Promise(resolve => { release = resolve; });
            dexieDB.transaction = function (...args) {
                dexieDB.transaction = transaction;
                return barrier.then(() => transaction.apply(this, args));
            };
            const publication = UvUMoments.publish(chat, { content: '切档期间发布' });
            if (document.querySelector('#message-area').textContent.includes('切档期间发布')) throw Error('displayed before commit');
            const switching = switchChatArchive('comparison-archive');
            release();
            const [post, switched] = await Promise.all([publication, switching]);
            if (!switched || chat.moments.some(item => item.id === post.id)) throw Error('cross-archive post');
            await switchChatArchive(origin);
            if (!chat.momentChatCards.some(item => item.postId === post.id)) throw Error('original archive lost card');
        });
        await page.getByRole('button', { name: '加载更早的消息' }).click();
        await page.getByRole('button', { name: '加载更早的消息' }).click();
        await cardWith('切档期间发布').waitFor();
        assert.deepEqual(errors, []);
        console.log('PASS moment cards settings, first image, fallback, 15px, rollback, dedup, detail, permissions, layout, 1900 request equality, pagination, archive isolation, and .ee restore.');
    } finally {
        await app.close();
    }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
