const { test } = require('node:test');
const assert = require('node:assert/strict');
const { withStore, load } = require('./helpers/offline_fixture.cjs');

test('card greetings, current character overrides and real provider routing stay local', async t => {
    const { app: { prompt, request }, story, c, chat } = await withStore(t, 'prompt', 'request');
    chat.characterCardSource = { data: { description: 'OLD_PERSONA', scenario: '在书店', creator_notes: 'CREATOR_ONLY',
        first_mes: '{{user}}来了', alternate_greetings: ['{{char}}转过头'] } };
    assert.deepEqual([...prompt.greetings(chat)], ['我来了', '晴转过头']);
    assert.deepEqual([...prompt.greetings({})], []);
    chat.exclusiveApiEnabled = true;
    chat.exclusiveApiPreset = 'private';
    c.db.apiPresets = [{name:'private',data:{model:'exclusive',provider:'gemini',apiKey:'isolated',apiUrl:'https://fixture.invalid'}}];
    const before = JSON.stringify(c.db);
    const connection = request.config(chat);
    assert.equal(connection.model, 'exclusive');
    assert.equal(request.config(chat, { route:'main' }).model, 'model');
    story.floors.push(prompt.floor(prompt.version(story, 'user', '早')));
    const plan = prompt.compile(story, chat.id);
    const packet = request.prepare(connection, plan);
    const actual = JSON.stringify(packet.requestBody);
    assert.match(actual, /人物设定/);
    assert.match(actual, /在书店/);
    assert.match(actual, /BEFORE_1/);
    assert.doesNotMatch(actual, /OLD_PERSONA|CREATOR_ONLY|isolated/);
    assert.equal(packet.requestBody.contents.at(-1).parts[0].text, '早');
    assert.equal(JSON.stringify(c.db), before);
});

for (const provider of ['newapi', 'gemini']) {
    test('complete, streamed, failed, truncated and empty replies: ' + provider, async t => {
        const { c, chat, app: { request } } = await withStore(t, 'request');
        const connection = { ...request.config(chat), provider };
        const gemini = provider === 'gemini';
        const plan = { messages:[{role:'user',content:'雨'}] };
        const packet = request.prepare(connection, plan);
        let calls = 0, payload;
        c.fetch = async () => { calls++; return new Response(payload); };
        const reply = (text, stream, stop) => JSON.stringify(gemini ?
            { candidates:[{content:{parts:[{text:'hidden',thought:true},{text}]},finishReason:stop}] } :
            { choices:[{ [stream ? 'delta':'message']:{content:text},finish_reason:stop }] });
        payload = reply('蓝伞', false);
        assert.equal((await request.send(connection,packet)).text, '蓝伞');
        assert.equal(calls, 1);
        connection.streamEnabled = true;
        const streamed = request.prepare(connection, plan);
        if (gemini) assert.match(streamed.endpoint, /streamGenerateContent.*alt=sse/);
        else assert.equal(streamed.requestBody.stream, true);
        payload = 'data: ' + reply('蓝',true) + '\n\ndata: ' + reply('伞',true,gemini ? 'STOP':'stop') + '\n\n';
        const chunks = [];
        assert.equal((await request.send(connection, streamed, {onText:text=>chunks.push(text)})).text, '蓝伞');
        assert.deepEqual(chunks, ['蓝','蓝伞']);
        payload = 'data: ' + reply('片段',true) + '\n\n';
        await assert.rejects(request.send(connection, streamed), /截断/);
        payload = reply('片段',false,gemini?'MAX_TOKENS':'length');
        await assert.rejects(request.send(connection, packet), /截断/);
        payload = reply('',false);
        await assert.rejects(request.send(connection, packet), /正文/);
        c.fetch = async () => new Response('', { status:429 });
        await assert.rejects(request.send(connection, packet), /429/);
        c.fetch = (_, opts) => new Promise((_, reject) => opts.signal.addEventListener('abort', () => reject(new Error())));
        await assert.rejects(request.send(connection, packet, {timeout: 5}), /超时/);
    });
}

test('offline model discovery uses the selected provider and streamed progress refreshes idle timeout', async t => {
    const { c, chat, app: { request } } = await withStore(t, 'request');
    const connection = { ...request.config(chat), provider: 'newapi', url: 'https://fixture.invalid/v1', key: 'isolated' };
    let observed;
    c.fetch = async (url, options) => {
        observed = { url, options };
        return new Response(JSON.stringify({ data: [{ id: 'model-a' }, { id: 'model-b' }] }));
    };
    assert.deepEqual((await request.models(connection, new AbortController().signal)).data.map(item => item.id),
        ['model-a', 'model-b']);
    assert.match(observed.url, /models$/);
    assert.equal(observed.options.headers.Authorization, 'Bearer isolated');

    const packets = [
        'data: {"choices":[{"delta":{"content":"一"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"二"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"三"},"finish_reason":"stop"}]}\n\n'
    ];
    const encoder = new TextEncoder();
    c.fetch = async () => new Response(new ReadableStream({
        async start(controller) {
            for (const packet of packets) {
                await new Promise(resolve => setTimeout(resolve, 20));
                controller.enqueue(encoder.encode(packet));
            }
            controller.enqueue(encoder.encode('data: [DONE]\n\n'));
            controller.close();
        }
    }));
    const streamed = { ...connection, streamEnabled: true };
    const reply = await request.send(streamed, request.prepare(streamed, {
        messages: [{ role: 'user', content: '开始' }]
    }), { idleTimeout: 50 });
    assert.equal(reply.text, '一二三');
});

test('U06: only sent, opted-in requests get a scoped receipt without retaining the private message', async t => {
    const { app, c, story, member, chat } = await withStore(t, 'request','prompt','generation','continuity');
    app.binding.link(member,chat,true);
    c.localStorage = { getItem: () => null, setItem() {} };
    load(c, 'request_memory_diagnostics');
    const diagnostics = c.UvURequestDiagnostics;
    const observe = () => diagnostics.get(chat,'offline',story.id);
    diagnostics.setEnabled(true);
    app.generation.begin(story,'六点见');
    const key = c.db.apiSettings.key;
    c.db.apiSettings.key = '';
    const failed = await app.generation.run(await app.store.save(story),{});
    assert.match(failed.pending.error,/配置/);
    assert.equal(observe(),null);
    c.db.apiSettings.key = key;
    c.fetch = async () => Response.json({choices:[{message:{content:'好。'}}]});
    app.generation.begin(failed,'',{retry:true});
    const done = await app.generation.run(await app.store.save(failed),{});
    assert.equal(done.pending,undefined);
    assert.equal(observe().status,'completed');
    assert.equal(observe().blocks.find(b => b.kind === 'offline').matched,true);
    assert.doesNotMatch(JSON.stringify(observe()), /六点见|最新消息|人物设定/);
    assert.equal(diagnostics.get(chat,'offline','another-story'),null);
    diagnostics.setEnabled(false);
    app.generation.begin(done,'再会');
    await app.generation.run(await app.store.save(done),{});
    diagnostics.setEnabled(true);
    assert.equal(observe(),null);
});

test('single accepted input across failure and retry, concurrent changes preserve a recoverable fragment', async t => {
    const { app: { store, generation }, c, story } = await withStore(t, 'request','prompt','generation');
    generation.begin(story, '六点见');
    const original = await store.save(story);
    c.fetch = async () => new Response('data: {"choices":[{"delta":{"content":"没写完"}}]}\n\n');
    const failed = await generation.run(original, {});
    assert.equal(failed.pending.fragment, '没写完');
    assert.equal(failed.floors.length, 1);
    generation.begin(failed, '', {retry:true});
    const retry = await store.save(failed);
    c.fetch = async () => new Response('{"choices":[{"message":{"content":"好。"}}]}');
    const done = await generation.run(retry, {});
    assert.equal(done.floors.length, 2);
    assert.equal(done.pending, undefined);
    generation.begin(done, '走吧');
    const pending = await store.save(done);
    c.fetch = async () => {
        await store.save({ ...pending, title:'另一窗口的修改' });
        return new Response('{"choices":[{"message":{"content":"迟到片段"}}]}');
    };
    await assert.rejects(generation.run(pending, {}), error => error.recovery?.text === '迟到片段');
    const latest = await store.load(pending.id);
    assert.equal(latest.title, '另一窗口的修改');
    assert.equal(latest.floors.length, 3);
});
