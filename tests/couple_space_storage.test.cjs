const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

test('couple space storage isolates identities, ledger actions and backups', () => {
    const result = spawnSync(process.execPath, [path.join(__dirname, 'couple_space_storage_cases.cjs')], { encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0, `${result.stdout || ''}\n${result.stderr || ''}`);
    assert.match(result.stdout, /pass 1/);
    assert.match(result.stdout, /fail 0/);
});
