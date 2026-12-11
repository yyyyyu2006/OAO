(function (root) {
    'use strict';

    const MAX_TRACKS = 3000, MAX_FRIENDS_PER_REFRESH = 10, FLUSH_AFTER_MS = 20000;
    const storageKey = 'musicStats';
    const database = () => typeof db !== 'undefined' ? db : (root.db || (root.db = {}));
    const copy = value => JSON.parse(JSON.stringify(value));
    const trackKey = track => root.UvUMusic.key(track);
    const localDate = value => {
        const date = new Date(value);
        return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
    };
    const empty = () => ({ schemaVersion: 1, updatedAt: 0, user: { totalMs: 0, tracks: {}, receipts: [] }, characters: {} });
    const listeners = new Set();
    let playing = null, nextSequence = 0, pending = [], flushTimer = 0, saveTail = Promise.resolve(), refreshController = null;
    const channel = typeof root.BroadcastChannel === 'function' ? new root.BroadcastChannel('oao-music-stats-v1') : null;

    function normalize(raw) {
        const result = empty();
        if (!raw || typeof raw !== 'object') return result;
        result.updatedAt = Math.max(0, Number(raw.updatedAt) || 0);
        const user = raw.user && typeof raw.user === 'object' ? raw.user : {};
        result.user.totalMs = Math.max(0, Math.floor(Number(user.totalMs) || 0));
        const sourceTracks = user.tracks && typeof user.tracks === 'object' ? Object.entries(user.tracks).slice(0, MAX_TRACKS) : [];
        for (const [id, item] of sourceTracks) {
            if (!item || typeof item !== 'object') continue;
            let track;
            try { track = root.UvUMusic.normalizeTrack(item.track); } catch (_) { continue; }
            const days = {};
            if (item.days && typeof item.days === 'object') for (const [day, value] of Object.entries(item.days).slice(-400)) {
                if (/^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Number(value)) && Number(value) > 0) days[day] = Math.floor(Number(value));
            }
            result.user.tracks[id] = { track, totalMs: Math.max(0, Math.floor(Number(item.totalMs) || 0)), days };
        }
        result.user.receipts = Array.isArray(user.receipts) ? user.receipts.filter(value => typeof value === 'string').slice(-1000) : [];
        const chars = raw.characters && typeof raw.characters === 'object' ? Object.entries(raw.characters).slice(0, 500) : [];
        for (const [owner, data] of chars) {
            if (!owner || owner.length > 600 || !data || typeof data !== 'object') continue;
            const periods = {};
            for (const period of ['today', 'week', 'all']) {
                const source = data.periods?.[period];
                if (!source || !Number.isFinite(Number(source.minutes)) || Number(source.minutes) < 0 || Number(source.minutes) > 10080 || !Array.isArray(source.topSongs)) continue;
                periods[period] = { minutes: Math.floor(Number(source.minutes)), generatedAt: Math.max(0, Number(source.generatedAt) || 0), isSimulated: true,
                    topSongs: source.topSongs.slice(0, 5).filter(song => song && typeof song.title === 'string').map(song => ({ title: song.title.slice(0, 160), artists: Array.isArray(song.artists) ? song.artists.filter(v => typeof v === 'string').slice(0, 5).map(v => v.slice(0, 100)) : [], comment: typeof song.comment === 'string' ? song.comment.slice(0, 240) : '', trackKey: typeof song.trackKey === 'string' ? song.trackKey.slice(0, 500) : '' })) };
            }
            result.characters[owner] = { periods };
        }
        return result;
    }
    function snapshot() { return copy(normalize(database()[storageKey])); }
    function emit() {
        const value = snapshot();
        for (const listener of listeners) { try { listener(value); } catch (_) {} }
        try { root.dispatchEvent(new CustomEvent('music-stats-updated', { detail: value })); } catch (_) {}
    }
    function persist(mutator) {
        const pendingSave = saveTail.catch(() => {}).then(async () => {
            let next;
            if (typeof dexieDB !== 'undefined' && dexieDB?.globalSettings?.get && typeof runDataPersistence === 'function') {
                await runDataPersistence(() => dexieDB.transaction('rw', dexieDB.globalSettings, async () => {
                    const latest = normalize((await dexieDB.globalSettings.get(storageKey))?.value);
                    next = normalize(mutator(latest));
                    await dexieDB.globalSettings.put({ key: storageKey, value: next });
                    if (typeof stagePersistedRecords === 'function') stagePersistedRecords(dexieDB.globalSettings, [{ key: storageKey, value: next }], 'key');
                }));
            } else {
                next = normalize(mutator(snapshot()));
                database()[storageKey] = next;
                if (typeof saveData === 'function') await saveData();
            }
            database()[storageKey] = next;
            emit();
            try { channel?.postMessage({ updatedAt: next.updatedAt }); } catch (_) {}
            return copy(next);
        });
        saveTail = pendingSave;
        return pendingSave;
    }
    function addChunk(data, row) {
        const receipts = data.user.receipts;
        if (receipts.includes(row.id)) return data;
        receipts.push(row.id);
        if (receipts.length > 1000) receipts.splice(0, receipts.length - 1000);
        const track = data.user.tracks[row.trackKey] || { track: row.track, totalMs: 0, days: {} };
        track.totalMs += row.ms;
        let remaining = row.ms, cursor = row.startedAt, pieces = 0;
        while (remaining > 0 && pieces++ < 3) {
            const date = new Date(cursor), midnight = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
            const piece = Math.min(remaining, Math.max(1, midnight - cursor));
            const day = localDate(cursor);
            track.days[day] = (track.days[day] || 0) + piece;
            cursor += piece;
            remaining -= piece;
        }
        const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - 400);
        const keepAfter = localDate(cutoff.getTime());
        for (const day of Object.keys(track.days)) if (day < keepAfter) delete track.days[day];
        data.user.tracks[row.trackKey] = track;
        data.user.totalMs += row.ms;
        data.updatedAt = Date.now();
        return data;
    }
    function addPending(ms, track, startedAt) {
        if (!(ms > 0) || !track) return;
        const key = trackKey(track), sequence = ++nextSequence;
        pending.push({ id: `${sessionId}:${sequence}`, trackKey: key, track, ms: Math.floor(ms), startedAt });
        if (pending.reduce((total, item) => total + item.ms, 0) >= FLUSH_AFTER_MS) void flush();
        else if (!flushTimer) flushTimer = setTimeout(() => { flushTimer = 0; void flush(); }, FLUSH_AFTER_MS);
    }
    const sessionId = root.crypto?.randomUUID?.() || `music_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    async function flush() {
        clearTimeout(flushTimer); flushTimer = 0;
        if (!pending.length) return;
        const batch = pending.splice(0);
        try { await persist(data => batch.reduce(addChunk, data)); }
        catch (error) { pending.unshift(...batch); root.showToast?.('听歌统计暂未保存，之后会自动重试'); if (!flushTimer) flushTimer = setTimeout(() => { flushTimer = 0; void flush(); }, FLUSH_AFTER_MS); return false; }
        return true;
    }
    function observe(state) {
        const now = Date.now();
        const id = state?.track ? trackKey(state.track) : '';
        const canCount = !!(state?.playing && state?.phase === 'playing' && state.track && Number.isFinite(state.position));
        if (playing && canCount && playing.trackKey === id) {
            const mediaDelta = (state.position - playing.position) * 1000;
            const elapsed = now - playing.wallAt;
            const plausible = mediaDelta > 0 && elapsed > 0 && elapsed <= 12000 && mediaDelta <= elapsed * (playing.rate || 1) + 900;
            if (plausible) addPending(mediaDelta, state.track, Math.max(0, now - mediaDelta));
        }
        playing = canCount ? { trackKey: id, position: state.position, wallAt: now, rate: 1 } : null;
    }
    function listen(listener) { listeners.add(listener); listener(snapshot()); return () => listeners.delete(listener); }
    function range(period, now = Date.now()) {
        const current = new Date(now), start = new Date(current.getFullYear(), current.getMonth(), current.getDate());
        if (period === 'week') { const offset = (start.getDay() + 6) % 7; start.setDate(start.getDate() - offset); }
        return { start: localDate(start.getTime()), end: localDate(now) };
    }
    function userSummary(period = 'today') {
        const data = snapshot(), bounds = range(period), songs = Object.entries(data.user.tracks).map(([id, item]) => {
            const ms = period === 'all' ? item.totalMs : Object.entries(item.days).reduce((sum, [day, value]) => sum + (day >= bounds.start && day <= bounds.end ? value : 0), 0);
            return { id, track: item.track, ms };
        }).filter(item => item.ms > 0).sort((a, b) => b.ms - a.ms);
        return { totalMs: songs.reduce((sum, item) => sum + item.ms, 0), songs: songs.slice(0, 20), totalSongs: songs.length };
    }
    const charOwner = chat => `char:${JSON.stringify([String(chat.id), String(chat.activeArchiveId || '')])}`;
    const canList = chat => typeof relationshipCanChat !== 'function' || relationshipCanChat(chat, 'private');
    function friends() {
        const chats = database().characters || [];
        return chats.filter(chat => chat && chat.id != null && canList(chat));
    }
    const canonical = value => String(value || '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
    function matchTrack(song) {
        const artists = new Set((song.artists || []).map(canonical));
        const matches = root.UvUMusic.library().favorites.concat(...root.UvUMusic.library().playlists.map(item => item.tracks), root.UvUMusic.library().recent)
            .filter(track => canonical(track.title) === canonical(song.title) && track.artists.some(artist => artists.has(canonical(artist))));
        const unique = new Map(matches.map(track => [trackKey(track), track]));
        return unique.size === 1 ? [...unique.keys()][0] : '';
    }
    function validateResult(value, period) {
        if (!value || typeof value !== 'object' || !['today', 'week', 'all'].includes(value.period) || value.period !== period || !Number.isFinite(value.minutes) || value.minutes < 0 || value.minutes > 10080 || !Array.isArray(value.topSongs) || value.topSongs.length > 5) throw new Error('角色榜单返回的数据格式不正确，旧结果已保留');
        return { minutes: Math.floor(value.minutes), topSongs: value.topSongs.map(song => {
            if (!song || typeof song.title !== 'string' || !song.title.trim() || song.title.length > 160 || !Array.isArray(song.artists) || song.artists.length > 5 || song.artists.some(artist => typeof artist !== 'string' || artist.length > 100) || typeof song.comment !== 'string' || song.comment.length > 240) throw new Error('角色榜单歌曲信息无效，旧结果已保留');
            return { title: song.title.trim(), artists: song.artists, comment: song.comment, trackKey: matchTrack(song) };
        }) };
    }
    async function generateFor(chat, period, signal) {
        const api = typeof resolveAutoMemoryApi === 'function' ? resolveAutoMemoryApi({ apiSource: 'secondary' }) : (() => { const settings = database().apiSettings || {}, secondary = settings.secondary || {}; return { ...settings, ...secondary, streamEnabled: false }; })();
        if (!api?.url || !api?.key || !api?.model) throw new Error('请先在设置中配置副 API');
        const owner = charOwner(chat), archive = chat.activeArchiveId || '', persona = String(chat.persona || '').slice(0, 12000);
        const profile = (chat.musicProfile?.tracks || []).slice(0, 12).map(track => ({ title: String(track.title || '').slice(0, 160), artists: (track.artists || []).slice(0, 5) }));
        const contextSignature = JSON.stringify([chat.name, chat.realName, chat.remarkName, persona, profile, database().apiSettings]);
        const current = root.UvUMusic.player.snapshot();
        const prompt = [
            { role: 'system', content: '你在为虚构角色生成明确标注为“AI模拟”的听歌榜单，不代表真实平台记录。只返回 JSON，格式为 {"period":"today|week|all","minutes":整数,"topSongs":[{"title":"歌名","artists":["歌手"],"comment":"一句自然短评"}]}。分钟数不得超过该周期常识范围，歌曲最多5首，不编造网址或平台账号。' },
            { role: 'user', content: JSON.stringify({ character: chat.realName || chat.name || '', persona, period, knownMusic: profile, currentlyPlaying: current.track ? { title: current.track.title, artists: current.track.artists } : null }) }
        ];
        const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 60000), abort = () => controller.abort();
        signal.addEventListener('abort', abort, { once: true });
        try {
            const request = buildChatApiRequest(api, prompt, { temperature: 0.7 });
            const response = await fetchAiResponse(api, request.requestBody, request.headers, request.endpoint, false, { signal: controller.signal });
            if (controller.signal.aborted) throw new DOMException('刷新已取消', 'AbortError');
            const live = (database().characters || []).find(item => item === chat);
            const liveProfile = (live?.musicProfile?.tracks || []).slice(0, 12).map(track => ({ title: String(track.title || '').slice(0, 160), artists: (track.artists || []).slice(0, 5) }));
            const liveSignature = live && JSON.stringify([live.name, live.realName, live.remarkName, String(live.persona || '').slice(0, 12000), liveProfile, database().apiSettings]);
            if (!live || (live.activeArchiveId || '') !== archive || !canList(live) || charOwner(live) !== owner || liveSignature !== contextSignature) throw new DOMException('角色设定、音乐偏好或存档已变化', 'AbortError');
            let parsed;
            try { parsed = JSON.parse(String(response).replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '')); }
            catch (_) { throw new Error('角色榜单返回内容无法读取，旧结果已保留'); }
            return { owner, period, ...validateResult(parsed, period), generatedAt: Date.now(), isSimulated: true, modelSource: 'secondary' };
        } finally { clearTimeout(timeout); signal.removeEventListener('abort', abort); }
    }
    async function refreshFriends(period = 'today', options = {}) {
        if (!['today', 'week', 'all'].includes(period)) throw new Error('榜单周期无效');
        if (refreshController) throw new Error('正在刷新角色榜单');
        const controller = new AbortController(); refreshController = controller;
        const allFriends = friends(), chats = allFriends.slice(0, MAX_FRIENDS_PER_REFRESH), results = { succeeded: 0, failed: [], total: chats.length, deferred: Math.max(0, allFriends.length - chats.length) };
        if (options.signal) { if (options.signal.aborted) controller.abort(); else options.signal.addEventListener('abort', () => controller.abort(), { once: true }); }
        try {
            for (let index = 0; index < chats.length; index++) {
                if (controller.signal.aborted) throw new DOMException('刷新已取消', 'AbortError');
                const chat = chats[index];
                options.onProgress?.({ index: index + 1, total: chats.length, name: chat.remarkName || chat.realName || chat.name || '角色' });
                try {
                    const result = await generateFor(chat, period, controller.signal);
                    await persist(data => { const entry = data.characters[result.owner] || { periods: {} }; entry.periods = { ...entry.periods, [period]: result }; data.characters[result.owner] = entry; data.updatedAt = Date.now(); return data; });
                    results.succeeded++;
                } catch (error) {
                    if (error?.name === 'AbortError') throw error;
                    results.failed.push({ name: chat.remarkName || chat.realName || chat.name || '角色', message: String(error?.message || '生成失败').slice(0, 180) });
                }
            }
            return results;
        } finally { refreshController = null; }
    }
    function cancelRefresh() { refreshController?.abort(); }
    function characterSummary(chat, period = 'today') { return snapshot().characters[charOwner(chat)]?.periods?.[period] || null; }
    function destroy() { clearTimeout(flushTimer); void flush(); channel?.close(); }

    channel?.addEventListener('message', async () => {
        try {
            if (typeof dexieDB !== 'undefined' && dexieDB?.globalSettings?.get) database()[storageKey] = normalize((await dexieDB.globalSettings.get(storageKey))?.value);
        } catch (_) {}
        emit();
    });
    root.addEventListener('music-state', event => observe(event.detail));
    root.addEventListener('pagehide', () => { void flush(); });
    root.UvUMusicStats = { normalize, snapshot, listen, flush, userSummary, refreshFriends, cancelRefresh, characterSummary, friends, destroy };
})(typeof window !== 'undefined' ? window : globalThis);
