
const assert = require('node:assert/strict');
const test = require('node:test');
const Dexie = require('dexie');
const { indexedDB, IDBKeyRange } = require('fake-indexeddb');

const load = () => Promise.all([
    import('../js/modules/cinema/media.js'),
    import('../js/modules/cinema/session.js'),
    import('../js/modules/cinema/storage.js'),
    import('../js/modules/cinema/ai.js')
]);

test('cinema timer waits for 60 seconds of actual foreground playback independently of speed',async () => {
    const [, {watchTick,WATCH_INTERVAL}] = await load();
    const session = {watch:0,left:WATCH_INTERVAL,lastTick:0,lastMediaTime:0,speed:2};
    for (let i=1;i<240;i++) assert.equal(watchTick(session,i*250,i/2,true,true),false);
    assert.equal(session.left,.25);
    assert.equal(watchTick(session,60_000,120,true,true),true);
    assert.equal(session.watch,60);
    session.left = WATCH_INTERVAL;
    assert.equal(watchTick(session,60_250,120,false,true),false);
    assert.equal(watchTick(session,91_000,120,true,true),false);
    assert.equal(watchTick(session,91_250,200,true,true),false);
    assert.equal(watchTick(session,91_500,200,true,true),false);
    assert.equal(watchTick(session,91_750,200.5,true,false),false);
    assert.equal(session.left,60);
    assert.equal(session.watch,60.25);
});

test('cinema subtitle alignment handles offset, overlap, BOM and past-only model context',async () => {
    const [{parseCues,currentCues}] = await load();
    const cues = parseCues('\uFEFFWEBVTT\r\n\r\n00:01.200 --> 00:03.000 align:start\r\n<u>第一句</u>\r\n\r\n2\r\n00:00:02,000 --> 00:00:05,000\r\n第二句\r\n\r\n00:06.200 --> 00:07.000\r\n未来\r\n\r\n00:12.000 --> 00:08.000\r\n无效');
    assert.deepEqual(cues,[[1.2,3,'第一句'],[2,5,'第二句'],[6.2,7,'未来']]);
    const subtitle = {cues,offsetSec:1};
    assert.equal(currentCues(subtitle,3.6),'第一句\n第二句');
    assert.equal(currentCues(subtitle,6.1),'');
    assert.equal(currentCues(subtitle,6.1,true),'第一句\n第二句');
});

test('cinema embeds only canonical provider videos and drops signed URLs from backup',async () => {
    const [{parseLink},,{validateCinemaBackup}] = await load();
    assert.equal(parseLink('https://youtu.be/abcdefghijk?t=4').url,'https://www.youtube.com/watch?v=abcdefghijk');
    assert.equal(parseLink('https://www.bilibili.com/video/BV1xx411c7mD?p=2').page,2);
    for (const bad of ['http://host.tld/video.mp4','javascript:alert(1)','https://youtu.be.evil.test/abcdefghijk','https://name:pass@host.test/video.mp4']) {
        assert.throws(() => parseLink(bad));
    }
    const url = 'https://media.test/video.mp4?token=secret';
    assert.equal(parseLink(url).sessionOnly,true);
    const data = {version:1,movies:[{id:'m',kind:'direct',url}],subtitles:[],playback:[],tickets:[]};
    assert.throws(() => validateCinemaBackup(data),/不可持久化/);
    data.movies[0] = {id:'m',kind:'direct',title:'重选续播',file:'must not persist'};
    assert.doesNotMatch(JSON.stringify(validateCinemaBackup(data)),/must not persist/);
    data.subtitles.push({movieId:'unknown',cues:[]});
    assert.throws(() => validateCinemaBackup(data),/所属影片/);
});

test('cinema IndexedDB separates archive progress, merges backups and excludes sync jobs',async () => {
    const [,,storage] = await load();
    const prev = globalThis.Dexie;
    Dexie.dependencies.indexedDB = indexedDB;
    Dexie.dependencies.IDBKeyRange = IDBKeyRange;
    globalThis.Dexie = Dexie;
    try {
        const db = await storage.openCinema();
        const owner = {characterId:'char',archiveId:'a',movieId:'m'};
        const movie = {id:'m',kind:'file',source:'local',fileName:'m.webm',size:400,title:'短片',updatedAt:3};
        await storage.saveMovie(db,movie,{movieId:'m',cues:[[0,1,'开始']],format:'srt',offsetSec:0});
        await storage.saveProgress(db,{...owner,positionSec:6,sessionStartedAt:100,updatedAt:120});
        await storage.saveProgress(db,{...owner,positionSec:9,sessionStartedAt:90,updatedAt:130});
        await storage.saveProgress(db,{...owner,archiveId:'b',positionSec:2,sessionStartedAt:90,updatedAt:130});
        assert.equal((await db.playback.get(['char','a','m'])).positionSec,6);
        assert.equal((await db.playback.get(['char','b','m'])).positionSec,2);
        await db.sync.add({ticketId:'ticket',destination:'memory',status:'writing'});
        const snapshot = await storage.exportCinema({includeSubtitles:true});
        assert.equal(snapshot.subtitles.length,1);
        assert.equal(snapshot.sync,undefined);
        assert.equal((await storage.exportCinema()).subtitles.length,0);
        await storage.importCinema({...snapshot,movies:[{...movie,title:'过时',updatedAt:2}]});
        assert.equal((await db.movies.get('m')).title,'短片');
        assert.equal(await db.sync.count(),1);
        await storage.deleteMovie(db,'m');
        assert.equal(await db.subtitles.count(),0);
        assert.equal(await db.playback.count(),0);
        const late = { ...owner, positionSec: 8, sessionStartedAt: 121, updatedAt: 131 };
        await storage.saveProgress(db, late);
        assert.equal(await db.playback.count(), 0, 'F-55 deleted movie cannot regain progress');
        await db.playback.put(late); // An orphan written by an older app instance.
        assert.deepEqual((await storage.exportCinema()).playback, []);
        await storage.saveMovie(db, movie);
        await storage.clearCinema(db, 'movies');
        await storage.saveProgress(db, late);
        assert.equal(await db.playback.count(), 0);
        db.close();
    } finally { globalThis.Dexie = prev; }
});

test('cinema vision downgrade only classifies explicit image incompatibility, and honors Retry-After',async () => {
    const [,,,{reportsUnsupportedVision,retryDelay}] = await load();
    const error = Object.assign(new Error('Model does not support images'),{response:new Response(null,{status:400})});
    assert.equal(reportsUnsupportedVision(error),true);
    error.response = new Response(null,{status:503});
    assert.equal(reportsUnsupportedVision(error),false);
    assert.equal(reportsUnsupportedVision(new Error('network request failed')),false);
    assert.equal(retryDelay({response:new Response(null,{status:429,headers:{'Retry-After':'45'}})}),45000);
});


test('cinema builds one isolated visual request for OpenAI-compatible and Gemini providers',async () => {
    const [,,, {requestComment}] = await load();
    const names = ['buildChatApiRequest','fetchAiResponse','FileReader'];
    const saved = Object.fromEntries(names.map(name => [name,globalThis[name]]));
    globalThis.FileReader = class {
        readAsDataURL() { this.result = 'data:image/jpeg;base64,AA=='; this.onloadend(); }
    };
    globalThis.buildChatApiRequest = (config,messages) => ({
        endpoint:'mock',headers:{},requestBody:config.provider === 'gemini'
            ? {system_instruction:messages[0].content,contents:[{parts:messages[1].content.map(part => part.type === 'text'
                ? {text:part.text} : {inline_data:{mime_type:'image/jpeg',data:part.image_url.url.split(',')[1]}})}]} : {messages}
    });
    try {
        const {signal} = new AbortController();
        for (const provider of ['newapi','gemini']) {
            globalThis.fetchAiResponse = async (config,body,headers,endpoint,stream,options) => {
                assert.equal(config.provider,provider);
                assert.equal(options.signal,signal);
                assert.equal(stream,false);
                if (provider === 'gemini') assert.deepEqual(body.contents[0].parts[1],{inline_data:{mime_type:'image/jpeg',data:'AA=='}});
                else assert.deepEqual(body.messages[1].content[1],{type:'image_url',image_url:{url:'data:image/jpeg;base64,AA=='}});
                const serialized = JSON.stringify(body);
                assert.match(serialized,/字幕之前/);
                assert.doesNotMatch(serialized,/字幕未来|normal chat history/);
                return '<thinking>private</thinking>影院里的一句话。';
            };
            const session = {service:{vision:{provider}},movie:{title:'影片'},system:'影院专用规则',captions:true,
                subtitle:{offsetSec:0,cues:[[1,3,'字幕之前'],[4,8,'字幕未来']]},messages:[],
                history:[{content:'normal chat history'}]};
            assert.equal(await requestComment(session,'看这幕',new Blob(['test']),2,signal),'影院里的一句话。');
        }
    } finally {
        for (const name of names) {
            if (saved[name] === undefined) delete globalThis[name]; else globalThis[name] = saved[name];
        }
    }
});

test('recent cinema tickets are newest first and scoped to the character and archive', async t => {
    const [, , { listCinema }] = await load();
    const db = new Dexie('cinema-order', { indexedDB, IDBKeyRange });
    db.version(1).stores({ movies: '&id,updatedAt', tickets: '&id,[characterId+archiveId],endedAt' });
    t.after(() => db.delete());
    const owner = { characterId: 'c', archiveId: 'a' };
    await db.tickets.bulkPut([
        ...[100, 300, 200].map(endedAt => ({ ...owner, endedAt, id: String(endedAt) })),
        { ...owner, id: 'other', archiveId: 'b', endedAt: 400 },
        { ...owner, id: 'foreign', characterId: 'z', endedAt: 500 }
    ]);
    const [, tickets] = await listCinema(db, owner);
    assert.deepEqual(tickets.map(ticket => ticket.endedAt), [300, 200, 100]);
});

test('automatic cinema sampling skips subtle frame noise but keeps scene, subtitle and long-shot changes',async()=>{
    const [{similarFrame}]=await load();
    const prev={time:10,cue:'A',luma:new Uint8Array(144).fill(81)};
    const next={time:70,cue:'A',luma:new Uint8Array(144).fill(82)};
    assert.equal(similarFrame(prev,next),true);
    for(const patch of [{time:1},{time:190},{cue:'B'},{luma:new Uint8Array(144)}])
        assert.equal(similarFrame(prev,{...next,...patch}),false);
    assert.equal(similarFrame(null,next),false);
});
