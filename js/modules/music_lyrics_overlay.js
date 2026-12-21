(function (root) {
    'use strict';

    const KEY = 'oao.music.lyricsOverlay.v1';
    const defaults = { enabled: false, locked: false, x: 50, y: 18, size: 20, opacity: 0.94, double: true, translation: false, color: '#ffffff' };
    let settings = readSettings(), layer, lyric, nextLyric, translation, lockButton, controller, currentTrackKey = '', lines = [], paintFrame = 0;
    const music = () => root.UvUMusic;
    const text = (value, max = 200) => typeof value === 'string' ? value.slice(0, max) : '';
    function readSettings() {
        try { const value = JSON.parse(localStorage.getItem(KEY) || '{}'); return { ...defaults, ...value, x: Math.max(2, Math.min(98, Number(value.x) || defaults.x)), y: Math.max(5, Math.min(92, Number(value.y) || defaults.y)), size: Math.max(14, Math.min(40, Number(value.size) || defaults.size)), opacity: Math.max(.35, Math.min(1, Number(value.opacity) || defaults.opacity)), color: /^#[\da-f]{6}$/i.test(value.color || '') ? value.color : defaults.color }; }
        catch (_) { return { ...defaults }; }
    }
    function save() { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch (_) {} }
    function create() {
        if (layer) return;
        layer = document.createElement('section'); layer.id = 'oao-music-lyrics-overlay'; layer.setAttribute('aria-label', '应用内桌面歌词');
        lyric = document.createElement('div'); lyric.className = 'oao-lyrics-overlay-line'; lyric.setAttribute('aria-live', 'off');
        nextLyric = document.createElement('div'); nextLyric.className = 'oao-lyrics-overlay-next'; nextLyric.setAttribute('aria-hidden', 'true');
        translation = document.createElement('div'); translation.className = 'oao-lyrics-overlay-translation';
        lockButton = document.createElement('button'); lockButton.type = 'button'; lockButton.className = 'oao-lyrics-overlay-lock'; lockButton.setAttribute('aria-label', '解锁桌面歌词'); lockButton.textContent = '⌑'; lockButton.addEventListener('click', () => { settings.locked = false; apply(); save(); });
        layer.append(lyric, nextLyric, translation, lockButton);
        layer.addEventListener('pointerdown', beginDrag);
        document.body.append(layer);
        apply();
    }
    function apply() {
        create();
        layer.style.setProperty('--oao-lyric-size', `${settings.size}px`);
        layer.style.setProperty('--oao-lyric-opacity', String(settings.opacity));
        layer.style.setProperty('--oao-lyric-color', settings.color);
        layer.style.left = `${settings.x}%`; layer.style.top = `${settings.y}%`;
        layer.classList.toggle('is-locked', settings.locked);
        layer.classList.toggle('is-visible', settings.enabled);
        lockButton.hidden = !settings.locked;
        layer.setAttribute('aria-hidden', String(!settings.enabled));
    }
    function beginDrag(event) {
        if (settings.locked || event.target === lockButton) return;
        const startX = event.clientX, startY = event.clientY, initialX = settings.x, initialY = settings.y, bounds = document.documentElement.getBoundingClientRect();
        layer.setPointerCapture?.(event.pointerId);
        const move = next => { settings.x = Math.max(2, Math.min(98, initialX + (next.clientX - startX) / bounds.width * 100)); settings.y = Math.max(5, Math.min(92, initialY + (next.clientY - startY) / bounds.height * 100)); apply(); };
        const end = () => { layer.removeEventListener('pointermove', move); layer.removeEventListener('pointerup', end); layer.removeEventListener('pointercancel', end); save(); };
        layer.addEventListener('pointermove', move); layer.addEventListener('pointerup', end); layer.addEventListener('pointercancel', end);
    }
    function paint(state) {
        if (!layer || !settings.enabled || !state?.track) return;
        if (layer.classList.contains('is-covered')) return;
        const index = root.UvUMusicLyrics?.indexAt(lines, state.position) ?? -1;
        const line = lines[index];
        lyric.textContent = line?.text || state.track.title || '';
        nextLyric.textContent = settings.double ? text(lines[index + 1]?.text, 240) : '';
        nextLyric.hidden = !settings.double || !lines[index + 1];
        translation.textContent = settings.translation ? text(line?.translation, 240) : '';
        translation.hidden = !settings.translation || !line?.translation;
    }
    function resetTrack() {
        controller?.abort();
        controller = null;
        currentTrackKey = '';
        lines = [];
    }
    function prepareTrack(state) {
        const song = state.track;
        const key = music().key(song);
        const version = JSON.stringify([key, song.resolvedKey || key]);
        if (version === currentTrackKey) return;
        resetTrack();
        currentTrackKey = version;
        const request = new AbortController();
        controller = request;
        void music().lyrics(song, request.signal).then(result => {
            if (request.signal.aborted) return;
            lines = root.UvUMusicLyrics.timeline(song, result);
            paint(music().player.snapshot());
        }).catch(() => {
            if (!request.signal.aborted) lines = [];
        });
    }
    function listen(state) {
        if (!state?.track || !settings.enabled) {
            resetTrack();
            if (layer) lyric.textContent = nextLyric.textContent = translation.textContent = '';
            return;
        }
        create();
        prepareTrack(state);
        if (!paintFrame) paintFrame = requestAnimationFrame(() => {
            paintFrame = 0;
            paint(music().player.snapshot());
        });
    }
    function setEnabled(enabled) {
        settings.enabled = enabled;
        apply();
        save();
        listen(music().player.snapshot());
    }
    function open() {
        create();
        const box = document.createElement('div'); box.className = 'oao-lyrics-overlay-settings';
        const heading = document.createElement('h3'); heading.textContent = '应用内桌面歌词'; box.append(heading);
        const enabledLabel = document.createElement('label'), enabled = document.createElement('input'); enabled.type = 'checkbox'; enabled.checked = settings.enabled; enabledLabel.append(enabled, document.createTextNode(' 在 OAO 页面显示歌词')); box.append(enabledLabel);
        const range = (name, label, min, max, value, update) => { const row = document.createElement('label'); row.textContent = label; const input = document.createElement('input'); input.type = 'range'; input.min = min; input.max = max; input.value = value; input.setAttribute('aria-label', label); input.addEventListener('input', () => { update(Number(input.value)); apply(); save(); }); row.append(input); box.append(row); };
        range('size', '字号', 14, 40, settings.size, value => { settings.size = value; });
        range('opacity', '透明度', 35, 100, Math.round(settings.opacity * 100), value => { settings.opacity = value / 100; });
        const color = document.createElement('input'); color.type = 'color'; color.value = settings.color; color.setAttribute('aria-label', '歌词颜色'); color.addEventListener('input', () => { settings.color = color.value; apply(); save(); });
        const colorLabel = document.createElement('label'); colorLabel.textContent = '高亮颜色'; colorLabel.append(color); box.append(colorLabel);
        for (const [key, label] of [['double', '同时显示下一行'], ['translation', '显示译文']]) { const row = document.createElement('label'), input = document.createElement('input'); input.type = 'checkbox'; input.checked = settings[key]; input.addEventListener('change', () => { settings[key] = input.checked; apply(); save(); }); row.append(input, document.createTextNode(` ${label}`)); box.append(row); }
        const actions = document.createElement('div'); actions.className = 'oao-lyrics-overlay-actions';
        const lock = document.createElement('button'); lock.type = 'button'; lock.textContent = settings.locked ? '解锁歌词' : '锁定并穿透'; lock.addEventListener('click', () => { settings.locked = !settings.locked; apply(); save(); lock.textContent = settings.locked ? '解锁歌词' : '锁定并穿透'; });
        const close = document.createElement('button'); close.type = 'button'; close.textContent = '关闭设置'; close.addEventListener('click', () => { box.remove(); });
        actions.append(lock, close); box.append(actions); document.body.append(box);
        enabled.addEventListener('change', () => setEnabled(enabled.checked));
        if (settings.enabled) listen(music().player.snapshot());
    }
    const coverage = new MutationObserver(() => layer?.classList.toggle('is-covered', !!document.querySelector('.um-lyrics-sheet')));
    coverage.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    root.addEventListener('music-state', event => listen(event.detail));
    root.addEventListener('uvu-music-lyrics-changed', event => {
        const state = music().player.snapshot();
        if (state.track && event.detail?.trackKey === music().key(state.track)) {
            resetTrack();
            listen(state);
        }
    });
    root.UvUMusicLyricsOverlay = { open, toggle: () => setEnabled(!settings.enabled), unlock: () => { settings.locked = false; apply(); save(); }, settings: () => ({ ...settings }) };
})(window);
