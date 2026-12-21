import { parseLink } from './media.js';

const schema = {
    movies: '&id,updatedAt',
    subtitles: '&movieId',
    playback: '&[characterId+archiveId+movieId],updatedAt',
    tickets: '&id,[characterId+archiveId],endedAt',
    sync: '&[ticketId+destination]'
};
let connection;
export const newId = () => crypto.randomUUID();
export const archiveOf = chat => String(chat.activeArchiveId || 'default');
export const ownerKey = owner => [owner.characterId, owner.archiveId];
export const playbackKey = (owner, movieId) => [...ownerKey(owner), movieId];

export async function openCinema() {
    if (!connection) {
        const db = new Dexie('OAO_CINEMA');
        db.version(1).stores(schema);
        connection = db.open().catch(error => { connection = null; throw error; });
    }
    return connection;
}

export async function listCinema(db, owner) {
    return Promise.all([
        db.movies.orderBy('updatedAt').reverse().toArray(),
        owner ? db.tickets.where('[characterId+archiveId]').equals(ownerKey(owner)).reverse().sortBy('endedAt').then(rows => rows.reverse()) : []
    ]);
}

export async function saveMovie(db, movie, subtitle) {
    await db.transaction('rw', db.movies, db.subtitles, async () => {
        await db.movies.put(movie);
        if (subtitle) await db.subtitles.put(subtitle);
    });
}

export async function saveProgress(db, record) {
    await db.transaction('rw', db.movies, db.playback, async () => {
        if (!await db.movies.get(record.movieId)) return;
        const before = await db.playback.get(playbackKey(record, record.movieId));
        if (!before || before.sessionStartedAt < record.sessionStartedAt ||
            (before.sessionStartedAt === record.sessionStartedAt && before.updatedAt <= record.updatedAt)) {
            await db.playback.put(record);
        }
    });
}

export async function clearCinema(db, kind) {
    if (kind === 'movies') {
        return db.transaction('rw', db.movies, db.subtitles, db.playback, async () => {
            await Promise.all([db.movies.clear(), db.subtitles.clear(), db.playback.clear()]);
        });
    }
    if (kind === 'tickets') {
        return db.transaction('rw', db.tickets, db.sync, async () => {
            await Promise.all([db.tickets.clear(), db.sync.clear()]);
        });
    }
    if (kind === 'playback') return db.playback.clear();
    throw new Error('无效的清理选项');
}

export async function deleteMovie(db, id) {
    return db.transaction('rw', db.movies, db.subtitles, db.playback, async () => {
        await db.movies.delete(id);
        await db.subtitles.delete(id);
        await db.playback.filter(row => row.movieId === id).delete();
    });
}

const string = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
const number = (value, limit = Number.MAX_SAFE_INTEGER) => Number.isFinite(value) && value >= 0 ? Math.min(value, limit) : 0;
const key = value => {
    if (typeof value !== 'string' || !value.trim() || value.length > 200 || /[\x00-\x1f]/.test(value)) throw new Error('影院记录标识无效');
    return value;
};
const owner = row => ({ characterId: key(row.characterId), archiveId: key(row.archiveId) });
function unique(rows, keyOf) {
    const keys = new Set(rows.map(keyOf));
    if (keys.size !== rows.length) throw new Error('影院备份包含重复记录');
    return rows;
}
const list = (value, limit) => {
    if (!Array.isArray(value) || value.length > limit) throw new Error('影院备份条目格式无效或超出上限');
    return value;
};
function safeMovie(row) {
    const base = { id: key(row.id), title: string(row.title, 100) || '未命名影片', description: string(row.description, 400),
        createdAt: number(row.createdAt), updatedAt: number(row.updatedAt) };
    if (row.kind === 'file') {
        if (!string(row.fileName, 255) || !number(row.size)) throw new Error('本地影片文件信息无效');
        return { ...base, kind: 'file', source: 'local', fileName: string(row.fileName, 255), size: number(row.size), modifiedAt: number(row.modifiedAt) };
    }
    if (row.kind === 'direct' && !row.url) return { ...base, kind: 'direct', source: 'local' };
    const source = parseLink(row.url);
    if (source.kind !== row.kind || source.sessionOnly) throw new Error('影院备份包含不可持久化的视频链接');
    return { ...base, ...source };
}

export function validateCinemaBackup(input) {
    if (input?.version !== 1) throw new Error('影院备份版本不受支持');
    const movies = list(input.movies, 1000).map(safeMovie);
    const ids = new Set(movies.map(row => row.id));
    if (ids.size !== movies.length) throw new Error('影院备份包含重复影片');
    let cueCount = 0;
    const subtitles = list(input.subtitles || [], 1000).map(row => {
        if (!ids.has(row.movieId)) throw new Error('字幕找不到所属影片');
        const cues = list(row.cues, 4000).map(cue => {
            if (!Array.isArray(cue) || !Number.isFinite(cue[0]) || !Number.isFinite(cue[1]) || cue[0] < 0 || cue[1] <= cue[0]) throw new Error('字幕时间无效');
            return [cue[0], cue[1], string(cue[2], 500)];
        }).sort((a,b) => a[0]-b[0]);
        cueCount += cues.length;
        if (cueCount > 30000) throw new Error('影院备份字幕过多，请拆分备份');
        return { movieId: row.movieId, format: row.format === 'vtt' ? 'vtt' : 'srt',
            offsetSec: Number.isFinite(row.offsetSec) ? Math.min(30, Math.max(-30, row.offsetSec)) : 0, cues, updatedAt: number(row.updatedAt) };
    });
    const playback = list(input.playback, 10000).map(row => {
        if (!ids.has(row.movieId)) throw new Error('播放进度找不到所属影片');
        return { ...owner(row), movieId: row.movieId, positionSec: number(row.positionSec), durationSec: number(row.durationSec),
            sessionStartedAt: number(row.sessionStartedAt), updatedAt: number(row.updatedAt), ...(row.completed === true ? { completed: true } : {}) };
    });
    const tickets = list(input.tickets, 10000).map(row => ({
        ...owner(row), id: key(row.id), movieId: key(row.movieId), title: string(row.title, 100), character: string(row.character, 80),
        startedAt: number(row.startedAt), endedAt: number(row.endedAt), count: number(row.count, 10000),
        seconds: number(row.seconds), unmeasured: row.unmeasured === true,
        excerpts: list(row.excerpts || [], 5).map(message => ({ text: string(message.text, 400), time: message.time === null ? null : number(message.time) })),
        summary: string(row.summary, 1200), summaryOrigin: 'local'
    }));
    return { version: 1, movies, subtitles: unique(subtitles, row => row.movieId),
        playback: unique(playback, row => JSON.stringify(playbackKey(row,row.movieId))), tickets: unique(tickets, row => row.id) };
}

export async function exportCinema({ includeSubtitles = false, existingOnly = false } = {}) {
    if (existingOnly && !connection && !await Dexie.exists('OAO_CINEMA')) return undefined;
    const db = await openCinema();
    return db.transaction('r', db.movies, db.subtitles, db.playback, db.tickets, async () => {
        const [movies, subtitles, playback, tickets] = await Promise.all([
            db.movies.toArray(), includeSubtitles ? db.subtitles.toArray() : [], db.playback.toArray(), db.tickets.toArray()
        ]);
        const movieIds = new Set(movies.map(movie => movie.id));
        return validateCinemaBackup({ version: 1, movies, subtitles, playback: playback.filter(row => movieIds.has(row.movieId)), tickets });
    });
}

export async function importCinema(input) {
    const data = validateCinemaBackup(input);
    const db = await openCinema();
    await db.transaction('rw', db.movies, db.subtitles, db.playback, db.tickets, async () => {
        for (const [table, primaryKey, time] of [
            ['movies', row => row.id, 'updatedAt'], ['subtitles', row => row.movieId, 'updatedAt'],
            ['playback', row => playbackKey(row, row.movieId), 'updatedAt'], ['tickets', row => row.id, 'endedAt']
        ]) {
            for (const record of data[table]) {
                const existing = await db[table].get(primaryKey(record));
                if (!existing || (table !== 'tickets' && existing[time] < record[time])) await db[table].put(record);
            }
        }
    });
    return data;
}
