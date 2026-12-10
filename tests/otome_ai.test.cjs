const test = require('node:test');
const assert = require('node:assert/strict');
const ai = require('../js/modules/otome_ai.js');

const project = {
    characters: [{ id: 'lead', name: '主角' }],
    variables: { affection: { type: 'number', initial: 0, min: 0, max: 10 } },
    flags: [{ id: 'met', label: '已见面' }],
    items: [{ id: 'key', label: '钥匙', maxCount: 1 }]
};

function result(overrides = {}) {
    return {
        scene: { speakerId: 'lead', text: '她停下脚步。', choices: [
            { id: 'ask', text: '询问原因', effects: { variables: { affection: 1 } } },
            { id: 'wait', text: '安静等待', effects: {} }
        ] },
        mvu_patch: { variables: { affection: 1 }, flagsAdd: ['met'], flagsRemove: [], itemsAdd: [], itemsRemove: [] },
        ...overrides
    };
}

test('realtime response accepts bounded text and declared game-state deltas', () => {
    const validated = ai.validateRealtimeResult(result(), project);
    assert.equal(validated.scene.text, '她停下脚步。');
    assert.deepEqual(validated.effects.variables, { affection: 1 });
});

test('realtime response rejects undeclared fields, unknown ids and oversized text', () => {
    assert.throws(() => ai.validateRealtimeResult(result({ mvu_patch: { variables: { admin: 1 } } }), project), /未授权变量/);
    assert.throws(() => ai.validateRealtimeResult(result({ scene: { ...result().scene, html: '<img>' } }), project), /含不支持字段/);
    assert.throws(() => ai.validateRealtimeResult(result({ scene: { ...result().scene, text: 'x'.repeat(12001) } }), project), /正文无效/);
    assert.throws(() => ai.validateRealtimeResult(result({ mvu_patch: { flagsAdd: ['missing'] } }), project), /未定义剧情标记/);
});

test('disabled AI rejects before reading API settings or calling fetch', async () => {
    let calls = 0;
    const priorFetch = globalThis.fetch;
    globalThis.fetch = async () => { calls += 1; throw new Error('fetch must not run'); };
    try {
        await assert.rejects(ai.generateText({ settings: { aiEnabled: false } }, 'prompt'), /开启 AI/);
        assert.equal(calls, 0);
    } finally {
        globalThis.fetch = priorFetch;
    }
});

test('workshop prompts preserve fixed isolation, include current expansion context, and append creator instructions', () => {
    const story = {
        metadata: { id: 'story', title: '雨后' },
        settings: { outline: '两人在旧站重逢。' },
        characters: project.characters,
        variables: project.variables,
        flags: project.flags,
        items: project.items,
        routeRules: []
    };
    const prompt = ai.stagePrompt('expansion', story, {
        anchorNodeId: 'scene-2', originalNext: 'choice-1',
        customInstruction: '对白保持克制。'
    });
    assert.match(ai.stageTemplate('expansion'), /5 到 8 个节点/);
    assert.match(prompt, /只根据以下文游作品设定工作/);
    assert.match(prompt, /不要读取或提及 UvU 普通聊天记录/);
    assert.match(prompt, /scene-2/);
    assert.match(prompt, /choice-1/);
    assert.match(prompt, /对白保持克制/);

    const realtime = ai.stagePrompt('realtime', story, { turn: 2, maxTurns: 3, lastChoice: '认真回应' });
    assert.match(realtime, /"turn":2/);
    assert.match(realtime, /"maxTurns":3/);
    assert.match(realtime, /"lastChoice":"认真回应"/);
});
