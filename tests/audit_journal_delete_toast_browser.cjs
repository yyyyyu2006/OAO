'use strict';
const assert = require('node:assert/strict');
const { fullApp, stableUI } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    try {
        const { page, errors } = await app.page({ viewport: { width: 360, height: 780 }, hasTouch: false });
        await page.evaluate(async () => {
            document.addEventListener('pointerdown', () => { globalRescueClickCount = 0; globalRescueLastClickTime = 0; }, true);
            const journal = id => ({ id, title: '测试日记 ' + id, content: '测试正文', range: { start: 1, end: 1 }, createdAt: Date.now() });
            const chat = { id: 'journal-delete-fixture', realName: '测试角色', myName: '我',
                worldBookIds: [], history: [{ id: 'm1', role: 'user', content: '合成消息', timestamp: Date.now() }],
                memoryJournals: ['one', 'two', 'shared-id'].map(journal) };
            db.characters = [chat];
            ensureAllChatArchives();
            chat.archives.push({ id: 'other', name: '另一个存档', createdAt: Date.now(), updatedAt: Date.now(),
                data: { ...captureArchiveData(chat), memoryJournals: [journal('shared-id')] } });
            await saveData();
            window.confirm = () => true;
            openChatRoom(chat.id, 'private');
            showPanel('none');
            renderJournalList();
            switchScreen('memory-journal-screen');
        });
        const row = id => page.locator('.journal-card[data-id="' + id + '"]');
        const deletion = id => row(id).locator('.delete-journal-btn').click();
        const holdsNextWrite = () => page.evaluate(() => {
            const original = dexieDB.transaction;
            window.releaseWrite = null;
            dexieDB.transaction = function (...args) {
                if (args[0] !== 'rw' || args[1] !== dexieDB.characters) return original.apply(this, args);
                this.transaction = original;
                return new Promise((resolve, reject) => {
                    window.releaseWrite = fail => fail ? reject(Error('simulated quota failure')) : resolve(original.apply(this, args));
                });
            };
        });
        const waitForWrite = () => page.waitForFunction(() => typeof releaseWrite === 'function');
        const stored = () => page.evaluate(async () => {
            const chat = await dexieDB.characters.get('journal-delete-fixture');
            return chat.memoryJournals.map(journal => journal.id);
        });

        await holdsNextWrite();
        await deletion('one');
        await waitForWrite();
        assert.deepEqual(await stored(), ['one', 'two', 'shared-id']);
        await page.evaluate(() => releaseWrite(true));
        await page.waitForFunction(() => document.querySelector('#toast-notification.show')?.textContent.includes('日记未删除'));
        assert.equal(await row('one').count(), 1);
        await deletion('one');
        await row('one').waitFor({ state: 'detached' });
        assert.deepEqual(await stored(), ['two', 'shared-id']);

        await page.locator('#journal-manage-btn').click();
        await row('two').locator('.journal-card-title').click();
        await row('shared-id').locator('.journal-card-title').click();
        await holdsNextWrite();
        await page.locator('#journal-batch-delete-btn').click();
        await waitForWrite();
        await page.evaluate(() => { window.pendingSwitch = switchChatArchive('other'); });
        await page.waitForFunction(() => getCurrentChatEntity()?.activeArchiveId === 'other');
        await page.evaluate(async () => { releaseWrite(false); await pendingSwitch; });
        assert.deepEqual(await stored(), ['shared-id'], 'a journal with the same ID in the other archive must be preserved');
        assert.deepEqual(await page.evaluate(async () => {
            const chat = await dexieDB.characters.get('journal-delete-fixture');
            return chat.archives.find(archive => archive.id !== 'other').data.memoryJournals.map(journal => journal.id);
        }), []);
        await page.evaluate(() => { renderJournalList(); switchScreen('memory-journal-screen'); });
        assert.equal(await row('shared-id').count(), 1);
        assert.equal(await page.locator('#journal-manage-btn').isVisible(), true);

        await page.evaluate(() => { switchScreen('chat-room-screen'); openMemoryLibrary(); });
        await stableUI(page, '.memory-library');
        await page.evaluate(() => showToast('记忆面板提示测试'));
        await stableUI(page, '#toast-notification');
        const stack = await page.evaluate(() => {
            const toast = document.getElementById('toast-notification');
            const { left, top, width, height } = toast.getBoundingClientRect();
            const x = left + width / 2, y = top + height / 2;
            const pointerEvents = getComputedStyle(toast).pointerEvents;
            const through = !document.elementFromPoint(x, y)?.closest('#toast-notification');
            toast.style.pointerEvents = 'auto';
            const order = document.elementsFromPoint(x, y);
            toast.style.removeProperty('pointer-events');
            const overlay = order.findIndex(element => element.classList.contains('memory-library'));
            return { pointerEvents, through, above: overlay !== -1 && order.indexOf(toast) !== -1 && order.indexOf(toast) < overlay };
        });
        assert.deepEqual(stack, { pointerEvents: 'none', through: true, above: true });
        await page.locator('.memory-library [data-action="close"]').click();
        assert.equal(await page.locator('.phone-screen > #toast-notification').count(), 1);
        assert.deepEqual(errors, []);
        console.log('PASS Chromium 360px: failed journal delete preserves storage and UI, retry commits, batch deletion stays in the original archive, and simple toast renders above memory management with click-through.');
    } finally {
        await app.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
