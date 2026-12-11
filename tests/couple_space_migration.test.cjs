const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

test('couple space upgrades an existing v1 database to v3 without losing records', () => {
    const result = spawnSync(process.execPath, [path.join(__dirname, 'couple_space_migration_cases.cjs')], { encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0, `${result.stdout || ''}\n${result.stderr || ''}`);
    assert.match(result.stdout, /migration pass/);
});
