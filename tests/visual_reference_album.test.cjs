const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('js/modules/visual_reference_album.js', 'utf8');
const chatPersona = (id = 'p1') => ({ id: 'char', myName: id, myPersona: id + ' profile', myAvatar: id + '.png' });

function createTable(rows) {
    return {
        async get(key) { return rows.find(row => row.refId === key) || null; },
        where(index) {
            return {
                equals(value) {
                    return {
                        async toArray() {
                            if (index === '[ownerKey+enabled]') return rows.filter(row => row.ownerKey === value[0] && row.enabled === value[1]);
                            return rows.filter(row => row[index] === value);
                        }
                    };
                }
            };
        }
    };
}

function load({ enabled = true, imageSupport = false, persona = 'p1', records = [] } = {}) {
    const context = vm.createContext({
        Blob,
        URL,
        Uint8Array,
        ArrayBuffer,
        JSON,
        Date,
        Math,
        Promise,
        Set,
        Map,
        console,
        db: { activePersonaId: persona, myPersonaPresets: ['p1', 'p2'].map(id => ({ id, name: id, persona: id + ' profile', avatar: id + '.png' })), apiSettings: { visualReferenceAlbumEnabled: enabled, visualReferenceImageModelEnabled: imageSupport, provider: 'newapi', url: 'https://test.invalid', model: 'vision', visualImageModelApproval: JSON.stringify(['newapi', 'https://test.invalid', 'vision']) } },
        dexieDB: { visualReferenceAlbum: createTable(records) },
        UvUVisualMemoryStorage: { async blobToDataUrl(blob) { return `data:${blob.type || 'image/jpeg'};base64,${Buffer.from(await blob.arrayBuffer()).toString('base64')}`; } }
    });
    vm.runInContext(fs.readFileSync('js/modules/visual_memory_context.js', 'utf8'), context);
    vm.runInContext(source, context);
    return context;
}

test('default identity works only for the default chat persona and custom tags require a personal reference', async () => {
    const context = load({ persona: null, records: [{ refId: 'custom', ownerKey: 'identity:default', tags: ['汉服'], enabled: true, note: '本人汉服' }] });
    context.db.myPersonaPresets = [];
    const api = context.UvUVisualReferenceAlbum;
    const own = { id: 'default-chat', myName: 'user', myPersona: '' };
    assert.equal((await api.prepare(own, '上次那套汉服呢'))?.record.refId, 'custom');
    assert.equal(await api.prepare({ ...own, myPersona: '另一个聊天人设' }, '上次那套汉服呢'), null);
    assert.equal(await api.prepare(own, '这个错误看起来跟网络有关'), null);
    assert.equal(await api.prepare(own, '汉服的历史是什么'), null);
});

test('owner key follows the first persona when no explicit active persona is saved', () => {
    const context = load({ persona: null, records: [] });
    context.db.myPersonaPresets = [{ id: 'first-persona' }];
    assert.equal(context.UvUVisualReferenceAlbum.ownerKey(), 'persona:first-persona');
});

const reference = (overrides = {}) => ({
    refId: 'r1', ownerKey: 'persona:p1', sha256: 'a'.repeat(64), mime: 'image/jpeg',
    tags: ['发型', '正面照'], note: '黑色短发', enabled: true, createdAt: 1,
    thumbnail: new Blob(['thumbnail'], { type: 'image/jpeg' }), originalBlob: new Blob(['original'], { type: 'image/jpeg' }),
    ...overrides
});

test('album defaults to no injection and only recognizes explicit appearance topics', async () => {
    const disabled = load({ enabled: false, records: [reference()] });
    assert.equal(disabled.UvUVisualReferenceAlbum.enabled(), false);
    assert.equal(await disabled.UvUVisualReferenceAlbum.prepare({ id: 'chat' }, { role: 'user', content: '今天吃什么' }), null);
    assert.deepEqual(Array.from(disabled.UvUVisualReferenceAlbum.detectIntent('今天吃什么')), []);
    assert.deepEqual(Array.from(disabled.UvUVisualReferenceAlbum.detectIntent('我剪短发会适合我吗')), ['hair', 'appearance']);
});

test('selects one best tag match within the active user persona', async () => {
    const rows = [
        reference({ refId: 'outfit', tags: ['日常穿搭'], note: '蓝色外套' }),
        reference({ refId: 'hair', tags: ['发型'], note: '短发' }),
        reference({ refId: 'other-persona', ownerKey: 'persona:p2', tags: ['发型'], note: '另一人设' })
    ];
    const context = load({ records: rows });
    context.db.activePersonaId = 'p2';
    const prepared = await context.UvUVisualReferenceAlbum.prepare(chatPersona(), { role: 'user', content: '我剪短发合适吗？' });
    assert.equal(prepared.record.refId, 'hair');
    assert.equal(prepared.ownerKey, 'persona:p1');
    assert.equal(context.UvUVisualReferenceAlbum.selectBest(rows, 'persona:p2', '短发适合我吗').refId, 'other-persona');
});

test('evaluating an object, code, or another person does not select or attach a private portrait', async () => {
    const context = load({ imageSupport: true, records: [reference()] });
    const chat = chatPersona();
    for (const content of ['我的手机壳好看吗', '我的代码写得漂亮吗', '她的发型适合吗', '我想看看她的发型', '我的手机壳，配色好看吗', '我穿过桥后觉得风景真漂亮', '我的风景照片好看吗', '不用参考相册，我的发型好看吗']) {
        assert.equal(await context.UvUVisualReferenceAlbum.prepare(chat, { role: 'user', content }), null, content);
    }
    for (const content of [
        '不要把我的照片发给模型，你觉得我的发型好看吗？',
        '不需要看照片，我的发型适合吗？',
        '只聊发型，不要用参考相册，我的发型好看吗？',
        '我的发型好看吗？照片就别发了',
        '只聊聊，不要展示我的照片。我的短发好看吗？',
        '不要显示参考照。我的短发好看吗？',
        '别把我的照片展示给模型。我的短发好看吗？',
        '参考照片别再展示了。我的短发好看吗？',
        '只用文字回复。我的短发好看吗？',
        '她短发合适吗？', '他短发合适吗 ？', '我朋友短发合适吗 ？',
        '短发合适吗 ？', '这个发型适合吗？', '短发适合我们吗？', '短发适合我妹妹吗？',
        '她上次那套衣服好看吗？', '上次那套衣服适合她吗？'
    ]) {
        const body = { messages: [{ role: 'system', content: 'base' }, { role: 'user', content }] };
        const prepared = await context.UvUVisualReferenceAlbum.prepare(chat, { role: 'user', content });
        const result = await context.UvUVisualReferenceAlbum.apply(body, 'newapi', prepared);
        assert.equal(result.requestBody, body, content);
        assert.equal(result.attached, false, content);
        assert.equal(result.block, undefined, content);
    }
    for (const content of ['你觉得我的发型好看吗', '你觉得我短发合适吗 ？', '短发适合我吗 ？']) {
        const prepared = await context.UvUVisualReferenceAlbum.prepare(chat, { role: 'user', content });
        const body = { messages: [{ role: 'system', content: 'base' }, { role: 'user', content }] };
        const result = await context.UvUVisualReferenceAlbum.apply(body, 'newapi', prepared);
        assert.equal(result.attached, true, content);
    }
});

test('non-visual model receives only the low-weight text metadata', async () => {
    const context = load({ records: [reference()] });
    const prepared = await context.UvUVisualReferenceAlbum.prepare(chatPersona(), { role: 'user', content: '我这个发型好看吗' });
    assert.equal(prepared.imageBlob, null);
    const body = { model: 'text-model', messages: [{ role: 'system', content: 'base prompt' }, { role: 'user', content: '我这个发型好看吗' }] };
    const applied = await context.UvUVisualReferenceAlbum.apply(body, 'newapi', prepared);
    assert.notEqual(applied.requestBody, body);
    assert.match(applied.requestBody.messages[0].content, /<user_reference_context priority="low">/);
    assert.match(applied.requestBody.messages[0].content, /黑色短发/);
    assert.equal(applied.requestBody.messages[1].content, '我这个发型好看吗');
    assert.equal(body.messages[0].content, 'base prompt');
    assert.equal(applied.attached, false);
});

test('explicit visual-model setting attaches exactly one image to a request copy', async () => {
    const context = load({ imageSupport: true, records: [reference()] });
    const history = [{ role: 'user', content: '我的发型怎么样' }];
    const prepared = await context.UvUVisualReferenceAlbum.prepare(chatPersona(), history[0]);
    const body = { messages: [{ role: 'system', content: 'base prompt' }, { role: 'user', content: history[0].content }] };
    const result = await context.UvUVisualReferenceAlbum.apply(body, 'newapi', prepared);
    assert.equal(result.attached, true);
    assert.equal(result.requestBody.messages[1].content.filter(part => part.type === 'image_url').length, 1);
    assert.equal(body.messages[1].content, history[0].content);
    assert.equal(history[0].content, '我的发型怎么样');
});

test('persona switch during preparation prevents applying a stale persona photo', async () => {
    const context = load({ records: [reference()] });
    const chat = chatPersona();
    const prepared = await context.UvUVisualReferenceAlbum.prepare(chat, { role: 'user', content: '我的发型适合吗' });
    const request = { messages: [{ role: 'system', content: 'base' }, { role: 'user', content: '我的发型适合吗' }] };
    Object.assign(chat, chatPersona('p2'));
    const result = await context.UvUVisualReferenceAlbum.apply(request, 'newapi', prepared);
    assert.equal(result.requestBody, request);
    assert.equal(result.attached, false);
});

test('disabled or deleted reference is rechecked before the final request is changed', async () => {
    const record = reference();
    const context = load({ records: [record] });
    const prepared = await context.UvUVisualReferenceAlbum.prepare(chatPersona(), { role: 'user', content: '我的发型如何' });
    record.enabled = false;
    const request = { messages: [{ role: 'system', content: 'base' }, { role: 'user', content: '我的发型如何' }] };
    const disabled = await context.UvUVisualReferenceAlbum.apply(request, 'newapi', prepared);
    assert.equal(disabled.requestBody, request);
    assert.equal(disabled.attached, false);
});

test('Gemini attachment stays limited to one part and appends reference metadata at the end', async () => {
    const context = load({ imageSupport: true, records: [reference()] });
    const prepared = await context.UvUVisualReferenceAlbum.prepare(chatPersona(), { role: 'user', content: '你觉得我的发型如何' });
    const body = {
        system_instruction: { parts: [{ text: 'base prompt' }] },
        contents: [{ role: 'user', parts: [{ text: '你觉得我的发型如何' }] }]
    };
    const result = await context.UvUVisualReferenceAlbum.apply(body, 'gemini', prepared);
    assert.match(result.requestBody.system_instruction.parts[0].text, /<user_reference_context priority="low">/);
    assert.equal(result.requestBody.contents[0].parts.filter(part => part.inline_data).length, 1);
    assert.equal(body.contents[0].parts.length, 1);
});
