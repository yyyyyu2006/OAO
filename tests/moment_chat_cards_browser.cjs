const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const zlib = require('node:zlib');
const { fullApp, root, stableUI } = require('./helpers/full_app_browser.cjs');

const evidence = path.resolve(process.env.UVU_MOMENT_CARD_EVIDENCE || path.join(root, 'outputs/moment-chat-cards'));
fs.mkdirSync(evidence, { recursive: true });

async function run() {
    const app = await fullApp();
    let imageServer;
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
        const fallback = ['rgb(255, 255, 255)', 'rgb(29, 29, 31)', '13.5px'];
        const theme = await page.addStyleTag({ content: `
            #message-area { background: #20242b !important; }
            #message-area button { background: transparent !important; opacity: .6 !important; }
        ` });
        assert.deepEqual(await colors(plain), fallback);
        assert.deepEqual(await plain.evaluate(el => {
            const css = getComputedStyle(el);
            return [css.borderColor, css.borderRadius];
        }), ['rgb(234, 234, 239)', '12px']);
        assert.equal(await plain.evaluate(el => getComputedStyle(el).opacity), '1');
        assert.deepEqual(await plain.locator('.uvu-moment-card-summary').evaluate(el => {
            const css = getComputedStyle(el);
            return [css.color, css.fontSize, css.fontWeight, css.lineHeight, css.textAlign];
        }), ['rgb(29, 29, 31)', '13.5px', '400', '20.925px', 'start']);
        assert.equal(await plain.locator('.uvu-moment-card-stats').textContent(), '0 喜欢 · 0 回复');
        const cardSizing = await plain.evaluate(el => {
            const rect = el.getBoundingClientRect();
            return [rect.width, el.parentElement.clientWidth, getComputedStyle(el).minHeight];
        });
        assert.ok(Math.abs(cardSizing[0] - Math.min(cardSizing[1] * 0.8, 304)) < 1);
        assert.equal(cardSizing[2], 'auto');

        const outcomes = await page.evaluate(async () => {
            const chat = db.characters[0];
            const swatch = color => {
                const canvas = document.createElement('canvas');
                const context = canvas.getContext('2d');
                context.fillStyle = color;
                context.fillRect(0, 0, canvas.width, canvas.height);
                return canvas.toDataURL();
            };
            const preview = swatch('#ece6d8'), dark = swatch('#161c24');
            chat.history.push({ id: 'anchor', role: 'user', content: '窗外天气很好。', timestamp: whenNearby });
            renderMessages(false, true);
            const publish = input => UvUMoments.publish(chat, input);
            const cover = await publish({ content: '真实首图', images: [preview, dark], submissionId: 'cover' });
            const retry = await publish({ content: '真实首图', images: [preview, dark], submissionId: 'cover' });
            await publish({ content: '首图已失效', images: [new URL('assets/missing-card-cover.jpg', location.href).href, preview] });
            const old = dexieDB.transaction;
            dexieDB.transaction = () => Promise.reject(new Error('fixture save failure'));
            let failed = false;
            try { await publish({ content: '失败后不显示', submissionId: 'retry-after-failure' }); } catch { failed = true; }
            finally { dexieDB.transaction = old; }
            const rolledBack = !chat.moments.some(post => post.content === '失败后不显示') && chat.momentChatCards.length === 3;
            const recovered = await publish({ content: '失败重试成功', submissionId: 'retry-after-failure' });
            return { same: cover.id === retry.id, preview, dark, coverId: cover.id, failed, rolledBack, recovered: !!recovered };
        });
        assert.deepEqual([outcomes.same, outcomes.failed, outcomes.rolledBack, outcomes.recovered], [true, true, true, true]);
        assert.equal(await card.count(), 4);
        const covered = cardWith('真实首图');
        const media = covered.locator('.uvu-moment-card-media');
        await media.waitFor();
        assert.equal(await media.locator('.uvu-moment-card-image').getAttribute('src'), outcomes.preview);
        assert.equal(await media.locator('.uvu-moment-card-media-count').textContent(), '2 张');
        assert.deepEqual(await colors(covered), fallback);
        assert.equal(await covered.locator('.uvu-moment-card-mark, .uvu-moment-card-cover, .uvu-moment-card-has-cover, .uvu-moment-card-light-cover').count(), 0);
        assert.equal(await covered.locator('.uvu-moment-card-head').textContent(), '小@小满动态提醒');
        assert.equal(await covered.locator('.uvu-moment-card-link').textContent(), '查看全文');
        assert.equal(await covered.locator('.uvu-moment-card-link-icon').evaluate(el => el.querySelector('path').getAttribute('d')), 'M7 17 17 7');
        assert.equal(await covered.locator('.uvu-moment-card-image').getAttribute('loading'), 'lazy');
        assert.equal(await covered.locator('.uvu-moment-card-image').getAttribute('referrerpolicy'), 'no-referrer');
        async function setCover(images) {
            await page.evaluate(async ({ id, images }) => {
                await UvUMoments.updatePost(db.characters[0], id, { images });
            }, { id: outcomes.coverId, images });
        }
        await setCover([outcomes.preview]);
        await media.locator('.uvu-moment-card-image').waitFor();
        assert.equal(await media.locator('.uvu-moment-card-media-count').count(), 0);
        await setCover([outcomes.dark, outcomes.preview]);
        await media.locator('.uvu-moment-card-media-count').waitFor();
        assert.deepEqual(await colors(covered), fallback);
        const remoteLight = Buffer.from(outcomes.preview.split(',')[1], 'base64');
        const remoteRequests = [];
        imageServer = http.createServer((req, res) => {
            remoteRequests.push([req.url, req.headers['sec-fetch-mode']]);
            if (req.url === '/missing') return res.writeHead(404).end();
            if (req.url === '/readable') res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Content-Type', 'image/png');
            res.end(remoteLight);
        });
        await new Promise(resolve => imageServer.listen(0, '127.0.0.1', resolve));
        const remote = 'http://127.0.0.1:' + imageServer.address().port + '/';
        await page.route(remote + '**', route => route.continue());
        await setCover([remote + 'readable']);
        await media.locator('.uvu-moment-card-image').waitFor();
        await setCover([remote + 'display-only']);
        await media.locator('.uvu-moment-card-image').waitFor();
        await page.waitForFunction(() => {
            const image = document.querySelector('.uvu-moment-card-image');
            return image?.src.endsWith('/display-only') && image.complete;
        });
        assert.deepEqual(await colors(covered), fallback, JSON.stringify(remoteRequests));
        assert.equal(remoteRequests.filter(([url]) => url.endsWith('/display-only')).length, 1);
        await setCover([remote + 'missing']);
        await media.waitFor({ state: 'detached' });
        await page.mouse.move(0, 0);
        assert.deepEqual(await colors(covered), fallback);
        await setCover([outcomes.preview, outcomes.dark]);
        await page.locator('.uvu-moment-card-media-count').filter({ hasText: '2 张' }).waitFor();
        assert.deepEqual(await colors(covered), fallback);
        const broken = cardWith('首图已失效');
        await broken.locator('.uvu-moment-card-media').waitFor({ state: 'detached' });
        assert.deepEqual(await colors(broken), fallback);
        await theme.evaluate(el => el.remove());
        await page.addStyleTag({ content: `
            #message-area { background: #fafafa !important; }
            #message-area button { background: #252525 !important; color: #fff !important; }
        ` });
        assert.deepEqual(await colors(plain), fallback, 'light wallpaper and broad dark button rules do not reduce card contrast');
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
        await detail.getByText('还没有评论').waitFor();
        const input = detail.getByRole('textbox', { name: '写评论' });
        const send = detail.getByRole('button', { name: '发送评论' });
        for (const width of [320, 390]) {
            await page.setViewportSize({ width, height: 740 });
            const [editor, action] = await Promise.all([input.boundingBox(), send.boundingBox()]);
            assert.ok(editor.width >= width - 135, 'editor takes the available width');
            assert.ok(action.width >= 68 && action.height >= 44);
            assert.ok(editor.x + editor.width < action.x);
            assert.equal(await send.evaluate(el => getComputedStyle(el).whiteSpace), 'nowrap');
        }
        assert.equal(await detail.getByRole('button', { name: '取消回复' }).count(), 0);
        await page.setViewportSize({ width: 320, height: 740 });
        await page.screenshot({ path: path.join(evidence, 'detail-320.png') });
        await page.keyboard.press('Escape');
        await detail.waitFor({ state: 'detached' });
        assert.equal(await covered.evaluate(el => el === document.activeElement), true);
        await covered.click();
        await detail.waitFor();
        const detailElement = await detail.elementHandle();
        await input.fill('第一条测试评论');
        await send.click();
        const firstComment = detail.locator('.ms-comment').filter({ hasText: '第一条测试评论' });
        await firstComment.waitFor();
        assert.equal(await input.inputValue(), '');
        await firstComment.getByRole('button', { name: '回复', exact: true }).click();
        const cancelReply = detail.getByRole('button', { name: '取消回复' });
        const reply = detail.getByRole('textbox', { name: '写回复' });
        await reply.fill('一条回复草稿');
        await cancelReply.click();
        assert.equal(await input.inputValue(), '一条回复草稿');
        assert.equal(await cancelReply.count(), 0);
        await firstComment.getByRole('button', { name: '回复', exact: true }).click();
        await page.evaluate(() => {
            const original = dexieDB.transaction;
            dexieDB.transaction = () => {
                dexieDB.transaction = original;
                return Promise.reject(new Error('fixture comment save failure'));
            };
        });
        await reply.press('Enter');
        await send.waitFor();
        await page.waitForFunction(() => {
            const send = document.querySelector('.ms-moment-card-detail .ms-send');
            return send && !send.disabled;
        });
        assert.equal(await reply.inputValue(), '一条回复草稿');
        assert.equal(await detail.getByText('一条回复草稿', { exact: true }).count(), 0);
        await send.click();
        await detail.getByText('一条回复草稿', { exact: true }).waitFor();
        assert.equal(await input.inputValue(), '');
        assert.equal(await detailElement.evaluate(el => el.isConnected), true);
        const comments = await page.evaluate(id => db.characters[0].moments.find(post => post.id === id).comments, outcomes.coverId);
        assert.equal(comments.length, 2);
        assert.equal(comments[1].replyToCommentId, comments[0].id);
        await page.keyboard.press('Escape');
        await detail.waitFor({ state: 'detached' });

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
        assert.equal(await role.locator('.uvu-moment-card-media').count(), 0);
        assert.equal(await page.evaluate(() => db.characters[0].history.filter(item => item.role === 'system').length), 1);
        await page.evaluate(() => {
            const chat = db.characters[0];
            chat.showStatusUpdateMsg = true;
            applyGlobalCss('#chat-room-screen .system-notification-bubble { display: block !important; }');
            renderMessages(false, true);
        });
        assert.equal(await role.evaluate(el => el.parentElement.matches('.system-notification.context-disabled')), true);
        await page.locator('#toast-notification.show').waitFor({ state: 'detached' });
        assert.equal(await role.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(255, 255, 255)');
        await role.screenshot({ path: path.join(evidence, 'role-card-wallpaper.png') });
        const notice = role.locator('..').locator('.system-notification-bubble');
        assert.equal(await notice.evaluate(el => getComputedStyle(el).display), 'none', 'the theme must not duplicate the reminder');

        const toggle = enabled => page.evaluate(async enabled => {
            await UvUMoments.configure(db.characters[0], { momentChatCardsEnabled: enabled });
        }, enabled);
        await toggle(false);
        const nativeNotice = page.locator('#message-area .context-disabled > .system-notification-bubble').filter({ hasText: '发布了新动态' });
        await nativeNotice.waitFor();
        assert.equal(await nativeNotice.evaluate(el => getComputedStyle(el.parentElement).opacity), '0.5');
        await toggle(true);

        await role.click();
        await detail.waitFor();
        await detail.getByText('查看配图').click();
        await detail.getByText('山间清晨', { exact: true }).waitFor();
        await page.evaluate(async () => {
            const chat = db.characters[0], post = chat.moments.find(item => item.content.includes('走了一圈'));
            await UvUMoments.updatePost(chat, post.id, { content: '已限制可见', audience: [{ kind: 'character', id: chat.id }] });
        });
        await detail.waitFor({ state: 'detached' });
        const unavailable = page.locator('#message-area .uvu-moment-card-unavailable');
        await unavailable.waitFor();
        assert.equal(await unavailable.locator('.uvu-moment-card-unavailable-icon').count(), 1);
        assert.deepEqual(await unavailable.evaluate(el => {
            const css = getComputedStyle(el);
            return [css.backgroundColor, css.color, css.fontSize, css.borderRadius];
        }), ['rgb(247, 248, 250)', 'rgb(142, 142, 147)', '12px', '999px']);
        assert.equal(await unavailable.evaluate(el => el.textContent.trim()), '这条动态已无法查看');
        await page.evaluate(async () => {
            const chat = db.characters[0], post = chat.moments.find(item => item.content === '已限制可见');
            await UvUMoments.removePost(chat, post.id);
        });
        await unavailable.waitFor();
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
        console.log('PASS minimal cards, single/multiple/failed media, theme contrast, unavailable state, rollback, dedup, detail, comment and reply, permissions, layout, 1900 request equality, pagination, archive isolation, and .ee restore.');
    } finally {
        await app.close();
        if (imageServer) await new Promise(resolve => imageServer.close(resolve));
    }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
