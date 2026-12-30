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
            panel: true,
            interactive: window.isSecureContext && window.top === window &&
                typeof window.documentPictureInPicture?.requestWindow === 'function',
            video: !!document.pictureInPictureEnabled &&
                typeof HTMLVideoElement.prototype.requestPictureInPicture === 'function' &&
                typeof HTMLCanvasElement.prototype.captureStream === 'function'
        };
    }

    function sample() {
        const generating = typeof chatGenerationRequests !== 'undefined' &&
            Array.from(chatGenerationRequests).some(request => !request.controller?.signal?.aborted);
        const unread = typeof db !== 'undefined' &&
            [db.characters, db.groups].some(list => list?.some(chat => chat.unreadCount > 0));
        return {
            time: new Date().toTimeString().slice(0, 8),
            visibility: document.hidden ? '主页面已隐藏' : '主页面可见',
            network: navigator.onLine === false ? '离线' : '网络在线',
            status: generating ? '正在回复' : unread ? '有未读消息' : '回到 OAO 确认消息'
        };
    }

    function snapshot() {
        return {
            mode: session?.mode, phase: session?.phase || 'closed', reading: session?.reading,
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
            '未检测到主页面隐藏。分屏时请直接观察更新时间。');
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
        s.events.abort();
        clearTimeout(s.timeout);
        clearInterval(s.timer);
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
        if (s.popup?.closed) return close();
        if (s.video && (s.video.paused || s.stream.getVideoTracks()[0]?.readyState !== 'live' ||
            document.pictureInPictureElement !== s.video)) return close('视频小窗已中断，可改用站内小窗。');
        if (s.video && busy()) return close('视频小窗已为媒体播放让行。');
        s.reading = sample();
        s.view.render(s.reading);
        notify();
    }
    async function startVideo(s, listen) {
        const canvas = document.createElement('canvas');
        s.view = window.OAOCompanionViews.canvas(canvas);
        s.view.render(sample());
        const video = s.video = document.createElement('video');
        video.muted = video.playsInline = true;
        const stream = s.stream = canvas.captureStream(1);
        const track = stream.getVideoTracks()[0];
        if (!track || track.readyState !== 'live') throw Error('MissingTrack');
        const interrupted = () => close('视频小窗已中断，可改用站内小窗。');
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
        await video.requestPictureInPicture();
        if (session !== s) return exitVideo(video);
        if (document.pictureInPictureElement !== video) return interrupted();
    }

    async function open(mode) {
        if (session || trial) return;
        const supported = capabilities();
        if (!Object.prototype.hasOwnProperty.call(supported, mode) || !supported[mode]) {
            notice = '设备不支持该模式，请使用站内小窗。';
            return notify();
        }
        if (mode !== 'panel' && occupied()) {
            notice = '请先关闭已有画中画，或使用站内小窗。';
            return notify();
        }
        if (mode === 'video' && busy()) {
            notice = '正在播放媒体，请使用站内小窗。';
            return notify();
        }
        // Object identity scopes late promises and events to their own window.
        const s = session = { mode, phase: 'opening', events: new AbortController() };
        const listen = (target, event, handler, capture = false) =>
            target.addEventListener(event, handler, { signal: s.events.signal, capture });
        const stop = () => { if (session === s) close(); };
        listen(window, 'pagehide', stop);
        listen(document, 'freeze', stop);
        notice = '正在打开小窗…';
        result = '';
        observationNeeded = false;
        notify();
        s.timeout = setTimeout(() => {
            if (session === s) close('小窗未响应，请重试或使用站内小窗。');
        }, 8000);
        try {
            if (mode === 'video') await startVideo(s, listen);
            else {
                if (mode === 'interactive') {
                    const popup = await window.documentPictureInPicture.requestWindow({ width: 320, height: 178 });
                    if (session !== s) {
                        if (popup !== session?.popup) popup.close();
                        return;
                    }
                    s.popup = popup;
                    listen(popup, 'pagehide', stop);
                }
                s.view = window.OAOCompanionViews.card(s.popup, stop, listen);
            }
            if (session !== s) return;
            clearTimeout(s.timeout);
            s.phase = 'open';
            notice = mode === 'panel' ? '站内小窗仅在 OAO 内显示。' :
                mode === 'video' ? '视频小窗已打开。若黑屏或停帧，请结束小窗。' : '交互小窗已打开。';
            for (const event of ['online', 'offline']) listen(window, event, () => refresh(s));
            listen(document, 'visibilitychange', () => refresh(s));
            s.timer = setInterval(() => { if (!trial) refresh(s); }, 5000);
            refresh(s);
        } catch (error) {
            if (session === s) close(error.name === 'NotAllowedError' ?
                '浏览器未允许画中画，可改用站内小窗。' : '无法打开小窗，请重试或使用站内小窗。');
        }
    }
    window.OAOCompanion = { capabilities, snapshot, subscribe, open, close, startTest, finishTest, recordObservation };
})();
