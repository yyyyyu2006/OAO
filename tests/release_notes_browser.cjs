const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { fullApp, root, stableUI } = require('./helpers/full_app_browser.cjs');
const output = process.env.UVU_BROWSER_OUTPUT_DIR || path.join(root, 'outputs/release-notes');
fs.mkdirSync(output, { recursive: true });

(async () => {
    const app = await fullApp();
    try {
        const { page, context, errors } = await app.page({}, { seenRelease: false });
        page.setDefaultTimeout(9000);
        const modal = '#update-log-modal.visible';
        const close = page.locator('#close-update-log-modal');
        const archive = page.locator('.oao-release-history details');
        const screenshot = name => page.screenshot({ path: path.join(output, name + '.png') });
        const version = await page.evaluate(() => oaoReleases[0].version);
        const read = () => page.evaluate(() => localStorage.getItem('oao.release.seen'));
        const showTutorial = async () => {
            await page.locator('.app-icon[data-target="tutorial-screen"]').first().click();
            await page.getByRole('button', { name: '更新日志', exact: true }).click();
            await stableUI(page, '.oao-release-history');
        };
        await stableUI(page, modal);
        assert.equal(await read(), null);
        assert.ok(await close.isEnabled());
        assert.ok(await close.evaluate(btn => btn === document.activeElement));
        const current = await page.locator('#update-log-modal-content').textContent();
        assert.equal(await page.locator(modal + ' .oao-release').count(), 1);
        await page.evaluate(() => checkForUpdates());
        for (const [width, height] of [[390,844], [768,1024], [320,568]]) {
            await page.setViewportSize({width, height});
            await stableUI(page, modal);
            assert.ok(await page.locator('#update-log-modal-content').evaluate(el =>
                el.scrollWidth <= el.clientWidth + 1 && el.clientHeight > 0));
            const rect = await close.boundingBox();
            assert.ok(rect && rect.y >= 0 && rect.y + rect.height <= height);
            await screenshot('log-' + width);
        }
        await close.tap();
        assert.equal(await read(), String(version));
        await page.reload();
        await page.waitForFunction(() => typeof startupQueue !== 'undefined' && !!startupQueue);
        await page.evaluate(() => startupQueue);
        assert.equal(await page.locator(modal).count(), 0);
        await showTutorial();
        assert.equal(await archive.count(), await page.evaluate(() => oaoReleases.length + oaoHighlights.length + updateLog.length));
        assert.equal(await archive.first().textContent(), current);
        await screenshot('tutorial-320');
        await page.setViewportSize({width:390, height:844});
        await screenshot('tutorial-390');
        await archive.first().locator('summary').click();
        await archive.nth(1).locator('summary').click();
        assert.ok(await archive.nth(1).locator('dd').first().isVisible());
        await archive.nth(1).locator('summary').click();
        const history = archive.filter({has: page.locator('summary small')});
        assert.equal(await history.count(), await page.evaluate(() => oaoHighlights.length));
        assert.equal(await page.locator('#update-log-modal .oao-release small').count(), 0);
        const story = history.first();
        await story.locator('summary').click();
        assert.match(await story.innerText(), /角色卡开场白/);
        await story.evaluate(el => el.scrollIntoView({block:'start'}));
        await screenshot('history-390');
        await page.setViewportSize({width:320, height:568});
        assert.ok(await history.evaluateAll(entries => entries.every(el => el.scrollWidth <= el.clientWidth + 1)));
        await screenshot('history-320');
        await history.last().locator('summary').click();
        assert.match(await history.last().innerText(), /滑动引用/);
        const legacy = archive.filter({hasText:'版本 1.8.9'});
        await legacy.locator('summary').click();
        assert.match(await legacy.innerText(), /<user_input>/);
        assert.equal(await read(), String(version));

        // Simulate a later release in another tab, without changing appVersion.
        const next = await context.newPage();
        next.setDefaultTimeout(9000);
        next.on('pageerror', err => errors.push(err.message));
        await next.goto(app.origin);
        await next.evaluate(() => {
            oaoReleases.unshift({version:oaoReleases[0].version + 1, date:'2027-01-01',
                groups:{新增:Array(25).fill(['新版本', '很长的说明 <b>原文</b>'])}});
            checkForUpdates();
        });
        await stableUI(next, modal);
        assert.match(await next.locator(modal).innerText(), /新版本/);
        assert.equal(await next.locator(modal + ' dd b').count(), 0);
        assert.ok(await next.locator('#update-log-modal-content').evaluate(el => {
            el.scrollTop = el.scrollHeight;
            return el.scrollTop > 0;
        }));
        await next.keyboard.press('Escape');
        await next.locator(modal).waitFor({ state:'hidden' });
        assert.equal(await read(), String(version+1));
        await page.evaluate(() => checkForUpdates());
        assert.equal(await page.locator(modal).count(), 0, 'rollback must not prompt again');
        await next.evaluate(() => { oaoReleases[0].version++; checkForUpdates(); });
        await stableUI(next, modal);
        await next.mouse.click(4,4);
        assert.equal(await read(), String(version+2));
        await next.evaluate(() => { oaoReleases[0].version++; checkForUpdates(); });
        await stableUI(next, modal);
        await page.evaluate(v => localStorage.setItem('oao.release.seen', String(v)), version+3);
        await next.locator(modal).waitFor({ state:'hidden' });
        // Loading the new app with only the old 1.8.9 receipt should still prompt.
        await page.evaluate(() => {
            localStorage.removeItem('oao.release.seen');
            localStorage.setItem('lastSeenVersion', '1.8.9');
        });
        await page.reload();
        await stableUI(page, modal);
        await close.click();
        assert.equal(await read(), String(version));
        assert.equal(await page.evaluate(() => localStorage.getItem('lastSeenVersion')), '1.8.9');
        assert.deepEqual(errors, []);
        console.log('PASS startup, dismiss, refresh, tutorial archive, new release, keyboard, backdrop, cross-tab and rollback');
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
