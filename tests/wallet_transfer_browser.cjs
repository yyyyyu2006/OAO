const assert = require('node:assert/strict');
const { fullApp, stableUI } = require('./helpers/full_app_browser.cjs');

async function seed(page) {
    await page.evaluate(async () => {
        for (const key of ['guide_search_entry', 'guide_char_gallery', 'guide_group_summary', 'guide_group_notice', 'guide_group_gossip']) localStorage.setItem(key, 'true');
        const avatar = 'assets/home/default-friend.jpg';
        const common = { avatar, maxMemory: 120, worldBookIds: [], status: '在线' };
        db.characters = ['晚舟', '小林'].map((name, i) => ({
            ...common, id: 'friend' + i, realName: name, remarkName: name, myName: '我', myAvatar: avatar, history: []
        }));
        db.groups = [{
            ...common, id: 'friends', name: '读书会', me: { avatar, nickname: '我' }, history: [],
            members: db.characters.map(c => ({ id: c.id, realName: c.realName, groupNickname: c.realName, avatar }))
        }];
        await saveData();
        const pin = await UvUWalletLedger.createPin('123456');
        await UvUWalletStorage.commit({ kind: 'pin', pin });
        await UvUWalletStorage.commit({ kind: 'fund', amount: 60000, source: 'balance', id: 'test-fund' }, pin);
        openChatRoom('friend0', 'private');
    });
}

async function prepare(page, amount, group = false) {
    await page.evaluate(() => showPanel('function'));
    await page.locator('#wallet-btn').tap();
    if (group) {
        for (const label of await page.locator('#group-recipient-selection-list label').all()) await label.tap();
        await page.locator('#confirm-group-recipient-btn').tap();
    }
    await page.locator('#transfer-amount-input').fill(amount);
    await page.locator('#send-transfer-form button[type=submit]').tap();
}

async function confirm(page, repeat = false) {
    await page.locator('[data-wallet-continue]').tap();
    if (repeat) {
        // Repeat at exactly the gap between PIN entry and asynchronous verification.
        const pinShownAgain = await page.evaluate(() => {
            for (const key of '123456') document.querySelector('#wallet-pin-keypad [data-key="' + key + '"]').click();
            document.querySelector('[data-wallet-continue]').click();
            return !document.getElementById('wallet-pin-prompt').hidden;
        });
        assert.equal(pinShownAgain, false, 'only one PIN challenge for a payment');
        return;
    }
    for (const key of '123456') await page.locator('#wallet-pin-keypad [data-key="' + key + '"]').tap();
}

async function send(page, amount, group = false) {
    await prepare(page, amount, group);
    await confirm(page);
    await page.locator('#wallet-entry-prompt').waitFor({ state: 'hidden' });
}

(async () => {
    const app = await fullApp();
    try {
        const { page, errors } = await app.page({ viewport: { width: 424, height: 944 }, isMobile: true });
        page.setDefaultTimeout(4500);
        await seed(page);
        const cards = page.locator('#message-area .transfer-card');
        // Abort after the chat history is staged, then retry the same sheet.
        await prepare(page, '520');
        await page.evaluate(() => {
            function failOnce(changes, key) {
                if (key !== 'uvuWallet') return;
                dexieDB.globalSettings.hook('updating').unsubscribe(failOnce);
                window.failedDuringTransfer = db.characters[0].history.some(m => m.walletPaymentId);
                throw new Error('模拟转账写入失败');
            }
            dexieDB.globalSettings.hook('updating', failOnce);
        });
        await confirm(page);
        await page.waitForFunction(() => window.failedDuringTransfer && db.characters[0].history.length === 0);
        assert.equal(await page.evaluate(() => db.uvuWallet.balance), 60000);
        assert.equal(await cards.count(), 0);
        await confirm(page, true);
        await page.locator('#wallet-entry-prompt').waitFor({ state: 'hidden' });
        await stableUI(page, '#chat-room-screen');
        assert.equal(await page.evaluate(() => db.uvuWallet.balance), 8000);
        assert.equal(await page.evaluate(() => db.characters[0].history.filter(m => m.walletPaymentId).length), 1);
        assert.deepEqual(await cards.locator('.transfer-amount').allTextContents(), ['¥520.00'], 'shows immediately without reopening');
        assert.equal(await cards.locator('.transfer-status').textContent(), '待查收');
        await page.evaluate(() => { showPanel('none'); openChatRoom('friend1', 'private'); });
        assert.equal(await cards.count(), 0);
        await page.evaluate(() => openChatRoom('friend0', 'private'));
        assert.equal(await cards.count(), 1);
        for (const [button, status] of [['accept', '已收款'], ['return', '已退回']]) {
            await page.evaluate(id => {
                const content = '[晚舟的转账：1.00元；备注：测试]';
                const message = { id, content, role: 'assistant', timestamp: Date.now(), parts: [{ type: 'text', text: content }], transferStatus: 'pending' };
                db.characters[0].history.push(message);
                addMessageBubble(message, currentChatId, currentChatType);
            }, button);
            await stableUI(page, '#message-area');
            await cards.last().tap();
            const action = page.locator('#' + button + '-transfer-btn');
            if (button === 'accept') await action.evaluate(btn => { btn.click(); btn.click(); });
            else await action.tap();
            await page.locator('#receive-transfer-actionsheet.visible').waitFor({ state: 'detached' });
            assert.equal(await cards.last().locator('.transfer-status').textContent(), status);
        }
        assert.equal(await page.evaluate(() => db.characters[0].history.length), 5, 'one response per incoming transfer');
        assert.deepEqual(errors, []);
        await page.evaluate(() => openChatRoom('friends', 'group'));
        await send(page, '5', true);
        assert.deepEqual(await cards.locator('.transfer-amount').allTextContents(), ['¥5.00', '¥5.00']);
        assert.equal(await page.evaluate(() => db.uvuWallet.balance), 7100);
        assert.deepEqual(await page.evaluate(() => db.uvuWallet.pending.filter(p => p.chatId === 'friends').map(p => p.recipientId)), ['friend0', 'friend1']);
        // Simulate a room change after the wallet write but before its UI callback.
        await page.evaluate(() => {
            showPanel('none');
            openChatRoom('friend0', 'private');
            function switchRoom(changes, key, row, transaction) {
                if (key !== 'uvuWallet') return;
                dexieDB.globalSettings.hook('updating').unsubscribe(switchRoom);
                transaction.on('complete', () => openChatRoom('friend1', 'private'));
            }
            dexieDB.globalSettings.hook('updating', switchRoom);
        });
        await send(page, '2');
        assert.equal(await page.evaluate(() => currentChatId), 'friend1');
        assert.equal(await cards.count(), 0, 'a late payment cannot appear in another chat');
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.db?.characters?.some(c => c.id === 'friend0') && window.UvUWalletStorage);
        await page.evaluate(() => openChatRoom('friend0', 'private'));
        assert.deepEqual(await cards.locator('.transfer-status').allTextContents(), ['待查收', '已收款', '已退回', '待查收']);
        assert.equal(await page.evaluate(() => db.uvuWallet.balance), 6900);
        assert.deepEqual(errors, []);
        console.log('Wallet transfer rendering passed');
    } finally {
        await app.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
