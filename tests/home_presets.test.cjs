const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../js/modules/home_presets.js'), 'utf8');
const homeUi = fs.readFileSync(path.join(__dirname, '../js/ui.js'), 'utf8');
const gridConstants = homeUi.match(/^const HOME_GRID_(?:COLUMNS|ROWS) = \d+;/gm).join('\n');
const gridCells = homeUi.slice(homeUi.indexOf('function homeOccupiedCells('), homeUi.indexOf('function planHomeDrop('));
const image = 'data:image/png;base64,aGVsbG8=';
const plain = value => JSON.parse(JSON.stringify(value));

function fixture() {
    const template = { id: 'my-clock', name: '时钟', size: '2x2',
        html: '<div id="{{id}}">{{caption}}</div>', css: '#{{id}} { color: pink; }',
        js: '', defaultVars: { caption: '你好', image } };
    const db = {
        wallpaper: image, homeScreenMode: 'day', customIcons: { 'chat-list-screen': image },
        homeSignature: '我的桌面', insWidgetSettings: { avatar1: image, bubble1: '你好' },
        homeWidgetSettings: { centralCircleImage: image, topLeft: { emoji: '🌸', text: '早安' } },
        homeLayoutPages: [['app-customize', 'custom-widget-1'], ['app-chat']],
        addedWidgets: [{ id: 'custom-widget-1', templateId: 'my-clock', vars: { caption: '我的文字', image } }],
        widgetTemplates: [template, { ...template, id: 'unused', name: '不分享的组件' }],
        fontUrl: '', fontSizeScale: 1.1, globalCss: '#home-screen { color: pink; }',
        characters: [{ id: 'private-person', history: ['private-history'] }],
        apiSettings: { key: 'SECRET_API_KEY', url: 'https://api.example.com' },
        memoryApiSettings: { key: 'SECRET_MEMORY_API_KEY', url: 'https://private-memory.example.com' },
        apiPresets: [{ key: 'SECRET_PRESET_KEY' }], fontPresets: []
    };
    const nodes = new Map();
    const persisted = new Map();
    let failing = false;
    const context = vm.createContext({
        window: {}, db, appVersion: 'test', console,
        defaultIcons: { 'chat-list-screen': {}, 'customize-screen': {} },
        defaultWidgetSettings: { topLeft: { emoji: '', text: '' }, topRight: { emoji: '', text: '' },
            bottomLeft: { emoji: '', text: '' }, bottomRight: { emoji: '', text: '' } },
        dexieDB: {
            globalSettings: { delete: async key => { if (failing) throw new Error('disk full'); persisted.delete(key); }, put: async ({ key, value }) => {
                if (failing) throw new Error('disk full');
                persisted.set(key, plain(value));
            } },
            customFonts: { get: async () => ({ file: { dataURL: 'data:font/woff2;base64,Zm9udA==' } }) },
            transaction: async (mode, table, callback) => {
                const old = new Map(persisted);
                try { await callback(); } catch (error) {
                    persisted.clear(); old.forEach((value, key) => persisted.set(key, value)); throw error;
                }
            }
        },
        FileReader: class { readAsDataURL(file) { this.result = file.dataURL; this.onload(); } },
        document: { getElementById: id => nodes.get(id), createElement: () => ({ style: {} }),
            head: { appendChild: node => nodes.set(node.id, node) } },
        applyGlobalFont() {}, applyFontSize() {}, applyGlobalCss() {},
        setupHomeScreen() {}, renderCustomizeForm() {}
    });
    vm.runInContext(gridConstants + '\n' + gridCells + source, context);
    return { db, api: context.window.HomePresets, persisted, context,
        setFailing: value => { failing = value; } };
}

test('export includes visible layout, images, variables and templates; excludes private data and unused templates', async () => {
    const { db, api } = fixture();
    db.widgetTemplates[0].apiKey = 'SECRET_TEMPLATE_METADATA';
    const preset = plain(await api.createPreset('奶油桌面', true));
    assert.equal(preset.name, '奶油桌面');
    assert.equal(preset.settings.wallpaper, image);
    assert.equal(preset.settings.addedWidgets[0].vars.image, image);
    assert.deepEqual(preset.settings.homeLayoutPages, db.homeLayoutPages);
    assert.equal(preset.settings.widgetTemplates.length, 1);
    assert.equal(preset.settings.appearance.fontSizeScale, 1.1);
    const json = JSON.stringify(preset);
    for (const secret of ['SECRET_', 'private-memory.example.com', 'memoryApiSettings', 'private-person', 'private-history', 'unused', 'apiSettings']) assert.equal(json.includes(secret), false);
});
test('preset resource summary exposes dependencies without loading external files and can undo an import', async () => {
    const f=fixture(),before=JSON.stringify(f.db.homeLayoutPages),preset=await f.api.createPreset('next',true);
    preset.settings.wallpaper='https://cdn.example/image.png?token=private';preset.settings.appearance.globalCss='@import url(https://font.example/style.css);';
    const summary=f.api.inspectResources(preset);assert.ok(summary.resources.some(x=>x.includes('cdn.example')));assert.equal(JSON.stringify(summary).includes('token=private'),false);
    await f.api.applyPreset(preset);assert.equal(f.api.canUndo(),true);await f.api.undoPreset();assert.equal(JSON.stringify(f.db.homeLayoutPages),before);assert.equal(f.db.wallpaper,image);assert.equal(f.api.canUndo(),false);
});

test('home presets round-trip the derivative music entry without allowing unknown app identifiers', async () => {
    const f = fixture(); f.db.homeLayoutPages[0].push('app-uvu-music', 'app-minesweeper');
    const preset = await f.api.createPreset('music home', false);
    assert.ok(preset.settings.homeLayoutPages[0].includes('app-uvu-music'));
    assert.ok(preset.settings.homeLayoutPages[0].includes('app-minesweeper'));
    await f.api.applyPreset(preset); await f.api.undoPreset();
    const invalid = plain(preset); invalid.settings.homeLayoutPages[0].push('app-unregistered');
    assert.throws(() => f.api.validate(invalid), /无法识别/);
});
test('home presets preserve fixed icon cells and reject cells outside the page grid', async () => {
    const f = fixture();
    f.db.homeLayoutSlots = { 'app-customize': 2, 'custom-widget-1': 0, 'app-chat': 8 };
    const preset = plain(await f.api.createPreset('fixed cells', false));
    assert.deepEqual(preset.settings.homeLayoutSlots, f.db.homeLayoutSlots);
    await f.api.applyPreset(preset);
    assert.deepEqual(plain(f.db.homeLayoutSlots), preset.settings.homeLayoutSlots);
    const invalid = plain(preset); invalid.settings.homeLayoutSlots['app-chat'] = 24;
    assert.throws(() => f.api.validate(invalid), /主页格位无效/);
});
test('preset undo persistence failure keeps imported settings available for retry', async () => {
    const f=fixture(),preset=await f.api.createPreset('next',true);preset.settings.homeSignature='new';await f.api.applyPreset(preset);f.setFailing(true);
    await assert.rejects(f.api.undoPreset(),/disk full/);assert.equal(f.db.homeSignature,'new');assert.equal(f.api.canUndo(),true);
});
test('preset undo permits home renderer normalization immediately after import', async () => {
    const f=fixture(),before=JSON.stringify(f.db.homeLayoutPages),preset=await f.api.createPreset('next',false);
    let renders=0;f.context.setupHomeScreen=()=>{if(renders++===0)f.db.homeLayoutPages[0].push('app-api');};
    await f.api.applyPreset(preset);await f.api.undoPreset();
    assert.equal(JSON.stringify(f.db.homeLayoutPages),before);
});

test('export can omit font, size and global CSS', async () => {
    const { api } = fixture();
    const preset = await api.createPreset('', false);
    assert.equal(preset.name, '我的主页');
    assert.equal(Object.hasOwn(preset.settings, 'appearance'), false);
});

test('active locally uploaded font is embedded so another user can use it', async () => {
    const { db, api } = fixture();
    db.fontUrl = 'CustomFont_123';
    db.fontPresets = [{ id: 'font_123', fontFamily: db.fontUrl, isCustom: true }];
    const preset = await api.createPreset('本地字体', true);
    assert.equal(preset.settings.appearance.fontUrl, 'data:font/woff2;base64,Zm9udA==');
    assert.equal(JSON.stringify(preset).includes('fontPresets'), false);
});

test('missing local font fails export instead of creating a broken shared font', async () => {
    const { db, api } = fixture();
    db.fontUrl = 'CustomFont_missing';
    await assert.rejects(api.createPreset('字体', true), /字体文件缺失/);
});

for (const stage of ['font lookup', 'font reader']) {
    for (const replaceDatabase of [false, true]) {
        test(`export snapshots all settings before ${stage}; replace database: ${replaceDatabase}`, async () => {
            const f = fixture();
            f.db.fontUrl = 'CustomFont_original';
            f.db.fontPresets = [{ id: 'original-font', fontFamily: f.db.fontUrl, isCustom: true }];
            const before = plain(f.db);
            let release, started;
            const ready = new Promise(resolve => { started = resolve; });
            const gate = new Promise(resolve => { release = resolve; });
            const requested = [];
            const file = { dataURL: 'data:font/woff2;base64,Zm9udA==' };
            f.context.dexieDB.customFonts.get = async id => {
                requested.push(id);
                if (stage === 'font lookup') { started(); await gate; }
                return { file };
            };
            if (stage === 'font reader') f.context.FileReader = class {
                readAsDataURL(value) {
                    started();
                    gate.then(() => { this.result = value.dataURL; this.onload(); });
                }
            };
            const pending = f.api.createPreset('snapshot', true);
            await ready;
            // Mutate nested objects as well as scalars while font I/O is pending.
            f.db.homeSignature = 'changed';
            f.db.homeLayoutPages[0].reverse();
            f.db.addedWidgets[0].vars.caption = 'changed instance';
            f.db.widgetTemplates[0].defaultVars.caption = 'changed default';
            f.db.widgetTemplates[0].html = '<div>changed template</div>';
            f.db.fontSizeScale = 1.4;
            f.db.globalCss = '/* changed CSS */';
            f.db.fontUrl = 'https://example.com/new.woff2';
            f.db.fontPresets[0].id = 'changed-font';
            if (replaceDatabase) f.context.db = { ...plain(f.db), fontSizeScale: 0.8, globalCss: '/* restored */' };
            const after = plain(f.context.db);
            release();
            const preset = plain(await pending);
            assert.equal(preset.settings.homeSignature, before.homeSignature);
            assert.deepEqual(preset.settings.homeLayoutPages, before.homeLayoutPages);
            assert.deepEqual(preset.settings.addedWidgets, before.addedWidgets);
            assert.equal(preset.settings.widgetTemplates[0].html, before.widgetTemplates[0].html);
            assert.deepEqual(preset.settings.widgetTemplates[0].defaultVars, before.widgetTemplates[0].defaultVars);
            assert.deepEqual(preset.settings.appearance, { fontUrl: file.dataURL, fontSizeScale: before.fontSizeScale, globalCss: before.globalCss });
            assert.deepEqual(requested, ['original-font']);
            assert.deepEqual(plain(f.context.db), after, 'export must not restore or overwrite live settings');
            assert.deepEqual(plain(f.api.validate(JSON.parse(JSON.stringify(preset)))).settings, preset.settings);
            assert.equal(JSON.stringify(preset).includes('SECRET_'), false);
        });
    }
}

test('omitting appearance skips local font access; font read failure still rejects', async () => {
    const f = fixture();
    f.db.fontUrl = 'CustomFont_original';
    f.db.fontPresets = [{ id: 'font', fontFamily: f.db.fontUrl, isCustom: true }];
    f.context.dexieDB.customFonts.get = async () => { throw new Error('font access failed'); };
    assert.equal(Object.hasOwn((await f.api.createPreset('home only', false)).settings, 'appearance'), false);
    await assert.rejects(f.api.createPreset('font', true), /font access failed/);
    f.context.dexieDB.customFonts.get = async () => ({ file: {} });
    f.context.FileReader = class { readAsDataURL() { this.onerror(); } };
    await assert.rejects(f.api.createPreset('font', true), /读取本地字体失败/);
});

test('import applies home settings and keeps recipient chats, credentials and template library', async () => {
    const sender = fixture();
    const preset = await sender.api.createPreset('分享', true);
    const recipient = fixture();
    recipient.db.wallpaper = 'https://example.com/old.png';
    const originalCharacters = recipient.db.characters;
    const originalApi = recipient.db.apiSettings;
    preset.settings.apiSettings = { key: 'ATTACKER_KEY' };
    preset.settings.characters = [];
    await recipient.api.applyPreset(preset);
    assert.equal(recipient.db.wallpaper, image);
    assert.equal(recipient.db.characters, originalCharacters);
    assert.equal(recipient.db.apiSettings, originalApi);
    assert.equal(recipient.db.widgetTemplates.some(item => item.id === 'unused'), true);
    assert.equal(recipient.persisted.has('apiSettings'), false);
    assert.equal(recipient.persisted.has('characters'), false);
    assert.deepEqual(recipient.persisted.get('homeLayoutPages'), plain(preset.settings.homeLayoutPages));
});

test('conflicting template ID is remapped without overwriting recipient template', async () => {
    const { api, db } = fixture();
    const preset = await api.createPreset('冲突', false);
    preset.settings.widgetTemplates[0].css = '#my-clock { color: blue; }';
    await api.applyPreset(preset);
    assert.equal(db.widgetTemplates.find(item => item.id === 'my-clock').css, '#{{id}} { color: pink; }');
    const imported = db.widgetTemplates.find(item => item.id === db.addedWidgets[0].templateId);
    assert.notEqual(imported.id, 'my-clock');
    assert.equal(imported.css, `#${imported.id} { color: blue; }`);
});

test('without appearance, recipient font and CSS remain unchanged', async () => {
    const { api, db } = fixture();
    const preset = await api.createPreset('仅桌面', false);
    db.fontUrl = 'https://example.com/private-font.woff2';
    db.globalCss = '.my-css { color: red; }';
    await api.applyPreset(preset);
    assert.equal(db.fontUrl, 'https://example.com/private-font.woff2');
    assert.equal(db.globalCss, '.my-css { color: red; }');
});

test('importing a conflicting preset repeatedly reuses its imported template', async () => {
    const { api, db } = fixture();
    const preset = await api.createPreset('重复导入', false);
    preset.settings.widgetTemplates[0].css = '#my-clock { color: blue; }';
    await api.applyPreset(preset);
    const firstTemplateId = db.addedWidgets[0].templateId;
    const count = db.widgetTemplates.length;
    await api.applyPreset(preset);
    assert.equal(db.widgetTemplates.length, count);
    assert.equal(db.addedWidgets[0].templateId, firstTemplateId);
});

test('template remapping cannot take the ID of another incoming template', async () => {
    const { api, db } = fixture();
    const preset = await api.createPreset('多个冲突', false);
    preset.settings.widgetTemplates[0].css = '#my-clock { color: blue; }';
    preset.settings.widgetTemplates.push({ ...preset.settings.widgetTemplates[0], id: 'imported-my-clock-1', name: '第二个模板' });
    await api.applyPreset(preset);
    assert.equal(db.addedWidgets[0].templateId, 'imported-my-clock-2');
    assert.equal(db.widgetTemplates.find(item => item.id === 'imported-my-clock-1').name, '第二个模板');
});

test('database failure leaves original in-memory home and saved settings intact', async () => {
    const { api, db, setFailing, persisted } = fixture();
    const preset = await api.createPreset('失败', true);
    preset.settings.wallpaper = 'https://example.com/new.png';
    const before = plain(db);
    setFailing(true);
    await assert.rejects(api.applyPreset(preset), /disk full/);
    assert.deepEqual(plain(db), before);
    assert.equal(persisted.size, 0);
});

test('reject unrelated JSON and unknown schema versions', async () => {
    const { api } = fixture();
    assert.throws(() => api.validate({}), /主页预设/);
    const preset = await api.createPreset('版本', false);
    preset.version = 2;
    assert.throws(() => api.validate(preset), /版本/);
});

test('reject prototype pollution keys', async () => {
    const { api } = fixture();
    const preset = plain(await api.createPreset('安全', false));
    preset.settings.customIcons = JSON.parse('{"__proto__":{"polluted":true}}');
    assert.throws(() => api.validate(preset), /不支持的数据字段/);
    assert.equal({}.polluted, undefined);
});

test('reject missing templates, duplicate layout positions and unsupported sizes before changing data', async () => {
    const { api, db } = fixture();
    const preset = plain(await api.createPreset('校验', false));
    const before = plain(db);
    const missing = plain(preset); missing.settings.widgetTemplates = [];
    await assert.rejects(api.applyPreset(missing), /缺少小组件模板/);
    const repeated = plain(preset); repeated.settings.homeLayoutPages[0].push('custom-widget-1');
    await assert.rejects(api.applyPreset(repeated), /重复放置/);
    const invalidSize = plain(preset); invalidSize.settings.widgetTemplates[0].size = '100x100';
    await assert.rejects(api.applyPreset(invalidSize), /尺寸/);
    assert.deepEqual(plain(db), before);
});

test('reject script URLs, HTML attribute injection and temporary resource links', async () => {
    const { api } = fixture();
    const preset = plain(await api.createPreset('资源', false));
    for (const url of ['javascript:alert(1)', 'blob:unshareable', 'https://example.com/" onerror="alert(1)']) {
        preset.settings.customIcons['chat-list-screen'] = url;
        assert.throws(() => api.validate(preset), /HTTP/);
    }
});

 test('raw widget HTML including encoded srcdoc and substituted variables always requires import trust',async()=>{const f=fixture(),p=await f.api.createPreset('raw',false);p.settings.widgetTemplates[0].html='<iframe srcdoc="&lt;script&gt;window.fixture=1&lt;/script&gt;"></iframe>';assert.equal(f.api.inspectResources(p).requiresTrust,true);await assert.rejects(f.api.applyPreset(p,{requireTrust:true}),/信任/);await f.api.applyPreset(p,{requireTrust:true,trusted:true});p.settings.widgetTemplates[0].html='{{caption}}';p.settings.addedWidgets[0].vars.caption='<img src=x onerror="window.fixture=1">';assert.equal(f.api.inspectResources(p).requiresTrust,true);});
 test('queued home apply cannot write into a replacement database',async()=>{const f=fixture(),p=await f.api.createPreset('queued',false);let flush;f.context.runDataPersistence=job=>new Promise((resolve,reject)=>{flush=()=>Promise.resolve().then(job).then(resolve,reject);});const pending=f.api.applyPreset(p);f.context.db={...f.db,homeSignature:'restored'};await flush();await assert.rejects(pending,/变化|恢复/);assert.equal(f.context.db.homeSignature,'restored');assert.equal(f.persisted.size,0);});

test('in-place backup restore and queued undo do not replay old home snapshots',async()=>{for(const operation of ['apply','undo']){const f=fixture(),p=await f.api.createPreset('queued',false);if(operation==='undo')await f.api.applyPreset(p);let flush;f.context.runDataPersistence=job=>new Promise((resolve,reject)=>{flush=()=>Promise.resolve().then(job).then(resolve,reject);});const pending=operation==='apply'?f.api.applyPreset(p):f.api.undoPreset();f.db.homeSignature='restored concurrently';const count=f.persisted.size;await flush();await assert.rejects(pending,/变化|恢复|后续/);assert.equal(f.db.homeSignature,'restored concurrently');assert.equal(f.persisted.size,count);}});

test('overlapping icons and widget cells fail before saving while the same cell on a different page is valid', async () => {
    const f = fixture(), preset = plain(await f.api.createPreset('slots', false));
    preset.settings.homeLayoutSlots = { 'app-customize': 1, 'custom-widget-1': 0, 'app-chat': 1 };
    assert.throws(() => f.api.validate(preset), /重叠.*app-customize.*custom-widget-1/);
    assert.equal(f.persisted.size, 0);
    preset.settings.homeLayoutSlots['app-customize'] = 2;
    assert.doesNotThrow(() => f.api.validate(preset));
    preset.settings.homeLayoutSlots['custom-widget-1'] = 3;
    assert.throws(() => f.api.validate(preset), /超出页面/);
});

test('custom 3x2 widget exports and imports with its actual footprint', async () => {
    const f = fixture();
    f.db.widgetTemplates[0].size = '3x2';
    f.db.homeLayoutSlots = { 'app-customize': 2, 'custom-widget-1': 0, 'app-chat': 0 };
    const preset = plain(await f.api.createPreset('3x2 fixture', false));
    assert.equal(preset.settings.widgetTemplates[0].size, '3x2');
    await f.api.applyPreset(preset);
    assert.equal(f.db.widgetTemplates.find(template => template.id === 'my-clock').size, '3x2');
});

for (const wallpaper of [image, '']) test('undo restores the wallpaper preview including the empty case ' + Boolean(wallpaper), async () => {
    const f = fixture(), preview = { style: {} };
    f.db.wallpaper = wallpaper;
    const lookup = f.context.document.getElementById;
    f.context.document.getElementById = id => id === 'wallpaper-preview' ? preview : lookup(id);
    const preset = plain(await f.api.createPreset('wallpaper', false));
    preset.settings.wallpaper = 'data:image/png;base64,YQ==';
    await f.api.applyPreset(preset);
    assert.match(preview.style.backgroundImage, /YQ==/);
    await f.api.undoPreset();
    assert.equal(preview.style.backgroundImage, wallpaper ? 'url(' + JSON.stringify(wallpaper) + ')' : '');
});
