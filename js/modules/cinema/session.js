import { archiveOf, newId } from './storage.js';

export const WATCH_INTERVAL = 60;
export function identity(chat) {
    return chat ? { characterId: String(chat.id), archiveId: archiveOf(chat), chat, archiveRef: chat.activeArchiveId } : null;
}
export function identityCurrent(owner) {
    return !!owner && globalThis.db?.characters?.includes(owner.chat) && owner.chat.activeArchiveId === owner.archiveRef;
}
export function makeSession(movie, owner, extra) {
    return {
        ...extra, movie, owner, chatId: owner.characterId, movieId: movie.id,
        startedAt: Date.now(), sessionToken: newId(), controller: new AbortController(),
        watch: 0, left: WATCH_INTERVAL, lastTick: performance.now(), lastMediaTime: null,
        messages: [], images: [], captions: true, bullets: true, time: 0, duration: 0, speed: 1
    };
}
export function watchTick(session, now, mediaTime, eligible, countDown) {
    const elapsed = (now - session.lastTick) / 1000, previous = session.lastMediaTime;
    session.lastTick = now;
    session.lastMediaTime = eligible ? mediaTime : null;
    if (!eligible || elapsed <= 0 || elapsed > 1 || previous === null ||
        mediaTime <= previous || mediaTime - previous > elapsed * (session.speed || 1) + .4) return false;
    session.watch += elapsed;
    if (countDown) session.left = Math.max(0,session.left - elapsed);
    return countDown && session.left === 0;
}
export function cancelTurn(session, automaticOnly = false) {
    if (!session?.turn || automaticOnly && !session.turn.automatic) return;
    session.turn.controller.abort();
}
export function startTurn(session, automatic) {
    if (session.turn || Date.now() < (session.retryAt || 0)) return null;
    const turn = { automatic, controller: new AbortController(), requestId: newId(), sessionToken: session.sessionToken };
    session.turn = turn;
    return turn;
}
