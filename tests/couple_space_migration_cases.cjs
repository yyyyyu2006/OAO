const assert = require('node:assert/strict');
require('fake-indexeddb/auto');
global.Dexie = require('dexie');
global.crypto = require('node:crypto').webcrypto;

const legacy = new global.Dexie('uvu-couple-space-v1');
legacy.version(1).stores({
    spaces: '&id, [characterId+archiveId], characterId, archiveId, status, updatedAt',
    events: '&id, spaceId, kind, actor, occurredAt, localDate, visibility, opId, [spaceId+occurredAt]',
    ledger: '&id, spaceId, opId, resource, occurredAt, localDate, [spaceId+resource]',
    wishes: '&id, spaceId, category, status, createdAt',
    anniversaries: '&id, spaceId, date, createdAt',
    letters: '&id, spaceId, sender, recipient, createdAt, openAtUtc, status'
});

(async () => {
    await legacy.open();
    await legacy.spaces.add({ id: 'legacy-space', characterId: 'legacy-char', archiveId: 'legacy-archive', status: 'active', startDate: '2026-01-01', settings: { roleParticipationEnabled: false } });
    await legacy.events.add({ id: 'legacy-event', spaceId: 'legacy-space', content: '保留的旧记录', visibility: 'public' });
    legacy.close();

    require('../js/modules/couple_space_storage.js');
    const upgraded = await global.UvUCoupleSpaceStorage.open();
    try {
        assert.equal(upgraded.verno, 3);
        assert.deepEqual(upgraded.tables.map(table => table.name).sort(), ['anniversaries', 'events', 'ledger', 'letters', 'requests', 'spaces', 'wishes']);
        assert.deepEqual(upgraded.requests.schema.indexes.map(index => index.name), ['spaceId', 'sourceId', 'status', 'createdAt', 'batchKind', 'batchLeaderId', 'batchDueAt', 'batchHardDueAt', 'batchLocalDate']);
        assert.equal((await upgraded.spaces.get('legacy-space')).characterId, 'legacy-char');
        assert.equal((await upgraded.events.get('legacy-event')).content, '保留的旧记录');
        const request = { id: 'post-upgrade-request', spaceId: 'legacy-space', sourceId: 'legacy-event', status: 'pending', createdAt: new Date().toISOString() };
        await upgraded.requests.add(request);
        assert.equal((await upgraded.requests.get(request.id)).sourceId, 'legacy-event');
        console.log('migration pass');
    } finally {
        upgraded.close();
        await new global.Dexie('uvu-couple-space-v1').delete();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
