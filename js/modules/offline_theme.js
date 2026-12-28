(() => {
    'use strict';
    const app = globalThis.OaoOffline;
    const choices = {
        texture:[['none','纯色'],['dots','细点'],['lines','横线']],
        msgStyle:[['tavern','酒馆式'],['bubble','气泡式'],['plain','纯文式']],
        msgFont:[['sans','黑体'],['serif','宋体 · 小说感']],
        avaShape:[['round','圆角方'],['circle','圆形'],['square','方角']]
    };
    const ranges = {fontSize:['正文字号',13.5,19,0.5],lineHeight:['行距',1.55,2.2,0.05],radius:['卡片圆角',0,26,1],readingWidth:['阅读宽度（像素）',400,960,20]};
    const switches = {showAva:'角色头像',showTime:'消息时间',showStatus:'状态卡片',showScene:'场景标题'};
    const color = /^#(?:[\da-f]{3}|[\da-f]{6})$/i;
    function normalize(source = {}) {
        const theme = app.view.defaultTheme();
        const base = app.view.themes.find(t => t.id === source.themeId);
        if (base) {
            theme.themeId = base.id;
            theme.layout = base.id === 'ins' ? 'ins' : 'classic';
            theme.vars = {...base.vars};
        } else if (source.themeId === 'custom') {
            theme.themeId = 'custom';
            theme.layout = source.layout === 'classic' ? 'classic' : 'ins';
        }
        for (const key of Object.keys(theme.vars)) {
            const value = source.vars?.[key];
            if (typeof value === 'string' && color.test(value)) {
                theme.vars[key] = value.length === 4 ? '#' + value.slice(1).split('').map(x => x+x).join('') : value;
            }
        }
        for (const [key,opts] of Object.entries(choices)) {
            if (opts.some(([v])=>v===source[key])) theme[key] = source[key];
        }
        for (const [key,[,min,max]] of Object.entries(ranges)) {
            if (Number.isFinite(source[key])) theme[key] = Math.max(min,Math.min(max,source[key]));
        }
        theme.reading = source.reading === true;
        for (const key of Object.keys(switches)) theme[key] = source[key] !== false;
        if (typeof source.customCss === 'string') theme.customCss = source.customCss;
        return theme;
    }

    function code(theme) {
        const data = new TextEncoder().encode(JSON.stringify(normalize(theme)));
        return 'OAO-THEME:' + btoa(Array.from(data,n => String.fromCharCode(n)).join(''));
    }

    function parse(value) {
        if (!value.startsWith('OAO-THEME:') || value.length > 160000) throw new Error('请检查 OAO 主题码');
        let data;
        try {
            const bytes = Uint8Array.from(atob(value.slice(10)),c => c.charCodeAt(0));
            data = JSON.parse(new TextDecoder().decode(bytes));
        } catch { throw new Error('主题码不完整'); }
        if (!data || !app.view.themes.some(t=>t.id===data.themeId) && data.themeId!=='custom') throw new Error('未知主题');
        const theme = normalize(data);
        app.regex.scopedCss(theme.customCss,'#app');
        return theme;
    }

    app.theme = { normalize, code, parse };
    app.setupTheme = ui => {
        const { $, state, root, actions, panels, save, field, button, panel } = ui;
        const { themes, accents, esc } = app.view;
        const current = () => normalize(state.story?.theme);
        const node = $('#app');

        function apply(th) {
            for (const [key,value] of Object.entries(th.vars)) node.style.setProperty(key,value);
            node.classList.toggle('reading',th.reading);
            node.style.setProperty('--reading-width',th.readingWidth + 'px');
            node.style.setProperty('--msg-size',th.fontSize + 'px');
            node.style.setProperty('--msg-lh',String(th.lineHeight));
            node.style.setProperty('--radius',th.radius + 'px');
            node.style.setProperty('--ava-radius',({circle:'50%',square:'6px',round:'12px'})[th.avaShape]);
            const classes = {
                ins:th.layout==='ins','tex-dots':th.texture==='dots','tex-lines':th.texture==='lines',
                'msg-serif':th.msgFont==='serif','msg-bubble':th.msgStyle==='bubble','msg-plain':th.msgStyle==='plain',
                'no-ava':!th.showAva,'no-time':!th.showTime,'no-status':!th.showStatus,'no-scene':!th.showScene
            };
            for (const [name,on] of Object.entries(classes)) node.classList.toggle(name,on);
            try { $('#userCss').textContent = app.regex.scopedCss(th.customCss,'#app'); }
            catch { $('#userCss').textContent = ''; }
        }
        ui.applyTheme = () => apply(current());

        function change(edit) {
            return save(s => {
                const next = normalize(s.theme);
                edit(next);
                s.theme = next;
            },{refresh:true}).catch(error => { ui.applyTheme(); throw error; });
        }

        actions.reading = async () => {
            ui.closeSheet();
            await change(t => { t.reading = !t.reading; });
        };

        function accent(th,hex) {
            const n = parseInt(hex.slice(1),16);
            const lum = (0.299*(n>>16) + 0.587*((n>>8)&255) + 0.114*(n&255))/255;
            th.vars['--accent'] = hex;
            th.vars['--accent-ink'] = lum > 0.72 ? '#17171a' : '#ffffff';
            th.themeId = 'custom';
        }

        panels.customize = () => {
            const t = current();
            const cards = themes.map(item => {
                const swatch = ['--bg','--soft','--accent','--ink'].map(key=>`<i style="background:${item.vars[key]}"></i>`).join('');
                return `<button data-action="theme" data-theme="${item.id}" class="theme-card${item.id===t.themeId?' on':''}">
                    <span class="sw">${swatch}</span><span class="tn">${item.name}</span><span class="td">${item.desc}</span></button>`;
            }).join('');
            const segment = (title,key) => `<div class="ctl"><div class="lab">${title}</div><div class="seg">
                ${choices[key].map(([value,name])=>`<button data-action="style" data-key="${key}" data-value="${value}"
                class="${t[key]===value?'on':''}">${name}</button>`).join('')}</div></div>`;
            const sliders = Object.entries(ranges).map(([key,[name,min,max,step]]) => `<div class="ctl">
                <div class="lab">${name}<span class="val" id="${key}Value">${t[key]}</span></div>
                <input type="range" min="${min}" max="${max}" step="${step}" data-control="${key}" value="${t[key]}" aria-label="${name}"></div>`);
            const flags = Object.entries(switches).map(([key,name])=>`<div class="toggle-row"><div class="tm"><b>${name}</b></div>
                ${ui.toggle(name,'data-control="' + key + '"',t[key])}</div>`);
            const swatches = accents.map(hex=>`<button data-action="accent" data-color="${hex}" aria-label="强调色 ${hex}"
                style="background:${hex}" class="${hex===t.vars['--accent']?'on':''}"></button>`);
            const picker = (name,key) => `<label class="color-pick"><input type="color" data-control="${key}" value="${t.vars[key]}" aria-label="${name}">${name}</label>`;
            return panel('主题','<div class="theme-grid">'+cards+'</div>') +
                panel('颜色与背景','<div class="swatches">'+swatches.join('')+picker('自选','--accent')+'</div>' +
                    picker('对白颜色','--q') + segment('背景纹理','texture')) +
                panel('排版','<div class="toggle-row"><div class="tm"><b>阅读模式</b></div>' +
                    ui.toggle('阅读模式','data-control="reading"',t.reading) + '</div>' + segment('消息样式','msgStyle')+segment('剧情字体','msgFont')+sliders.join('')+segment('头像形状','avaShape')) +
                panel('显示元素',flags.join('')) +
                panel('自定义 CSS',field('本档静态样式',`<textarea class="code-box" id="customCssBox" spellcheck="false">${esc(t.customCss)}</textarea>`) +
                    '<div class="btn-row">'+button('applyCss','应用 CSS','primary')+button('cssExample','示例')+button('clearCss','清除')+'</div>') +
                panel('主题码',field('保存与分享','<textarea class="code-box" id="themeCodeBox" spellcheck="false"></textarea>') +
                    '<div class="btn-row">'+button('exportTheme','复制我的主题码','primary')+button('importTheme','导入主题码')+button('resetTheme','恢复 INS 默认')+'</div>');
        };

        actions.theme = el => change(t => {
            const item = themes.find(row => row.id===el.dataset.theme);
            t.themeId = item.id;
            t.layout = item.id === 'ins' ? 'ins' : 'classic';
            t.vars = {...item.vars};
        });
        actions.accent = el => change(t => accent(t,el.dataset.color));
        actions.style = el => change(t => { t[el.dataset.key] = el.dataset.value; });
        actions.applyCss = () => {
            const text = $('#customCssBox').value.trim();
            app.regex.scopedCss(text,'#app');
            return change(t => { t.customCss = text; });
        };
        actions.cssExample = () => { $('#customCssBox').value = '.app .mes-text .q { letter-spacing: .02em; color: #957454; }'; };
        actions.clearCss = () => change(t => { t.customCss = ''; });
        actions.resetTheme = () => change(t => Object.assign(t,normalize()));
        actions.exportTheme = () => {
            const value = code(current());
            $('#themeCodeBox').value = value;
            return ui.copy(value);
        };
        actions.importTheme = () => {
            const next = parse($('#themeCodeBox').value.trim());
            return change(t => Object.assign(t,next));
        };

        function update(t,el) {
            const key = el.dataset.control;
            if (key === '--accent') accent(t,el.value);
            else if (key === '--q') t.vars[key] = el.value;
            else if (el.type === 'checkbox') t[key] = el.checked;
            else t[key] = Number(el.value);
        }
        root.addEventListener('input',({target})=>{
            if (!target.matches('[data-control]')) return;
            const theme = current();
            update(theme,target);
            if (target.type === 'range') $('#' + target.dataset.control + 'Value').textContent = target.value;
            apply(theme);
        });
        root.addEventListener('change',ui.guard(({target})=>{
            if (target.matches('[data-control]')) return change(t=>update(t,target));
        }));
    };
})();
