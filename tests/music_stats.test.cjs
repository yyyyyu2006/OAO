const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../js/modules/music_stats.js'), 'utf8');
const track = { provider: 'netease', id: 'song-1', title: '长歌名'.repeat(12), artists: ['歌手 A', '歌手 B'], album: '专辑' };

function fixture(extra = {}) {
    const listeners = new Map(), writes = [], db = { musicStats: undefined, characters: [], apiSettings: {} };
    const eventTarget = {
        addEventListener(name, listener) { listeners.set(name, listener); },
        dispatchEvent(event) { listeners.get(event.type)?.(event); }
    };
    const context = vm.createContext({
        window: eventTarget, db, URL, AbortController, DOMException, Date, Math, setTimeout, clearTimeout,
        CustomEvent: class extends Event { constructor(type, options) { super(type); this.detail = options.detail; } },
        dexieDB: { globalSettings: { get: async () => ({ value: db.musicStats }), put: async row => { writes.push(row); db.musicStats = row.value; } }, transaction: async (_mode, _table, fn) => fn() },
        runDataPersistence: async fn => fn(),
        UvUMusic: { key: value => `${value.provider}:${value.id}`, normalizeTrack: value => ({ ...value }), library: () => ({ favorites: [], playlists: [], recent: [] }), player: { snapshot: () => ({}) } },
        ...extra
    });
    context.window.UvUMusic = context.UvUMusic;
    context.window.db = db;
    context.window.crypto = { randomUUID: () => 'tab-session' };
    vm.runInContext(source, context);
    return { api: context.window.UvUMusicStats, db, listeners, writes, context };
}

test('music stats starts empty and safely normalizes missing legacy data', () => {
    const { api } = fixture();
    assert.deepEqual(JSON.parse(JSON.stringify(api.snapshot())), { schemaVersion: 1, updatedAt: 0, user: { totalMs: 0, tracks: {}, receipts: [] }, characters: {} });
});

test('user playback only counts plausible actual media progress and ignores pause, seek and long gaps', async () => {
    const { api, listeners } = fixture(), emit = state => listeners.get('music-state')({ detail: state });
    emit({ track, playing: true, phase: 'playing', position: 10 });
    await new Promise(resolve => setTimeout(resolve, 1100));
    emit({ track, playing: true, phase: 'playing', position: 10.5 });
    emit({ track, playing: false, phase: 'paused', position: 20 });
    await api.flush();
    const summary = api.userSummary('all');
    assert.equal(summary.totalMs, 500);
    assert.equal(summary.songs[0].track.title, track.title);
});

test('playback seek jumps and unobserved background intervals are excluded', async () => {
    const { api, listeners } = fixture(), emit = state => listeners.get('music-state')({ detail: state });
    emit({ track, playing: true, phase: 'playing', position: 10 });
    emit({ track, playing: true, phase: 'playing', position: 180 });
    await api.flush();
    assert.equal(api.userSummary('all').totalMs, 0);
});

test('AI friend refresh requires manual invocation, caps each batch, and leaves old data intact on failure', async () => {
    let calls = 0;
    const fetchAiResponse = async () => { calls++; throw new Error('temporary error'); };
    const db = { apiSettings: { secondary: { enabled: true, url: 'https://api.test', key: 'secret', model: 'model' } }, characters: Array.from({ length: 12 }, (_, id) => ({ id: String(id), activeArchiveId: 'a', persona: '设定' })) };
    const { api } = fixture({ db, buildChatApiRequest: () => ({ requestBody: {}, headers: {}, endpoint: 'https://api.test' }), fetchAiResponse });
    assert.equal(calls, 0);
    assert.equal(api.friends().length, 12);
    const failed = await api.refreshFriends('today');
    assert.equal(failed.failed.length, 10);
    assert.equal(calls, 10);
    assert.equal(api.snapshot().characters['char:["0","a"]'], undefined);
    const result = await api.refreshFriends('today');
    assert.equal(result.total, 10);
    assert.equal(result.deferred, 2);
});

test('character result validation rejects malformed periods and minute limits', async () => {
    const db = { apiSettings: { secondary: { enabled: true, url: 'https://api.test', key: 'secret', model: 'model' } }, characters: [{ id: 'c', activeArchiveId: 'archive', persona: '设定' }] };
    const { api } = fixture({ db, buildChatApiRequest: () => ({ requestBody: {}, headers: {}, endpoint: 'https://api.test' }), fetchAiResponse: async () => JSON.stringify({ period: 'today', minutes: 10081, topSongs: [] }) });
    const result = await api.refreshFriends('today');
    assert.equal(result.succeeded, 0);
    assert.match(result.failed[0].message, /格式不正确/);
    assert.deepEqual(Object.keys(api.snapshot().characters), []);
});

test('character result is bound to its active archive and simulated songs only link unique local matches', async () => {
    const chat = { id: 'c', activeArchiveId: 'archive', persona: '设定', musicProfile: { tracks: [] } };
    const db = { apiSettings: { secondary: { enabled: true, url: 'https://api.test', key: 'secret', model: 'model' } }, characters: [chat] };
    const { api } = fixture({ db, buildChatApiRequest: () => ({ requestBody: {}, headers: {}, endpoint: 'https://api.test' }), fetchAiResponse: async () => JSON.stringify({ period: 'today', minutes: 30, topSongs: [{ title: 'Song', artists: ['Singer'], comment: '喜欢旋律' }] }) });
    const result = await api.refreshFriends('today');
    assert.equal(result.succeeded, 1);
    assert.equal(api.characterSummary(chat, 'today').isSimulated, true);
    chat.activeArchiveId = 'other';
    assert.equal(api.characterSummary(chat, 'today'), null);
});
