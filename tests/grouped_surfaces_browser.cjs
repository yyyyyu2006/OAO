// Real grouped panels, with and without global CSS. Isolated DB; no network payments.
const assert = require('node:assert/strict');
const path = require('node:path');
const { fullApp, stableUI } = require('./helpers/full_app_browser.cjs');

const skin = ':root { --test-wallpaper: none; }';
const paint = (page, css) => page.evaluate(value => applyGlobalCss(value), css);
const style = (page, selector, key) => page.locator(selector).first().evaluate((el, key) => getComputedStyle(el)[key], key);
async function shot(page, name) {
    if (!process.env.OAO_UI_SHOTS) return;
    await page.locator('#toast-notification.show').waitFor({ state: 'hidden' });
    const file = name + '-' + page.viewportSize().width + '.png';
    await page.screenshot({ path: path.join(process.env.OAO_UI_SHOTS, file), animations: 'disabled' });
}

async function seed(page) {
    await page.evaluate(() => {
        for (const key of ['guide_search_entry', 'guide_char_gallery', 'guide_chat_search', 'guide_group_summary']) {
            localStorage.setItem(key, 'true');
        }
        const avatar = 'assets/home/default-friend.jpg';
        db.characters = [{
            id: 'friend', realName: '林晚舟', remarkName: '林晚舟', myName: '我', avatar, myAvatar: avatar,
            persona: '在城北的书店组织周末读书会。', myPersona: '喜欢摄影和散步。',
            maxMemory: 120, worldBookIds: [], memoryJournals: [], status: '在线',
            history: ['周末的书展门票', '上周借的画册'].map((note, i) => {
                const text = '[林晚舟的转账：12.00元；备注：' + note + ']';
                return { id: 'gift-' + i, role: 'assistant', content: text, parts: [{ type: 'text', text }],
                    timestamp: Date.now() - (2 - i) * 60000, transferStatus: 'pending' };
            })
        }];
        db.groups = [{ id: 'group', name: '周末读书会', avatar, me: { nickname: '我', avatar, persona: '喜欢读散文。' },
            history: [], members: [], maxMemory: 120, worldBookIds: [] }];
        ensureAllChatArchives();
    });
}

async function checkGroups(page, id, card = '.kkt-group, .feature-grid, .mcp-entry, .visual-reference-panel') {
    const layer = '#' + id + ' > :is(.content, .storage-content-scroll, .game-hub-content)';
    await stableUI(page, layer);
    await shot(page, id);
    if (id === 'api-settings-screen' && process.env.OAO_UI_SHOTS) {
        await page.locator('#minimax-tts-settings').evaluate(el => el.scrollIntoView({ block: 'start' }));
        await shot(page, 'api-voice');
    }
    const canvas = id === 'uvu-story-bridge-screen' ? 'rgb(255, 255, 255)' : 'rgb(246, 246, 246)';
    assert.equal(await style(page, layer, 'backgroundColor'), canvas, id);
    const colors = await page.locator(layer).locator(card).evaluateAll(nodes =>
        nodes.filter(el => el.clientWidth).map(el => getComputedStyle(el).backgroundColor));
    assert.deepEqual([...new Set(colors)], ['rgb(255, 255, 255)'], id + ' groups');
    assert(await page.locator(layer).evaluate(el => el.scrollWidth <= el.clientWidth + 1), id + ' width');
}

async function checkWidgetTabs(page) {
    await page.evaluate(() => switchScreen('widget-market-screen'));
    const tabs = '#widget-market-screen .workshop-tabs';
    await stableUI(page, tabs);
    for (const css of ['', skin]) {
        await paint(page, css);
        const strip = page.locator(tabs);
        const initial = await strip.boundingBox();
        assert.equal(initial.x + initial.width / 2, page.viewportSize().width / 2);
        for (const id of ['widget-multi-select-btn', 'widget-tab-templates', 'widget-tab-my']) {
            await page.locator('#' + id).click();
            assert.deepEqual(await strip.boundingBox(), initial, 'stable tab position after ' + id);
        }
    }
    await paint(page, '');
}

async function checkPayments(page) {
    for (const [i, button, expected] of [[0, 'accept', 'received'], [1, 'return', 'returned']]) {
        await paint(page, i ? skin : '');
        await page.locator('.message-wrapper[data-id="gift-' + i + '"] .received-transfer').click();
        const sheet = '#receive-transfer-actionsheet .action-sheet';
        await stableUI(page, sheet);
        const rows = await page.locator(sheet + ' button').evaluateAll(nodes => nodes.map(el => {
            const { x, y, width, height } = el.getBoundingClientRect();
            return { y, height, hit: document.elementFromPoint(x + width / 2, y + height / 2) === el };
        }));
        assert.deepEqual(rows.map(r => r.height), [52, 52]);
        assert.equal(rows[1].y - rows[0].y - rows[0].height, 4);
        assert(rows.every(row => row.hit));
        if (i) {
            await shot(page, 'receive');
            await paint(page, '.action-sheet-button { height: 40px; }');
            assert.equal(await style(page, sheet + ' button', 'height'), '40px');
            await paint(page, skin);
        }
        await page.locator('#' + button + '-transfer-btn').click();
        // Status changes optimistically; the sheet closes after the wallet write.
        await page.locator(sheet).waitFor({ state: 'hidden' });
        assert.equal(await page.evaluate(i => db.characters[0].history
            .find(message => message.id === 'gift-' + i).transferStatus, i), expected);
        assert.equal(await page.evaluate(() => db.uvuWallet.balance), 1200);
    }
    await paint(page, '');
}

async function checkChat(page) {
    await page.locator('#chat-settings-btn').click();
    const tabs = '#chat-settings-screen .settings-tabs';
    await stableUI(page, tabs);
    await shot(page, 'chat-basic');
    for (const tab of ['style', 'exclusive', 'basic', 'func']) {
        await page.locator(tabs + ' [data-tab=setting-tab-' + tab + ']').click();
        await stableUI(page, '#setting-tab-' + tab + '.active');
        await stableUI(page, tabs);
        assert.equal(await style(page, tabs, 'backgroundColor'), 'rgb(255, 255, 255)');
        const active = tabs + ' [data-tab=setting-tab-' + tab + '].active';
        assert.equal(await page.locator(tabs + ' .active').count(), 1);
        assert.equal(await style(page, active, 'backgroundColor'), 'rgb(42, 48, 50)');
        assert.equal(await style(page, active, 'color'), 'rgb(255, 255, 255)');
        if (tab === 'style') {
            assert.equal(await style(page, '#apply-preset-btn', 'height'), await style(page, '#save-preset-btn', 'height'));
        }
        if (tab === 'style' || tab === 'exclusive') await shot(page, 'chat-' + tab);
    }
    await checkGroups(page, 'chat-settings-screen');
    assert.match(await style(page, tabs, 'boxShadow'), /inset/);
    const card = page.locator('.relationship-settings');
    assert.equal((await card.innerText()).replace('›', '').trim(), '正常好友');
    assert.equal(await style(page, '#relationship-settings-status', 'fontSize'), '16px');
    await paint(page, ':root { --oao-surface: #242424; }');
    assert.equal(await style(page, '.relationship-settings', 'backgroundColor'), 'rgb(36, 36, 36)');
    assert.notEqual(await style(page, '#chat-settings-screen > .content', 'backgroundColor'), 'rgb(246, 246, 246)');
    await paint(page, ':root { --oao-surface: #242424; --oao-grouped-bg: #101010; } .settings-tabs { box-shadow: none; } .kkt-group { background: #383838; }');
    assert.equal(await style(page, '#chat-settings-screen > .content', 'backgroundColor'), 'rgb(16, 16, 16)');
    assert.equal(await style(page, '.relationship-settings', 'backgroundColor'), 'rgb(56, 56, 56)');
    assert.equal(await style(page, tabs, 'boxShadow'), 'none');
    await paint(page, skin);
    assert.match(await style(page, tabs, 'boxShadow'), /inset/);
    assert.equal(await style(page, '#chat-settings-screen > .content', 'backgroundColor'), 'rgb(246, 246, 246)');
    await page.evaluate(() => {
        const chat = db.characters[0];
        chat.friendRelationship = { self: { blocked: true, deleted: true }, peer: { blocked: true, deleted: true } };
        refreshRelationshipUI(chat);
    });
    await shot(page, 'wrapped');
    assert.match(await card.innerText(), /我已拉黑对方.*对方已删除我/);
    const valid = await card.evaluate(node => {
        const state = node.querySelector('p'), button = node.querySelector('button');
        const b = button.getBoundingClientRect(), a = button.querySelector('.kkt-arrow').getBoundingClientRect();
        const r = state.getBoundingClientRect(), inset = parseFloat(getComputedStyle(state).paddingRight);
        return node.scrollWidth <= node.clientWidth && r.right - inset <= a.left && b.height >= r.height && b.height > 44 &&
            Math.abs(a.top + a.height / 2 - r.top - r.height / 2) < 1 &&
            document.elementFromPoint(r.left + 20, r.bottom - 12)?.closest('button') === button;
    });
    assert(valid, 'wrapped status must stay centered, clear of arrow and clickable');
    await card.locator('button').click({ position: { x: 24, y: 20 } });
    await page.locator('#chat-relationship-dialog').waitFor({ state: 'visible' });
}

(async () => {
    const app = await fullApp();
    try {
        for (const [width, height] of [[375, 812], [430, 932]]) {
            const { context, page, errors } = await app.page({ viewport: { width, height }, locale: 'zh-CN' });
            page.setDefaultTimeout(6000);
            await seed(page);
            await checkWidgetTabs(page);
            for (const [id, card] of [
                ['api-settings-screen'], ['customize-screen'], ['cot-settings-screen'],
                ['uvu-game-hub-screen', '.game-hub-card'], ['storage-analysis-screen', '.ios6-grouped-card'],
                ['drawing-workshop-screen'], ['uvu-story-bridge-screen', '.draft-card']
            ]) {
                await page.evaluate(id => {
                    if (id === 'customize-screen') renderCustomizeForm();
                    return switchScreen(id);
                }, id);
                await checkGroups(page, id, card);
            }
            assert.match(await style(page, '#cot-settings-tabs', 'boxShadow'), /inset/);
            for (const selector of ['#cot-settings-tabs', '.storage-backup-card', '.workshop-sub-tabs']) {
                assert.equal(await style(page, selector, 'backgroundColor'), 'rgb(255, 255, 255)', selector);
            }
            // Tavern keeps its white canvas (7492834); the cards still follow --oao-surface.
            await paint(page, ':root { --secondary-bg: #222222; --oao-surface: #333333; --oao-ink: #eee; }');
            await page.evaluate(() => { document.documentElement.dataset.uvuDerivedColor = 'theme'; });
            assert.equal(await style(page, '.uvu-bridge-page', 'backgroundColor'), 'rgb(255, 255, 255)');
            assert.equal(await style(page, '.draft-bridge-tiles .draft-card', 'backgroundColor'), 'rgb(51, 51, 51)');
            await page.evaluate(() => { document.documentElement.dataset.uvuDerivedColor = 'white'; });
            await paint(page, '');
            await page.evaluate(() => { openChatRoom('group', 'group'); GuideSystem.cleanup(); });
            await page.locator('#chat-settings-btn').click();
            await checkGroups(page, 'group-settings-screen');
            await page.evaluate(() => { openChatRoom('friend', 'private'); GuideSystem.cleanup(); });
            await checkPayments(page);
            await checkChat(page);
            assert.deepEqual(errors, []);
            await context.close();
            console.log(width + 'px: grouped panels, custom CSS, payment actions and relationship dialog passed.');
        }
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
