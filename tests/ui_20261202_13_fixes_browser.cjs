const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { fullApp, stableUI, root } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    const output = path.join(root, 'outputs/ui-fixes-20261202');
    fs.mkdirSync(output, { recursive: true });
    try {
        const { page, errors } = await app.page();
        page.setDefaultTimeout(9000);
        await page.evaluate(async () => {
            document.addEventListener('pointerdown', () => { globalRescueClickCount = 0; globalRescueLastClickTime = 0; }, true);
            window.confirm = () => true;
            const chat = { id: 'ui-review', realName: '林栖', remarkName: '林栖', myName: '我', maxMemory: 20,
                worldBookIds: [], history: [], memoryJournals: [] };
            db.characters = [chat]; db.groups = []; currentChatId = chat.id; currentChatType = 'private';
            await saveData();
            await addManualCharacterMemo(chat, { fact: '用浏览器验证筛选记录', category: '计划', subject: 'user' });
            ensureChatArchives(chat);
            chat.archives.push({ ...structuredClone(chat.archives[0]), id: 'ui-review-archive', name: '备用存档' });
            await saveData();
        });
        const rect = selector => page.locator(selector).first().evaluate(el => {
            const r = el.getBoundingClientRect();
            return { x: r.x, y: r.y, width: r.width, height: r.height, bottom: r.bottom };
        });

        // Standard derivative panel shell must match the actual offline-scene sheet.
        for (const [width, height] of [[320, 600], [390, 844], [1280, 900]]) {
            await page.setViewportSize({ width, height });
            await page.evaluate(() => UvUScene.open());
            await stableUI(page, '#scene-mode-modal .modal-window');
            const scene = await rect('#scene-mode-modal .modal-window');
            await page.evaluate(() => UvUScene.close());
            await page.evaluate(() => document.getElementById('auto-memory-settings-btn').click());
            await stableUI(page, '#auto-memory-modal .uvu-am-dialog');
            const summary = await rect('#auto-memory-modal .uvu-am-dialog');
            assert(Math.abs(scene.width - summary.width) <= 3, 'summary width follows scene panel');
            assert(summary.height <= Math.min(668, height - 32) + 1.5 &&
                summary.y >= 0 && summary.bottom <= height, 'summary stays inside its viewport and 668px cap');
            const backHelp = await page.locator('#auto-memory-modal .uvu-am-topbar .uvu-am-icon, #auto-memory-modal .uvu-am-help > summary').evaluateAll(nodes => nodes.map(e => {
                const r = e.getBoundingClientRect(); return [r.width, r.height, getComputedStyle(e).borderRadius];
            }));
            assert(backHelp.length === 2 && backHelp.every(([w, h, radius]) => w === 32 && h === 32 && radius.includes('50%')), 'summary back and help use 32px circles');
            const coverageButtons = await page.locator('.uvu-am-coverage-actions .uvu-am-icon').evaluateAll(nodes => nodes.map(e => {
                const r = e.getBoundingClientRect(); return [r.width, r.height, getComputedStyle(e).borderRadius];
            }));
            assert(coverageButtons.length === 2 && coverageButtons.every(([w, h, radius]) => w === 38 && h === 38 && radius.includes('50%')),
                'coverage actions are 38px circles');
            const range = page.locator('#auto-memory-range-toggle');
            await range.click();
            const fields = await page.locator('#auto-memory-range-events,#auto-memory-range-parts').evaluateAll(nodes => nodes.map(e => {
                const r = e.getBoundingClientRect(); return { h: r.height, w: r.width, minH: getComputedStyle(e).minHeight };
            }));
            assert.equal(fields[0].h, fields[1].h, 'summary range inputs have equal heights');
            assert(fields.every(x => x.w >= 80 && x.h >= 42 && x.minH === '42px'), 'summary range inputs retain usable width and height: ' + JSON.stringify(fields));
            assert.deepEqual(await page.locator('#auto-memory-form select[name=apiSource] option').evaluateAll(nodes => nodes.map(e => e.value)),
                ['follow', 'primary', 'secondary', 'memory'], 'shorter route labels preserve saved API values');
            await page.screenshot({ path: path.join(output, `summary-${width}.png`), animations: 'disabled' });
            await page.locator('#auto-memory-vector-tab').click();
            const vector = await rect('#auto-memory-modal .uvu-am-dialog');
            assert(Math.abs(vector.width - summary.width) <= 3 && Math.abs(vector.height - summary.height) <= 1.5,
                'vector memory uses the same panel shell as automatic memory');
            await page.locator('#auto-memory-close').click();
        }

        console.log('PASS automatic memory back and help are 32 × 32, and coverage controls are 38 × 38 at 320, 390 and 1280 CSS pixels');

        await page.setViewportSize({ width: 390, height: 844 });
        await page.evaluate(() => openMemoryLibrary());
        const library = '.memory-library > .feature-dialog-card';
        await stableUI(page, library);
        const addSvg = page.locator(`${library} .mono-page-footer [data-action=add] svg`);
        assert.equal(await addSvg.count(), 1, 'memory add button keeps its SVG icon');
        assert((await addSvg.evaluate(e => getComputedStyle(e).display)) !== 'none', 'memory add icon is visible');
        const heading = await rect(`${library} .mono-page-nav`);
        const title = await rect(`${library} .mono-page-title`);
        assert(Math.abs(heading.height - 72) <= 1 && title.y >= heading.y, 'memory header aligns with shared panel header');
        const disclosure = page.locator(`${library} .memory-library-filter-disclosure`);
        await disclosure.locator('summary').click();
        await page.waitForTimeout(60);
        const openFilter = await rect(`${library} .memory-library-filter-disclosure`);
        const grid = await rect(`${library} .memory-library-filters`);
        const caption = await rect(`${library} .memory-library-filter-disclosure > summary`);
        assert(openFilter.height <= grid.height + caption.height + 32, 'filter disclosure fits the controls without stretching');
        const category = page.locator(`${library} .memory-library-filter`);
        await category.selectOption({ label: '计划' });
        await page.locator(`${library} .memory-library-filters select[aria-label="索引状态"]`).selectOption({ label: '待建立 / 续建' });
        await page.waitForTimeout(60);
        assert.equal(await page.locator(`${library} .memory-library-list > .memory-library-card`).count(), 0,
            'empty filter has no matching cards');
        assert.equal(await page.locator(`${library} .memory-library-empty`).textContent(), '没有符合条件的记忆',
            'empty filter explains the cleared result list');
        assert(Math.abs((await rect(`${library} .memory-library-filter-disclosure`)).height - openFilter.height) <= 1,
            'empty results do not stretch the filter disclosure');
        const search = page.locator(`${library} .panel-library-search input`);
        const searchShell = page.locator(`${library} .panel-library-search .draft-search`);
        const searchRect = await searchShell.boundingBox();
        const searchOutline = () => searchShell.evaluate(element => {
            const style = getComputedStyle(element);
            return { type: style.outlineStyle, width: parseFloat(style.outlineWidth) };
        });
        const beforeSearch = page.locator(`${library} .panel-composition-more`);
        await beforeSearch.focus();
        assert.equal((await searchOutline()).type, 'none', 'idle search has no outline');
        await page.keyboard.press('Tab');
        assert(await search.evaluate(input => document.activeElement === input && input.matches(':focus-visible')),
            'Tab reaches the search input');
        const focusedOutline = await searchOutline();
        assert(focusedOutline.type === 'solid' && focusedOutline.width >= 2,
            'keyboard focus remains visible around the search field');
        assert.deepEqual(await searchShell.boundingBox(), searchRect, 'the focus ring does not resize or move the search');
        assert.equal(await search.evaluate(e => getComputedStyle(e).borderColor), 'rgba(0, 0, 0, 0)', 'search has no thin border frame');
        await page.screenshot({ path: path.join(output, 'memory-filter-open.png'), animations: 'disabled' });
        await page.keyboard.press('Shift+Tab');
        assert(await beforeSearch.evaluate(button => document.activeElement === button), 'Shift+Tab leaves the search input');
        assert.equal((await searchOutline()).type, 'none', 'the focus ring disappears when leaving the search');
        await page.locator(`${library} .mono-page-nav .sheet-close`).click();

        await page.evaluate(() => openArchiveManager());
        await stableUI(page, '.chat-archive-panel');
        const cards = page.locator('.chat-archive-panel .chat-archive-card');
        assert.equal(await cards.count(), 2);
        const action = cards.nth(1).locator('.archive-actions');
        await cards.nth(1).click();
        assert((await rect(await action.evaluate(e => { e.dataset.test = 'target'; return '.archive-actions[data-test=target]'; }))).width > 0,
            'archive card tap reveals actions');
        const actions = await action.locator('button').evaluateAll(nodes => nodes.map(e => {
            const r = e.getBoundingClientRect(); return { text: e.textContent.trim(), width: r.width, height: r.height };
        }));
        assert(actions.length === 3 && actions.every(x => x.width > 30 && x.height >= 32), 'archive actions render as full inline buttons');
        await page.screenshot({ path: path.join(output, 'archives-revealed.png'), animations: 'disabled' });
        await page.evaluate(() => closeArchiveManager());

        await page.evaluate(() => UvUMusicUI.accounts());
        const accounts = page.locator('[data-gemini-panel=accounts] .gp-account-card');
        await accounts.first().waitFor();
        for (const width of [320, 390, 1280]) {
            await page.setViewportSize({ width, height: 844 }); await stableUI(page, '[data-gemini-panel=accounts]');
            const squares = await accounts.evaluateAll(nodes => nodes.map(e => {
                const r = e.getBoundingClientRect(); return { w: r.width, h: r.height, right: r.right };
            }));
            assert(squares.every(x => Math.abs(x.w - x.h) <= 1 && x.w > 0 && x.right <= width), `music account entries are square at ${width}px`);
            await page.screenshot({ path: path.join(output, `accounts-${width}.png`), animations: 'disabled' });
        }
        await page.locator('[data-gemini-panel=accounts] .gp-head>button').first().click();

        await page.evaluate(() => openRelationshipDialog());
        const relationship = '.relationship-dialog';
        await stableUI(page, relationship);
        const identity = page.locator(`${relationship} .draft-identity`);
        const identityMetrics = await identity.evaluate(element => {
            const avatar = element.querySelector('.draft-avatar'), name = element.querySelector('strong'), status = element.querySelector('small');
            const a = avatar.getBoundingClientRect(), n = name.getBoundingClientRect(), s = status.getBoundingClientRect();
            return { rowGap: getComputedStyle(element).gap, textGap: getComputedStyle(name.parentElement).gap,
                avatarToName: n.left - a.right, nameStatusX: Math.abs(s.left - n.left), statusBelowName: s.top >= n.bottom,
                avatarWidth: a.width, avatarMarginRight: getComputedStyle(avatar).marginRight,
                nameMarginLeft: getComputedStyle(name).marginLeft,
                nameFont: getComputedStyle(name).fontSize, statusFont: getComputedStyle(status).fontSize };
        });
        assert.equal(identityMetrics.rowGap, '8px', 'relationship avatar and identity use compact spacing');
        assert.equal(identityMetrics.textGap, '4px', 'name and relationship status stay together');
        assert.equal(identityMetrics.nameFont, '16px', 'relationship name uses 16px');
        assert.equal(identityMetrics.statusFont, '12px', 'normal friend status uses 12px');
        assert(identityMetrics.avatarToName <= 8.5 && identityMetrics.nameStatusX <= 1 && identityMetrics.statusBelowName,
            `relationship identity has no stretched gap: ${JSON.stringify(identityMetrics)}`);
        const peer = page.locator(`${relationship} .pa-rel-row`).filter({ hasText: '被对方删除' });
        const peerTextX = await peer.locator('span').evaluate(e => e.getBoundingClientRect().x);
        const ruleSummaries = page.locator(`${relationship} .draft-relationship-rule > summary`);
        const summaryX = await ruleSummaries.first().locator('span').first().evaluate(e => e.getBoundingClientRect().x);
        assert(Math.abs(peerTextX - summaryX) <= 1, 'relationship rules align with the row above');
        for (const control of await page.locator(`${relationship} > .mono-page-nav button`).evaluateAll(nodes => nodes.map(e => {
            const r = e.getBoundingClientRect(); return [r.width, r.height, getComputedStyle(e).borderRadius];
        }))) assert(control[2].includes('50%'), 'relationship top controls are round');
        await page.screenshot({ path: path.join(output, 'relationship-alignment.png'), animations: 'disabled' });
        await page.locator(`${relationship} .mono-page-nav .sheet-close`).click();

        assert.deepEqual(errors, [], 'browser has no page errors');
        console.log('PASS scoped UI corrections: relationship identity spacing/type, summary fields/buttons, memory filters/header/icon/focus, archive actions, account squares, panel shell bounds.');
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
