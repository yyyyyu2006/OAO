const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');

test('OAO release archive is newest first and loaded with its matching cache version', () => {
    const releases = vm.runInNewContext(source('js/modules/release_notes.js') + '\noaoReleases');
    assert.ok(releases.length);
    let previous = Infinity;
    for (const {version, date, groups} of releases) {
        assert.ok(Number.isSafeInteger(version) && version > 0 && version < previous);
        previous = version;
        assert.match(date, /^\d{4}-\d{2}-\d{2}$/);
        assert.ok(Object.keys(groups).length);
        for (const [name, items] of Object.entries(groups)) {
            assert.ok(name.trim() && items.length);
            for (const [title, description] of items) assert.ok(title.trim() && description.trim());
        }
    }
    const html = source('index.html');
    const asset = html.match(/src="js\/modules\/release_notes\.js\?v=(\d+)(?:-history\d+)?"/);
    assert.equal(Number(asset?.[1]), releases[0].version);
    const notes = asset.index;
    assert.ok(notes > 0 && notes < html.indexOf('src="js/modules/tutorial.js?'));
});

test('release dismissal survives full storage and never regresses a newer read receipt', () => {
    const session = new Map();
    const window = {
        get localStorage() { throw Error('unavailable'); },
        sessionStorage: {getItem: key => session.get(key), setItem: (key, val) => session.set(key, val)}
    };
    const load = () => vm.runInNewContext(source('js/modules/tutorial.js') +
        '\n({lastReadRelease, rememberRelease})', {window});
    load().rememberRelease(7);
    load().rememberRelease(5);
    assert.equal(load().lastReadRelease(), 7);
    window.sessionStorage = null;
    const page = load();
    page.rememberRelease(8);
    assert.equal(page.lastReadRelease(), 8);
});

test('historical highlights are dated, unnumbered and separate from new release prompts', () => {
    const {oaoHighlights, oaoReleases} = vm.runInNewContext(
        source('js/modules/release_notes.js') + '\n({oaoHighlights, oaoReleases})');
    let previous = oaoReleases.at(-1).date;
    const titles = new Set();
    for (const entry of oaoHighlights) {
        assert.equal(entry.version, undefined);
        assert.ok(entry.title.trim() && !titles.has(entry.title));
        titles.add(entry.title);
        assert.match(entry.date, /^\d{4}-\d{2}-\d{2}(?:～\d{2})?$/);
        const [start, endDay] = entry.date.split('～');
        const end = endDay ? start.slice(0, 8) + endDay : start;
        assert.ok(start <= end && end <= previous);
        previous = end;
        assert.ok(Object.keys(entry.groups).length);
        for (const items of Object.values(entry.groups)) {
            assert.ok(items.length);
            for (const [name, text] of items) assert.ok(name.trim() && text.trim());
        }
    }
    assert.ok(titles.has('线下剧情') && titles.has('酒馆互通'));
});
