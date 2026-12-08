const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function fixture() {
    const blobs = [], downloads = [], toasts = [], imports = [];
    const elements = new Map();
    const element = id => {
        if (!elements.has(id)) elements.set(id, { value: id === 'storage-export-format' ? 'ee' : '', classList: { add() {}, remove() {} } });
        return elements.get(id);
    };
    const c = vm.createContext({ console: { warn() {}, error() {} }, window: { confirm: () => true }, structuredClone, Blob, File, Response,
        CompressionStream, DecompressionStream, ReadableStream, TextEncoder, setTimeout() {}, showToast: text => toasts.push(text),
        document: { addEventListener() {}, getElementById: element, body: { appendChild() {} },
            createElement: () => ({ click() { downloads.push(this.download); }, remove() {} }) },
        URL: { createObjectURL(blob) { blobs.push(blob); return 'blob:test'; }, revokeObjectURL() {} } });
    for (const file of ['db.js', 'modules/storage.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', file), 'utf8'), c);
    c.db.characters = [{ id: 'c', persona: 'original persona', history: [{ id: 'm', content: 'private history' }] }];
    c.storageCommitImport = async (selection, modules) => imports.push({ selection, modules });
    vm.runInContext('Object.keys(selectedModules).forEach(key => selectedModules[key] = key === "contacts"); Object.keys(selectedImportModules).forEach(key => selectedImportModules[key] = key === "worldbooks");', c);
    return { c, blobs, downloads, toasts, imports, element };
}

function socialFixture() {
    const f = fixture();
    f.c.window = f.c;
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/modules/moments_social.js'), 'utf8'), f.c);
    f.element('storage-export-format').value = 'json';
    return f;
}

test('JSON and compressed chat-only backups restore each archive’s pat frequency with its events', async () => {
    for (const format of ['json', 'ee']) {
        const f = fixture();
        const settings = { immediateResponseEnabled: true, immediateResponseFrequency: 'frequent',
            userSuffixes: ['的肩膀'], selectedUserSuffix: '的肩膀' };
        const event = { id: 'pat', role: 'user', content: '[system-display:你拍了拍角色的肩膀]', isPatPatEvent: true,
            patPat: { direction: 'user-to-char', initiatorId: 'user_me', targetId: 'c', suffix: '的肩膀' } };
        Object.assign(f.c.db.characters[0], { activeArchiveId: 'current', history: [event], patPatSettings: settings,
            archives: [{ id: 'current', data: {} }, { id: 'old', data: { history: [], patPatSettings: {
                ...settings, immediateResponseFrequency: 'occasional'
            } } }] });
        f.element('storage-export-format').value = format;
        vm.runInContext('Object.keys(selectedModules).forEach(key => selectedModules[key] = key === "chats");', f.c);
        await f.c.handleExport();
        assert.equal(f.downloads.length, 1, f.toasts.at(-1));
        const restored = await f.c.storageReadBackup(new File([f.blobs[0]], 'pat.' + format), { chats: true });
        f.c.db.characters = [{ id: 'c', history: [] }];
        const merged = f.c.storagePrepareImport({ chats: true }, restored).characters[0];
        assert.deepEqual(structuredClone(merged.patPatSettings), settings);
        assert.deepEqual(structuredClone(merged.history[0]), event);
        assert.equal(merged.archives[1].data.patPatSettings.immediateResponseFrequency, 'occasional');
    }
});

test('old millisecond IDs can repeat without blocking a lossless social backup roundtrip', async () => {
    const f = socialFixture();
    const legacy = { momentsSocial: f.c.UvUMoments.settings({}), moments: [
        { id: 'moment_1700000000000', content: 'one', comments: [
            { id: 'comment_1700000000000', author: 'old', content: 'first' },
            { id: 'comment_1700000000000', author: 'old', content: 'second' }
        ] },
        { id: 'moment_1700000000000', content: 'two', comments: [] }
    ] };
    Object.assign(f.c.db.characters[0], structuredClone(legacy));
    f.c.db.characters[0].archives = [{ id: 'old', data: structuredClone(legacy) }];
    vm.runInContext('Object.keys(selectedModules).forEach(key => selectedModules[key] = ["contacts", "chats"].includes(key));', f.c);
    const before = JSON.stringify(f.c.db.characters);
    await f.c.handleExport();
    assert.equal(f.downloads.length, 1, f.toasts.at(-1));
    const modules = JSON.parse(await f.blobs[0].text()).modules;
    assert.doesNotThrow(() => f.c.storageValidateModules(modules));
    const prepared = f.c.storagePrepareImport({ contacts: true, chats: true }, modules);
    assert.deepEqual(JSON.parse(JSON.stringify(prepared.characters[0].moments)), legacy.moments);
    assert.deepEqual(JSON.parse(JSON.stringify(prepared.characters[0].archives[0].data.moments)), legacy.moments);
    assert.equal(JSON.stringify(f.c.db.characters), before);
});

test('a broken archived social link cannot prevent exporting the original data for recovery', async () => {
    const f = socialFixture();
    const data = { momentsSocial: f.c.UvUMoments.settings({}), moments: [{ id: 'p', content: 'original', comments: [
        { id: 'c', content: 'preserve', replyToCommentId: 'missing', authorRef: { kind: 'user', id: 'c' } }
    ] }] };
    f.c.db.characters[0].archives = [{ id: 'old', data }];
    vm.runInContext('Object.keys(selectedModules).forEach(key => selectedModules[key] = ["contacts", "chats"].includes(key));', f.c);
    const before = JSON.stringify(f.c.db.characters);
    await f.c.handleExport();
    assert.equal(f.downloads.length, 1, f.toasts.at(-1));
    const exported = JSON.parse(await f.blobs[0].text());
    assert.deepEqual(exported.modules.characters[0].archives[0].data.moments, data.moments);
    assert.match(exported.backupManifest.warnings[0], /characters\[0\]\.archives\[0\]\.data\.moments\[0\]\.comments\[0\]\.replyToCommentId/);
    assert.match(f.toasts.at(-1), /导出成功.*导入/);
    assert.throws(() => f.c.storageValidateModules(exported.modules), /characters\[0\]\.archives\[0\]\.data\.moments\[0\]\.comments\[0\]\.replyToCommentId/);
    assert.equal(JSON.stringify(f.c.db.characters), before);
});

test('stable social identities, ambiguous reply IDs and malformed settings remain rejected', () => {
    const f = socialFixture(), config = f.c.UvUMoments.settings({});
    for (const moments of [
        [{ id: 'p', content: 'one', authorRef: { kind: 'character', id: 'c' } }, { id: 'p', content: 'two' }],
        [{ id: 'moment_1700000000000', content: 'one', authorRef: { kind: 'character', id: 'c' } }, { id: 'moment_1700000000000', content: 'two' }],
        [{ id: 'p', content: 'one' }, { id: 'p', content: 'two' }],
        [{ id: 'p', content: 'one', comments: [{ id: 'same', content: 'one' }, { id: 'same', content: 'two' }, { id: 'reply', content: 'reply', replyToCommentId: 'same' }] }]
    ]) assert.throws(() => f.c.storageValidateModules({ characters: [{ id: 'c', momentsSocial: config, moments }] }), /moments/);
    for (const linked of [{ history: [{ id: 'm', content: 'event', momentSource: { postId: 'moment_1700000000000' } }] },
        { memoryJournals: [{ momentId: 'moment_1700000000000', content: 'reviewed' }] }]) {
        assert.throws(() => f.c.storageValidateModules({ characters: [{ id: 'c', momentsSocial: config, ...linked,
            moments: [{ id: 'moment_1700000000000', content: 'one' }, { id: 'moment_1700000000000', content: 'two' }] }] }), /moments\[1\]\.id/);
    }
    assert.throws(() => f.c.storageValidateModules({ characters: [{ id: 'c', momentsSocial: { ...config, enabled: 'yes' } }] }), /momentsSocial.*动态设置/);
});

test('JSON export needs no compression API and contains only selected categories', async () => {
    const f = fixture(); f.element('storage-export-format').value = 'json';
    f.c.CompressionStream = undefined;
    await f.c.handleExport();
    assert.match(f.downloads[0], /[.]json$/);
    const data = JSON.parse(await f.blobs[0].text());
    assert.equal(data.modules.characters[0].persona, 'original persona');
    assert.equal(data.modules.characters[0].history, undefined);
    assert.equal(data.modules.cotPresets, undefined);
    assert.equal(data.modules.apiSettings, undefined);
});

test('contact-only backup excludes private memo evidence while chat backup preserves it', async () => {
    const f=fixture();f.element('storage-export-format').value='json';
    f.c.db.characters[0].characterMemos={notes:[{id:'memo',fact:'private habit',sources:[{quote:'private evidence'}]}]};
    f.c.db.characters[0].archives=[{id:'old',data:{characterMemos:{notes:[{id:'archived-memo',fact:'archived private habit'}]}}}];
    await f.c.handleExport();const contacts=JSON.parse(await f.blobs[0].text());
    assert.equal(contacts.modules.characters[0].characterMemos,undefined);
    assert.equal(contacts.modules.characters[0].archives,undefined);
    vm.runInContext('Object.keys(selectedModules).forEach(key => selectedModules[key] = key === "chats");',f.c);
    await f.c.handleExport();const chats=JSON.parse(await f.blobs[1].text());
    assert.equal(chats.modules.characters[0].characterMemos.notes[0].fact,'private habit');
    assert.equal(chats.modules.characters[0].archives[0].data.characterMemos.notes[0].fact,'archived private habit');
    const imported=f.c.storagePrepareImport({contacts:true},{characters:[{id:'c',persona:'updated',characterMemos:{notes:[{fact:'unselected import'}]}}]});
    assert.equal(imported.characters[0].persona,'updated');assert.equal(imported.characters[0].characterMemos.notes[0].fact,'private habit');
    assert.equal(imported.characters[0].archives[0].data.characterMemos.notes[0].fact,'archived private habit');
    assert.equal(f.c.db.characters[0].characterMemos.notes[0].sources[0].quote,'private evidence');
});

test('selected media galleries are frozen before asynchronous vector materialization', async () => {
    const f=fixture();f.element('storage-export-format').value='json';f.c.db.characters[0].gallery=[{url:'before'}];
    vm.runInContext('Object.keys(selectedModules).forEach(key => selectedModules[key] = ["chats","other"].includes(key));',f.c);
    f.c.VectorMemoryTools={portableExport:async()=>{f.c.db.characters[0].gallery=[{url:'after'}];}};
    await f.c.handleExport();const data=JSON.parse(await f.blobs[0].text());
    assert.equal(data.modules.mediaCache.characters[0].gallery[0].url,'before');
});

test('chat export materializes independent vector cache only when chat and index export selected', async () => {
    const f = fixture(); let calls = 0;
    f.c.VectorMemoryTools = { portableExport: async modules => { calls++; modules.characters[0].memoryVectorIndex = { fromCache: true }; } };
    vm.runInContext('Object.keys(selectedModules).forEach(key => selectedModules[key] = key === "chats");', f.c);
    f.element('storage-export-format').value = 'json';
    await f.c.handleExport(); assert.equal(calls, 1);
    const data = JSON.parse(await f.blobs[0].text()); assert.equal(data.modules.characters[0].memoryVectorIndex.fromCache, true);
    f.element('storage-export-vector-index').checked = false;
    await f.c.handleExport(); assert.equal(calls, 1);
});

test('backup snapshots selected data before awaiting external vector materialization', async () => {
    const f = fixture(); f.element('storage-export-format').value = 'json';
    f.c.db.worldBooks = [{ id: 'w', content: 'before' }]; f.c.db.apiSettings = { model: 'before' };
    f.c.db.myPersonaPresets = [{ id: 'p', content: 'before' }];
    vm.runInContext('Object.keys(selectedModules).forEach(key => selectedModules[key] = ["chats", "settings", "worldbooks", "personas"].includes(key));', f.c);
    let resume; const paused = new Promise(resolve => { resume = resolve; });
    f.c.VectorMemoryTools = { portableExport: async () => paused };
    const exporting = f.c.handleExport();
    f.c.db.characters[0].history[0].content = 'after';
    f.c.db.worldBooks[0].content = 'after'; f.c.db.apiSettings.model = 'after';
    f.c.db.myPersonaPresets[0].content = 'after';
    resume(); await exporting;
    const data = JSON.parse(await f.blobs[0].text());
    assert.equal(data.modules.characters[0].history[0].content, 'private history');
    assert.equal(data.modules.worldBooks[0].content, 'before');
    assert.equal(data.modules.apiSettings.model, 'before');
    assert.equal(data.modules.myPersonaPresets[0].content, 'before');
});

test('derived memory and speech settings reject malformed nested backup values', () => {
    const f = fixture();
    for (const value of [
        { characters: [{ id: 'c', autoMemorySettings: { vectorChunkMaxTokens: 'oops' } }] },
        { characters: [{ id: 'c', autoMemorySettings: { vectorExternalIndex: 'yes' } }] },
        { vectorMemoryApiSettings: { rewriteKey: {} } },
        { minimaxTtsSettings: { speech: { cacheMiB: -1 } } },
        { minimaxTtsSettings: { speech: { normalization: 'unsupported' } } },
        { minimaxTtsSettings: { speech: { subtitleType: 'unsupported' } } },
        { minimaxTtsSettings: { profiles: { c: { directorMode: 'unknown' } } } },
        { minimaxTtsSettings: { pronunciation: [{}] } }
    ]) assert.throws(() => f.c.storageValidateModules(value));
    assert.doesNotThrow(() => f.c.storageValidateModules({ characters: [{ id: 'c' }], minimaxTtsSettings: { voiceId: 'old' } }));
    assert.doesNotThrow(() => f.c.storageValidateModules({ minimaxTtsSettings: { speech: { autoStream: true, latexRead: true,
        subtitles: true, normalization: 'quality', subtitleType: 'word_streaming' } } }));
});

test('EE export remains gzip JSON; unsupported compression falls back to JSON', async () => {
    const f = fixture(); await f.c.handleExport();
    assert.match(f.downloads[0], /[.]ee$/);
    assert.equal(f.blobs[0].type, 'application/octet-stream');
    const json = await new Response(f.blobs[0].stream().pipeThrough(new DecompressionStream('gzip'))).json();
    assert.equal(json.modules.characters[0].persona, 'original persona');
    const legacy = fixture(); legacy.c.CompressionStream = undefined;
    await legacy.c.handleExport();
    assert.match(legacy.downloads[0], /[.]json$/);
    assert.equal(JSON.parse(await legacy.blobs[0].text()).modules.characters[0].id, 'c');
});

test('old raw JSON, modules JSON and uppercase EE import using independent import selection', async () => {
    const modules = { worldBooks: [{ id: 'w', content: 'world text' }] };
    for (const kind of ['raw', 'json', 'ee']) {
        const f = fixture();
        const data = new Blob([JSON.stringify(kind === 'raw' ? modules : { version: 'old', modules })]);
        const body = kind === 'ee' ? await new Response(data.stream().pipeThrough(new CompressionStream('gzip'))).blob() : data;
        const file = new File([body], kind === 'ee' ? 'old.EE' : 'old.json');
        await f.c.handleImport({ target: { files: [file], value: 'selected' } });
        assert.equal(f.imports.length, 1);
        assert.equal(f.imports[0].modules.worldBooks[0].content, 'world text');
        assert.equal(f.imports[0].selection.worldbooks, true);
        assert.equal(f.imports[0].selection.contacts, false);
    }
});

test('import downloads a selected-category recovery copy before committing the incoming backup', async () => {
    const f = fixture();
    f.element('storage-backup-progress');
    const incoming = new File([JSON.stringify({ modules: { worldBooks: [{ id: 'new', content: 'incoming' }] } })], 'incoming.json');
    await f.c.handleImport({ target: { files: [incoming], value: 'selected' } });
    assert.equal(f.imports.length, 1);
    assert.match(f.downloads[0], /UwU_PreImport_Recovery_.*\.json/);
    const recovery = JSON.parse(await f.blobs[0].text());
    assert.equal(recovery.backupManifest.recoveryCopy, true);
    assert.deepEqual(recovery.backupManifest.categories, ['worldbooks']);
    assert.deepEqual(JSON.parse(JSON.stringify(recovery.modules.worldBooks)), []);
});

test('recovery-copy download failure stops import before persistence', async () => {
    const f = fixture();
    f.c.URL.createObjectURL = () => { throw new Error('storage unavailable'); };
    await f.c.handleImport({ target: { files: [new File(['{"worldBooks":[]}'], 'incoming.json')], value: 'selected' } });
    assert.equal(f.imports.length, 0);
    assert.match(f.toasts.at(-1), /恢复副本|导入失败/);
});

test('declining recovery-copy confirmation leaves imported data uncommitted', async () => {
    const f = fixture();
    let confirmations = 0;
    f.c.window.confirm = () => { confirmations++; return false; };
    await f.c.handleImport({ target: { files: [new File(['{"worldBooks":[]}'], 'incoming.json')], value: 'selected' } });
    assert.equal(confirmations, 1);
    assert.equal(f.imports.length, 0);
    assert.match(f.toasts.at(-1), /已取消导入/);
});

test('unsupported EE decompression explains the JSON alternative without changing data', async () => {
    const f = fixture(); f.c.DecompressionStream = undefined;
    const input = { files: [new File(['gzip'], 'backup.ee')], value: 'selected' };
    await f.c.handleImport({ target: input });
    assert.equal(f.imports.length, 0);
    assert.match(f.toasts.at(-1), /不支持解压.*json/);
    assert.equal(input.value, '');
    assert.equal(f.c.db.characters[0].persona, 'original persona');
});

test('chat backup carries the active archive vector index without changing prompt fields', async () => {
    const f = fixture();
    f.c.db.characters[0].memoryVectorIndex = { note: { version: 2, chunks: [{ key: 'h', start: 0, end: 4, vector: [1, 0] }] } };
    const exported = f.c.storageExportChat(f.c.db.characters[0], true, true);
    assert.deepEqual(exported.memoryVectorIndex.note.chunks[0].vector, [1, 0]);
    assert.equal(exported.persona, 'original persona');
    assert.equal(exported.history[0].content, 'private history');
});

test('streamed backup JSON matches the normal JSON structure', async () => {
    const f = fixture();
    const value = { modules: { characters: [{ id: 'c', text: '中文😀', longText: 'a'.repeat(16383) + '😀中文', optional: undefined }],
        array: [null, undefined, true], settings: { enabled: true, skipped: { toJSON() {} } } } };
    const stream = f.c.storageJsonStream(value);
    assert.ok(stream);
    assert.deepEqual(await new Response(stream).json(), JSON.parse(JSON.stringify(value)));
});

test('settings backup includes complete MiniMax voice configuration and excludes bridge credentials', async () => {
    const f = fixture(); f.element('storage-export-format').value = 'json';
    const voice = { endpoint: 'https://voice.test/v1/t2a_v2', apiKey: 'voice-key', groupId: 'group', model: 'speech-2.8-hd', voiceId: 'voice', speed: 1.2, pitch: -2, extension: { future: true } };
    voice.director = { enabled: true, endpoint: 'https://director.test', apiKey: 'director-key', model: 'model', contextMessages: 12, timeoutSec: 12, prompt: 'natural' };
    f.c.db.minimaxTtsSettings = voice;
    f.c.db.uvuStoryBridgeSettings = { pairingToken: 'PAIRING-SECRET', adminToken: 'ADMIN-SECRET' };
    vm.runInContext('Object.keys(selectedModules).forEach(key => selectedModules[key] = key === "settings");', f.c);
    await f.c.handleExport();
    const data = JSON.parse(await f.blobs[0].text());
    assert.deepEqual(data.modules.minimaxTtsSettings, voice);
    assert.equal(data.modules.uvuStoryBridgeSettings, undefined);
    assert.ok(!JSON.stringify(data).includes('PAIRING-SECRET'));
    assert.ok(!JSON.stringify(data).includes('ADMIN-SECRET'));
});

test('voice director imports validate nested types while accepting legacy voice settings', () => {
    const f = fixture();
    assert.doesNotThrow(() => f.c.storageValidateModules({ minimaxTtsSettings: { voiceId: 'legacy' } }));
    for (const director of [[], { enabled: 'true' }, { apiKey: {} }, { contextMessages: 'twelve' }, { prompt: [] }]) {
        assert.throws(() => f.c.storageValidateModules({ minimaxTtsSettings: { director } }), /director/);
    }
});


test('1900 and current group-only members retain null original character links', () => {
    const f=fixture();
    const modules={groups:[{id:'g',members:[{id:'member',originalCharId:null,realName:'群友',persona:'原设定'}],history:[{content:'消息'}]}]};
    assert.doesNotThrow(()=>f.c.storageValidateModules(modules));
    assert.equal(modules.groups[0].members[0].originalCharId,null);
    modules.groups[0].members[0].originalCharId={bad:true};assert.throws(()=>f.c.storageValidateModules(modules),/originalCharId/);
});


test('important date v2 survives settings backup JSON and EE with recurrence and private permissions', async () => {
 const f=fixture();vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/modules/calendar_core.js'),'utf8'),f.c);
 const C=f.c.window.UvUCalendar, data=C.state();data.version=2;
 data.events.push({id:'important-1',owner:'user',title:'生日',start:'2000-02-29',end:'2000-02-29',time:'',endTime:'',kind:'birthday',anchorDate:'2000-02-29',yearlyMonthDay:'02-29',leapDayPolicy:'feb28',showAnniversaryCount:false,shareWithChat:false,repeat:'yearly',until:'',except:['2027-02-28'],note:'private',location:'',color:'#9bbde3',locked:false,status:'planned',source:'manual',rev:1});
 f.c.db.calendarData=data;vm.runInContext('Object.keys(selectedModules).forEach(key => selectedModules[key] = key === "settings");',f.c);
 for(const format of ['json','ee']) {
  f.element('storage-export-format').value=format;await f.c.handleExport();
  const result=await f.c.storageReadBackup(new File([f.blobs.at(-1)],'important.'+format),{settings:true});
  assert.equal(result.calendarData.version,2);assert.equal(result.calendarData.events[0].yearlyMonthDay,'02-29');
  assert.equal(result.calendarData.events[0].shareWithChat,false);assert.equal(result.calendarData.events[0].except[0],'2027-02-28');
  assert.doesNotThrow(()=>f.c.storageValidateModules(result));
  const prepared=f.c.storagePrepareImport({settings:true},result);assert.equal(prepared.calendarData.events[0].anchorDate,'2000-02-29');
 }
 const before=JSON.stringify(f.c.db.calendarData);const future=structuredClone(data);future.version=999;
 assert.throws(()=>f.c.storageValidateModules({calendarData:future}),/版本/);assert.equal(JSON.stringify(f.c.db.calendarData),before);
 data.version=3;data.events[0].shareWithChat=true;data.events[0].shareTargets=['char:["recipient","archive-one"]'];
 for(const format of ['json','ee']) {
  f.element('storage-export-format').value=format;await f.c.handleExport();
  const result=await f.c.storageReadBackup(new File([f.blobs.at(-1)],'recipients.'+format),{settings:true});
  assert.equal(result.calendarData.version,3);assert.equal(result.calendarData.events[0].shareTargets[0],'char:["recipient","archive-one"]');
  assert.doesNotThrow(()=>f.c.storageValidateModules(result));
  const prepared=f.c.storagePrepareImport({settings:true},result);assert.equal(prepared.calendarData.events[0].shareTargets[0],'char:["recipient","archive-one"]');
  result.calendarData.events[0].shareTargets=['user'];assert.throws(()=>f.c.storageValidateModules(result),/同步对象/);
 }
});
test('calendar records export with settings and old backups preserve existing calendar', async () => {
    const f=fixture(); for(const name of ['calendar_core.js','calendar_chat.js']) vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/modules',name),'utf8'),f.c);
    const C=f.c.window.UvUCalendar;f.c.db.calendarData=C.state();f.c.db.calendarData.moods.push({id:'m',owner:'user',date:'2026-11-07',mood:'happy',color:'#171719',note:'test',at:10,source:'manual'});
    vm.runInContext('Object.keys(selectedModules).forEach(key => selectedModules[key] = key === "settings");',f.c);
    f.element('storage-export-format').value='json';await f.c.handleExport();const json=JSON.parse(await f.blobs[0].text());assert.equal(json.modules.calendarData.moods[0].note,'test');
    assert.doesNotThrow(()=>f.c.storageValidateModules(json.modules));assert.equal(f.c.storagePrepareImport({settings:true},json.modules).calendarData.moods.length,1);
    const before=JSON.stringify(f.c.db.calendarData);assert.equal(f.c.storagePrepareImport({settings:true},{apiSettings:{}}).calendarData,undefined);assert.equal(JSON.stringify(f.c.db.calendarData),before);
    assert.throws(()=>f.c.storageValidateModules({calendarData:{...json.modules.calendarData,events:{}}}),/结构/);
    const card={id:'c',role:'user',content:'日历分享',type:'calendar',calendar:{version:1,title:'日程',date:'2026-11-07',text:'散步'}};assert.doesNotThrow(()=>f.c.storageValidateModules({characters:[{id:'x',history:[card]}]}));card.calendar.date='2026-02-30';assert.throws(()=>f.c.storageValidateModules({characters:[{id:'x',history:[card]}]}),/日期/);
});

 test('renamed EE TXT and gzip signature imports preserve legacy backup contents', async () => {
    const raw = new Blob([JSON.stringify({ modules: { worldBooks: [{ id: 'w', content: 'restored' }] } })]);
    const gzip = await new Response(raw.stream().pipeThrough(new CompressionStream('gzip'))).blob();
    for (const name of ['backup.ee.txt', 'backup.ee (1).txt', 'renamed.txt']) {
        const f = fixture(); await f.c.handleImport({ target: { files: [new File([gzip], name)], value: 'chosen' } });
        assert.equal(f.imports.length, 1, name); assert.equal(f.imports[0].modules.worldBooks[0].content, 'restored');
    }
 });

test('optional checksums survive EE export and corrupt fallback imports never reach persistence',async()=>{
    const f=fixture();f.c.crypto=require('node:crypto').webcrypto;f.c.setTimeout=setTimeout;vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/modules/backup_integrity.js'),'utf8'),f.c);
    f.element('storage-export-integrity').checked=true;await f.c.handleExport();assert.equal(f.downloads.length,1);assert.match(f.downloads[0],/\.ee$/);
    const json=JSON.parse(await new Response(f.blobs[0].stream().pipeThrough(new DecompressionStream('gzip'))).text());assert.equal(json.backupManifest.integrity.algorithm,'SHA-256');
    const restored=await f.c.storageReadBackup(new File([f.blobs[0]],'test.ee'),{contacts:true});assert.equal(restored.characters[0].persona,'original persona');
    vm.runInContext('Object.keys(selectedImportModules).forEach(key => selectedImportModules[key] = key === "contacts");',f.c);
    json.modules.characters[0].persona='corrupted';await f.c.handleImport({target:{files:[new File([JSON.stringify(json)],'broken.json')],value:'chosen'}});
    assert.equal(f.imports.length,0);assert.match(f.toasts.at(-1),/characters/);assert.equal(f.c.db.characters[0].persona,'original persona');
});
test('fallback and worker checksum scope both verify only selected categories',async()=>{
 const f=fixture();f.c.crypto=require('node:crypto').webcrypto;f.c.setTimeout=setTimeout;vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/modules/backup_integrity.js'),'utf8'),f.c);
 const modules={characters:[{id:'c',persona:'old'}],worldBooks:[{id:'w',content:'valid'}]},integrity=await f.c.UvUBackupIntegrity.create(modules);modules.characters[0].persona='changed';
 const file=new File([JSON.stringify({modules,backupManifest:{integrity}})],'test.json');assert.equal((await f.c.storageReadBackup(file,{worldbooks:true})).worldBooks[0].id,'w');await assert.rejects(f.c.storageReadBackup(file,{contacts:true}),/characters/);
});
