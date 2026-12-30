// Only the main page samples state. No scheduling, persistence or notification ownership.
(() => {
    let session = null, trial = null, result = '', notice = '';
    let observationNeeded = false;
    const subscribers = new Set();
    const diagnostics = () => window.KeepAliveManager?.getDiagnostics() || {};
    const busy = (music = window.UvUMusic?.player?.snapshot?.()) => music?.playing || music?.phase === 'loading' ||
        diagnostics().mediaBusy ||
        Array.from(document.querySelectorAll('audio, video')).some(el => !el.paused && !el.ended && !el.muted);
    const occupied = () => document.pictureInPictureElement || window.documentPictureInPicture?.window;
    const seconds = ms => (ms / 1000).toFixed(1) + ' 秒';

    function capabilities() {
        return {
            interactive: window.isSecureContext && window.top === window &&
                typeof window.documentPictureInPicture?.requestWindow === 'function',
            video: !!document.pictureInPictureEnabled &&
                typeof HTMLVideoElement.prototype.requestPictureInPicture === 'function' &&
                typeof HTMLCanvasElement.prototype.captureStream === 'function'
        };
    }

    const checkpoint = 'oao.companion.active';
    try {
        if (sessionStorage.getItem(checkpoint)) {
            notice = '上次小窗中断，请重新开启。已发出的请求不会自动重发。';
            sessionStorage.removeItem(checkpoint);
        }
    } catch {}
    function ownsWindow(s) {
        if (s.popup) return !s.popup.closed && window.documentPictureInPicture?.window === s.popup;
        return !!s.video && document.pictureInPictureElement === s.video && !s.video.paused &&
            s.stream.getVideoTracks()[0]?.readyState === 'live';
    }
    function revoke(reason) {
        if (!session?.grant) return;
        session.grant = null;
        session.contactStatus = reason;
        refresh(session);
    }
    function permission() {
        const s = session;
        if (!s?.grant || s.phase !== 'open' || trial || s.grant.used || !document.hidden) return null;
        const grant = s.grant;
        const current = () => {
            const now = Date.now();
            return s === session && s.grant === grant && !trial && document.hidden &&
                document.visibilityState === 'hidden' && navigator.onLine !== false && ownsWindow(s) &&
                now >= s.last && now < s.until && now - s.last < 20000 && !s.interrupted &&
                window.KeepAliveManager?.isEnabled() && !busy();
        };
        if (!current()) return null;
        return grant.scope(current, message => {
            if (s !== session || grant !== s.grant) return;
            s.contactStatus = message;
            refresh(s);
        });
    }

    function snapshot() {
        return {
            mode: session?.mode, phase: session?.phase || 'closed', until: session?.until,
            testing: !!trial, result, notice, observationNeeded
        };
    }
    function notify() {
        const state = snapshot();
        for (const listener of subscribers) listener(state);
    }
    function subscribe(listener) {
        subscribers.add(listener);
        listener(snapshot());
        return () => subscribers.delete(listener);
    }

    // Count timer ticks only. A visibility event closes the gap even if no tick ran.
    function measure(t, now, tick) {
        const elapsed = now - t.last;
        if (elapsed < 0) t.invalid = true;
        if (t.hidden) {
            t.duration += Math.max(0, elapsed);
            t.gap = Math.max(t.gap, elapsed);
            // A delayed timer can run before the foreground visibility event.
            if (tick && document.hidden) t.count++;
        }
        t.last = now;
        t.hidden = document.hidden;
    }
    function finishTest(reason = '') {
        if (!trial) return;
        const t = trial;
        trial = null;
        clearInterval(t.timer);
        clearTimeout(t.limit);
        t.events.abort();
        measure(t, Date.now(), false);
        observationNeeded = !reason && !t.invalid && !!session;
        result = reason || (t.invalid ? '设备时间发生变化，请重新自测。' : t.duration ?
            '后台共 ' + seconds(t.duration) + '，采样 ' + t.count + ' 次，最长间隔 ' + seconds(t.gap) + '。' :
            '未检测到主页面隐藏。分屏时请直接观察唱片。');
        notify();
    }
    function recordObservation(value) {
        if (!observationNeeded || !['持续更新', '停住了', '没看到'].includes(value)) return;
        observationNeeded = false;
        result += '\n小窗画面（手动记录） · ' + value;
        notify();
    }
    function startTest() {
        if (trial || session?.phase === 'opening') return;
        const t = trial = { hidden: document.hidden, last: Date.now(), duration: 0, count: 0, gap: 0,
            events: new AbortController() };
        const options = { signal: t.events.signal };
        document.addEventListener('visibilitychange', () => {
            measure(t, Date.now(), false);
            if (!t.hidden && t.duration) finishTest();
        }, options);
        const interrupt = () => finishTest('自测中断，页面已暂停或退出。');
        window.addEventListener('pagehide', interrupt, options);
        document.addEventListener('freeze', interrupt, options);
        observationNeeded = false;
        if (!session) notice = '';
        result = '请切到其他应用约 60 秒，返回后自动显示结果。分屏时请手动结束。';
        t.limit = setTimeout(() => { if (trial === t) finishTest(); }, 15 * 60 * 1000);
        t.timer = setInterval(() => {
            measure(t, Date.now(), true);
            if (!t.hidden && t.duration) return finishTest();
            if (t.duration) result = '后台已采样 ' + t.count + ' 次';
            if (session) refresh(session);
            else if (t.duration) notify();
        }, 1000);
        notify();
    }

    function exitVideo(video) {
        if (document.pictureInPictureElement === video) {
            try { document.exitPictureInPicture().catch(() => {}); } catch {}
        }
    }
    function close(reason = '已结束小窗。') {
        const s = session;
        if (!s) return;
        session = null;
        try { sessionStorage.removeItem(checkpoint); } catch {}
        s.events.abort();
        clearTimeout(s.timeout);
        clearInterval(s.timer);
        clearTimeout(s.expiry);
        if (s.video) {
            exitVideo(s.video);
            s.video.pause();
            s.stream?.getTracks().forEach(track => track.stop());
            s.video.srcObject = null;
        }
        s.view?.remove();
        if (s.popup && !s.popup.closed) s.popup.close();
        notice = reason;
        if (trial) finishTest('小窗已结束，本次自测中断。');
        else notify();
    }
    function refresh(s) {
        if (session !== s || s.phase !== 'open') return;
        const now = Date.now();
        if (now >= s.until) return close('本次小窗时间已到。');
        if (now < s.last) return close('设备时间发生变化，小窗已结束。');
        if (!ownsWindow(s)) return close('画中画已关闭或中断。');
        if (s.video && (!s.mediaChecked || now - s.mediaChecked >= 1000)) {
            if (busy()) return close('视频小窗已为媒体播放让行。');
            s.mediaChecked = now;
        }
        if (now - s.last >= 20000) {
            s.gap = seconds(now - s.last);
            s.interrupted = true;
        }
        s.last = now;
        if (navigator.onLine === false) s.interrupted = true;
        if (s.interrupted && !document.hidden && navigator.onLine !== false) {
            s.interrupted = false;
            s.resumed = true;
        }
        s.view.render(!s.interrupted, now);
        const status = navigator.onLine === false ? '已离线，唱片暂停' :
            s.interrupted ? '刷新中断，请返回 OAO' : s.resumed ? '已恢复刷新' : '跨应用小窗已开启';
        const message = [status + ' · ' + s.endTime + ' 结束', s.gap && '曾停顿 ' + s.gap, s.contactStatus].filter(Boolean).join('。');
        if (message !== notice) { notice = message; notify(); }
    }
    async function startVideo(s, listen) {
        const canvas = document.createElement('canvas');
        s.view = window.OAOCompanionViews.canvas(canvas);

        const video = s.video = document.createElement('video');
        video.muted = video.playsInline = true;
        const stream = s.stream = canvas.captureStream(10);
        const track = stream.getVideoTracks()[0];
        if (!track || track.readyState !== 'live') throw Error('MissingTrack');
        const interrupted = () => close('视频小窗已中断。');
        listen(track, 'ended', interrupted);
        listen(video, 'leavepictureinpicture', () => close());
        for (const event of ['error', 'pause', 'ended']) listen(video, event, interrupted);
        const yieldMedia = event => {
            if (busy(event.type === 'music-state' ? event.detail : undefined)) close('视频小窗已为媒体播放让行。');
        };
        listen(window, 'music-state', yieldMedia);
        listen(document, 'play', yieldMedia, true);
        video.srcObject = stream;
        await video.play();
        if (session !== s) return;
        if (occupied() || busy()) return close('请先结束其他画中画或媒体播放。');
        const pip = await video.requestPictureInPicture();
        if (session !== s) return exitVideo(video);
        if (document.pictureInPictureElement !== video) return interrupted();
        if (pip) {
            const fit = () => s.view.resize(pip.width, pip.height);
            fit();
            if (pip.addEventListener) listen(pip, 'resize', fit);
        }
    }

    async function open(mode, {minutes = 15, role = null} = {}) {
        if (session || trial) return;
        const supported = capabilities();
        if (!Object.prototype.hasOwnProperty.call(supported, mode) || !supported[mode]) {
            notice = '设备不支持该模式，请试系统分屏。';
            return notify();
        }
        if (occupied()) {
            notice = '请先关闭已有画中画。';
            return notify();
        }
        if (mode === 'video' && busy()) {
            notice = '请先暂停其他媒体播放。';
            return notify();
        }
        if (![15, 30, 60].includes(minutes)) return;
        const grant = role === null ? null : window.OAOCompanionContact.create(role);
        if (role !== null && !grant) {
            notice = '请开启持续运行增强，选择已配置的角色。需支持跨页锁和站点服务，必要时刷新页面。';
            return notify();
        }
        const s = session = { mode, phase: 'opening', events: new AbortController(), grant,
            contactStatus: grant ? '已允许本次后台联系' : '' };
        const listen = (target, event, handler, capture = false) =>
            target.addEventListener(event, handler, { signal: s.events.signal, capture });
        const stop = () => { if (session === s) close(); };
        listen(window, 'pagehide', stop);
        listen(document, 'freeze', () => { if (session === s) close('系统暂停了页面，小窗已结束。'); });
        notice = '正在打开小窗…';
        result = '';
        observationNeeded = false;
        notify();
        s.timeout = setTimeout(() => {
            if (session === s) close('小窗未响应，请重试。');
        }, 8000);
        try {
            if (mode === 'video') await startVideo(s, listen);
            else {
                if (mode === 'interactive') {
                    const size = window.OAOCompanionViews.size;
                    const popup = await window.documentPictureInPicture.requestWindow({
                        width: size, height: size, preferInitialWindowPlacement: true
                    });
                    if (session !== s) {
                        if (popup !== session?.popup) popup.close();
                        return;
                    }
                    s.popup = popup;
                    listen(popup, 'pagehide', stop);
                }
                s.view = window.OAOCompanionViews.card(s.popup);
            }
            if (session !== s) return;
            clearTimeout(s.timeout);
            s.phase = 'open';
            s.last = Date.now();
            s.until = s.last + minutes * 60000;
            s.endTime = new Date(s.until).toTimeString().slice(0, 8);
            try { sessionStorage.setItem(checkpoint, '1'); } catch {}
            s.expiry = setTimeout(() => { if (session === s) close('本次小窗时间已到。'); }, minutes * 60000);
            for (const event of ['online', 'offline']) listen(window, event, () => refresh(s));
            listen(document, 'visibilitychange', () => refresh(s));
            // The disc advances only when the opener actually runs a callback.
            s.timer = setInterval(() => refresh(s), 100);
            refresh(s);
        } catch (error) {
            if (session === s) close(error.name === 'NotAllowedError' ?
                '浏览器未允许画中画。' : '无法打开小窗，请重试。');
        }
    }
    window.OAOCompanion = { capabilities, snapshot, subscribe, open, close, startTest, finishTest, recordObservation, permission, revoke };
})();
