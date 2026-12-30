// 持续运行增强只提供浏览器允许的能力，不保证锁屏后继续执行。
(function () {
    const HEARTBEAT_MS = 30000, RESUME_GAP_MS = 20000, MAX_CHECKPOINT_AGE_MS = 86400000;
    const TASK_PERIODS = { autoReply: 60000, backup: 3600000 };
    const CHECKPOINT_KEY = 'uwu_keep_alive_checkpoint', CLAIM_KEY = 'uvu-keepalive-tasks.v1';
    const owner = (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
    let enabled = false, generation = 0, audio = null, audioUrl = '', audioPending = null, audioRevision = 0;
    let wakeLock = null, wakePending = null, wakeRevision = 0, heartbeatTimer = null, gestureHandler = null, listenersBound = false;
    let lifecyclePaused = false, onlineCheckPending = false;
    let hiddenAt = 0, lastHeartbeatAt = Date.now(), recoveryPromise = null, recoveryAgain = false;
    let options = { screenAwake: true, compatibilityAudio: false }, musicBusy = false, voiceHolds = new Set();
    let audioFailures = 0, nextAudioAt = 0, wakeFailures = 0, nextWakeAt = 0, checkpoint = null, restored = false;
    let channel = null, leaseHeld = false, storageAvailable = true, taskSequence = 0;
    const tasks = new Map(), taskClaims = new Map(), diagnostics = { lastRecoveryAt: 0, lastGapMs: 0, interrupted: false, errors: [] };
    const valid = token => enabled && token === generation;
    const visible = () => document.visibilityState === 'visible' && !lifecyclePaused;
    const mediaBusy = () => musicBusy || voiceHolds.size > 0;
    const retryDelay = (base, failures) => Math.min(300000, base * 2 ** Math.min(failures, 5) + Math.floor(Math.random() * 1000));
    function record(step, error) {
        // 仅保存步骤、时间和错误类型，不保存服务器响应、密钥或对话。
        diagnostics.errors.push({ step, at: Date.now(), type: String(error?.name || 'Error').slice(0, 60) });
        diagnostics.errors = diagnostics.errors.slice(-8);
        renderDiagnostics();
    }
    function setStatus(text, state) {
        const el = document.getElementById('keep-alive-status');
        if (el) { el.textContent = text; el.dataset.state = state; }
    }
    function updateRunningStatus() {
        if (!enabled) return setStatus('未开启', 'off');
        if (!visible()) return setStatus('已切到后台，回到页面后补检查', 'background');
        if (navigator.onLine === false) return setStatus('当前离线，联网后补检查', 'offline');
        if (!storageAvailable) return setStatus('标签页协调不可用，已暂停额外任务', 'limited');
        if (mediaBusy() && options.compatibilityAudio) return setStatus('播放优先，兼容音频已让行', 'partial');
        const screen = wakeLock && !wakeLock.released, sound = audio && !audio.paused && !audio.error;
        if (screen && sound) return setStatus('屏幕常亮 · 兼容音频已启动', 'running');
        if (screen) return setStatus('屏幕常亮已开启', 'partial');
        if (sound) return setStatus('兼容音频已启动', 'partial');
        if (gestureHandler) return setStatus('点一下页面以启动兼容音频', 'waiting');
        if (wakePending) return setStatus('正在申请屏幕常亮', 'waiting');
        if (options.screenAwake && nextWakeAt > Date.now()) return setStatus('屏幕常亮受系统限制，稍后重试', 'retrying');
        setStatus('恢复检查已开启，保活能力受系统限制', 'partial');
    }
    function renderDiagnostics() {
        const el = document.getElementById('keep-alive-diagnostics');
        if (!el || !el.open) return;
        const text = document.getElementById('keep-alive-diagnostic-result');
        if (!text) return;
        const d = getDiagnostics();
        text.textContent = [
            `屏幕常亮：${!options.screenAwake ? '已关闭' : d.screenAwake ? '已获取' : !d.screenSupported ? '不支持' : !visible() ? '后台已释放' : d.wakePending ? '申请中' : nextWakeAt > Date.now() ? '等待重试' : '未获取'}`,
            `兼容音频：${!options.compatibilityAudio ? '已关闭' : !visible() ? '后台已暂停' : d.audioPlaying ? '已启动' : d.mediaBusy ? '播放让行' : '未启动'}`,
            `标签页协调：${!d.coordinationAvailable ? '不可用，已暂停额外任务' : d.webLocksSupported ? '跨标签页锁' : '使用过期租约，无法保证严格互斥'}`,
            `网络：${d.online ? '在线' : '离线'} · 恢复检查：${d.lastRecoveryAt ? new Date(d.lastRecoveryAt).toLocaleTimeString() : '暂无'}`,
            d.interrupted ? '上次检查被中断；未重发旧请求' : '',
            d.wasDiscarded ? '页面曾被系统回收，已重建运行状态' : '',
            d.errors.length ? `最近受限：${d.errors.map(e => e.step + '/' + e.type).join('、')}` : ''
        ].filter(Boolean).join('\n');
    }
    function getDiagnostics() {
        return { enabled, screenSupported: Boolean(navigator.wakeLock), screenAwake: Boolean(wakeLock && !wakeLock.released),
            audioPlaying: Boolean(audio && !audio.paused && !audio.error), mediaBusy: mediaBusy(), online: navigator.onLine !== false,
            pageActive: visible(), wakePending: Boolean(wakePending), wasDiscarded: document.wasDiscarded === true,
            coordinationAvailable: storageAvailable, webLocksSupported: Boolean(navigator.locks?.request), onlineCheckPending,
            ...diagnostics, errors: diagnostics.errors.map(e => ({ ...e })), tasks: [...tasks.keys()] };
    }
    function createLowImpactWavUrl() {
        const sampleRate = 8000;
        const durationSeconds = 8;
        const sampleCount = sampleRate * durationSeconds;
        const buffer = new ArrayBuffer(44 + sampleCount * 2);
        const view = new DataView(buffer);

        function writeString(offset, value) {
            for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
        }

        writeString(0, 'RIFF');
        view.setUint32(4, 36 + sampleCount * 2, true);
        writeString(8, 'WAVE');
        writeString(12, 'fmt ');
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true);
        view.setUint16(22, 1, true);
        view.setUint32(24, sampleRate, true);
        view.setUint32(28, sampleRate * 2, true);
        view.setUint16(32, 2, true);
        view.setUint16(34, 16, true);
        writeString(36, 'data');
        view.setUint32(40, sampleCount * 2, true);

        for (let i = 0; i < sampleCount; i++) {
            // 55Hz 通常低于手机扬声器的有效频段，但数据并非全静音。
            const fade = Math.min(1, i / 160, (sampleCount - i) / 160);
            const sample = Math.round(Math.sin(2 * Math.PI * 55 * i / sampleRate) * 96 * fade);
            view.setInt16(44 + i * 2, sample, true);
        }

        return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
    }

    function removeGestureFallback() {
        if (!gestureHandler) return;
        document.removeEventListener('pointerdown', gestureHandler, true);
        document.removeEventListener('touchstart', gestureHandler, true);
        gestureHandler = null;
    }
    function installGestureFallback(token) {
        if (gestureHandler || !valid(token)) return;
        gestureHandler = () => {
            removeGestureFallback();
            audioFailures = 0; nextAudioAt = 0;
            void startAudio(true, token);
        };
        document.addEventListener('pointerdown', gestureHandler, { capture: true, once: true });
        document.addEventListener('touchstart', gestureHandler, { capture: true, once: true });
    }
    function pauseAudio() {
        ++audioRevision; audioPending = null;
        if (audio) audio.pause();
    }
    function disposeAudio() {
        pauseAudio();
        const old = audio; audio = null;
        if (old) { old.removeAttribute('src'); old.load(); }
        if (audioUrl) URL.revokeObjectURL(audioUrl);
        audioUrl = ''; removeGestureFallback();
    }
    function startAudio(fromGesture = false, token = generation) {
        if (!valid(token) || !visible() || !options.compatibilityAudio || mediaBusy()) return Promise.resolve(false);
        if (audio && !audio.paused && !audio.error) return Promise.resolve(true);
        if (audioPending) return audioPending;
        if (!fromGesture && Date.now() < nextAudioAt) return Promise.resolve(false);
        if (audio?.error) disposeAudio();
        if (!audio) {
            audioUrl = createLowImpactWavUrl(); audio = new Audio(audioUrl);
            audio.loop = true; audio.preload = 'auto'; audio.volume = 1;
            audio.setAttribute('playsinline', ''); audio.setAttribute('webkit-playsinline', '');
            for (const event of ['playing', 'pause', 'stalled']) audio.addEventListener(event, () => { updateRunningStatus(); renderDiagnostics(); });
            const source = audio;
            audio.addEventListener('error', () => {
                if (!valid(token) || audio !== source) return;
                record('audio', { name: 'MediaError' }); nextAudioAt = Date.now() + 60000;
                source.pause(); updateRunningStatus();
            });
        }
        const current = audio, revision = ++audioRevision;
        let play; try { play = current.play(); } catch (error) { play = Promise.reject(error); }
        const pending = Promise.resolve(play).then(() => {
            if (!valid(token) || current !== audio || revision !== audioRevision || !visible() || mediaBusy() || !options.compatibilityAudio) {
                // A newer play on this same element owns it; do not pause that newer attempt.
                if (current !== audio || !enabled || !visible() || mediaBusy() || !options.compatibilityAudio) current.pause();
                return false;
            }
            audioFailures = 0; nextAudioAt = 0; removeGestureFallback(); updateRunningStatus(); return true;
        }, error => {
            if (!valid(token) || current !== audio || revision !== audioRevision) return false;
            record('audio', error); audioFailures++;
            nextAudioAt = Date.now() + retryDelay(15000, audioFailures);
            if (error?.name === 'NotAllowedError') { nextAudioAt = Infinity; installGestureFallback(token); }
            updateRunningStatus(); return false;
        }).finally(() => { if (audioPending === pending) audioPending = null; });
        audioPending = pending; return pending;
    }
    function releaseLock(lock) {
        if (!lock || lock.released) return Promise.resolve();
        try { return Promise.resolve(lock.release()).catch(error => record('wake-release', error)); }
        catch (error) { record('wake-release', error); return Promise.resolve(); }
    }
    function requestWakeLock(token = generation) {
        if (!valid(token) || !options.screenAwake || !visible() || !navigator.wakeLock) return Promise.resolve(false);
        if (wakeLock && !wakeLock.released) return Promise.resolve(true);
        if (wakePending) return wakePending;
        if (Date.now() < nextWakeAt) return Promise.resolve(false);
        const revision = wakeRevision;
        let requested; try { requested = navigator.wakeLock.request('screen'); } catch (error) { requested = Promise.reject(error); }
        const pending = Promise.resolve(requested).then(async lock => {
            if (!valid(token) || revision !== wakeRevision || !options.screenAwake || !visible()) { await releaseLock(lock); return false; }
            if (lock.released) { nextWakeAt = Date.now() + HEARTBEAT_MS; return false; }
            wakeLock = lock; wakeFailures = 0; nextWakeAt = 0;
            lock.addEventListener('release', () => {
                if (wakeLock !== lock) return;
                wakeLock = null; nextWakeAt = Date.now() + 30000; updateRunningStatus(); renderDiagnostics();
            }, { once: true });
            updateRunningStatus(); return true;
        }, error => {
            if (valid(token) && revision === wakeRevision) { record('wake', error); wakeFailures++; nextWakeAt = Date.now() + retryDelay(30000, wakeFailures); updateRunningStatus(); }
            return false;
        }).finally(() => { if (wakePending === pending) { wakePending = null; updateRunningStatus(); renderDiagnostics(); } });
        wakePending = pending; updateRunningStatus(); return pending;
    }
    function readJSON(storage, key) {
        try { const raw = storage.getItem(key); return raw ? JSON.parse(raw) : null; } catch (_) { return null; }
    }
    function writeCheckpoint(reason) {
        if (!enabled) return;
        const data = { version: 2, timestamp: hiddenAt || Date.now(), reason, pending: tasks.has('autoReply') };
        try { sessionStorage.setItem(CHECKPOINT_KEY, JSON.stringify(data)); } catch (error) { record('checkpoint', error); }
    }
    function restoreCheckpoint() {
        if (restored) return; restored = true;
        let data;
        try { data = readJSON(sessionStorage, CHECKPOINT_KEY); sessionStorage.removeItem(CHECKPOINT_KEY); } catch (_) {}
        // Migrate the old shared timestamp once; the new checkpoint belongs to this tab.
        if (!data) { try { data = readJSON(localStorage, CHECKPOINT_KEY); localStorage.removeItem(CHECKPOINT_KEY); } catch (_) {} }
        if (!data || Array.isArray(data) || typeof data !== 'object' || typeof data.timestamp !== 'number' ||
            (data.version !== undefined && data.version !== 2) || (data.pending !== undefined && typeof data.pending !== 'boolean')) return;
        const age = Date.now() - data.timestamp;
        if (!Number.isFinite(age) || age < RESUME_GAP_MS || age > MAX_CHECKPOINT_AGE_MS) return;
        checkpoint = data; hiddenAt = Number(data.timestamp); diagnostics.interrupted = data.pending === true;
    }
    function clearCheckpoint() {
        checkpoint = null;
        try { sessionStorage.removeItem(CHECKPOINT_KEY); } catch (_) {}
    }
    function withClaimLock(callback) {
        return Promise.resolve().then(() => navigator.locks?.request
            ? navigator.locks.request(CLAIM_KEY, {}, lock => lock ? callback() : false)
            : callback());
    }
    // A short lock protects only the persistent lease; no Web Lock survives a freeze.
    function claimCoordinator(token) {
        return withClaimLock(() => {
            if (!valid(token) || !visible()) return false;
            try {
                const lease = readJSON(localStorage, CLAIM_KEY), now = Date.now();
                if (lease && lease.owner !== owner && Number(lease.expires) > now && Number(lease.expires) <= now + 120000) return false;
                localStorage.setItem(CLAIM_KEY, JSON.stringify({ owner, expires: now + 75000 }));
                storageAvailable = true;
                leaseHeld = readJSON(localStorage, CLAIM_KEY)?.owner === owner; return leaseHeld;
            } catch (error) {
                if (storageAvailable) record('coordination', error); storageAvailable = false;
                updateRunningStatus();
                // Without shared storage do not start extra catch-up network requests.
                return false;
            }
        }).catch(error => {
            if (storageAvailable) record('coordination', error);
            storageAvailable = false; updateRunningStatus(); return false;
        });
    }
    function releaseCoordinator() {
        if (!leaseHeld) return; leaseHeld = false;
        try { if (readJSON(localStorage, CLAIM_KEY)?.owner === owner) localStorage.removeItem(CLAIM_KEY); } catch (_) {}
        try { channel?.postMessage({ type: 'released' }); } catch (_) {}
    }
    function claimTask(name, token) {
        const key = CLAIM_KEY + ':' + name, id = owner + ':' + name + ':' + (++taskSequence);
        return withClaimLock(() => {
            if (!valid(token)) return null;
            try {
                const old = readJSON(localStorage, key), now = Date.now();
                const maxAge = Math.max(600000, TASK_PERIODS[name] || 0);
                if (old && Number(old.startedAt) <= now && Number(old.expires) > now && Number(old.expires) <= now + maxAge) return null;
                const claim = { key, id, owner, name, startedAt: now, expires: now + 300000 };
                localStorage.setItem(key, JSON.stringify(claim));
                return readJSON(localStorage, key)?.id === id ? claim : null;
            } catch (error) { record('task-claim', error); return undefined; }
        }).catch(error => { record('task-claim', error); return undefined; });
    }
    function releaseTask(claim) {
        if (!claim) return;
        taskClaims.delete(claim.id);
        try {
            if (readJSON(localStorage, claim.key)?.id !== claim.id) return;
            if (claim.checkedAt !== undefined && TASK_PERIODS[claim.name]) {
                // Only scheduling metadata survives tab handoffs; never the request or result.
                localStorage.setItem(claim.key, JSON.stringify({ id: claim.id, owner, startedAt: claim.checkedAt, expires: claim.checkedAt + TASK_PERIODS[claim.name], settled: true }));
            } else localStorage.removeItem(claim.key);
        } catch (error) { record('task-release', error); }
    }
    function renewTasks() {
        for (const claim of taskClaims.values()) {
            try {
                if (readJSON(localStorage, claim.key)?.id !== claim.id) continue;
                claim.expires = Date.now() + 300000; localStorage.setItem(claim.key, JSON.stringify(claim));
            } catch (_) {}
        }
    }
    async function autoReplyDataIsCurrent(token) {
        if (typeof db === 'undefined' || typeof dexieDB === 'undefined' || !dexieDB?.characters?.bulkGet) return valid(token);
        const characters = db.characters.filter(char => char.autoReply?.enabled);
        if (!characters.length) return valid(token);
        const targets = characters.map(char => ({ char, history: char.history, archiveId: char.activeArchiveId,
            settings: JSON.stringify(char.autoReply), last: char.history?.at(-1)?.id }));
        const stored = await dexieDB.characters.bulkGet(characters.map(char => char.id));
        if (!valid(token)) return false;
        return targets.every((target, index) => {
            const current = target.char, saved = stored[index];
            if (!db.characters.includes(current) || current.history !== target.history || current.activeArchiveId !== target.archiveId ||
                JSON.stringify(current.autoReply) !== target.settings || current.history?.at(-1)?.id !== target.last) return false;
            // Leave stale data untouched. The user can reload this tab; never copy another archive into the open chat.
            return saved && saved.activeArchiveId === target.archiveId && JSON.stringify(saved.autoReply) === target.settings &&
                saved.history?.length === current.history?.length && saved.history?.at(-1)?.id === target.last;
        });
    }
    function invokeTask(name, fn, token, { periodic = false, coordinated = true } = {}) {
        if (!valid(token) || typeof fn !== 'function' || tasks.has(name)) return tasks.get(name) || Promise.resolve(false);
        let claim;
        const task = Promise.resolve().then(async () => {
            if (!valid(token) || !visible()) return;
            if (name === 'autoReply' && navigator.onLine === false) { onlineCheckPending = true; return; }
            // Existing requests keep their role/archive ownership; never replay or cancel them.
            if (name === 'autoReply' && typeof chatGenerationRequests !== 'undefined' && chatGenerationRequests.size) return;
            claim = coordinated ? await claimTask(name, token) : undefined;
            if (!claim && !(periodic && claim === undefined)) return;
            if (claim) taskClaims.set(claim.id, claim);
            if (!valid(token)) return;
            if (name === 'autoReply' && !await autoReplyDataIsCurrent(token)) {
                record('stale-tab', { name: 'ReloadRequired' }); return;
            }
            if (!valid(token) || !visible()) return;
            if (claim) {
                try { if (readJSON(localStorage, claim.key)?.id !== claim.id) return; }
                catch (error) { if (!periodic) throw error; record('task-claim', error); }
            }
            if (name === 'autoReply') {
                if (navigator.onLine === false) { onlineCheckPending = true; return; }
                onlineCheckPending = false;
            }
            if (claim) claim.checkedAt = Date.now();
            return fn();
        }).catch(error => record(name, error)).finally(() => {
            releaseTask(claim);
            if (tasks.get(name) === task) tasks.delete(name);
            if (enabled) writeCheckpoint('task-finished');
            renderDiagnostics();
        });
        tasks.set(name, task); writeCheckpoint('task-started'); return task;
    }
    // Only a selected conversation can use this path. Do not acquire foreground leadership.
    async function companionCheck(scope, token) {
        if (tasks.has('autoReply') || chatGenerationRequests.size || !navigator.locks?.request) return;
        let claim;
        const active = () => valid(token) && !lifecyclePaused && scope.valid();
        const ownsClaim = () => {
            const now = Date.now(), leader = readJSON(localStorage, CLAIM_KEY);
            const saved = readJSON(localStorage, claim.key);
            return active() && (!leader || leader.expires <= now) && saved?.id === claim.id && saved.expires > now;
        };
        const job = Promise.resolve().then(async () => {
            if (!active() || !await scope.verify() || !active()) return;
            claim = await claimTask('autoReply', token);
            if (!claim || !ownsClaim() || chatGenerationRequests.size) return;
            taskClaims.set(claim.id, claim);
            const reserve = scope.reserve, beforeSend = scope.beforeSend;
            const checked = {
                ...scope,
                reserve: async () => {
                    if (!ownsClaim() || !await reserve() || !ownsClaim()) return false;
                    claim.checkedAt = Date.now();
                    return true;
                },
                beforeSend: async () => ownsClaim() && await beforeSend() && ownsClaim()
            };
            await checkScheduledReplies(checked);
        }).catch(error => record('companion', error)).finally(() => {
            releaseTask(claim);
            tasks.delete('autoReply');
            scope.finish();
            if (enabled) writeCheckpoint('task-finished');
            renderDiagnostics();
        });
        tasks.set('autoReply', job);
        writeCheckpoint('task-started');
        return job;
    }
    async function scheduled(name, fn) {
        if (!enabled) return fn(); // The disabled path retains the original scheduling behavior.
        if (name === 'autoReply' && !visible()) {
            const scope = window.OAOCompanion?.permission?.();
            if (scope) return companionCheck(scope, generation);
        }
        const token = generation;
        const coordinated = await claimCoordinator(token);
        if (!valid(token) || (!coordinated && storageAvailable)) return;
        // Keep the original periodic callback available when shared coordination fails.
        return invokeTask(name, fn, token, { periodic: true, coordinated });
    }
    function recover(reason = 'manual') {
        if (!enabled || !visible()) return Promise.resolve();
        openChannel();
        if (recoveryPromise) { recoveryAgain = true; return recoveryPromise; }
        const token = generation;
        const current = Promise.resolve().then(async () => {
            if (!valid(token) || !visible()) return;
            const now = Date.now(), elapsedMs = Math.max(0, now - (hiddenAt || lastHeartbeatAt));
            lastHeartbeatAt = now; hiddenAt = 0;
            // Media permissions must not hold up recovery tasks.
            void startAudio(false, token); void requestWakeLock(token);
            if (elapsedMs >= RESUME_GAP_MS || (navigator.onLine !== false && onlineCheckPending) || reason === 'discarded') {
                const interrupted = checkpoint?.pending === true || (document.wasDiscarded === true && !diagnostics.lastRecoveryAt); clearCheckpoint();
                diagnostics.interrupted = interrupted;
                diagnostics.lastRecoveryAt = now; diagnostics.lastGapMs = elapsedMs;
                try { if (typeof updateClock === 'function') updateClock(); } catch (error) { record('clock', error); }
                if (await claimCoordinator(token) && valid(token) && visible()) {
                    if (!interrupted && typeof checkAutoReply === 'function') void invokeTask('autoReply', checkAutoReply, token);
                    if (typeof checkBackupReminder === 'function') void invokeTask('backup', checkBackupReminder, token);
                }
                if (!valid(token) || !visible()) return;
                window.dispatchEvent(new CustomEvent('uwu:app-resume', { detail: { reason, elapsedMs, resumedAt: now, interrupted } }));
            }
            updateRunningStatus(); renderDiagnostics();
        }).catch(error => record('recovery', error)).finally(() => {
            if (recoveryPromise !== current) return;
            recoveryPromise = null;
            if (recoveryAgain && valid(token)) { recoveryAgain = false; void recover('coalesced'); }
        });
        recoveryPromise = current; return current;
    }
    function suspendForMedia() {
        const hold = {}; voiceHolds.add(hold);
        if (enabled) { pauseAudio(); updateRunningStatus(); }
        let released = false;
        return () => { if (released) return; released = true; voiceHolds.delete(hold); if (enabled) { void startAudio(); updateRunningStatus(); } };
    }
    function syncMusic(state) {
        musicBusy = Boolean(state?.playing || state?.phase === 'loading');
        if (!enabled) return;
        if (musicBusy) pauseAudio(); else void startAudio();
        updateRunningStatus();
    }
    function hide(reason) {
        if (!enabled) return;
        if (reason === 'freeze' || reason === 'pagehide') lifecyclePaused = true;
        hiddenAt = hiddenAt || Date.now(); writeCheckpoint(reason); releaseCoordinator(); closeChannel();
        pauseAudio(); removeGestureFallback(); ++wakeRevision; wakePending = null;
        if (wakeLock) { const old = wakeLock; wakeLock = null; void releaseLock(old); }
        updateRunningStatus(); renderDiagnostics();
    }
    function openChannel() {
        if (channel || typeof BroadcastChannel !== 'function') return;
        try { channel = new BroadcastChannel(CLAIM_KEY); channel.onmessage = () => { if (enabled) renderDiagnostics(); }; } catch (_) {}
    }
    function closeChannel() {
        if (channel) { try { channel.close(); } catch (_) {} channel = null; }
    }
    function bindListeners() {
        if (listenersBound) return; listenersBound = true;
        document.addEventListener('visibilitychange', () => { if (visible()) void recover('visible'); else hide('hidden'); });
        document.addEventListener('freeze', () => hide('freeze'));
        document.addEventListener('resume', () => { lifecyclePaused = false; void recover('resume'); });
        window.addEventListener('pagehide', () => hide('pagehide'));
        window.addEventListener('pageshow', () => { lifecyclePaused = false; void recover('pageshow'); });
        window.addEventListener('online', () => { if (enabled) { void recover('online'); updateRunningStatus(); } });
        window.addEventListener('offline', () => { if (enabled) { updateRunningStatus(); renderDiagnostics(); } });
        window.addEventListener('music-state', event => syncMusic(event.detail));
        document.getElementById('keep-alive-diagnostics')?.addEventListener('toggle', renderDiagnostics);
    }
    async function setEnabled(value, settings = {}) {
        if (!value) window.OAOCompanion?.revoke?.('增强已关闭，本次主动联系授权已取消');
        const token = ++generation; enabled = Boolean(value); recoveryAgain = false; recoveryPromise = null;
        if (settings.screenAwake !== undefined) options.screenAwake = Boolean(settings.screenAwake);
        if (settings.compatibilityAudio !== undefined) options.compatibilityAudio = Boolean(settings.compatibilityAudio);
        removeGestureFallback();
        if (heartbeatTimer) clearInterval(heartbeatTimer); heartbeatTimer = null;
        const oldLock = wakeLock; wakeLock = null; wakePending = null; ++wakeRevision;
        // Tear down synchronously before waiting for any old browser promise.
        disposeAudio(); void releaseLock(oldLock);
        audioFailures = 0; nextAudioAt = 0; wakeFailures = 0; nextWakeAt = 0;
        if (!enabled) { hiddenAt = 0; onlineCheckPending = false; releaseCoordinator(); closeChannel(); clearCheckpoint(); updateRunningStatus(); renderDiagnostics(); return true; }
        bindListeners();
        openChannel();
        try { const music = window.UvUMusic?.player?.snapshot(); musicBusy = Boolean(music?.playing || music?.phase === 'loading'); } catch (_) {}
        if (!checkpoint) lastHeartbeatAt = Date.now();
        heartbeatTimer = setInterval(() => {
            if (!enabled) return;
            const gap = Date.now() - lastHeartbeatAt;
            if (visible() && gap >= RESUME_GAP_MS + HEARTBEAT_MS) void recover('timer-gap');
            else lastHeartbeatAt = Date.now();
            // The platform may revoke a wake lock while the page remains visible. Retry
            // through the existing backoff instead of waiting for another lifecycle event.
            if (visible()) {
                const token = generation;
                void requestWakeLock(token);
                if (options.compatibilityAudio && !mediaBusy()) void startAudio(false, token);
            }
            if (leaseHeld && visible()) void claimCoordinator(generation);
            renewTasks();
        }, HEARTBEAT_MS);
        void startAudio(Boolean(settings.userInitiated), token);
        void requestWakeLock(token);
        if (checkpoint && visible()) void recover('reload');
        if (valid(token)) { updateRunningStatus(); renderDiagnostics(); }
        return valid(token);
    }
    window.KeepAliveManager = {
        init(value, settings = {}) {
            if (value) restoreCheckpoint();
            const result = setEnabled(value, settings);
            if (value && visible() && document.wasDiscarded === true) void recover('discarded');
            return result;
        },
        setEnabled, recover, scheduled, suspendForMedia, getDiagnostics, isEnabled: () => enabled,
        getOptions: () => ({ ...options })
    };
    window.toggleKeepAlive = value => setEnabled(Boolean(value), { userInitiated: true });
})();
