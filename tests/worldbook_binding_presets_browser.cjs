'use strict';

const assert = require('node:assert/strict');
const { fullApp, stableUI } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    try {
        const { page, errors } = await app.page({ viewport: { width: 360, height: 800 } });
        await page.evaluate(async () => {
            const chat = (id, name, worldBookIds) => ({
                id, realName: name, remarkName: name, myName: '我', myPersona: '测试人设',
                maxMemory: 20, avatar: '', history: [], memoryJournals: [], worldBookIds
            });
            db.characters = [
                chat('source-char', '沈砚', ['late-book', 'early-book']),
                chat('target-char', '林晴', ['other-book'])
            ];
            db.worldBooks = [
                { id: 'early-book', name: '第二条：同深度时保留原有关联顺序', type: 'entry', position: 'before', depth: 100, content: '甲乙' },
                { id: 'late-book', name: '第一条：这是一个很长的世界书名称，用来检查窄屏的编辑和解绑入口', type: 'entry', position: 'before', depth: 100, content: '丙丁' },
                { id: 'other-book', name: '原有绑定', type: 'entry', position: 'after', depth: 100, content: '原有正文' }
            ];
            const [source, target] = db.characters;
            ensureAllChatArchives();
            target.archives.push({ ...structuredClone(target.archives[0]), id: 'other-archive', name: '备用存档' });
            await saveData();
            openChatRoom(source.id, 'private');
            document.querySelector('#chat-settings-btn').click();
        });

        const settings = page.locator('#chat-settings-screen');
        const bindings = settings.locator('#private-worldbook-bindings');
        const presets = bindings.locator('#worldbook-presets-panel');
        const status = presets.locator('[role=status]');
        const presetToggle = bindings.getByRole('button', { name: '预设', exact: true });
        const picker = presets.getByRole('combobox', { name: '世界书预设' });
        await presetToggle.click();
        await presets.getByRole('textbox', { name: '预设名称' }).fill('常用剧情设定');
        await presets.getByRole('button', { name: '保存当前绑定' }).click();
        await status.getByText('预设已保存。').waitFor();
        const presetId = await picker.inputValue();
        assert.ok(presetId);
        assert.deepEqual(await page.evaluate(() => db.worldBookBindingPresets[0].worldBookIds), ['late-book', 'early-book']);
        assert.deepEqual(await page.evaluate(async () => (await dexieDB.globalSettings.get('worldBookBindingPresets')).value),
            [{ id: presetId, name: '常用剧情设定', worldBookIds: ['late-book', 'early-book'] }]);

        await bindings.locator('#private-bound-worldbooks-toggle').click();
        await bindings.getByRole('button', { name: /编辑世界书：第一条/ }).click();
        const editor = page.locator('#edit-world-book-screen');
        const estimate = editor.locator('.worldbook-token-estimate');
        await estimate.getByText('绑定对象：沈砚 · 主存档').waitFor();
        assert.match(await estimate.innerText(), /2 条随聊条目合计约 4 Token/);
        await stableUI(page, '#edit-world-book-screen');
        await editor.locator('#world-book-content').click();
        await editor.locator('#world-book-content').fill('已修改的共享条目');
        await estimate.getByText(/2 条随聊条目合计约 10 Token/).waitFor({ timeout: 4000 });
        await editor.getByRole('button', { name: '保存条目' }).click();
        await page.locator('#chat-settings-screen.active').waitFor();
        assert.equal(await page.evaluate(() => db.worldBooks.find(book => book.id === 'late-book').content), '已修改的共享条目');

        await page.evaluate(() => {
            openChatRoom('target-char', 'private');
            document.querySelector('#chat-settings-btn').click();
        });
        await presetToggle.click();
        await presets.getByText('当前绑定：林晴 · 主存档').waitFor();
        await picker.selectOption(presetId);
        await page.evaluate(() => {
            window.presetConfirmations = [];
            window.confirm = message => { presetConfirmations.push(message); return window.confirmPreset === true; };
        });
        await presets.getByRole('button', { name: '套用' }).click();
        assert.deepEqual(await page.evaluate(() => getCurrentChatEntity().worldBookIds), ['other-book']);
        assert.match(await page.evaluate(() => presetConfirmations[0]), /林晴 · 主存档.*替换/);
        await page.evaluate(() => { window.confirmPreset = true; });
        await presets.getByRole('button', { name: '套用' }).click();
        await status.getByText('已套用 2 条。').waitFor();
        assert.deepEqual(await page.evaluate(() => db.characters.map(chat => chat.worldBookIds)), [
            ['late-book', 'early-book'], ['late-book', 'early-book']
        ]);
        assert.deepEqual(await page.evaluate(() => getCurrentChatEntity().archives.find(a => a.id === 'other-archive').data.worldBookIds), ['other-book']);

        const backup = await page.evaluate(async () => {
            const selection = { worldbooks: true };
            const { modules } = await storageBuildRecoveryBackup(selection);
            storageValidateModules(modules);
            const keys = storageBackupImportKeys(selection);
            const old = storagePrepareImport(selection, { worldBooks: modules.worldBooks });
            const current = storagePrepareImport(selection, modules);
            await storageCommitImport(selection, { worldBooks: modules.worldBooks });
            const oldKeptPresets = db.worldBookBindingPresets.length === 1;
            await storageCommitImport(selection, { worldBookBindingPresets: [] });
            const replacementApplied = db.worldBookBindingPresets.length === 0;
            await storageCommitImport(selection, modules);
            const restored = (await dexieDB.globalSettings.get('worldBookBindingPresets')).value;
            let rejected = false;
            try { storageValidateModules({ worldBookBindingPresets: [{ id: 'bad', name: 'bad', worldBookIds: [1] }] }); }
            catch (_) { rejected = true; }
            return { keys, oldHasPresets: Object.hasOwn(old, 'worldBookBindingPresets'), current: current.worldBookBindingPresets,
                oldKeptPresets, replacementApplied, restored, rejected };
        });
        assert.ok(backup.keys.includes('worldBookBindingPresets'));
        assert.equal(backup.oldHasPresets, false);
        assert.equal(backup.current[0].id, presetId);
        assert.equal(backup.oldKeptPresets, true);
        assert.equal(backup.replacementApplied, true);
        assert.deepEqual(backup.restored, backup.current);
        assert.equal(backup.rejected, true);

        await page.evaluate(async () => {
            const chat = getCurrentChatEntity();
            await switchChatArchiveFor(chat, 'private', 'other-archive');
            document.querySelector('#chat-settings-btn').click();
        });
        if (await presets.isVisible()) await presetToggle.click();
        await presetToggle.click();
        await presets.getByText('当前绑定：林晴 · 备用存档').waitFor();
        await page.evaluate(() => { db.worldBooks = db.worldBooks.filter(book => book.id !== 'early-book'); });
        await picker.selectOption(presetId);
        await presets.getByRole('button', { name: '套用' }).click();
        await status.getByText(/已套用 1 条.*跳过 1 条/).waitFor();
        assert.deepEqual(await page.evaluate(() => getCurrentChatEntity().worldBookIds), ['late-book']);
        await presets.getByRole('button', { name: '删除' }).click();
        await status.getByText('预设已删除。').waitFor();
        assert.deepEqual(await page.evaluate(() => getCurrentChatEntity().worldBookIds), ['late-book']);

        await page.evaluate(() => { switchScreen('chat-room-screen'); openMemoryLibrary(); });
        const library = page.locator('.memory-library:not(.memory-decay-overlay)');
        await stableUI(page, '.memory-library');
        const notes = library.locator('.memory-library-continuity');
        await notes.locator(':scope > summary').click();
        await notes.getByRole('button', { name: '新增便签' }).click();
        const submit = notes.getByRole('button', { name: '保存便签' });
        assert.equal(await submit.evaluate(button => getComputedStyle(button).backgroundColor), 'rgb(206, 228, 241)');
        assert.equal(await submit.evaluate(button => getComputedStyle(button).color), 'rgb(24, 24, 24)');
        await library.getByRole('button', { name: '检索', exact: true }).click();
        const visual = library.locator('details').filter({ has: page.getByText('图片记忆诊断', { exact: true }) });
        await visual.locator(':scope > summary').click();
        await visual.getByText('本存档当前分支暂无图片记忆').waitFor();
        const refresh = visual.getByRole('button', { name: '刷新', exact: true });
        assert.equal(await refresh.innerText(), '');
        assert.equal(await refresh.locator('svg').count(), 1);
        for (const width of [360, 375, 390]) {
            await page.setViewportSize({ width, height: 800 });
            const search = await visual.locator('.memory-visual-trial > .draft-search').boundingBox();
            const button = await visual.getByRole('button', { name: '试查图片' }).boundingBox();
            assert.equal(Math.round(button.y - search.y - search.height), 3, width + 'px diagnostic gap');
            assert.equal(Math.round(button.width - search.width), 8, width + 'px search inset');
            const dimensions = await refresh.boundingBox();
            assert.equal(Math.round(dimensions.width), 36);
            assert.equal(Math.round(dimensions.height), 36);
        }
        await refresh.click();
        assert.deepEqual(errors, []);
        console.log('PASS world book presets: persistence, backup, shared editing, archive/character scope, stale references; memory controls at 360/375/390px');
    } finally {
        await app.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
