const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');

const source = fs.readFileSync(path.join(__dirname, '../js/utils.js'), 'utf8');

function load(search) {
    const marks = [];
    const measures = [];
    let clock = 0;
    const performance = {
        now: () => ++clock,
        mark: name => marks.push(name),
        measure: name => measures.push(name),
        getEntriesByType: () => []
    };
    const window = {
        location: { search },
        performance,
        console: { table() {}, info() {} },
        addEventListener() {}
    };
    const document = { addEventListener() {}, getElementById() { return null; } };
    const context = vm.createContext({
        window,
        globalThis: window,
        URLSearchParams,
        URL,
        performance,
        PerformanceObserver: undefined,
        console: window.console,
        document
    });
    vm.runInContext(source, context);
    return { diagnostics: window.UvUStartupDiagnostics, marks, measures };
}

test('startup diagnostics stays silent and does no work by default', () => {
    const { diagnostics, marks, measures } = load('');
    assert.equal(diagnostics.enabled, false);
    assert.equal(diagnostics.measure('phase', () => 7), 7);
    assert.equal(diagnostics.phases.length, 0);
    assert.equal(marks.length, 0);
    assert.equal(measures.length, 0);
});

test('startup diagnostics records local phases only when explicitly enabled', () => {
    const { diagnostics, marks, measures } = load('?uvu-startup-diagnostics=1');
    assert.equal(diagnostics.enabled, true);
    assert.equal(diagnostics.measure('phase', () => 7), 7);
    const report = diagnostics.report('test');
    assert.equal(report.label, 'test');
    assert.equal(report.phases[0].name, 'phase');
    assert.equal(report.phases[0].duration > 0, true);
    assert.equal(marks.length, 2);
    assert.equal(measures.length, 1);
});
