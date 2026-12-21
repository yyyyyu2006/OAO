'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('js/modules/visual_memory_context.js', 'utf8');

function setup({ enabled = true, contextEnabled = true, imageSupport = true, results = [] } = {}) {
    const media = new Map(results.map(result => [result.mediaId, {
        mediaId: result.mediaId,
        thumbnail: new Blob(['thumb-' + result.mediaId], { type: 'image/jpeg' }),
        originalBlob: new Blob(['original-' + result.mediaId], { type: 'image/jpeg' })
    }]));
    const context = vm.createContext({
        console, Blob, Uint8Array, Array, Map, Set, Promise, String, Number, Math, RegExp, JSON, AbortController, setTimeout, clearTimeout,
        btoa: value => Buffer.from(value, 'binary').toString('base64'),
        db: { apiSettings: { visualMemoryEnabled: enabled, visualMemoryContextEnabled: contextEnabled, visualMemoryContextThreshold: 0.7,
            provider: 'newapi', url: 'https://test.invalid', model: 'vision', visualReferenceImageModelEnabled: imageSupport,
            visualImageModelApproval: JSON.stringify(['newapi', 'https://test.invalid', 'vision']) } },
        UvUVisualMemoryRetrieval: { async search() { return results.map(result => ({ ...result })); } },
        UvUVisualMemoryStorage: { tables: () => ({ media: { get: async id => media.get(id) } }), async blobToDataUrl(blob) {
            return `data:${blob.type};base64,${Buffer.from(await blob.arrayBuffer()).toString('base64')}`;
        } }
    });
    vm.runInContext(source, context);
    return context;
}

const result = (overrides = {}) => ({
    shareId: 'share-1', mediaId: 'media-1', description: '窗边有一只蓝色杯子', ocrText: '青柠苏打',
    nearbyContext: '我发了周末拍的照片', followUpContext: '最后选第二张', createdAt: 10, score: 0.9,
    ...overrides
});

test('visual context stays disabled until both switches are explicitly enabled', async () => {
    const context = setup({ enabled: true, contextEnabled: false, results: [result()] });
    assert.equal(context.UvUVisualMemoryContext.enabled(), false);
    assert.equal(await context.UvUVisualMemoryContext.prepare({ id: 'char-1' }, [{ role: 'user', content: '照片' }]), null);
    const request = { messages: [{ role: 'system', content: '1900主段' }, { role: 'user', content: '当前问题' }] };
    const before = JSON.stringify(request);
    const applied = await context.UvUVisualMemoryContext.apply(request, 'newapi', null);
    assert.equal(JSON.stringify(applied.requestBody), before);
});

test('high relevance defaults to text and visual queries escalate to thumbnail or original', () => {
    const context = setup();
    assert.equal(context.UvUVisualMemoryContext.tierFor('我们之前聊过那杯饮料', 0.9), 'text');
    assert.equal(context.UvUVisualMemoryContext.tierFor('照片里是什么颜色', 0.9), 'thumbnail');
    assert.equal(context.UvUVisualMemoryContext.tierFor('请放大原图看清杯子上的字', 0.9), 'original');
});

test('prepare formats low-weight text and loads at most one thumbnail or two comparison originals', async () => {
    const context = setup({ results: [result(), result({ shareId: 'share-2', mediaId: 'media-2', score: 0.88 }), result({ shareId: 'share-3', mediaId: 'media-3', score: 0.86 })] });
    const prepared = await context.UvUVisualMemoryContext.prepare({ id: 'char-1' }, [{ role: 'user', content: '请对比这两张照片的细节' }]);
    assert.ok(prepared.block.includes('<visual_memory_context priority="low">'));
    assert.equal(prepared.results.filter(row => row.tier === 'original').length, 2);
    assert.equal(prepared.results.every(row => row.originalBlob === undefined), true);
    assert.equal(prepared.results.filter(row => row.imageDataUrl).length, 2);
});

test('request adapters append context at the end and attach images only to the latest user turn', async () => {
    const context = setup({ results: [result()] });
    const prepared = await context.UvUVisualMemoryContext.prepare({ id: 'char-1' }, [{ role: 'user', content: '请放大原图' }]);
    const openai = { messages: [{ role: 'system', content: '1900主段' }, { role: 'user', content: '当前问题' }] };
    const appliedOpenai = await context.UvUVisualMemoryContext.apply(openai, 'newapi', prepared);
    assert.match(appliedOpenai.requestBody.messages[0].content, /<visual_memory_context priority="low">/);
    assert.equal(appliedOpenai.requestBody.messages[1].content.at(-1).type, 'image_url');
    assert.equal(appliedOpenai.attached, 1);

    const gemini = { system_instruction: { parts: [{ text: '1900主段' }] }, contents: [{ role: 'user', parts: [{ text: '当前问题' }] }] };
    const appliedGemini = await context.UvUVisualMemoryContext.apply(gemini, 'gemini', prepared);
    assert.match(appliedGemini.requestBody.system_instruction.parts[0].text, /<visual_memory_context priority="low">/);
    assert.equal(appliedGemini.requestBody.contents[0].parts.at(-1).inline_data.mime_type, 'image/jpeg');
});

test('a current text-only instruction overrides the image tier without removing user attachments', async () => {
    const context = setup({ results: [result()] });
    const api = context.UvUVisualMemoryContext;
    const request = { messages: [{ role: 'system', content: '1900主段' }, { role: 'user', content: [
        { type: 'image_url', image_url: { url: 'data:image/png;base64,YQ==' } }
    ] }] };
    const positive = await api.prepare({ id: 'char-1' }, [{ role: 'user', content: '请放大上次的照片' }]);
    assert.equal((await api.apply(request, 'newapi', positive)).attached, 1);
    context.UvUVisualMemoryStorage.tables = () => ({ media: { get: async () => assert.fail('不应读取历史图片') } });
    for (const content of [
        '之前那张照片别发原图，只用文字告诉我杯子是什么颜色',
        '之前那张照片不要再发，告诉我杯子是什么颜色',
        '上次的照片不用重新传，讲讲原图里的杯子',
        '之前那张照片不用给我看，告诉我原图里杯子什么颜色',
        '请不要附上那张旧照片，告诉我原图里杯子什么颜色',
        '上次照片里是什么颜色？不用附图',
        '请用文字描述上次的照片，不要把照片发给我',
        '之前的照片只看文字',
        '原图就别发了',
        '不要展示我的照片，我之前那张照片里的杯子是什么颜色？',
        '我的照片不要显示，告诉我上次的原图里是什么颜色'
    ]) {
        const history = [{ role: 'user', content }];
        const prepared = await api.prepare({ id: 'char-1' }, history, { tier: 'original', query: '请放大上次的照片' });
        assert.equal(prepared.results[0].tier, 'text');
        assert.equal(prepared.results[0].imageDataUrl, undefined);
        const applied = await api.apply(request, 'newapi', positive, { history });
        assert.equal(applied.attached, 0);
        assert.match(applied.block, /蓝色杯子/);
        assert.deepEqual(JSON.parse(JSON.stringify(applied.requestBody.messages[1])), request.messages[1]);
    }
    assert.equal(api.tierFor('不用放大，发给我之前那张原图', 0.9), 'original');
});

test('only the current user turn can trigger attachments and the approval is model specific', async () => {
    const context = setup({ results: [result()] });
    const api = context.UvUVisualMemoryContext;
    assert.equal(await api.prepare({ id: 'char' }, [{ role: 'assistant', content: '对比两张原图' }, { role: 'user', content: '晚安' }]), null);
    const prepared = await api.prepare({ id: 'char' }, [{ role: 'user', content: '请放大原图' }]);
    const request = { messages: [{ role: 'system', content: 'base' }, { role: 'user', content: [{ type: 'image_url', image_url: { url: prepared.results[0].imageDataUrl } }] }] };
    assert.equal((await api.apply(request, 'newapi', prepared)).attached, 0);
    const foreign = { ...context.db.apiSettings, model: 'other-model' };
    const noImages = await api.prepare({ id: 'char' }, [{ role: 'user', content: '请放大原图' }], { apiConfig: foreign });
    assert.equal(noImages.results[0].tier, 'text');
    assert.equal((await api.apply(request, 'newapi', prepared, { apiConfig: foreign })).attached, 0);
});

test('a recalled original is not attached when its chat preview is already in either provider body', async () => {
    const context = setup({ results: [result({ messageId: 'old-image', attachmentIndex: 1 })] });
    const api = context.UvUVisualMemoryContext;
    const current = { role: 'user', content: '请放大原图' };
    const prepared = await api.prepare({ id: 'char' }, [current]);
    const preview = 'data:image/jpeg;base64,' + Buffer.from('chat-preview').toString('base64');
    const unrelated = 'data:image/jpeg;base64,' + Buffer.from('unrelated').toString('base64');
    const history = [{ id: 'old-image', parts: [{ type: 'text', text: 'two pictures' }, { type: 'image', data: unrelated },
        { type: 'image', data: preview }] }, current];
    const openai = url => ({ messages: [{ role: 'system', content: 'base' },
        { role: 'user', content: [{ type: 'image_url', image_url: { url } }] }, current] });
    const gemini = url => ({ system_instruction: { parts: [{ text: 'base' }] },
        contents: [{ role: 'user', parts: [{ inline_data: { mime_type: 'image/jpeg', data: url.split(',')[1] } }] },
            { role: 'user', parts: [{ text: current.content }] }] });
    for (const [provider, makeBody] of [['newapi', openai], ['gemini', gemini]]) {
        const result = await api.apply(makeBody(preview), provider, prepared, { history });
        assert.equal(result.attached, 0);
        assert.match(result.block, /窗边有一只蓝色杯子/);
        assert.equal((await api.apply(makeBody(unrelated), provider, prepared, { history })).attached, 1);
    }
});

test('missing original assets safely fall back to text without blocking the request', async () => {
    const context = setup({ results: [result()] });
    context.UvUVisualMemoryStorage.tables = () => ({ media: { get: async () => ({ mediaId: 'media-1', thumbnail: null, originalBlob: null }) } });
    const prepared = await context.UvUVisualMemoryContext.prepare({ id: 'char-1' }, [{ role: 'user', content: '请放大原图' }]);
    assert.equal(prepared.results[0].tier, 'text');
    const request = { messages: [{ role: 'system', content: 'base' }, { role: 'user', content: 'q' }] };
    const applied = await context.UvUVisualMemoryContext.apply(request, 'newapi', prepared);
    assert.equal(applied.attached, 0);
    assert.equal(Array.isArray(request.messages[1].content), false);
    assert.equal(request.messages[0].content, 'base');
});
