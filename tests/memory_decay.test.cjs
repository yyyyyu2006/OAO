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

test('queued vector recall is discarded when the delivered reply is removed by regeneration', async () => {
    const { c, chat } = fixture();
    chat.autoMemorySettings = { memoryDecayEnabled: true, memoryRecallRefreshEnabled: true };
    const journal = { id: 'remembered', content: '已确认的记忆', createdAt: 1 };
    chat.memoryJournals = [journal];
    const reply = { id: 'reply-to-reroll', role: 'assistant', content: '刚生成的回复' };
    chat.history.push(reply);

    const write = c.recordVectorMemoryRecall(chat, ['remembered'], chat.activeArchiveId, chat.history, chat.memoryJournals, [reply.id]);
    chat.history.splice(chat.history.indexOf(reply), 1);

    assert.equal(await write, 0);
    assert.equal(journal.recallCount, undefined);
    assert.equal(journal.lastRecalledAt, undefined);
});

test('legacy callers may still record recall without a reply-id snapshot', async () => {
    const { c, chat } = fixture();
    chat.autoMemorySettings = { memoryDecayEnabled: true, memoryRecallRefreshEnabled: true };
    const journal = { id: 'remembered', content: '旧调用约定', createdAt: 1 };
    chat.memoryJournals = [journal];

    assert.equal(await c.recordVectorMemoryRecall(chat, [journal.id], chat.activeArchiveId, chat.history, chat.memoryJournals), 1);
    assert.equal(journal.recallCount, 1);
});

test('vector recall skips only source journals edited after they were assembled into the reply', async () => {
    const { c, chat } = fixture();
    chat.autoMemorySettings = { memoryDecayEnabled: true, memoryRecallRefreshEnabled: true };
    const edited = { id: 'edited', title: '旧标题', content: '旧内容' };
    const unchanged = { id: 'unchanged', title: '稳定标题', content: '稳定内容' };
    chat.memoryJournals = [edited, unchanged];
    const snapshots = chat.memoryJournals.map(journal => ({ id: journal.id, fingerprint: c.autoMemoryJournalHash(journal) }));

    const write = c.recordVectorMemoryRecall(chat, ['edited', 'unchanged'], chat.activeArchiveId, chat.history,
        chat.memoryJournals, null, snapshots);
    edited.content = '编辑后的新事实';

    assert.equal(await write, 1);
    assert.equal(edited.recallCount, undefined);
    assert.equal(unchanged.recallCount, 1);
});
