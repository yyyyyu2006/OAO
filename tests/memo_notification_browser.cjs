// Real banner, nested dialogs and isolated chat storage, without real notifications.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { fullApp, stableUI, root } = require('./helpers/full_app_browser.cjs');

async function memoListeners(page) {
    const client = await page.context().newCDPSession(page);
    const ids = new Set();
    client.on('Debugger.scriptParsed', script => {
        if (script.url.includes('/character_memos_ui.js')) ids.add(script.scriptId);
    });
    await client.send('Debugger.enable');
    assert.ok(ids.size);
    return async () => {
        const events = [];
        for (const expression of ['window', 'document']) {
            const { result } = await client.send('Runtime.evaluate', { expression });
            const { listeners } = await client.send('DOMDebugger.getEventListeners', { objectId: result.objectId });
            for (const listener of listeners) if (ids.has(listener.scriptId)) events.push(expression + ':' + listener.type);
        }
        return events.sort();
    };
}

(async () => {
    const app = await fullApp(), out = path.join(root, 'outputs/memo-notification');
    fs.mkdirSync(out, { recursive: true });
    try {
        const { page, errors } = await app.page({ viewport: { width: 360, height: 780 }, isMobile: true, reducedMotion: 'reduce' });
        page.setDefaultTimeout(5000);
        const prompts = [];
        let allow = false;
        page.removeAllListeners('dialog');
        page.on('dialog', async d => { prompts.push(d.message()); await (allow ? d.accept() : d.dismiss()); });
        const count = await memoListeners(page);
        const memo = page.locator('#character-memos-dialog'), editor = page.locator('#character-memo-editor');
        const banner = page.locator('#incoming-message-notifications .incoming-message-toast');
        const open = async () => {
            await page.evaluate(() => { openChatRoom('a','private'); GuideSystem.cleanup(); renderPeekScreen(); switchScreen('peek-screen'); });
            await page.locator('#peek-screen [data-peek-app-id="memos"]').tap();
            await stableUI(page, '#character-memos-dialog .message-forward-dialog');
        };
        const notify = async id => {
            await page.evaluate(id => {
                const chat = db.characters[1];
                const m = { id, role:'assistant', content:'[小乙的消息：明天我们还去图书馆吗？]', timestamp:Date.now() };
                chat.history.push(m);
                showIncomingMessageNotifications(chat,[m],chat.id,'private');
            }, id);
            await stableUI(page, '.incoming-message-toast');
            const hit = await banner.evaluate(el => {
                const r = el.getBoundingClientRect();
                const target = document.elementFromPoint(r.x+r.width/2, r.y+r.height/2);
                return { blocked: el.closest('[inert],[aria-hidden="true"]')?.id, other: el.contains(target) ? null : target?.className };
            });
            assert.deepEqual(hit, { blocked: undefined, other: null }, 'the actual touch target is the notification: ' + JSON.stringify(hit));
            assert.ok(await page.locator('#peek-screen').evaluate(el => !!el.closest('[inert]')), 'no background click-through');
        };
        const systemClick = () => page.evaluate(() => navigateMessageNotification({ chatId: 'b', chatType: 'private' }));
        const switched = async () => {
            await stableUI(page,'#chat-room-screen');
            assert.equal(await page.evaluate(() => currentChatId), 'b');
            assert.equal(await page.locator('[data-memo-surface]').count(), 0);
            assert.equal(await page.locator('#chat-room-screen').evaluate(el => el.closest('[inert]') === null), true);
            assert.deepEqual(await count(), []);
        };
        await page.evaluate(() => {
            const avatar = 'assets/home/default-avatar.jpg';
            db.characters = ['小甲','小乙'].map((realName,i) => ({ id: i ? 'b':'a', realName, remarkName:realName,
                myName:'我', avatar, myAvatar:avatar, persona:'', maxMemory:20, worldBookIds:[], history:[], memoryJournals:[], peekData:{} }));
            ensureAllChatArchives();
        });
        assert.deepEqual(await count(), []);
        for (let i = 0; i < 3; i++) {
            await open();
            assert.ok((await count()).includes('window:keydown'));
            await memo.locator('.message-forward-close').tap();
            await memo.waitFor({ state: 'detached' });
            assert.deepEqual(await count(), []);
        }
        await open();
        await notify('first');
        await page.screenshot({ path:path.join(out,'banner-360.png') });
        await banner.tap();
        await switched();
        assert.deepEqual(prompts, []);

        await open();
        const quick = memo.getByLabel('记一件事', {exact:true});
        await quick.fill('下次一起去图书馆，先借推理小说。');
        await systemClick();
        assert.match(prompts[0], /未保存/);
        assert.equal(await page.evaluate(() => currentChatId), 'a');
        assert.match(await quick.inputValue(), /推理小说/);
        await quick.fill('');
        await memo.getByRole('button',{name:'写短便签',exact:true}).tap();
        const fact = editor.getByLabel(/短便签正文/);
        await fact.fill('我喜欢坐靠窗的位置，等雨停了再回家。');
        await page.keyboard.press('Tab');
        const keywords = editor.getByRole('textbox', { name: /^关键词/ });
        assert.ok(await keywords.evaluate(e => e.matches(':focus-visible') && getComputedStyle(e).boxShadow !== 'none'));
        await page.screenshot({ path:path.join(out,'editor-360.png') });
        await notify('second');
        await banner.tap();
        assert.match(await fact.inputValue(), /靠窗/);
        assert.equal(prompts.length, 2);
        assert.equal(await page.evaluate(() => currentChatId), 'a');
        allow = true;
        await banner.focus();
        await page.keyboard.press('Enter');
        await switched();
        assert.equal(prompts.length, 3);
        assert.deepEqual(await page.evaluate(() => db.characters.map(c => characterMemoRecords(c).length)), [0,0]);

        await page.setViewportSize({ width: 390, height: 844 });
        await open();
        await memo.getByRole('button',{name:'详细新建'}).tap();
        const body = editor.getByLabel('角色的便签');
        await body.fill('和朋友约定周六再去。');
        await editor.getByLabel('记住的事情').fill('周六图书馆见');
        await page.evaluate(() => {
            const original = saveCharacterMemoState;
            saveCharacterMemoState = (...args) => new Promise((resolve, reject) => {
                window.finishMemo = () => original(...args).then(resolve, reject);
            });
        });
        await editor.getByRole('button',{ name:'保存', exact:true }).tap();
        await systemClick();
        await page.keyboard.press('Escape');
        assert.equal(await page.evaluate(() => currentChatId), 'a');
        assert.equal(await page.locator('[data-memo-surface]').count(), 2, 'a pending save must keep both surfaces');
        await page.evaluate(() => window.finishMemo());
        await editor.waitFor({ state: 'detached' });
        await systemClick();
        await switched();
        assert.equal(prompts.length, 3, 'no confirmation for saved records');
        assert.deepEqual(await page.evaluate(() => db.characters.map(c => characterMemoRecords(c).length)), [1,0]);

        // Back returns to the same library. A confirmed chat change instead
        // releases the old library as well, without closing unrelated dialogs.
        await page.evaluate(() => { openChatRoom('a','private'); GuideSystem.cleanup(); openMemoryLibrary(); });
        const library = page.locator('body > .feature-dialog.memory-library');
        await library.getByRole('group',{name:'记忆来源',exact:true}).getByRole('button',{name:'备忘录',exact:true}).tap();
        const manage = library.getByRole('button',{name:'管理备忘录',exact:true});
        await manage.tap();
        await memo.locator('.message-forward-close').tap();
        await manage.tap();
        await quick.fill('下次记得带借书证');
        allow = false;
        await systemClick();
        assert.equal(await library.count(), 1);
        assert.match(await quick.inputValue(), /借书证/);
        allow = true;
        await systemClick();
        await switched();
        assert.equal(await library.count(), 0);
        assert.deepEqual(errors, []);
        console.log('PASS memo: teardown ×3, banner hit, system click, nested cancel/discard, keyboard focus, busy save, ownership and library exit');
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
