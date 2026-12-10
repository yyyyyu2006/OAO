const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function fixture({ saveData = async () => {} } = {}) {
    const chat = { id: 'decay', activeArchiveId: 'archive-a', history: [], memoryJournals: [], autoMemorySettings: {} };
    const c = vm.createContext({ window: {}, document: { addEventListener() {}, getElementById() { return null; } },
        db: { characters: [chat], groups: [] }, Date, console, saveData,
        memoryJournalSourcesAllowed: () => true });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/modules/auto_memory.js'), 'utf8'), c);
    return { c, chat };
}

test('memory decay remains off by default and old journals resolve to full weight', () => {
    const { c, chat } = fixture();
    const settings = c.getAutoMemorySettings(chat);
    assert.equal(settings.memoryDecayEnabled, false);
    assert.equal(settings.memoryRecallRefreshEnabled, true);
    assert.equal(settings.memoryDecayPreset, 'standard');
    assert.equal(c.getMemoryDecayWeight({ createdAt: 1 }, settings, 1000000000), 1);
    assert.equal(c.getMemoryDecayState({ createdAt: 1 }, settings, 1000000000), '未启用');
});

test('decay formula honors grace, half life, floor, favorite and permanent lock', () => {
    const { c } = fixture();
    const settings = { memoryDecayEnabled: true, memoryDecayGraceDays: 7, memoryDecayHalfLifeDays: 45, memoryDecayFloor: 0.5 };
    const now = 100 * 86400000, old = { lastRecalledAt: now - 52 * 86400000, recallCount: 0 };
    assert.equal(c.getMemoryDecayWeight(old, settings, now), 0.75);
    assert.equal(c.getMemoryDecayWeight({ ...old, isFavorited: true }, settings, now), 1);
    assert.equal(c.getMemoryDecayWeight({ ...old, isPermanent: true }, settings, now), 1);
    assert.equal(c.getMemoryDecayWeight({ lastRecalledAt: now + 86400000 }, settings, now), 1);
    assert.equal(c.getMemoryDecayState({ lastRecalledAt: now + 86400000 }, settings, now), '待校正');
    assert.equal(c.getMemoryDecayWeight({ lastRecalledAt: 'invalid' }, settings, now), 1);
    assert.equal(c.getMemoryDecayWeight({ ...old, recallCount: 10 }, settings, now) > 0.75, true);
});

test('successful vector recall updates each valid journal once and skips stale archive or failed storage', async () => {
    let saves = 0;
    const { c, chat } = fixture({ saveData: async () => { saves++; } });
    chat.autoMemorySettings = { memoryDecayEnabled: true, memoryRecallRefreshEnabled: true };
    const journal = { id: 'one', content: '原文', createdAt: 1 };
    chat.memoryJournals = [journal];
    const journals = chat.memoryJournals, history = chat.history, archive = chat.activeArchiveId;
    assert.equal(await c.recordVectorMemoryRecall(chat, ['one', 'one'], archive, history, journals), 1);
    assert.equal(journal.recallCount, 1);
    assert.ok(journal.lastRecalledAt > 0);
    assert.equal(saves, 1);
    chat.activeArchiveId = 'archive-b';
    assert.equal(await c.recordVectorMemoryRecall(chat, ['one'], archive, history, journals), 0);
    assert.equal(journal.recallCount, 1);
    assert.equal(saves, 1);

    const failed = fixture({ saveData: async () => { throw new Error('quota'); } });
    failed.chat.autoMemorySettings = { memoryDecayEnabled: true, memoryRecallRefreshEnabled: true };
    const row = { id: 'row', createdAt: 1 }; failed.chat.memoryJournals = [row];
    await assert.rejects(failed.c.recordVectorMemoryRecall(failed.chat, ['row'], 'archive-a', failed.chat.history, failed.chat.memoryJournals), /quota/);
    assert.equal(row.lastRecalledAt, undefined);
    assert.equal(row.recallCount, undefined);
});
