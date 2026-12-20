const assert = require('node:assert/strict');
const path = require('node:path');
const { fullApp, root, stableUI } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    try {
        const { page, errors } = await app.page({ viewport: { width: 390, height: 844 }, hasTouch: true });
        page.setDefaultTimeout(10000);
        await page.evaluate(() => { showPanel('function'); showPanel('none'); const style = document.createElement('style'); style.textContent = '#global-rescue-panel { display: none !important; }'; document.head.append(style); });
        await page.evaluate(async () => {
            const avatar = (color) => { const canvas = document.createElement('canvas'); canvas.width = canvas.height = 12; const context = canvas.getContext('2d'); context.fillStyle = color; context.fillRect(0, 0, 12, 12); return canvas.toDataURL('image/png'); };
            const chat = { id: 'couple-app-char', realName: '阿青', remarkName: '阿青', myName: '小鱼', myRemarkName: '小鱼', avatar: avatar('#cc6677'), myAvatar: avatar('#6688aa'), persona: '温柔、细心。', myPersona: '', history: [], memoryJournals: [], maxMemory: 20, worldBookIds: [], activeArchiveId: 'archive-one' };
            db.characters = [chat]; db.groups = []; db.worldBooks = []; db.backupReminderSettings = { enabled: false };
            await saveData(); await openChatRoom(chat.id, 'private');
            window.GuideSystem?.cleanup();
        });
        await page.locator('#toggle-expansion-btn').click();
        await page.locator('#chat-expansion-panel.visible').waitFor();
        await page.evaluate(() => window.GuideSystem?.cleanup());
        const entry = page.locator('#couple-space-action');
        await entry.waitFor({ state: 'visible' });
        const entryOrder = await page.evaluate(() => {
            const pat = document.querySelector('#pat-pat-action'), couple = document.querySelector('#couple-space-action');
            const dots = document.querySelectorAll('.function-pagination .dot');
            const style = getComputedStyle(couple);
            return { sameRow: pat?.parentElement === couple?.parentElement, patIndex: [...pat.parentElement.children].indexOf(pat), coupleIndex: [...couple.parentElement.children].indexOf(couple), pageCount: dots.length, pageIndex: [...document.querySelectorAll('.function-slide')].indexOf(couple.closest('.function-slide')), borderStyle: style.borderStyle, borderWidth: style.borderWidth, backgroundColor: style.backgroundColor };
        });
        assert.equal(entryOrder.sameRow, true);
        assert.equal(entryOrder.coupleIndex, entryOrder.patIndex + 1);
        assert.equal(entryOrder.pageCount, 3);
        assert.equal(entryOrder.pageIndex, 2);
        assert.equal(entryOrder.borderStyle, 'none');
        const tiles = await page.locator('#pat-pat-action, #couple-space-action').evaluateAll(items => items.map(item => {
            const icon = getComputedStyle(item.querySelector('.expansion-item-icon'));
            return { frame: getComputedStyle(item).borderStyle, fill: icon.backgroundColor, shadow: icon.boxShadow, width: icon.width, radius: icon.borderRadius };
        }));
        assert.equal(tiles.length, 2);
        assert.equal(tiles[0].frame, 'none');
        assert.notEqual(tiles[0].fill, 'rgba(0, 0, 0, 0)');
        assert.deepEqual(tiles[0], tiles[1], 'pat-pat uses the same icon tile as its neighbor');
        await entry.evaluate(el => {
            const wrapper = el.closest('.function-swiper-wrapper');
            wrapper.style.scrollBehavior = 'auto';
            wrapper.scrollLeft = wrapper.clientWidth * 2;
        });
        await stableUI(page, '#couple-space-action');
        assert.equal(await page.locator('.function-swiper-wrapper').evaluate(el => Math.round(el.scrollLeft / el.clientWidth)), 2);
        await page.screenshot({ path: path.join(root, 'outputs/couple-space-entry-local.png') });
        await entry.click();
        await stableUI(page, '#uvu-couple-space-root .cs-panel');
        await page.locator('[data-cs-form="setup"] input[name="startDate"]').fill(await page.evaluate(() => UvUCoupleSpaceStorage.localDay()));
        await page.locator('[data-cs-form="setup"] button[type="submit"]').click();
        await stableUI(page, '.cs-panel');
        const panel = await page.locator('.cs-panel').evaluate(el => {
            const box = el.getBoundingClientRect();
            return { width: box.width, height: box.height, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, background: getComputedStyle(el).backgroundColor };
        });
        assert.equal(panel.scrollWidth, panel.clientWidth);
        assert(panel.width <= 390 && panel.height <= 844);
        const originalAvatars = await page.evaluate(() => ({ user: db.characters[0].myAvatar, character: db.characters[0].avatar }));
        assert.ok(originalAvatars.user && originalAvatars.character, `chat avatar test fixtures must be present: ${JSON.stringify(originalAvatars)}`);
        assert.equal(await page.locator('.cs-reel-avatar.user img').getAttribute('src'), originalAvatars.user);
        assert.equal(await page.locator('.cs-reel-avatar.character img').getAttribute('src'), originalAvatars.character);
        await page.screenshot({ path: path.join(root, 'outputs/couple-space-home-images-local.png') });
        const testImage = await page.evaluate(async () => {
            const canvas = document.createElement('canvas'); canvas.width = canvas.height = 16;
            const context = canvas.getContext('2d'); context.fillStyle = '#aaccdd'; context.fillRect(0, 0, 16, 16);
            const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
            return Array.from(new Uint8Array(await blob.arrayBuffer()));
        });
        let chooserPromise = page.waitForEvent('filechooser');
        await page.locator('[data-cs-avatar-change="user"]').click();
        let chooser = await chooserPromise;
        await chooser.setFiles({ name: 'custom-avatar.png', mimeType: 'image/png', buffer: Buffer.from(testImage) });
        await page.locator('[data-cs-avatar-reset="user"]').waitFor();
        assert.match(await page.locator('.cs-reel-avatar.user img').getAttribute('src'), /^data:image\/(?:png|webp);base64,/);
        await page.locator('[data-cs-avatar-reset="user"]').evaluate(element => element.click());
        await page.waitForFunction(expected => document.querySelector('.cs-reel-avatar.user img')?.getAttribute('src') === expected, originalAvatars.user);
        assert.equal(await page.locator('.cs-reel-avatar.user img').getAttribute('src'), originalAvatars.user);
        await page.waitForTimeout(1500);
        chooserPromise = page.waitForEvent('filechooser');
        await page.locator('[data-cs-background-change]').evaluate(element => element.click());
        const backgroundChooser = await chooserPromise;
        await backgroundChooser.setFiles({ name: 'tape-background.png', mimeType: 'image/png', buffer: Buffer.from(testImage) });
        await page.locator('.cs-background-reset').waitFor();
        assert.equal(await page.locator('.cs-tape-background-image').evaluate(element => getComputedStyle(element).objectFit), 'cover');
        await page.screenshot({ path: path.join(root, 'outputs/couple-space-custom-background-local.png') });
        await page.locator('[data-cs-background-reset]').evaluate(element => element.click());
        await page.waitForFunction(() => !document.querySelector('.cs-tape-label.has-custom-background'));
        assert.equal(await page.locator('.cs-tape-label.has-custom-background').count(), 0);
        const imageState = await page.evaluate(async () => {
            const rows = await UvUCoupleSpaceStorage.open().then(database => database.spaces.toArray());
            const space = rows.find(row => row.status === 'active') || rows[0];
            return { userOverride: space.userAvatarOverride || '', charOverride: space.characterAvatarOverride || '', tapeBackground: space.tapeBackground || '', chatAvatarUnchanged: db.characters[0].myAvatar };
        });
        assert.equal(imageState.userOverride, '');
        assert.equal(imageState.charOverride, '');
        assert.equal(imageState.tapeBackground, '');
        assert.equal(imageState.chatAvatarUnchanged, originalAvatars.user);
        await page.screenshot({ path: path.join(root, 'outputs/couple-space-home-local.png') });
        await page.setViewportSize({ width: 320, height: 740 });
        await stableUI(page, '.cs-panel');
        const narrow = await page.locator('.cs-panel').evaluate(el => ({ width: el.getBoundingClientRect().width, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
        assert(narrow.width <= 320 && narrow.scrollWidth === narrow.clientWidth);

        await page.locator('[data-cs-action="checkin"]').click();
        await page.locator('[data-cs-action="checkin"]:disabled').waitFor();
        await page.locator('[data-cs-view="tree"]').click();
        const tree = page.locator('.cs-tree-model');
        await tree.waitFor();
        const frame = () => tree.evaluate(canvas => canvas.toDataURL());
        const firstFrame = await frame();
        assert(await tree.evaluate(canvas => canvas.getContext('2d').getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data[3] > 0), 'the model is visible');
        await page.locator('.cs-panel').screenshot({ path: path.join(root, 'outputs/couple-space-tree-320.png') });
        const { x, y, width, height } = await tree.boundingBox();
        const touch = await page.context().newCDPSession(page);
        const touchPoint = { x: x + width / 2, y: y + height / 2 };
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touchPoint] });
        for (const dx of [10, 30, 60, 90]) {
            await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...touchPoint, x: touchPoint.x + dx }] });
        }
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        const draggedFrame = await frame();
        assert.notEqual(draggedFrame, firstFrame, 'a horizontal touch drag changes the rendered angle');
        await tree.press('ArrowLeft');
        const rotatedFrame = await frame();
        assert.notEqual(rotatedFrame, draggedFrame, 'the focused tree can be turned with the keyboard');
        await tree.tap();
        const tappedFrame = await frame();
        assert.notEqual(tappedFrame, rotatedFrame, 'a single tap rotates the tree without dragging');
        await page.locator('[data-cs-action="water-tree"]').click();
        await page.getByText('小鱼 给爱情树浇了水').waitFor();
        assert.equal(await frame(), tappedFrame, 'watering redraws the page without resetting the angle');
        await page.setViewportSize({ width: 390, height: 844 });
        await page.locator('.cs-panel').screenshot({ path: path.join(root, 'outputs/couple-space-tree-390.png') });
        const backup = await page.evaluate(async () => {
            const source = db.characters[0];
            const active = await UvUCoupleSpaceStorage.getSpace(source.id, source.activeArchiveId);
            db.characters.push({ id: 'other-couple-char', realName: '阿白', remarkName: '阿白',
                activeArchiveId: 'archive-two', history: [], memoryJournals: [], avatar: source.avatar, worldBookIds: [] });
            await saveData();
            const data = await UvUCoupleSpaceStorage.exportSpace(active.id);
            const originalText = File.prototype.text;
            const originalToast = window.showToast;
            window.auditSpaceMessages = [];
            window.showToast = message => {
                window.auditSpaceMessages.push(message);
                return originalToast(message);
            };
            File.prototype.text = function () {
                if (this.name !== 'pending-space.json') return originalText.call(this);
                return new Promise(resolve => { window.resumeFixtureSpaceRead = () => originalText.call(this).then(resolve); });
            };
            return { data, activeId: active.id };
        });
        await page.evaluate(() => UvUCoupleSpace.open());
        await page.locator('[data-cs-more]').first().click();
        const pendingChooser = page.waitForEvent('filechooser');
        await page.getByRole('menuitem', { name: '导入空间备份' }).click();
        await (await pendingChooser).setFiles({
            name: 'pending-space.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup.data))
        });
        await page.waitForFunction(() => typeof window.resumeFixtureSpaceRead === 'function');
        await page.evaluate(async () => {
            UvUCoupleSpace.close();
            await openChatRoom('other-couple-char', 'private');
            await UvUCoupleSpace.open();
            if (currentChatId !== 'other-couple-char') throw new Error('test did not switch chats');
            await window.resumeFixtureSpaceRead();
        });
        await page.waitForFunction(() => window.auditSpaceMessages.some(message =>
            typeof message === 'string' && message.includes('请重新选择备份')));
        const ownership = await page.evaluate(async () => {
            const rows = await UvUCoupleSpaceStorage.open().then(database => database.spaces.toArray());
            return rows.map(space => ({ id: space.id, status: space.status }));
        });
        assert.deepEqual(ownership, [{ id: backup.activeId, status: 'active' }]);
        console.log('PASS F-185 changing characters during backup read preserves both targets');
        assert.deepEqual(errors, []);
        console.log(JSON.stringify({ ok: true, entryAdjacentToPatPat: true, panel, narrow, imageInteractions: ['chat avatars shown by default', 'space avatar replacement and reset', 'tape background replacement and reset', 'chat avatar fields unchanged'], errors }, null, 2));
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
