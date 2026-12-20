const test = require('node:test');
const assert = require('node:assert/strict');
const Dexie = require('dexie');
const { indexedDB, IDBKeyRange } = require('fake-indexeddb');
const engine = require('../js/modules/otome_engine.js');
global.UvUOtomeEngine = engine;
global.dexieDB = new Dexie(`uvu-otome-test-${Date.now()}-${Math.random()}`, { indexedDB, IDBKeyRange });
global.dexieDB.version(1).stores({ otomeSaves: '&id, projectId', otomeProjects: '&id, updatedAt', otomePlayerData: '&id, projectId', otomeAssets: '&id, projectId' });
const storage = require('../js/modules/otome_storage.js');

const project = {
    schema: 'uvuvn-1', metadata: { id: 'storage-story', version: 1, title: 'Storage Story' }, entryNode: 'start',
    variables: { bond: { type: 'number', initial: 0, min: 0, max: 10 } }, flags: [], items: [], routeRules: [],
    nodes: [{ id: 'start', type: 'dialogue', text: 'Start', next: 'end' }, { id: 'end', type: 'ending', title: 'End' }]
};

test('concurrent writes for one slot serialize and preserve the newest full state', async t => {
    t.after(async () => { global.dexieDB.close(); await global.dexieDB.delete(); });
    await global.dexieDB.open();
    await storage.saveProject(project);
    const states = Array.from({ length: 5 }, (_, value) => ({ schemaVersion: 1, projectId: 'storage-story', runId: 'run-1', nodeId: 'start', vars: { bond: value + 1 }, flags: [], inventory: [], clock: { day: 1, period: 'morning', actionPoints: 2 }, history: [], readNodeIds: [] }));
    await Promise.all(states.map(state => storage.saveState('storage-story', 'run-1', 'auto', state)));
    const row = await global.dexieDB.otomeSaves.get('storage-story:run-1:auto');
    assert.equal(row.revision, 5);
    assert.equal(row.state.vars.bond, 5);
});

test('legacy rows remain readable while new slots use per-run IDs', async t => {
    await global.dexieDB.open();
    const legacy = { id: 'demo-rain:6', projectId: 'demo-rain', slot: 6,
        state: { node: 'book', affection: 5, history: [{ node: 'start', affection: 0 }] }, savedAt: 100 };
    await global.dexieDB.otomeSaves.put(legacy);
    const restored = await storage.readState('demo-rain', 'run-new', 'manual-6');
    assert.equal(restored.state.nodeId, 'book');
    assert.equal(restored.state.vars.affection_shenyan, 5);
    const state = engine.createState({ ...project, metadata: { ...project.metadata, id: 'demo-rain' } }, 'run-new');
    const saved = await storage.saveState('demo-rain', 'run-new', 'manual-6', state);
    assert.equal(saved.id, 'demo-rain:run-new:manual-6');
    assert.ok(await global.dexieDB.otomeSaves.get('demo-rain:6'), 'the legacy row stays intact');
});

test('project imports round-trip, rename conflicting IDs, and unlocks persist separately', async t => {
    await global.dexieDB.open();
    await storage.saveProject(project);
    const roundTrip = await storage.exportProject(project.metadata.id);
    assert.deepEqual(JSON.parse(roundTrip), project);
    const duplicate = await storage.importProject(project);
    assert.notEqual(duplicate.id, project.metadata.id);
    const unlocked = await storage.unlock(project.metadata.id, 'endings', 'end');
    assert.deepEqual(unlocked.endings, ['end']);
    assert.deepEqual((await storage.playerData(project.metadata.id)).endings, ['end']);
});

test('latest save lookup finds a manual save when a project has no autosave yet', async t => {
    await global.dexieDB.open();
    await storage.saveProject(project);
    const state = engine.createState(project, 'run-manual-only');
    const row = await storage.saveState(project.metadata.id, state.runId, 'manual-2', state);
    assert.equal((await storage.latestSave(project.metadata.id)).id, row.id);
});

test('deleting a work removes its saves and player data in one transaction', async t => {
    await global.dexieDB.open();
    const state = engine.createState(project, 'run-delete');
    await storage.saveProject(project);
    await storage.saveState(project.metadata.id, state.runId, 'auto', state);
    await storage.unlock(project.metadata.id, 'cgs', 'cg-1');
    const generation = (await storage.getProject(project.metadata.id)).installGeneration;
    await storage.removeProject(project.metadata.id);
    await assert.rejects(storage.saveState(project.metadata.id, state.runId, 'auto', state, { installGeneration: generation }), /作品已删除/);
    await assert.rejects(storage.unlock(project.metadata.id, 'endings', 'end', generation), /作品已删除/);
    assert.equal(await storage.getProject(project.metadata.id), undefined);
    assert.deepEqual(await global.dexieDB.otomeSaves.where('projectId').equals(project.metadata.id).toArray(), []);
    assert.equal(await global.dexieDB.otomePlayerData.get(project.metadata.id), undefined);
    const reimported = await storage.saveProject(project);
    await assert.rejects(storage.saveState(project.metadata.id, state.runId, 'auto', state, { installGeneration: generation }), /重新导入/);
    await storage.saveState(project.metadata.id, state.runId, 'auto', state, { installGeneration: reimported.installGeneration });
});
