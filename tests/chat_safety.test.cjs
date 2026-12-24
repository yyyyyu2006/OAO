const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const source = file => fs.readFileSync(path.join(__dirname, "../js", file), "utf8");
const plain = value => JSON.parse(JSON.stringify(value));
const tick = () => new Promise(setImmediate);
function fixture() {
    const chats = ["a", "b"].map(id => ({ id, realName: id, remarkName: id, myName: "me", activeArchiveId: "first", maxMemory: 20, history: [], memoryJournals: [], persona: "original" }));
    const elements = new Map(), timers = [], toasts = [], bubbles = [];
    const element = id => {
        if (!elements.has(id)) elements.set(id, { value: "", dataset: {}, style: {}, hidden: true, textContent: "", classList: { add() {}, remove() {}, contains() { return false; } }, addEventListener(name, fn) { this[name] = fn; }, querySelector() { return element(id + "child"); }, setAttribute() {}, removeAttribute() {}, focus() {}, cloneNode() { return element(id + "clone"); }, parentNode: { replaceChild() {} } });
        return elements.get(id);
    };
    const c = vm.createContext({ db: { characters: chats, groups: [], myStickers: [], apiSettings: { url: "https://fake.invalid", key: "fake", model: "test", provider: "newapi" } },
        window: {}, document: { getElementById: element, addEventListener() {} }, console: { log() {}, warn() {}, error() {} },
        currentChatId: "a", currentChatType: "private", currentQuoteInfo: null, currentTransferMessageId: null, isGenerating: false, isInMultiSelectMode: false,
        editingMessageId: null, currentPage: 1, longPressTimer: null, selectedMessageIds: new Set(), Event, AbortController, Blob, File, structuredClone,
        setTimeout: fn => { timers.push(fn); return timers.length; }, clearTimeout() {},
        getReplyBtn: element('get-reply-btn'), regenerateBtn: {}, typingIndicator: { style: {} }, chatRoomTitle: {}, messageArea: { querySelector() { return null; } }, messageInput: { value: "", dispatchEvent() {}, focus() {} },
        AudioManager: { unlock() {} }, triggerHapticFeedback() {}, showPanel() {}, renderMessages() {}, renderChatList() {}, saveData: async () => {},
        showToast: text => toasts.push(text), addMessageBubble: (...args) => bubbles.push(args), generatePrivateSystemPrompt: () => "original prompt", filterHistoryForAI: (_, history) => history, showApiError: e => toasts.push(e.message),
    });
    require('./helpers/api_transport.cjs')(c);
    for (const file of ["modules/chat_ops.js", "modules/chat_features.js", "modules/chat_ai.js", "chat.js", "modules/chat_archives.js", "modules/storage.js", "modules/sticker.js"]) vm.runInContext(source(file), c);
    vm.runInContext("AudioManager.unlock = () => {};", c);
    c.ensureAllChatArchives();
    for (const item of elements.values()) item.removeAttribute = () => {};
    c.recalculateChatStatus = () => {};
    return { c, chats, element, timers, toasts, bubbles };
}
for (const [name, args, length] of [["sendMyVoiceMessage", ["voice"], 1], ["sendMyPhotoVideo", ["photo"], 1], ["sendMyTransfer", [10, "gift"], 1], ["sendMyGift", ["gift"], 1], ["sendTimeSkipMessage", ["next day"], 2]]) {
    test(name + " fixes chat at send time and never renders into the next chat", async () => {
        const f = fixture(); const pending = f.c[name](...args); f.c.currentChatId = "b"; f.timers.shift()(); await pending;
        assert.equal(f.chats[0].history.length, length); assert.equal(f.chats[1].history.length, 0); assert.equal(f.bubbles.length, 0);
    });
    test(name + " cancels after archive switch and restores failed append", async () => {
        for (const mode of ["archive", "failure"]) {
            const f = fixture(); f.c.saveData = async () => { f.c.syncChatActiveArchive(f.chats[0]); throw Error("quota"); };
            const pending = f.c[name](...args);
            if (mode === "archive") { f.chats[0].activeArchiveId = "new"; f.chats[0].history = []; }
            f.timers.shift()(); await pending; assert.equal(f.chats[0].history.length, 0);
            assert.equal(f.chats[0].archives?.[0]?.data.history.length || 0, 0);
        }
    });
}
test("group gifts retain selected recipients during delayed send", async () => {
    const f = fixture(); const group = { id: "g", me: { nickname: "me" }, members: [{ id: "one", realName: "one" }, { id: "two", realName: "two" }], history: [] };
    f.c.db.groups = [group]; f.c.currentChatId = "g"; f.c.currentChatType = "group"; f.c.currentGroupAction = { recipients: ["one"] };
    const pending = f.c.sendMyGift("cake"); f.c.currentGroupAction.recipients = ["two"]; f.timers.shift()(); await pending;
    assert.equal(group.history.length, 1); assert.match(group.history[0].content, /one/);
});
test("image compression retains its original chat before await", async () => {
    const f = fixture(); let compressed; f.c.compressImage = () => new Promise(resolve => compressed = resolve); f.c.setupImageRecognition();
    const sending = f.element("image-upload-input").change({ target: { files: [{}] } });
    f.c.currentChatId = "b"; compressed("data:image/png;base64,AA=="); await sending;
    assert.equal(f.chats[0].history.length, 1); assert.equal(f.chats[1].history.length, 0); assert.equal(f.bubbles.length, 0);
});
test("independent generations preserve B stop control when A finishes; return restores controls", async () => {
    const f = fixture(), finishes = [], signals = [];
    f.c.fetch = (_, init) => { signals.push(init.signal); return new Promise(resolve => finishes.push(resolve)); };
    f.c.handleAiReplyContent = async () => {};
    const a = f.c.getAiReply("a", "private"); await tick(); f.c.currentChatId = "b"; f.c.refreshChatGenerationUI();
    const b = f.c.getAiReply("b", "private"); await tick();
    assert.notEqual(signals[0], signals[1]);
    await f.c.getAiReply("b", "private", true); assert.equal(signals.length, 2);
    f.c.currentChatId = "a"; f.c.refreshChatGenerationUI(); assert.equal(f.c.getReplyBtn.disabled, false);
    f.c.currentChatId = "b"; f.c.refreshChatGenerationUI();
    const response = { ok: true, json: async () => ({ choices: [{ message: { content: "reply" } }] }) };
    finishes[0](response); await a; assert.equal(f.c.isGenerating, true); assert.equal(f.c.getReplyBtn.disabled, false);
    assert.equal(f.c.stopAiReply(), true); assert.equal(signals[1].aborted, true); assert.equal(signals[0].aborted, false);
    finishes[1](response); await b; assert.equal(f.c.isGenerating, false); assert.equal(f.c.getReplyBtn.disabled, false);
});

test('reply button starts once, and cancellation is handled by the separate stop target', async () => {
    const f = fixture(), attributes = {}, button = f.c.getReplyBtn;
    button.setAttribute = (name, value) => attributes[name] = value;
    const originalDisplay = button.style.display;
    let calls = 0;
    f.c.fetch = (_, init) => { calls++; return new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(Error('cancelled'), {name:'AbortError'})), {once:true})); };
    f.c.messageInput.value = '保留的草稿';
    const pending = f.c.handleAiReplyButton(); await tick();
    assert.equal(calls, 1); assert.equal(button.disabled, false);
    assert.equal(attributes['aria-label'], undefined, 'generation does not rewrite the visible button label');
    assert.equal(attributes['data-generating'], undefined, 'generation does not alter the visible button state');
    assert.equal(button.style.display, originalDisplay, 'generation leaves button layout untouched');
    await f.c.handleAiReplyButton();
    assert.equal(f.c.isGenerating, true, 'the original button does not stop the active reply');
    assert.equal(f.c.stopAiReply(f.c.getChatGeneration()), true); await pending;
    assert.equal(calls, 1, 'neither duplicate activation nor cancellation starts a second request');
    assert.equal(f.c.isGenerating, false); assert.equal(button.disabled, false);
    assert.equal(attributes['aria-label'], undefined); assert.equal(attributes['data-generating'], undefined);
    assert.equal(button.style.display, originalDisplay); assert.equal(f.c.messageInput.value, '保留的草稿');
});
test("failed text send restores quote, draft, time divider and timestamp without overwriting new draft", async () => {
    for (const newDraft of ["", "new draft"]) {
        const f = fixture(), chat = f.chats[0]; chat.history.push({ id: "quoted", role: "assistant", content: "source", timestamp: 1 });
        f.c.db.apiSettings.timePerceptionEnabled = true; chat.lastUserMessageTimestamp = 1; f.c.formatTimeGap = () => "a day";
        f.c.startQuoteReply("quoted"); f.c.messageInput.value = "old draft";
        f.c.saveData = async () => { f.c.syncChatActiveArchive(chat); f.c.messageInput.value = newDraft; chat.history.push({ id: "arrival", role: "assistant", content: "later" }); throw Error("quota"); };
        await f.c.sendMessage();
        assert.deepEqual(chat.history.map(m => m.id), ["quoted", "arrival"]); assert.equal(chat.lastUserMessageTimestamp, 1);
        assert.equal(f.c.messageInput.value, newDraft || "old draft"); assert.equal(chat.archives[0].data.history.length, 1);
        if (!newDraft) assert.equal(f.c.currentQuoteInfo.id, "quoted");
    }
});
test("failed edit restores source only and preserves newer concurrent edits and arrivals", async () => {
    for (const newer of [false, true]) {
        const f = fixture(), chat = f.chats[0]; const message = { id: "edit", role: "assistant", content: "old" }; chat.history.push(message);
        f.c.editingMessageId = "edit"; f.c.isRawEditMode = true; f.element("message-edit-textarea").value = "edited";
        f.c.saveData = async () => { f.c.syncChatActiveArchive(chat); if (newer) message.content = "newer"; chat.history.push({ id: "arrival", content: "arrival" }); throw Error("quota"); };
        await f.c.saveMessageEdit(); assert.equal(chat.history[0].content, newer ? "newer" : "old"); assert.equal(chat.history[1].id, "arrival");
        assert.equal(chat.archives[0].data.history[0].content, "old");
    }
});

test('status matching cancellation saves earlier reply bubbles, including failed-save rollback', async () => {
    for (const fail of [false, true]) {
        const f = fixture(), chat = f.chats[0], controller = new AbortController();
        chat.statusPanel = {enabled: true, regexPattern: '<status>(.*?)</status>', replacePattern: '$1'};
        let waits = 0, finish, saves = 0;
        f.c.getMixedContent = text => text.split('\n').map(content => ({type: 'text', content}));
        f.c.escapeMessageRegex = text => text;
        f.c.showIncomingMessageNotifications = () => {};
        f.c.prepareStatusRegexJobs = async () => { if (++waits === 2) await new Promise(resolve => finish = resolve); };
        f.c.saveData = async () => { saves++; if (fail) throw Error('quota'); };
        const pending = f.c.handleAiReplyContent('[a的消息：first]\n[a的消息：second]', chat, 'a', 'private', true, controller.signal);
        await tick();
        assert.equal(chat.history.length, 1);
        controller.abort(); finish(); await pending;
        assert.equal(saves, 1);
        assert.equal(chat.history.length, fail ? 0 : 1);
        if (!fail) assert.match(chat.history[0].content, /first/);
    }
});

test('status edit preparation never exposes drafts during archive switches or later edits', async () => {
    for (const mode of ['switch-fails', 'later-edit', 'complete', 'save-fails']) {
        const f = fixture(), chat = f.chats[0];
        chat.history.push({id: 'edit', role: 'assistant', content: 'old'});
        chat.statusPanel = {enabled: true, regexPattern: '<status>(.*?)</status>', replacePattern: '$1'};
        f.c.editingMessageId = 'edit'; f.c.isRawEditMode = true;
        f.c.escapeMessageRegex = text => text;
        f.element('message-edit-textarea').value = 'edited';
        let finish, saves = 0;
        f.c.prepareStatusRegexJobs = () => new Promise(resolve => finish = resolve);
        f.c.saveData = async () => { saves++; if (mode === 'switch-fails' || mode === 'save-fails') throw Error('quota'); };
        const pending = f.c.saveMessageEdit(); await tick();
        assert.equal(chat.history[0].content, 'old', 'unprepared edit stays out of shared history');
        if (mode === 'switch-fails') {
            f.c.ensureChatArchives(chat);
            chat.archives.push({id: 'other', name: 'other', data: {history: []}});
            assert.equal(await f.c.switchChatArchive('other'), false);
        } else if (mode === 'later-edit') chat.history[0].content = 'newer';
        finish(); await pending;
        assert.equal(chat.history[0].content, mode === 'complete' ? 'edited' : mode === 'later-edit' ? 'newer' : 'old');
        assert.equal(saves, mode === 'later-edit' ? 0 : 1);
    }
});
for (const reopen of ['edit', 'debug', 'add', 'resubmit']) {
    test('superseded status edit cannot save after ' + reopen, async () => {
        const f = fixture(), chat = f.chats[0], waits = []; let saves = 0;
        chat.history.push({id: 'edit', role: 'assistant', content: '[a的消息：original]', timestamp: 1});
        chat.statusPanel = {enabled: true, regexPattern: '<status>(.*?)</status>', replacePattern: '$1'};
        f.c.chatRoomHeaderDefault = {style: {}}; f.c.chatRoomHeaderSelect = {style: {}};
        f.c.multiSelectBar = f.element('multi-select'); f.c.chatRoomScreen = f.element('chat-room');
        f.c.document.querySelector = () => ({style: {}}); f.c.removeContextMenu = () => {};
        f.c.prepareStatusRegexJobs = () => new Promise(resolve => waits.push(resolve));
        f.c.createStatusRegex = (pattern, flags) => new RegExp(pattern, flags);
        f.c.saveData = async () => { saves++; };
        f.c.startMessageEdit('edit'); f.element('message-edit-textarea').value = 'obsolete';
        const first = f.c.saveMessageEdit(); await tick();
        let second;
        if (reopen === 'resubmit') {
            f.element('message-edit-textarea').value = 'newer'; second = f.c.saveMessageEdit(); await tick();
        } else {
            f.c.cancelMessageEdit();
            f.c[reopen === 'edit' ? 'startMessageEdit' : reopen === 'debug' ? 'startDebugEdit' : 'startAddNewMessage']('edit');
            f.element('message-edit-textarea').value = 'newer';
        }
        waits.shift()(); await first;
        assert.equal(chat.history[0].content, '[a的消息：original]', 'superseded preparation must not commit');
        assert.equal(saves, 0, 'superseded preparation must not persist');
        assert.equal(f.element('message-edit-textarea').value, 'newer', 'new draft stays intact');
        if (second) {
            waits.shift()(); await second;
            assert.equal(chat.history[0].content, '[a的消息：newer]'); assert.equal(saves, 1);
        }
    });
}
test("failed save after archive switch restores original archive and leaves active archive alone", async () => {
    const f = fixture(), chat = f.chats[0]; chat.history.push({ id: "old", content: "old" }); f.c.ensureChatArchives(chat);
    const state = f.c.beginChatMutation(chat, "private", [chat.history[0]]); chat.history[0].content = "edited";
    f.c.saveData = async () => { f.c.syncChatActiveArchive(chat); chat.activeArchiveId = "other"; chat.history = [{ id: "other", content: "other" }]; throw Error("quota"); };
    assert.equal(await f.c.saveChatMutation(state), false); assert.equal(chat.history[0].content, "other"); assert.equal(chat.archives[0].data.history[0].content, "old");
});
test("failed withdrawal and sticker send restore message and synchronized archive", async () => {
    const f = fixture(), chat = f.chats[0]; chat.history.push({ id: "original", role: "user", content: "text", timestamp: Date.now() });
    const before = plain(chat.history); f.c.saveData = async () => { f.c.syncChatActiveArchive(chat); throw Error("quota"); };
    await f.c.withdrawMessage("original"); assert.deepEqual(plain(chat.history), before);
    const sticker = { id: "s", name: "happy", data: "image" }; f.c.db.myStickers = [sticker]; await f.c.sendSticker(sticker);
    assert.deepEqual(plain(chat.history), before); assert.deepEqual(plain(chat.archives[0].data.history), before); assert.equal(sticker.lastUsedTime, undefined);
});
test("UTF-8 estimates classify archived history, memories, vectors and API configuration", async () => {
    const f = fixture(); f.c.dexieDB = null;
    for (const value of ["你好", "🌸", false, 0, null]) assert.equal(f.c.stringifySize(value), Buffer.byteLength(JSON.stringify(value)));
    const before = await f.c.calculateStorageSize(), chat = f.chats[0];
    chat.archives.push({ id: "x", data: { history: [{ content: "历史" }], memoryJournals: [{ content: "记忆" }], memoryVectorIndex: { x: [1, 2, 3] } } });
    f.c.db.vectorMemoryApiSettings = { model: "嵌入" }; const after = await f.c.calculateStorageSize();
    assert.equal(after.contacts, before.contacts); assert.ok(after.chats > before.chats); assert.ok(after.settings > before.settings);
    assert.equal(after.total, Object.entries(after).filter(([key]) => key !== "total").reduce((sum, [, value]) => sum + value, 0));
});
test("thinking cleanup keeps the live request associated with stop controls", async () => {
    const f = fixture(), chat = f.chats[0];
    for (let i = 0; i < 50; i++) chat.history.push({ id: "thinking" + i, role: "assistant", content: "<thinking>old</thinking>", isThinking: true });
    const history = chat.history;
    f.c.db.cotSettings = { enabled: true };
    f.c.fetch = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: "<thinking>new</thinking>[a的消息：hello]" } }] }) });
    f.c.getMixedContent = () => [{ type: "text", content: "[a的消息：hello]" }];
    const pending = f.c.getAiReply("a", "private");
    await tick();
    assert.equal(chat.history, history); assert.equal(chat.history.filter(m => m.isThinking).length, 50);
    assert.equal(f.c.stopAiReply(), true); await pending; assert.equal(f.c.isGenerating, false);
});

test('main reply never sends the global key to a different exclusive destination', async () => {
    for (const mode of ['foreign-empty', 'same-empty', 'foreign-explicit']) {
        const f = fixture(), chat = f.chats[0], requests = [];
        chat.exclusiveApiEnabled = true; chat.exclusiveApiPreset = 'exclusive';
        f.c.URL = URL;
        f.c.db.apiPresets = [{name: 'exclusive', data: {apiUrl: mode === 'same-empty' ? 'https://fake.invalid/' : 'https://other.invalid', apiKey: mode === 'foreign-explicit' ? 'OWN' : ''}}];
        f.c.fetch = async (url, init) => { requests.push({url, key: init.headers.Authorization}); return {ok: true, json: async () => ({choices: [{message: {content: 'reply'}}]})}; };
        f.c.handleAiReplyContent = async () => true;
        await f.c.getAiReply('a', 'private', true);
        assert.equal(requests.length, mode === 'foreign-empty' ? 0 : 1);
        if (requests.length) assert.equal(requests[0].key, mode === 'same-empty' ? 'Bearer fake' : 'Bearer OWN');
    }
});
test("failed manually inserted message and transfer response restore source records", async () => {
    const f = fixture(), chat = f.chats[0];
    chat.history.push({ id: "anchor", role: "assistant", content: "original", transferStatus: "pending" });
    f.c.saveData = async () => { f.c.syncChatActiveArchive(chat); throw Error("quota"); };
    vm.runInContext('isAddingMessageMode = true; addingAfterMessageId = "anchor";', f.c);
    f.element("message-edit-textarea").value = "inserted"; await f.c.saveMessageEdit();
    assert.equal(chat.history.length, 1); assert.equal(chat.archives[0].data.history.length, 1);
    f.c.currentTransferMessageId = "anchor"; await f.c.respondToTransfer("received");
    assert.equal(chat.history.length, 1); assert.equal(chat.history[0].transferStatus, "pending");
    assert.equal(chat.archives[0].data.history[0].transferStatus, "pending");
});
test("reroll rejects a switched chat and restores removed replies after save failure", async () => {
    for (const switched of [false, true]) {
        const f = fixture(), chat = f.chats[0];
        chat.history.push({ id: "user", role: "user", content: "question" }, { id: "answer", role: "assistant", content: "answer" });
        f.c.showRegenerateGuidanceDialog = async () => { if (switched) f.c.currentChatId = "b"; return "change direction"; };
        let calls = 0; f.c.fetch = async () => { calls++; throw Error("should not call"); };
        f.c.saveData = async () => { f.c.syncChatActiveArchive(chat); throw Error("quota"); };
        await f.c.handleRegenerate();
        assert.deepEqual(chat.history.map(m => m.id), ["user", "answer"]); assert.equal(calls, 0);
    }
});
test("hide, restore and range-delete failures restore only selected records", async () => {
    const f = fixture(), chat = f.chats[0];
    chat.history.push({ id: "one", content: "one" }, { id: "two", content: "two" });
    f.c.setupDeleteHistoryChunk();
    f.element("delete-range-start").valueAsNumber = 1;
    f.element("delete-range-end").valueAsNumber = 2;
    let saveAttempts = 0;
    f.c.saveData = async () => { saveAttempts++; f.c.syncChatActiveArchive(chat); throw Error("quota"); };
    await f.element("btn-block-range").click(); assert.ok(chat.history.every(m => !m.isContextDisabled));
    chat.history.forEach(m => m.isContextDisabled = true);
    await f.element("btn-restore-range").click(); assert.ok(chat.history.every(m => m.isContextDisabled));
    await f.element("btn-delete-range").click(); await f.element("confirm-delete-chunk-btn").click();
    assert.equal(saveAttempts, 3);
    assert.deepEqual(chat.history.map(m => m.id), ["one", "two"]); assert.equal(chat.archives[0].data.history.length, 2);
});

test("range deletion rolls back legacy messages by position and can be retried", async () => {
    for (const id of [undefined, "duplicate"]) {
        const f = fixture(), chat = f.chats[0];
        const messages = ["first", "selected", "last"].map(content => id ? { id, content } : { content });
        const arrival = { content: "new arrival" };
        chat.history.push(...messages);
        f.c.setupDeleteHistoryChunk();
        f.element("delete-range-start").valueAsNumber = 2;
        f.element("delete-range-end").valueAsNumber = 2;
        await f.element("btn-delete-range").click();
        let failSave, saves = 0;
        f.c.saveData = () => {
            saves++;
            f.c.syncChatActiveArchive(chat);
            return new Promise((_, reject) => { failSave = reject; });
        };
        const first = f.element("confirm-delete-chunk-btn").click();
        await f.element("confirm-delete-chunk-btn").click();
        assert.equal(saves, 1);
        assert.deepEqual(Array.from(chat.history), [messages[0], messages[2]]);
        chat.history.push(arrival);
        failSave(Error("quota"));
        await first;
        assert.deepEqual(Array.from(chat.history), [...messages, arrival]);
        assert.deepEqual(plain(chat.archives[0].data.history), [...messages, arrival]);
        f.c.saveData = async () => f.c.syncChatActiveArchive(chat);
        await f.element("confirm-delete-chunk-btn").click();
        assert.deepEqual(plain(chat.archives[0].data.history), [messages[0], messages[2], arrival]);
    }
});

test("range deletion requires the same messages at confirmation and restores the original archive after a failed save", async () => {
    const f = fixture(), chat = f.chats[0];
    chat.history.push({ content: "first" }, { content: "selected" }, { content: "last" });
    f.c.setupDeleteHistoryChunk();
    f.element("delete-range-start").valueAsNumber = 2;
    f.element("delete-range-end").valueAsNumber = 2;
    await f.element("btn-delete-range").click();
    chat.history[1].content = "edited while confirming";
    await f.element("confirm-delete-chunk-btn").click();
    assert.equal(chat.history.length, 3);
    assert.match(f.toasts.at(-1), /所选消息已变化/);
    await f.element("btn-delete-range").click();
    await f.element("confirm-delete-chunk-btn").click();
    assert.deepEqual(Array.from(chat.history, message => message.content), ["first", "last"]);

    chat.history.splice(1, 0, { content: "belongs to first archive" });
    const original = chat.archives[0];
    const other = { id: "other", data: { history: [{ content: "other archive" }] } };
    chat.archives.push(other);
    await f.element("btn-delete-range").click();
    f.c.saveData = async () => {
        f.c.syncChatActiveArchive(chat);
        f.c.applyArchiveData(chat, other);
        throw Error("quota");
    };
    await f.element("confirm-delete-chunk-btn").click();
    assert.equal(chat.activeArchiveId, other.id);
    assert.deepEqual(plain(chat.history), other.data.history);
    assert.deepEqual(plain(original.data.history).map(message => message.content), ["first", "belongs to first archive", "last"]);
});

test("large failed deletion restores original order and keeps concurrent arrivals", async () => {
    const f = fixture(), chat = f.chats[0];
    for (let i = 0; i < 10000; i++) chat.history.push({ id: "m" + i, content: "story" });
    const state = f.c.beginChatMutation(chat, "private");
    chat.history.splice(1, 9998);
    const history = chat.history;
    f.c.saveData = async () => {
        chat.history.splice(1, 0, { id: "arrival", content: "new" });
        throw Error("quota");
    };
    assert.equal(await f.c.saveChatMutation(state), false);
    assert.equal(chat.history, history);
    assert.equal(chat.history[1].id, "arrival");
    assert.deepEqual(chat.history.filter(m => m.id !== "arrival").map(m => m.id), state.before.map(m => m.id));
});


test("failed AI reply save restores only its messages and status, retaining concurrent arrivals", async () => {
    for (const background of [true, false]) {
        const f=fixture(),chat=f.chats[0];
        chat.history.push({id:'source',role:'user',content:'hi'});
        chat.statusPanel={enabled:true,regexPattern:'<status>(.*?)</status>',replacePattern:'$1',history:[],currentStatusRaw:'old',currentStatusHtml:'old'};
        const oldStatus=plain(chat.statusPanel);
        f.c.getMixedContent=text=>[{type:'text',content:text}];f.c.showIncomingMessageNotifications=()=>{};f.c.escapeMessageRegex=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
        f.c.saveData=async()=>{ f.c.syncChatActiveArchive(chat);chat.history.push({id:'during-save',role:'user',content:'new'});throw Error('quota'); };
        const reply=f.c.handleAiReplyContent('[a的消息：reply]<status>busy</status>',chat,'a','private',background);
        if(!background){chat.history.push({id:'during-delay',role:'user',content:'new'});await tick();while(f.timers.length)f.timers.shift()();}
        await reply;
        assert.deepEqual(chat.history.map(m=>m.id),background?['source','during-save']:['source','during-delay','during-save']);
        assert.deepEqual(plain(chat.statusPanel),oldStatus);
        assert.ok(chat.archives[0].data.history.every(m=>!m.content.includes('reply')));
    }
});

test("failed reply save retains a later edit to the new bubble and restores unopened red packet", async () => {
 const f=fixture(),chat=f.chats[0];
 chat.history.push({id:'packet',role:'user',type:'red-packet',content:'packet',isRevealed:false});
 f.c.getMixedContent=text=>[{type:'text',content:text}];f.c.showIncomingMessageNotifications=()=>{};f.c.escapeMessageRegex=s=>s;
 f.c.saveData=async()=>{ f.c.syncChatActiveArchive(chat);chat.history.at(-1).content='NEW USER EDIT';throw Error('quota'); };
 assert.equal(await f.c.handleAiReplyContent('[a的消息：reply]',chat,'a','private',true),false);
 assert.equal(chat.history[0].isRevealed,false);assert.equal(chat.history.at(-1).content,'NEW USER EDIT');
 assert.equal(chat.archives[0].data.history.length,1);assert.equal(chat.archives[0].data.history[0].isRevealed,false);
});
test('optional work reports only safe, rate-limited reasons after a successful reply', async () => {
    const { c, chats } = fixture(), chat = chats[0], warnings = [], cancelled = [];
    c.console.warn = (...args) => warnings.push(args.join(' '));
    c.console.info = message => cancelled.push(message);
    const failure = Object.assign(new Error('private payload https://mock.invalid/?key=fixture'), {response:{status:429}});
    c.getMixedContent = text => [{type:'text', content:text}];
    c.escapeMessageRegex = text => text;
    c.showIncomingMessageNotifications = () => {};
    c.fetch = async () => ({ok:true, json:async () => ({choices:[{message:{content:'[a的消息：reply]'}}]})});
    let rejectPlan;
    c.window.UvUCalendarAI = { afterReply: () => new Promise((_, reject) => { rejectPlan = reject; }) };
    await c.getAiReply('a','private',true);
    assert.equal(chat.history.length,1);
    assert.match(chat.history[0].content,/reply/);
    const saved = plain(chat.history);
    c.Date = {now: () => 1000000};
    rejectPlan(failure);
    await tick();
    assert.equal(warnings.length,1);
    assert.match(warnings[0],/日程.*HTTP 429.*回复不受影响/);
    c.reportOptionalReplyFailure(chat, 'calendar', failure);
    c.reportOptionalReplyFailure(chat, 'memo', new SyntaxError(failure.message));
    c.reportOptionalReplyFailure(chat, 'memo', new DOMException(failure.message, 'TimeoutError'));
    c.reportOptionalReplyFailure(chat, 'memo', new SyntaxError(failure.message));
    c.reportOptionalReplyFailure(chat, 'calendar', new DOMException(failure.message, 'AbortError'));
    assert.equal(warnings.length,3);
    assert.match(warnings[1],/备忘录.*格式/);
    assert.match(warnings[2],/备忘录.*超时/);
    assert.match(cancelled.at(-1),/已取消/);
    assert.deepEqual(plain(chat.history),saved);
    c.reportOptionalReplyFailure(chats[1], 'calendar', failure);
    chat.activeArchiveId = 'another';
    c.reportOptionalReplyFailure(chat, 'calendar', failure);
    c.Date.now = () => 1300001;
    c.reportOptionalReplyFailure(chat, 'calendar', failure);
    assert.equal(warnings.length,6);
    assert.doesNotMatch([...warnings,...cancelled].join('\n'),/private|payload|fixture|https|mock|key=/);
});

test("failed reply save never publishes bridge turns or triggers avatar/blacklist followups", async () => {
 const f=fixture(),chat=f.chats[0];let checks=0;
 f.c.handleAiReplyContent=async()=>false;f.c.checkCharacterAvatar=async()=>{checks++;};f.c.checkCharacterBlacklist=async()=>{checks++;};
 f.c.fetch=async()=>({ok:true,json:async()=>({choices:[{message:{content:'[a的消息：reply]'}}]})});
 await f.c.getAiReply('a','private',true);assert.equal(checks,0);
});

for (const mode of ['complete', 'cancel', 'archive', 'history']) {
    test('relationship followup stays with the completed reply: ' + mode, async () => {
        const f = fixture(), chat = f.chats[0], checks = [], archiveId = chat.activeArchiveId;
        f.c.getMixedContent = text => [{ type: 'text', content: text }];
        f.c.escapeMessageRegex = text => text;
        f.c.showIncomingMessageNotifications = () => {};
        f.c.checkCharacterBlacklist = async target => checks.push(target.activeArchiveId);
        f.c.fetch = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: '[a的消息：reply]' } }] }) });
        const pending = f.c.getAiReply('a', 'private');
        await tick();
        assert.ok(f.timers.length, 'reply reached its typing delay');
        if (mode === 'cancel') assert.equal(f.c.stopAiReply(), true);
        if (mode === 'archive') { chat.activeArchiveId = 'other'; chat.history = []; }
        if (mode === 'history') chat.history = [];
        if (mode !== 'cancel') f.timers.shift()();
        await pending;
        assert.deepEqual(checks, mode === 'complete' ? [archiveId] : []);
        assert.equal(chat.history.length, mode === 'complete' ? 1 : 0);
    });
}

test('archive switch during reply save never notifies messages from the new archive', async () => {
    const f = fixture(), chat = f.chats[0], notified = [], checks = [];
    f.c.getMixedContent = text => [{ type: 'text', content: text }];
    f.c.escapeMessageRegex = text => text;
    f.c.showIncomingMessageNotifications = (_chat, messages) => notified.push(...messages.map(message => message.id));
    f.c.checkCharacterBlacklist = async target => checks.push(target.activeArchiveId);
    f.c.fetch = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: '[a的消息：reply]' } }] }) });
    f.c.saveData = async () => {
        f.c.syncChatActiveArchive(chat);
        chat.activeArchiveId = 'other';
        chat.history = [{ id: 'other-archive-message', role: 'assistant', content: 'unrelated' }];
    };
    await f.c.getAiReply('a', 'private', true);
    assert.deepEqual(notified, []);
    assert.deepEqual(checks, []);
    assert.deepEqual(chat.history.map(message => message.id), ['other-archive-message']);
});

test('bad optional file block keeps normal reply and reports file failure separately', async () => {
 const f=fixture(),chat=f.chats[0];
 f.c.crypto=require('node:crypto').webcrypto;vm.runInContext(source('modules/chat_documents.js'),f.c);
 f.c.getMixedContent=text=>[{type:'text',content:text}];f.c.showIncomingMessageNotifications=()=>{};f.c.escapeMessageRegex=s=>s;
 const message=f.c.documentMessage(f.c.makeSharedDocument('source.txt','source'),'user');chat.history.push(message);
 const sources=f.c.prepareDocumentContext(chat.history).sources;
 await f.c.handleAiReplyContent('[a的消息：安全回复]\n<uvu_file>{bad}</uvu_file>',chat,'a','private',true,undefined,sources);
 assert.equal(chat.history.length,2);assert.match(chat.history.at(-1).content,/安全回复/);
 assert.doesNotMatch(chat.history.at(-1).content,/uvu_file|bad/);
 assert.ok(f.toasts.some(text=>/文件未生成/.test(text)));
});

test('reply with no shared file never invokes optional attachment recovery', async () => {
 const f=fixture(),chat=f.chats[0];let calls=0;
 f.c.extractDocumentRepliesSafe=()=>{calls++;throw Error('must not run');};
 f.c.getMixedContent=text=>[{type:'text',content:text}];f.c.showIncomingMessageNotifications=()=>{};f.c.escapeMessageRegex=s=>s;
 await f.c.handleAiReplyContent('[a的消息：原回复]',chat,'a','private',true);
 assert.equal(calls,0);assert.equal(chat.history.length,1);assert.match(chat.history[0].content,/原回复/);
});
