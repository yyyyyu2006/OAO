'use strict';
// Package both branches without copying tests, credentials, backend code or outputs.
const fs = require('node:fs'), path = require('node:path');
const { parse } = require('parse5');
const { bundleStartupAssets, retainStartupAssets } = require('./pages/startup_assets.cjs');
const { stageStartup } = require('./pages/stage_startup.cjs');
const args = process.argv.slice(2);
function option(name) { const i = args.indexOf(name); if (i < 0 || !args[i + 1]) throw Error('Missing ' + name); return args[i + 1]; }
function copySite(source, destination) {
    fs.mkdirSync(destination, { recursive: true });
    for (const name of fs.readdirSync(source)) {
        if (!['assets', 'css', 'data', 'js'].includes(name) && !/\.(?:html|css)$/.test(name) && !['manifest.json', 'sw.js'].includes(name)) continue;
        fs.cpSync(path.join(source, name), path.join(destination, name), { recursive: true, dereference: false, filter: file => !fs.lstatSync(file).isSymbolicLink() });
    }
    fs.writeFileSync(path.join(destination, '.nojekyll'), '');
}
function walk(dir, visit) {
    for (const name of fs.readdirSync(dir)) { const file = path.join(dir, name); if (fs.statSync(file).isDirectory()) walk(file, visit); else visit(file); }
}
function configureOfflineShell(site, version) {
    const workerPath = path.join(site, 'sw.js');
    if (!fs.existsSync(workerPath)) return;
    const worker = fs.readFileSync(workerPath, 'utf8');
    const marker = 'const offlineRelease = null;';
    if (!worker.includes(marker)) return; // A previous branch may still ship the notification-only worker.

    const assets = new Set(['index.html', 'manifest.json', 'assets/home/default-avatar.jpg', 'assets/icons/otome.png']);
    for (const file of ['assets/home/default-friend.jpg', 'assets/home/default-photo.jpg', 'assets/icons/game-hub.png', 'assets/icons/oao-bunny.png', 'assets/music/app-icon.png?v=20261119-icon-small']) {
        if (fs.existsSync(path.join(site, file.split('?')[0]))) assets.add(file);
    }
    function collect(node) {
        const attrs = new Map(node.attrs?.map(({ name, value }) => [name, value]));
        const url = node.tagName === 'script' ? attrs.get('src') :
            node.tagName === 'link' && attrs.get('rel') === 'stylesheet' ? attrs.get('href') : null;
        if (url && /^(?:[\w-][\w.-]*\/)*[\w.-]+\.(?:js|css)(?:\?[^#]*)?$/.test(url)) assets.add(url);
        for (const child of node.childNodes || []) collect(child);
        if (node.content) collect(node.content); // Includes staged startup and the lazy Otome stylesheet.
    }
    collect(parse(fs.readFileSync(path.join(site, 'index.html'), 'utf8')));
    const main = fs.readFileSync(path.join(site, 'js/main.js'), 'utf8');
    const otomeScript = main.match(/loadLocalScript\('(js\/modules\/otome_app\.js(?:\?[^']*)?)'\)/)?.[1];
    if (!otomeScript) throw Error('Missing offline Otome script entry');
    assets.add(otomeScript);
    // Old preview branches keep their original worker and manifest format.
    const pinned = worker.includes('oao-apply-release') ? new Set() : null;
    if (pinned) {
        const entry = path.join(site, 'index.html');
        const html = fs.readFileSync(entry, 'utf8');
        fs.writeFileSync(entry, html.replace(/<head(?:\s[^>]*)?>/i, '$&\n<meta name="oao-release" content="' + version + '">'));
        // Only local, literal loader URLs. Never cache API traffic or user media.
        const collectLoader = source => {
            for (const [, url] of source.matchAll(/['"]((?:js|css)\/[\w./-]+\.(?:js|css)(?:\?v=[\w.-]+)?)['"]/g)) pinned.add(url);
        };
        collectLoader(main);
        if (main.includes('js/modules/offline_app.js')) {
            pinned.add('assets/icons/offline.svg');
            for (const file of ['offline_view.js', 'offline_regex.js']) {
                collectLoader(fs.readFileSync(path.join(site, 'js/modules', file), 'utf8'));
            }
        }
        collectLoader(fs.readFileSync(path.join(site, 'js/modules/cinema_mount.js'), 'utf8'));
        const cinema = 'js/modules/cinema/';
        for (const file of ['ui.js', 'media.js']) {
            const source = fs.readFileSync(path.join(site, cinema, file), 'utf8');
            for (const [, url] of source.matchAll(/['"](\.\/[\w-]+\.(?:js|html)(?:\?v=[\w.-]+)?|\.\.\/\.\.\/\.\.\/css\/modules\/cinema\.css\?v=[\w.-]+)['"]/g)) {
                pinned.add(path.posix.normalize(cinema + url));
            }
        }
        for (const url of assets) if (/^css\/modules\/(?:otome_app|reader|gomoku|minesweeper|couple_space)\.css\b/.test(url)) pinned.add(url);
        for (const url of pinned) assets.add(url);
    }
    for (const asset of assets) {
        if (!fs.existsSync(path.join(site, asset.split('?')[0]))) throw Error('Missing offline asset: ' + asset);
    }
    const release = JSON.stringify({ version, assets: [...assets], ...(pinned && { pinned: [...pinned] }) });
    fs.writeFileSync(workerPath, worker.replace(marker, () => 'const offlineRelease = ' + release + ';'));
}
async function build() {
    const main = path.resolve(option('--main')), test = path.resolve(option('--test')), out = path.resolve(option('--out'));
    const mainSha = option('--main-sha'), testSha = option('--test-sha');
    for (const sha of [mainSha, testSha]) if (!/^[a-f0-9]{40}$/.test(sha)) throw Error('Invalid commit SHA');
    if (fs.existsSync(out)) throw Error('Output directory must not exist: ' + out);
    for (const source of [main, test]) if (!fs.existsSync(path.join(source, 'index.html'))) throw Error('Missing site index: ' + source);
    copySite(main, out); const preview = path.join(out, 'test'); copySite(test, preview);
    const htmlPath = path.join(preview, 'index.html');
    let html = fs.readFileSync(htmlPath, 'utf8');
    if (!/<head(?:\s[^>]*)?>/i.test(html)) throw Error('Test index has no head');
    html = html.replace(/(<head(?:\s[^>]*)?>)/i, '$1\n<script src="js/test_storage.js"></script>');
    html = html.replace(/<title>[\s\S]*?<\/title>/i, '<title>OωO 测试版</title>');
    html = html.replace(/(<meta\s+name="apple-mobile-web-app-title"\s+content=")[^"]*"/i, '$1OωO 测试版"');
    fs.writeFileSync(htmlPath, html);
    fs.copyFileSync(path.join(__dirname, 'pages/test_storage.js'), path.join(preview, 'js/test_storage.js'));
    const databases = ['章鱼喷墨机DB_ee', 'uvu-music-local', 'uvu-vector-index-v1', 'uvu-minimax-audio-v1', 'OAO_CINEMA'];
    walk(path.join(preview, 'js'), file => {
        if (!file.endsWith('.js')) return;
        const text = fs.readFileSync(file, 'utf8'); let next = text;
        for (const match of text.matchAll(/(?:new\s+Dexie|indexedDB\.open)\(\s*(['"])([^'"]+)\1/g)) {
            if (!databases.includes(match[2])) throw Error('Unrecognized test database: ' + match[2]);
        }
        for (const name of databases) for (const quote of ["'", '"']) next = next.split(quote + name + quote).join(quote + 'uvu-test:' + name + quote);
        if (next !== text) fs.writeFileSync(file, next);
    });
    const manifestPath = path.join(preview, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    Object.assign(manifest, { name: 'OωO 测试版', short_name: 'OωO Test', start_url: '.', scope: '.', id: './' });
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
    const now = Date.now(), builtAt = new Date(now).toISOString();
    const previous = args.includes('--previous-site') ? new URL(option('--previous-site')) : null;
    if (previous && !previous.pathname.endsWith('/')) throw Error('Previous site URL must end in /');
    await Promise.all([
        [main, out, 'main', mainSha, previous],
        [test, preview, 'test', testSha, previous && new URL('test/', previous)]
    ].map(async ([source, site, branch, commit, previousUrl]) => {
        const enabled = fs.existsSync(path.join(source, 'tools/pages/startup-bundles.enabled'));
        const staged = branch === 'main' && fs.existsSync(path.join(source, 'tools/pages/staged-startup.enabled'));
        const active = staged ? stageStartup(site, enabled) : enabled ? bundleStartupAssets(site) : [];
        if (branch === 'main' && !staged) {
            fs.copyFileSync(path.join(site, 'index.html'), path.join(site, 'startup-recovery.html'));
        }
        const startupAssets = await retainStartupAssets(site, branch, active, previousUrl, now);
        configureOfflineShell(site, `${mainSha}:${commit}`);
        fs.writeFileSync(path.join(site, 'deployment.json'), JSON.stringify({ branch, commit, builtAt, startupAssets }, null, 2) + '\n');
    }));
    console.log('Pages bundle ready: main at /, test at /test/');
}
build().catch(error => { console.error(error.message); process.exitCode = 1; });
