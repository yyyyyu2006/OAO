// Run against an isolated origin and simulated model responses.
const assert = require('node:assert/strict');
const { fullApp } = require('./helpers/full_app_browser.cjs');

async function setup(page) {
    page.removeAllListeners('dialog');
    page.on('dialog', d => d.accept());
    await page.evaluate(async () => {
        db.characters = [{ id: 'a', realName: 'A', remarkName: 'A', avatar: '', myAvatar: '',
            myName: '我', persona: '测试', myPersona: '', worldBookIds: [], maxMemory: 20,
            history: [], memoryJournals: [] }];
        await saveData();
        openChatRoom('a', 'private');
    });
}

async function settings(page) {
    const result = await page.evaluate(async () => {
        const chat = db.characters[0];
        const content = ['data:image/png;base64,AAAA', 'https://example.org/ABC', 'A 在 API 项目工作'];
        chat.history = content.map((text, i) => ({
            id: 'm' + i, timestamp: i + 1, role: 'user', content: text,
            parts: [{ type: 'text', text }], quote: { content: 'A' }
        }));
        await saveData();
        const before = JSON.stringify(chat.history);
        loadSettingsToSidebar();
        document.getElementById('setting-char-realname').value = '小安';
        await saveSettingsFromSidebar();
        const row = await dexieDB.characters.get(chat.id);
        return [row.realName, JSON.stringify(row.history) === before];
    });
    assert.deepEqual(result, ['小安', true]);

    const rollback = await page.evaluate(async () => {
        const chat = db.characters[0];
        const original = dexieDB.transaction;
        let reject;
        const pending = new Promise((_, fail) => { reject = fail; });
        try {
            dexieDB.transaction = () => pending;
            document.getElementById('clear-chat-history-btn').click();
            await Promise.resolve();
            chat.history.push({ id: 'later', timestamp: 5, role: 'user', content: '新消息' });
            reject(new Error('simulated write failure'));
            await dataPersistenceQueue;
            await new Promise(resolve => setTimeout(resolve, 0));
        } finally {
            dexieDB.transaction = original;
        }
        const mirror = getActiveArchive(chat).data.history.map(m => m.id);
        chat.remarkName = '修改备注';
        await saveData();
        return [mirror, (await dexieDB.characters.get(chat.id)).history.map(m => m.id)];
    });
    const expected = ['m0', 'm1', 'm2', 'later'];
    assert.deepEqual(rollback, [expected, expected]);

    const isolated = await page.evaluate(async () => {
        const x = db.characters[0];
        x.memoryJournals = [{ id: 'old', title: '旧', content: 'ONLY_STORY_A', isFavorited: true,
            range: { start: 1, end: 1 }, createdAt: 1 }];
        await saveData();
        await storageCommitImport({ chats: true }, { characters: [{ id: x.id, history: [
            { id: 'b', content: 'STORY_B', role: 'user', timestamp: 10 }
        ], callHistory: [], gallery: [] }] });
        const chat = db.characters[0];
        return [chat.history[0].id, generatePrivateSystemPrompt(chat).includes('ONLY_STORY_A'),
            chat.archives[0].data.memoryJournals[0].content];
    });
    assert.deepEqual(isolated, ['b', false, 'ONLY_STORY_A']);
}

async function journal(page) {
    const result = await page.evaluate(async () => {
        const chat = db.characters[0];
        chat.history = ['a', 'b'].map((id, i) => ({ id, content: id, role: 'user', timestamp: i + 1 }));
        await saveData();
        const old = [resolveAuxiliaryApiConfig, fetchAiResponse, showApiError];
        const errors = [];
        try {
            resolveAuxiliaryApiConfig = () => ({ provider: 'newapi', url: 'https://example.invalid', key: 'mock', model: 'mock' });
            showApiError = error => errors.push(error.message);
            const valid = '<title>乙</title><content>正文</content>';
            fetchAiResponse = async () => {
                chat.history.splice(1, 0, { id: 'between', role: 'assistant', content: '插入', timestamp: 2 });
                return valid;
            };
            await generateJournal(2, 2);
            fetchAiResponse = async () => {
                chat.history.push({ id: 'tail', role: 'user', content: '尾部', timestamp: 4 });
                return valid;
            };
            await generateJournal(1, 1);
            fetchAiResponse = async () => { chat.history[1].content = '编辑'; return valid; };
            await generateJournal(1, 3);
            fetchAiResponse = async () => { chat.history.splice(1, 1); return valid; };
            await generateJournal(1, 3);
            for (const text of ['纯文本', '<content> </content>', '<content>截断']) {
                fetchAiResponse = async () => text;
                await generateJournal(1, 1);
            }
            // Give the two source entries distinct IDs even with the fixed test clock.
            chat.memoryJournals.forEach((item, i) => { item.id = 'source-' + i; });
            switchScreen('memory-journal-screen');
            renderJournalList();
            document.getElementById('journal-manage-btn').click();
            document.querySelectorAll('#journal-list-container .journal-card').forEach(card => card.click());
            fetchAiResponse = async () => '无正文标签';
            document.getElementById('journal-merge-btn').click();
            await new Promise(resolve => setTimeout(resolve, 0));
            openChatRoom('a', 'private');
            return { errors, rows: (await dexieDB.characters.get(chat.id)).memoryJournals.map(j =>
                [j.range.start, j.range.end, j.startMessageId, j.endMessageId, j.content]) };
        } finally { [resolveAuxiliaryApiConfig, fetchAiResponse, showApiError] = old; }
    });
    assert.deepEqual(result.rows, [[3, 3, 'b', 'b', '正文'], [1, 1, 'a', 'a', '正文']]);
    assert.equal(result.errors.filter(text => text.includes('未保存')).length, 6);
}

async function images(page) {
    const items = await page.evaluate(async () => {
        const chat = db.characters[0];
        chat.gallery = [
            { id: '1', name: '旅行：上海', url: 'https://example.org:8000/a:b' },
            { id: '2', name: '旅行:苏州', url: 'data:image/png;base64,AAAA' },
            { id: '3', name: '图:三', url: 'images/test.png' }
        ];
        const original = URL.createObjectURL, click = HTMLAnchorElement.prototype.click;
        let blob;
        try {
            URL.createObjectURL = file => { blob = file; return original.call(URL, file); };
            HTMLAnchorElement.prototype.click = () => {};
            document.getElementById('export-gallery-btn').click();
        } finally { URL.createObjectURL = original; HTMLAnchorElement.prototype.click = click; }
        const expected = chat.gallery.map(p => [p.name, p.url]);
        chat.gallery = [];
        document.getElementById('batch-gallery-textarea').value = await blob.text();
        document.getElementById('confirm-batch-gallery-btn').click();
        await dataPersistenceQueue;
        return [expected, (await dexieDB.characters.get(chat.id)).gallery.map(p => [p.name, p.url])];
    });
    assert.deepEqual(items[1], items[0]);

    const edits = await page.evaluate(async () => {
        const chat = db.characters[0];
        const original = compressImage, queue = [];
        const byId = id => document.getElementById(id);
        function upload(id) {
            const input = byId(id), transfer = new DataTransfer();
            transfer.items.add(new File(['x'], 'x.png', { type: 'image/png' }));
            input.files = transfer.files;
            input.dispatchEvent(new Event('change'));
        }
        try {
            compressImage = () => new Promise(resolve => queue.push(resolve));
            const url = byId('gallery-item-url');
            byId('add-gallery-item-btn').click();
            upload('gallery-item-upload');
            byId('cancel-gallery-item-btn').click();
            byId('add-gallery-item-btn').click();
            url.value = 'second';
            queue.shift()('cancelled');
            await Promise.resolve();
            const reopened = url.value;
            upload('gallery-item-upload');
            url.value = 'manual';
            url.dispatchEvent(new Event('input'));
            queue.shift()('stale');
            await Promise.resolve();
            byId('cancel-gallery-item-btn').click();
            upload('setting-chat-bg-upload');
            upload('setting-chat-bg-upload');
            queue.pop()('new');
            await Promise.resolve();
            await dataPersistenceQueue;
            queue.shift()('old');
            await Promise.resolve();
            await dataPersistenceQueue;
            const background = (await dexieDB.characters.get(chat.id)).chatBg;
            upload('setting-chat-bg-upload');
            byId('reset-chat-bg-btn').click();
            queue.shift()('stale');
            await Promise.resolve();
            await dataPersistenceQueue;
            const reset = (await dexieDB.characters.get(chat.id)).chatBg;
            const transaction = dexieDB.transaction;
            try {
                dexieDB.transaction = () => Promise.reject(new Error('simulated background write failure'));
                upload('setting-chat-bg-upload');
                queue.shift()('failed');
                await Promise.resolve();
                await dataPersistenceQueue;
                await new Promise(resolve => setTimeout(resolve, 0));
            } finally { dexieDB.transaction = transaction; }
            return [reopened, url.value, background, reset, chat.chatBg, getActiveArchive(chat).data.chatBg];
        } finally { compressImage = original; }
    });
    assert.deepEqual(edits, ['second', 'manual', 'new', '', '', '']);
}

async function offline(page) {
    await page.evaluate(async () => {
        await loadOfflineApp();
        const { store, binding } = OaoOffline;
        const story = await store.save(store.create('测试剧情', [binding.create(db.characters[0])]));
        localStorage.setItem('oao-offline-last', story.id);
        db.apiSettings = { provider: 'newapi', url: location.origin + '/offline-model', model: 'test', key: 'fixture', streamEnabled: false };
        switchScreen('oao-offline-screen');
    });
    const host = page.locator('#oao-offline-screen');
    const input = host.locator('#composerInput');
    await input.waitFor();
    await page.evaluate(() => OaoOffline.ui.enter());
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    await page.route('**/offline-model/**', async route => {
        await pending;
        await route.fulfill({ json: { choices: [{ message: { content: '模型答复' }, finish_reason: 'stop' }] } });
    });
    try {
        await input.fill('开始');
        await host.locator('#sendBtn').click();
        await host.locator('#typing.on').waitFor();
        await host.locator('#optBtn').click();
        const quick = host.locator('[data-action="quick"]').first();
        assert.equal(await quick.isDisabled(), true);
        const draft = await input.inputValue();
        await quick.evaluate(el => OaoOffline.ui.actions.quick(el));
        assert.equal(await input.inputValue(), draft);
    } finally { release(); }
    await host.locator('#typing.on').waitFor({ state: 'hidden' });
    assert.equal(await input.isEnabled(), true);
    const checks = await page.evaluate(async () => {
        const { ui, request } = OaoOffline;
        const original = request.send;
        const button = () => ui.$('[data-action="checkApi"]');
        const before = ui.connection().tested;
        let sent = 0, finish, ready;
        const handle = new Promise(resolve => { finish = resolve; });
        const entered = new Promise(resolve => { ready = resolve; });
        try {
            request.send = async () => { sent++; ready(); await handle; return { text: 'OK' }; };
            ui.drawer('api');
            const first = ui.actions.checkApi(button());
            await entered;
            ui.drawer('api');
            const locked = button().disabled && ui.connection().checking;
            button().click();
            await ui.actions.checkApi(button());
            finish();
            await first;
            const connected = ui.connection().tested;
            request.send = async () => { sent++; throw new Error('模拟失败'); };
            try { await ui.actions.checkApi(button()); } catch (error) {
                if (error.message !== '模拟失败') throw error;
            }
            const failed = ui.connection();
            const label = ui.$('#connectionStatus').textContent;
            db.apiSettings.model = 'other';
            const changed = ui.connection();
            return [before, locked, connected, sent, failed.tested, failed.failed,
                label.includes('连接失败'), button().disabled, changed.tested, changed.failed];
        } finally { finish(); request.send = original; }
    });
    assert.deepEqual(checks, [true, true, true, 2, false, true, true, false, false, false]);
    const quick = host.locator('[data-action="quick"]').first();
    await quick.evaluate(el => OaoOffline.ui.actions.quick(el));
    assert.equal(await input.inputValue(), '「」');
}

async function switchChat(page) {
    const title = await page.evaluate(async () => {
        const chat = db.characters[0];
        loadSettingsToSidebar();
        document.getElementById('setting-char-remark').value = 'Alice';
        db.characters.push({ ...structuredClone(chat), id: 'bob', realName: 'Bob', remarkName: 'Bob',
            history: [], archives: [], activeArchiveId: null });
        await saveData();
        let resume, started;
        const pending = new Promise(resolve => { resume = resolve; });
        const entered = new Promise(resolve => { started = resolve; });
        const original = dexieDB.transaction;
        try {
            dexieDB.transaction = async function (...args) {
                started();
                await pending;
                return original.apply(this, args);
            };
            const save = saveSettingsFromSidebar();
            await entered;
            openChatRoom('bob', 'private');
            resume();
            await save;
            return [currentChatId, chatRoomTitle.textContent, chat.remarkName];
        } finally { resume(); dexieDB.transaction = original; }
    });
    assert.deepEqual(title, ['bob', 'Bob', 'Alice']);
}

(async () => {
    const app = await fullApp();
    try {
        const { page, errors } = await app.page();
        await setup(page);
        for (const check of [settings, journal, images, switchChat, offline]) {
            await check(page);
            console.log(check.name, 'passed');
        }
        assert.deepEqual(errors, []);
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
