'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('worldbook estimator counts CJK characters and groups latin text conservatively', () => {
    const context = vm.createContext({});
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/modules/worldbook_editor.js'), 'utf8'), context);
    assert.equal(context.worldBookTokenEstimate('你好世界'), 4);
    assert.equal(context.worldBookTokenEstimate('OpenAI tools'), 4);
    assert.equal(context.worldBookTokenEstimate(''), 0);
});
