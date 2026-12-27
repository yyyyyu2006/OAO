const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { fixture, current } = require('./chat_request_fixture.cjs');

function load(c, ...names) {
    for (const name of names) {
        const file = path.resolve(current, 'js/modules/' + name + '.js');
        vm.runInContext(fs.readFileSync(file, 'utf8'), c, { filename: file });
    }
}

function offline(...modules) {
    const provider = modules[0] === 'gemini' ? modules.shift() : 'newapi';
    const f = fixture(current, provider, 'uwu', 'private');
    Object.assign(f.c, { structuredClone, crypto, TextDecoder, TextEncoder, Response, AbortSignal, URL });
    load(f.c, 'offline_binding', ...modules.map(name => 'offline_' + name));
    if (modules.includes('prompt')) load(f.c, 'offline_world', 'offline_preset');
    return { ...f, app: f.c.OaoOffline };
}

async function withStore(t, ...modules) {
    const f = modules[0] === 'gemini' ? offline(modules.shift(), 'store', ...modules) : offline('store', ...modules);
    const Dexie = require('dexie');
    const { indexedDB, IDBKeyRange } = require('fake-indexeddb');
    const name = 'offline-' + crypto.randomUUID();
    const source = fs.readFileSync(path.resolve(current, 'js/db.js'), 'utf8');
    const schemas = source.match(/dexieDB\.version\(\d+\)\.stores\(\{[^}]+\}\);/g);
    const old = new Dexie(name, { indexedDB, IDBKeyRange });
    vm.runInNewContext(schemas.filter(s => !s.includes('version(15)')).join('\n'), { dexieDB: old });
    await old.characters.put(f.chat);
    old.close();
    const database = new Dexie(name, { indexedDB, IDBKeyRange });
    f.c.dexieDB = database;
    vm.runInContext(schemas.join('\n'), f.c);
    await database.open();
    t.after(() => database.delete());
    await f.app.store.refresh();
    const member = f.app.binding.create(f.chat);
    const story = f.app.store.create('书店', [member]);
    return { ...f, story, member, database };
}

module.exports = { load, offline, withStore };
