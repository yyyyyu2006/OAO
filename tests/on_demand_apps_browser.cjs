const assert = require('node:assert/strict');
const { fullApp, stableUI } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    try {
        const { context, page, errors } = await app.page();
        const requestCounts = new Map();
        page.on('request', request => {
            const path = new URL(request.url()).pathname;
            requestCounts.set(path, (requestCounts.get(path) || 0) + 1);
        });
        const shelf = page.locator('#reader-bookshelf-screen');
        const home = page.locator('#home-screen');
        const shortcut = home.locator('[data-target="reader-bookshelf-screen"]');
        const readerStyle = '/css/modules/reader.css';
        const coupleStyle = '/css/modules/couple_space.css';
        await page.goto(app.origin + '/?uvu-startup-diagnostics=1');
        await page.waitForFunction(() => window.__UvUStartupDiagnosticsReport);
        await page.evaluate(() => { GuideSystem.cleanup(); GuideSystem.check = () => {}; });
        assert.equal(await shelf.count(), 0);
        assert.equal(requestCounts.has(readerStyle), false);
        assert.equal(requestCounts.has(coupleStyle), false);

        await page.route('**/js/modules/reader_view.js?*', route => route.abort(), { times: 1 });
        await shortcut.click();
        await page.getByText('阅读器暂时无法载入，请检查网络后重试', { exact: true }).waitFor();
        assert.equal(await home.evaluate(node => node.classList.contains('active')), true);
        let releaseReader;
        const readerGate = new Promise(resolve => { releaseReader = resolve; });
        await page.route('**/js/modules/reader_view.js?*', async route => {
            await readerGate;
            await route.continue();
        }, { times: 1 });
        await shortcut.click();
        await shortcut.click();
        await page.evaluate(() => switchScreen('chat-list-screen'));
        releaseReader();
        await page.waitForFunction(() => Boolean(window.readerView?.loadBook));
        assert.equal(await shelf.evaluate(node => node.classList.contains('active')), false);
        await page.evaluate(async () => {
            await dexieDB.reader_books.put({ id: 'fixture-book', title: '隔离测试书', totalChapters: 1, lastReadTime: Date.now() });
            await dexieDB.reader_chapters.put({ id: 'fixture-chapter', bookId: 'fixture-book', index: 0, title: '第一章', content: '测试正文' });
            globalRescueClickCount = 0;
            switchScreen('home-screen');
        });
        await shortcut.click();
        await stableUI(page, '#reader-bookshelf-screen .uvu-cinema-tabs');
        await shelf.getByText('隔离测试书').click();
        await page.locator('#reader-view-screen.active').getByText('测试正文').waitFor();
        assert.equal(requestCounts.get(readerStyle), 1);
        assert.equal(requestCounts.get('/js/modules/reader_html.js'), 1);
        assert.equal(requestCounts.get('/js/modules/reader_view.js'), 2);

        await page.evaluate(() => {
            db.characters = ['a', 'b'].map(id => ({
                id, realName: id, remarkName: id, myName: '我', worldBookIds: [], maxMemory: 20, history: []
            }));
            openChatRoom('a', 'private');
        });
        const openCoupleSpace = async () => {
            await page.evaluate(() => { globalRescueClickCount = 0; });
            const panel = page.locator('#chat-expansion-panel');
            if (!await panel.evaluate(node => node.classList.contains('visible'))) await page.locator('#toggle-expansion-btn').click();
            await page.locator('#couple-space-action').click();
        };
        await page.route('**/css/modules/couple_space.css?*', route => route.abort(), { times: 1 });
        await openCoupleSpace();
        await page.getByText(/样式加载失败：css\/modules\/couple_space\.css/).waitFor();
        assert.equal(await page.locator('#uvu-couple-space-root').count(), 0);
        let releaseCouple;
        const coupleGate = new Promise(resolve => { releaseCouple = resolve; });
        await page.route('**/css/modules/couple_space.css?*', async route => {
            await coupleGate;
            await route.continue();
        }, { times: 1 });
        await openCoupleSpace();
        await page.evaluate(() => openChatRoom('b', 'private'));
        releaseCouple();
        await page.evaluate(async () => {
            await loadAppStyles('couple-space');
            await UvUCoupleSpaceStorage.getSpace('a', 'default');
            globalRescueClickCount = 0;
        });
        assert.equal(await page.locator('#uvu-couple-space-root').count(), 0);
        await openCoupleSpace();
        const overlay = page.locator('#uvu-couple-space-root .cs-overlay');
        await overlay.waitFor();
        assert.equal(await overlay.evaluate(node => getComputedStyle(node).position), 'fixed');
        assert.equal(requestCounts.get(coupleStyle), 2);
        assert.deepEqual(errors, []);
        await context.close();
        console.log('PASS on-demand reader and couple space assets, failed network retries, latest navigation, shelf and book rendering');
    } finally {
        await app.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
