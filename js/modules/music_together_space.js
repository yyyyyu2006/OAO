// Accepted sessions only; presentation never changes chat history or reply rules.
(function (root) {
    'use strict';
    let active = null;
    const node = (tag, className = '', text = '') => {
        const element = document.createElement(tag);
        element.className = className;
        if (text) element.textContent = text;
        return element;
    };
    const formatTime = seconds => {
        const value = Math.max(0, Math.floor(Number(seconds) || 0));
        return Math.floor(value / 60) + ':' + String(value % 60).padStart(2, '0');
    };
    function setImage(target, source, fallback) {
        const value = source || fallback;
        if (target.dataset.source === value) return;
        target.dataset.source = value;
        target.onerror = () => { target.onerror = null; target.src = fallback; };
        target.referrerPolicy = 'no-referrer';
        target.src = value;
    }
    function createSpace() {
        const dialog = node('dialog', 'um-together-space');
        dialog.setAttribute('aria-labelledby', 'um-together-title');
        dialog.innerHTML = '<div class="um-together-space-shell">' +
            '<header class="um-together-space-head"><button type="button" class="um-together-space-close" aria-label="返回聊天室">×</button><h1 id="um-together-title">一起听</h1><button type="button" class="um-together-space-player" aria-label="打开音乐播放器">音乐播放器</button></header>' +
            '<main class="um-together-space-content">' +
            '<section class="um-together-space-presence" aria-label="一起听状态"><div class="um-together-space-person"><img class="um-together-space-user-avatar" alt="你的头像"><span class="um-together-space-user-name"></span></div><span class="um-together-space-link" aria-hidden="true"><i></i></span><div class="um-together-space-person"><img class="um-together-space-role-avatar" alt="角色头像"><span class="um-together-space-role-name"></span></div></section>' +
            '<p class="um-together-space-state" role="status"></p>' +
            '<section class="um-together-space-track"><img class="um-together-space-cover" alt=""><div><span>正在共听</span><strong class="um-together-space-track-title"></strong><small class="um-together-space-track-artist"></small><div class="um-together-space-progress"><i></i></div><div class="um-together-space-time"></div><button type="button" class="um-together-space-toggle" aria-label="暂停一起听">暂停一起听</button></div></section>' +
            '<section class="um-together-space-section"><h2>此刻的歌词</h2><div class="um-together-space-lyrics" aria-live="polite"><p>正在准备歌词…</p></div></section>' +
            '<section class="um-together-space-section"><h2>听歌心情</h2><div class="um-together-space-comments"></div></section>' +
            '<section class="um-together-space-section"><div class="um-together-space-section-head"><h2>本次共享队列</h2><button type="button" class="um-together-space-next" aria-label="播放下一首共享歌曲">下一首</button></div><div class="um-together-space-queue"></div><div class="um-together-space-pick"><select aria-label="从我的乐库选择歌曲"><option value="">从我的乐库点歌</option></select><button type="button" class="um-together-space-add">加入队列</button><button type="button" class="um-together-space-insert">插到下一首</button></div></section>' +
            '<section class="um-together-space-section"><h2>同频时光</h2><p class="um-together-space-duration"></p><div class="um-together-space-milestones"></div></section>' +
            '</main><footer class="um-together-space-actions"><button type="button" class="um-together-space-quote">引用到聊天输入框</button><button type="button" class="um-together-space-end">结束一起听</button></footer></div>';
        dialog.querySelector('.um-together-space-close').setAttribute('autofocus', '');
        return dialog;
    }
    function open() {
        const session = root.UvUMusicChat?.session();
        const room = document.getElementById('chat-room-screen');
        const phone = document.querySelector('.phone-screen');
        if (!session || !root.UvUMusicChat.roomMatches(session) || !room || !phone) return false;
        if (active?.dialog.open) return true;
        active?.finish();
        const dialog = createSpace();
        const query = selector => dialog.querySelector(selector);
        const player = root.UvUMusic.player;
        let alive = true, timer = 0, unsubscribe;
        let lyricController, lyricKey = '', lyricLines = [], lyricIndex = -1;
        let metadataSignature = '', librarySignature = '', librarySongs = [], followAt = 0;
        const pending = new Set();
        const bound = () => {
            const current = root.UvUMusicChat.session();
            return current?.id === session.id && current.chatId === session.chatId && current.archiveId === session.archiveId && root.UvUMusicChat.roomMatches(current) ? current : null;
        };
        function finish() {
            if (!alive) return;
            alive = false;
            clearTimeout(timer);
            lyricController?.abort();
            unsubscribe?.();
            observer.disconnect();
            root.removeEventListener('music-chat-state', render);
            root.removeEventListener('uvu-music-lyrics-changed', reloadLyrics);
            document.removeEventListener('visibilitychange', render);
            document.removeEventListener('click', afterClick);
            if (dialog.open) dialog.close();
            dialog.remove();
            if (active?.dialog === dialog) active = null;
        }
        const observer = new MutationObserver(render);
        observer.observe(room, { attributes: true, attributeFilter: ['class'] });
        const title = document.getElementById('chat-room-title');
        if (title) observer.observe(title, { childList: true, characterData: true, subtree: true });
        function afterClick() { queueMicrotask(render); }
        function reloadLyrics() { lyricKey = ''; render(); }
        async function run(button, action) {
            if (!alive || !bound() || pending.has(button)) return;
            pending.add(button);
            button.disabled = true;
            try { await action(); }
            catch (error) { if (alive && typeof showToast === 'function') showToast(error.message || '操作失败，请重试'); }
            finally { pending.delete(button); if (alive) render(); }
        }
        query('.um-together-space-close').onclick = finish;
        query('.um-together-space-player').onclick = () => { if (bound()) { finish(); root.UvUMusicUI?.nowPlaying(); } };
        const toggle = query('.um-together-space-toggle');
        const next = query('.um-together-space-next');
        const songPicker = query('.um-together-space-pick select');
        const addSong = query('.um-together-space-add');
        const insertSong = query('.um-together-space-insert');
        const end = query('.um-together-space-end');
        toggle.onclick = () => run(toggle, () => root.UvUMusicChat.togglePlayback());
        next.onclick = () => run(next, () => root.UvUMusicChat.nextTrack());
        function selectedSong() {
            return librarySongs.find(track => root.UvUMusic.key(track) === songPicker.value);
        }
        addSong.onclick = () => run(addSong, () => {
            const track = selectedSong();
            if (!track) throw new Error('请先从乐库选择一首歌曲');
            if (!root.UvUMusicChat.queueTrack(track)) throw new Error('这首歌已经在共享队列里');
        });
        insertSong.onclick = () => run(insertSong, () => {
            const track = selectedSong();
            if (!track) throw new Error('请先从乐库选择一首歌曲');
            if (!root.UvUMusicChat.queueTrack(track, true)) throw new Error('这首歌已经在共享队列里');
        });
        songPicker.onchange = render;
        end.onclick = () => run(end, async () => {
            if (await root.UvUMusicChat.end()) finish();
            else if (bound()) { if (typeof showToast === 'function') showToast('一起听结束状态未保存，请重试'); }
            else finish();
        });
        query('.um-together-space-quote').onclick = () => {
            if (!bound()) { finish(); return; }
            if (root.UvUMusicChat.quoteToChat()) { finish(); document.getElementById('message-input')?.focus(); }
        };
        const lyrics = query('.um-together-space-lyrics');
        for (const event of ['wheel', 'pointerdown', 'touchstart', 'keydown']) {
            lyrics.addEventListener(event, () => { followAt = Date.now() + 4000; }, { passive: true });
        }
        function loadLyrics(current) {
            const key = root.UvUMusic.key(current.track);
            if (key === lyricKey) return;
            lyricKey = key;
            lyricController?.abort();
            const controller = new AbortController();
            lyricController = controller;
            lyricLines = [];
            lyricIndex = -1;
            lyrics.replaceChildren(node('p', '', '正在准备歌词…'));
            Promise.resolve().then(() => root.UvUMusic.lyrics(current.track, controller.signal)).then(result => {
                const latest = bound();
                if (!alive || controller.signal.aborted || !latest || root.UvUMusic.key(latest.track) !== key) return;
                lyricLines = root.UvUMusicLyrics?.timeline(current.track, result) || [];
                if (!lyricLines.some(line => line.text)) { lyrics.replaceChildren(node('p', '', '这首歌暂时没有可用歌词')); return; }
                lyrics.replaceChildren(...lyricLines.map(line => {
                    const row = node('p', 'um-together-space-lyric');
                    if (line.words?.length) for (const word of line.words) row.append(node('span', '', word.text));
                    else row.textContent = line.text || '';
                    if (line.translation) row.append(node('small', '', line.translation));
                    return row;
                }));
                render();
            }).catch(() => {
                if (alive && !controller.signal.aborted) { lyricLines = []; lyrics.replaceChildren(node('p', '', '歌词读取失败，可重新打开陪伴页重试')); }
            });
        }
        function renderLyrics(position) {
            if (!lyricLines.length) return;
            const index = root.UvUMusicLyrics.indexAt(lyricLines, position);
            if (index !== lyricIndex) {
                lyrics.children[lyricIndex]?.classList.remove('is-current');
                lyrics.children[lyricIndex]?.querySelectorAll('.is-word-current').forEach(word => word.classList.remove('is-word-current'));
                lyricIndex = index;
                lyrics.children[index]?.classList.add('is-current');
            }
            const line = lyricLines[index];
            line?.words?.forEach((word, i) => lyrics.children[index]?.children[i]?.classList.toggle('is-word-current', word.time <= position && position < (word.end ?? line.words[i + 1]?.time ?? Infinity)));
            const row = lyrics.children[index];
            if (row && Date.now() >= followAt) {
                const target = Math.max(0, lyrics.scrollTop + row.getBoundingClientRect().top - lyrics.getBoundingClientRect().top - (lyrics.clientHeight - row.clientHeight) / 2);
                if (Math.abs(lyrics.scrollTop - target) > 2) lyrics.scrollTo({ top: target, behavior: 'instant' });
            }
        }
        function render() {
            clearTimeout(timer);
            timer = 0;
            if (!alive) return;
            const current = bound();
            if (!current) { finish(); return; }
            if (document.hidden) return;
            const chat = typeof db !== 'undefined' ? db.characters.find(item => item.id === current.chatId) : null;
            const queue = current.continuous ? current.sharedQueue || [] : [];
            const library = root.UvUMusic.library();
            const catalog = [...(library.favorites || []), ...(library.recent || []), ...(library.playlists || []).flatMap(item => item.tracks || [])];
            const seen = new Set(queue.map(track => root.UvUMusic.key(track)));
            librarySongs = catalog.filter(track => {
                const key = root.UvUMusic.key(track);
                if (!key || seen.has(key)) return false;
                seen.add(key);
                return true;
            }).slice(0, 180);
            const catalogSignature = JSON.stringify(librarySongs.map(track => [root.UvUMusic.key(track), track.title, track.artists]));
            if (catalogSignature !== librarySignature) {
                const selected = songPicker.value;
                librarySignature = catalogSignature;
                songPicker.replaceChildren();
                const placeholder = node('option', '', librarySongs.length ? '从我的乐库点歌' : '乐库里没有可加入的歌曲');
                placeholder.value = '';
                songPicker.append(placeholder);
                for (const track of librarySongs) {
                    const option = node('option', '', track.title + (track.artists?.length ? ' · ' + track.artists.join(' / ') : ''));
                    option.value = root.UvUMusic.key(track);
                    songPicker.append(option);
                }
                if (librarySongs.some(track => root.UvUMusic.key(track) === selected)) songPicker.value = selected;
            }
            const currentQueueIndex = queue.findIndex(track => root.UvUMusic.key(track) === root.UvUMusic.key(current.track));
            const nextSignature = JSON.stringify([current.track, current.localPlayback, current.continuous, current.comments, queue, current.milestones, current.characterName, chat?.myName, chat?.myAvatar, chat?.avatar]);
            if (metadataSignature !== nextSignature) {
                metadataSignature = nextSignature;
                const placeholder = 'assets/home/default-avatar.jpg';
                query('.um-together-space-user-name').textContent = chat?.myName || '你';
                query('.um-together-space-role-name').textContent = current.characterName || '角色';
                setImage(query('.um-together-space-user-avatar'), chat?.myAvatar, placeholder);
                setImage(query('.um-together-space-role-avatar'), chat?.avatar, placeholder);
                setImage(query('.um-together-space-cover'), current.track.cover, 'assets/music/cover-placeholder.svg');
                query('.um-together-space-track-title').textContent = current.track.title;
                query('.um-together-space-track-artist').textContent = current.track.artists.join(' / ') || '未知歌手';
                query('.um-together-space-state').textContent = current.localPlayback ? '正在和 ' + current.characterName + ' 一起听' : '一起听已暂停';
                toggle.textContent = current.localPlayback ? '暂停一起听' : '继续一起听';
                toggle.setAttribute('aria-label', toggle.textContent);
                const comments = current.comments.slice(-3).reverse();
                query('.um-together-space-comments').replaceChildren(...(comments.length ? comments.map(item => node('p', '', item.text)) : [node('p', 'um-together-space-muted', '还没有新的听歌心情')]));
                query('.um-together-space-queue').replaceChildren(...(queue.length ? queue.map((track, i) => {
                    const row = node('p', 'um-together-space-queue-row' + (root.UvUMusic.key(track) === root.UvUMusic.key(current.track) ? ' is-current' : ''));
                    row.append(node('span', '', String(i + 1).padStart(2, '0')), node('span', '', track.title), node('small', '', track.artists.join(' / ')));
                    return row;
                }) : [node('p', 'um-together-space-muted', '开启连续一起听后，这里会显示本次共享队列')]));
                const milestones = { first: '第一次一起听', five: '同频五分钟', fifteen: '同频十五分钟' };
                query('.um-together-space-milestones').replaceChildren(...(current.milestones.length ? current.milestones.map(id => node('span', '', milestones[id] || id)) : [node('span', 'um-together-space-muted', '继续播放，记录你们的同频时刻')]));
            }
            toggle.disabled = pending.has(toggle);
            next.disabled = pending.has(next) || !current.continuous || currentQueueIndex < 0 || currentQueueIndex >= queue.length - 1;
            songPicker.disabled = !current.continuous || !librarySongs.length;
            addSong.disabled = pending.has(addSong) || !current.continuous || !songPicker.value;
            insertSong.disabled = pending.has(insertSong) || !current.continuous || !songPicker.value;
            end.disabled = pending.has(end);
            const state = player.readState?.() || player.snapshot();
            const sameTrack = state.track && root.UvUMusic.key(state.track) === root.UvUMusic.key(current.track);
            const position = sameTrack ? Number(state.position) || 0 : 0;
            const duration = Number(current.track.duration) || (sameTrack ? Number(state.duration) : 0) || 0;
            query('.um-together-space-progress i').style.width = (duration ? Math.min(100, position / duration * 100) : 0) + '%';
            query('.um-together-space-time').textContent = formatTime(position) + ' / ' + (duration ? formatTime(duration) : '--:--');
            query('.um-together-space-duration').textContent = '本次已同频 ' + formatTime(current.listeningSeconds);
            loadLyrics(current);
            renderLyrics(position);
            timer = setTimeout(render, 1000);
        }
        dialog.addEventListener('close', finish);
        root.addEventListener('music-chat-state', render);
        root.addEventListener('uvu-music-lyrics-changed', reloadLyrics);
        document.addEventListener('visibilitychange', render);
        document.addEventListener('click', afterClick);
        phone.append(dialog);
        active = { dialog, finish };
        dialog.showModal();
        unsubscribe = player.subscribe(render);
        return true;
    }
    root.UvUMusicTogetherSpace = Object.freeze({ open });
})(window);
