const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../js/modules/otome_engine.js');

const project = {
    schema: 'uvuvn-1',
    metadata: { id: 'test-story', version: 1, title: 'Test Story' },
    entryNode: 'start',
    variables: { trust: { type: 'number', initial: 0, min: 0, max: 10 } },
    flags: [{ id: 'truth', label: 'Truth' }],
    items: [{ id: 'key', label: 'Key', maxCount: 1 }],
    clock: { initialDay: 1, periods: ['morning'], initialActionPoints: 2, maxActionPoints: 2 },
    routeRules: [{ id: 'true-ending', priority: 10, when: { all: [
        { compare: { path: 'vars.trust', op: '>=', value: 5 } },
        { hasItem: 'key' }
    ] }, target: 'ending' }],
    nodes: [
        { id: 'start', type: 'dialogue', text: 'Start', next: 'choice' },
        { id: 'choice', type: 'choice', choices: [
            { id: 'take-key', text: 'Take the key', next: 'ordinary', effects: { variables: { trust: 5 }, flagsAdd: ['truth'], itemsAdd: [{ id: 'key', count: 1 }] } },
            { id: 'leave', text: 'Leave', next: 'ordinary' },
            { id: 'map', text: 'Explore', next: 'map' }
        ] },
        { id: 'map', type: 'map', locations: [
            { id: 'locked', title: 'Locked', next: 'ordinary', apCost: 1, condition: { compare: { path: 'vars.trust', op: '>=', value: 1 } } },
            { id: 'walk', title: 'Walk', next: 'ordinary', apCost: 1, once: true, effects: { variables: { trust: 1 } } }
        ] },
        { id: 'ordinary', type: 'ending', title: 'Ordinary' },
        { id: 'ending', type: 'ending', title: 'True ending' }
    ]
};

test('package validator rejects script-bearing or broken story graphs', () => {
    assert.equal(engine.validateProject(project).valid, true);
    const executable = structuredClone(project);
    executable.nodes[0].script = 'alert(1)';
    assert.ok(engine.validateProject(executable).errors.some(error => /不支持的字段/.test(error)));
    const broken = structuredClone(project);
    broken.nodes[0].next = 'missing';
    assert.ok(engine.validateProject(broken).errors.some(error => /跳转目标/.test(error)));
    const unsafeMedia = structuredClone(project);
    unsafeMedia.media = [{ id: 'image', kind: 'image', src: 'javascript:alert(1)' }];
    assert.ok(engine.validateProject(unsafeMedia).errors.some(error => /media\[0\].src/.test(error)));
    const nestedExecutable = structuredClone(project);
    nestedExecutable.nodes[1].choices[0].html = '<img onerror="alert(1)">';
    assert.ok(engine.validateProject(nestedExecutable).errors.some(error => /不支持的字段/.test(error)));
    const badChapter = structuredClone(project);
    badChapter.chapters = [{ id: 'chapter-one', title: '第一章' }];
    badChapter.nodes[0].chapterId = 'missing-chapter';
    assert.ok(engine.validateProject(badChapter).errors.some(error => /不存在的章节/.test(error)));
});

test('audio media uses bounded data URLs and matching node references', () => {
    const withAudio = structuredClone(project);
    withAudio.media = [{ id: 'theme', kind: 'bgm', title: 'Theme', dataUrl: 'data:audio/mpeg;base64,SUQz' }];
    withAudio.nodes[0].bgmId = 'theme';
    assert.equal(engine.validateProject(withAudio).valid, true);

    const wrongType = structuredClone(withAudio);
    wrongType.media[0].kind = 'image';
    assert.ok(engine.validateProject(wrongType).errors.some(error => /bgmId 媒体类型不匹配/.test(error)));

    const unsafe = structuredClone(withAudio);
    unsafe.media[0].dataUrl = 'data:audio/mpeg;base64,not safe!';
    assert.ok(engine.validateProject(unsafe).errors.some(error => /dataUrl 媒体格式无效/.test(error)));
});

test('saved runtime state is checked against its project before loading', () => {
    const state = engine.createState(project, 'validate-run');
    assert.equal(engine.validateState(state, project).valid, true);

    const invalidVariable = structuredClone(state);
    invalidVariable.vars.trust = 11;
    assert.ok(engine.validateState(invalidVariable, project).errors.some(error => /变量 trust/.test(error)));

    const invalidItem = structuredClone(state);
    invalidItem.inventory = [{ itemId: 'unknown', count: 1 }];
    assert.ok(engine.validateState(invalidItem, project).errors.some(error => /背包物品/.test(error)));

    const wrongStory = structuredClone(state);
    wrongStory.projectId = 'another-story';
    assert.ok(engine.validateState(wrongStory, project).errors.some(error => /身份不匹配/.test(error)));

    const continuedAI = structuredClone(state);
    continuedAI.runtimeNodes = [{ id: 'runtime-ai-2', type: 'ai', goal: '继续对话', turn: 2, maxTurns: 3, next: 'ordinary' }];
    continuedAI.nodeId = 'runtime-ai-2';
    assert.equal(engine.validateState(continuedAI, project).valid, true);
    continuedAI.runtimeNodes[0].turn = 4;
    assert.ok(engine.validateState(continuedAI, project).errors.some(error => /动态剧情节点无效/.test(error)));
});

test('conditions use data rules and route only after a validated patch', () => {
    let state = engine.createState(project, 'run-1');
    state = engine.commitAction(state, { nextNodeId: 'choice', text: 'Start' }, project);
    state = engine.commitAction(state, {
        nextNodeId: 'ordinary', choiceId: 'take-key', text: 'Take the key',
        effects: project.nodes[1].choices[0].effects
    }, project);
    assert.equal(state.nodeId, 'ending');
    assert.equal(state.vars.trust, 5);
    assert.deepEqual(state.flags, ['truth']);
    assert.deepEqual(state.inventory, [{ itemId: 'key', count: 1 }]);
});

test('invalid patches do not mutate state', () => {
    const state = engine.createState(project, 'run-2');
    assert.throws(() => engine.applyEffects(state, { variables: { unknown: 1 } }, project));
    assert.equal(state.vars.trust, 0);
    assert.throws(() => engine.applyEffects(state, { variables: { trust: 999 } }, project));
});

test('rollback and redo restore exact variable, inventory and read-node snapshots', () => {
    let state = engine.createState(project, 'run-3');
    state = engine.commitAction(state, { nextNodeId: 'choice' }, project);
    state = engine.commitAction(state, {
        nextNodeId: 'ordinary', effects: project.nodes[1].choices[0].effects
    }, project);
    const afterChoice = structuredClone(state);
    state = engine.rollback(state);
    assert.equal(state.nodeId, 'choice');
    assert.equal(state.vars.trust, 0);
    assert.deepEqual(state.inventory, []);
    assert.equal(engine.canRedo(state), true);
    state = engine.redo(state);
    assert.equal(state.nodeId, afterChoice.nodeId);
    assert.deepEqual(state.vars, afterChoice.vars);
    assert.deepEqual(state.inventory, afterChoice.inventory);
    assert.deepEqual(state.flags, afterChoice.flags);
    assert.ok(state.readNodeIds.includes('choice'), 'read scenes stay skippable after rollback within the same run');
});

test('runtime-generated story nodes remain available through state effects and rollback', () => {
    const state = engine.createState(project, 'runtime-run');
    const runtimeNode = { id: 'runtime-scene-1', type: 'dialogue', text: 'Generated scene', next: 'ordinary' };
    state.runtimeNodes.push(runtimeNode);
    const next = engine.commitAction(state, { nextNodeId: runtimeNode.id, effects: { variables: { trust: 1 } } }, project);
    assert.equal(next.nodeId, runtimeNode.id);
    assert.deepEqual(next.runtimeNodes, [runtimeNode]);
    const prior = engine.rollback(next);
    assert.deepEqual(prior.runtimeNodes, [runtimeNode]);
    assert.equal(prior.vars.trust, 0);
});

test('legacy demo saves map to the isolated runtime without rewriting the source row', () => {
    const legacy = { id: 'demo-rain:6', projectId: 'demo-rain', slot: 6,
        state: { node: 'book', affection: 5, history: [{ node: 'start', affection: 0 }] }, savedAt: 100 };
    const migrated = engine.migrateLegacySave(legacy, 'run-legacy');
    assert.equal(migrated.slotId, 'manual-6');
    assert.equal(migrated.state.nodeId, 'book');
    assert.equal(migrated.state.vars.affection_shenyan, 5);
    assert.equal(legacy.state.node, 'book');
});

test('package JSON size is checked before parsing', () => {
    assert.throws(() => engine.parsePackage(' '.repeat(128), { maxBytes: 64 }), /超过/);
    assert.throws(() => engine.parsePackage('{broken'), /JSON/);
});

test('creator proposals are validated on a copy and ending nodes are retained', () => {
    const original = structuredClone(project);
    const candidate = engine.applyWorkshopProposal(project, 'endings', {
        endings: [{ id: 'new-ending', type: 'ending', title: 'New ending' }],
        routeRules: [{ id: 'new-route', priority: 20, when: { compare: { path: 'vars.trust', op: '>=', value: 9 } }, target: 'new-ending' }]
    });
    assert.equal(candidate.nodes.some(node => node.id === 'new-ending'), true);
    assert.equal(candidate.routeRules.some(rule => rule.target === 'new-ending'), true);
    assert.equal(candidate.routeRules.some(rule => rule.target === 'ending'), true, 'existing ending routes are preserved');
    assert.deepEqual(project, original, 'validating a proposal does not mutate the working draft');
});

test('creator expansion inserts five to eight connected nodes at a checked anchor', () => {
    const nodes = Array.from({ length: 5 }, (_, index) => ({
        id: `expansion-${index + 1}`, type: 'dialogue', speakerId: '',
        text: `Line ${index + 1}`, next: index === 4 ? 'choice' : `expansion-${index + 2}`
    }));
    const candidate = engine.applyWorkshopProposal(project, 'expansion', { anchorNodeId: 'start', nodes });
    assert.equal(candidate.nodes.find(node => node.id === 'start').next, 'expansion-1');
    assert.equal(engine.validateProject(candidate).valid, true);
    assert.equal(project.nodes.find(node => node.id === 'start').next, 'choice');
});

test('creator proposal rejects disconnected nodes, duplicate IDs, and executable fields', () => {
    const disconnected = Array.from({ length: 5 }, (_, index) => ({
        id: `disconnected-${index + 1}`, type: 'dialogue', text: 'Line', next: 'missing'
    }));
    assert.throws(() => engine.applyWorkshopProposal(project, 'expansion', { anchorNodeId: 'start', nodes: disconnected }), /按顺序连接|退出|跳转目标/);
    assert.throws(() => engine.applyWorkshopProposal(project, 'setting', { script: 'alert(1)' }), /不支持/);
    assert.throws(() => engine.applyWorkshopProposal(project, 'expansion', { anchorNodeId: 'start', nodes: [{ id: 'start' }] }), /5 到 8 个节点/);
});

test('map visits check conditions and action points before changing state', () => {
    let state = engine.createState(project, 'map-run');
    assert.throws(() => engine.visitLocation(state, 'map', 'locked', project), /条件/);
    assert.equal(state.clock.actionPoints, 2);
    state.clock.actionPoints = 0;
    assert.throws(() => engine.visitLocation(state, 'map', 'walk', project), /行动点不足/);
    assert.equal(state.vars.trust, 0);
    assert.equal(state.clock.actionPoints, 0);
});

test('map action advances the clock, spends AP and resets daily visits at the next day', () => {
    const singlePeriodProject = { ...project, clock: { initialDay: 1, periods: ['day'], initialActionPoints: 1, maxActionPoints: 1 } };
    let state = engine.createState(singlePeriodProject, 'map-day-run');
    state = engine.visitLocation(state, 'map', 'walk', singlePeriodProject);
    assert.equal(state.clock.day, 2);
    assert.equal(state.clock.actionPoints, 1);
    assert.deepEqual(state.visitedLocations, []);
    assert.equal(state.vars.trust, 1);
});
