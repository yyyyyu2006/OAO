(function () {
    'use strict';
    const root = document.querySelector('#uvu-otome-screen .uvu-otome-root');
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
    const el = (tag, cls, text) => {
        const node = document.createElement(tag);
        if (cls) node.className = cls;
        if (text !== undefined) node.textContent = text;
        return node;
    };
    function button(label, action, iconName) {
        const node = el('button', 'uvu-otome-button');
        node.type = 'button';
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
    function header(title, back) {
        const bar = el('header', 'uvu-otome-header');
        bar.append(button('返回', back, 'chevron-left'), el('h1', '', title));
        return bar;
    }
    function reset() { state = { node: 'start', affection: 0, history: [] }; }
    async function save(slot) {
        try {
            await dexieDB.otomeSaves.put({ id: projectId + ':' + slot, projectId, slot, state: structuredClone(state), savedAt: Date.now() });
        } catch (error) { alert('保存失败，请检查设备存储空间。'); }
    }
    async function load(slot) {
        try {
            const row = await dexieDB.otomeSaves.get(projectId + ':' + slot);
            if (!row || !row.state || !scenes[row.state.node] || !Array.isArray(row.state.history)) { alert('这个位置还没有可用存档。'); return; }
            state = row.state;
            view = 'play'; render();
        } catch (error) { alert('读取存档失败。'); }
    }
    function advance(next, amount = 0) {
        if (!scenes[next]) return;
        state.history.push({ node: state.node, affection: state.affection });
        state.node = next;
        state.affection += amount;
        void save('auto');
        render();
    }
    function shelf() {
        root.append(header('文游', () => switchScreen('home-screen')));
        const main = el('main', 'uvu-otome-content');
        main.append(el('p', 'uvu-otome-eyebrow', '你的故事，从这里开始'), el('h2', '', '我的书架'));
        const card = button('', () => { view = 'detail'; render(); });
        card.className = 'uvu-otome-book';
        const cover = el('img', 'uvu-otome-cover'); cover.src = 'assets/home/default-photo.jpg'; cover.alt = '';
        const info = el('span', 'uvu-otome-book-info');
        info.append(el('strong', '', '雨停以后'), el('span', '', '示范作品 · 都市 / 相遇'), el('small', '', '两种选择，两段结局'));
        card.append(cover, info); main.append(card); root.append(main);
    }
    function detail() {
        root.append(header('作品详情', () => { view = 'shelf'; render(); }));
        const main = el('main', 'uvu-otome-content');
        const cover = el('img', 'uvu-otome-detail-cover'); cover.src = 'assets/home/default-photo.jpg'; cover.alt = '';
        main.append(cover, el('p', 'uvu-otome-eyebrow', '都市 · 邂逅'), el('h2', '', '雨停以后'), el('p', 'uvu-otome-description', '一张被雨水打湿的车票，一次发生在傍晚的相遇。你的选择会让故事走向不同的结局。'));
        const actions = el('div', 'uvu-otome-actions');
        actions.append(button('开始新故事', () => { reset(); view = 'play'; render(); }, 'play'), button('继续故事', () => load('auto'), 'book-open'), button('读取存档', () => { view = 'load'; render(); }, 'folder-open'));
        main.append(actions); root.append(main);
    }
    function play() {
        const scene = scenes[state.node];
        if (!scene) { view = 'detail'; render(); return; }
        const stage = el('main', 'uvu-otome-stage');
        const bar = el('div', 'uvu-otome-stage-bar');
        bar.append(button('书架', () => { view = 'detail'; render(); }, 'chevron-left'), el('span', '', '雨停以后'), button('回退', () => {
            const last = state.history.pop();
            if (last) { state.node = last.node; state.affection = last.affection; void save('auto'); render(); }
        }, 'chevron-left'));
        const dialogue = el('section', 'uvu-otome-dialogue');
        dialogue.append(el('strong', 'uvu-otome-speaker', scene.name), el('p', 'uvu-otome-text', scene.text));
        const options = el('div', 'uvu-otome-options');
        if (scene.choices) scene.choices.forEach(option => options.append(button(option.text, () => advance(option.next, option.affection))));
        else if (scene.next) options.append(button('继续', () => advance(scene.next), 'chevron-right'));
        else options.append(button('返回作品', () => { view = 'detail'; render(); }));
        dialogue.append(options);
        const tools = el('div', 'uvu-otome-tools');
        tools.append(button('回看', () => { view = 'history'; render(); }, 'book-open'), button('存档', () => { view = 'save'; render(); }), button('读档', () => { view = 'load'; render(); }), el('span', '', '好感 ' + state.affection));
        stage.append(bar, dialogue, tools); root.append(stage);
    }
    async function slots(mode) {
        root.append(header(mode === 'save' ? '保存进度' : '读取进度', () => { view = state ? 'play' : 'detail'; render(); }));
        const main = el('main', 'uvu-otome-content'); root.append(main);
        for (let i = 1; i <= 6; i++) {
            let row;
            try { row = await dexieDB.otomeSaves.get(projectId + ':' + i); } catch (error) { main.append(el('p', '', '存档读取失败，请检查本地存储。')); return; }
            if (view !== mode) return;
            const label = '存档 ' + i + (row ? ' · ' + new Date(row.savedAt).toLocaleString() : ' · 空');
            main.append(button(label, async () => {
                if (mode === 'save' && state) { await save(i); view = 'play'; render(); }
                else await load(i);
            }));
        }
    }
    function history() {
        root.append(header('剧情回看', () => { view = 'play'; render(); }));
        const main = el('main', 'uvu-otome-content');
        state.history.forEach(item => { const scene = scenes[item.node]; if (scene) main.append(el('h3', '', scene.name), el('p', '', scene.text)); });
        if (!state.history.length) main.append(el('p', '', '还没有已读剧情。'));
        root.append(main);
    }
    function render() {
        root.replaceChildren();
        if (view === 'shelf') shelf();
        else if (view === 'detail') detail();
        else if (view === 'play') play();
        else if (view === 'history') history();
        else void slots(view);
    }
    render();
})();
