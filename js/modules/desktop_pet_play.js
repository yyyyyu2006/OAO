const desktopPetPlayKey = 'desktopPetPlay';
const desktopPetExpressions = { default: '默认', happy: '开心', sleepy: '困倦' };
const desktopPetActions = {
    pat: { label: '摸摸', text: '桌宠蹭了蹭你的手。', motion: ['rotate(-6deg)', 'rotate(6deg)', 'rotate(0)'] },
    feed: { label: '喂点心', text: '桌宠开心地吃掉了点心。', motion: ['translateY(0)', 'translateY(-5px) scale(1.06)', 'translateY(0)'] }
};
const desktopPetDecorations = { none: [0, '无'], heart: [5, '爱心'], star: [15, '星星'] };
const desktopPetActivityNames = { pat: '摸摸', feed: '喂点心', ball: '接球', focus: '专注' };
const desktopPetRoleKey = target => target ? `${target.type}:${target.id}` : '';

function desktopPetRecordActivity(data, action, now = Date.now()) {
    const date = new Date(now);
    const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(value => String(value).padStart(2, '0')).join('-');
    const journal = data.journal || {}, days = journal.days || {};
    const entry = days[day] || {}, previous = entry[action];
    if (previous?.count >= 8 || (previous?.at && now - previous.at < 2000)) return null;
    const recent = Object.fromEntries(Object.entries(days).filter(([key]) => /^\d{4}-\d\d-\d\d$/.test(key)).sort(([a], [b]) => b.localeCompare(a)).slice(0, 13));
    recent[day] = { ...entry, [action]: { count: (Number(previous?.count) || 0) + 1, at: now } };
    const total = Number.isSafeInteger(journal.total) && journal.total >= 0 ? journal.total : 0;
    return { ...data, journal: { total: Math.min(Number.MAX_SAFE_INTEGER, total + 1), days: recent } };
}

const desktopPetChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('uvu-desktop-pet-play') : null;

// Play actions can originate from several tabs. Read and update within the same write transaction.
function updateDesktopPetPlay(change) {
    return runDataPersistence(async () => {
        const table = dexieDB.globalSettings;
        const value = await dexieDB.transaction('rw', table, async () => {
            const row = await table.get(desktopPetPlayKey);
            const next = change(row?.value || {});
            if (!next) {
                stagePersistedRecords(table, [row || { key: desktopPetPlayKey }], 'key', [persistedRecordStamp(row)]);
                return row?.value;
            }
            const record = { key: desktopPetPlayKey, value: { ...next, version: 1 } };
            await table.put(record);
            stagePersistedRecords(table, [record], 'key');
            afterDataPersistenceCommit(() => desktopPetChannel?.postMessage('updated'));
            return record.value;
        });
        if (value) db[desktopPetPlayKey] = value;
        else delete db[desktopPetPlayKey];
        return value || {};
    });
}

function setupDesktopPetPlay({ menu, art, icon, place, back, closeMenu, target }) {
    const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const state = () => db[desktopPetPlayKey] || {};
    const sameTarget = expected => {
        const current = target();
        return current?.chat === expected?.chat && current?.archive === expected?.archive && current?.type === expected?.type;
    };
    let opened = false, view, openedTarget, transientExpression, expressionTimer, photoRead = 0;
    let animations = [], shownArt = '', frameTimer, frameArt;
    const failedArt = new Set();
    let focusTimer, focusRender, audio, armedTimer;
    let replyTarget, replyState, replyTimer, replyObserver;
    const scopedSettings = expected => {
        const key = desktopPetRoleKey(expected);
        return key && Object.hasOwn(state().roles || {}, key) ? state().roles[key] : null;
    };
    const decoration = document.createElement('span');
    decoration.className = 'uvu-pet-decoration';
    decoration.setAttribute('aria-hidden', 'true');
    art.parentElement.append(decoration);
    const baseArt = () => desktopPetImage(db.desktopPetSettings?.image) || desktopPetDefaultArt;
    function scopedBase(expected) {
        if (!scopedSettings(expected)?.avatar) return baseArt();
        const avatar = expected.chat.avatar;
        return typeof avatar === 'string' && /^data:image\/|^blob:|^https?:/i.test(avatar)
            ? safeDisplayImageUrl(avatar) || baseArt() : baseArt();
    }
    function refreshArt() {
        if (db.desktopPetSettings?.enabled !== true) {
            icon.removeAttribute('src');
            return;
        }
        const data = state();
        const deco = data.decoration;
        decoration.textContent = Object.hasOwn(desktopPetDecorations, deco) && (data.journal?.total || 0) >= desktopPetDecorations[deco][0]
            ? ({ star: '★', heart: '♥' })[deco] || '' : '';
        const current = target(), scoped = scopedSettings(current);
        const expression = transientExpression || ({ running: 'sleepy', completed: 'happy' })[art.dataset.reply] || scoped?.expression || data.expression || 'default';
        const slot = Object.hasOwn(desktopPetExpressions, expression) ? expression : 'default';
        const scopedImage = desktopPetImage(scoped?.expressions?.[slot]);
        const avatar = scoped?.avatar ? scopedBase(current) : '';
        const globalImage = desktopPetImage(data.expressions?.[slot]);
        const source = [frameArt, scopedImage, avatar, globalImage, baseArt(), desktopPetDefaultArt].find(url => url && !failedArt.has(url)) || desktopPetDefaultArt;
        if (shownArt !== source || !icon.hasAttribute('src')) {
            shownArt = source;
            icon.src = source;
        }
    }
    icon.onerror = () => {
        if (!icon.hasAttribute('src')) return;
        if (shownArt === desktopPetDefaultArt) return;
        if (failedArt.size > 16) failedArt.clear();
        failedArt.add(shownArt);
        refreshArt();
    };
    function stopEffects() {
        animations.forEach(animation => animation.cancel());
        animations = [];
        menu.querySelector('[data-ball]')?.setAttribute('hidden', '');
        clearTimeout(expressionTimer);
        clearTimeout(frameTimer);
        frameArt = '';
        transientExpression = '';
        refreshArt();
    }
    function close() {
        if (!opened) return;
        opened = false;
        photoRead++;
        focusRender = null;
        stopEffects();
        resetReplyVisual();
        scheduleFocus();
    }
    function showExpression(expression) {
        clearTimeout(expressionTimer);
        transientExpression = expression;
        refreshArt();
        expressionTimer = setTimeout(() => {
            transientExpression = '';
            refreshArt();
        }, 950);
    }
    function notify(text) {
        if (!opened) return;
        menu.querySelector('[role=status]').textContent = text;
        place();
    }
    function recordActivity(action) {
        updateDesktopPetPlay(data => desktopPetRecordActivity(data, action)).catch(() => {
            if (opened) notify('这次互动记录未保存。');
        });
    }
    function refreshState() {
        refreshArt();
        syncReplyObserver();
        scheduleFocus();
        focusRender?.();
        const timer = state().focus;
        if (armedTimer && timer?.id === armedTimer && timer.completed) {
            armedTimer = null;
            if (audio?.state !== 'running' || !db.desktopPetSettings?.enabled) return;
            const tone = audio.createOscillator(), gain = audio.createGain();
            tone.frequency.value = 523;
            gain.gain.setValueAtTime(0.07, audio.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.4);
            tone.connect(gain).connect(audio.destination);
            tone.start();
            tone.stop(audio.currentTime + 0.42);
            tone.onended = () => { tone.disconnect(); gain.disconnect(); };
        }
    }
    function resetReplyVisual() {
        clearTimeout(replyTimer);
        replyState = null;
        if (art.dataset.reply) {
            delete art.dataset.reply;
            refreshArt();
        }
    }
    function updateReplyVisual() {
        const current = target();
        if (!sameTarget(replyTarget)) {
            replyTarget = current;
            resetReplyVisual();
        }
        if (!current || document.hidden) {
            resetReplyVisual();
            return;
        }
        const request = getChatGeneration(current.id, current.type);
        if (request) {
            if (replyState?.request === request) return;
            clearTimeout(replyTimer);
            replyState ||= { length: current.chat.history.length };
            replyState.request = request;
            art.dataset.reply = 'running';
        } else if (replyState) {
            const { request: previous, length } = replyState;
            replyState = null;
            const replied = previous.history === current.chat.history && current.chat.history.slice(length).some(message =>
                message.role === 'assistant' && !message.isPatPatEvent && !message.isThinking && !message.isStatusUpdate);
            art.dataset.reply = previous.controller?.signal.aborted ? 'cancelled' : replied ? 'completed' : 'failed';
            replyTimer = setTimeout(resetReplyVisual, 1600);
        }
        refreshArt();
    }
    function syncReplyObserver() {
        const indicator = document.getElementById('typing-indicator');
        if (state().replyExpressions && db.desktopPetSettings?.enabled && indicator) {
            if (!replyObserver) {
                replyObserver = new MutationObserver(updateReplyVisual);
                replyObserver.observe(indicator, { attributes: true, attributeFilter: ['style'], childList: true });
            }
            updateReplyVisual();
        } else if (replyObserver) {
            replyObserver.disconnect();
            replyObserver = null;
            resetReplyVisual();
        }
    }
    function syncState() {
        return updateDesktopPetPlay(() => null).then(refreshState).catch(() => {});
    }
    function scheduleFocus() {
        clearTimeout(focusTimer);
        const timer = state().focus;
        if (!timer?.id || !Number.isFinite(timer.endsAt) || timer.completed) return;
        const delay = Math.max(0, timer.endsAt - Date.now());
        focusTimer = setTimeout(() => {
            focusRender?.();
            if (Date.now() < timer.endsAt) scheduleFocus();
            else finishFocus(timer.id);
        }, Math.min(delay, focusRender ? 1000 : 2147483647));
    }
    function finishFocus(id) {
        let claimed = false;
        updateDesktopPetPlay(data => {
            claimed = false;
            if (data.focus?.id !== id || data.focus.completed || Date.now() < data.focus.endsAt) return null;
            claimed = true;
            return { ...(desktopPetRecordActivity(data, 'focus') || data), focus: { ...data.focus, completed: true } };
        }).then(() => {
            if (claimed) {
                const focusNotice = '专注完成，休息一下吧。';
                if (!document.hidden && db.desktopPetSettings?.enabled) {
                    showToast(focusNotice);
                    if (opened) showExpression('happy');
                }
            }
            refreshState();
        }).catch(() => {
            if (opened && view === 'focus') notify('专注结束，保存完成状态失败。');
            focusTimer = setTimeout(syncState, 3000);
        });
    }
    function render(page, title, body, previous = 'home') {
        photoRead++;
        stopEffects();
        focusRender = null;
        scheduleFocus();
        view = page;
        const backLabel = page === 'home' ? '返回 API 快捷菜单' : '返回桌宠互动';
        menu.innerHTML = `<div class="uvu-pet-head"><button type="button" data-back class="uvu-pet-icon" aria-label="${backLabel}">${desktopPetIcon('back')}</button><h2>${title}</h2><button type="button" data-close class="uvu-pet-icon" aria-label="收起桌宠菜单">${desktopPetIcon('close')}</button></div>${body}<p class="uvu-pet-status" role="status"></p>`;
        menu.querySelector('[data-back]').onclick = () => {
            if (page !== 'home') {
                home(previous);
                return;
            }
            close();
            back();
        };
        menu.querySelector('[data-close]').onclick = () => closeMenu();
        place();
    }
    function home(focusAction = 'pat') {
        render('home', '桌宠互动', `<div class="uvu-pet-play">
            ${Object.entries(desktopPetActions).map(([id, action]) => `<button type="button" data-play="${id}">${action.label}</button>`).join('')}
            <button type="button" data-play="ball">抛球接球</button>
            <button type="button" data-play="expressions">表情与换装</button>
            <button type="button" data-play="focus">一起专注</button>
            <button type="button" data-play="journal">互动记录与装饰</button>
            <button type="button" data-play="role" ${openedTarget ? '' : 'disabled'}>会话专属桌宠</button>
            <button type="button" data-play="extras">回复表情与动画</button>
        </div>`);
        for (const control of menu.querySelectorAll('[data-play]')) control.onclick = () => {
            const name = control.dataset.play, action = desktopPetActions[name];
            if (name === 'ball') return ball();
            if (name === 'expressions') return expressions();
            if (name === 'focus') return focus();
            if (name === 'journal') return journal();
            if (name === 'role') return role();
            if (name === 'extras') return extras();
            stopEffects();
            showExpression('happy');
            notify(action.text);
            recordActivity(name);
            if (!reduceMotion.matches) {
                const animation = art.animate(action.motion.map(transform => ({ transform })), { duration: 360, easing: 'ease-in-out' });
                animations.push(animation);
            }
        };
        menu.querySelector(`[data-play="${focusAction}"]`)?.focus({ preventScroll: true });
    }
    function role() {
        const expected = openedTarget;
        if (!expected || !sameTarget(expected)) return;
        render('role', '会话专属桌宠', `<div class="uvu-pet-expression">
            <label class="uvu-pet-focus-sound"><input type="checkbox" name="petAvatar"> 使用当前${expected.type === 'private' ? '角色' : '群聊'}头像</label>
            <button type="button" data-role-expression>设置会话表情</button>
            <button type="button" data-conversation-settings>打开会话设置</button>
            <button type="button" data-conversation-list>打开会话列表</button>
            <label for="uvu-pet-insert-text">快捷文字</label>
            <input type="text" id="uvu-pet-insert-text" maxlength="200" autocomplete="off">
            <button type="button" data-insert-draft>填入聊天输入框</button>
        </div>`, 'role');
        const avatar = menu.querySelector('[name=petAvatar]');
        const isCurrent = () => opened && avatar.isConnected && sameTarget(expected);
        const key = desktopPetRoleKey(expected);
        avatar.checked = scopedSettings(expected)?.avatar === true;
        avatar.onchange = async () => {
            const enabled = avatar.checked;
            avatar.disabled = true;
            try {
                await updateDesktopPetPlay(data => isCurrent() ? { ...data, roles: {
                    ...data.roles, [key]: { ...data.roles?.[key], avatar: enabled }
                } } : null);
                failedArt.clear();
                refreshArt();
            } catch { if (isCurrent()) notify('专属头像未保存，请重试。'); }
            finally { avatar.checked = scopedSettings(expected)?.avatar === true; avatar.disabled = false; }
        };
        menu.querySelector('[data-role-expression]').onclick = () => { if (isCurrent()) expressions(expected); };
        menu.querySelector('[data-conversation-settings]').onclick = () => {
            if (!isCurrent()) return;
            closeMenu(false);
            document.getElementById('chat-settings-btn')?.click();
        };
        menu.querySelector('[data-conversation-list]').onclick = () => {
            if (!isCurrent()) return;
            closeMenu(false);
            switchScreen('chat-list-screen');
        };
        const text = menu.querySelector('#uvu-pet-insert-text');
        menu.querySelector('[data-insert-draft]').onclick = () => {
            if (!isCurrent()) return;
            const draft = document.getElementById('message-input'), addition = text.value.trim();
            if (!draft || !addition) return notify('请先填写快捷文字。');
            const separator = draft instanceof HTMLTextAreaElement ? '\n' : ' ';
            draft.value += (draft.value && !/\s$/.test(draft.value) ? separator : '') + addition;
            draft.dispatchEvent(new Event('input', { bubbles: true }));
            closeMenu(false);
            draft.focus();
        };
        avatar.focus({ preventScroll: true });
    }
    function ball() {
        render('ball', '抛球接球', `<div class="uvu-pet-field" aria-label="抛球场地">
            <span data-runner class="uvu-pet-art"><img alt="" draggable="false"></span><span data-ball hidden aria-hidden="true"></span>
        </div><div class="uvu-pet-play uvu-pet-directions">
            <button type="button" data-throw="0.2">往左抛</button><button type="button" data-throw="0.5">往中间抛</button><button type="button" data-throw="0.8">往右抛</button>
        </div>`, 'ball');
        const field = menu.querySelector('.uvu-pet-field'), runner = field.querySelector('[data-runner]');
        const ballArt = field.querySelector('[data-ball]'), runnerImg = runner.querySelector('img');
        const prefs = desktopPetPrefs(db.desktopPetSettings);
        desktopPetApplyAppearance(runner, prefs, 36 / prefs.sizePx);
        runnerImg.src = icon.getAttribute('src') || baseArt();
        runnerImg.onerror = () => {
            if (runnerImg.getAttribute('src') !== desktopPetDefaultArt) runnerImg.src = desktopPetDefaultArt;
        };
        function throwBall(x, y) {
            if (!opened || view !== 'ball' || !sameTarget(openedTarget)) return;
            stopEffects();
            const radius = 6, startX = runner.offsetLeft + runner.offsetWidth / 2, startY = runner.offsetTop + runner.offsetHeight / 2;
            x = desktopPetClamp(x, startX, field.clientWidth - runner.offsetWidth / 2 - 4);
            y = desktopPetClamp(y, runner.offsetHeight / 2 + 4, startY);
            const destination = `translate(${x - startX}px, ${y - startY}px)`;
            const caught = () => {
                ballArt.hidden = true;
                notify('桌宠接住球，跑回来了。');
                recordActivity('ball');
            };
            if (reduceMotion.matches) {
                caught();
                return;
            }
            notify('桌宠正在追球…');
            ballArt.hidden = false;
            ballArt.style.left = `${x - radius}px`;
            ballArt.style.top = `${y - radius}px`;
            const run = runner.animate([{ transform: 'translate(0, 0)' }, { transform: destination, offset: 0.58 },
                { transform: 'translate(0, 0)' }], { duration: 850, easing: 'ease-in-out' });
            const toss = ballArt.animate([{ transform: `translate(${startX - x}px, ${startY - y}px)` },
                { transform: 'translate(0, 0)', offset: 0.8, opacity: 1 }, { opacity: 0 }], { duration: 500 });
            animations = [run, toss];
            toss.onfinish = () => { if (animations.includes(toss)) ballArt.hidden = true; };
            run.onfinish = () => { if (animations.includes(run) && view === 'ball' && opened) caught(); };
        }
        field.onclick = event => {
            const rect = field.getBoundingClientRect();
            throwBall(event.clientX - rect.left, event.clientY - rect.top);
        };
        const controls = [...menu.querySelectorAll('[data-throw]')];
        for (const control of controls) control.onclick = () => throwBall(field.clientWidth * Number(control.dataset.throw), field.clientHeight * 0.35);
        controls[0].focus({ preventScroll: true });
        notify('点击场地或选择抛球方向。');
    }
    function focus() {
        render('focus', '一起专注', `<div class="uvu-pet-expression">
            <div class="uvu-pet-countdown" role="timer" aria-label="剩余时间">00:00</div>
            <div class="uvu-pet-play uvu-pet-directions" data-durations>
                <button type="button" data-minutes="15">15 分钟</button><button type="button" data-minutes="25">25 分钟</button><button type="button" data-minutes="45">45 分钟</button>
            </div>
            <label class="uvu-pet-focus-sound"><input type="checkbox" name="petSound"> 到时播放提示音</label>
            <button type="button" data-cancel-focus hidden>取消专注</button>
        </div>`, 'focus');
        const clock = menu.querySelector('[role=timer]'), controls = menu.querySelector('[data-durations]');
        const sound = menu.querySelector('[name=petSound]'), cancel = menu.querySelector('[data-cancel-focus]');
        const activeView = () => opened && clock.isConnected;
        const update = () => {
            const timer = state().focus, running = Boolean(timer?.id && !timer.completed);
            const seconds = running ? Math.max(0, Math.ceil((timer.endsAt - Date.now()) / 1000)) : 0;
            clock.textContent = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
            controls.hidden = sound.parentElement.hidden = running;
            cancel.hidden = !running;
            if (timer?.completed) {
                menu.querySelector('[role=status]').textContent = '专注完成，休息一下吧。';
            }
        };
        focusRender = update;
        const submit = async (change, afterCommit) => {
            try {
                await updateDesktopPetPlay(data => activeView() ? change(data) : null);
                afterCommit?.();
                refreshState();
                if (activeView()) place();
            } catch { if (activeView()) notify('专注设置未保存，请重试。'); }
        };
        for (const control of controls.querySelectorAll('button')) control.onclick = () => {
            const timer = { id: _createApiPresetId(), endsAt: Date.now() + Number(control.dataset.minutes) * 60000 };
            const playSound = sound.checked;
            if (playSound && (window.AudioContext || window.webkitAudioContext)) {
                try {
                    audio ||= new (window.AudioContext || window.webkitAudioContext)();
                    audio.resume().catch(() => {});
                } catch (_) {}
            }
            return submit(data => data.focus?.id && !data.focus.completed ? null : { ...data, focus: timer }, () => {
                if (state().focus?.id === timer.id) armedTimer = playSound ? timer.id : null;
                if (activeView()) notify('');
            });
        };
        cancel.onclick = () => {
            const id = state().focus?.id;
            return submit(data => id && data.focus?.id === id && !data.focus.completed ? { ...data, focus: null } : null, () => {
                if (!state().focus) armedTimer = null;
                if (activeView() && !state().focus) notify('已取消专注。');
            });
        };
        update();
        scheduleFocus();
        const first = menu.querySelector('button[data-minutes]');
        (cancel.hidden ? first : cancel).focus({ preventScroll: true });
        syncState();
    }
    function journal() {
        render('journal', '互动记录与装饰', `<div class="uvu-pet-expression">
            <p class="uvu-pet-status" data-journal-total></p><ul class="uvu-pet-journal"></ul>
            <label for="uvu-pet-decoration">佩戴装饰</label><select id="uvu-pet-decoration"></select>
            <button type="button" data-clear-journal>清空互动记录</button>
            <button type="button" data-confirm-clear hidden>确认清空并卸下装饰</button>
        </div>`, 'journal');
        const select = menu.querySelector('select'), list = menu.querySelector('ul');
        const clear = menu.querySelector('[data-clear-journal]'), confirm = menu.querySelector('[data-confirm-clear]');
        const activeView = () => opened && select.isConnected;
        function update() {
            if (!activeView()) return;
            const data = state(), total = Number(data.journal?.total) || 0;
            menu.querySelector('[data-journal-total]').textContent = `已记录 ${total} 次互动`;
            select.replaceChildren(...Object.entries(desktopPetDecorations).map(([key, [unlock, label]]) => {
                const option = new Option(total >= unlock ? label : `${label}（${unlock} 次互动解锁）`, key);
                option.disabled = total < unlock;
                return option;
            }));
            select.value = [...select.options].some(option => option.value === data.decoration && !option.disabled) ? data.decoration : 'none';
            list.replaceChildren();
            for (const [day, actions] of Object.entries(data.journal?.days || {}).sort(([a], [b]) => b.localeCompare(a))) {
                const row = document.createElement('li');
                row.textContent = day + '  ' + Object.entries(desktopPetActivityNames).map(([key, label]) => {
                    const count = Number(actions?.[key]?.count) || 0;
                    return count > 0 ? `${label} ${count} 次` : '';
                }).filter(Boolean).join(' · ');
                list.append(row);
            }
            clear.disabled = total === 0;
        }
        const save = change => updateDesktopPetPlay(data => activeView() ? change(data) : null).then(() => {
            refreshArt();
            update();
        }).catch(() => { if (activeView()) { update(); notify('互动设置未保存，请重试。'); } });
        select.onchange = () => {
            const selected = select.value;
            return save(data => (data.journal?.total || 0) >= desktopPetDecorations[selected][0] ? { ...data, decoration: selected } : null);
        };
        clear.onclick = () => { confirm.hidden = false; confirm.focus(); place(); };
        confirm.onclick = () => save(data => ({ ...data, journal: null, decoration: 'none' })).then(() => {
            if (activeView()) { confirm.hidden = true; select.focus(); place(); }
        });
        update();
        syncState().then(update);
        select.focus({ preventScroll: true });
    }
    function extras() {
        render('extras', '回复表情与动画', `<div class="uvu-pet-expression">
            <label class="uvu-pet-focus-sound"><input type="checkbox" name="petReply"> 随聊天回复切换表情</label>
            <label for="uvu-pet-frames">动作帧图片（按文件名顺序，最多 8 张）</label>
            <input id="uvu-pet-frames" type="file" accept="image/png,image/jpeg,image/webp" multiple>
            <div class="uvu-pet-play"><button type="button" data-preview-frames>播放动作</button><button type="button" data-clear-frames>移除动作</button></div>
        </div>`, 'extras');
        const optIn = menu.querySelector('[name=petReply]'), files = menu.querySelector('#uvu-pet-frames');
        const preview = menu.querySelector('[data-preview-frames]'), remove = menu.querySelector('[data-clear-frames]');
        const activeView = () => opened && optIn.isConnected && sameTarget(openedTarget);
        const getFrames = () => Array.isArray(state().frames) ? state().frames.slice(0, 8).map(desktopPetImage).filter(Boolean) : [];
        function update() {
            optIn.checked = state().replyExpressions === true;
            preview.disabled = remove.disabled = !getFrames().length;
        }
        const save = async (change, message) => {
            try {
                await updateDesktopPetPlay(data => activeView() ? change(data) : null);
                if (activeView()) { update(); notify(message); }
                refreshState();
            } catch { if (activeView()) { update(); notify('动画设置未保存，请重试。'); } }
        };
        optIn.onchange = () => {
            const replyExpressions = optIn.checked;
            return save(data => ({ ...data, replyExpressions }), '');
        };
        files.onchange = async () => {
            const selected = [...files.files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
            files.value = '';
            if (!selected.length) return;
            if (selected.length > 8) return notify('请选择 1 至 8 张图片。');
            const read = ++photoRead, frames = [];
            try {
                for (const file of selected) {
                    frames.push(await desktopPetReadImage(file));
                    if (!activeView() || read !== photoRead) return;
                }
                await save(data => read === photoRead ? { ...data, frames } : null, `已保存 ${frames.length} 张动作帧。`);
            } catch (error) { if (activeView() && read === photoRead) notify(error.message); }
        };
        preview.onclick = () => {
            stopEffects();
            if (reduceMotion.matches) return notify('系统已开启减少动态效果。');
            const frames = getFrames();
            let index = 0;
            const next = () => {
                if (!activeView()) return;
                frameArt = frames[index++];
                refreshArt();
                if (frameArt) frameTimer = setTimeout(next, 150);
                else notify('动作播放完成。');
            };
            next();
            notify('正在播放桌宠动作。');
        };
        remove.onclick = () => {
            photoRead++;
            stopEffects();
            return save(data => ({ ...data, frames: [] }), '动作已移除。');
        };
        update();
        optIn.focus({ preventScroll: true });
    }
    function expressions(expected = null) {
        render('expressions', '表情与换装', `<div class="uvu-pet-expression">
            <label for="uvu-pet-expression">表情位置</label><select id="uvu-pet-expression">
            ${Object.entries(desktopPetExpressions).map(([id, label]) => `<option value="${id}">${label}</option>`).join('')}
            </select><div class="uvu-pet-expression-preview"><span class="uvu-pet-art"><img alt="表情预览"></span></div>
            <div class="uvu-pet-play"><button type="button" data-upload>上传图片</button><button type="button" data-remove>移除图片</button></div>
            <input type="file" aria-label="表情图片" accept="image/png,image/jpeg,image/webp" hidden>
            <button type="button" data-select>使用这个表情</button>
        </div>`, expected ? 'role' : 'expressions');
        if (expected) menu.querySelector('[data-back]').onclick = role;
        const select = menu.querySelector('select'), file = menu.querySelector('input[type=file]');
        const preview = menu.querySelector('.uvu-pet-expression-preview .uvu-pet-art'), previewImg = preview.firstElementChild;
        const upload = menu.querySelector('[data-upload]'), remove = menu.querySelector('[data-remove]');
        const apply = menu.querySelector('[data-select]');
        const activeView = () => opened && select.isConnected && sameTarget(openedTarget);
        const key = desktopPetRoleKey(expected);
        const settings = () => expected ? scopedSettings(expected) || {} : state();
        const fallbackArt = () => expected ? scopedBase(expected) : baseArt();
        function updatePreview() {
            const data = settings(), image = desktopPetImage(data.expressions?.[select.value]);
            previewImg.src = image || (expected ? desktopPetImage(state().expressions?.[select.value]) : '') || fallbackArt();
            remove.disabled = !image;
            apply.disabled = data.expression === select.value;
        }
        previewImg.onerror = () => {
            const fallback = previewImg.getAttribute('src') === baseArt() ? desktopPetDefaultArt : baseArt();
            if (previewImg.getAttribute('src') !== fallback && previewImg.getAttribute('src') !== desktopPetDefaultArt) previewImg.src = fallback;
        };
        desktopPetApplyAppearance(preview, desktopPetPrefs(db.desktopPetSettings));
        select.value = Object.hasOwn(desktopPetExpressions, settings().expression) ? settings().expression : 'default';
        select.onchange = () => { photoRead++; updatePreview(); notify(''); };
        function saveExpression(change, text) {
            return updateDesktopPetPlay(data => {
                if (!activeView()) return null;
                if (!expected) return change(data);
                const updated = change(data.roles?.[key] || {});
                if (!updated) return null;
                const roles = { ...data.roles, [key]: updated };
                const size = Object.values(roles).reduce((total, role) => total +
                    Object.values(role?.expressions || {}).reduce((subtotal, image) => subtotal + desktopPetImage(image).length, 0), 0);
                if (size > 8000000) throw new Error('会话表情空间已满，请先移除不再使用的图片。');
                return { ...data, roles };
            }).then(() => {
                failedArt.clear();
                refreshArt();
                if (activeView()) { updatePreview(); notify(text); }
            }).catch(error => {
                if (activeView()) notify(error.message?.startsWith('会话表情空间') ? error.message : '表情未保存，请重试。');
            });
        }
        upload.onclick = () => file.click();
        file.onchange = async () => {
            const imageFile = file.files[0];
            if (!imageFile) return;
            file.value = '';
            const slot = select.value, read = ++photoRead;
            try {
                const image = await desktopPetReadImage(imageFile);
                if (!activeView() || read !== photoRead) return;
                await saveExpression(data => read === photoRead ? { ...data, expressions: { ...data.expressions, [slot]: image } } : null, '表情图片已保存。');
            } catch (error) { if (activeView() && read === photoRead) notify(error.message); }
        };
        remove.onclick = () => {
            const slot = select.value;
            photoRead++;
            return saveExpression(data => ({ ...data, expressions: { ...data.expressions, [slot]: '' } }), '图片已移除。');
        };
        apply.onclick = () => {
            const expression = select.value;
            return saveExpression(data => ({ ...data, expression }), '表情已切换。');
        };
        updatePreview();
        select.focus({ preventScroll: true });
    }
    function open(expected) {
        opened = true;
        openedTarget = expected;
        home();
    }
    document.addEventListener('visibilitychange', () => {
        if (document.hidden && opened) stopEffects();
        if (document.hidden && replyObserver) resetReplyVisual();
        if (!document.hidden && (opened || state().focus)) syncState();
    });
    if (desktopPetChannel) desktopPetChannel.onmessage = syncState;
    reduceMotion.addEventListener('change', stopEffects);
    scheduleFocus();
    return { open, close, sameTarget, refreshArt, syncReplyObserver };
}
