'use strict';
const assert = require('node:assert/strict');
const { fullApp } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    let failures = 0;
    async function check(label, run) {
        if (process.argv[2] && !label.includes(process.argv[2])) return;
        const { page, context, errors } = await app.page();
        page.setDefaultTimeout(5000);
        try {
            await run(page);
            assert.deepEqual(errors, []);
            console.log('PASS ' + label);
        } catch (error) {
            failures++;
            console.error('FAIL ' + label + '\n' + error.stack);
        } finally {
            await context.close();
        }
    }
    try {
        await check('F-53 desktop reader comment persists without assigning it to the previous private chat', async page => {
            await page.evaluate(async () => {
                const chat = { id: 'reader-former-chat', realName: '合成角色', chatType: 'private', history: [], memoryJournals: [], activeArchiveId: 'reader-archive' };
                db.characters.push(chat);
                await saveData();
                await UvULifeBus.saveSettings({ internal: true, chatContext: true });
                await openChatRoom(chat.id, 'private');
                await switchScreen('home-screen');
                await dexieDB.reader_books.put({ id: 'isolated-book', title: '测试书' });
                await dexieDB.reader_chapters.put({ id: 'isolated-chapter', bookId: 'isolated-book', index: 0, title: '第一章', content: '雨后的合成书摘。' });
                await switchScreen('reader-view-screen');
                await readerView.loadBook('isolated-book');
            });
            await page.locator('#reader-text-content p').click({ button: 'right' });
            await page.locator('#reader-menu-comment').click();
            await page.locator('#reader-comment-input').fill('段评测试');
            await page.locator('#reader-comment-send').click();
            await page.waitForFunction(() => dexieDB.reader_comments.count().then(count => count === 1));
            const result = await page.evaluate(async () => ({
                rows: (await dexieDB.reader_comments.toArray()).map(row => [row.bookId, row.content]),
                events: await dexieDB.lifeEvents.where('type').equals('reading.highlight.saved').toArray()
            }));
            assert.deepEqual(result, { rows: [['isolated-book', '段评测试']], events: [] });
        });
        await check('F-54 two quota failures preserve the stored and displayed background and each retry reports failure', async page => {
            const photo = await page.evaluate(async () => {
                await switchScreen('reader-view-screen');
                const canvas = document.createElement('canvas');
                canvas.width = canvas.height = 8;
                const paint = canvas.getContext('2d');
                paint.fillStyle = '#123456';
                paint.fillRect(0, 0, 8, 8);
                const first = canvas.toDataURL().split(',')[1];
                paint.fillStyle = '#aa7912';
                paint.fillRect(0, 0, 8, 8);
                return { first, second: canvas.toDataURL().split(',')[1] };
            });
            const field = page.locator('#reader-bg-upload');
            const upload = (name, value) => field.setInputFiles({ name, mimeType:'image/png', buffer: Buffer.from(value, 'base64') });
            const current = () => page.evaluate(() => [
                localStorage.getItem('reader_bg_image'),
                document.getElementById('reader-view-screen').style.getPropertyValue('--reader-bg-image')
            ]);
            await upload('original.png', photo.first);
            await page.waitForFunction(() => localStorage.getItem('reader_bg_image'));
            const original = await current();
            await page.evaluate(() => {
                window.bgNotices = [];
                const push = notificationQueue.push.bind(notificationQueue);
                notificationQueue.push = message => { bgNotices.push(message); return push(message); };
                const setItem = Storage.prototype.setItem;
                Storage.prototype.setItem = function (key, value) {
                    if (key === 'reader_bg_image' && window.bgFailure) throw new DOMException('fixture quota', 'QuotaExceededError');
                    return setItem.call(this, key, value);
                };
                window.bgFailure = true;
            });
            for (const count of [1, 2]) {
                await upload('retry-' + count + '.png', photo.second);
                await page.waitForFunction(count => bgNotices.filter(message => message.includes('阅读背景未保存')).length === count, count);
                assert.deepEqual(await current(), original);
            }
            await page.evaluate(() => { window.bgFailure = false; });
            await upload('success.png', photo.second);
            await page.waitForFunction(old => localStorage.getItem('reader_bg_image') !== old, original[0]);
            const updated = await current();
            assert.ok(updated[1].includes(updated[0]));
            assert.notEqual(updated[1], original[1]);
        });
        await check('F-256/257 vector tab keyboard wrap and invalid hidden field cannot block valid summary settings', async page => {
            await page.evaluate(async () => {
                db.characters.push({ id: 'memory-tabs', realName: '合成角色', history: [], memoryJournals: [] });
                await saveData();
                await openChatRoom('memory-tabs', 'private');
                document.getElementById('vector-memory-settings-btn').click();
            });
            const form = page.locator('#auto-memory-form');
            const vector = page.getByRole('tab', { name: '向量记忆' });
            const summary = page.getByRole('tab', { name: '自动总结' });
            await vector.focus();
            await vector.press('ArrowRight');
            assert.equal(await summary.getAttribute('aria-selected'), 'true');
            assert.equal(await summary.evaluate(node => node === document.activeElement), true);
            await summary.press('ArrowLeft');
            assert.equal(await vector.getAttribute('aria-selected'), 'true');
            await form.locator('[name="vectorTopK"]').fill('0');
            await form.getByRole('button', { name: '保存', exact: true }).click();
            assert.equal(await form.isVisible(), true);
            assert.equal(await form.locator('[name="vectorTopK"]').evaluate(node => node.validity.rangeUnderflow), true);
            await summary.click();
            await page.locator('#auto-memory-enabled').check();
            await form.getByRole('button', { name: '保存', exact: true }).click();
            await form.waitFor({ state: 'hidden' });
            const settings = await page.evaluate(async () => (await dexieDB.characters.get('memory-tabs')).autoMemorySettings);
            assert.equal(settings.enabled, true);
            assert.ok(settings.vectorTopK > 0);
        });
        await check('F-223/224/259 widget filter resets, blank names are refused and a CSS-free widget can be renamed', async page => {
            await page.evaluate(async () => {
                db.widgetTemplates = [
                    { id: 'only-size', name: '合成自定义尺寸', size: '3x1', html: '<div>测试</div>', css: '', js: '', defaultVars: {} },
                    { id: 'plain', name: '可改名组件', size: '2x2', html: '<div>测试</div>', css: '', js: '', defaultVars: {} }
                ];
                await saveData();
                await switchScreen('widget-market-screen');
                renderWidgetMarket();
            });
            await page.locator('.widget-size-nav .size-nav-item').filter({ hasText: /^3x1$/ }).first().click();
            assert.equal(await page.locator('.widget-size-nav .size-nav-item.active').filter({ hasText: /^3x1$/ }).count(), 1);
            await page.evaluate(() => deleteWidgets(['only-size']));
            assert.equal(await page.locator('.widget-size-nav .size-nav-item.active').filter({ hasText: /^全部$/ }).count() > 0, true);
            assert.equal(await page.locator('.widget-size-nav .size-nav-item').filter({ hasText: /^3x1$/ }).count(), 0);
            await page.evaluate(() => {
                window.widgetNotices = [];
                const push = notificationQueue.push.bind(notificationQueue);
                notificationQueue.push = message => { widgetNotices.push(message); return push(message); };
                openWidgetEditor(db.widgetTemplates.find(widget => widget.id === 'plain'));
            });
            const editor = page.locator('#widget-editor-form');
            const name = page.locator('#widget-edit-name');
            const read = () => page.evaluate(async () => (await dexieDB.globalSettings.get('widgetTemplates')).value.find(widget => widget.id === 'plain'));
            await name.fill('   ');
            await editor.locator('[type=submit]').click();
            assert.ok(await page.evaluate(() => widgetNotices.includes('请输入小组件名称')));
            assert.equal((await read()).name, '可改名组件');
            await name.fill('  新组件名  ');
            await editor.locator('[type=submit]').click();
            await editor.waitFor({ state: 'hidden' });
            const updated = await read();
            assert.equal(updated.name, '新组件名');
            assert.equal(updated.css, '');
        });
        await check('F-210 private reply settings and quiet period expose accessible names on the real controls', async page => {
            await page.evaluate(async () => {
                db.characters.push({ id: 'accessible-chat', realName: '合成角色', history: [] });
                await openChatRoom('accessible-chat', 'private');
                document.getElementById('chat-settings-btn').click();
            });
            await page.locator('[data-tab="setting-tab-func"]').click();
            const enabled = page.getByRole('checkbox', { name: '真人回复', exact: true });
            assert.equal(await enabled.getAttribute('id'), 'setting-real-reply-enabled');
            await page.evaluate(() => document.getElementById('setting-real-reply-enabled').click());
            const quiet = page.getByRole('checkbox', { name: '静默时段', exact: true });
            assert.equal(await quiet.getAttribute('id'), 'setting-real-reply-quiet-enabled');
        });
        await check('F-198 changing a primary API setup uses the new model list and persists the new selection', async page => {
            await page.evaluate(() => {
                window.modelFixtureCalls = [];
                const fetchOriginal = window.fetch;
                window.fetch = async (input, ...args) => {
                    const url = new URL(String(input), location.href);
                    if (url.hostname !== 'fixture-api.invalid') return fetchOriginal(input, ...args);
                    modelFixtureCalls.push(url.pathname);
                    return new Response(JSON.stringify({ data: [{ id: url.pathname.includes('/new/') ? 'new-model' : 'old-model' }] }), { headers: { 'Content-Type': 'application/json' } });
                };
            });
            await page.evaluate(() => switchScreen('api-settings-screen'));
            await page.locator('#api-provider').selectOption('newapi');
            await page.locator('#api-key').fill('fixture-key');
            const url = page.locator('#api-url'), model = page.locator('#api-model');
            for (const [endpoint, expected] of [['old', 'old-model'], ['new', 'new-model']]) {
                await url.fill('https://fixture-api.invalid/' + endpoint + '/v1');
                await page.locator('#fetch-models-btn').click();
                await page.waitForFunction(() => !document.getElementById('fetch-models-btn').disabled);
                assert.equal(await model.inputValue(), expected, JSON.stringify(await page.evaluate(() => ({ calls: modelFixtureCalls, pending: notificationQueue.slice(), notice: document.querySelector('#toast-notification')?.textContent, url: document.querySelector('#api-url').value }))));
                assert.deepEqual(await model.locator('option').allTextContents(), [expected]);
                await page.locator('#api-form').getByRole('button', { name: '保存设置' }).click();
                await page.waitForFunction(expected => dexieDB.globalSettings.get('apiSettings').then(row => row?.value?.model === expected), expected);
            }
            assert.deepEqual(await page.evaluate(() => modelFixtureCalls), ['/old/v1/models', '/new/v1/models']);
        });
        await check('F-260 the real 320px sticker panel displays and scrolls the included descriptions', async page => {
            await page.setViewportSize({ width: 320, height: 568 });
            await page.evaluate(async () => {
                const chat = { id: 'sticker-preview', realName: '合成角色', history: [], stickerGroups: '合成组',
                    stickerDescriptionSettings: { enabled: true, relevantOnly: false, maxItems: 20, maxChars: 4000 } };
                db.myStickers = Array.from({length: 12}, (_, i) => ({ id: 'sticker-' + i, name: '合成表情' + i, description: '合成说明'.repeat(35), group: '合成组' }));
                db.characters.push(chat);
                await openChatRoom(chat.id, 'private');
                openStickerDescriptionSettings();
            });
            const preview = page.locator('#sticker-description-settings [data-preview]');
            await preview.waitFor({state: 'visible'});
            assert.match(await preview.textContent(), /合成表情11/);
            assert.ok(await preview.evaluate(node => {
                node.scrollTop = node.scrollHeight;
                return node.scrollTop > 0 && node.getBoundingClientRect().right <= innerWidth;
            }));
        });
    } finally {
        await app.close();
    }
    if (failures) process.exitCode = 1;
})().catch(error => { console.error(error); process.exitCode = 1; });
