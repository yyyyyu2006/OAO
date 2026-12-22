const assert = require('node:assert/strict');
const { test } = require('node:test');
const { recallFixture, systemText } = require('./vector_recall_benchmark.cjs');

function setup(reply, settings = {}) {
    const { c, chat, requests, errors } = recallFixture('newapi');
    chat.history = [{ id: 'turn', role: 'user', content: '周末去哪喝茶？', timestamp: 1793808000000 }];
    chat.memoryJournals = Array.from({ length: 12 }, (_, index) => ({
        id: 'journal-' + index, title: '茶馆 ' + index, content: '周末茶馆的记录 ' + index + '：开门时间是上午十点。'
    }));
    chat.autoMemorySettings = { vectorSearchEnabled: true, vectorTopK: 10, vectorThreshold: .8, keepRecent: 100,
        vectorSelectionEnabled: true, vectorRerankEnabled: true, ...settings };
    Object.assign(c.db.vectorMemoryApiSettings, { rerankMode: 'chat', rerankModel: 'selection-fixture',
        rerankUrl: 'https://rank.invalid/v1', rerankKey: 'rank-key' });
    c.requestMemoryEmbedding = async () => [1, 0];
    c.requestMemoryEmbeddings = async texts => texts.map(() => [1, 0]);
    const selectRequests = [], ordinaryFetch = c.fetch;
    c.fetch = async (url, options) => {
        if (!url.startsWith('https://rank.invalid/')) return ordinaryFetch(url, options);
        selectRequests.push({ url, body: JSON.parse(options.body), headers: options.headers });
        const text = typeof reply === 'function' ? await reply(options) : reply;
        return { ok: true, headers: { get: () => 'application/json' },
            text: async () => JSON.stringify({ choices: [{ message: { content: text } }] }) };
    };
    return { c, chat, requests, errors, selectRequests };
}

function savedSelectionFixture(c, chat) {
    const saved = structuredClone(chat), api = structuredClone(c.db.vectorMemoryApiSettings);
    c.dexieDB = {
        characters: { get: async () => structuredClone(saved) },
        globalSettings: { get: async key => key === 'vectorMemoryApiSettings' ? { key, value: structuredClone(api) } : undefined }
    };
    return { saved, api };
}

function useAutomaticSummary(c, chat) {
    const source = { id: 'old-floor', role: 'user', content: '这是总结所依据的旧楼层。', timestamp: 1793708000000 };
    chat.history.unshift(source);
    chat.maxMemory = 1;
    chat.memoryJournals.length = 1;
    Object.assign(chat.memoryJournals[0], { range: { start: 1, end: 1 },
        autoMemory: { version: 1, kind: 'summary', committed: true, sources: [{ id: source.id, hash: c.autoMemoryMessageHash(source) }] } });
}

test('selection uses the configured route once, bounds input and maps only selected local records', async () => {
    const { c, chat, requests, errors, selectRequests } = setup('[4,2]');
    await c.getAiReply(chat.id, 'private');
    assert.deepEqual(errors, []);
    assert.equal(selectRequests.length, 1);
    const [{ body, headers, url }] = selectRequests;
    assert.equal(url, 'https://rank.invalid/v1/chat/completions');
    assert.equal(headers.Authorization, 'Bearer rank-key');
    assert.equal(body.model, 'selection-fixture');
    assert.equal(body.max_tokens, 128);
    const payload = JSON.parse(body.messages.at(-1).content);
    assert.equal(payload.candidates.length, 10);
    assert.deepEqual(payload.candidates[0], { number: 1, title: '茶馆 0', text: chat.memoryJournals[0].content });
    const prompt = systemText(requests[0], 'newapi');
    assert.match(prompt, /记录 3：[\s\S]*记录 1：/);
    assert.doesNotMatch(prompt, /记录 (?:0|2|4)：/);
});

test('valid empty selection leaves the ordinary request byte-identical', async () => {
    const enabled = setup('[]'), disabled = setup('[]', { vectorSearchEnabled: false, vectorSelectionEnabled: false });
    await enabled.c.getAiReply(enabled.chat.id, 'private');
    await disabled.c.getAiReply(disabled.chat.id, 'private');
    assert.equal(enabled.selectRequests.length, 1);
    assert.equal(disabled.selectRequests.length, 0);
    assert.equal(JSON.stringify(enabled.requests[0]), JSON.stringify(disabled.requests[0]));
    assert.equal(enabled.c.getVectorMemoryDiagnostics(enabled.chat).rerank.succeeded, true);
});

test('bad responses fall back to at most three local candidates, or to none when requested', async t => {
    for (const reply of ['[2,2]', '[0]', '[11]', '[1,2,3,4]', '["1"]', '{"order":[1]}', '正文 [1]']) {
        await t.test(reply, async () => {
            const { c, chat, requests, selectRequests } = setup(reply, { vectorSelectionEmptyOnFailure: reply === '[0]' });
            await c.getAiReply(chat.id, 'private');
            const diag = c.getVectorMemoryDiagnostics(chat);
            assert.equal(diag.rerank.succeeded, false);
            assert.equal(diag.rerank.fallback, reply === '[0]' ? 'empty' : 'local');
            assert.equal(selectRequests.length, 1);
            assert.equal(Array.from(systemText(requests[0], 'newapi').matchAll(/周末茶馆的记录/g)).length, reply === '[0]' ? 0 : 3);
        });
    }
});

test('missing cross-address key never falls back to the main or embedding key', async () => {
    const { c, chat, requests, selectRequests } = setup('[1]');
    delete c.db.vectorMemoryApiSettings.rerankKey;
    await c.getAiReply(chat.id, 'private');
    assert.equal(selectRequests.length, 0);
    assert.equal(requests.length, 1);
    assert.equal(c.getVectorMemoryDiagnostics(chat).rerank.fallback, 'local');
});

test('exact visible content and locally ineligible sources never reach the model', async () => {
    const { c, chat, selectRequests } = setup('[1]');
    chat.maxMemory = 2;
    chat.history.unshift({ id: 'visible', role: 'assistant', content: chat.memoryJournals[0].content });
    chat.memoryJournals[1].vectorSupersededBy = 'another';
    chat.memoryJournals[2].qualityReview = { status: 'pending' };
    await c.getAiReply(chat.id, 'private');
    const text = selectRequests[0].body.messages.at(-1).content;
    assert.doesNotMatch(text, /记录 (?:0|1|2)：/);
    assert.match(text, /记录 3：/);
});

test('an edit in the persisted source during selection discards the selected content', async () => {
    let saved;
    const { c, chat, requests, selectRequests, errors } = setup(() => {
        saved.memoryJournals[0].content = '另一标签页已经修订的记忆';
        return '[1]';
    });
    ({ saved } = savedSelectionFixture(c, chat));
    await c.getAiReply(chat.id, 'private');
    assert.deepEqual(errors, []);
    assert.equal(selectRequests.length, 1);
    assert.equal(requests.length, 1);
    assert.doesNotMatch(systemText(requests[0], 'newapi'), /周末茶馆的记录/);
});

test('short selection timeout falls back and ordinary chat still sends once', async () => {
    const { c, chat, requests, selectRequests } = setup(options => new Promise((_, reject) => {
        options.signal.addEventListener('abort', () => reject(new Error('transport aborted')), { once: true });
    }));
    c.setTimeout = (callback, delay) => setTimeout(callback, delay > 2000 && delay <= 2200 ? 5 : delay);
    await c.getAiReply(chat.id, 'private');
    assert.equal(selectRequests.length, 1);
    assert.equal(requests.length, 1);
    const diag = c.getVectorMemoryDiagnostics(chat);
    assert.match(diag.rerank.error, /超时/);
    assert.equal(diag.rerank.fallback, 'local');
});

test('disabling selection leaves the existing rerank path intact', async () => {
    const { c, chat, requests, selectRequests } = setup('{"order":[1,2]}', { vectorSelectionEnabled: false, vectorTopK: 1 });
    chat.memoryJournals.length = 2;
    await c.getAiReply(chat.id, 'private');
    assert.equal(selectRequests.length, 1);
    assert.equal(selectRequests[0].body.max_tokens, undefined);
    assert.match(systemText(requests[0], 'newapi'), /记录 0：/);
    assert.equal(c.getVectorMemoryDiagnostics(chat).rerank.succeeded, true);
});


test('unrelated local matches cause zero calls to the selection model', async () => {
    const { c, chat, requests, selectRequests } = setup('[1]');
    c.requestMemoryEmbeddings = async texts => texts.map(() => [0, 1]);
    await c.getAiReply(chat.id, 'private');
    assert.equal(selectRequests.length, 0);
    assert.equal(requests.length, 1);
    assert.equal(c.getVectorMemoryDiagnostics(chat).rerank.skipped, '无候选');
});

test('a caller cancellation aborts the selector and does not publish fallback candidates', async () => {
    const controller = new AbortController();
    const { c, chat, selectRequests } = setup(options => new Promise((_, reject) => {
        options.signal.addEventListener('abort', () => reject(new Error('transport aborted')), { once: true });
        controller.abort();
    }));
    await assert.rejects(c.getVectorMemoryContext(chat, '周末去哪喝茶？', controller.signal), { name: 'AbortError' });
    assert.equal(selectRequests.length, 1);
    assert.equal(c.getVectorMemoryDiagnostics(chat).selected.length, 0);
});

test('consent removed in another tab before dispatch skips both selection and stale local fallback', async () => {
    const { c, chat, selectRequests, requests } = setup('[1]');
    const { saved } = savedSelectionFixture(c, chat);
    saved.autoMemorySettings.vectorSelectionEnabled = false;
    await c.getAiReply(chat.id, 'private');
    assert.equal(selectRequests.length, 0);
    assert.equal(requests.length, 1);
    assert.doesNotMatch(systemText(requests[0], 'newapi'), /周末茶馆的记录/);
    assert.equal(c.getVectorMemoryDiagnostics(chat).rerank.fallback, 'empty');
});


test('the selector and main request cannot use an automatic summary after its saved floor changes', async t => {
    await t.test('valid unchanged floor', async () => {
        const { c, chat, selectRequests, requests } = setup('[1]');
        useAutomaticSummary(c, chat);
        savedSelectionFixture(c, chat);
        await c.getAiReply(chat.id, 'private');
        assert.equal(selectRequests.length, 1);
        assert.match(systemText(requests[0], 'newapi'), /周末茶馆的记录 0/);
    });
    await t.test('edited before dispatch', async () => {
        const { c, chat, selectRequests, requests } = setup('[1]');
        useAutomaticSummary(c, chat);
        const { saved } = savedSelectionFixture(c, chat);
        saved.history[0].content = '另一标签页改过原楼层。';
        await c.getAiReply(chat.id, 'private');
        assert.equal(selectRequests.length, 0);
        assert.equal(requests.length, 1);
        assert.doesNotMatch(systemText(requests[0], 'newapi'), /周末茶馆的记录/);
    });
    await t.test('withdrawn while the selector is running', async () => {
        let saved;
        const { c, chat, selectRequests, requests } = setup(() => {
            saved.history[0].isWithdrawn = true;
            return '[1]';
        });
        useAutomaticSummary(c, chat);
        ({ saved } = savedSelectionFixture(c, chat));
        await c.getAiReply(chat.id, 'private');
        assert.equal(selectRequests.length, 1);
        assert.equal(requests.length, 1);
        assert.doesNotMatch(systemText(requests[0], 'newapi'), /周末茶馆的记录/);
        assert.equal(c.getVectorMemoryDiagnostics(chat).rerank.succeeded, false);
    });
});

test('changes to the saved selector destination prevent use of old routing and results', async t => {
    for (const [field, value] of Object.entries({
        rerankUrl: 'https://new.invalid/v1', rerankKey: 'rotated-key', rerankModel: 'another-model',
        provider: 'gemini', rerankMode: 'native'
    })) {
        await t.test(field, async () => {
            const { c, chat, selectRequests, requests } = setup('[1]');
            const { api } = savedSelectionFixture(c, chat);
            api[field] = value;
            await c.getAiReply(chat.id, 'private');
            assert.equal(selectRequests.length, 0);
            assert.equal(requests.length, 1);
            assert.doesNotMatch(systemText(requests[0], 'newapi'), /周末茶馆的记录/);
        });
    }
    await t.test('destination changes during selection', async () => {
        let api;
        const { c, chat, selectRequests, requests } = setup(() => {
            api.rerankUrl = 'https://new.invalid/v1';
            return '[1]';
        });
        ({ api } = savedSelectionFixture(c, chat));
        await c.getAiReply(chat.id, 'private');
        assert.equal(selectRequests.length, 1);
        assert.equal(requests.length, 1);
        assert.doesNotMatch(systemText(requests[0], 'newapi'), /周末茶馆的记录/);
    });
});

test('the final saved character snapshot governs both selection and short-note consent', async t => {
    for (const state of ['both allowed', 'selection revoked', 'note revoked']) {
        await t.test(state, async () => {
            const { c, chat, selectRequests, requests, errors } = setup('[1]');
            chat.characterMemos = { notes: [], settings: { enabled: true, useContext: true } };
            await c.addManualCharacterMemo(chat, { fact: '随身带白色保温杯。', shortNote: { keywords: '周末', enabled: true, allowPrimary: true } });
            const { saved } = savedSelectionFixture(c, chat);
            let reads = 0;
            c.dexieDB.characters.get = async () => {
                if (++reads === 4) {
                    await new Promise(resolve => setTimeout(resolve, 15));
                    if (state === 'selection revoked') saved.autoMemorySettings.vectorSelectionEnabled = false;
                    if (state === 'note revoked') saved.characterMemos.notes[0].shortNote.allowPrimary = false;
                }
                return structuredClone(saved);
            };
            await c.getAiReply(chat.id, 'private');
            assert.deepEqual(errors, []);
            assert.equal(reads, 4);
            assert.equal(selectRequests.length, 1);
            assert.equal(requests.length, 1);
            const prompt = systemText(requests[0], 'newapi');
            const diagnostics = c.getVectorMemoryDiagnostics(chat);
            assert.equal(prompt.includes('周末茶馆的记录 0'), state !== 'selection revoked');
            assert.equal(prompt.includes('随身带白色保温杯'), state !== 'note revoked');
            assert.equal(diagnostics.injectedIds.length, state === 'selection revoked' ? 0 : 1);
        });
    }
});

test('a selector abstention about old negative or sensitive recollections does not trigger local fallback', async () => {
    const { c, chat, selectRequests, requests } = setup('[]');
    chat.history[0].content = '你想周末去喝茶吗？';
    chat.memoryJournals = [
        { id: 'negative', title: '两年前的聚会', content: '两年前在茶馆因为没赶上末班车而吵过架。', createdAt: 1725408000000 },
        { id: 'confided', title: '过去的一段低谷', content: '很多年前我只在茶馆私下说过那段不想重提的低谷。', createdAt: 1693872000000 }
    ];
    await c.getAiReply(chat.id, 'private');
    assert.equal(selectRequests.length, 1);
    assert.match(selectRequests[0].body.messages[0].content, /忽略无关、陈旧或不应主动提起的私密资料/);
    assert.equal(JSON.parse(selectRequests[0].body.messages[1].content).candidates.length, 2);
    assert.equal(requests.length, 1);
    assert.doesNotMatch(systemText(requests[0], 'newapi'), /末班车|那段不想重提的低谷/);
    assert.equal(c.getVectorMemoryDiagnostics(chat).rerank.fallback, undefined);
});

test('the final selection read also honors visual consent revoked while building the request', async () => {
    const { c, chat, requests, selectRequests, errors } = setup('[1]');
    const { saved, api } = savedSelectionFixture(c, chat);
    let visualAllowed = true, reads = 0;
    const permissions = allowed => ({ visualEnabled: allowed, albumEnabled: false, imagesApproved: allowed });
    c.UvUVisualMemoryContext = {
        enabled: () => true,
        readPermissions: async () => permissions(true),
        permissionsFromSaved: (_, settings) => permissions(settings?.allowed === true),
        prepare: async () => ({ results: [{}] }),
        apply: async requestBody => {
            const body = structuredClone(requestBody);
            body.messages.at(-1).content = [{ type: 'image_url', image_url: { url: 'data:image/png;base64,YQ==' } }];
            return { requestBody: body, attached: 1, block: '<revoked-visual>' };
        }
    };
    c.dexieDB.characters.get = async () => {
        if (++reads === 4) visualAllowed = false;
        return structuredClone(saved);
    };
    c.dexieDB.globalSettings.get = async key => ({ key, value: key === 'apiSettings' ? { allowed: visualAllowed } : structuredClone(api) });
    await c.getAiReply(chat.id, 'private');
    assert.deepEqual(errors, []);
    assert.equal(reads, 4);
    assert.equal(selectRequests.length, 1);
    assert.equal(requests.length, 1);
    assert.match(systemText(requests[0], 'newapi'), /周末茶馆的记录/);
    assert.doesNotMatch(JSON.stringify(requests[0]), /revoked-visual|data:image\/png/);
});
