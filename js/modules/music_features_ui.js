(function (root) {
    'use strict';
    const stats = () => root.UvUMusicStats, music = () => root.UvUMusic;
    let period = 'today', section = 'mine', ranking = 'songs', detailOwner = '', refreshing = false;
    const labels = { today: '今日', week: '本周', all: '累计' };
    function element(tag, text, className) { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node; }
    function button(label, action, className = '') { const node = element('button', label, className); node.type = 'button'; node.addEventListener('click', action); return node; }
    function setPeriod(value, main) { period = value; detailOwner = ''; renderStats(main); }
    function renderStats(main) {
        main.replaceChildren();
        const panel = element('section', undefined, 'um-feature-page um-stats-page');
        const head = element('div', undefined, 'um-feature-head'), intro = element('div');
        intro.append(element('h2', detailOwner ? '角色听歌详情' : '听歌时长与好友榜'), element('p', detailOwner ? 'AI 模拟数据 · 不代表真实平台记录' : '我的时长来自 OAO 播放器进度，角色榜为 AI 模拟'));
        head.append(intro);
        if (detailOwner) head.append(button('返回榜单', () => { detailOwner = ''; renderStats(main); }, 'um-feature-back'));
        else head.append(button('刷新', () => { if (!refreshing) void refresh(main); }, 'um-feature-refresh'));
        panel.append(head);
        if (!detailOwner) {
            const periods = element('div', undefined, 'um-feature-segments');
            for (const value of ['today', 'week', 'all']) { const item = button(labels[value], () => setPeriod(value, main), period === value ? 'active' : ''); item.setAttribute('aria-pressed', String(period === value)); periods.append(item); }
            panel.append(periods);
            const sections = element('div', undefined, 'um-feature-segments um-feature-sections');
            for (const [value, label] of [['mine', '我的真实时长'], ['friends', '角色 AI 模拟榜']]) { const item = button(label, () => { section = value; renderStats(main); }, section === value ? 'active' : ''); item.setAttribute('aria-pressed', String(section === value)); sections.append(item); }
            panel.append(sections);
        }
        const body = element('div', undefined, 'um-stats-content'); panel.append(body);
        main.append(panel);
        if (detailOwner) renderDetail(body);
        else if (section === 'mine') renderMine(body);
        else renderFriends(body);
        if (refreshing) body.prepend(element('p', '正在依次生成角色模拟榜…', 'um-feature-status'));
    }
    function renderMine(body) {
        const summary = stats().userSummary(period), minutes = Math.floor(summary.totalMs / 60000), hours = Math.floor(minutes / 60);
        const amount = element('div', undefined, 'um-stats-total'); amount.append(element('strong', hours ? `${hours} 小时 ${minutes % 60} 分钟` : `${minutes} 分钟`), element('span', `${summary.totalSongs} 首有记录的歌曲`)); body.append(amount);
        if (!summary.songs.length) { body.append(element('p', '还没有这段时间的播放记录。开始在 OAO 播放音乐后会自动累计。', 'um-feature-empty')); return; }
        const rankings = element('div', undefined, 'um-feature-segments um-feature-rankings');
        for (const [value, label] of [['songs', '歌曲'], ['artists', '歌手'], ['albums', '专辑']]) { const item = button(label, () => { ranking = value; renderStats(body.closest('main')); }, ranking === value ? 'active' : ''); item.setAttribute('aria-pressed', String(ranking === value)); rankings.append(item); }
        body.append(rankings);
        let entries;
        if (ranking === 'songs') entries = summary.songs.map(item => ({ id: item.id, title: item.track.title, subtitle: item.track.artists.join(' / ') || '未知歌手', ms: item.ms }));
        else {
            const grouped = new Map();
            for (const item of summary.songs) {
                const values = ranking === 'artists' ? item.track.artists : [item.track.album || '未知专辑'];
                for (const value of values) { const id = `${ranking}:${value}`, current = grouped.get(id) || { id, title: value, subtitle: '', ms: 0 }; current.ms += item.ms; grouped.set(id, current); }
            }
            entries = [...grouped.values()].sort((a, b) => b.ms - a.ms).slice(0, 20);
        }
        const list = element('ol', undefined, 'um-stats-list');
        entries.forEach((item, index) => { const row = element('li', undefined, 'um-stats-row'), info = element('div'), song = element('strong', item.title), artist = element('span', item.subtitle); info.append(song, artist); row.append(element('b', String(index + 1).padStart(2, '0')), info, element('time', `${Math.floor(item.ms / 60000)} 分钟`)); list.append(row); });
        body.append(list);
    }
    function savedFor(chat) { return stats().characterSummary(chat, period); }
    function renderFriends(body) {
        const chats = stats().friends(), current = stats().snapshot();
        if (!chats.length) { body.append(element('p', '当前没有可展示的好友角色。', 'um-feature-empty')); return; }
        const existing = chats.map(chat => ({ chat, data: savedFor(chat) })).filter(item => item.data).sort((a, b) => b.data.minutes - a.data.minutes);
        if (!existing.length && !refreshing && !refreshErrors.length) body.append(element('p', '点击右上角“刷新”，使用副 API 生成本地模拟榜单。', 'um-feature-empty'));
        const list = element('ol', undefined, 'um-stats-list um-friend-list');
        existing.forEach(({ chat, data }, index) => { const row = element('li', undefined, 'um-stats-row'), info = element('div'), name = chat.remarkName || chat.realName || chat.name || '角色'; info.append(element('strong', name), element('span', `AI 模拟 · 更新于 ${new Date(data.generatedAt).toLocaleString()}`)); row.append(element('b', String(index + 1).padStart(2, '0')), info, element('time', `${data.minutes} 分钟`)); row.tabIndex = 0; row.setAttribute('role', 'button'); row.setAttribute('aria-label', `查看 ${name} 的模拟听歌详情`); row.addEventListener('click', () => { detailOwner = chat.id; renderStats(body.closest('main')); }); row.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); row.click(); } }); list.append(row); });
        body.append(list);
        for (const failure of refreshErrors) body.append(element('p', `${failure.name}：${failure.message}`, 'um-feature-error'));
        if (lastDeferred) body.append(element('p', `角色较多，仍有 ${lastDeferred} 个排在下一次手动刷新。`, 'um-feature-caption'));
        if (current.updatedAt) body.append(element('p', '最近本机数据更新 ' + new Date(current.updatedAt).toLocaleString(), 'um-feature-caption'));
    }
    function renderDetail(body) {
        const chat = (db.characters || []).find(item => String(item.id) === detailOwner), data = chat && savedFor(chat);
        if (!chat || !data) { body.append(element('p', '这个角色或存档已不可用。', 'um-feature-empty')); return; }
        const amount = element('div', undefined, 'um-stats-total'); amount.append(element('strong', `${data.minutes} 分钟`), element('span', `${labels[period]} · AI 模拟 · ${new Date(data.generatedAt).toLocaleString()}`)); body.append(amount);
        if (!data.topSongs.length) body.append(element('p', '这次没有生成歌曲清单。', 'um-feature-empty'));
        for (const song of data.topSongs) { const row = element('article', undefined, 'um-song-detail'); row.append(element('strong', song.title), element('span', song.artists.join(' / ')), element('p', song.comment || '')); if (song.trackKey) row.append(button('播放同款', () => { const track = music().library().favorites.concat(...music().library().playlists.map(item => item.tracks), music().library().recent).find(item => music().key(item) === song.trackKey); if (track) void music().player.play(track).catch(error => root.showToast?.(error.message)); }, 'um-feature-play')); body.append(row); }
    }
    let refreshErrors = [], lastDeferred = 0;
    async function refresh(main) {
        refreshing = true; refreshErrors = []; renderStats(main);
        try {
            const result = await stats().refreshFriends(period, { onProgress: progress => { const node = document.querySelector('.um-feature-status'); if (node) node.textContent = `正在生成 ${progress.index}/${progress.total} · ${progress.name}`; } });
            refreshErrors = result.failed;
            lastDeferred = result.deferred;
        } catch (error) { if (error.name !== 'AbortError') root.showToast?.(error.message || '角色榜刷新失败'); }
        finally { refreshing = false; renderStats(main); }
    }
    root.UvUMusicFeaturesUI = { renderStats, openLyrics: () => root.UvUMusicLyricsOverlay?.open() };
})(window);
