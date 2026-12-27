const { test } = require('node:test');
const assert = require('node:assert/strict');
const { withStore, load } = require('./helpers/offline_fixture.cjs');

test('upgrade, stale writes, deletion and explicit main-line transfer are atomic', async t => {
    const { app: { store, binding }, chat, story, member, database } = await withStore(t);
    assert.equal((await database.characters.get(chat.id)).persona, '人物设定');
    assert.equal(store.maybe(chat), false);
    binding.link(member, chat, true);
    const first = await store.save(story);
    assert.equal((await store.linked(chat)).id, first.id);
    assert.equal(await store.linked({ ...chat, activeArchiveId: 'elsewhere' }), null);
    const next = await store.save({ ...first, title: '新版' });
    await assert.rejects(store.save(first), /其他窗口/);
    await assert.rejects(store.remove(first), /其他窗口/);
    const other = store.create('分支', [member]);
    await assert.rejects(store.save(other), /互通主线/);
    await assert.rejects(store.save(other, first), /互通主线/);
    const second = await store.save(other, next);
    assert.equal((await store.linked(chat)).id, second.id);
    assert.equal((await store.load(first.id)).members[0].linked, false);
    await store.remove(second);
    assert.equal(await store.linked(chat), null);
    assert.equal((await store.list()).length, 1);
});

test('selective backup, restore, old backup and corrupt input protect story data', async t => {
    const { app: { store }, story, c, database } = await withStore(t);
    Object.assign(c, { Blob, File, atob, runDataPersistence: fn => fn() });
    load(c, 'storage');
    const original = await store.save(story);
    const selection = { offline: true };
    const mediaCache = await c.storageExportMediaCache(c.db, null, null, selection);
    assert.deepEqual(Object.keys(mediaCache.tables).sort(), ['offlinePresets', 'offlineStories']);
    assert.equal((await c.storageExportMediaCache(c.db, null, null, { other: true })).tables.offlineStories, undefined);
    await store.remove(original);
    await c.storageCommitImport(selection, { mediaCache });
    assert.equal((await store.load(original.id)).title, original.title);
    await c.storageCommitImport(selection, { mediaCache: { ...mediaCache, tables: {} } });
    const bad = structuredClone(mediaCache);
    bad.tables.offlineStories[0].floors = [{}];
    await assert.rejects(c.storageCommitImport(selection, { mediaCache: bad }), /线下剧情/);
    assert.equal((await database.offlineStories.count()), 1);
    assert.equal((await store.load(original.id)).title, original.title);
});

test('restoring a backup invalidates active requests and old windows even for a matching archive id', async t => {
    const { app:{store,binding,continuity}, chat, story, member, c } = await withStore(t,'continuity');
    Object.assign(c,{Blob,File,atob,runDataPersistence:fn=>fn()});
    load(c,'storage');
    binding.link(member,chat,true);
    const old = await store.save(story);
    const ticket = await continuity.capture(chat);
    const selection = {offline:true};
    const mediaCache = await c.storageExportMediaCache(c.db,null,null,selection);
    await c.storageCommitImport(selection,{mediaCache});
    assert.equal(continuity.current(ticket),false);
    await assert.rejects(store.save({...old,title:'旧页面写入'}),/已在其他窗口/);
    const fresh = await store.linked(chat);
    assert.equal(fresh.title,old.title);
    assert.notEqual(fresh.stamp,old.stamp);
    const captured = await continuity.capture(chat);
    assert.ok(captured);
    await c.storageCommitImport({replaceAll:true},{mediaCache:{version:1,characters:[],groups:[],tables:{}}});
    assert.equal(continuity.current(captured),true);
});

test('interrupted multi-table restore rolls back both the original stories and presets',async t=>{
    const { app:{store,preset},story,c,database }=await withStore(t,'prompt');
    Object.assign(c,{Blob,File,atob,runDataPersistence:fn=>fn()});
    load(c,'storage');
    const custom=preset.parse({name:'原预设',prompts:[{identifier:'main',content:'原文'}]});
    story.presetId=custom.id;
    const old=await store.save(story,null,custom);
    const selection={offline:true};
    const mediaCache=await c.storageExportMediaCache(c.db,null,null,selection);
    mediaCache.tables.offlineStories[0].title='导入中断';
    const stop=()=>{ throw new Error('模拟恢复中断'); };
    mediaCache.tables.offlinePresets[0].name='新的预设';
    database.offlinePresets.hook('creating',stop);
    try { await assert.rejects(c.storageCommitImport(selection,{mediaCache}),/模拟恢复中断/); }
    finally { database.offlinePresets.hook('creating').unsubscribe(stop); }
    assert.equal((await store.load(old.id)).title,old.title);
    assert.equal((await database.offlinePresets.get(custom.id)).name,'原预设');
});
