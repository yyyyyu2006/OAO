const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { chromium } = require('./helpers/browser_runtime.cjs').playwright();

(async () => {
    const browser = await chromium.launch({ headless: true, executablePath: require('./helpers/browser_runtime.cjs').browserPath() });
    try {
        const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
        await page.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><div id="auto-memory-modal"><details id="vector-api-panel" open><div class="panel-vector-api-actions"><button id="vector-api-fetch-models" aria-label="拉取向量模型列表" title="拉取向量模型列表">拉取<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 1 3 7"/></svg></button><button id="vector-api-test" aria-label="测试向量接口" title="测试向量接口">测试<svg viewBox="0 0 24 24"><path d="m8 5 11 7-11 7z"/></svg></button></div><output id="vector-api-status"></output></details></div>');
        await page.addStyleTag({ content: fs.readFileSync(path.join(__dirname, '../css/modules/derived_ui_final_draft.css'), 'utf8') });
        const buttons = await page.locator('.panel-vector-api-actions > button').evaluateAll(rows => rows.map(el => ({
            text: el.textContent.trim(), label: el.getAttribute('aria-label'), title: el.title,
            width: el.getBoundingClientRect().width, height: el.getBoundingClientRect().height,
            x: el.getBoundingClientRect().x
        })));
        assert.deepEqual(buttons.map(row => [row.text, row.height]), [['拉取', 40], ['测试', 40]]);
        assert.ok(buttons[0].x < buttons[1].x && buttons.every(row => row.width > 100 && row.label && row.title), JSON.stringify(buttons));
        assert.equal(await page.locator('#vector-api-status').evaluate(el => el.getBoundingClientRect().height), 0);
        await page.screenshot({ path: path.join(os.tmpdir(), 'oao-vector-api-buttons-360.png') });
        console.log('PASS vector API controls at 360px: two equal 40px buttons, full accessible names and empty status uses no space.');
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
