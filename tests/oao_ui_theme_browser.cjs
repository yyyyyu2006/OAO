'use strict';

// A local example written against pre-existing OAO hooks. No downloaded presets or personal data.
const assert = require('node:assert/strict');
const { fullApp, stableUI } = require('./helpers/full_app_browser.cjs');

const skin = `:root {
    --primary-color: #784060;
    --white-color: #fff6fb;
    --global-title-color: #843754;
    --func-icon-color: #903956;
    --kkt-icon-color: #814873;
    --nav-active-icon-color: #9f4361;
    --chat-bottom-bar-bg: #fceff7;
    --font-family: "Microsoft YaHei", sans-serif;
}
#home-screen .app-name { letter-spacing: .2px; }
#global-bottom-nav { background-color: #fff2f7; }
#global-bottom-nav .nav-item.active::after { content:""; position:absolute; inset:auto 35% 3px; height:2px; background:#843754; }
#chat-list-screen .action-btn { position:relative; }
#chat-list-screen .action-btn::after { content:""; position:absolute; top:-2px; right:-2px; width:3px; height:3px; background:#843754; }
.context-menu > div.context-menu-item { color:#6f1b4a; border-radius:13px; }
.app-header { background-color:#fceff7; }
.app-header .title { font-size:17.5px; letter-spacing:.375px; }
.app-header .back-btn { font-size:0; width:40px; }
.app-header .back-btn::before { content:"‹"; font-size:24px; }
div.settings-tab-item.active { background-color:#fcebfa; }
.kkt-item-control select { background-color:#f9f5fb; }
.kkt-switch { width:48px; }
.kkt-group-title { color:#714569; }
.kkt-group-title + .kkt-group { border-radius:15px; }
.modal-window .btn { height:34px; padding-block:4px; }
#create-group-form input[type=checkbox] { width:22px; height:22px; }
button { letter-spacing:.25px; }
textarea { color:#522645; background-color:#fffafd; line-height:1.625; }
#chat-list-container > li.list-item > img.chat-avatar { border-radius: 50% !important; }
#chat-category-tabs > div.tab-item.pill-white { border-radius: 6px; }
#chat-room-screen .chat-input-wrapper > .message-input-area { border-top: 2px dotted #cc8ea4; }
#sticker-manage-bar .manage-bar-content > div:first-child > #select-all-stickers-btn { color: #842146; }
.modal-window { border-radius: 17px; background-color: #fff4f8; }
#customize-screen div.kkt-item > div.kkt-item-content > div.kkt-item-title { color: #64284c; }
#moments-screen .moments-cover-area { height: 217px; }
#moments-screen .moments-user-signature { bottom: -60px; }`;

async function seed(page) {
    await page.evaluate(async () => {
        GuideSystem.cleanup();
        for (const key of ['guide_search_entry', 'guide_char_gallery', 'guide_group_summary', 'guide_chat_search']) {
            localStorage.setItem(key, 'true');
        }
        // The fixture keeps Date.now fixed. Independent taps should not trigger the rescue gesture.
        document.addEventListener('pointerdown', () => {
            globalRescueClickCount = 0;
            globalRescueLastClickTime = 0;
        }, true);
        const avatar = 'assets/home/default-friend.jpg';
        const history = [{ id: 'm1', role: 'user', content: '周末在旧书店见，记得带上次那本摄影集。', timestamp: Date.now() }];
        const common = { avatar, maxMemory: 120, worldBookIds: [], titleLayout: 'center', useCustomBubbleCss: true };
        db.characters = [{
            ...common, id: 'theme-c', remarkName: '晚舟', realName: '林晚舟', history,
            avatarRadius: 18, isPinned: true, unreadCount: 120, myAvatar: avatar, myName: '我', persona: '爱读书', myPersona: '爱摄影',
            chatBg: 'assets/home/default-photo.jpg',
            customBubbleCss: '#message-area .message-bubble.sent { background: #f2e2ed !important; }'
        }];
        db.groups = [{
            ...common, id: 'theme-g', name: '城北旧书店周六读书会', avatarRadius: 8,
            members: [], me: { avatar, nickname: '我', persona: '爱摄影' }, history: history.map(m => ({ ...m, id: 'm2' })),
            customBubbleCss: '#message-area .message-bubble.sent { background: #dff8ed !important; }'
        }];
        db.wallpaper = 'assets/home/default-photo.jpg';
        db.chatFolders = [{ id: 'books', name: '摄影组' }];
        applyWallpaper(db.wallpaper);
        await saveData();
    });
}

async function apply(page, css) {
    await page.evaluate(() => { renderCustomizeForm(); switchScreen('customize-screen'); });
    const trigger = page.locator('#customize-screen .kkt-item[onclick*="global-css-modal"]');
    await trigger.focus();
    await page.keyboard.press('Enter');
    await page.locator('#global-beautification-css').fill(css);
    await page.locator('#apply-global-css-now-btn').click();
    await page.waitForFunction(value => db.globalCss === value && document.querySelector('#global-css-style').textContent === value, css);
    assert.equal(await page.locator('head > #global-css-style').count(), 1);
    await page.locator('#global-css-modal .icon-btn-simple').first().click();
    await stableUI(page, '#customize-screen');
}

async function cssValue(page, selector, property) {
    return page.locator(selector).first().evaluate((node, key) => getComputedStyle(node)[key], property);
}

async function state(page) {
    await page.evaluate(() => { renderChatFolders(); renderChatList(); switchScreen('chat-list-screen'); });
    await stableUI(page, '#chat-list-screen');
    const check = (selector, property) => cssValue(page, selector, property);
    const values = {
        wallpaper: await check('#home-screen', 'backgroundImage'),
        name: await check('#home-screen .app-name', 'letterSpacing'),
        nav: await check('#global-bottom-nav', 'backgroundColor'),
        navIcon: await check('#global-bottom-nav .nav-item.active', 'color'),
        photo: await check('#chat-list-container .chat-avatar', 'borderRadius'),
        folder: await check('#chat-category-tabs > div.tab-item.pill-white', 'borderRadius'),
        icon: await check('#chat-list-screen .action-btn svg', 'stroke'),
        cover: await check('#moments-screen .moments-cover-area', 'height'),
        signature: await check('#moments-screen .moments-user-signature', 'position')
    };
    await page.locator('#create-group-btn-kkt').click();
    const dialog = '#create-group-modal .modal-window';
    await stableUI(page, dialog);
    values.dialog = await check(dialog, 'backgroundColor');
    values.radius = await check(dialog, 'borderRadius');
    if (await page.evaluate(() => !!db.globalCss)) {
        const submit = '#create-group-form button[type=submit]';
        assert.equal(await check(submit, 'height'), '34px');
        assert.equal(await check(submit, 'letterSpacing'), '0.25px');
        const checkbox = page.locator('#create-group-form input[type=checkbox]').first();
        assert.equal((await checkbox.boundingBox()).width, 22);
        await checkbox.check();
        assert.ok(await checkbox.isChecked());
        await checkbox.uncheck();
    }
    values.save = await check('#create-group-form button[type=submit]', 'backgroundColor');
    await page.locator('#create-group-modal').click({ position: { x: 4, y: 4 } });
    return values;
}

async function verifyList(page, skinned) {
    await stableUI(page, '#chat-list-screen');
    const metrics = await page.evaluate(() => {
        const r = node => node.getBoundingClientRect();
        const select = selector => document.querySelector(selector);
        const nav = select('#global-bottom-nav');
        const row = select('#chat-list-container .chat-item.pinned');
        const badge = row.querySelector('.unread-badge.visible');
        const dots = Array.from(document.querySelectorAll('#chat-list-screen .chat-list-header .action-btn'), button => {
            const icon = r(button);
            const after = getComputedStyle(button, '::after');
            const hit = (dx, dy) => button.contains(document.elementFromPoint(
                icon.x + icon.width / 2 + dx, icon.y + icon.height / 2 + dy));
            return {
                width: icon.width, height: icon.height, center: hit(0, 0),
                extended: hit(-18, -20) && hit(18, 20) && hit(-18, 20) && hit(18, -20),
                decoration: [after.width, after.height, after.backgroundColor]
            };
        });
        return {
            navHeight: r(nav).height, navBottom: innerHeight - r(nav).bottom,
            underline: getComputedStyle(nav.querySelector('.active'), '::after').height,
            folder: r(select('#chat-category-tabs > div.pill-white')).height,
            badge: [badge.innerText, r(badge).height, r(row).right - r(badge).right],
            meta: r(row.querySelector('.item-meta-container')).width,
            row: r(row).height, details: r(row.querySelector('.item-details')).height, dots
        };
    });
    assert.equal(metrics.navHeight, 57);
    assert.equal(metrics.navBottom, 0);
    assert.equal(metrics.folder, skinned ? 38 : 36);
    assert.equal(metrics.dots.length, 4);
    for (const icon of metrics.dots) {
        assert.ok(icon.center && icon.width === 24 && icon.height === 24);
        if (skinned) assert.deepEqual(icon.decoration, ['3px', '3px', 'rgb(132, 55, 84)']);
        else assert.ok(icon.extended, 'default hit target must extend beyond the 24px icon');
    }
    if (skinned) {
        assert.equal(metrics.row, 80);
        assert.equal(metrics.details, 52);
        assert.equal(metrics.meta, 60);
        assert.equal(metrics.underline, '2px');
        assert.deepEqual(metrics.badge, ['99+', 18, 20]);
    }
}

async function verifyLegacyMenu(page) {
    const row = page.locator('#chat-list-container > li[data-id="theme-c"]');
    for (const [label, key, pinned] of [['取消置顶', 'Enter', false], ['置顶聊天', 'Space', true]]) {
        await row.click({ button: 'right' });
        const action = page.locator('.context-menu > div.context-menu-item').first();
        await action.waitFor({ state: 'visible' });
        assert.equal(await action.innerText(), label);
        assert.equal(await action.evaluate(node => getComputedStyle(node).color), 'rgb(111, 27, 74)');
        assert.equal(await action.evaluate(node => getComputedStyle(node).borderRadius), '13px');
        await action.press(key);
        await page.locator('.context-menu').waitFor({ state: 'detached' });
        await page.waitForFunction(value => document.querySelector('li[data-id="theme-c"]').classList.contains('pinned') === value, pinned);
        assert.equal(await page.evaluate(() => db.characters[0].isPinned), pinned);
    }
}

// A chat-only skin cannot change form geometry. An explicit form rule still wins.
async function verifyPanelBoundary(page) {
    await page.evaluate(() => switchScreen('api-settings-screen'));
    await stableUI(page, '#api-settings-screen');
    const measure = () => page.evaluate(() => {
        const box = id => document.querySelector(id).getBoundingClientRect();
        const provider = box('#api-provider');
        return {
            heights: ['#api-preset-select', '#api-apply-preset', '#save-btn', '#visual-reference-save',
                '#fetch-models-btn', '#api-provider', '#visual-reference-note'].map(id => box(id).height),
            arrowGap: box('#api-provider + .kkt-arrow').right - provider.right,
            label: getComputedStyle(document.querySelector('#uvu-notification-preferences > summary')).fontSize
        };
    });
    const chatOnly = '#chat-room-screen .message-bubble { letter-spacing: .2px; }';
    try {
        const stock = await measure();
        assert.deepEqual(stock.heights, [44, 44, 44, 44, 30, 36, 88]);
        assert.equal(stock.arrowGap, 0);
        assert.equal(stock.label, '12px');
        await page.evaluate(css => applyGlobalCss(css), chatOnly);
        assert.deepEqual(await measure(), stock);
        await page.evaluate(css => applyGlobalCss(css), chatOnly +
            ' #save-btn { height:32px } #api-preset-select { height:30px }');
        assert.deepEqual((await measure()).heights.slice(0, 4), [30, 44, 32, 44]);
        await page.evaluate(() => { renderTutorialContent(); switchScreen('tutorial-screen'); });
        await stableUI(page, '#tutorial-content-area');
        const buttons = page.locator('#tutorial-content-area > .btn');
        const tops = await buttons.evaluateAll(nodes => nodes.map(n => n.offsetTop));
        assert.equal(tops.length, 2);
        assert.equal(tops[0], tops[1]);
    } finally {
        await page.evaluate(() => applyGlobalCss(db.globalCss || ''));
    }
}

async function verifyAuxiliaryPanels(page) {
    const chat = '#chat-list-screen .item-name { letter-spacing: .2px; }';
    // Compare real mounted controls, including lazy-loaded screens.
    async function compare(selector, custom = '') {
        await stableUI(page, selector);
        const size = css => page.evaluate(([css, selector]) => {
            applyGlobalCss(css);
            return [...document.querySelectorAll(selector)].map(n => [n.offsetWidth, n.offsetHeight, getComputedStyle(n).padding]);
        }, [css, selector]);
        const base = await size('');
        assert.ok(base.length && base.every(([w, h]) => w && h), selector);
        assert.deepEqual(await size(chat), base, selector);
        if (custom) assert.equal((await size(chat + custom))[0][1], 32);
    }
    try {
        await page.evaluate(() => { renderChatList(); switchScreen('chat-list-screen'); });
        await page.locator('#create-group-btn-kkt').click();
        await compare('#create-group-form button[type=submit]', '.modal-window .btn { height:32px; padding-block:3px }');
        await page.mouse.click(5, 5);
        await page.evaluate(() => document.getElementById('sticker-menu-btn').click());
        await compare('#sticker-menu-actionsheet .action-sheet-button:first-child');
        await page.locator('#menu-cancel-btn').click();
        await page.evaluate(async () => { await loadDrawingWorkshop(); switchScreen('drawing-workshop-screen'); });
        await compare('#workshop-api-preset-select');
        await page.evaluate(async () => { await loadReaderApp(); switchScreen('reader-bookshelf-screen'); });
        await compare('.reader-bookshelf-content');
        await page.evaluate(async () => { await renderWidgetMarket(); switchScreen('widget-market-screen'); });
        await compare('#widget-tab-templates');
    } finally {
        await page.evaluate(() => applyGlobalCss(db.globalCss || ''));
    }
}

async function verifySettings(page) {
    await page.evaluate(() => openChatRoom('theme-c', 'private'));
    await page.locator('#chat-settings-btn').click();
    await stableUI(page, '#chat-settings-screen');
    const screen = page.locator('#chat-settings-screen');
    const check = (selector, key) => cssValue(page, '#chat-settings-screen ' + selector, key);
    assert.equal(await check('.app-header', 'backgroundColor'), 'rgb(252, 239, 247)');
    assert.equal(await check('.app-header .title', 'fontSize'), '17.5px');
    assert.equal(await check('.app-header .title', 'letterSpacing'), '0.375px');
    assert.equal(await check('.app-header .back-btn', 'width'), '40px');
    assert.equal(await screen.locator('.back-btn').evaluate(n => getComputedStyle(n, '::before').maskImage), 'none');
    assert.equal(await check('.kkt-item-control select', 'backgroundColor'), 'rgb(249, 245, 251)');
    assert.equal(await check('#setting-char-persona', 'color'), 'rgb(82, 38, 69)');
    assert.equal(await check('#setting-char-persona', 'backgroundColor'), 'rgb(255, 250, 253)');
    assert.equal(await check('#setting-char-persona', 'lineHeight'), '26px');
    await screen.locator('div.settings-tab-item[data-tab="setting-tab-style"]').press('Space');
    await stableUI(page, '#setting-tab-style.active');
    assert.equal(await check('div.settings-tab-item.active', 'backgroundColor'), 'rgb(252, 235, 250)');
    assert.equal(await check('#setting-tab-style .kkt-switch', 'width'), '48px');
    await screen.locator('.back-btn').click();
}

async function verifyChats(page) {
    const check = (selector, property) => cssValue(page, selector, property);
    for (const type of ['private', 'group', 'private']) {
        const individual = type === 'private';
        const id = individual ? 'theme-c' : 'theme-g';
        await page.evaluate(([id, type]) => openChatRoom(id, type), [id, type]);
        await stableUI(page, '#chat-room-header-default.title-centered');
        await page.locator('#message-area .message-bubble.sent').first().waitFor({ state: 'visible' });
        assert.deepEqual(await page.locator('style.dynamic-chat-style-tag').evaluateAll(rows => rows.map(row => row.id)),
            ['custom-bubble-style-for-' + id]);
        assert.equal(await check('#chat-room-title', 'color'), 'rgb(132, 55, 84)');
        assert.match(await check('#chat-room-title', 'fontFamily'), /Microsoft YaHei/);
        assert.equal(await check('#chat-settings-btn svg', 'stroke'), 'rgb(144, 57, 86)');
        assert.equal(await check('#message-input-default', 'backgroundColor'), 'rgb(252, 239, 247)');
        assert.equal(await check('#message-input-default', 'borderTopWidth'), '2px');
        assert.equal(await check('#select-all-stickers-btn', 'color'), 'rgb(132, 33, 70)');
        assert.equal(await check('#message-area .message-wrapper img', 'borderRadius'), individual ? '18%' : '8%');
        assert.equal(await check('#message-area .message-bubble.sent', 'backgroundColor'),
            individual ? 'rgb(242, 226, 237)' : 'rgb(223, 248, 237)');
        if (individual) assert.match(await check('#chat-room-screen', 'backgroundImage'), /default-photo\.jpg/);
    }
    await page.evaluate(() => { db.characters[0].useCustomBubbleCss = false; return openChatRoom('theme-c', 'private'); });
    await stableUI(page, '#chat-room-header-default');
    assert.equal(await page.locator('style.dynamic-chat-style-tag').count(), 0);
    assert.notEqual(await check('#message-area .message-bubble.sent', 'backgroundColor'), 'rgb(242, 226, 237)');
}

(async () => {
    const app = await fullApp();
    try {
        for (const [width, height] of [[375, 812], [430, 932]]) {
            const { page, context, errors } = await app.page({ viewport: { width, height }, reducedMotion: 'reduce' });
            try {
                page.setDefaultTimeout(6000);
                await seed(page);
                await verifyPanelBoundary(page);
                if (width === 375) await verifyAuxiliaryPanels(page);
                const before = await state(page);
                await verifyList(page, false);
                await apply(page, skin);
                assert.equal(await cssValue(page, '#customize-form span#font-size-value', 'color'), 'rgb(120, 64, 96)');
                assert.equal(await cssValue(page, '#customize-form div.kkt-item[onclick] .kkt-item-title', 'color'), 'rgb(100, 40, 76)');
                const groups = page.locator('#customize-form div.kkt-group-title + div.kkt-group');
                assert.equal(await groups.count(), 3);
                assert.equal(await cssValue(page, '#customize-form .kkt-group-title', 'color'), 'rgb(113, 69, 105)');
                assert.equal(await groups.first().evaluate(node => getComputedStyle(node).borderRadius), '15px');
                const after = await state(page);
                assert.match(after.wallpaper, /default-photo\.jpg/);
                assert.deepEqual(after, {
                    wallpaper: before.wallpaper, name: '0.2px', nav: 'rgb(255, 242, 247)', navIcon: 'rgb(159, 67, 97)',
                    photo: '50%', folder: '6px', icon: 'rgb(129, 72, 115)', cover: '217px', signature: 'absolute',
                    dialog: 'rgb(255, 244, 248)', radius: '17px', save: 'rgb(120, 64, 96)'
                });
                await verifyList(page, true);
                await verifyLegacyMenu(page);
                await verifySettings(page);
                await page.reload({ waitUntil: 'domcontentloaded' });
                await page.waitForFunction(() => document.getElementById('message-area')?.dataset.replyGesturesBound === 'true');
                assert.equal(await page.locator('head > #global-css-style').textContent(), skin);
                await page.evaluate(() => GuideSystem.cleanup());
                await verifyChats(page);
                await apply(page, '');
                assert.deepEqual(await state(page), before);
                assert.deepEqual(errors, []);
                console.log('PASS legacy hooks, hit areas, menu, custom CSS, reload, chat switching and reset at ' + width);
            } finally {
                await context.close();
            }
        }
    } finally {
        await app.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
