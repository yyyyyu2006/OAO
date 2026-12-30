(() => {
    const manager = window.OAOCompanion;
    const panel = document.getElementById('oao-companion');
    if (!manager || !panel) return;
    const get = id => document.getElementById('companion-' + id);
    const modes = panel.querySelectorAll('[data-mode]');
    const write = (node, text) => { if (node.textContent !== text) node.textContent = text; };

    function detect() {
        const supported = manager.capabilities();
        write(get('capability'), supported.interactive || supported.video
            ? '可单独使用，无需开启持续运行增强。' : '未检测到浏览器画中画，可试系统分屏。');
        for (const button of modes) button.hidden = !supported[button.dataset.mode];
    }
    panel.addEventListener('toggle', () => { if (panel.open) detect(); });
    for (const button of modes) button.onclick = () => manager.open(button.dataset.mode);
    get('stop').onclick = () => manager.close();
    get('test').onclick = () => manager.snapshot().testing ? manager.finishTest() : manager.startTest();
    for (const button of get('observation').querySelectorAll('button')) {
        button.onclick = () => manager.recordObservation(button.textContent);
    }
    manager.subscribe(({ phase, testing, notice, result, observationNeeded }) => {
        get('observation').hidden = !observationNeeded;
        for (const button of modes) button.disabled = phase !== 'closed' || testing;
        get('stop').hidden = phase === 'closed';
        get('test').disabled = phase === 'opening';
        write(get('test'), testing ? '结束自测' : '开始后台自测');
        write(get('notice'), notice);
        write(get('result'), !testing && result.startsWith('后台共') ?
            result + '\n采样不能证明回复已保存。' : result);
    });

    function canvas(element) {
        element.width = 640;
        element.height = 320;
        const ctx = element.getContext('2d');
        ctx.scale(2, 2);
        return {
            render(state) {
                ctx.fillStyle = '#eff6fb';
                ctx.fillRect(0, 0, 320, 160);
                ctx.fillStyle = '#426781';
                ctx.font = 'bold 17px sans-serif';
                ctx.fillText('OAO', 20, 36);
                ctx.font = '14px monospace';
                ctx.fillText('更新 ' + state.time, 180, 36);
                ctx.fillStyle = '#173047';
                ctx.font = 'bold 23px sans-serif';
                ctx.fillText(state.status, 20, 84);
                ctx.font = '16px sans-serif';
                ctx.fillText(state.visibility + '  ·  ' + state.network, 20, 126);
            },
            remove() { element.width = 0; }
        };
    }

    function card(popup, stop, listen) {
        const doc = popup ? popup.document : document;
        const host = doc.createElement('aside');
        host.id = 'oao-companion-card';
        host.setAttribute('aria-label', '小窗陪伴');
        if (popup) {
            doc.title = 'OAO';
            doc.body.style.cssText = 'margin:0;background:#eff6fb';
        } else {
            host.style.cssText = 'position:fixed;top:max(min(68px,15vh),env(safe-area-inset-top));right:12px;z-index:100800;' +
                'width:min(244px,calc(100vw - 24px));max-height:90vh;overflow:auto;border-radius:18px;' +
                'box-shadow:0 6px 28px #1a3d5933;border:1px solid #c6dbe8;background:#eff6fb';
        }
        const root = host.attachShadow({ mode: 'open' });
        root.innerHTML = `<style>
            section{font:13px/1.5 system-ui,sans-serif;color:#2b4b62;padding:6px 12px 14px}
            header,footer{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
            strong{flex:1;letter-spacing:1px;padding:9px 2px;user-select:none}
            button{background:white;color:#294862;font:inherit;border:0;min-height:34px;min-width:34px;border-radius:20px;padding:4px 10px;cursor:pointer}
            b{display:block;font-size:17px;color:#122f46;margin:5px 0}
            time{display:block;font-variant-numeric:tabular-nums;font-size:12px;margin-top:3px}
            section:has([hidden]){padding-bottom:6px}
            footer{margin-top:10px}
        </style><section><header><strong>OAO</strong><button type="button" id="close" aria-label="关闭小窗">×</button></header>
        <div><b></b><span></span><time></time></div></section>`;
        const find = selector => root.querySelector(selector);
        const close = find('#close');
        close.onclick = stop;
        const action = doc.createElement('button');
        action.type = 'button';
        if (popup) {
            const footer = doc.createElement('footer');
            action.textContent = '回到 OAO';
            action.onclick = () => window.focus();
            footer.append(action);
            find('section').append(footer);
        } else {
            const content = find('div');
            action.textContent = '收起';
            action.setAttribute('aria-expanded', 'true');
            action.onclick = () => {
                content.hidden = !content.hidden;
                action.textContent = content.hidden ? '展开' : '收起';
                action.setAttribute('aria-expanded', String(!content.hidden));
                host.style.width = content.hidden ? 'min(170px,calc(100vw - 24px))' : 'min(244px,calc(100vw - 24px))';
                clamp();
            };
            close.before(action);
            const handle = find('strong');
            handle.style.cssText = 'cursor:move;touch-action:none';
            let dx, dy;
            function clamp(x = host.offsetLeft, y = host.offsetTop) {
                host.style.left = Math.max(0, Math.min(x, innerWidth - host.offsetWidth)) + 'px';
                host.style.top = Math.max(0, Math.min(y, innerHeight - host.offsetHeight)) + 'px';
                host.style.right = 'auto';
            }
            handle.onpointerdown = e => {
                if (!e.isPrimary || e.button !== 0) return;
                dx = e.clientX - host.offsetLeft;
                dy = e.clientY - host.offsetTop;
                handle.setPointerCapture(e.pointerId);
            };
            handle.onpointermove = e => {
                if (handle.hasPointerCapture(e.pointerId)) clamp(e.clientX - dx, e.clientY - dy);
            };
            listen(window, 'resize', () => clamp());
        }
        doc.body.append(host);
        return {
            render(state) {
                write(find('b'), state.status);
                write(find('span'), state.visibility + ' · ' + state.network);
                write(find('time'), '更新于 ' + state.time);
            },
            remove() { host.remove(); }
        };
    }
    window.OAOCompanionViews = { canvas, card };
})();
