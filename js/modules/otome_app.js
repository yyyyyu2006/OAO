(function () {
    'use strict';

    const screen = document.getElementById('uvu-otome-screen');
    const root = screen?.querySelector('.uvu-otome-root');
    if (!root) return;

    const projectId = 'demo-rain';
    const scenes = {
        start: { name: '旁白', text: '雨停在傍晚，车站的钟慢慢走向六点。你在长椅旁发现一张被雨水打湿的车票。', next: 'meet' },
        meet: { name: '沈砚', text: '「是我的票。谢谢你，差一点就赶不上了。」他接过车票，抬眼看向你。', next: 'choice' },
        choice: { name: '旁白', text: '他停在原地，像是在等你的回答。', choices: [
            { text: '问他是否愿意一起去书店', next: 'book', affection: 5 },
            { text: '微笑着向他道别', next: 'station', affection: 0 }
        ] },
        book: { name: '沈砚', text: '「好啊。书店的灯还亮着，我们慢慢走。」', next: 'good' },
        station: { name: '旁白', text: '列车驶入车站。你们约定，下次有机会再见。', next: 'end' },
        good: { name: '结局 · 雨停以后', text: '你们沿着亮起灯的街道并肩走去。', ending: true },
        end: { name: '结局 · 下一站', text: '车窗外的雨痕渐渐消失，故事暂时停在这里。', ending: true }
    };

    let state = null;
    let view = 'shelf';
    let autoTimer = null;
    let activeFilter = '全部';
    let playback = null;
    let glassOpacity = 56;
    let improveLegibility = false;
    let alternateArt = false;
    const readScenes = new Set();
    const coverPath = 'assets/home/default-photo.jpg';
    const stageArtPath = () => alternateArt ? 'assets/otome/character-shenyu-alt.svg' : 'assets/otome/character-shenyu.svg';

    const element = (tag, className, text) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    };

    function button(label, action, iconName, className = '') {
        const node = element('button', `uvu-otome-button ${className}`.trim());
        node.type = 'button';
        node.setAttribute('aria-label', label);
        if (iconName && window.UvULucide?.[iconName]) {
            const template = document.createElement('template');
            template.innerHTML = window.UvULucide[iconName];
            const svg = template.content.firstElementChild;
            svg.setAttribute('aria-hidden', 'true');
            node.append(svg);
        }
        node.append(document.createTextNode(label));
        node.addEventListener('click', action);
        return node;
    }

    function header(title, back, action) {
        const bar = element('header', 'uvu-otome-header');
        const backButton = button('返回', back, 'chevron-left', 'uvu-otome-icon-button');
        const titleNode = element('h1', '', title);
        const actionButton = action || element('span', 'uvu-otome-header-spacer');
        bar.append(backButton, titleNode, actionButton);
        return bar;
    }

    function stopAuto() {
        window.clearTimeout(autoTimer);
        autoTimer = null;
    }

    function reset() {
        stopAuto();
        state = { node: 'start', affection: 0, history: [] };
    }

    function showToast(message) {
        const toast = root.querySelector('.uvu-otome-toast') || element('div', 'uvu-otome-toast');
        toast.textContent = message;
        if (!toast.isConnected) root.append(toast);
        toast.classList.add('is-visible');
        window.clearTimeout(toast.hideTimer);
        toast.hideTimer = window.setTimeout(() => toast.classList.remove('is-visible'), 1800);
    }

    async function save(slot, status = null) {
        if (!state) return;
        try {
            await dexieDB.otomeSaves.put({
                id: `${projectId}:${slot}`,
                projectId,
                slot,
                state: structuredClone(state),
                savedAt: Date.now()
            });
            return true;
        } catch (error) {
            const message = '保存失败，请检查设备存储空间。';
            if (status) status.textContent = message;
            else showToast(message);
            return false;
        }
    }

    async function load(slot, startIfEmpty = false, panel = null) {
        const origin = root.firstElementChild;
        try {
            const row = await dexieDB.otomeSaves.get(`${projectId}:${slot}`);
            if (root.firstElementChild !== origin || (panel && !panel.open)) return;
            if (!row && startIfEmpty) {
                reset();
                openView('play');
                return;
            }
            if (!row || !row.state || !scenes[row.state.node] || !Array.isArray(row.state.history)) {
                if (panel) panel.querySelector('.uvu-otome-sheet-status').textContent = '这个位置还没有可用存档。';
                else showToast('这个位置还没有可用存档。');
                return;
            }
            stopAuto();
            playback = null;
            const { node, affection, history } = row.state;
            state = { node, affection, history };
            history.forEach(item => readScenes.add(item.node));
            view = 'play';
            render();
        } catch (error) {
            if (panel) {
                if (panel.open) panel.querySelector('.uvu-otome-sheet-status').textContent = '读取存档失败。';
            } else showToast('读取存档失败。');
        }
    }

    function advance(next, amount = 0) {
        if (!scenes[next]) return;
        readScenes.add(state.node);
        state.history.push({ node: state.node, affection: state.affection });
        state.node = next;
        state.affection += amount;
        void save('auto');
        render();
    }

    function openView(next) {
        playback = null;
        view = next;
        render();
    }

    function unavailable(label, icon, className) {
        const control = button(label, () => {}, icon, className);
        control.disabled = true;
        control.title = '后续版本开放';
        return control;
    }

    function shelf() {
        root.append(header('文游', () => switchScreen('home-screen'), unavailable('导入剧本', 'plus', 'uvu-otome-icon-button')));
        const main = element('main', 'uvu-otome-content');
        const searchWrap = element('label', 'uvu-otome-search-wrap');
        const searchIcon = element('span', 'uvu-otome-search-icon');
        if (window.UvULucide?.search) {
            const template = document.createElement('template');
            template.innerHTML = window.UvULucide.search;
            searchIcon.append(template.content.firstElementChild);
        }
        const search = element('input', 'uvu-otome-search');
        search.type = 'search';
        search.placeholder = '搜索作品或作者';
        search.setAttribute('aria-label', '搜索作品或作者');
        searchWrap.append(searchIcon, search);

        const filters = element('div', 'uvu-otome-filters');
        ['全部', '日乙', '悬疑', '古风'].forEach((name) => {
            const chip = button(name, () => {
                activeFilter = name;
                filters.querySelectorAll('button').forEach(item => item.setAttribute('aria-pressed', String(item === chip)));
                applyShelfFilter();
            }, '', 'uvu-otome-chip');
            chip.setAttribute('aria-pressed', String(name === activeFilter));
            filters.append(chip);
        });

        const heading = element('div', 'uvu-otome-section-heading');
        heading.append(element('h2', '', '我的书架'), unavailable('新建剧本'));

        const card = button('', () => openView('detail'), '', 'uvu-otome-book');
        card.setAttribute('aria-label', '打开作品 雨停以后');
        const cover = element('img', 'uvu-otome-cover');
        cover.src = coverPath;
        cover.alt = '';
        const info = element('span', 'uvu-otome-book-info');
        info.append(element('strong', 'uvu-otome-book-title', '雨停以后'));
        info.append(element('span', 'uvu-otome-book-meta', '内置示范作品'));
        info.append(element('span', 'uvu-otome-book-meta', '日乙 · 都市'));
        const progress = element('span', 'uvu-otome-progress');
        const progressBar = element('span', '');
        progress.append(progressBar);
        const lastProgress = element('small', 'uvu-otome-book-last', '尚未开始');
        info.append(progress, element('small', 'uvu-otome-book-meta', '双结局'), lastProgress);
        dexieDB?.otomeSaves.get(`${projectId}:auto`).then(row => {
            const scene = scenes[row?.state?.node];
            if (!scene || !Array.isArray(row.state.history)) return;
            const percent = scene.ending ? 100 : Math.min(100, (row.state.history.length + 1) * 20);
            progressBar.style.width = `${percent}%`;
            lastProgress.textContent = scene.ending ? scene.name : '继续 · 旧车站';
        }).catch(() => {});
        card.append(cover, info);

        const quick = element('section', 'uvu-otome-quick-actions');
        quick.append(
            element('h3', '', '快捷操作'),
            unavailable('导入剧本包', 'upload'),
            unavailable('创作者工坊', 'pencil'),
            unavailable('AI 剧情创作 · 大纲续写与分支回退', 'wand-sparkles', 'uvu-otome-button-secondary')
        );

        const nav = element('nav', 'uvu-otome-bottom-nav');
        nav.setAttribute('aria-label', '文游导航');
        const shelfTab = button('书架', () => {}, 'book-open');
        shelfTab.setAttribute('aria-current', 'page');
        nav.append(shelfTab, unavailable('画廊', 'file-text'), unavailable('工坊', 'pencil'));

        const empty = element('p', 'uvu-otome-empty', '没有符合条件的作品');
        search.addEventListener('input', applyShelfFilter);
        main.append(searchWrap, filters, heading, card, empty, quick);
        root.append(main, nav);
        applyShelfFilter();

        function applyShelfFilter() {
            const term = search.value.trim().toLocaleLowerCase();
            const matchesSearch = '雨停以后 内置示范作品 日乙 都市 相遇'.includes(term);
            const matchesFilter = activeFilter === '全部' || activeFilter === '日乙';
            card.hidden = !(matchesSearch && matchesFilter);
            empty.hidden = !card.hidden;
        }
    }

    function detail() {
        root.append(header('作品详情', () => openView('shelf'), unavailable('更多操作', 'settings', 'uvu-otome-icon-button')));
        const main = element('main', 'uvu-otome-content uvu-otome-detail');
        const cover = element('img', 'uvu-otome-detail-cover');
        cover.src = coverPath;
        cover.alt = '';
        const title = element('div', 'uvu-otome-detail-title');
        title.append(element('h2', '', '雨停以后'), element('span', 'uvu-otome-offline-tag', '离线可玩'));
        main.append(cover, title, element('p', 'uvu-otome-book-meta', '内置示范作品 · 日乙 / 都市'), element('p', 'uvu-otome-description', '一张被雨水打湿的车票，一次发生在傍晚的相遇。你的选择会让故事走向不同的结局。'));

        const lead = element('div', 'uvu-otome-character');
        const portrait = element('img', 'uvu-otome-character-avatar');
        portrait.src = stageArtPath();
        portrait.alt = '';
        lead.append(portrait, element('strong', '', '沈砚'));
        const record = element('div', 'uvu-otome-play-record', '尚未开始');
        dexieDB?.otomeSaves.get(`${projectId}:auto`).then(row => {
            const scene = scenes[row?.state?.node];
            if (scene) record.textContent = scene.ending ? scene.name : '旧车站 · 可从自动存档继续';
        }).catch(() => {});
        main.append(element('h3', 'uvu-otome-section-title', '攻略对象'), lead, element('h3', 'uvu-otome-section-title', '游玩记录'), record);

        const actions = element('div', 'uvu-otome-actions');
        actions.append(button('继续游戏', () => load('auto', true), 'play', 'uvu-otome-button-primary'));
        actions.append(button('读取存档', () => slots('load'), 'save'));
        actions.append(button('开始新故事', () => { reset(); openView('play'); }, 'book-open', 'uvu-otome-button-secondary'));
        actions.append(unavailable('CG 与结局', 'file-text'), unavailable('导出分享', 'download'));
        actions.append(unavailable('编辑剧本', 'pencil'), unavailable('删除作品', 'trash-2'));
        main.append(actions);
        root.append(main);
    }

    function play() {
        const scene = scenes[state.node];
        if (!scene) { view = 'detail'; render(); return; }

        const stage = element('main', 'uvu-otome-stage');
        const art = element('img', 'uvu-otome-stage-art');
        art.src = stageArtPath();
        art.alt = '沈砚角色立绘背景';
        const shade = element('div', 'uvu-otome-stage-shade');
        shade.setAttribute('aria-hidden', 'true');

        const hud = element('header', 'uvu-otome-game-hud');
        hud.append(button('退出游玩', () => openView('detail'), 'chevron-left', 'uvu-otome-glass-button'));
        const sceneInfo = element('div', 'uvu-otome-scene-info');
        sceneInfo.append(element('small', '', '旧车站'), element('strong', '', '雨停以后'));
        hud.append(sceneInfo);
        const hudActions = element('div', 'uvu-otome-game-hud-actions');
        hudActions.append(button('外观', () => openAppearance(stage, art), '', 'uvu-otome-glass-button'));
        hudActions.append(button(`好感 ${state.affection}`, () => {
            const { body } = openSheet('角色与属性', '关闭');
            const record = element('div', 'uvu-otome-play-record', `沈砚好感 ${state.affection}`);
            body.append(record);
        }, 'smile', 'uvu-otome-glass-button'));
        hud.append(hudActions);

        const dialogueWrap = element('div', 'uvu-otome-dialogue-wrap');
        const dialogue = element('section', 'uvu-otome-dialogue');
        const speaker = element('strong', 'uvu-otome-dialogue-label', scene.name);
        const text = element('p', 'uvu-otome-dialogue-text', scene.text);
        dialogue.append(speaker, text);

        const options = element('div', 'uvu-otome-options');
        if (scene.choices) {
            scene.choices.forEach(option => options.append(button(option.text, () => advance(option.next, option.affection), '', 'uvu-otome-choice')));
        } else if (scene.next) {
            dialogue.append(button('继续', () => advance(scene.next), 'chevron-right', 'uvu-otome-continue'));
        } else {
            dialogue.append(button('返回作品', () => openView('detail'), 'chevron-left', 'uvu-otome-continue'));
        }
        dialogueWrap.append(options, dialogue);

        const tools = element('nav', 'uvu-otome-tools');
        tools.setAttribute('aria-label', '剧情快捷操作');
        tools.append(button('回看', history, 'book-open'));
        const auto = button('自动', () => togglePlayback('auto'), playback === 'auto' ? 'square' : 'play');
        auto.setAttribute('aria-pressed', String(playback === 'auto'));
        tools.append(auto);
        const skip = button('快进', () => togglePlayback('skip'), 'chevron-right');
        skip.setAttribute('aria-pressed', String(playback === 'skip'));
        tools.append(skip);
        const hide = button('隐藏', () => {
            stopAuto();
            playback = null;
            stage.classList.add('is-ui-hidden');
            [hud, dialogueWrap, tools].forEach(region => { region.inert = true; });
            stage.setAttribute('tabindex', '0');
            stage.setAttribute('aria-label', '剧情画面，按回车恢复界面');
            stage.focus();
        }, 'maximize-2');
        tools.append(hide);
        tools.append(button('存档', () => slots('save'), 'save'));
        tools.append(button('读档', () => slots('load'), 'download'));
        const rewind = button('回退', () => {
            stopAuto();
            const last = state.history.pop();
            if (last) {
                state.node = last.node;
                state.affection = last.affection;
                playback = null;
                void save('auto');
                render();
            } else showToast('已经是故事开头了。');
        }, 'refresh-cw');
        tools.append(rewind);

        applyAppearance(stage);
        stage.append(art, shade, hud, dialogueWrap, tools);
        stage.addEventListener('click', event => {
            if (!event.target.closest('button')) restoreStage();
        });
        stage.addEventListener('keydown', event => {
            if (stage.classList.contains('is-ui-hidden') && ['Enter', ' ', 'Escape'].includes(event.key)) {
                event.preventDefault();
                restoreStage();
            }
        });

        root.append(stage);

        function restoreStage() {
            if (stage.classList.contains('is-ui-hidden')) {
                render();
                root.querySelector('.uvu-otome-tools [aria-label="隐藏"]').focus();
            }
        }

        function togglePlayback(mode) {
            playback = playback === mode ? null : mode;
            render();
            if (mode === 'skip' && !playback && scene.next && !readScenes.has(state.node)) showToast('快进只跳过已读对白。');
        }
    }

    function applyAppearance(stage) {
        stage.style.setProperty('--uvu-otome-glass-alpha', glassOpacity / 100);
        stage.classList.toggle('is-reading', improveLegibility);
    }

    function openSheet(label, closeLabel) {
        const activeButton = document.activeElement?.getAttribute('aria-label');
        const wasPlaying = Boolean(playback);
        stopAuto();
        playback = null;
        const panel = element('dialog', 'uvu-otome-sheet');
        const title = element('h2', '', label);
        title.id = 'uvu-otome-sheet-title';
        panel.setAttribute('aria-labelledby', title.id);
        const body = element('div', 'uvu-otome-sheet-body');
        const status = element('p', 'uvu-otome-sheet-status');
        status.setAttribute('role', 'status');
        panel.append(title, body, status, button(closeLabel, () => panel.close(), 'x'));
        panel.addEventListener('close', () => {
            if (!panel.isConnected) return;
            panel.remove();
            if (wasPlaying && screen.classList.contains('active')) {
                render();
                [...root.querySelectorAll('button')].find(control => control.getAttribute('aria-label') === activeButton)?.focus();
            }
        }, { once: true });
        root.append(panel);
        panel.showModal();
        return { panel, body, status };
    }

    function openAppearance(stage, art) {
        const { body } = openSheet('舞台外观', '返回剧情');
        const range = element('input', 'uvu-otome-opacity-range');
        range.type = 'range';
        range.min = '35';
        range.max = '86';
        range.value = glassOpacity;
        const amount = element('output', '', `${glassOpacity}%`);
        const opacity = element('label', 'uvu-otome-appearance-field');
        opacity.append(element('span', '', '面板不透明度'), amount, range);
        const checkbox = element('input', '');
        checkbox.type = 'checkbox';
        checkbox.checked = improveLegibility;
        const reading = element('label', 'uvu-otome-appearance-field');
        reading.append(element('span', '', '增强文字可读性'), checkbox);
        range.addEventListener('input', () => {
            glassOpacity = Number(range.value);
            amount.value = `${glassOpacity}%`;
            improveLegibility = checkbox.checked = false;
            applyAppearance(stage);
        });
        checkbox.addEventListener('change', () => {
            improveLegibility = checkbox.checked;
            applyAppearance(stage);
        });
        body.append(button('切换示范角色图', () => {
            alternateArt = !alternateArt;
            art.src = stageArtPath();
        }, 'refresh-cw'), opacity, reading);
    }

    async function slots(mode) {
        const { panel, body, status } = openSheet(mode === 'save' ? '保存进度' : '读取存档', '取消');
        body.classList.add('uvu-otome-slot-list');
        const numbers = mode === 'load' ? ['auto', 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6];
        for (const i of numbers) {
            let row;
            try {
                row = await dexieDB.otomeSaves.get(`${projectId}:${i}`);
            } catch (error) {
                status.textContent = '存档读取失败，请检查本地存储。';
                return;
            }
            if (!panel.open) return;
            const label = i === 'auto' ? '自动存档' : `存档 ${i}`;
            const detail = row ? new Date(row.savedAt).toLocaleString() : '空存档';
            const slotButton = button('', async () => {
                if (mode === 'save' && state) {
                    if (await save(i, status) && panel.open) {
                        panel.close();
                        showToast(`已保存到存档 ${i}`);
                    }
                } else await load(i, false, panel);
            }, 'save', `uvu-otome-slot${row ? ' is-filled' : ''}`);
            slotButton.setAttribute('aria-label', `${label} · ${detail}`);
            slotButton.prepend(element('span', 'uvu-otome-slot-number', i === 'auto' ? 'A' : String(i)));
            slotButton.append(element('strong', '', label), element('small', '', detail));
            body.append(slotButton);
        }
    }

    function history() {
        const { body } = openSheet('剧情回看', '返回剧情');
        if (!state.history.length) body.append(element('p', 'uvu-otome-empty', '还没有已读剧情。'));
        state.history.forEach(item => {
            const scene = scenes[item.node];
            if (!scene) return;
            const entry = element('article', 'uvu-otome-history-entry');
            entry.append(element('strong', '', scene.name), element('p', '', scene.text));
            body.append(entry);
        });
    }

    function render() {
        stopAuto();
        const scene = view === 'play' ? scenes[state.node] : null;
        if (!scene?.next || (playback === 'skip' && !readScenes.has(state.node))) playback = null;
        root.replaceChildren();
        if (view === 'shelf') shelf();
        else if (view === 'detail') detail();
        else play();
        if (playback) {
            autoTimer = window.setTimeout(() => {
                if (screen.classList.contains('active') && !root.querySelector('dialog[open]')) advance(scene.next);
            }, playback === 'skip' ? 450 : 2400);
        }
    }

    new MutationObserver(() => {
        if (screen.classList.contains('active')) {
            render();
        } else {
            stopAuto();
            playback = null;
            root.querySelector('dialog[open]')?.close();
        }
    }).observe(screen, { attributes: true, attributeFilter: ['class'] });
})();
