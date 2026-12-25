// Run against the real app, with a two-row theme and no external API.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { fullApp, root, stableUI } = require('./helpers/full_app_browser.cjs');
const out = process.env.UVU_BROWSER_OUTPUT_DIR || path.join(root, 'outputs/fixes-1224');
fs.mkdirSync(out, { recursive: true });
const skin = `
    .chat-input-wrapper { position:relative; height:84px; background:white; }
    #message-input-default { position:static; height:84px; align-items:end; justify-content:space-around; }
    #message-input-default .input-wrapper { position:absolute; inset:4px 18px auto; }
    #message-input { background:#f1f2f3; height:34px; }
`;
const before = process.argv.includes('--before');
(async () => {
    const app = await fullApp();
    try {
        const { page, errors } = await app.page({ viewport: {width:375, height:812}, isMobile:true });
        page.setDefaultTimeout(5000);
        // The helper freezes Date.now(). Separate gestures on the app's clock
        // so that five individual clicks don't become a rescue gesture.
        let now = Date.parse('2026-11-12T04:00:00Z');
        const tap = async selector => {
            await page.clock.setFixedTime(new Date(now += 1000));
            await page.locator(selector).tap();
        };
        const shot = name => page.screenshot({ path:path.join(out, (before ? 'before-' : 'after-') + name + '.png') });
        const theme = css => page.evaluate(css => {
            const style = document.getElementById('global-css-style') || document.head.appendChild(document.createElement('style'));
            style.id = 'global-css-style'; style.textContent = css;
        }, css);
        await theme(skin);
        await page.evaluate(() => {
            switchScreen('phone-screen');
            const img = document.createElement('canvas'); img.width = img.height = 60;
            const ctx = img.getContext('2d'); ctx.font = '42px sans-serif'; ctx.fillText('🍲', 2, 46);
            db.myStickers = [{ id:'dinner', name:'晚饭打卡', data:img.toDataURL() }];
            db.characters = ['a', 'b'].map(id => ({ id, realName:'阿晴', remarkName:'阿晴', avatar:'assets/home/default-avatar.jpg', myName:'我', persona:'', maxMemory:20, worldBookIds:[],
                history:[{id:'original', role:'assistant', timestamp:Date.now(), content:'[阿晴的消息：记得拍一张今天晚饭的照片给我看看，今天吃了什么好吃的？]'}] }));
            ensureAllChatArchives();
        });
        await stableUI(page,'#phone-screen');
        const search = page.locator('.community-search-input-container');
        const height = async locator => (await locator.boundingBox()).height;
        await shot('search');
        console.log('search', await height(search));
        if (!before) assert.equal(await height(search), 44);
        await search.locator('input').tap();
        assert.ok(await search.locator('input').evaluate(el => el === document.activeElement));
        await page.evaluate(() => openChatRoom('a', 'private'));
        const input = page.locator('#message-input');
        const quote = page.locator('#reply-preview-bar');
        const stickers = page.locator('#sticker-suggestions');
        await stableUI(page, '#chat-room-screen');
        const check = async name => {
            await stableUI(page,'#chat-room-screen');
            const inputBox = await input.boundingBox();
            const boxes = [await stickers.boundingBox(), await quote.boundingBox(), inputBox].filter(Boolean);
            if (name) { console.log(name, boxes.map(r => [r.y,r.y+r.height])); await shot(name); }
            if (before) return;
            for (let i=1; i<boxes.length; i++) assert.ok(boxes[i-1].y + boxes[i-1].height <= boxes[i].y + .5, 'overlap: ' + JSON.stringify(boxes));
            assert.ok(inputBox.y + inputBox.height <= page.viewportSize().height && boxes[0].y >= 0);
            assert.ok(await input.evaluate(el => {
                const r = el.getBoundingClientRect();
                return document.elementFromPoint(r.x + r.width/2, r.y + r.height/2) === el;
            }));
        };
        const original = await input.boundingBox();
        await page.evaluate(() => startQuoteReply('original'));
        await check('quote');
        if (!before) assert.deepEqual(await input.boundingBox(), original);
        await page.setViewportSize({width:375,height:515});
        await input.fill('晚饭打卡');
        await stickers.waitFor({ state:'visible' });
        await check('both');
        if (!before) {
            await page.evaluate(() => enterMultiSelectMode('original'));
            assert.equal(await quote.isVisible(), false);
            assert.equal(await stickers.isVisible(), false);
            await page.evaluate(() => exitMultiSelectMode());
            assert.equal(await input.inputValue(), '晚饭打卡');
            await input.dispatchEvent('compositionstart');
            await input.dispatchEvent('compositionend');
            await stickers.waitFor({ state:'visible' });
            await check();
        }
        await page.evaluate(() => cancelQuoteReply());
        await check('suggest');
        await input.fill('');
        await stickers.waitFor({state:'hidden'});
        await page.setViewportSize({width:375,height:812});
        await page.locator('#toggle-expansion-btn').tap();
        await stableUI(page, '#peek-btn');
        await tap('#peek-btn');
        await stableUI(page, '#peek-actionsheet');
        const rows = await page.locator('#peek-actionsheet button').evaluateAll(nodes => nodes.map(e => e.offsetHeight));
        console.log('peek sheet', rows);
        await shot('peek');
        if (before) return;
        assert.ok(rows.length === 3 && rows.every(n => n >= 48));
        await tap('#peek-menu-cancel-btn');
        await page.locator('#peek-actionsheet').waitFor({state:'hidden'});
        await tap('#peek-btn');
        await tap('#peek-menu-phone-btn');
        await page.locator('#peek-confirm-modal').waitFor({state:'visible'});
        await tap('#peek-confirm-no');
        await tap('#peek-btn');
        await tap('#peek-menu-moments-btn');
        await stableUI(page,'#moments-screen');
        await page.evaluate(() => openChatRoom('a', 'private'));
        for (const [width, css] of [
            [360, ''],
            [375, skin + '#message-input-default{display:contents}.chat-input-wrapper{display:flex;align-items:end;justify-content:space-around}'],
            [390, skin + '.chat-input-wrapper{position:fixed;inset:auto 0 0;}'],
            [430, '.chat-input-wrapper{transform:translateY(-20px)}']
        ]) {
            await theme(css);
            await page.setViewportSize({width,height:530});
            await input.fill('晚饭打卡');
            await stickers.waitFor({state:'visible'});
            if (width === 375) {
                await check('split-toolbar');
                assert.ok(await height(page.locator('#message-area')) > 100, 'boxless toolbar must not collapse chat');
            }
            await page.evaluate(() => startQuoteReply('original'));
            await check('both-' + width);
            if (width === 360) {
                assert.equal(await page.locator('.chat-input-wrapper > #reply-preview-bar.visible').count(),1);
                assert.equal(await page.locator('.chat-input-wrapper > #sticker-suggestions').count(),1);
            }
            await tap('#cancel-reply-btn');
            assert.equal(await quote.isVisible(), false);
            assert.equal(await input.inputValue(), '晚饭打卡');
            await input.fill('');
            await stickers.waitFor({state:'hidden'});
        }
        await input.fill('晚饭打卡');
        await stickers.locator('button').first().tap();
        await stickers.waitFor({state:'hidden'});
        await page.evaluate(() => { startQuoteReply('original'); openChatRoom('b','private'); });
        assert.equal(await quote.isVisible(), false);
        await theme('.community-search-input-container{height:38px} .action-sheet-button{height:40px}');
        await page.evaluate(() => switchScreen('phone-screen'));
        assert.equal(await height(search),38);
        assert.deepEqual(errors, []);
    } finally { await app.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
