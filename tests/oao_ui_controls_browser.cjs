'use strict';

// Regression coverage for compound controls: a dialog may fit the viewport
// and still have a collapsed image, an off-axis button, or an invisible focus.
const assert = require('node:assert/strict');
const path = require('node:path');
const { fullApp, stableUI, root } = require('./helpers/full_app_browser.cjs');

async function fixture(page) {
    await page.evaluate(async () => {
        GuideSystem.cleanup();
        for (const key of ['guide_search_entry', 'guide_char_gallery', 'guide_chat_search', 'guide_group_summary', 'guide_group_notice', 'guide_group_gossip']) {
            localStorage.setItem(key, 'true');
        }
        // Date.now is frozen in fullApp: independent taps are not a rescue gesture.
        document.addEventListener('pointerdown', () => {
            globalRescueClickCount = 0;
            globalRescueLastClickTime = 0;
        }, true);
        const avatar = 'assets/home/default-friend.jpg';
        db.characters = [{
            id: 'ui-controls', realName: '林晚舟', remarkName: '晚舟', avatar, myAvatar: avatar, myName: '我',
            persona: '喜欢读书。', myPersona: '周末学摄影。', history: [], worldBookIds: [], maxMemory: 120,
            chatBg: 'assets/home/default-photo.jpg',
            memoryJournals: [{
                id: 'ui-diary', title: '把上次借的摄影集还给图书馆，再去城北的旧书店参加周末读书会',
                content: '雨停之后，在旧书店借到了那本摄影集。\n我们约好下周末一起去书店。', createdAt: Date.now(), range: { start: 1, end: 2 }, source: 'manual'
            }]
        }];
        db.groups = [{
            id: 'ui-control-group', name: '雨城周末旧书市的摄影与阅读小组', avatar, chatBg: 'assets/home/default-avatar.jpg',
            me: { avatar, nickname: '我', persona: '喜欢摄影。' }, worldBookIds: [], maxMemory: 120, history: [],
            members: [{ id: 'ui-controls', realName: '林晚舟', avatar, groupNickname: '晚舟' }]
        }];
        await saveData();
        const cover = new Image();
        cover.src = avatar;
        await cover.decode();
        const canvas = document.createElement('canvas');
        canvas.width = 144;
        canvas.height = 100;
        canvas.getContext('2d').drawImage(cover, 0, 0, canvas.width, canvas.height);
        const image = canvas.toDataURL();
        const prompts = ['雨城旧书摊', '书架上睡觉的橘猫和没写完的明信片', '路口的咖啡店', '海边的老桥'];
        await dexieDB.workshopHistory.bulkAdd(prompts.map((prompt, i) => ({
            id: i + 1, prompt, image, timestamp: Date.now() - i * 60000
        })));
    });
}

async function checkPair(locator, minimum) {
    const rects = await locator.evaluateAll(elements => elements.map(el => {
        const box = el.getBoundingClientRect();
        return { x: box.left, right: box.right, cy: box.top + box.height / 2, h: box.height };
    }));
    const [a, b] = rects;
    assert.equal(rects.length, 2);
    assert.ok(a.h >= minimum && b.h >= minimum && Math.abs(a.h - b.h) < 1, JSON.stringify(rects));
    assert.ok(Math.abs(a.cy - b.cy) < 1 && b.x - a.right >= 7, JSON.stringify(rects));
}

async function checkApi(page) {
    await page.evaluate(() => switchScreen('api-settings-screen'));
    const disclosure = page.locator('#keep-alive-diagnostics > summary');
    await disclosure.locator('#keep-alive-chevron').click();
    await stableUI(page, '#keep-alive-diagnostics[open]');
    const geometry = await disclosure.evaluate(el => {
        const arrow = getComputedStyle(el.querySelector('#keep-alive-chevron'), '::before');
        return { overflow: el.scrollWidth - el.clientWidth, width: arrow.width, height: arrow.height };
    });
    assert.ok(geometry.overflow <= 1, JSON.stringify(geometry));
    assert.equal(geometry.width, geometry.height, 'the rotating icon should stay square');
    assert.equal(geometry.width, '13px');
    assert.ok((await page.locator('#system-notification-test').boundingBox()).height <= 30);
    await disclosure.press('Enter');
    assert.equal(await page.locator('#keep-alive-diagnostics').evaluate(el => el.open), false);
    await page.locator('#api-form .kkt-switch:has(#secondary-api-enabled) .kkt-slider').click();
    await stableUI(page, '#secondary-api-model-picker');
    await checkPair(page.locator('#secondary-api-model-picker, #secondary-fetch-models-btn'), 36);
}

async function checkUpload(page) {
    await page.evaluate(() => { renderCustomizeForm(); switchScreen('customize-screen'); });
    await page.locator('#customize-screen .kkt-item[onclick*="sound-settings-modal"]').click();
    await stableUI(page, '#sound-settings-modal');
    const file = page.locator('#sound-settings-modal input.oao-file-control:visible').first();
    await file.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    assert.ok(await file.evaluate(el => {
        const label = el.nextElementSibling;
        return label.control === el && el.matches(':focus-visible') && getComputedStyle(label).outlineStyle !== 'none';
    }), 'focused file input should draw a ring around its associated label');
    const [picker] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Space')]);
    assert.equal(await picker.element().evaluate(n => n.id), await file.getAttribute('id'));
    await picker.setFiles([]);
    await page.locator('#sound-settings-modal').click({ position: { x: 5, y: 5 } });
    await page.locator('#sound-settings-modal').waitFor({ state: 'hidden' });
}

async function checkChatWallpaper(page) {
    const backgrounds = () => page.evaluate(() => [db.characters[0].chatBg, db.groups[0].chatBg]);
    const expected = ['assets/home/default-photo.jpg', 'assets/home/default-avatar.jpg'];
    for (const group of [false, true]) {
        const prefix = group ? 'group-' : '';
        const index = group ? 1 : 0;
        const screen = group ? '#group-settings-screen' : '#chat-settings-screen';
        await page.evaluate(group => group
            ? openChatRoom('ui-control-group', 'group')
            : openChatRoom('ui-controls', 'private'), group);
        await page.locator('#chat-settings-btn').click();
        await stableUI(page, screen);
        if (!group) {
            await page.locator('#chat-settings-screen div[data-tab="setting-tab-style"]').press('Enter');
            await stableUI(page, '#setting-tab-style.active');
        } else {
            assert.equal(await page.locator('#group-members-list-container > div.group-member').count(), 1);
            await page.locator('#group-members-list-container > div.add-member-btn').press('Space');
            await stableUI(page, '#add-member-actionsheet.visible');
            await page.locator('#add-member-actionsheet').click({ position: { x: 5, y: 5 } });
            await page.locator('#add-member-actionsheet').waitFor({ state: 'hidden' });
        }
        const actions = page.locator(screen + ' .oao-wallpaper-actions');
        await checkPair(actions.locator('span[role=button]'), 44);
        const change = actions.locator('span:first-child');
        const reset = actions.locator('span:nth-child(3)');
        assert.equal(await reset.getAttribute('id'), 'reset-' + prefix + 'chat-bg-btn');
        for (const cancel of [true, false]) {
            // A native picker and its follow-up click are not five rapid rescue taps.
            // fullApp freezes Date.now(), so advance the fixture clock between visits.
            await page.clock.setFixedTime(new Date(await page.evaluate(() => Date.now() + 1000)));
            const [picker] = await Promise.all([
                page.waitForEvent('filechooser'), change.press(cancel ? 'Space' : 'Enter')
            ]);
            assert.equal(await picker.element().evaluate(n => n.id), 'setting-' + prefix + 'chat-bg-upload');
            await picker.setFiles(cancel ? [] : path.join(root, 'assets/home/default-friend.jpg'));
            if (cancel) assert.deepEqual(await backgrounds(), expected, 'cancel must leave both backgrounds intact');
        }
        await page.waitForFunction(group => {
            const chat = group ? db.groups[0] : db.characters[0];
            return chat.chatBg.startsWith('data:image/') &&
                document.getElementById('chat-room-screen').style.backgroundImage.includes(chat.chatBg);
        }, group);
        assert.equal((await backgrounds())[1 - index], expected[1 - index]);
        assert.equal(await page.locator('#global-rescue-panel').count(), 0);
        await reset.press('Space');
        expected[index] = '';
        await page.waitForFunction(() => document.getElementById('chat-room-screen').style.backgroundImage === '');
        assert.deepEqual(await backgrounds(), expected, 'restore must affect the selected conversation only');
        await page.locator(screen + ' .back-btn').click();
        await stableUI(page, '#chat-room-header-default');
    }
}

async function checkHistory(page) {
    await page.evaluate(() => openChatRoom('ui-controls', 'private'));
    await page.locator('#toggle-expansion-btn').click();
    await page.locator('#photo-video-btn').click();
    const photo = page.locator('#send-pv-modal');
    await photo.getByText('AI 生图', { exact: true }).click();
    await photo.getByRole('button', { name: '记录', exact: true }).click();
    const selector = '#draft-image-history .draft-image-gallery > button';
    await stableUI(page, selector + ':first-child');
    const items = page.locator(selector);
    const cells = await items.evaluateAll(nodes => nodes.map(el => {
        const box = el.getBoundingClientRect(), image = el.querySelector('img').getBoundingClientRect();
        return { x: box.x, y: box.y, w: box.width, h: box.height, imageWidth: image.width, imageHeight: image.height };
    }));
    assert.equal(cells.length, 4);
    assert.ok(cells.every(c => c.w >= 60 && Math.abs(c.h - c.w) < 1 &&
        Math.abs(c.imageHeight - c.h) < 1 && Math.abs(c.imageWidth - c.w) < 1), JSON.stringify(cells));
    assert.ok(cells[0].y === cells[2].y && cells[3].y > cells[0].y && cells[3].x === cells[0].x);
    await items.nth(1).click();
    await page.locator('#draft-image-history').getByRole('button', { name: '使用提示词', exact: true }).click();
    await page.locator('#draft-image-history').waitFor({ state: 'hidden' });
    assert.match(await photo.locator('#pv-text-input').inputValue(), /明信片/);
    await page.locator('#pv-panel-close').click();
    await photo.waitFor({ state: 'hidden' });
}

async function checkAvatarDeck(page, width) {
    await page.evaluate(() => openChatRoom('ui-controls', 'private'));
    const avatar = page.locator('#character-avatar-settings');
    const deck = avatar.locator('.gp-avatar-deck');
    const cards = deck.locator('button');
    const close = async () => {
        await avatar.locator('.gp-head > button').first().click();
        await avatar.waitFor({ state: 'hidden' });
    };
    const reveal = avatar.locator('.gp-disclosure > summary').filter({ hasText: '判断设置' });
    await page.evaluate(() => openCharacterAvatarSettings());
    await stableUI(page, '#character-avatar-settings .gp-avatar-candidate');
    await reveal.click();
    assert.equal(await avatar.locator('.gp-avatar-nav').isVisible(), false, 'no carousel controls without alternatives');
    await reveal.press('Enter');
    await close();
    await page.evaluate(() => {
        const chat = db.characters[0];
        chat.avatarAutonomy = { candidateSources: { user: true } };
        chat.history = Array.from({ length: 6 }, (_, index) => {
            const c = document.createElement('canvas');
            c.width = c.height = 120;
            const ctx = c.getContext('2d');
            ctx.fillStyle = 'hsl(' + (index * 53) + ', 44%, 83%)';
            ctx.fillRect(0, 0, c.width, c.height);
            ctx.fillStyle = '#181818';
            ctx.font = '26px sans-serif';
            ctx.fillText(String(index + 1), 52, 69);
            return { id: 'avatar-' + index, role: 'user', content: '[图片]', timestamp: Date.now() + index,
                parts: [{ type: 'image', data: c.toDataURL() }] };
        });
        openCharacterAvatarSettings();
    });
    const check = async index => {
        await cards.nth(5).waitFor({ state: 'attached' });
        await stableUI(page, '#character-avatar-settings .gp-avatar-deck');
        const result = await deck.evaluate(d => {
            const r = d.getBoundingClientRect();
            const all = [...d.querySelectorAll('button')];
            const active = all.filter(el => el.getAttribute('aria-pressed') === 'true');
            const b = active[0].getBoundingClientRect();
            const shown = all.filter(el => getComputedStyle(el).opacity !== '0');
            return {
                active: active.map(el => all.indexOf(el)),
                dx: Math.abs((b.left + b.right - r.left - r.right) / 2),
                contained: shown.every(el => {
                    const box = el.getBoundingClientRect();
                    const cy = box.y + box.height / 2;
                    const onStage = r.top >= d.closest('.gp-avatar-scroll').getBoundingClientRect().top;
                    const hit = document.elementFromPoint(box.x + box.width / 2, cy);
                    return (!onStage || el.contains(hit)) && box.left >= r.left - 1 && box.right <= r.right + 1 && el.tabIndex >= 0;
                }),
                scroll: d.closest('.gp-avatar-scroll').scrollWidth - d.closest('.gp-avatar-scroll').clientWidth
            };
        });
        assert.deepEqual(result.active, [index]);
        assert.ok(result.dx < 1 && result.contained && result.scroll <= 1, JSON.stringify(result));
    };
    await check(0);
    // Hit the exposed edge, rather than forcing a click through the front card.
    const front = await cards.nth(0).boundingBox();
    await page.mouse.click(front.x + front.width + 5, front.y + front.height / 2);
    await check(1);
    await cards.nth(1).focus();
    for (let index = 2; index < 6; index++) {
        await page.keyboard.press('ArrowRight');
        await check(index);
        assert.ok(await cards.nth(index).evaluate(el => el.matches(':focus-visible')));
    }
    await page.keyboard.press('ArrowLeft');
    await check(4);
    await reveal.click();
    await avatar.getByRole('button', { name: '下一张' }).click();
    await check(5);
    await avatar.getByRole('button', { name: '上一张' }).click();
    await check(4);
    const radio = avatar.locator('.avatar-candidate-row input[type=radio]');
    assert.equal(await radio.nth(4).isChecked(), true);
    const id = await page.evaluate(async () => (await collectAvatarCandidates(db.characters[0], { includeExcluded: true }))[4].id);
    await avatar.locator('button[type=submit]').click();
    await page.waitForFunction(value => characterAvatarSettings(db.characters[0]).preferredCandidateId === value, id);
    await close();
    await page.evaluate(() => openCharacterAvatarSettings());
    await check(4);
    assert.equal(await radio.nth(4).isChecked(), true);
    await close();
    console.log('PASS avatar deck, visible edges, keyboard and saved choice at ' + width);
}

async function checkJournal(page) {
    await page.evaluate(() => openCharacterMemos(db.characters[0]));
    await page.getByRole('button', { name: '更换备忘录封面' }).click();
    await stableUI(page, '.panel-artwork-dialog > footer');
    await checkPair(page.locator('.panel-artwork-dialog > footer > button'), 44);
    for (const id of ['uvu-panel-artwork', 'character-memos-dialog']) {
        const modal = page.locator('#' + id);
        await modal.locator('.message-forward-close').click();
        await modal.waitFor({ state: 'hidden' });
    }
    if (!await page.locator('#memory-journal-btn').isVisible()) await page.locator('#toggle-expansion-btn').click();
    await page.locator('#memory-journal-btn').click();
    await page.locator('.journal-card-title').first().click();
    const change = page.locator('#edit-journal-detail-btn');
    const content = page.locator('#journal-detail-content');
    const value = '雨停之后，在旧书店借到了那本摄影集。\n我们约好下周末一起去海边。';
    await change.click();
    // Edit the second line in place. Starting from a real multi-line journal
    // also checks the line break survives viewing, editing and reopening.
    await content.focus();
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Shift+Home');
    await page.keyboard.insertText('我们约好下周末一起去海边。');
    await change.click();
    await page.waitForFunction(() => !document.querySelector('#journal-detail-content').isContentEditable);
    assert.equal(await page.evaluate(() => db.characters[0].memoryJournals[0].content), value);
    await page.locator('#memory-journal-detail-screen .back-btn').click();
    await page.locator('.journal-card-title').first().click();
    assert.equal(await content.innerText(), value);
}

(async () => {
    const app = await fullApp();
    try {
        for (const [width, height] of [[375, 812], [430, 932]]) {
            const { page, context, errors } = await app.page({ viewport: { width, height }, hasTouch: true });
            try {
                page.setDefaultTimeout(7000);
                await fixture(page);
                await checkApi(page);
                await checkUpload(page);
                await checkChatWallpaper(page);
                await checkHistory(page);
                await checkJournal(page);
                await checkAvatarDeck(page, width);
                assert.deepEqual(errors, []);
                console.log('PASS controls, upload, private/group wallpaper, history grid and journal at ' + width);
            } finally {
                await context.close();
            }
        }
    } finally {
        await app.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
