const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const Dexie = require('dexie');
const { indexedDB, IDBKeyRange } = require('fake-indexeddb');
const { webcrypto } = require('node:crypto');

const source = fs.readFileSync(path.join(__dirname, '../js/modules/life_bus.js'), 'utf8');
let serial = 0;

async function createBus() {
    const db = new Dexie(`uvu-life-bus-${Date.now()}-${serial++}`, { indexedDB, IDBKeyRange });
    db.version(1).stores({ globalSettings: 'key', lifeEvents: '&eventId, owner, type, occurredAt, expiresAt, [owner+occurredAt], [owner+type+occurredAt]',
        lifeReceipts: '[owner+consumer+eventId], owner, consumer, eventId, status, leaseUntil',
        lifeDedupe: '[owner+type+dedupeKey], eventId, expiresAt' });
    await db.open();
    class CustomEvent extends Event { constructor(type, init = {}) { super(type); this.detail = init.detail; } }
    const window = { dexieDB: db, crypto: webcrypto, BroadcastChannel: undefined, navigator: {}, EventTarget, Event, CustomEvent };
    vm.runInNewContext(source, { window, globalThis: window, EventTarget, Event, CustomEvent, TextEncoder, Date, Math, JSON, Number, String, Set, Array, Object, Error, RegExp });
    return { db, bus: window.UvULifeBus, window };
}

test('life bus defaults off and preserves role plus archive ownership', async () => {
    const { db, bus } = await createBus();
    const owner = bus.owner({ id: 'char-1', activeArchiveId: 'archive-a' });
    assert.equal(owner, 'char:["char-1","archive-a"]');
    assert.equal(await bus.publish({ owner, type: 'schedule.created', payload: { title: 'walk' } }), null);
    assert.equal(await db.lifeEvents.count(), 0);
    await db.close();
});

test('publish validates event fields, deduplicates, and reads only the matching owner', async () => {
    const { db, bus } = await createBus();
    await bus.saveSettings({ internal: true, chatContext: false });
    const owner = bus.owner({ id: 'char-2', activeArchiveId: 'archive-a' });
    const otherOwner = bus.owner({ id: 'char-2', activeArchiveId: 'archive-b' });
    const input = { owner, type: 'schedule.changed', occurredAt: Date.now(), source: { app: 'calendar', recordId: 'cal-1' },
        dedupeKey: 'cal-1:2', payload: { calendarEventId: 'cal-1', eventRevision: 2, title: 'Walk' } };
    const first = await bus.publish(input);
    const duplicate = await bus.publish(input);
    assert.equal(first.eventId, duplicate.eventId);
    assert.equal((await bus.read(owner)).length, 1);
    assert.equal((await bus.read(otherOwner)).length, 0);
    await assert.rejects(bus.publish({ ...input, payload: { rawChat: 'private' }, dedupeKey: '' }), /事件字段无效/);
    await db.close();
});

test('lease fencing rejects duplicate, expired-worker, and completed claims', async () => {
    const { db, bus } = await createBus();
    await bus.saveSettings({ internal: true });
    const event = await bus.publish({ owner: bus.owner({ id: 'char-3' }), type: 'memo.review.requested', payload: { date: '2026-12-10' } });
    const first = await bus.claim(event, 'memo', 1000);
    assert.ok(first);
    assert.equal(await bus.claim(event, 'memo', 1000), null);
    const row = await db.lifeReceipts.get([event.owner, 'memo', event.eventId]);
    await db.lifeReceipts.put({ ...row, leaseUntil: Date.now() - 1 });
    const second = await bus.claim(event, 'memo', 1000);
    assert.ok(second);
    assert.notEqual(first.token, second.token);
    assert.equal(await bus.complete(first), false);
    assert.equal(await bus.complete(second), true);
    assert.equal(await bus.claim(event, 'memo'), null);
    await db.close();
});


test('bounded reads return newest matching live events without starving recent activity', async () => {
    const { db, bus } = await createBus(); await bus.saveSettings({ internal: true });
    const owner = bus.owner({ id: 'paging', activeArchiveId: 'one' });
    const start = Date.now() - 1000;
    for (let index = 0; index < 20; index++) {
        await bus.publish({ owner, type: index % 2 ? 'schedule.created' : 'social.post.created', occurredAt: start + index,
            payload: index % 2 ? { title: String(index) } : { postId: String(index) } });
    }
    const latest = await bus.read(owner, { limit: 3, types: ['schedule.created'] });
    assert.deepEqual(latest.map(event => event.payload.title), ['15', '17', '19']);
    await db.close();
});

test('payload validation rejects nested executable values and oversized nesting', async () => {
    const { db, bus } = await createBus(); await bus.saveSettings({ internal: true });
    const owner = bus.owner({ id: 'payload' });
    await assert.rejects(bus.publish({ owner, type: 'schedule.created', payload: { title: { nested: new Date() } } }), /事件值无效/);
    let value = 'x'; for (let index = 0; index < 8; index++) value = { nested: value };
    await assert.rejects(bus.publish({ owner, type: 'schedule.created', payload: { title: value } }), /嵌套过深/);
    await db.close();
});

test('life backup round-trips validated, owner-scoped event and state rows', async () => {
    const { bus } = await createBus(); await bus.saveSettings({ internal: true, chatContext: false });
    const owner = bus.owner({ id: 'backup', activeArchiveId: 'one' });
    await bus.publish({ owner, type: 'music.playback.started', payload: { title: 'A' } });
    const backup = await bus.exportData();
    assert.equal(backup.events.length, 1); assert.ok(backup.states.some(item => item.key === 'lifeBusSettings'));
    assert.equal(bus.validateBackup(backup).events[0].payload.title, 'A');
    assert.throws(() => bus.validateBackup({ ...backup, events: [{ ...backup.events[0], owner: 'invalid' }] }), /无效/);
});

test('F-17 cleanup removes expired retries and preserves a newer dedupe entry', async t => {
    const { db, bus } = await createBus();
    t.after(() => db.delete());
    await bus.saveSettings({ internal: true });
    const owner = bus.owner({ id: 'retry-fixture' });
    const input = { owner, type: 'schedule.created', dedupeKey: 'same', payload: { title: '合成事件' } };
    const old = await bus.publish(input);
    const lease = await bus.claim(old, 'cleanup');
    await bus.release(lease, 'retry');
    assert.equal((await db.lifeReceipts.where('eventId').equals(old.eventId).first()).status, 'retry');
    const cutoff = Date.now() - 1;
    await db.lifeEvents.update(old.eventId, { expiresAt: cutoff });
    await db.lifeDedupe.update([owner, input.type, input.dedupeKey], { expiresAt: cutoff });
    const recent = await bus.publish(input);
    assert.notEqual(recent.eventId, old.eventId);
    assert.equal(await bus.cleanup(cutoff), 1);
    assert.equal(await db.lifeEvents.get(old.eventId), undefined);
    assert.equal(await db.lifeReceipts.where('eventId').equals(old.eventId).count(), 0);
    assert.equal((await bus.publish(input)).eventId, recent.eventId);
});

test('one listener failure cannot stop the next event or break deduplication', async () => {
    const { db, bus, window } = await createBus();
    await bus.saveSettings({internal:true});
    let notify;
    window.Dexie = {liveQuery: () => ({subscribe(observer) { notify = observer.next; return {unsubscribe(){}}; }})};
    const seen = [], stop = bus.watch(bus.owner({id:'a',activeArchiveId:'b'}), e => {
        seen.push(e.eventId);
        if (e.eventId === 1) throw Error('sync');
        if (e.eventId === 2) return Promise.reject(Error('async'));
    });
    const rows = [1,2,3].map(eventId => ({eventId,expiresAt:Date.now()+10000}));
    notify(rows); notify(rows); stop(); notify([{eventId:4}]);
    assert.deepEqual(seen,[1,2,3]); db.close();
});
