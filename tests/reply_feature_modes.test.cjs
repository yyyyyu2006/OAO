const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function resolveModes(autoReplyEnabled, realReplyEnabled, preferredMode = '') {
    const context = { window: {}, document: {}, Event };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/modules/settings_chat.js'), 'utf8'), context);
    return vm.runInContext(`resolveReplyFeatureModes(${JSON.stringify(autoReplyEnabled)}, ${JSON.stringify(realReplyEnabled)}, ${JSON.stringify(preferredMode)})`, context);
}

function assertModes(actual, autoReply, realReply) {
    assert.equal(actual.autoReply, autoReply);
    assert.equal(actual.realReply, realReply);
    assert.equal(Number(actual.autoReply) + Number(actual.realReply) <= 1, true);
}

test('new reply modes default to both disabled', () => {
    assertModes(resolveModes(false, false), false, false);
});

test('enabling automatic messages turns real reply off', () => {
    assertModes(resolveModes(true, true, 'auto-reply'), true, false);
});

test('enabling real reply turns automatic messages off', () => {
    assertModes(resolveModes(true, true, 'real-reply'), false, true);
});

test('conflicting stored settings resolve to both disabled until user chooses', () => {
    assertModes(resolveModes(true, true), false, false);
});
