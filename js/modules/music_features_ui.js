(function (root) {
    'use strict';
    const stats = () => root.UvUMusicStats, music = () => root.UvUMusic;
    let period = 'today', section = 'friends', ranking = 'songs', currentView, refreshState;
    const labels = { today: '今日', week: '本周', all: '累计' };
    function element(tag, text, className) { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node; }
    function button(label, action, className = '') { const node = element('button', label, className); node.type = 'button'; node.addEventListener('click', action); return node; }
    function iconButton(label, action, className, path, width = '1.65') {
        const node = button('', action, 'um-feature-icon ' + className);
        node.setAttribute('aria-label', label);
        node.title = label;
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' })) svg.setAttribute(key, value);
        const shape = document.createElementNS(svg.namespaceURI, 'path');
        shape.setAttribute('d', path);
        svg.append(shape);
        node.append(svg);
        return node;
    }
    function mountStats(main, goBack) {
        const panel = element('section', undefined, 'um-feature-page um-stats-page');
        const head = element('header', undefined, 'um-feature-head');
        const title = element('h2'), controls = element('div'), status = element('p', undefined, 'um-feature-status'), body = element('div', undefined, 'um-stats-content');
        const view = { main, title, controls, status, body, detailOwner: '' };
        view.back = iconButton('返回音乐工具', () => {
            if (view.detailOwner) {
                const owner = view.detailOwner;
                view.detailOwner = '';
                renderStats(view);
                [...body.querySelectorAll('[data-rank-owner]')].find(row => row.dataset.rankOwner === owner)?.focus();
            } else goBack();
        }, 'um-feature-back', 'm15 18-6-6 6-6', '1.7');
        view.refreshButton = iconButton('刷新角色榜', () => { if (!refreshState?.busy) void refresh(); }, 'um-feature-refresh',
            'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8M21 3v5h-5M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16M8 16H3v5');
        status.setAttribute('role', 'status');
        head.append(view.back, title, view.refreshButton);
        panel.append(head, controls, status, body);
        main.replaceChildren(panel);
        currentView = view;
        renderStats(view);
    }
    function renderStats(view) {
        const { detailOwner, title, back, refreshButton, controls, status, body } = view;
        title.textContent = detailOwner ? '角色听歌详情' : '听歌时长与好友榜';
        back.title = detailOwner ? '返回榜单' : '返回音乐工具';
        back.setAttribute('aria-label', back.title);
        refreshButton.hidden = Boolean(detailOwner);
        refreshButton.setAttribute('aria-disabled', String(Boolean(refreshState?.busy)));
        controls.replaceChildren();
        body.replaceChildren();
        if (detailOwner) renderDetail(body, detailOwner);
        else {
            const periods = element('div', undefined, 'um-feature-segments');
            for (const value of ['today', 'week', 'all']) { const item = button(labels[value], () => { period = value; renderStats(view); view.controls.querySelector('[aria-pressed="true"]')?.focus(); }, period === value ? 'active' : ''); item.setAttribute('aria-pressed', String(period === value)); periods.append(item); }
            const sections = element('div', undefined, 'um-feature-segments um-feature-sections');
            for (const [value, label] of [['mine', '我的真实时长'], ['friends', '角色 AI 模拟榜']]) { const item = button(label, () => { section = value; renderStats(view); view.controls.querySelector('.um-feature-sections [aria-pressed="true"]')?.focus(); }, section === value ? 'active' : ''); item.setAttribute('aria-pressed', String(section === value)); sections.append(item); }
            controls.append(periods, sections);
            if (section === 'mine') renderMine(body, view);
            else renderFriends(body, view);
        }
        const state = refreshState, matchesPeriod = state?.period === period;
        status.textContent = detailOwner ? '' : state?.busy ? state.progress : matchesPeriod ? state.message : '';
        status.hidden = !status.textContent;
        status.classList.toggle('um-feature-error', Boolean(matchesPeriod && state.failed));
    }
    function renderMine(body, view) {
        const summary = stats().userSummary(period), minutes = Math.floor(summary.totalMs / 60000), hours = Math.floor(minutes / 60);
        const amount = element('div', undefined, 'um-stats-total'); amount.append(element('strong', hours ? `${hours} 小时 ${minutes % 60} 分钟` : `${minutes} 分钟`), element('span', `${summary.totalSongs} 首有记录的歌曲`)); body.append(amount);
        if (!summary.songs.length) { body.append(element('p', '还没有这段时间的播放记录。开始在 OAO 播放音乐后会自动累计。', 'um-feature-empty')); return; }
        const rankings = element('div', undefined, 'um-feature-segments um-feature-rankings');
        for (const [value, label] of [['songs', '歌曲'], ['artists', '歌手'], ['albums', '专辑']]) { const item = button(label, () => { ranking = value; renderStats(view); view.body.querySelector('.um-feature-rankings [aria-pressed="true"]')?.focus(); }, ranking === value ? 'active' : ''); item.setAttribute('aria-pressed', String(ranking === value)); rankings.append(item); }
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
    function renderFriends(body, view) {
        const chats = stats().friends(), current = stats().snapshot();
        if (!chats.length) { body.append(element('p', '当前没有可展示的好友角色。', 'um-feature-empty')); return; }
        const existing = chats.map(chat => ({ chat, data: savedFor(chat) })).filter(item => item.data).sort((a, b) => b.data.minutes - a.data.minutes);
        if (!existing.length && !refreshState?.busy && !(refreshState?.period === period && refreshState.errors.length)) body.append(element('p', '点击右上角刷新角色榜，生成本地模拟记录。', 'um-feature-empty'));
        const list = element('ol', undefined, 'um-stats-list um-friend-list');
        existing.forEach(({ chat, data }, index) => { const row = element('li', undefined, 'um-stats-row'), info = element('div'), name = chat.remarkName || chat.realName || chat.name || '角色'; info.append(element('strong', name), element('span', `AI 模拟 · 更新于 ${new Date(data.generatedAt).toLocaleString()}`)); row.append(element('b', String(index + 1).padStart(2, '0')), info, element('time', `${data.minutes} 分钟`)); row.tabIndex = 0; row.dataset.rankOwner = String(chat.id); row.setAttribute('role', 'button'); row.setAttribute('aria-label', `查看 ${name} 的模拟听歌详情`); row.addEventListener('click', () => { view.detailOwner = String(chat.id); renderStats(view); view.back.focus(); }); row.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); row.click(); } }); list.append(row); });
        body.append(list);
        if (refreshState?.period === period) {
            for (const failure of refreshState.errors) body.append(element('p', `${failure.name}：${failure.message}`, 'um-feature-error'));
            if (refreshState.deferred) body.append(element('p', `角色较多，仍有 ${refreshState.deferred} 个排在下一次手动刷新。`, 'um-feature-caption'));
        }
        if (current.updatedAt) body.append(element('p', '最近本机数据更新 ' + new Date(current.updatedAt).toLocaleString(), 'um-feature-caption'));
    }
    function renderDetail(body, detailOwner) {
        const chat = (db.characters || []).find(item => String(item.id) === detailOwner), data = chat && savedFor(chat);
        if (!chat || !data) { body.append(element('p', '这个角色或存档已不可用。', 'um-feature-empty')); return; }
        const amount = element('div', undefined, 'um-stats-total'); amount.append(element('strong', `${data.minutes} 分钟`), element('span', `${labels[period]} · AI 模拟 · ${new Date(data.generatedAt).toLocaleString()}`)); body.append(amount);
        if (!data.topSongs.length) body.append(element('p', '这次没有生成歌曲清单。', 'um-feature-empty'));
        for (const song of data.topSongs) { const row = element('article', undefined, 'um-song-detail'); row.append(element('strong', song.title), element('span', song.artists.join(' / ')), element('p', song.comment || '')); if (song.trackKey) row.append(button('播放同款', () => { const track = music().library().favorites.concat(...music().library().playlists.map(item => item.tracks), music().library().recent).find(item => music().key(item) === song.trackKey); if (track) void music().player.play(track).catch(error => root.showToast?.(error.message)); }, 'um-feature-play')); body.append(row); }
    }
    async function refresh() {
        const state = { period, busy: true, progress: '正在刷新角色榜…', message: '', errors: [], deferred: 0, failed: false };
        refreshState = state;
        renderStats(currentView);
        try {
            const result = await stats().refreshFriends(state.period, { onProgress: progress => {
                state.progress = `正在生成 ${progress.index}/${progress.total} · ${progress.name}`;
                if (currentView?.main.isConnected && !currentView.detailOwner) currentView.status.textContent = state.progress;
            } });
            state.errors = result.failed;
            state.deferred = result.deferred;
            state.failed = Boolean(result.failed.length);
            state.message = state.failed
                ? (result.succeeded ? '部分角色刷新失败，未更新的记录已保留。' : '刷新失败，已保留上次榜单。')
                : (result.succeeded ? '角色榜已刷新。' : '当前没有可刷新的好友角色。');
        } catch (error) {
            state.failed = true;
            state.message = error.message || '角色榜刷新失败，已保留上次榜单。';
        } finally {
            state.busy = false;
            if (currentView?.main.isConnected) renderStats(currentView);
        }
    }
    root.UvUMusicFeaturesUI = { mountStats, openLyrics: () => root.UvUMusicLyricsOverlay?.open() };
})(window);
