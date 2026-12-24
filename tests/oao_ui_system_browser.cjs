// Regression checks for the shared panel contract. Full app, isolated origin, no remote requests.
const assert = require('node:assert/strict');
const { fullApp, stableUI } = require('./helpers/full_app_browser.cjs');

const longName = '晚舟 · 雨城旧书馆周六摄影与读书会的活动联络人';
const groupName = '雨城旧书店周六下午茶读书会';

async function seed(page) {
    await page.evaluate(async ({ longName, groupName }) => {
        GuideSystem.cleanup();
        // The full-app fixture freezes Date.now(). Keep unrelated taps from counting
        // as a single rapid five-tap rescue gesture (covered in its own fixture).
        document.addEventListener('pointerdown', () => {
            globalRescueClickCount = 0;
            globalRescueLastClickTime = 0;
        }, true);
        for (const key of ['guide_search_entry', 'guide_char_gallery', 'guide_chat_search', 'guide_group_summary']) {
            localStorage.setItem(key, 'true');
        }
        const avatar = 'assets/home/default-friend.jpg';
        db.characters = [{
            id: 'ui-a', realName: '林晚舟', remarkName: longName, avatar, myAvatar: avatar, myName: '我',
            persona: '热爱阅读的图书管理员。', myPersona: '每周末去旧书店摄影。', maxMemory: 120,
            isPinned: true, unreadCount: 121, worldBookIds: [], memoryJournals: [],
            history: [{ id: 'ui-m', role: 'assistant', timestamp: Date.now() - 864000000,
                content: '周六的读书会改在城北的旧书店二楼，记得带上你上次提到的那本摄影集。' }]
        }];
        db.groups = [{ id: 'ui-g', name: groupName, avatar, history: [], members: [],
            me: { nickname: '我', avatar, persona: '喜欢阅读。' }, maxMemory: 120, worldBookIds: [] }];
        await saveData();
        renderChatList();
        switchScreen('chat-list-screen');
    }, { longName, groupName });
}

async function checkWidth(page, selector) {
    const errors = await page.locator(selector).evaluateAll(els => {
        const failures = [];
        for (const el of els) {
            const box = el.getBoundingClientRect();
            if (!box.width || !box.height) continue;
            if (box.left < -1 || box.right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1) {
                failures.push([el.id || el.className, box.left, box.right, el.scrollWidth, el.clientWidth]);
            }
        }
        if (document.body.scrollHeight > innerHeight + 1 || document.documentElement.scrollWidth > innerWidth) {
            failures.push(['root overflow', document.body.scrollHeight, innerHeight]);
        }
        return failures;
    });
    assert.deepEqual(errors, [], 'content must fit without clipping');
}

async function checkUI(app, width, height) {
    const { page, context, errors } = await app.page({ viewport: { width, height }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(7000);
    try {
        await seed(page);
        await stableUI(page, '#chat-list-screen');
        const list = page.locator('#chat-list-container');
        assert.equal(await list.locator('.item-name').count(), 2);
        const lines = await list.locator('.item-name').evaluateAll(nodes => nodes.map(el => {
            const range = document.createRange();
            range.selectNodeContents(el);
            const box = el.closest('.list-item').getBoundingClientRect();
            const rects = [...range.getClientRects()];
            return { name: el.textContent, lines: rects.length,
                fits: rects.every(r => r.top >= box.top && r.bottom <= box.bottom && r.left >= box.left && r.right <= box.right) };
        }));
        assert.ok(lines.every(row => row.fits), JSON.stringify(lines));
        if (width >= 375) assert.equal(lines.find(row => row.name === groupName).lines, 1);
        await checkWidth(page, '#chat-list-screen, #chat-list-container .list-item, #chat-list-container .item-name');

        await page.locator('#create-group-btn-kkt').click();
        const modal = page.locator('#create-group-modal');
        await stableUI(page, '#create-group-modal .modal-window');
        const submit = modal.locator('button[type=submit]');
        const name = modal.locator('#group-name-input');
        assert.equal(await modal.locator('.modal-window').evaluate(n => getComputedStyle(n).backgroundColor), 'rgb(255, 255, 255)');
        assert.ok(await page.evaluate(() => !!document.elementFromPoint(innerWidth / 2, innerHeight - 12)
            .closest('#create-group-modal')), 'modal backdrop must cover bottom navigation');
        const geometry = await submit.evaluate(el => {
            const range = document.createRange();
            range.selectNodeContents(el);
            const text = range.getBoundingClientRect(), r = el.getBoundingClientRect();
            return { height: r.height, dx: (text.left + text.right - r.left - r.right) / 2,
                dy: (text.top + text.bottom - r.top - r.bottom) / 2 };
        });
        assert.ok(geometry.height >= 44 && Math.abs(geometry.dx) <= 2 && Math.abs(geometry.dy) <= 3, JSON.stringify(geometry));
        assert.ok((await name.boundingBox()).height >= 44);
        const cdp = await context.newCDPSession(page);
        await cdp.send('DOM.enable');
        await cdp.send('CSS.enable');
        const { root } = await cdp.send('DOM.getDocument');
        const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#create-group-form button[type=submit]' });
        const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
        assert.ok(fonts.some(f => f.glyphCount > 0), 'no font rendered for 创建群聊');
        await cdp.detach();

        await modal.locator('#member-selection-list label').first().click();
        assert.ok(await modal.locator('input[type=checkbox]').first().isChecked());
        await name.fill('雨城摄影集读者交流组');
        await page.keyboard.press('Tab');
        assert.ok(await submit.evaluate(el => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none'));
        await checkWidth(page, '#create-group-modal .modal-window, #create-group-form, #member-selection-list, #member-selection-list label');
        await page.evaluate(() => {
            applyGlobalCss(':root { --oao-accent-fill: #f7ddec; } .modal-window { background-color: #fff4f8; }');
            applyFontSize(1.2);
        });
        await stableUI(page, '#create-group-modal');
        assert.equal(await modal.locator('.modal-window').evaluate(n => getComputedStyle(n).backgroundColor), 'rgb(255, 244, 248)');
        assert.equal(await submit.evaluate(n => getComputedStyle(n).backgroundColor), 'rgb(247, 221, 236)');
        assert.ok(await submit.evaluate(n => parseFloat(getComputedStyle(n).fontSize) > 18));
        assert.equal(await submit.evaluate(n => getComputedStyle(n).getPropertyValue('--oao-dur').trim()), '0ms');
        await checkWidth(page, '#create-group-modal .modal-window, #member-selection-list label');
        await page.evaluate(() => { applyGlobalCss(''); applyFontSize(1); });
        assert.equal(await modal.locator('.modal-window').evaluate(n => getComputedStyle(n).backgroundColor), 'rgb(255, 255, 255)');
        await modal.click({ position: { x: 5, y: 5 } });
        await modal.waitFor({ state: 'hidden' });

        await list.getByText(longName, { exact: true }).click();
        await stableUI(page, '#chat-room-header-default');
        await checkWidth(page, '#chat-room-header-default, #chat-room-title, #chat-room-header-default .title-container');
        const settings = page.locator('#chat-settings-btn');
        await settings.click();
        await stableUI(page, '#chat-settings-screen');
        for (const tab of ['功能', '美化', '专属', '设定']) {
            await page.locator('#chat-settings-screen .settings-tab-item').filter({ hasText: tab }).click();
            assert.equal(await page.locator('#chat-settings-screen .settings-tab-item.active').textContent(), tab);
            await checkWidth(page, '#chat-settings-screen .content, #chat-settings-screen .settings-tabs, #chat-settings-form');
        }
        const changed = '林晚舟 · 每周六都在城北旧书店主持读书会';
        await page.locator('#setting-char-remark').fill(changed);
        await page.locator('#chat-settings-form button[type=submit]').click();
        await page.waitForFunction(value => document.querySelector('#chat-room-title').textContent === value, changed);
        await page.locator('#chat-settings-screen .back-btn').click();
        await settings.click();
        assert.equal(await page.locator('#setting-char-remark').inputValue(), changed);
        assert.equal(await page.evaluate(() => db.characters[0].history[0].id), 'ui-m');
        assert.deepEqual(errors, []);
        console.log(width + '×' + height, 'Chinese fonts:', fonts.map(f => f.familyName).join(', '), geometry);
    } finally {
        await context.close();
    }
}

(async () => {
    const app = await fullApp();
    try {
        for (const [width, height] of [[375, 812], [430, 932], [320, 568]]) await checkUI(app, width, height);
    } finally {
        await app.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
