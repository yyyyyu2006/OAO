'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { spawnSync } = require('node:child_process');
const { execFile } = require('node:child_process');
const { createServer } = require('node:http');
const { promisify } = require('node:util');
const { retainStartupAssets } = require('../tools/pages/startup_assets.cjs');
const root = path.resolve(__dirname, '..');
test('Pages bundle keeps main unchanged, publishes test separately and excludes source-only files', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uvu-pages-'));
    try {
        for (const branch of ['main', 'test']) {
            const source = path.join(dir, branch); fs.mkdirSync(path.join(source, 'js/modules'), { recursive: true });
            fs.writeFileSync(path.join(source, 'index.html'), '<!doctype html><html><head><meta charset="UTF-8"><title>Fixture</title></head><body>' + branch + '</body></html>');
            fs.writeFileSync(path.join(source, 'js/db.js'), "const db=new Dexie('章鱼喷墨机DB_ee');");
            fs.writeFileSync(path.join(source, 'js/modules/music_core.js'), "indexedDB.open('uvu-music-local',1);");
            fs.writeFileSync(path.join(source, 'sw.js'), '// fixture service worker');
            fs.writeFileSync(path.join(source, 'manifest.json'), '{"name":"OAO","short_name":"OAO","start_url":".","scope":"."}');
            for (const folder of ['outputs', 'services', 'tests', '.git']) { fs.mkdirSync(path.join(source, folder)); fs.writeFileSync(path.join(source, folder, 'private.txt'), 'must not be public'); }
        }
        const out = path.join(dir, 'public'), result = spawnSync(process.execPath, [path.join(root, 'tools/build_pages.cjs'), '--main', path.join(dir, 'main'), '--test', path.join(dir, 'test'), '--out', out, '--main-sha', 'a'.repeat(40), '--test-sha', 'b'.repeat(40)], { encoding: 'utf8' });
        assert.equal(result.status, 0, result.stdout + result.stderr);
        assert.equal(fs.readFileSync(path.join(out, 'index.html'), 'utf8'), fs.readFileSync(path.join(dir, 'main/index.html'), 'utf8'));
        assert.equal(fs.readFileSync(path.join(out, 'js/db.js'), 'utf8'), "const db=new Dexie('章鱼喷墨机DB_ee');");
        const html = fs.readFileSync(path.join(out, 'test/index.html'), 'utf8');
        assert.ok(html.indexOf('test_storage.js') < html.indexOf('<title>')); assert.match(html, /OAO 测试版/);
        assert.match(fs.readFileSync(path.join(out, 'test/js/db.js'), 'utf8'), /uvu-test:章鱼喷墨机DB_ee/);
        assert.match(fs.readFileSync(path.join(out, 'test/js/modules/music_core.js'), 'utf8'), /uvu-test:uvu-music-local/);
        assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'test/manifest.json'))).name, 'OAO 测试版');
        for (const folder of ['outputs', 'services', 'tests', '.git']) for (const base of [out, path.join(out, 'test')]) assert.equal(fs.existsSync(path.join(base, folder)), false, folder);
        assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'deployment.json'))).commit, 'a'.repeat(40));
        assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'test/deployment.json'))).commit, 'b'.repeat(40));
        assert.ok(fs.existsSync(path.join(out, '.nojekyll'))); assert.ok(fs.existsSync(path.join(out, 'test/js/test_storage.js')));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Pages groups eligible neighbors after test storage isolation, and keeps old resources through rollback', async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uvu-pages-startup-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const main = path.join(dir, 'main');
    const preview = path.join(dir, 'test');
    const first = 'body { color: red; }';
    const second = 'body { color: blue; }';
    const legacy = Buffer.from('\uFEFFbody { opacity: 1; }', 'utf16le');
    for (const source of [main, preview]) {
        fs.mkdirSync(path.join(source, 'js/modules'), { recursive: true });
        fs.writeFileSync(path.join(source, 'index.html'), [
            '<html><head><title>OAO</title>',
            '<link rel="stylesheet" href="first.css">',
            '<link rel="stylesheet" href="second.css">',
            '<link rel="stylesheet" href="legacy.css">',
            '<link rel="stylesheet" href="third.css" media="print">',
            '</head><body>',
            '<!--', '<script src="js/modules/nonexistent.js"></script>', '-->',
            '<script src="js/modules/first.js"></script>',
            '<script src="js/modules/second.js"></script>',
            '<script src="js/modules/current.js"></script>',
            '<script src="js/modules/global.js"></script>',
            '</body></html>'
        ].join('\n'));
        fs.writeFileSync(path.join(source, 'first.css'), first);
        fs.writeFileSync(path.join(source, 'second.css'), second);
        fs.writeFileSync(path.join(source, 'legacy.css'), legacy);
        fs.writeFileSync(path.join(source, 'third.css'), second);
        fs.writeFileSync(path.join(source, 'js/modules/first.js'), "(() => new Dexie('章鱼喷墨机DB_ee'))();");
        fs.writeFileSync(path.join(source, 'js/modules/second.js'), '(() => { window.second = true; })();');
        fs.writeFileSync(path.join(source, 'js/modules/current.js'), '(() => document.currentScript)();');
        fs.writeFileSync(path.join(source, 'js/modules/global.js'), 'const firstGlobal = true;');
        fs.writeFileSync(path.join(source, 'manifest.json'), '{}');
    }
    const marker = path.join(preview, 'tools/pages/startup-bundles.enabled');
    fs.mkdirSync(path.dirname(marker), { recursive: true });
    fs.writeFileSync(marker, '');
    let live;
    const server = createServer((request, response) => {
        const file = new URL(request.url, 'http://localhost').pathname.slice('/OAO/'.length);
        const bytes = live && fs.existsSync(path.join(live, file)) && fs.readFileSync(path.join(live, file));
        response.writeHead(bytes ? 200 : 404).end(bytes || '');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const url = 'http://127.0.0.1:' + server.address().port + '/OAO/';
    const build = async name => {
        const out = path.join(dir, name);
        await promisify(execFile)(process.execPath, [path.join(root, 'tools/build_pages.cjs'),
            '--main', main, '--test', preview, '--out', out, '--main-sha', 'a'.repeat(40),
            '--test-sha', 'b'.repeat(40), ...(live ? ['--previous-site', url] : [])]);
        return out;
    };
    const metadata = (site, subsite = 'test') => JSON.parse(fs.readFileSync(path.join(site, subsite, 'deployment.json'))).startupAssets;
    live = await build('first');
    assert.deepEqual(metadata(live, ''), {});
    const original = live;
    const assets = metadata(live);
    const css = Object.keys(assets).find(file => file.endsWith('.css'));
    const js = Object.keys(assets).find(file => file.endsWith('.js'));
    assert.deepEqual(Object.values(assets), [null, null]);
    const html = fs.readFileSync(path.join(live, 'test/index.html'), 'utf8');
    assert.ok(html.indexOf(css) < html.indexOf('legacy.css'));
    assert.match(html, /third\.css" media="print"/);
    assert.ok(html.indexOf(js) < html.indexOf('current.js'));
    assert.match(html, /global\.js/);
    assert.deepEqual(fs.readFileSync(path.join(live, 'test/legacy.css')), legacy);
    const styles = fs.readFileSync(path.join(live, 'test', css), 'utf8');
    assert.ok(styles.includes(first) && styles.indexOf(first) < styles.indexOf(second));
    assert.match(fs.readFileSync(path.join(live, 'test', js), 'utf8'), /uvu-test:章鱼喷墨机DB_ee/);
    assert.ok(fs.existsSync(path.join(live, 'test/js/modules/first.js')));

    fs.appendFileSync(path.join(preview, 'js/modules/second.js'), '\n// changed');
    live = await build('update');
    const updated = metadata(live);
    const newJs = Object.keys(updated).find(file => file.endsWith('.js') && file !== js);
    assert.equal(updated[newJs], null);
    assert.equal(updated[css], null);
    assert.ok(updated[js] > Date.now());
    assert.deepEqual(fs.readFileSync(path.join(live, 'test', js)), fs.readFileSync(path.join(original, 'test', js)));

    fs.unlinkSync(marker);
    const rolledBack = await build('rollback');
    assert.doesNotMatch(fs.readFileSync(path.join(rolledBack, 'test/index.html'), 'utf8'), /uvu-startup-/);
    const retired = metadata(rolledBack);
    assert.equal(retired[js], updated[js]);
    for (const file of [css, js, newJs]) {
        assert.ok(retired[file] > Date.now());
        assert.ok(fs.existsSync(path.join(rolledBack, 'test', file)));
    }
    live = rolledBack;
    assert.deepEqual(await retainStartupAssets(preview, 'test', [], new URL('test/', url), Date.now() + 86_400_000), {});
    fs.appendFileSync(path.join(live, 'test', newJs), '\n// corrupted');
    await assert.rejects(retainStartupAssets(preview, 'test', [], new URL('test/', url), Date.now()), /hash mismatch/);
});
