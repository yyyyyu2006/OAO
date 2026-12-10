const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('./helpers/browser_runtime.cjs').playwright();

(async () => {
    const browser = await chromium.launch({ headless: true, executablePath: require('./helpers/browser_runtime.cjs').browserPath() });
    try {
        const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><main id="memory-journal-screen"><div class="auto-memory-entry"><button>自动总结</button><button>向量记忆</button></div></main>');
        for (const file of ['document_features.css', 'journal.css', 'ui_harmony.css']) {
            await page.addStyleTag({ content: fs.readFileSync(path.join(__dirname, '../css/modules', file), 'utf8') });
        }
        await page.evaluate(() => {
            window.currentChatId = 'c';
            window.currentChatType = 'private';
            window.showToast = () => {};
            window.saveData = async () => {};
            window.db = { characters: [{ id: 'c', activeArchiveId: 'a', history: [], memoryJournals: [], autoMemorySettings: {} }], groups: [] };
        });
        for (const file of ['auto_memory.js', 'memory_library.js']) {
            await page.addScriptTag({ content: fs.readFileSync(path.join(__dirname, '../js/modules', file), 'utf8') });
        }

        await page.evaluate(() => setupMemoryLibrary());
        assert.deepEqual(await page.locator('.auto-memory-entry > button').allTextContents(), ['自动总结', '向量记忆', '记忆淡化', '管理 / 合并']);
        await page.locator('#memory-decay-open').click();
        const dialog = page.locator('.memory-decay-overlay');
        await dialog.waitFor({ state: 'visible' });
        await page.screenshot({ path: path.join(os.tmpdir(), 'uvu-memory-decay-settings.png') });
        await dialog.locator('#memory-decay-enabled').check();
        await dialog.locator('#memory-decay-preset').selectOption('fast');
        assert.equal(await dialog.locator('#memory-decay-grace').inputValue(), '3');
        assert.equal(await dialog.locator('#memory-decay-half-life').inputValue(), '14');
        await dialog.getByRole('button', { name: '保存', exact: true }).click();
        await dialog.waitFor({ state: 'detached' });
        assert.deepEqual(await page.evaluate(() => ({
            enabled: db.characters[0].autoMemorySettings.memoryDecayEnabled,
            preset: db.characters[0].autoMemorySettings.memoryDecayPreset,
            grace: db.characters[0].autoMemorySettings.memoryDecayGraceDays,
            halfLife: db.characters[0].autoMemorySettings.memoryDecayHalfLifeDays
        })), { enabled: true, preset: 'fast', grace: 3, halfLife: 14 });

        for (const width of [320, 390]) {
            await page.setViewportSize({ width, height: 740 });
            await page.locator('#memory-decay-open').click();
            const card = await page.locator('.memory-decay-overlay .feature-dialog-card').boundingBox();
            assert.ok(card.x >= 0 && card.x + card.width <= width + 1, `dialog exceeds ${width}px viewport: ${JSON.stringify(card)}`);
            await page.locator('.memory-decay-overlay [data-action="cancel"]').click();
            await page.locator('.memory-decay-overlay').waitFor({ state: 'detached' });
        }
        assert.deepEqual(errors, []);
        console.log('PASS memory decay entry order, fast preset persistence, settings dialog at 320/390px.');
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
