'use strict';

const assert = require('node:assert/strict');
const { fullApp, stableUI } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    try {
        const { page, errors } = await app.page({ viewport: { width: 360, height: 780 } });
        await page.evaluate(() => switchScreen('api-settings-screen'));
        await stableUI(page, '#visual-reference-album-panel');
        const defaultHint = page.getByText('默认相册只用于', { exact: false });
        await defaultHint.waitFor();
        assert.equal(await defaultHint.evaluate(el => el.scrollWidth <= el.clientWidth), true);
        await page.evaluate(() => {
            db.myPersonaPresets = [{ id: 'persona-one' }, { id: 'persona-two' }];
            currentPersonaIndex = 1;
            setAsActivePersona();
        });
        await defaultHint.waitFor({ state: 'hidden' });
        await page.evaluate(() => {
            currentPersonaIndex = 0;
            setAsActivePersona();
        });

        assert.equal(await page.evaluate(() => Boolean(dexieDB.visualReferenceAlbum)), true, 'Dexie v14 exposes the independent reference album table');
        assert.equal(await page.evaluate(() => UvUVisualReferenceAlbum.enabled()), false, 'the reference album starts disabled');
        assert.equal(await page.evaluate(async () => await UvUVisualReferenceAlbum.prepare(
            { id: 'char-one' }, { role: 'user', content: '今天吃什么' }
        )), null, 'ordinary chat does not prepare reference content');

        const imageBytes = await page.evaluate(async () => {
            const canvas = document.createElement('canvas');
            canvas.width = 32;
            canvas.height = 32;
            const context = canvas.getContext('2d');
            context.fillStyle = '#8aa';
            context.fillRect(0, 0, 32, 32);
            const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
            return [...new Uint8Array(await blob.arrayBuffer())];
        });

        await page.locator('#visual-reference-file').setInputFiles({
            name: 'reference.png',
            mimeType: 'image/png',
            buffer: Buffer.from(imageBytes)
        });
        await page.locator('[data-reference-tag][value="发型"]').check();
        await page.locator('#visual-reference-note').fill('深色短发');
        page.removeAllListeners('dialog');
        page.on('dialog', dialog => dialog.accept());
        await page.locator('label[aria-label="开启用户参考相册"]').click();
        await page.waitForFunction(() => db.apiSettings.visualReferenceAlbumEnabled === true);
        await page.locator('#visual-reference-save').click();
        await page.locator('.visual-reference-row').waitFor();
        assert.equal(await page.locator('.visual-reference-row').count(), 1, 'one uploaded reference is visible');
        assert.equal(await page.evaluate(async () => (await dexieDB.visualReferenceAlbum.toArray())[0].ownerKey), 'persona:persona-one');
        const row = page.locator('.visual-reference-row').first();
        await page.evaluate(() => {
            const toggle = document.querySelector('.visual-reference-enabled-row input');
            toggle.checked = false;
            toggle.dispatchEvent(new Event('change', { bubbles: true }));
        });
        await page.waitForFunction(async () => (await dexieDB.visualReferenceAlbum.toArray())[0]?.enabled === false);
        assert.equal(await page.evaluate(async () => UvUVisualReferenceAlbum.prepare(
            { id: 'char-one' }, { role: 'user', content: '我的发型适合吗' }
        )), null, 'disabled photos are excluded from topic matching');
        await page.evaluate(() => {
            const toggle = document.querySelector('.visual-reference-enabled-row input');
            toggle.checked = true;
            toggle.dispatchEvent(new Event('change', { bubbles: true }));
        });
        await page.waitForFunction(async () => (await dexieDB.visualReferenceAlbum.toArray())[0]?.enabled === true);
        await row.getByRole('button', { name: '编辑' }).click();
        const editor = page.locator('.visual-reference-editor');
        await editor.locator('[aria-label="编辑标签"]').fill('正面照，发型');
        await editor.locator('[aria-label="编辑备注"]').fill('更新后的短发备注');
        await editor.evaluate(form => form.requestSubmit());
        await page.waitForFunction(async () => (await dexieDB.visualReferenceAlbum.toArray())[0]?.note === '更新后的短发备注');

        for (const width of [360, 1440]) {
            await page.setViewportSize({ width, height: 840 });
            const panel = page.locator('#visual-reference-album-panel');
            const dimensions = await panel.evaluate(element => ({ scrollWidth: element.scrollWidth, clientWidth: element.clientWidth, rect: element.getBoundingClientRect().toJSON() }));
            assert.equal(dimensions.scrollWidth <= dimensions.clientWidth + 4, true, `reference panel has no material horizontal overflow at ${width}px ${JSON.stringify(dimensions)}`);
        }

        await page.evaluate(() => {
            db.myPersonaPresets = [{ id: 'persona-one' }, { id: 'persona-two' }];
            currentPersonaIndex = 1;
            setAsActivePersona();
        });
        await page.locator('.visual-reference-empty').waitFor();
        assert.equal(await page.evaluate(() => db.activePersonaId), 'persona-two', 'activating another persona refreshes the album list');

        await page.evaluate(() => {
            currentPersonaIndex = 0;
            setAsActivePersona();
        });
        await page.locator('.visual-reference-row').waitFor();

        const prepared = await page.evaluate(async () => {
            Object.assign(db.myPersonaPresets.find(preset => preset.id === 'persona-one'), { name: '一号', persona: '一号设定', avatar: 'one.png' });
            const value = await UvUVisualReferenceAlbum.prepare(
                { id: 'char-one', myName: '一号', myPersona: '一号设定', myAvatar: 'one.png' }, { role: 'user', content: '我的发型适合吗' }
            );
            const body = { messages: [
                { role: 'system', content: 'base prompt' },
                { role: 'user', content: '我的发型适合吗' }
            ] };
            const textOnly = await UvUVisualReferenceAlbum.apply(body, 'newapi', value);
            Object.assign(db.apiSettings, { provider: 'newapi', url: 'https://fixture.invalid/v1', model: 'fixture-vision', visualReferenceImageModelEnabled: true });
            db.apiSettings.visualImageModelApproval = UvUVisualMemoryContext.modelIdentity();
            const applied = await UvUVisualReferenceAlbum.apply(body, 'newapi', value);
            const notSelf = await UvUVisualReferenceAlbum.prepare(value.chat, '她短发合适吗 ？');
            return {
                thirdPersonExcluded: notSelf === null,
                selectedRefId: value?.record?.refId || null,
                textOnlyAttached: textOnly.attached,
                attached: applied.attached,
                imageCount: Array.isArray(applied.requestBody.messages[1].content)
                    ? applied.requestBody.messages[1].content.filter(part => part.type === 'image_url').length
                    : 0,
                historyContent: body.messages[1].content
            };
        });
        assert.equal(prepared.textOnlyAttached, false, 'models without the image option receive text metadata only');
        assert.equal(prepared.attached, true);
        assert.equal(prepared.thirdPersonExcluded, true);
        assert.equal(prepared.imageCount, 1, 'a matching appearance topic attaches at most one image');
        assert.equal(prepared.historyContent, '我的发型适合吗', 'reference data stays out of chat history');

        const backupStates = await page.evaluate(async () => {
            const metadata = await UvUVisualMemory.exportBackup(false);
            const complete = await UvUVisualMemory.exportBackup(true);
            const item = metadata.referenceAlbum.items[0];
            const fullItem = complete.referenceAlbum.items[0];
            const originalBeforeLegacyImport = await dexieDB.visualReferenceAlbum.count();
            const legacy = { ...metadata };
            delete legacy.referenceAlbum;
            await UvUVisualMemory.importBackup(legacy);
            return {
                metadataOmitsOriginal: item.originalData === undefined && item.thumbnailData === undefined,
                fullIncludesOriginal: typeof fullItem.originalData === 'string' && typeof fullItem.thumbnailData === 'string',
                oldBackupPreservesAlbum: await dexieDB.visualReferenceAlbum.count() === originalBeforeLegacyImport
            };
        });
        assert.deepEqual(backupStates, {
            metadataOmitsOriginal: true,
            fullIncludesOriginal: true,
            oldBackupPreservesAlbum: true
        });

        await page.locator('.visual-reference-delete').evaluate(button => button.click());
        await page.locator('.visual-reference-empty').waitFor();
        assert.equal(await page.evaluate(() => dexieDB.visualReferenceAlbum.count()), 0, 'deleting a photo removes its local record');
        const personaDeleteRefreshObserved = await page.evaluate(async () => {
            db.myPersonaPresets = [{ id: 'persona-one' }, { id: 'persona-two' }];
            db.activePersonaId = 'persona-one';
            currentPersonaIndex = 0;
            for (const [id, label] of [['persona-one', '遗留照片'], ['persona-two', '仍在使用']]) {
                const blob = new Blob([id], { type: 'image/png' });
                await dexieDB.visualReferenceAlbum.put({
                    refId: label, ownerKey: 'persona:' + id, tags: [label], originalBlob: blob, thumbnail: blob,
                    mime: 'image/png', sha256: 'b'.repeat(64), createdAt: Date.now()
                });
            }
            let observed = false;
            const originalDispatch = globalThis.dispatchEvent.bind(globalThis);
            globalThis.dispatchEvent = event => {
                if (event.type === 'uvu:active-persona-changed') observed = true;
                return originalDispatch(event);
            };
            const originalConfirm = window.confirm;
            window.confirm = () => true;
            await deleteCurrentPersona();
            window.confirm = originalConfirm;
            return observed;
        });
        assert.equal(personaDeleteRefreshObserved, true, 'deleting the active persona refreshes the album list');
        const deleted = page.getByText('已删除人设保留的照片（1）', { exact: true });
        await deleted.evaluate(summary => summary.click());
        await page.getByText('遗留照片', { exact: true }).waitFor();
        const checked = await page.evaluate(async () => {
            const items = (await UvUVisualMemory.exportBackup(true)).referenceAlbum.items;
            return { ids: items.map(item => item.refId), originals: await dexieDB.visualReferenceAlbum.count() };
        });
        assert.deepEqual(checked, { ids: ['仍在使用'], originals: 2 });
        assert.deepEqual(errors, []);
        console.log('PASS F-43 deleted persona photos stay locally manageable and stay out of classified backup');
        console.log('PASS visual reference album IndexedDB, persona isolation, UI, single-image request adapter and backup states');
    } finally {
        await app.close();
    }
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
