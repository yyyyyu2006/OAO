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
    const coverPath = 'assets/otome/shenyan.jpg';
    const stageArtPath = () => alternateArt ? 'assets/otome/character-shenyu-alt.svg' : coverPath;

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
        const main = element('main', 'uvu-otome-content');
        const searchRow = element('div', 'uvu-otome-plaza-top');
        searchRow.append(button('返回手机', () => switchScreen('home-screen'), 'chevron-left', 'uvu-otome-icon-button'));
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
        searchRow.append(searchWrap, unavailable('导入', 'upload', 'uvu-otome-import-button'));

        const featured = button('', () => openView('detail'), '', 'uvu-otome-featured');
        featured.setAttribute('aria-label', '打开推荐作品 雨停以后');
        const featuredCover = element('img', 'uvu-otome-featured-cover');
        featuredCover.src = coverPath;
        featuredCover.alt = '';
        const featuredShade = element('span', 'uvu-otome-featured-shade');
        const featuredInfo = element('span', 'uvu-otome-featured-info');
        const featuredTags = element('span', 'uvu-otome-featured-tags');
        featuredTags.append(element('span', '', '内置示范'), element('span', '', '离线可玩'));
        const featuredTitle = element('span', 'uvu-otome-featured-title');
        featuredTitle.append(element('strong', '', '雨停以后'), element('small', '', '一场雨夜里的相遇 · 双结局'));
        featuredInfo.append(featuredTags, featuredTitle);
        featured.append(featuredCover, featuredShade, featuredInfo);

        const filters = element('div', 'uvu-otome-filters');
        ['全部', '日乙', '古风养成', '悬疑'].forEach((name) => {
            const chip = button(name, () => {
                activeFilter = name;
                filters.querySelectorAll('button').forEach(item => item.setAttribute('aria-pressed', String(item === chip)));
                applyShelfFilter();
            }, '', 'uvu-otome-chip');
            chip.setAttribute('aria-pressed', String(name === activeFilter));
            filters.append(chip);
        });

        const library = element('div', 'uvu-otome-library-grid');
        const card = button('', () => openView('detail'), '', 'uvu-otome-book');
        card.setAttribute('aria-label', '打开作品 雨停以后');
        const cover = element('img', 'uvu-otome-cover');
        cover.src = coverPath;
        cover.alt = '';
        const info = element('span', 'uvu-otome-book-info');
        info.append(element('strong', 'uvu-otome-book-title', '雨停以后'));
        const tags = element('span', 'uvu-otome-poster-tags');
        tags.append(element('span', '', '日乙'), element('span', '', '都市'));
        info.append(tags);
        const progress = element('span', 'uvu-otome-progress');
        const progressBar = element('span', '');
        progress.append(progressBar);
        const lastProgress = element('small', 'uvu-otome-book-last', '尚未开始');
        const posterStatus = element('span', 'uvu-otome-poster-status');
        posterStatus.append(element('small', '', '双结局'), lastProgress);
        info.append(posterStatus, progress);
        dexieDB?.otomeSaves.get(`${projectId}:auto`).then(row => {
            const scene = scenes[row?.state?.node];
            if (!scene || !Array.isArray(row.state.history)) return;
            const percent = scene.ending ? 100 : Math.min(100, (row.state.history.length + 1) * 20);
            progressBar.style.width = `${percent}%`;
            lastProgress.textContent = scene.ending ? scene.name : '继续 · 旧车站';
        }).catch(() => {});
        card.append(cover, element('span', 'uvu-otome-poster-author', '内置示范作品'), info);
        library.append(card);

        const quick = element('details', 'uvu-otome-quick-actions');
        quick.append(
            element('summary', '', '快捷操作'),
            unavailable('新建剧本', 'plus'),
            unavailable('导入剧本包', 'upload'),
            unavailable('创作者工坊', 'pencil'),
            unavailable('AI 剧情创作 · 大纲续写与分支回退', 'wand-sparkles', 'uvu-otome-button-secondary')
        );

        const nav = element('nav', 'uvu-otome-bottom-nav');
        nav.setAttribute('aria-label', '文游导航');
        const shelfTab = button('广场', () => {}, 'book-open');
        shelfTab.setAttribute('aria-current', 'page');
        nav.append(shelfTab, button('游玩', () => load('auto', true), 'play'), unavailable('画廊', 'file-text'), unavailable('工坊', 'pencil'));

        const empty = element('p', 'uvu-otome-empty', '没有符合条件的作品');
        search.addEventListener('input', applyShelfFilter);
        main.append(searchRow, featured, filters, library, empty, quick);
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
        const main = element('main', 'uvu-otome-content uvu-otome-detail uvu-otome-detail-stage');
        const cover = element('img', 'uvu-otome-detail-cover');
        cover.src = coverPath;
        cover.alt = '';
        const shade = element('div', 'uvu-otome-detail-shade');
        const top = element('header', 'uvu-otome-detail-top');
        top.append(
            button('返回书架', () => openView('shelf'), 'chevron-left', 'uvu-otome-glass-button'),
            element('span', 'uvu-otome-offline-tag', '离线可玩')
        );
        const bottom = element('section', 'uvu-otome-detail-bottom');
        const title = element('div', 'uvu-otome-detail-title');
        title.append(
            element('span', 'uvu-otome-offline-tag', '内置示范作品 · 日乙 / 都市'),
            element('h2', '', '雨停以后'),
            element('p', 'uvu-otome-description', '一张被雨水打湿的车票，一次发生在傍晚的相遇。你的选择会让故事走向不同的结局。')
        );
        bottom.append(title);

        const lead = element('div', 'uvu-otome-character');
        const portrait = element('img', 'uvu-otome-character-avatar');
        portrait.src = stageArtPath();
        portrait.alt = '';
        const leadInfo = element('div', 'uvu-otome-lead-info');
        const record = element('small', 'uvu-otome-lead-record', '攻略对象 · 尚未开始');
        leadInfo.append(element('strong', '', '沈砚'), record);
        lead.append(portrait, leadInfo, element('span', 'uvu-otome-offline-tag', '双结局'));
        dexieDB?.otomeSaves.get(`${projectId}:auto`).then(row => {
            const scene = scenes[row?.state?.node];
            if (scene) record.textContent = scene.ending ? scene.name : '旧车站 · 可从自动存档继续';
        }).catch(() => {});
        bottom.append(lead, button('开始新故事', () => { reset(); openView('play'); }, '', 'uvu-otome-button-primary'));

        const actions = element('div', 'uvu-otome-actions');
        actions.append(
            button('继续游戏', () => load('auto', true)),
            button('读取存档', () => slots('load')),
            unavailable('CG 与结局')
        );
        const more = element('details', 'uvu-otome-quick-actions uvu-otome-detail-more');
        more.append(
            element('summary', '', '更多操作'),
            unavailable('导出分享', 'download'),
            unavailable('编辑剧本', 'pencil'),
            unavailable('删除作品', 'trash-2')
        );
        bottom.append(actions, more);
        main.append(cover, shade, top, bottom);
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
        const location = element('div', 'uvu-otome-hud-location');
        location.append(button('退出游玩', () => openView('detail'), 'chevron-left', 'uvu-otome-glass-button'));
        const sceneInfo = element('div', 'uvu-otome-scene-info');
        sceneInfo.append(element('small', '', '雨停以后'), element('strong', '', '旧车站'));
        location.append(sceneInfo);
        hud.append(location);
        const hudActions = element('div', 'uvu-otome-game-hud-actions');
        hudActions.append(button(`好感 ${state.affection}`, () => {
            const { body } = openSheet('角色与属性', '关闭');
            const record = element('div', 'uvu-otome-play-record', `沈砚好感 ${state.affection}`);
            body.append(record);
        }, 'smile', 'uvu-otome-glass-button'));
        hudActions.append(button('外观', () => openAppearance(stage, art), 'settings', 'uvu-otome-glass-button'));
        hud.append(hudActions);

        const dialogueWrap = element('div', 'uvu-otome-dialogue-wrap');
        const dialogue = element('section', 'uvu-otome-dialogue');
        const speaker = element('strong', 'uvu-otome-dialogue-label', scene.name);
        const text = element('p', 'uvu-otome-dialogue-text', scene.text);
        const dialogueTop = element('div', 'uvu-otome-dialogue-top');
        dialogueTop.append(speaker);
        dialogue.append(dialogueTop, text);

        const options = element('div', 'uvu-otome-options');
        if (scene.choices) {
            scene.choices.forEach((option, index) => {
                const choice = button(option.text, () => advance(option.next, option.affection), '', 'uvu-otome-choice');
                const number = element('span', 'uvu-otome-choice-number', index + 1);
                number.setAttribute('aria-hidden', 'true');
                choice.prepend(number);
                options.append(choice);
            });
        } else if (scene.next) {
            const next = button('点击继续', () => advance(scene.next), 'chevron-right', 'uvu-otome-continue');
            next.setAttribute('aria-label', '继续');
            dialogueTop.append(next);
            dialogue.classList.add('is-advanceable');
            dialogue.addEventListener('click', event => {
                if (!event.target.closest('button')) next.click();
            });
        } else {
            dialogueTop.append(button('返回作品', () => openView('detail'), 'chevron-left', 'uvu-otome-continue'));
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
        const lower = element('div', 'uvu-otome-stage-bottom');
        lower.append(dialogueWrap, tools);
        stage.append(art, shade, hud, lower);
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
