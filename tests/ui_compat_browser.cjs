const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fullApp, root, stableUI } = require('./helpers/full_app_browser.cjs');

const output = path.join(root, 'outputs/ui-compat');
fs.mkdirSync(output, { recursive: true });

async function assertContained(page, selector, containerSelector) {
    const failures = await page.locator(selector).evaluateAll((nodes, containerSelector) => nodes.flatMap(node => {
        const rect = node.getBoundingClientRect();
        const container = node.closest(containerSelector).getBoundingClientRect();
        if (!rect.width || !rect.height) return [];
        return rect.left < container.left - 1 || rect.right > container.right + 1 ? [node.className] : [];
    }), containerSelector);
    assert.deepEqual(failures, [], `${selector} stays within ${containerSelector}`);
}

(async () => {
    const app = await fullApp();
    try {
        const { page, errors } = await app.page();
        await page.evaluate(() => {
            db.characters = [{ id: 'ui', realName: '测试角色', remarkName: '测试角色', myName: '我',
                history: [], maxMemory: 20, worldBookIds: [], avatar: 'assets/home/default-avatar.jpg', myAvatar: 'assets/home/default-avatar.jpg' }];
            ensureAllChatArchives();
            openChatRoom('ui', 'private');
        });
        for (const [width, height] of [[320, 740], [360, 800], [390, 844], [844, 390]]) {
            await page.setViewportSize({ width, height });
            await page.evaluate(() => openMemoryDecaySettings());
            const dialog = page.locator('.memory-decay-overlay');
            await stableUI(page, '.memory-decay-overlay .mono-page-footer');
            const geometry = await dialog.evaluate(node => {
                const box = selector => {
                    const { x, y, width, height } = node.querySelector(selector).getBoundingClientRect();
                    return { x, y, width, height };
                };
                return { card: box('.feature-dialog-card'), body: box('.mono-memory-body'),
                    cancel: box('[data-action=cancel]'), save: box('[data-action=save]'),
                    label: box('label[for=memory-decay-preset]'), preset: box('#memory-decay-preset') };
            });
            assert.ok(geometry.card.x >= 0 && geometry.card.x + geometry.card.width <= width + 1);
            assert.ok(Math.abs(geometry.cancel.width - geometry.save.width) < 1, 'footer buttons have equal widths');
            assert.ok(Math.abs(geometry.cancel.y - geometry.save.y) < 1, 'footer buttons share a row');
            assert.ok(geometry.save.height >= 40 && geometry.save.y + geometry.save.height < height);
            assert.ok(geometry.label.x > geometry.card.x, 'content has horizontal padding');
            assert.ok(geometry.label.x + geometry.label.width <= geometry.preset.x, 'preset label does not overlap select');
            assert.ok(geometry.label.width > 40, 'preset label stays on one line');
            const headerButtons = await dialog.locator('header > button:visible').evaluateAll(nodes =>
                nodes.map(node => {
                    const { width, height } = node.getBoundingClientRect();
                    return { width, height };
                })
            );
            assert.deepEqual(headerButtons, [{ width: 32, height: 32 }, { width: 32, height: 32 }],
                'help and close display at exactly 32px in the full app');
            const titles = await dialog.locator('.memory-decay-control > label, .memory-decay-advanced > summary').evaluateAll(nodes =>
                nodes.map(node => {
                    const range = document.createRange();
                    range.selectNode(node.firstChild);
                    const { left, top, height } = range.getBoundingClientRect();
                    return { left, center: top + height / 2 };
                })
            );
            assert.equal(titles.length, 4);
            assert.ok(titles.every(title => Math.abs(title.left - titles[0].left) < 1), JSON.stringify(titles));
            const gaps = titles.slice(1).map((title, index) => title.center - titles[index].center);
            assert.ok(gaps.every(gap => Math.abs(gap - gaps[0]) < 2), JSON.stringify(gaps));
            if (width === 390) await page.screenshot({ path: path.join(output, 'decay-layout-390.png') });
            const helpButton = dialog.locator('.memory-decay-help-open');
            assert.equal(await helpButton.count(), 1, 'decay panel has one help entry');
            assert.equal(await dialog.locator('.mono-memory-body > .feature-help').count(), 0, 'instructions leave the settings body');
            const helpBox = await helpButton.boundingBox();
            assert.ok(helpBox.x > geometry.card.x + geometry.card.width / 2, 'help is on the right of the header');
            const settingsBeforeHelp = await dialog.locator('#memory-decay-preset').inputValue();
            await helpButton.click();
            const guide = page.locator('.memory-decay-help-dialog');
            await stableUI(page, '.memory-decay-help-dialog .feature-dialog-card');
            assert.match(await guide.innerText(), /只调整向量记忆的排序权重/);
            assert.match(await guide.innerText(), /收藏与永久锁记忆不参与淡化/);
            assert.match(await guide.innerText(), /实际进入提示内容且回复成功，才更新召回时间与次数/);
            if (width === 390) await page.screenshot({ path: path.join(output, 'decay-help-390.png') });
            if (width === 320) await guide.getByRole('button', { name: '关闭', exact: true }).click();
            else await page.keyboard.press('Escape');
            await guide.waitFor({ state: 'detached' });
            assert.equal(await helpButton.evaluate(node => node === document.activeElement), true, 'closing help restores focus');
            assert.equal(await dialog.locator('#memory-decay-preset').inputValue(), settingsBeforeHelp, 'reading help preserves unsaved settings');
            await dialog.locator('summary').click();
            await assertContained(page, '.memory-decay-grid input', '.feature-dialog-card');
            await page.screenshot({ path: path.join(output, `decay-${width}.png`) });
            await dialog.locator('[data-action=cancel]').click();
        }
        await page.setViewportSize({ width: 390, height: 844 });
        await page.evaluate(() => openMemoryDecaySettings());
        await page.locator('#memory-decay-enabled').check();
        await page.locator('#memory-decay-preset').selectOption('fast');
        await page.locator('.memory-decay-overlay [data-action=save]').click();
        await page.locator('.memory-decay-overlay').waitFor({ state: 'detached' });
        assert.equal(await page.evaluate(() => db.characters[0].autoMemorySettings.memoryDecayPreset), 'fast');

        const theme = process.env.UVU_COMPOSER_THEME ? fs.readFileSync(process.env.UVU_COMPOSER_THEME, 'utf8') : '';
        await page.evaluate(css => {
            updateCustomBubbleStyle('ui', css, true);
            const chat = db.characters[0];
            for (const role of ['user', 'assistant']) {
                const message = { id: `music-${role}`, role, timestamp: Date.now(), music: { version: 1,
                    track: { id: 'fixture', provider: 'local', title: '一起听见的歌', artists: ['测试歌手'], album: '', cover: '', duration: 180 },
                    invitation: { id: `invite-${role}`, status: 'pending', createdAt: Date.now(), expiresAt: Date.now() + 1800000,
                        chatId: chat.id, archiveId: chat.activeArchiveId } } };
                document.getElementById('message-area').append(UvUMusicChat.createElement(message, chat));
            }
        }, theme);
        // Reproduce dark bubble themes leaking white text/fill into the fixed white music card.
        await page.addStyleTag({ content: '#chat-room-screen .message-bubble strong, #chat-room-screen .message-bubble span { color: #fff !important; -webkit-text-fill-color: #fff !important; }' });
        const colors = await page.locator('.uvu-music-card :is(.uvu-music-title,.uvu-music-artist,.uvu-music-timing span,.uvu-music-status-label)').evaluateAll(nodes => nodes.map(node => {
            const style = getComputedStyle(node);
            return { color: style.color, fill: style.webkitTextFillColor, text: node.textContent };
        }));
        assert.ok(colors.length >= 10);
        for (const color of colors) {
            assert.match(color.color, /^rgb\((32, 33, 36|104, 113, 109)\)$/);
            assert.equal(color.fill, color.color);
            assert.ok(color.text.trim());
        }
        await page.screenshot({ path: path.join(output, 'music-theme.png') });
        await page.evaluate(() => switchScreen('home-screen'));
        await page.locator('[data-id=app-otome] .app-icon').click();
        const screen = page.locator('#uvu-otome-screen');
        for (const [width, height] of [[320, 740], [360, 800], [390, 844], [844, 390]]) {
            await page.setViewportSize({ width, height });
            await screen.locator('.uvu-otome-quick-actions summary').click();
            const boxes = await screen.locator('.uvu-otome-quick-grid > button').evaluateAll(nodes => nodes.map(node => {
                const { width, height } = node.getBoundingClientRect(); return { width, height };
            }));
            assert.equal(boxes.length, 5);
            for (const box of boxes.slice(0, 4)) {
                assert.ok(Math.abs(box.width - boxes[0].width) < 1);
                assert.ok(Math.abs(box.height - boxes[0].height) < 1);
            }
            await page.screenshot({ path: path.join(output, `quick-${width}.png`) });
            await screen.getByRole('button', { name: '打开作品 雨停以后', exact: true }).click();
            await screen.getByRole('button', { name: 'CG 与结局', exact: true }).click();
            await screen.locator('.uvu-otome-gallery-image').first().waitFor();
            for (const tab of ['CG', '结局']) {
                await screen.getByRole('button', { name: tab, exact: true }).click();
                await screen.locator('.uvu-otome-gallery-image').first().waitFor();
                await assertContained(page, '.uvu-otome-gallery-image,.uvu-otome-gallery-card', '.uvu-otome-gallery-grid');
                assert.equal(await screen.locator('.uvu-otome-gallery').evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
            }
            await page.screenshot({ path: path.join(output, `gallery-${width}.png`) });
            await screen.getByRole('button', { name: '返回', exact: true }).click();
            await screen.getByRole('button', { name: '返回书架', exact: true }).click();
        }
        await page.evaluate(() => UvUOtomeStorage.unlock('demo-rain', 'cgs', 'station-first-meeting'));
        await screen.getByRole('button', { name: '打开作品 雨停以后', exact: true }).click();
        await screen.getByRole('button', { name: 'CG 与结局', exact: true }).click();
        await screen.getByRole('button', { name: 'CG', exact: true }).click();
        await screen.getByRole('button', { name: /查看CG/ }).click();
        await assertContained(page, '.uvu-otome-gallery-large', '.uvu-otome-sheet');
        await screen.getByRole('button', { name: '返回图鉴', exact: true }).click();
        await screen.getByRole('button', { name: '返回', exact: true }).click();
        await screen.getByRole('button', { name: '开始新故事', exact: true }).click();
        for (const [width, height] of [[320, 740], [390, 844], [844, 390]]) {
            await page.setViewportSize({ width, height });
            await screen.getByRole('button', { name: '播放设置', exact: true }).click();
            const settings = screen.getByRole('dialog', { name: '播放设置', exact: true });
            await assertContained(page, '.uvu-otome-sheet input', '.uvu-otome-sheet');
            const audioButtons = await settings.locator('.uvu-otome-playback-audio-actions button').evaluateAll(nodes => nodes.map(node => {
                const box = node.getBoundingClientRect();
                return { width: box.width, height: box.height, text: node.innerText.trim() };
            }));
            assert.equal(audioButtons.length, 3);
            assert.ok(audioButtons.every(button => button.width >= 120), 'audio action labels have enough horizontal room');
            assert.ok(audioButtons.every(button => button.height <= 56), 'audio action labels do not stack vertically');
            await settings.getByRole('slider').first().fill('35');
            assert.match(await settings.innerText(), /35 ms/);
            await page.screenshot({ path: path.join(output, `playback-${width}.png`) });
            await settings.getByRole('button', { name: '返回剧情', exact: true }).click();
        }
        await screen.getByRole('button', { name: '退出游玩', exact: true }).click();
        await screen.getByRole('button', { name: '返回书架', exact: true }).click();
        await page.setViewportSize({ width: 360, height: 800 });
        await screen.locator('.uvu-otome-quick-actions summary').click();
        await screen.getByRole('button', { name: '创作者工坊', exact: true }).click();
        await screen.locator('.uvu-otome-field').first().waitFor();
        await screen.locator('.uvu-otome-field').first().fill('界面兼容测试作品');
        for (const [width, height] of [[320, 740], [360, 800], [390, 844], [844, 390]]) {
            await page.setViewportSize({ width, height });
            for (const step of ['1 设定', '2 骨架', '3 扩写', '4 校验']) {
                await screen.getByRole('button', { name: step, exact: true }).click();
                await assertContained(page, '.uvu-otome-field', '.uvu-otome-root');
            }
            await screen.getByRole('button', { name: '1 设定', exact: true }).click();
            await page.screenshot({ path: path.join(output, `workshop-${width}.png`) });
        }
        assert.deepEqual(errors, []);
        console.log('PASS full-app decay layout/save, music text under dark theme, uniform quick actions, gallery and workshop at mobile/short viewports');
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
