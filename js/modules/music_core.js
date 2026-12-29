(function (root) {
    'use strict';
    const PROVIDERS = ['netease', 'qq'], MAX_QUEUE = 500, MAX_JSON = 2 * 1024 * 1024;
    const copy = value => JSON.parse(JSON.stringify(value));
    const text = (value, max = 200) => typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, max) : '';
    const number = (value, max = 86400) => Number.isFinite(Number(value)) ? Math.max(0, Math.min(max, Number(value))) : 0;
    const runtime = () => root.UvUMusicRuntime;
    const playbackPrefs = () => runtime()?.preferences(library().tools?.playback) || {};
    const coverURL = (value, local = false) => local && typeof value === 'string' && /^data:image\/(?:jpeg|png|webp);base64,[a-zA-Z0-9+/=]+$/.test(value) && value.length <= 2800000 ? value : safeURL(value, true);
    const abortError = () => new DOMException('Music request cancelled', 'AbortError');
    const database = () => typeof db !== 'undefined' ? db : (root.db || (root.db = {}));
    const listeners = new Set(), directSources = new Map(), sessions = new Map(), lyricCache=new Map();
    let saveTail = Promise.resolve(), sequence = 0, sleepTimer, blobDatabase;

    function safeURL(value, portable = false) {
        if (typeof value !== 'string' || !value || value.length > 4096) return '';
        try {
            const url = new URL(value);
            const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
            if (!(url.protocol === 'https:' || (url.protocol === 'http:' && local)) || url.username || url.password || url.hash) return '';
            if (portable && [...url.searchParams.keys()].some(key => /token|cookie|auth|secret|sign|credential|key|expires/i.test(key))) return '';
            return url.href;
        } catch (_) { return ''; }
    }
    function endpoint(value) {
        if (!value) return '';
        const safe = safeURL(value), url = safe && new URL(safe);
        if (!url || url.search) throw new Error('Music gateway requires HTTPS (HTTP is allowed on localhost)');
        return safe.replace(/\/$/, '').replace(/\/v1$/, '');
    }
    function normalizeSettings(raw = {}) {
        const publicSources = Array.isArray(raw.publicSources) && raw.publicSources.includes('gd-netease') ? ['gd-netease'] : [];
        return { endpoint: endpoint(raw.endpoint), providers: PROVIDERS.filter(provider => !Array.isArray(raw.providers) || raw.providers.includes(provider)), publicSources, remember: raw.remember === true,
            ...(publicSources.length && raw.playbackSource === 'public' ? {playbackSource:'public'} : {}) };
    }
    const defaultEndpoint = (() => {
        try { const value = endpoint(root.UvUMusicConfig?.endpoint); return value.startsWith('https://') ? value : ''; }
        catch (_) { return ''; }
    })();
    function settings() {
        const saved = normalizeSettings(database().musicSettings || {});
        return { ...saved, endpoint: saved.endpoint || defaultEndpoint };
    }
    function gateway() {
        const customEndpoint = normalizeSettings(database().musicSettings || {}).endpoint;
        return { endpoint: customEndpoint || defaultEndpoint, customEndpoint, defaultEndpoint, usesDefault: !customEndpoint && !!defaultEndpoint };
    }
    function normalizeTrack(raw) {
        if (!raw || typeof raw !== 'object' || !['netease', 'qq', 'local', 'gd-netease', 'navidrome'].includes(raw.provider)) throw new Error('Invalid music provider');
        const id = text(String(raw.id ?? ''), 160).trim();
        if (!id || /[\r\n]/.test(id)) throw new Error('Invalid music track ID');
        const result = { provider: raw.provider, id, title: text(raw.title, 300) || 'Untitled',
            artists: (Array.isArray(raw.artists) ? raw.artists : []).filter(value => typeof value === 'string').slice(0, 20).map(value => text(value, 160)),
            album: text(raw.album, 300), cover: coverURL(raw.cover, raw.provider === 'local'), duration: number(raw.duration),
            availability: ['full', 'preview', 'unavailable'].includes(raw.availability) ? raw.availability : 'unknown' };
        const page = safeURL(raw.pageUrl, true);
        if (page && ((['netease', 'gd-netease'].includes(raw.provider) && new URL(page).hostname === 'music.163.com') || (raw.provider === 'qq' && ['y.qq.com', 'i.y.qq.com'].includes(new URL(page).hostname)))) result.pageUrl = page;
        if (raw.provider === 'gd-netease' && /^\d{1,24}$/.test(raw.artworkId || '')) result.artworkId = String(raw.artworkId);
        if (raw.provider === 'local' && /^[a-zA-Z0-9_-]{1,160}$/.test(raw.localId || '')) result.localId = raw.localId;
        if (Number.isFinite(raw.addedAt) && raw.addedAt > 0) result.addedAt = raw.addedAt;
        if (raw.provider === 'navidrome') { if (!/^[a-zA-Z0-9_-]{1,100}$/.test(raw.serverId || '')) throw new Error('Missing music server identity'); result.serverId = raw.serverId; }
        for (const field of ['trackNumber', 'discNumber', 'bitrate']) if (Number.isFinite(raw[field]) && raw[field] > 0) result[field] = Math.min(10000000, raw[field]);
        if (Number.isFinite(raw.replayGainDb)) result.replayGainDb = Math.max(-30, Math.min(30, raw.replayGainDb));
        if (typeof raw.codec === 'string') result.codec = text(raw.codec, 40);
        if (raw.provider === 'local' && typeof raw.embeddedLyrics === 'string') result.embeddedLyrics = text(raw.embeddedLyrics, 100000);
        return result;
    }
    const key = track => { const value = normalizeTrack(track); return value.provider + ':' + (value.serverId ? value.serverId + ':' : '') + value.id; };
    function tracks(values, max) {
        const output = [], seen = new Set();
        for (const raw of (Array.isArray(values) ? values.slice(0, max) : [])) {
            try { const value = normalizeTrack(raw), id = key(value); if (!seen.has(id)) { output.push(value); seen.add(id); } } catch (_) {}
        }
        return output;
    }
    function normalizeLibrary(raw = {}) {
        const seen = new Set();
        return { favorites: tracks(raw.favorites, 2000), playlists: (Array.isArray(raw.playlists) ? raw.playlists : []).slice(0, 100).filter(value => {
            if (!value || !/^[a-zA-Z0-9_-]{1,100}$/.test(value.id || '') || seen.has(value.id)) return false;
            seen.add(value.id); return true;
        }).map(value => ({ id: value.id, name: text(value.name, 160) || 'Playlist', tracks: tracks(value.tracks, 1000) })),
        recent: tracks(raw.recent, 100), queue: tracks(raw.queue, MAX_QUEUE), searches: [...new Set((Array.isArray(raw.searches) ? raw.searches : []).filter(v => typeof v === 'string').map(v => text(v,200).trim()).filter(Boolean))].slice(0,12),
        playerPrefs: { mode: ['order', 'list', 'shuffle', 'one'].includes(raw.playerPrefs?.mode) ? raw.playerPrefs.mode : 'order', skipUnavailable: raw.playerPrefs?.skipUnavailable === true, queueLabel: text(raw.playerPrefs?.queueLabel,100) },
        ...(raw.tools && root.UvUMusicLibraryTools ? {tools: normalizeTools(raw.tools)} : {}) };
    }
    function normalizeTools(raw){const value=root.UvUMusicLibraryTools.normalize(raw);if(raw.playback)value.playback=runtime()?.preferences(raw.playback)||{};if(raw.lyrics&&root.UvUMusicLyrics)value.lyrics=root.UvUMusicLyrics.normalize(raw.lyrics);if(raw.matches){value.matches=[];for(const entry of(Array.isArray(raw.matches)?raw.matches:[]).slice(0,100))try{const host=entry.endpoint?endpoint(entry.endpoint):'';if(typeof entry.identity!=='string'||entry.identity.length>3000)continue;const track=normalizeTrack(entry.track);if(track.provider!=='gd-netease')continue;value.matches.push({identity:entry.identity,endpoint:host,track,confirmedAt:number(entry.confirmedAt,Number.MAX_SAFE_INTEGER)});}catch(_){}}return value;}
    const library = () => normalizeLibrary(database().musicLibrary || {});
    const mutateLibrary = fn => persist('musicLibrary', current => { const next = fn(current); return normalizeLibrary(next || current); });
    async function importLibrary(fn, newTracks) {
        const additions = tracks(newTracks, MAX_QUEUE);
        const before = tracks(state.queue, MAX_QUEUE);
        const result = await mutateLibrary(current => {
            const next = fn(current) || current;
            next.queue = tracks([...next.queue, ...additions], MAX_QUEUE);
            return next;
        });
        if (!playerTouched || !additions.length) return result;
        const pendingEdits = JSON.stringify(before) !== JSON.stringify(tracks(state.queue, MAX_QUEUE));
        const imported = new Set(additions.map(key));
        const incoming = result.queue.filter(track => imported.has(key(track)));
        state.queue = pendingEdits ? tracks([...state.queue, ...incoming], MAX_QUEUE) : result.queue;
        state.queueVersion++;
        resetShuffle();
        queueChanged();
        return result;
    }
    async function refreshLibrary() { if (typeof dexieDB !== 'undefined' && dexieDB?.globalSettings?.get) { const saved = await dexieDB.globalSettings.get('musicLibrary'); if (saved?.value) database().musicLibrary = normalizeLibrary(saved.value); } return library(); }
    const canLockLocalFiles = () => !!root.navigator?.locks?.request;
    const withLocalFileLock = fn => canLockLocalFiles() ? root.navigator.locks.request('uvu-music-local-files', fn) : fn();
    async function localFileReferences() {
        const found = new Set(), seen = new WeakSet(); let budget = 500000;
        function visit(value) { if (!value || typeof value !== 'object' || seen.has(value)) return; if (--budget < 0) throw new Error('音乐文件引用过多，请保留文件后重试'); seen.add(value); if (value.provider === 'local' && typeof value.localId === 'string') found.add(value.localId); if (Array.isArray(value)) value.forEach(visit); else for (const [name, item] of Object.entries(value)) if (!/key|token|secret|password|cookie/i.test(name)) visit(item); }
        visit(database());
        if(typeof dexieDB!=='undefined')for(const name of ['characters','groups','globalSettings'])if(dexieDB[name]?.toArray)visit(await dexieDB[name].toArray());
        return found;
    }
    async function writeSetting(name, value) {
        if (typeof dexieDB !== 'undefined' && dexieDB?.globalSettings && typeof runDataPersistence === 'function') {
            await runDataPersistence(() => dexieDB.transaction('rw', dexieDB.globalSettings, () => typeof putGuardedSettings === 'function' ? putGuardedSettings([{ key: name, value }]) : dexieDB.globalSettings.put({ key: name, value })));
        } else if (typeof saveData === 'function') await saveData();
    }
    function persist(name, mutate) {
        const pending = saveTail.catch(() => {}).then(async () => {
            const store = database(), previous = store[name];
            const current = name === 'musicLibrary' ? library() : normalizeSettings(store.musicSettings || {});
            const next = mutate(current); store[name] = next;
            try {
                await writeSetting(name, next);
            } catch (error) { if (store[name] === next) { if (previous === undefined) delete store[name]; else store[name] = previous; } throw error; }
            emit(); return copy(next);
        });
        saveTail = pending; return pending;
    }
    function saveSettings(patch, expectedEndpoint) {
        let previous;
        return persist('musicSettings', current => {
            if (expectedEndpoint !== undefined && (current.endpoint || defaultEndpoint) !== expectedEndpoint) throw abortError();
            previous = current;
            return normalizeSettings({ ...current, ...patch });
        }).then(next => {
            const host = settings().endpoint, token = tokenGet(host);
            if ((previous.endpoint || defaultEndpoint) !== host) root.UvUPublicMusic?.clearCache?.();
            if (token) tokenSet(host, token, next.remember);
            if (state.track?.provider === 'gd-netease' && !next.publicSources.includes('gd-netease')) stop();
            if (PROVIDERS.includes(state.track?.provider) && previous.playbackSource !== next.playbackSource) stop();
            return settings();
        });
    }
    function toggleFavorite(track) {
        const value = normalizeTrack(track), id = key(value);
        return persist('musicLibrary', current => {
            const index = current.favorites.findIndex(item => key(item) === id);
            if (index >= 0) current.favorites.splice(index, 1);
            else { if (current.favorites.length >= 2000) throw new Error('Favorite limit reached'); current.favorites.push({ ...value, addedAt: Date.now() }); }
            return current;
        });
    }
    const makeId = () => 'music_' + Date.now().toString(36) + '_' + (++sequence).toString(36);
    async function addPlaylist(name) {
        const id = makeId();
        await persist('musicLibrary', current => { if (current.playlists.length >= 100) throw new Error('Playlist limit reached'); current.playlists.push({ id, name: text(name, 160).trim() || 'Playlist', tracks: [] }); return current; });
        return library().playlists.find(item => item.id === id);
    }
    function parsePlaylistReference(input, selected = '') {
        if (typeof input !== 'string' || input.length > 4096) throw new Error('请输入有效的歌单链接');
        const value = input.trim();
        if (/^\d{1,24}$/.test(value)) { if (!PROVIDERS.includes(selected)) throw new Error('仅填写歌单 ID 时，请先选择音乐平台'); return { provider: selected, id: value }; }
        const urls = value.match(/https?:\/\/[^\s<>"'，。；（）]+/gi) || [];
        if (urls.length !== 1) throw new Error('请粘贴一条完整的网易云或 QQ 音乐歌单链接');
        let url; try { url = new URL(urls[0]); } catch (_) { throw new Error('歌单链接无效'); }
        if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) throw new Error('歌单链接无效');
        if (['163cn.tv', '163cn.com', 'c6.y.qq.com'].includes(url.hostname)) throw new Error('请先在音乐平台打开短链接，再复制完整歌单链接');
        let source, id, route = url;
        if (url.hostname === 'music.163.com') {
            source = 'netease';
            if (url.hash.startsWith('#/')) route = new URL(url.hash.slice(1), url.origin);
            if (!/^\/(?:m\/|my\/m\/music\/)?playlist\/?$/.test(route.pathname)) throw new Error('这不是网易云歌单链接');
            if (route.searchParams.getAll('id').length !== 1) throw new Error('歌单 ID 无效');
            id = route.searchParams.get('id');
        } else if (['y.qq.com', 'i.y.qq.com'].includes(url.hostname)) {
            source = 'qq';
            const path = url.pathname.match(/^\/n\/(?:ryqq\/playlist|yqq\/(?:playlist|playsquare))\/(\d{1,24})(?:\.html)?\/?$/);
            if (path) id = path[1];
            else if (/^\/n2\/m\/share\/details\/(?:taoge|playlist)\.html$/.test(url.pathname) && url.searchParams.getAll('id').length === 1) id = url.searchParams.get('id');
            else throw new Error('这不是 QQ 音乐完整歌单链接；请在音乐平台打开后重新复制');
        } else throw new Error('仅支持网易云和 QQ 音乐歌单链接');
        if (!/^\d{1,24}$/.test(id || '')) throw new Error('歌单 ID 无效');
        return { provider: source, id };
    }
    async function previewPlaylist(input, selected = '', signal, progress, resume) {
        aborted(signal);
        const reference = parsePlaylistReference(input, selected), host = settings().endpoint;
        if (!host) throw new Error('请先在音乐账号与设置中连接音乐网关，再读取平台歌单');
        const same = resume && !resume.restartRequired && resume.provider === reference.provider && resume.id === reference.id && resume.sourceEndpoint === host && resume.partial === true && Number.isInteger(resume.nextPage) && resume.nextPage >= 1 && resume.nextPage <= 100;
        const songs = same ? tracks(resume.tracks, 1000) : [], seen = new Set(songs.map(key));
        let total = same ? resume.total : undefined, sourceRevision = same ? resume.sourceRevision : undefined;
        const draft = (nextPage, partial, reason = '', restartRequired = false) => ({
            ...reference, sourceEndpoint: host,
            name: (reference.provider === 'qq' ? 'QQ 音乐' : '网易云') + '歌单 ' + reference.id,
            tracks: songs.slice(0, 1000), partial, nextPage,
            ...(sourceRevision ? { sourceRevision } : {}),
            ...(restartRequired ? { restartRequired } : {}),
            ...(Number.isInteger(total) ? { total } : {}), truncated: partial || !!reason, reason
        });
        const sourceChanged = () => {
            const error = new Error('平台歌单已变化，请从第一页重新预览');
            if (songs.length) error.preview = draft(1, true, error.message, true);
            return error;
        };
        if (same && !sourceRevision && resume.nextPage > 1) {
            const prefix = [];
            try {
                for (let page = 1; page < resume.nextPage; page++) {
                    const data = await playlist(reference.provider, reference.id, page, signal);
                    if (!data.hasMore || Number.isInteger(total) && Number.isInteger(data.total) && total !== data.total) throw sourceChanged();
                    prefix.push(...data.tracks);
                    if (data.revision) {
                        if (sourceRevision && sourceRevision !== data.revision) throw sourceChanged();
                        sourceRevision = data.revision;
                    }
                }
            } catch (error) {
                aborted(signal);
                if (settings().endpoint !== host) throw abortError();
                if (!error.preview && songs.length) error.preview = draft(resume.nextPage, true, '暂时无法核对已读取歌曲，可重试或仅保存当前部分');
                throw error;
            }
            if (JSON.stringify(tracks(prefix, 1000).map(key)) !== JSON.stringify(songs.map(key))) throw sourceChanged();
        }
        for (let page = same ? resume.nextPage : 1; page <= 100; page++) {
            aborted(signal); if (settings().endpoint !== host) throw abortError();
            let data;
            try { data = await playlist(reference.provider, reference.id, page, signal); }
            catch (error) { aborted(signal); if (settings().endpoint !== host) throw abortError(); if (songs.length && error.name !== 'AbortError') error.preview = draft(page, true, '第' + page + '页读取失败，保留已读取歌曲，可续读或仅保存当前部分'); throw error; }
            aborted(signal); if (settings().endpoint !== host) throw abortError();
            if (page > 1 && ((sourceRevision || data.revision) && sourceRevision !== data.revision ||
                Number.isInteger(total) && Number.isInteger(data.total) && total !== data.total)) throw sourceChanged();
            sourceRevision ||= data.revision;
            if (Number.isInteger(data.total)) total = data.total;
            const before = songs.length;
            for (const song of data.tracks) {
                if (song.provider !== reference.provider) throw new Error('歌单歌曲的平台与所选来源不一致');
                const identity = key(song);
                if (!seen.has(identity)) { seen.add(identity); songs.push(song); }
            }
            if (songs.length === before && (data.hasMore || before)) {
                const error = new Error('第' + page + '页重复或为空，保留已读取歌曲');
                if (before) error.preview = draft(page, true, error.message);
                throw error;
            }
            progress?.(Math.min(songs.length, 1000));
            aborted(signal);
            if (!data.hasMore || songs.length >= 1000) {
                if (!songs.length) throw new Error('歌单为空、未公开或当前账号无法读取');
                return draft(page + 1, false, songs.length > 1000 || data.hasMore ? '最多预览1000首，仅保存已读取范围' : '');
            }
        }
        throw new Error('歌单分页过多，未能完整读取，请稍后重试');
    }
    async function importPlaylist(draft, signal) {
        aborted(signal);
        if (!draft || !PROVIDERS.includes(draft.provider) || !/^\d{1,24}$/.test(draft.id || '') || !Array.isArray(draft.tracks) || !draft.tracks.length || draft.tracks.length > 1000) throw new Error('歌单资料无效，最多导入 1000 首');
        const songs = draft.tracks.map(track => ({ ...normalizeTrack(track), addedAt: Date.now() }));
        if (songs.some(song => song.provider !== draft.provider)) throw new Error('歌单歌曲的平台与所选来源不一致');
        const id = makeId(), name = text(draft.name, 160).trim() || '导入歌单';
        const saved = await persist('musicLibrary', current => {
            aborted(signal);
            if (draft.sourceEndpoint && settings().endpoint !== draft.sourceEndpoint) throw new DOMException('音乐服务已更换，请重新预览歌单', 'AbortError');
            if (current.playlists.length >= 100) throw new Error('最多保存 100 个歌单，请先删除不需要的歌单');
            current.playlists.push({ id, name, tracks: tracks(songs, 1000) }); return current;
        });
        return saved.playlists.find(item => item.id === id);
    }
    function editPlaylist(id, edit) {
        return persist('musicLibrary', current => { const item = current.playlists.find(value => value.id === id); if (!item) throw new Error('Playlist not found'); edit(item); return current; });
    }
    function addToPlaylist(id, track) {
        const value = { ...normalizeTrack(track), addedAt: Date.now() };
        return editPlaylist(id, item => { if (!item.tracks.some(track => key(track) === key(value))) { if (item.tracks.length >= 1000) throw new Error('Playlist track limit reached'); item.tracks.push(value); } });
    }
    const removeFromPlaylist = (id, trackKey) => editPlaylist(id, item => { item.tracks = item.tracks.filter(track => key(track) !== trackKey); });
    const renamePlaylist = (id, name) => editPlaylist(id, item => { item.name = text(name,160).trim() || item.name; });
    const reorderPlaylist = (id, from, to) => editPlaylist(id, item => { if (Number.isInteger(from) && Number.isInteger(to) && from >= 0 && to >= 0 && from < item.tracks.length && to < item.tracks.length) item.tracks.splice(to,0,item.tracks.splice(from,1)[0]); });
    const removePlaylistTracks = (id, keys) => editPlaylist(id, item => { const selected=new Set(keys); item.tracks=item.tracks.filter(t=>!selected.has(key(t))); });
    async function updateLocal(track, patch) {
        const value=normalizeTrack(track); if(value.provider!=='local') throw new Error('只能编辑本地歌曲资料');
        const next=normalizeTrack({...value,title:text(patch.title,300).trim()||value.title,artists:Array.isArray(patch.artists)?patch.artists:value.artists,album:patch.album===undefined?value.album:text(patch.album,300),cover:patch.cover===undefined?value.cover:safeURL(patch.cover,true)}), id=key(value);
        const replace=list=>list.map(t=>key(t)===id?next:t);
        await persist('musicLibrary', current=>({...current,favorites:replace(current.favorites),recent:replace(current.recent),queue:replace(current.queue),playlists:current.playlists.map(p=>({...p,tracks:replace(p.tracks)}))}));
        state.queue=replace(state.queue); if(state.track&&key(state.track)===id){state.track={...next,duration:state.duration};metadataKey='';}saveQueue();emit();return next;
    }

    const vaultKey = host => 'uvu.music.session.v1:' + encodeURIComponent(host);
    function tokenGet(host) { try { return sessionStorage.getItem(vaultKey(host)) || localStorage.getItem(vaultKey(host)) || ''; } catch (_) { return ''; } }
    function tokenSet(host, token, remember) {
        const name = vaultKey(host);
        let previousSession, previousLocal;
        try {
            previousSession = sessionStorage.getItem(name); previousLocal = localStorage.getItem(name);
            (remember ? localStorage : sessionStorage).setItem(name, token); (remember ? sessionStorage : localStorage).removeItem(name);
        } catch (_) {
            try {
                previousSession == null ? sessionStorage.removeItem(name) : sessionStorage.setItem(name, previousSession);
                previousLocal == null ? localStorage.removeItem(name) : localStorage.setItem(name, previousLocal);
            } catch (_) {}
            throw new Error('Music session storage unavailable');
        }
    }
    function tokenClear(host) { try { sessionStorage.removeItem(vaultKey(host)); localStorage.removeItem(vaultKey(host)); } catch (_) {} }
    function aborted(signal) { if (signal?.aborted) throw abortError(); }
    function withSignal(promise, signal) {
        if (!signal) return promise;
        aborted(signal);
        return new Promise((resolve, reject) => {
            const cancel = () => { cleanup(); reject(abortError()); };
            const cleanup = () => signal.removeEventListener('abort', cancel);
            signal.addEventListener('abort', cancel, { once: true });
            promise.then(value => { cleanup(); resolve(value); }, error => { cleanup(); reject(error); });
        });
    }
    async function readJSON(response) {
        if (Number(response.headers?.get('content-length')) > MAX_JSON) throw new Error('Music response is too large');
        let raw = '';
        if (response.body?.getReader && typeof TextDecoder === 'function') {
            const reader = response.body.getReader(), decoder = new TextDecoder(); let size = 0;
            try {
                while (true) { const part = await reader.read(); if (part.done) break; size += part.value.byteLength; if (size > MAX_JSON) throw new Error('Music response is too large'); raw += decoder.decode(part.value, { stream: true }); }
                raw += decoder.decode();
            } catch (error) { try { await reader.cancel(); } catch (_) {} throw error; }
        } else { raw = await response.text(); if (raw.length > MAX_JSON) throw new Error('Music response is too large'); }
        let result; try { result = JSON.parse(raw); } catch (_) { throw new Error('Music gateway returned invalid JSON'); }
        if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('Music gateway returned invalid data');
        return result;
    }
    function gatewayError(status, raw) {
        const detail = raw?.error && typeof raw.error === 'object' ? raw.error : {};
        const code = /^[a-z][a-z0-9_]{0,79}$/.test(detail.code || '') ? detail.code : '';
        const message = text(detail.message, 2000).replace(/[\r\n\t]+/g, ' ')
            .replace(/https?:\/\/[^\s<>"']+/gi, '[链接已隐藏]')
            .replace(/\bBearer\s+[^\s,;]+/gi, 'Bearer [已隐藏]')
            .replace(/\b(cookie|authorization|token|credential|secret|password|api[_-]?key)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, '$1=[已隐藏]').slice(0, 300);
        const messages = {
            persistence_disabled: '音乐网关未启用加密会话保存。请取消“记住登录”，或由管理员配置加密存储后重试。',
            account_required: '请先登录对应的音乐平台账号，再读取歌单或播放账号专属内容。',
            unauthorized: '音乐登录会话已失效，请重新连接网关并登录。',
            origin_denied: '音乐网关未允许当前页面地址，请在网关的允许来源中加入本站地址。',
            engine_not_installed: '音乐网关尚未安装平台引擎，请先完成服务端安装。',
            provider_unavailable: '音乐平台暂时不可用，请稍后重试或切换平台。',
            provider_timeout: '音乐平台请求超时，请检查网关网络后重试。',
            rate_limited: '音乐请求过于频繁，请稍后重试。',
            request_limit: '音乐请求过多，请等待当前请求完成后重试。',
            session_limit: '音乐网关会话数量已达上限，请稍后重试或联系管理员。',
            qr_expired: '登录二维码已过期，请生成新的二维码。',
            qr_not_found: '登录二维码不存在或属于其他会话，请重新生成。',
            gateway_closed: '音乐网关正在关闭，请稍后重新连接。'
        };
        const error = new Error(messages[code] || (message ? '音乐服务请求失败：' + message : '音乐服务请求失败（' + status + '），请稍后重试。'));
        error.status = status; if (code) error.code = code; if (message) error.gatewayMessage = message;
        return error;
    }
    async function transport(host, path, { method = 'GET', body, signal, token, timeoutMs = 20000 } = {}) {
        aborted(signal);
        const controller = new AbortController(), relay = () => controller.abort();
        signal?.addEventListener('abort', relay, { once: true });
        const timer = setTimeout(() => controller.abort(), timeoutMs); timer?.unref?.();
        try {
            const response = await fetch(host + '/v1' + path, { method, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: controller.signal,
                headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
                ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
            if (!response.ok) {
                let detail; try { detail = await readJSON(response); } catch (_) {}
                aborted(controller.signal); const error = gatewayError(response.status, detail); error.retryAfterMs = runtime()?.retryDelay(response.headers?.get('retry-after')) || 0; throw error;
            }
            const result = await readJSON(response); aborted(controller.signal); return result;
        } finally { clearTimeout(timer); signal?.removeEventListener('abort', relay); }
    }
    function session(host, signal) {
        const existing = tokenGet(host); if (existing) return withSignal(Promise.resolve(existing), signal);
        let pending = sessions.get(host);
        if (!pending) {
            pending = transport(host, '/session', { method: 'POST', body: { remember: settings().remember } }).then(result => {
                if (settings().endpoint !== host) throw abortError();
                const token = result.token;
                if (typeof token !== 'string' || !token || token.length > 4096 || /[\r\n]/.test(token)) throw new Error('Invalid music session');
                tokenSet(host, token, settings().remember); return token;
            }).finally(() => { if (sessions.get(host) === pending) sessions.delete(host); });
            sessions.set(host, pending);
        }
        return withSignal(pending, signal);
    }
    function request(path, options = {}) {
        if (typeof path !== 'string' || path.length > 3000 || !/^\/(?:health|accounts(?:\/(?:netease|qq)(?:\/qr(?:\/[a-zA-Z0-9_-]{1,200})?|\/playlists)?)?|search|track\/(?:netease|qq)\/[^/?#]+\/(?:stream|lyrics)|playlist\/(?:netease|qq)\/[^/?#]+)(?:\?[^#]*)?$/.test(path)) throw new Error('Invalid music API route');
        if (!['GET', 'POST', 'DELETE'].includes(options.method || 'GET')) throw new Error('Invalid music API method');
        return (async () => {
            const source = path.match(/\/(netease|qq)(?:\/|\?|$)/)?.[1];
            const health = source && runtime()?.sourceState(source);
            if (health?.cooldownUntil > Date.now()) throw Object.assign(new Error('此音源正在冷却，请稍后重试'), {code:'rate_limited',status:429});
            const started = Date.now();
            const host = settings().endpoint; if (!host) throw new Error('音乐登录服务尚未配置，请由部署者配置服务地址');
            aborted(options.signal);
            let token = await session(host, options.signal);
            if (settings().endpoint !== host) throw abortError();
            try { const result = await transport(host, path, { ...options, token }); if (settings().endpoint !== host) throw abortError(); if(source) runtime()?.sourceState(source,{connected:true,failures:0,cooldownUntil:0}); runtime()?.record({provider:source,stage:'request',status:200,elapsedMs:Date.now()-started}); return result; }
            catch (error) {
                runtime()?.record({provider:source,stage:'request',code:error.code,status:error.status,elapsedMs:Date.now()-started});
                if (source && error.name !== 'AbortError') { const failures=(health?.failures||0)+1;runtime()?.sourceState(source,{failures,cooldownUntil:error.status===429?Date.now()+(error.retryAfterMs||60000):failures>=3?Date.now()+30000:0,...(error.status===401?{loggedIn:false}:{})}); }
                if (error.status !== 401 || (error.code && error.code !== 'unauthorized')) throw error;
                if (settings().endpoint !== host) throw abortError();
                if (tokenGet(host) === token) tokenClear(host);
                token = await session(host, options.signal);
                if (settings().endpoint !== host) throw abortError();
                const result = await transport(host, path, { ...options, token }); if (settings().endpoint !== host) throw abortError(); return result;
            }
        })();
    }
    function provider(value) { if (!PROVIDERS.includes(value)) throw new Error('Invalid music provider'); return value; }
    function connect(signal) {
        const host = settings().endpoint;
        return connectTo(host, host, signal);
    }
    async function switchGateway(value, remember, signal) {
        const previous = settings().endpoint;
        const customEndpoint = endpoint(value);
        const host = customEndpoint || defaultEndpoint;
        const health = await connectTo(host, previous, signal);
        if (!health.ok || health.ready === false) throw new Error('服务已连接，平台引擎尚未安装，请由部署者检查部署日志');
        let token = tokenGet(host);
        async function openSession() {
            const result = await transport(host, '/session', { method: 'POST', body: { remember: remember === true }, signal });
            if (typeof result.token !== 'string' || !result.token || result.token.length > 4096 || /[\r\n]/.test(result.token)) {
                throw new Error('Invalid music session');
            }
            return result.token;
        }
        if (!token) token = await openSession();
        let data;
        try {
            data = await transport(host, '/accounts', { token, signal });
        } catch (error) {
            if (error.status !== 401 || (error.code && error.code !== 'unauthorized')) throw error;
            token = await openSession();
            data = await transport(host, '/accounts', { token, signal });
        }
        aborted(signal);
        if (settings().endpoint !== previous) throw abortError();
        const storedToken = tokenGet(host);
        tokenSet(host, token, remember);
        try {
            await saveSettings({ endpoint: customEndpoint, remember }, previous);
        } catch (error) {
            if (!storedToken && settings().endpoint !== host && tokenGet(host) === token) tokenClear(host);
            throw error;
        }
        return { health, accounts: accountRows(data) };
    }
    async function connectTo(host, expectedEndpoint, signal) {
        if (!host) throw new Error('音乐登录服务尚未配置，请由部署者配置服务地址');
        // A public health check can wake free hosting without creating or sending account credentials.
        const deadline = Date.now() + 90000;
        let attempt = 0;
        while (true) {
            aborted(signal);
            if (settings().endpoint !== expectedEndpoint) throw abortError();
            const remaining = deadline - Date.now();
            if (remaining <= 0) throw new Error('音乐服务连接超时；免费服务可能仍在唤醒，请稍后重试');
            try {
                const result = await transport(host, '/health', { signal, timeoutMs: remaining });
                if (settings().endpoint !== expectedEndpoint) throw abortError();
                return result;
            } catch (error) {
                aborted(signal);
                if (settings().endpoint !== expectedEndpoint) throw abortError();
                if (error.name === 'AbortError') throw new Error('音乐服务连接超时；免费服务可能仍在唤醒，请稍后重试');
                // Render can serve a 503/loading HTML page before the gateway and its CORS headers exist.
                if (![502, 503, 504].includes(error.status) && error.name !== 'TypeError' && error.message !== 'Music gateway returned invalid JSON') throw error;
                const delay = Math.min(1000 * ++attempt, 5000, deadline - Date.now());
                if (delay <= 0) continue;
                await new Promise((resolve, reject) => {
                    const cancel = () => { clearTimeout(timer); signal?.removeEventListener('abort', cancel); reject(abortError()); };
                    const timer = setTimeout(() => { signal?.removeEventListener('abort', cancel); resolve(); }, delay);
                    signal?.addEventListener('abort', cancel, { once: true });
                    if (signal?.aborted) cancel();
                });
            }
        }
    }
    function publicAdapter() {
        if (!settings().publicSources.includes('gd-netease')) throw new Error('请先在音乐设置中开启 GD 音乐台公共源');
        if (!root.UvUPublicMusic) throw new Error('公共音乐模块尚未加载，请刷新页面');
        return root.UvUPublicMusic;
    }
    const usesPublic = track => track.provider === 'gd-netease' || (PROVIDERS.includes(track.provider) && settings().playbackSource === 'public');
    async function publicTrack(track, signal) {
        if (track.provider === 'gd-netease') { publicAdapter(); return track; }
        const matched = normalizeTrack(await publicAdapter().match(track, signal));
        aborted(signal); publicAdapter();
        if (!usesPublic(track)) throw abortError();
        if (matched.provider !== 'gd-netease') throw new Error('公共源匹配结果无效');
        return matched;
    }
    const part = value => { const output = text(String(value ?? ''), 200); if (!output) throw new Error('Missing music ID'); return encodeURIComponent(output); };
    const user = raw => raw && typeof raw === 'object' ? { id: text(String(raw.id ?? ''), 160), name: text(raw.name, 160), avatar: safeURL(raw.avatar, true) } : undefined;
    const resultTracks = raw => ({ tracks: tracks(raw.tracks, 200), hasMore: raw.hasMore === true });
    function accountRows(raw) {
        return { accounts: (Array.isArray(raw.accounts) ? raw.accounts : []).filter(item => PROVIDERS.includes(item?.provider)).slice(0, 2).map(item => ({ provider: item.provider, loggedIn: item.loggedIn === true, ...(item.user ? { user: user(item.user) } : {}) })) };
    }
    async function accounts(signal) {
        const data = accountRows(await request('/accounts', { signal }));
        for (const item of data.accounts) runtime()?.sourceState(item.provider,{connected:true,loggedIn:item.loggedIn});
        return data;
    }
    async function createQR(value, signal) {
        const raw = await request('/accounts/' + provider(value) + '/qr', { method: 'POST', body: {}, signal });
        if (!/^[a-zA-Z0-9_-]{1,200}$/.test(raw.id || '')) throw new Error('Invalid music QR response');
        const image = safeURL(raw.image) || (/^data:image\/png;base64,[a-zA-Z0-9+/=]{1,400000}$/.test(raw.image || '') ? raw.image : '');
        return { id: raw.id, image, url: safeURL(raw.url), expiresAt: number(raw.expiresAt, Number.MAX_SAFE_INTEGER) };
    }
    async function pollQR(value, id, signal) {
        const raw = await request('/accounts/' + provider(value) + '/qr/' + part(id), { signal });
        if (!['waiting', 'scanned', 'authorized', 'expired'].includes(raw.status)) throw new Error('Invalid music QR state');
        return { status: raw.status, ...(raw.user ? { user: user(raw.user) } : {}) };
    }
    async function search(q, selected = settings().providers, page = 1, signal) {
        const query = text(q, 200).trim(); if (!query) return { tracks: [], errors: [], hasMore: false };
        if (selected?.includes('navidrome')) return { ...await root.UvUMusicExtensions.navidrome.search(query,{offset:(Math.max(1,page)-1)*20,count:20,signal}), errors:[] };
        if (Array.isArray(selected) && selected.includes('gd-netease')) {
            if (selected.some(value => PROVIDERS.includes(value))) throw new Error('请分别选择公共源或账号源搜索');
            const raw = await publicAdapter().search('gd-netease', query, page, signal); publicAdapter(); aborted(signal);
            return { ...resultTracks(raw), errors: [] };
        }
        const providers = PROVIDERS.filter(value => Array.isArray(selected) && selected.includes(value));
        if (!providers.length) return { tracks: [], errors: [], hasMore: false };
        const raw = await request('/search?providers=' + providers.join(',') + '&q=' + encodeURIComponent(query) + '&page=' + Math.max(1, Math.min(100, Math.floor(Number(page) || 1))), { signal });
        const errors = (Array.isArray(raw.errors) ? raw.errors : []).slice(0, 2)
            .map(item => ({ provider: providers.includes(item?.provider) ? item.provider : '', message: text(item?.message, 300) }));
        const moreByProvider = Object.fromEntries(providers
            .filter(provider => typeof raw.moreByProvider?.[provider] === 'boolean')
            .map(provider => [provider, raw.moreByProvider[provider]]));
        return { ...resultTracks(raw), errors, moreByProvider };
    }
    async function playlists(value, signal) {
        const raw = await request('/accounts/' + provider(value) + '/playlists', { signal });
        return { playlists: (Array.isArray(raw.playlists) ? raw.playlists : []).filter(item => item && item.id != null).slice(0, 200).map(item => ({ id: text(String(item.id), 160), name: text(item.name, 200), cover: safeURL(item.cover, true), count: number(item.count, 100000) })) };
    }
    async function playlist(value, id, page = 1, signal) {
        const raw = await request('/playlist/' + provider(value) + '/' + part(id) + '?page=' + Math.max(1, Math.min(100, Math.floor(Number(page) || 1))), { signal });
        if (!Array.isArray(raw.tracks) || raw.tracks.length > 200 || raw.tracks.some(song => !song || song.provider !== value)) throw new Error('音乐服务返回的歌单格式无效');
        raw.tracks.forEach(normalizeTrack);
        return { ...resultTracks(raw), ...(/^[a-f0-9]{64}$/.test(raw.revision || '') ? { revision: raw.revision } : {}),
            ...(Number.isInteger(raw.total) && raw.total >= 0 && raw.total <= 100000 ? { total: raw.total } : {}) };
    }
    async function lyrics(track, signal) {
        aborted(signal);const value = normalizeTrack(track);
        const finish = raw => root.UvUMusicLyrics?.resolved ? root.UvUMusicLyrics.resolved(value,raw,signal) : raw;
        const actual=state.track&&key(state.track)===key(value)?playingSourceTrack:null,knownKey=actual?key(actual):key(value);
        if(actual&&!playingVersionKnown)return {lyric:'',translation:'',resolvedKey:'unknown-offline',source:'offline-unknown',sourceError:true};
        const bound=root.UvUMusicLyrics?.bound?.(value,knownKey);if(bound)return finish({...bound,resolvedKey:knownKey});
        if (value.provider === 'local') return finish({lyric:value.embeddedLyrics||'',translation:'',resolvedKey:key(value)});
        if (value.provider === 'navidrome') {try{const r=await root.UvUMusicExtensions.navidrome.lyrics(value,signal);return finish({...r,lyric:r.lyric||r.text||'',resolvedKey:key(value)});}catch(e){aborted(signal);if(e.name==='AbortError')throw e;return finish({lyric:'',translation:'',resolvedKey:key(value),sourceError:true});}}
        const isPublic = actual?actual.provider==='gd-netease':usesPublic(value), resolved = actual || (isPublic ? await publicTrack(value,signal) : value),sourcePreference=usesPublic(value);
        aborted(signal);
        const binding=root.UvUMusicLyrics?.bound?.(value,key(resolved));if(binding)return finish({...binding,resolvedKey:key(resolved)});
        const id=(isPublic?'public':settings().endpoint)+':'+key(resolved),saved=lyricCache.get(id);if(saved&&saved.until>Date.now())return finish({...copy(saved.value),resolvedKey:key(resolved)});
        let raw;try{raw=isPublic?await publicAdapter().lyrics(resolved,signal):await request('/track/' + provider(resolved.provider) + '/' + part(resolved.id) + '/lyrics', { signal });}catch(e){aborted(signal);if(e.name==='AbortError')throw e;if(!root.UvUMusicLyrics?.preferences?.().lrclib)throw e;raw={lyric:'',translation:'',sourceError:true};}
        if (sourcePreference !== usesPublic(value)) throw abortError();
        if(isPublic)publicAdapter();aborted(signal);const result={lyric:text(raw.lyric,100000),translation:text(raw.translation,100000)};
        if(lyricCache.size>=20)lyricCache.delete(lyricCache.keys().next().value);lyricCache.set(id,{value:result,until:Date.now()+600000});return finish({...copy(result),resolvedKey:key(resolved)});
    }
    function clearMetadataCache(){const count=lyricCache.size;lyricCache.clear();root.UvUPublicMusic?.clearCache?.();return count;}

    function localDB() {
        if (!blobDatabase) blobDatabase = new Promise((resolve, reject) => {
            if (typeof indexedDB === 'undefined') { reject(new Error('Local audio storage is unavailable')); return; }
            let settled = false;
            const fail = error => { if (settled) return; settled = true; clearTimeout(timer); reject(error); };
            const timer = setTimeout(() => fail(new Error('本地音频存储连接超时，请关闭其他页面后重试')), 3000);
            const pending = indexedDB.open('uvu-music-local', 1);
            pending.onupgradeneeded = () => pending.result.createObjectStore('audio', { keyPath: 'id' });
            pending.onblocked = () => fail(new Error('本地音频存储被其他页面占用，请关闭后重试'));
            pending.onerror = () => fail(new Error('Local audio storage is unavailable'));
            pending.onsuccess = () => { if (settled) { pending.result.close(); return; } settled = true; clearTimeout(timer); pending.result.onversionchange = () => { pending.result.close(); blobDatabase = undefined; }; resolve(pending.result); };
        }).catch(error => { blobDatabase = undefined; throw error; });
        return blobDatabase;
    }
    async function localRecord(mode, action) {
        const store = await localDB();
        return new Promise((resolve, reject) => {
            const transaction = store.transaction('audio', mode), pending = action(transaction.objectStore('audio'));
            transaction.oncomplete = () => resolve(pending.result);
            transaction.onerror = transaction.onabort = () => reject(new Error('Local audio storage failed'));
        });
    }
    async function importLocal(file, { signal } = {}) {
        aborted(signal);
        if (!file || typeof file.size !== 'number' || file.size <= 0 || file.size > 30 * 1024 * 1024) throw new Error('Choose an audio file up to 30 MB');
        if (!/^audio\/(mpeg|mp3|mp4|aac|x-m4a|ogg|wav|x-wav|webm|flac|x-flac)$/i.test(file.type || '')) {
            if (file.type && file.type !== 'application/octet-stream') throw new Error('Choose an audio file up to 30 MB');
            const ext = String(file.name || '').split('.').pop().toLowerCase(), b = new Uint8Array(await file.slice(0, 16).arrayBuffer()), ascii = (offset, value) => [...value].every((char, i) => b[offset + i] === char.charCodeAt(0));
            const valid = ext === 'mp3' ? ascii(0, 'ID3') || b[0] === 255 && (b[1] & 0xe0) === 0xe0 : ext === 'wav' ? ascii(0, 'RIFF') && ascii(8, 'WAVE') : ['m4a', 'mp4'].includes(ext) ? ascii(4, 'ftyp') : ext === 'ogg' ? ascii(0, 'OggS') : ext === 'flac' ? ascii(0, 'fLaC') : ext === 'aac' ? b[0] === 255 && (b[1] & 0xf6) === 0xf0 : ext === 'webm' && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3;
            if (!valid) throw new Error('音频格式无法确认，请选择有效音频文件');
        }
        const meta=await root.UvUMusicMetadata?.read(file,{signal})||{},id = makeId(), value = normalizeTrack({ provider: 'local', id, localId: id, title: text(file.name, 300).replace(/\.[^.]+$/, ''), artists: [],...meta,cover:meta.coverData||meta.cover||'', availability: 'full' });
        aborted(signal); await localRecord('readwrite', store => store.put({ id, blob: file }));
        try { aborted(signal); await persist('musicLibrary', current => { aborted(signal); if (current.favorites.length >= 2000) throw new Error('Favorite limit reached'); current.favorites.push({ ...value, addedAt: Date.now() }); return current; }); } catch (error) { try { await localRecord('readwrite', store => store.delete(id)); } catch (_) {} throw error; }
        return value;
    }
    function importURL(url, meta = {}) {
        const source = safeURL(url); if (!source) throw new Error('Use an HTTPS audio URL (HTTP is allowed on localhost)');
        const value = normalizeTrack({ ...meta, provider: 'local', id: text(meta.id, 160) || makeId(), availability: 'unknown' });
        if (directSources.size >= 500 && !directSources.has(key(value))) throw new Error('Direct audio limit reached');
        directSources.set(key(value), source); return value;
    }
    async function deleteLocal(track) {
        const value = normalizeTrack(track);
        if (value.provider !== 'local') throw new Error('Only local audio can be deleted from this device');
        const matches = item => item?.provider === 'local' && (key(item) === key(value) || (value.localId && item.localId === value.localId));
        const pending = saveTail.catch(() => {}).then(async () => {
            const store = database(), previous = store.musicLibrary, current = library();
            const retained = values => values.filter(item => !matches(item));
            const next = { ...current, favorites: retained(current.favorites), recent: retained(current.recent), queue: retained(current.queue),
                playlists: current.playlists.map(item => ({ ...item, tracks: retained(item.tracks) })) };
            const record = value.localId ? await localRecord('readonly', table => table.get(value.localId)) : null;
            if (value.localId) await localRecord('readwrite', table => table.delete(value.localId));
            store.musicLibrary = next;
            try { await writeSetting('musicLibrary', next); }
            catch (error) {
                if (store.musicLibrary === next) { if (previous === undefined) delete store.musicLibrary; else store.musicLibrary = previous; }
                if (record) {
                    try { await localRecord('readwrite', table => table.put(record)); }
                    catch (_) { throw new Error('删除音乐保存失败，本地音频恢复也失败；请保留原始文件后重试。', { cause: error }); }
                }
                throw error;
            }
            directSources.delete(key(value));
            restore(); state.queue = retained(state.queue);
            if (matches(state.track)) stop();
            else { state.index = state.track ? state.queue.findIndex(item => key(item) === key(state.track)) : -1; emit(); }
            return copy(next);
        });
        saveTail = pending; return pending;
    }

    const state = { track: null, queue: [], index: -1, playing: false, phase: 'idle', position: 0, duration: 0, mode: 'order', error: '', errorCode: '', sleepAt: 0, skipUnavailable:false, queueLabel:'', queueVersion:0, volume:1 };
    const checkpointKey = 'uvu.music.position.v1:' + (root.location?.pathname || '/');
    let lastCheckpoint = 0;
    function checkpointEnabled() { try { return sessionStorage.getItem(checkpointKey) !== null; } catch (_) { return false; } }
    const persistentKey = checkpointKey + ':persistent';
    function setCheckpoint(enabled) {
        try {
            if (!enabled) sessionStorage.removeItem(checkpointKey);
            else if (!checkpointEnabled()) sessionStorage.setItem(checkpointKey, '{}');
            lastCheckpoint = 0; saveCheckpoint();
        } catch (_) { return false; }
        return checkpointEnabled() === enabled;
    }
    function saveCheckpoint() {
        if (!state.track || state.position < 1) return;
        try { if(checkpointEnabled()) sessionStorage.setItem(checkpointKey, JSON.stringify({ provider: state.track.provider, serverId: state.track.serverId || '', id: state.track.id, position: state.position })); if(playbackPrefs().persistentCheckpoint) localStorage.setItem(persistentKey,JSON.stringify({track:state.track,position:state.position,queue:state.queue,mode:state.mode,at:Date.now()})); lastCheckpoint = Date.now(); } catch (_) {}
    }
    function checkpoint() {
        try {
            if(playbackPrefs().persistentCheckpoint){const saved=JSON.parse(localStorage.getItem(persistentKey));if(saved?.track&&Number.isFinite(saved.position)&&saved.position>=1&&Date.now()-saved.at<90*86400000)return {track:normalizeTrack(saved.track),position:number(saved.position),queue:tracks(saved.queue,MAX_QUEUE),mode:['order','list','shuffle','one'].includes(saved.mode)?saved.mode:'order'};}
            const saved = JSON.parse(sessionStorage.getItem(checkpointKey));
            if (!saved || !Number.isFinite(saved.position) || saved.position < 1) return null;
            const stored = library();
            const matches = [...stored.queue, ...stored.recent, ...stored.favorites].filter(t => t.provider === saved.provider && t.id === saved.id &&
                (t.provider !== 'local' || t.localId) && (!saved.serverId || (t.serverId || '') === saved.serverId));
            const unique = new Map(matches.map(track => [key(track), track]));
            const track = unique.size === 1 ? unique.values().next().value : null;
            return track ? { track, position: number(saved.position) } : null;
        } catch (_) { return null; }
    }
    let shuffleBag=[], visits=[], visitIndex=-1, priority=[];
    const failedKeys=new Set();
    function resetShuffle(current=state.track){shuffleBag=state.queue.map(key).filter(id=>!current||id!==key(current));for(let i=shuffleBag.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[shuffleBag[i],shuffleBag[j]]=[shuffleBag[j],shuffleBag[i]];}}
    function queueChanged(){state.index=state.track?state.queue.findIndex(t=>key(t)===key(state.track)):-1;const ids=new Set(state.queue.map(key));shuffleBag=shuffleBag.filter(id=>ids.has(id));priority=priority.filter(id=>ids.has(id));saveQueue();emit();}
    let restored = false, restoredLibrary, playerTouched = false, audio = null, objectURL = '', intent = 0, seekRevision = 0, loadController, metadataKey = '', stallTimer, audioCleanup, sleepRule=null, voiceLease=null,playingSourceTrack=null,playingVersionKnown=true;
    const sleepStorageKey = 'uvu.music.sleep.v1:' + (root.location?.pathname || '/');
    function restore(touch = false) {
        const raw = database().musicLibrary;
        if (!restored || (!playerTouched && raw !== restoredLibrary)) {
            restored = true; restoredLibrary = raw; const stored = library(); state.queue = stored.queue; state.mode = stored.playerPrefs.mode;state.skipUnavailable=stored.playerPrefs.skipUnavailable;state.queueLabel=stored.playerPrefs.queueLabel;resetShuffle();
        }
        if (touch) playerTouched = true;
    }
    function snapshot() { restore(); return copy(state); }
    function mediaState() {
        if (typeof navigator === 'undefined' || !navigator.mediaSession) return;
        const media = navigator.mediaSession;
        try {
            media.playbackState = state.playing ? 'playing' : state.track ? 'paused' : 'none';
            const trackKey = state.track ? JSON.stringify([key(state.track),state.track.title,state.track.artists,state.track.album,state.track.cover]) : '';
            if (trackKey !== metadataKey && typeof MediaMetadata === 'function') {
                media.metadata = state.track ? new MediaMetadata({ title: state.track.title, artist: state.track.artists.join(', '), album: state.track.album, ...(state.track.cover ? { artwork: [{ src: state.track.cover }] } : {}) }) : null;
                metadataKey = trackKey;
            }
            if (media.setPositionState && state.duration > 0 && Number.isFinite(state.duration)) media.setPositionState({ duration: state.duration, playbackRate: 1, position: Math.min(state.duration, state.position) });
            else if (media.setPositionState) media.setPositionState();
        } catch (_) {}
    }
    let lastNotification;
    const freezeMetadata = value => { if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); for (const item of Object.values(value)) freezeMetadata(item); } return value; };
    function emit(positionOnly = false) {
        const current = positionOnly && lastNotification ? Object.freeze({ ...lastNotification, position: state.position, duration: state.duration }) : freezeMetadata(snapshot());
        lastNotification = current;
        for (const listener of listeners) { try { listener(current); } catch (_) {} }
        try { root.dispatchEvent?.(new CustomEvent('music-state', { detail: current })); } catch (_) {}
        mediaState();
    }
    function saveQueue() {
        return persist('musicLibrary', current => ({
            ...current,
            queue: tracks(state.queue, MAX_QUEUE),
            playerPrefs: { mode: state.mode, skipUnavailable: state.skipUnavailable, queueLabel: state.queueLabel }
        })).catch(() => root.showToast?.('播放队列未保存，请检查存储空间'));
    }
    function unload() {
        clearTimeout(stallTimer);
        loadController?.abort(); loadController = null;
        if (audio) { const old = audio; audio = null; old.pause(); old.removeAttribute('src'); old.load(); }
        audioCleanup?.();audioCleanup=null;
        playingSourceTrack=null;playingVersionKnown=true;
        runtime()?.coordinator.release();
        if (objectURL) { URL.revokeObjectURL(objectURL); objectURL = ''; }
    }
    function fail(error) {
        if(state.phase==='error'||state.phase==='blocked')return Promise.resolve(false);
        // A media error also invalidates a play() promise still waiting to settle.
        ++intent; clearTimeout(stallTimer);
        const wasAttempting=state.playing||state.phase==='loading';
        state.playing=false;audio?.pause();state.phase=error?.name==='NotAllowedError'?'blocked':'error';
        const message=String(error?.message||'');state.errorCode=state.phase==='blocked'?'permission':['account_required','unauthorized'].includes(error?.code)?'account':error?.code==='stalled'?'stalled':error?.code==='public_match'?'public_match':/decode|format|could not be loaded|not supported/i.test(message)?'decode':/429|rate|limit|限流|过于频繁/i.test(message)?'rate_limit':/unavailable|not found|无.*地址|不可用|试听/i.test(message)?'unavailable':'network';
        state.error={permission:'请点击播放以允许音频播放',account:'音乐账号未登录或已过期，请重新登录',decode:'音频格式不支持或文件无法解码',rate_limit:'音乐服务请求过多，请稍后重试',public_match:'公共源未找到唯一匹配，请手动搜索歌名和歌手',unavailable:'歌曲暂无可用音源',network:'音频加载失败，请检查网络后重试',stalled:'音频缓冲超时，请检查网络后点击重试'}[state.errorCode];emit();
        runtime()?.record({provider:state.track?.provider,stage:'playback',phase:state.phase,code:state.errorCode,status:error?.status});
        if(wasAttempting&&state.skipUnavailable&&['network','decode','unavailable','public_match'].includes(state.errorCode)&&state.track){
            failedKeys.add(key(state.track));const next=state.queue.find((t,i)=>i>state.index&&!failedKeys.has(key(t)))||state.queue.find(t=>!failedKeys.has(key(t)));
            if(next&&failedKeys.size<Math.min(state.queue.length,5))return play(next,undefined,{keepFailures:true});
            state.error+='；已停止自动跳过';emit();
        }return Promise.resolve(false);
    }
    let lifePlayback;
    function playAudio(current, generation) {
        if (!current || generation !== intent) return Promise.resolve();
        state.error = ''; state.errorCode=''; state.phase='loading'; emit();
        let result; try { result = current.play(); } catch (error) { result = Promise.reject(error); }
        return Promise.resolve(result).then(() => {
            if (generation !== intent || audio !== current) { if (audio !== current) current.pause(); return; }
            state.playing = true; state.phase = 'playing'; emit();
            if (lifePlayback?.audio !== current) {
                const chat = typeof currentChatType !== 'undefined' && currentChatType === 'private' ? db.characters?.find(item => item.id === currentChatId) : null;
                lifePlayback = { audio: current, owner: chat ? root.UvUCalendar?.owner(chat) : '', id: root.crypto?.randomUUID?.() || String(Date.now()) };
                root.UvULifeBus?.record(lifePlayback.owner, 'music.playback.started', { trackId: String(state.track?.id || ''), title: state.track?.title || '', artist: (state.track?.artists || []).join(', '), sessionId: lifePlayback.id }, 'music', lifePlayback.id);
            }
        }, error => { if (generation === intent && audio === current) return fail(error); });
    }
    async function resolveSource(track, signal) {
        const gateway = settings().endpoint;
        const cached = await root.UvUMusicExtensions?.offline?.resolve(track);
        aborted(signal);
        if (gateway !== settings().endpoint) throw abortError();
        const selected = usesPublic(track) ? root.UvUPublicMusic?.selectedMatch?.(track) : null;
        const eligibleCache = cached && (!selected || (cached.resolvedVersionKnown &&
            cached.resolvedTrack && key(cached.resolvedTrack) === key(selected))) ? cached : null;
        if (eligibleCache && (eligibleCache.availability === 'full' || track.provider === 'local')) return eligibleCache;
        try {
            const online = await resolveUncachedSource(track, signal);
            aborted(signal);
            if (gateway !== settings().endpoint) throw abortError();
            return eligibleCache && online.availability !== 'full' ? eligibleCache : online;
        } catch (error) {
            aborted(signal);
            if (gateway !== settings().endpoint || error.name === 'AbortError') throw abortError();
            if (eligibleCache) return eligibleCache;
            throw error;
        }
    }
    async function resolveUncachedSource(track, signal) {
        const recording = { resolvedTrack: track, resolvedKey: key(track), resolvedVersionKnown: true };
        if (track.provider === 'navidrome') return { ...await root.UvUMusicExtensions.navidrome.resolve(track, signal), ...recording };
        if (track.provider === 'local') {
            if (directSources.has(key(track))) return { url: directSources.get(key(track)), availability: 'full', ...recording };
            if (!track.localId) throw new Error('This direct audio URL must be imported again');
            const record = await localRecord('readonly', store => store.get(track.localId)); aborted(signal);
            if (!record?.blob) throw new Error('Local audio is missing on this device');
            return { blob: record.blob, availability: 'full', ...recording };
        }
        const isPublic = usesPublic(track), resolved = isPublic ? await publicTrack(track,signal) : track;
        aborted(signal);
        const result = isPublic ? await publicAdapter().stream(resolved, signal) : await request('/track/' + track.provider + '/' + part(track.id) + '/stream', { signal });
        if (isPublic !== usesPublic(track)) throw abortError();
        if (isPublic) publicAdapter();
        if (result.availability === 'unavailable') throw new Error('This track is unavailable for this account');
        const url = safeURL(result.url); if (!url) throw new Error('Music gateway returned an unsafe media URL');
        return { url, availability: ['preview', 'full'].includes(result.availability) ? result.availability : 'unknown', ...(isPublic && safeURL(result.cover,true) ? {cover:safeURL(result.cover,true)} : {}), ...(Number.isFinite(result.bitrate)?{bitrate:result.bitrate}:{}), ...(typeof result.codec==='string'?{codec:text(result.codec,40)}:{}), resolvedKey:key(resolved),resolvedTrack:resolved };
    }
    async function play(track, queue, options = {}) {
        restore(true);
        const value = normalizeTrack(track), generation = ++intent;
        const resumeAt = number(options.resumeAt), resumeSeek = seekRevision;
        if(!options.keepFailures)failedKeys.clear();
        if (queue !== undefined) { state.queue = tracks(queue, MAX_QUEUE);state.queueVersion++;state.queueLabel=text(options.label,100);visits=[];visitIndex=-1;priority=[]; }
        let index = state.queue.findIndex(item => key(item) === key(value));
        if (index < 0) { if (state.queue.length >= MAX_QUEUE) state.queue.pop(); state.queue.push(value); index = state.queue.length - 1; }
        state.index = index;
        if(!options.historyMove&&visits[visitIndex]!==key(value)){visits=visits.slice(0,visitIndex+1);visits.push(key(value));if(visits.length>1000)visits.shift();visitIndex=visits.length-1;}
        if(queue!==undefined)resetShuffle(value);shuffleBag=shuffleBag.filter(id=>id!==key(value));saveQueue();
        if (!options.reloadSource && audio && state.track && key(state.track) === key(value) && state.phase!=='error') return playAudio(audio, generation);
        if(audio&&state.playing&&root.UvUMusicExtensions?.settings().fade){const fading=audio;await root.UvUMusicExtensions.audio.fadeOut(fading);if(generation!==intent||resumeSeek!==seekRevision){root.UvUMusicExtensions.audio.resetGain?.(fading);state.index=state.track?state.queue.findIndex(t=>key(t)===key(state.track)):-1;emit();return;}}
        unload(); state.track = value; state.position = resumeAt; state.duration = value.duration; state.playing = false; state.phase = 'loading'; state.error = '';state.errorCode=''; emit();
        const controller = new AbortController(); loadController = controller;
        return resolveSource(value, controller.signal).then(async source => {
            if (generation !== intent || controller.signal.aborted) return;
            if (typeof Audio !== 'function') throw new Error('Audio playback is unavailable');
            const current = new Audio(); audio = current;
            if(playbackPrefs().singlePage) { await runtime()?.coordinator.acquire(() => { if(audio===current){++intent;unload();state.playing=false;state.phase='paused';emit();} }); if(generation!==intent||controller.signal.aborted)return; }
            try { current.volume = state.volume; if(Number.isFinite(current.volume))state.volume = current.volume; } catch (_) {}
            objectURL = source.blob ? URL.createObjectURL(source.blob) : '';
            const cleanup = await root.UvUMusicExtensions?.audio?.attach(current,value,{url:objectURL||source.url,signal:controller.signal});
            if(generation!==intent||controller.signal.aborted){cleanup?.();return;} audioCleanup=cleanup;
            current.preload = 'metadata'; current.src = cleanup?.sourceURL || objectURL || source.url; current.referrerPolicy = 'no-referrer';
            state.track = { ...value, availability: source.availability, ...(source.cover ? {cover:source.cover} : {}), ...(source.bitrate?{bitrate:source.bitrate}:{}), ...(source.codec?{codec:source.codec}:{}) };
            playingSourceTrack=normalizeTrack(source.resolvedTrack||value);playingVersionKnown=source.resolvedVersionKnown!==false;state.track.resolvedKey=playingVersionKnown?(source.resolvedKey||key(playingSourceTrack)):'unknown-offline';
            const valid = () => audio === current;
            const recover = (kind,error) => {const allowed=kind==='expired'?playbackPrefs().refreshExpired:playbackPrefs().recoverNetwork;if(allowed&&!options.recovered&&valid()&&(state.playing||['loading','buffering'].includes(state.phase)))return play(value,undefined,{reloadSource:true,resumeAt:state.position,recovered:true});return fail(error);};
            const stalled = () => { if (!valid()||(!state.playing&&state.phase!=='loading')) return; state.phase='buffering';emit();clearTimeout(stallTimer); stallTimer = setTimeout(() => { if (valid() && (state.playing || ['loading','buffering'].includes(state.phase))) void recover('network',Object.assign(new Error('Audio stalled'), { code: 'stalled' })); }, 30000); stallTimer?.unref?.(); };
            current.addEventListener('waiting', stalled); current.addEventListener('stalled', stalled);
            for (const event of ['playing', 'timeupdate', 'canplay', 'pause', 'ended']) current.addEventListener(event, () => { if (valid()) clearTimeout(stallTimer); });
            current.addEventListener('playing',()=>{if(valid()&&state.playing&&state.phase==='buffering'){state.phase='playing';emit();}});
            current.addEventListener('timeupdate', () => { if (valid()) { if(checkSleep())return;state.position = number(current.currentTime); if (state.playing && Date.now() - lastCheckpoint >= 3000) saveCheckpoint(); emit(true); } });
            let pendingSeek = resumeAt > 0;
            const restorePosition = () => {
                if (!pendingSeek || !valid() || generation !== intent || seekRevision !== resumeSeek) return;
                const ranges = current.seekable;
                if (ranges && !ranges.length) return;
                pendingSeek = false;
                if (ranges && !Array.from({ length: ranges.length }, (_, i) => i).some(i => resumeAt >= ranges.start(i) && resumeAt < ranges.end(i)) || Number.isFinite(current.duration) && resumeAt >= current.duration) { state.position=number(current.currentTime);return; }
                try { current.currentTime = resumeAt; state.position = number(current.currentTime); } catch (_) {}
            };
            current.addEventListener('loadedmetadata', () => { if (valid()) { state.duration = Number.isFinite(current.duration) ? number(current.duration) : value.duration; restorePosition(); emit(); } });
            current.addEventListener('canplay', restorePosition, { once: true });
            if (current.readyState >= 1) restorePosition();
            current.addEventListener('ended', () => { if (valid() && state.playing) { root.UvULifeBus?.record(lifePlayback?.owner, 'music.playback.ended', { trackId: String(value.id), title: value.title, sessionId: lifePlayback?.id || '' }, 'music', lifePlayback?.id); if(sleepRule?.mode==='track'&&sleepRule.track===key(value)||sleepRule?.mode==='album'&&sleepRule.album===value.album&&!state.queue.slice(state.index+1).some(t=>t.album===value.album)){pauseForSleep();return;}if (checkpointEnabled()) try { sessionStorage.setItem(checkpointKey, '{}'); } catch (_) {} try{localStorage.removeItem(persistentKey);}catch(_){} state.playing = false; void advance(1, true); } });
            current.addEventListener('error', () => { if (valid()) {const error=new Error(current.error?.code===3||current.error?.code===4?'Audio format not supported':'Network audio error');let expired=false;if(source.url&&current.error?.code===2)try{const params=new URL(source.url).searchParams;for(const name of ['expires','expire','exp']){const raw=params.get(name);if(/^\d{9,13}$/.test(raw||'')){const ms=Number(raw)*(raw.length<=10?1000:1);expired=expired||ms<Date.now();}}}catch(_){}void (expired?recover('expired',error):fail(error));} });
            current.addEventListener('pause', () => { if (valid() && current.paused && !current.ended && state.playing) { state.playing = false; state.phase = 'paused'; emit(); } });
            await playAudio(current, generation);
            if (generation === intent && state.playing) { const played = { ...state.track }; persist('musicLibrary', stored => {if(stored.tools?.trackPlays){stored.tools.lastPlayed={...stored.tools.lastPlayed,[key(played)]:Date.now()};stored.tools.lastPlayed=Object.fromEntries(Object.entries(stored.tools.lastPlayed).slice(-10000));}return { ...stored, recent: [played, ...stored.recent.filter(item => key(item) !== key(played))].slice(0, 100) };}).catch(() => {}); }
        }).catch(error => { if (generation === intent && !controller.signal.aborted) return fail(error); });
    }
    function toggle() {
        if(['error','blocked'].includes(state.phase))return retry();
        restore(true); const generation = ++intent;
        if (state.playing || ['loading','buffering'].includes(state.phase)) {
            if (['loading','buffering'].includes(state.phase)) { loadController?.abort(); unload(); }
            else audio?.pause();
            state.playing = false; state.phase = state.track ? 'paused' : 'idle'; emit(); return Promise.resolve();
        }
        if (audio) return playAudio(audio, generation);
        const track = state.track || state.queue[Math.max(0, state.index)]; return track ? play(track) : Promise.resolve();
    }
    function advance(direction, ended = false) {
        restore(true);
        if (!state.queue.length) { stop(); return Promise.resolve(); }
        if (ended && state.mode === 'one') { if (audio) audio.currentTime = 0; state.position = 0; return playAudio(audio, ++intent); }
        if (direction < 0 && state.position > 3) { seek(0); return Promise.resolve(); }
        let index = state.index + direction;
        if(direction<0&&state.mode==='shuffle'){
            while(visitIndex>0){visitIndex--;const previous=state.queue.find(t=>key(t)===visits[visitIndex]);if(previous)return play(previous,undefined,{historyMove:true});}
            return Promise.resolve();
        }
        const pending=direction>0&&priority.shift();if(pending){const next=state.queue.find(t=>key(t)===pending);if(next)return play(next);}
        if(direction>0&&state.mode==='shuffle'&&state.queue.length>1){
            if(visitIndex<visits.length-1){visitIndex++;const forward=state.queue.find(t=>key(t)===visits[visitIndex]);if(forward)return play(forward,undefined,{historyMove:true});}
            if(!shuffleBag.length)resetShuffle();const nextId=shuffleBag.shift(),next=state.queue.find(t=>key(t)===nextId);if(next)return play(next);
        }
        if (ended && state.mode === 'order' && index >= state.queue.length) { ++intent; state.playing = false; state.phase = 'paused'; emit(); return Promise.resolve(); }
        index = (index + state.queue.length) % state.queue.length;
        return play(state.queue[index]);
    }
    function seek(seconds) {
        // Seeking changes position without cancelling an in-flight stream or play() permission promise.
        ++seekRevision;
        if (audio) { const position = Math.min(number(seconds), state.duration || number(seconds)); try { audio.currentTime = position; state.position = position; emit(); } catch (_) {} }
    }
    function setMode(mode) { restore(true); if (!['order', 'list', 'shuffle', 'one'].includes(mode)) throw new Error('Invalid play mode'); state.mode = mode;resetShuffle(); saveQueue(); emit(); }
    function enqueue(track, next = false) {
        restore(true); const value = normalizeTrack(track),id=key(value),existing=state.queue.findIndex(item=>key(item)===id);
        if(existing>=0&&!next)return false;if(existing<0&&state.queue.length>=MAX_QUEUE)return false;
        if(existing>=0)state.queue.splice(existing,1);state.index=state.track?state.queue.findIndex(t=>key(t)===key(state.track)):-1;
        state.queue.splice(next?Math.max(0,state.index+1):state.queue.length,0,value);
        if(next)priority=[id,...priority.filter(v=>v!==id)];if(!shuffleBag.includes(id)&&(!state.track||id!==key(state.track)))shuffleBag.push(id);queueChanged();return true;
    }
    function remove(index) {
        restore(true); if (!Number.isInteger(index) || index < 0 || index >= state.queue.length) return;
        state.queue.splice(index, 1);queueChanged();
    }
    function move(from,to){restore(true);if(!Number.isInteger(from)||!Number.isInteger(to)||from<0||to<0||from>=state.queue.length||to>=state.queue.length)return;state.queue.splice(to,0,state.queue.splice(from,1)[0]);queueChanged();}
    function clear(){restore(true);state.queue=state.track?[state.track]:[];priority=[];shuffleBag=[];visits=state.track?[key(state.track)]:[];visitIndex=visits.length-1;queueChanged();}
    function retry(){const t=state.track;if(!t)return Promise.resolve();if(audio&&state.phase==='blocked'){state.phase='paused';return playAudio(audio,++intent);}const resumeAt=state.position;return play(t,undefined,{reloadSource:true,resumeAt});}
    function setSkipUnavailable(value){restore(true);state.skipUnavailable=value===true;saveQueue();emit();}
    function setVolume(value) {
        if (!Number.isFinite(value)) return;
        state.volume = Math.max(0, Math.min(1, value));
        if (audio) { try { audio.volume = state.volume; state.volume = audio.volume; } catch (_) {} }
        emit();
    }
    function saveSleepRule() {
        try {
            if (!state.sleepAt && !sleepRule) localStorage.removeItem(sleepStorageKey);
            else localStorage.setItem(sleepStorageKey, JSON.stringify({ deadlineAt: state.sleepAt, rule: sleepRule }));
        } catch (_) {}
    }
    function restoreSleepRule() {
        try {
            const saved = JSON.parse(localStorage.getItem(sleepStorageKey) || 'null');
            if (!saved || !Number.isFinite(saved.deadlineAt) || saved.deadlineAt < 0) return;
            const rule = saved.rule;
            if (rule && (!['track', 'album'].includes(rule.mode) || typeof rule.track !== 'string' || typeof rule.album !== 'string')) return;
            if (!saved.deadlineAt && !rule) return;
            state.sleepAt = saved.deadlineAt;
            sleepRule = rule || null;
            state.sleepMode = sleepRule?.mode || '';
            if (state.sleepAt && state.sleepAt <= Date.now()) pauseForSleep();
            else if (state.sleepAt) scheduleSleepCheck();
        } catch (_) {}
    }
    function stop() { ++intent; unload(); state.track = null; state.index = -1; state.position = state.duration = 0; state.playing = false; state.phase = 'idle'; state.error = ''; clearTimeout(sleepTimer); state.sleepAt = 0;sleepRule=null;state.sleepMode='';saveSleepRule();try{localStorage.removeItem(persistentKey);}catch(_){} emit(); }
    function pauseForSleep(){++intent;unload();state.playing=false;state.phase=state.track?'paused':'idle';state.sleepAt=0;sleepRule=null;state.sleepMode='';clearTimeout(sleepTimer);saveSleepRule();emit();}
    function checkSleep(){if(state.sleepAt&&Date.now()>=state.sleepAt){pauseForSleep();return true;}return false;}
    function scheduleSleepCheck() {
        sleepTimer = setTimeout(() => {
            if (!checkSleep() && state.sleepAt) scheduleSleepCheck();
        }, Math.max(1, Math.ceil(state.sleepAt - Date.now())));
        sleepTimer?.unref?.();
    }
    function setSleep(minutes) {
        clearTimeout(sleepTimer);sleepRule=typeof minutes==='object'&&['track','album'].includes(minutes?.mode)&&state.track?{mode:minutes.mode,track:key(state.track),album:state.track.album}:null;
        const delay = typeof minutes==='object'?0:number(minutes, 1440) * 60000; state.sleepAt = delay ? Date.now() + delay : 0;
        if (delay) scheduleSleepCheck();
        state.sleepMode=sleepRule?.mode||'';
        saveSleepRule();
        emit();
    }
    function suspendVoice() {
        if(!voiceLease){const current=audio,loading=['loading','buffering'].includes(state.phase),resume=state.playing||loading;if(resume)++intent;if(loading){unload();}voiceLease={count:0,current,loading,resume,track:state.track,generation:intent,seekGeneration:seekRevision,position:state.position};if(resume){current?.pause();state.playing=false;state.phase='paused';emit();}}
        const lease=voiceLease;lease.count++;
        let used = false;
        return () => {
            if (used) return Promise.resolve(); used = true;
            if(--lease.count>0)return Promise.resolve();if(voiceLease===lease)voiceLease=null;
            if (!lease.resume || lease.generation !== intent || lease.seekGeneration !== seekRevision || checkSleep()) return Promise.resolve();
            return lease.loading ? play(lease.track,undefined,{resumeAt:lease.position}) : audio === lease.current ? playAudio(lease.current, lease.generation) : Promise.resolve();
        };
    }
    const player = { syncMedia:()=>audio, snapshot,readState:()=>lastNotification||freezeMetadata(snapshot()), subscribe(fn) { if (typeof fn !== 'function') throw new Error('Music subscriber must be a function'); listeners.add(fn); fn(snapshot()); return () => listeners.delete(fn); },
        play, toggle, next: () => advance(1), previous: () => advance(-1), seek, setMode, enqueue, remove, move, clear, retry, setSkipUnavailable, setVolume, setSleep, stop, suspendVoice,
        checkpoint, checkpointEnabled, setCheckpoint,
        resumeCheckpoint() { const last = checkpoint(); if(last?.mode)setMode(last.mode);return last ? play(last.track, last.queue, { reloadSource: true, resumeAt: last.position }) : Promise.resolve(); } };
    root.document?.addEventListener?.('visibilitychange',checkSleep);
    root.addEventListener?.('pageshow',checkSleep);
    restoreSleepRule();
    root.addEventListener?.('pagehide', () => { if (state.playing || state.phase === 'paused') saveCheckpoint(); });
    if (typeof navigator !== 'undefined' && navigator.mediaSession?.setActionHandler) {
        for (const [name, action] of Object.entries({ play: () => { if (!state.playing) toggle(); }, pause: () => { if (state.playing) toggle(); }, previoustrack: player.previous, nexttrack: player.next, stop,
            seekto: details => seek(details.seekTime), seekbackward: details => seek(state.position - (details.seekOffset || 10)), seekforward: details => seek(state.position + (details.seekOffset || 10)) })) {
            try { navigator.mediaSession.setActionHandler(name, action); } catch (_) {}
        }
    }
        const api = { queueLimit: MAX_QUEUE, normalizeTrack, normalizeLibrary, portableLibrary: library, key, settings, gateway, saveSettings, request, resolveSource,
        connect, switchGateway, accounts, createQR, pollQR, logout: (value, signal) => request('/accounts/' + provider(value), { method: 'DELETE', signal }),
        search, playlists, playlist, parsePlaylistReference, previewPlaylist, importPlaylist, lyrics, clearMetadataCache, importLocal:(...args)=>withLocalFileLock(()=>importLocal(...args)), importURL, deleteLocal:(...args)=>withLocalFileLock(()=>deleteLocal(...args)), updateLocal, library, toggleFavorite, addPlaylist, addToPlaylist, removeFromPlaylist, renamePlaylist, reorderPlaylist, removePlaylistTracks,
        mutateLibrary,importLibrary,refreshLibrary,withLocalFileLock,canLockLocalFiles,localFileReferences,hasDirectSource:track=>directSources.has(key(track)),
        localFiles:{list:()=>localRecord('readonly',s=>s.getAll()),get:id=>localRecord('readonly',s=>s.get(id)),put:record=>localRecord('readwrite',s=>s.put(record)),remove:id=>localRecord('readwrite',s=>s.delete(id))},
        capabilities:value=>runtime()?.capabilities(value)||{},diagnostics:()=>runtime()?.report()||'{}',sourceState:value=>runtime()?.sourceState(value)||{},
        configurePlayback:async patch=>{const result=await mutateLibrary(l=>{l.tools||={};l.tools.playback=runtime().preferences({...l.tools.playback,...patch});});if(!playbackPrefs().persistentCheckpoint)try{localStorage.removeItem(persistentKey);}catch(_){}if(!playbackPrefs().singlePage)runtime().coordinator.release();else if(audio&&state.playing){const current=audio;try{await runtime().coordinator.acquire(()=>{if(audio===current){++intent;unload();state.playing=false;state.phase='paused';emit();}});}catch(error){if(audio===current){++intent;unload();state.playing=false;state.phase='paused';emit();}throw error;}}return result;},
        rememberSearch:q=>persist('musicLibrary',current=>({...current,searches:[text(q,200).trim(),...current.searches.filter(v=>v!==text(q,200).trim())].filter(Boolean).slice(0,12)})),clearSearches:()=>persist('musicLibrary',current=>({...current,searches:[]})),
        clearRecent: () => persist('musicLibrary', current => ({ ...current, recent: [] })),
        deletePlaylist: id => persist('musicLibrary', current => ({ ...current, playlists: current.playlists.filter(item => item.id !== id) })), player };
    root.UvUMusic = api; globalThis.UvUMusic = api;
})(typeof window !== 'undefined' ? window : globalThis);
