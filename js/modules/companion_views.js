(() => {
    const manager = window.OAOCompanion;
    const get = id => document.getElementById('companion-' + id);
    const panel = document.getElementById('oao-companion');
    if (!manager || !panel) return;
    const modes = panel.querySelectorAll('[data-mode]');
    const styleKey = 'oao.companion.style.v1';
    const write = (node, text) => { if (node.textContent !== text) node.textContent = text; };
    let picture, savedImage = '', loading = false, revision = 0;
    const color = get('color'), transparent = get('transparent');
    const size = 56; // Match the default desktop pet without reading its settings.
    function paintBase(canvas, background) {
        const ctx = canvas.getContext('2d');
        ctx.save();
        ctx.scale(canvas.width / 320, canvas.height / 320);
        ctx.clearRect(0, 0, 320, 320);
        if (!transparent.checked) {
            ctx.fillStyle = background;
            ctx.fillRect(0, 0, 320, 320);
        }
        ctx.translate(160, 160);
        const circle = (radius, fill) => {
            ctx.beginPath();
            ctx.arc(0, 0, radius, 0, Math.PI * 2);
            ctx.fillStyle = fill;
            ctx.fill();
        };
        circle(155, '#181819');
        const shine = ctx.createConicGradient?.(0.3, 0, 0);
        if (shine) {
            ['#131313','#242424','#484848','#1b1b1b','#111','#131313','#242424','#484848','#1b1b1b','#111','#131313']
                .forEach((v, i) => shine.addColorStop(i / 10, v));
            circle(151, shine);
        }
        for (let r = 120; r <= 150; r += 4) {
            ctx.beginPath();
            ctx.arc(0, 0, r, 0, Math.PI * 2);
            ctx.strokeStyle = '#0007';
            ctx.lineWidth = 1.5;
            ctx.stroke();
        }
        circle(113, background);
        ctx.restore();
    }
    function paint(canvas, image, base, angle, scale = 1) {
        const ctx = canvas.getContext('2d');
        ctx.save();
        if (base) {
            ctx.clearRect(0, 0, 320, 320);
            if (!transparent.checked && scale < 1) {
                ctx.fillStyle = color.value;
                ctx.fillRect(0, 0, 320, 320);
            }
            ctx.translate(160 * (1 - scale), 160 * (1 - scale));
            ctx.scale(scale, scale);
            ctx.drawImage(base, 0, 0);
        } else paintBase(canvas, color.value);
        ctx.translate(160, 160);
        ctx.beginPath();
        ctx.arc(0, 0, 113, 0, Math.PI * 2);
        ctx.clip();
        ctx.rotate(angle);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(image, -113, -113, 226, 226);
        ctx.restore();
    }
    function updateControls() {
        const { phase, testing } = manager.snapshot();
        for (const button of modes) button.disabled = phase !== 'closed' || testing || loading || !picture;
        for (const id of ['duration','allow','role','color','transparent','image-button','reset']) get(id).disabled = phase !== 'closed';
    }
    function redraw() {
        if (picture) paint(get('preview'), picture, null, 0);
    }
    function persist() {
        try {
            localStorage.setItem(styleKey, JSON.stringify({ color: color.value, image: savedImage, transparent: transparent.checked }));
            write(get('style-note'), '外观已保存在本机。图片会显示在其他应用上方。');
        } catch { write(get('style-note'), '本机空间不足，外观仅本次有效。'); }
    }
    async function load(file, save = false) {
        const token = ++revision;
        loading = true;
        updateControls();
        let url;
        try {
            if (file && (!/^image\/(jpeg|webp|png)$/.test(file.type) || file.size > 8 * 1024 * 1024)) throw Error();
            const image = new Image();
            image.src = file ? (url = URL.createObjectURL(file)) : savedImage || 'assets/icons/oao-bunny.png';
            await image.decode();
            if (token !== revision) return;
            if (file) {
                const crop = document.createElement('canvas');
                crop.width = crop.height = 256;
                const size = Math.min(image.width, image.height);
                crop.getContext('2d').drawImage(image, (image.width-size)/2, (image.height-size)/2, size, size, 0, 0, 256, 256);
                savedImage = crop.toDataURL('image/png');
                picture = crop;
            } else picture = image;
            redraw();
            if (save) persist();
        } catch {
            if (token !== revision) return;
            if (!file && savedImage) { savedImage = ''; return load(); }
            write(get('style-note'), '图片无法读取，请选用 8 MB 以内的 PNG、JPEG 或 WebP。');
            get('style').open = true;
        } finally {
            if (url) URL.revokeObjectURL(url);
            if (token === revision) { loading = false; updateControls(); }
        }
    }
    function refreshTargets() {
        const select = get('role');
        const previous = select.value;
        select.replaceChildren(new Option('选择已启用主动消息的角色', ''));
        for (const chat of db.characters) {
            const mode = window.OAOCompanionContact.mode(chat);
            if (mode) select.add(new Option((chat.remarkName || chat.realName || '角色') +
                (mode === 'real' ? ' · 真人回复' : ' · 自动消息'), String(chat.id)));
        }
        select.value = Array.from(select.options).some(o => o.value === previous) ? previous : '';
        if (select.length === 1) select.options[0].text = '请先在聊天设置开启主动消息';
    }
    function detect() {
        const supported = manager.capabilities();
        write(get('capability'), supported.interactive || supported.video ?
            '请先打开小窗，再切换应用。' : '此浏览器未提供画中画，请试系统分屏。');
        for (const button of modes) button.hidden = !supported[button.dataset.mode];
        const notifications = typeof systemNotificationsEnabled !== 'undefined' && systemNotificationsEnabled &&
            window.Notification?.permission === 'granted';
        write(get('notification'), notifications ? '后台回复沿用系统通知和免打扰设置。' : '需要回复提醒时，请开启下方的系统消息通知。');
        if (!picture && !loading) {
            try {
                const saved = JSON.parse(localStorage.getItem(styleKey));
                transparent.checked = saved?.transparent !== false;
                if (/^#[a-f0-9]{6}$/i.test(saved?.color)) color.value = saved.color;
                if (/^data:image\/png;base64,/.test(saved?.image)) savedImage = saved.image;
            } catch {}
            void load();
        }
        if (get('allow').checked && !get('allow').disabled) refreshTargets();
    }
    const notifications = document.getElementById('system-notification-switch');
    if (notifications) new MutationObserver(() => {
        if (!notifications.disabled && panel.open) detect();
    }).observe(notifications, {attributes:true, attributeFilter:['disabled']});
    panel.addEventListener('toggle', () => { if (panel.open) detect(); });
    document.getElementById('keep-alive-diagnostics').addEventListener('toggle', e => {
        if (e.target.open && panel.open) detect();
    });
    get('allow').onchange = () => {
        get('contact').hidden = !get('allow').checked;
        if (get('allow').checked) refreshTargets();
    };
    get('image-button').onclick = () => get('image').click();
    get('image').onchange = e => {
        const file = e.target.files[0];
        if (file) void load(file, true);
        e.target.value = '';
    };
    color.oninput = redraw;
    color.onchange = persist;
    transparent.onchange = () => { redraw(); persist(); };
    get('reset').onclick = () => { transparent.checked = true; color.value = '#ffffff'; savedImage = ''; void load(null, true); };
    for (const button of modes) button.onclick = () => manager.open(button.dataset.mode, {
        minutes: Number(get('duration').value),
        role: get('allow').checked ? get('role').value : null
    });
    get('stop').onclick = () => manager.close();
    get('test').onclick = () => manager.snapshot().testing ? manager.finishTest() : manager.startTest();
    for (const button of get('observation').querySelectorAll('button')) {
        button.onclick = () => manager.recordObservation(button.textContent);
    }
    let previousPhase = 'closed';
    manager.subscribe(({ phase, testing, notice, result, observationNeeded }) => {
        if (phase === 'closed' && previousPhase !== 'closed') {
            get('allow').checked = false;
            get('contact').hidden = true;
            get('role').replaceChildren();
        }
        previousPhase = phase;
        get('observation').hidden = !observationNeeded;
        updateControls();
        get('stop').hidden = phase === 'closed';
        get('test').disabled = phase === 'opening';
        write(get('test'), testing ? '结束自测' : '开始后台自测');
        write(get('notice'), notice);
        write(get('result'), !testing && result.startsWith('后台共') ? result + '\n采样不能证明回复已保存。' : result);
    });

    function disc(canvas, video = true) {
        canvas.width = canvas.height = 320;
        const image = picture, base = document.createElement('canvas');
        base.width = base.height = 320;
        paintBase(base, color.value);
        if (!image) throw Error('ImageUnavailable');
        // The system sizes video PiP. Keep the 310px artwork centered in its 320px frame.
        // Until the host reports dimensions, use a third of the available side.
        const fit = side => Math.min(1, (side > 0 ? size / side : 1 / 3) * 320 / 310);
        let angle = 0, last = 0, scale = video ? fit(0) : 1;
        const draw = () => paint(canvas, image, base, angle, scale);
        draw();
        return {
            resize(width, height) {
                scale = fit(Math.min(width, height));
                draw();
            },
            render(active, now) {
                if (active && last && now > last) {
                    angle = (angle + Math.min(now - last, 1000) * Math.PI / 4000) % (Math.PI * 2);
                    draw();
                }
                last = active ? now : 0;
            },
            remove() { canvas.remove(); canvas.width = 0; }
        };
    }
    function card(popup) {
        const doc = popup.document;
        doc.title = 'OAO';
        doc.body.style.cssText = 'margin:0;display:grid;place-items:center;height:100vh;background:' + (transparent.checked ? 'transparent' : color.value);
        const canvas = doc.createElement('canvas');
        canvas.style.cssText = `width:min(100vmin, ${size}px);aspect-ratio:1;cursor:pointer`;
        canvas.tabIndex = 0;
        canvas.setAttribute('role', 'button');
        canvas.setAttribute('aria-label', '回到 OAO');
        canvas.onclick = () => window.focus();
        canvas.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') window.focus(); };
        doc.body.append(canvas);
        return disc(canvas, false);
    }
    window.OAOCompanionViews = { size, canvas: disc, card };
})();
