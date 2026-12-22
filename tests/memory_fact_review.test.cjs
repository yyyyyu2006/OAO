const { test } = require('node:test');
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
function fixture() {
    let serial = 0;
    const chat = { id: 'c', myName: '我', activeArchiveId: 'a', history: [], memoryJournals: [] };
    const c = vm.createContext({ db: { characters: [chat], groups: [] }, Date, console, saveData: async () => {},
        autoMemoryFingerprint: value => JSON.stringify(value), autoMemoryMessageHash: message => JSON.stringify(message),
        memoryJournalSourcesAllowed: (_, journal) => !journal.denied, getAutoMemoryState: () => ({ validIds: new Set(['auto']) }),
        characterMemoId: () => 'f' + ++serial });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/modules/memory_fact_review.js'), 'utf8'), c);
    const a = { id: 'a', title: '旧事', content: '我喜欢喝茶。', createdAt: 100, range: { start: 0, end: 0 } };
    const b = { id: 'b', title: '新事', content: '我不喜欢喝茶。', createdAt: 200, range: { start: 0, end: 0 } };
    chat.memoryJournals.push(a, b);
    const fields = (journal, extra = {}) => ({ fact: journal.content, subject: 'user', attribute: '饮品偏好', value: '茶',
        polarity: journal === a ? 'positive' : 'negative', period: 'current', ...extra });
    return { c, chat, a, b, fields };
}
test('local factual labels require an exact quote and explicitly separate event from recording time', async () => {
    const { c, chat, a, fields } = fixture();
    await assert.rejects(c.saveMemoryFactReview(chat, a, 'add', fields(a, { fact: '没有的事实' })), /复制/);
    await c.saveMemoryFactReview(chat, a, 'add', fields(a, { period: 'unknown', polarity: 'unknown', subject: 'unknown' }));
    const f = a.memoryFacts[0];
    assert.equal(f.from, ''); assert.equal(f.to, ''); assert.equal(f.sourceRecordedAt, 100);
    assert.equal(f.polarity, 'unknown'); assert.equal(f.entityId, ''); assert.equal(a.content, '我喜欢喝茶。');
    await assert.rejects(c.saveMemoryFactReview(chat, a, 'add', fields(a, { period: 'range', from: '2026-02-30', to: '2026-03-01' })), /日期/);
    await assert.rejects(c.saveMemoryFactReview(chat, a, 'add', fields(a, { period: 'range', from: '2026-03-02', to: '2026-03-01' })), /起止/);
});
test('only confirmed same-subject same-attribute overlapping periods produce suggestions', async () => {
    const { c, chat, a, b, fields } = fixture();
    await c.saveMemoryFactReview(chat, a, 'add', fields(a));
    await c.saveMemoryFactReview(chat, b, 'add', fields(b, { subject: 'char' }));
    assert.equal(c.memoryFactSuggestions(chat, a.id).length, 0);
    b.memoryFacts = [];
    await c.saveMemoryFactReview(chat, b, 'add', fields(b));
    assert.equal(c.memoryFactSuggestions(chat, a.id).length, 1);
    b.memoryFacts[0].period = 'unknown'; assert.equal(c.memoryFactSuggestions(chat, a.id).length, 0);
    b.memoryFacts[0].period = 'range'; b.memoryFacts[0].from = '2026-11-01'; b.memoryFacts[0].to = '2026-11-02';
    assert.equal(c.memoryFactSuggestions(chat, a.id).length, 0);
});
test('manual relationships retain both originals, can be undone and expire after source changes', async () => {
    const { c, chat, a, b, fields } = fixture();
    await c.saveMemoryFactReview(chat, a, 'add', fields(a)); await c.saveMemoryFactReview(chat, b, 'add', fields(b));
    const pair = c.memoryFactSuggestions(chat, b.id)[0], originals = [a.content, b.content];
    await assert.rejects(c.saveMemoryFactReview(chat, b, 'relation', { ...pair, decision: 'changed' }), /明确选择/);
    await assert.rejects(c.saveMemoryFactReview(chat, b, 'relation', { ...pair, decision: 'changed',
        supersedingKey: pair.b.key, supersededKey: pair.a.key, effectiveDate: '2026-02-30' }), /日期/);
    await c.saveMemoryFactReview(chat, b, 'relation', { ...pair, decision: 'changed',
        supersedingKey: pair.b.key, supersededKey: pair.a.key, effectiveDate: '2026-03-12' });
    assert.equal(c.memoryFactSuggestions(chat, b.id)[0].decision, 'changed');
    assert.equal(c.memoryFactSuggestions(chat, b.id)[0].directionConfirmed, true);
    assert.equal(c.memoryFactSuggestions(chat, b.id)[0].effectiveDate, '2026-03-12');
    assert.equal(c.memoryFactSuggestions(chat, a.id)[0].decision, 'changed', 'the same relationship is visible from the paired journal');
    assert.deepEqual([a.content, b.content], originals); assert.equal(a.vectorSupersededBy, undefined);
    const reversePair = c.memoryFactSuggestions(chat, a.id)[0];
    await c.saveMemoryFactReview(chat, a, 'relation', { ...reversePair, decision: 'changed',
        supersedingKey: reversePair.a.key, supersededKey: reversePair.b.key, effectiveDate: '' });
    assert.equal(c.memoryFactSuggestions(chat, b.id)[0].relation.supersedingKey, reversePair.a.key,
        'a newer direction replaces a duplicate relation saved on the other journal');
    await c.saveMemoryFactReview(chat, a, 'relation', { ...reversePair, decision: '' });
    assert.equal(c.memoryFactSuggestions(chat, b.id)[0].decision, '');
    assert.equal(c.memoryFactSuggestions(chat, a.id)[0].decision, '', 'undo is visible from both journals');
    a.content += '后来取消了。'; assert.equal(c.memoryFactSuggestions(chat, b.id).length, 0);
    await assert.rejects(c.saveMemoryFactReview(chat, b, 'relation', { ...pair, decision: 'changed' }), /来源已变化/);
});
test('legacy changed records keep unknown direction and are not inferred from journal timestamps', async () => {
    const { c, chat, a, b, fields } = fixture();
    await c.saveMemoryFactReview(chat, a, 'add', fields(a)); await c.saveMemoryFactReview(chat, b, 'add', fields(b));
    const pair = c.memoryFactSuggestions(chat, a.id)[0];
    a.memoryFactRelations = [{ key: pair.key, stamp: pair.stamp, owner: c.memoryFactOwner(chat), decision: 'changed', at: 999999 }];
    assert.equal(c.memoryFactSuggestions(chat, a.id)[0].decision, 'changed');
    assert.equal(c.memoryFactSuggestions(chat, a.id)[0].directionConfirmed, false);
    assert.equal(c.memoryFactReplacementState(chat, '现在还喜欢喝茶吗').relations.length, 0);
    const inspection = c.memoryFactInspectionSuggestions(chat);
    assert.equal(inspection.length, 1, 'the undated legacy relation appears once in manual inspection');
    assert.equal(inspection[0].effectiveDate, '');
});
test('library display uses confirmed dates and archive scope without writing journals', async () => {
    const { c, chat, a, b, fields } = fixture();
    await c.saveMemoryFactReview(chat, a, 'add', fields(a));
    await c.saveMemoryFactReview(chat, b, 'add', fields(b));
    const pair = c.memoryFactSuggestions(chat, a.id)[0];
    const record = { key: pair.key, stamp: pair.stamp, owner: c.memoryFactOwner(chat), decision: 'changed', at: 999999 };
    a.memoryFactRelations = [record];
    const states = day => [...c.memoryFactEffectiveStates(chat, day)].map(([key, values]) => [key, [...values][0]]).sort();
    const unknown = [['journal:a', 'unknown'], ['journal:b', 'unknown']];
    assert.deepEqual(states('2026-12-13'), unknown);
    Object.assign(record, { supersedingKey: pair.b.key, supersededKey: pair.a.key });
    assert.deepEqual(states('2026-12-13'), unknown);
    record.effectiveDate = '2026-02-30';
    assert.deepEqual(states('2026-12-13'), unknown);
    record.effectiveDate = '2026-12-14';
    const before = JSON.stringify(chat);
    assert.deepEqual(states('2026-12-13'), [['journal:a', 'current'], ['journal:b', 'future']]);
    assert.deepEqual(states('2026-12-14'), [['journal:a', 'historical'], ['journal:b', 'current']]);
    assert.equal(JSON.stringify(chat), before);
    chat.activeArchiveId = 'other';
    assert.deepEqual(states('2026-12-14'), []);
});

async function addThreeFacts(attribute, aliases = [attribute, attribute, attribute]) {
    const { c, chat, a, b, fields } = fixture();
    const third = { id: 'c3', title: '第三条', content: '这是一条新事实。' };
    chat.memoryJournals.push(third);
    for (const [index, journal] of [a, b, third].entries()) {
        await c.saveMemoryFactReview(chat, journal, 'add',
            fields(journal, { attribute: aliases[index], value: ['甲', '乙', '丙'][index], polarity: 'positive' }));
    }
    const relation = (old, newer) => {
        const pair = c.memoryFactSuggestions(chat, old.id).find(item => item.b.journalId === newer.id);
        return { ...pair, decision: 'changed', supersedingKey: pair.b.key, supersededKey: pair.a.key, effectiveDate: '2032-01-01' };
    };
    return { c, chat, a, b, third, relation };
}
test('replacement writes reject a new cycle even with future dates and keep existing rows intact', async () => {
    const { c, chat, a, b, third, relation } = await addThreeFacts('饮品偏好');
    await c.saveMemoryFactReview(chat, a, 'relation', relation(a, b));
    await c.saveMemoryFactReview(chat, b, 'relation', relation(b, third));
    const cycle = relation(third, a);
    await assert.rejects(c.saveMemoryFactReview(chat, third, 'relation', cycle), /形成循环/);
    assert.equal(third.memoryFactRelations, undefined);
    const now = Date.parse('2032-01-02T12:00:00Z');
    assert.equal(c.memoryFactReplacementState(chat, '', now).relations.length, 2);
    third.memoryFactRelations = [{ key: cycle.key, stamp: cycle.stamp, owner: c.memoryFactOwner(chat), decision: 'changed',
supersedingKey: cycle.supersedingKey, supersededKey: cycle.supersededKey, effectiveDate: '2033-01-01', at: 100 }];
    assert.equal(c.memoryFactReplacementState(chat, '', now).relations.length, 2, 'the future edge stays outside recall');
    assert.deepEqual([...c.memoryFactEffectiveStates(chat, '2032-01-02').values()].map(set => [...set]),
        [['unknown'], ['unknown'], ['unknown']], 'a dated cycle is ambiguous even before every edge takes effect');
    third.memoryFactRelations[0].effectiveDate = '2032-01-01';
    assert.equal(c.memoryFactReplacementState(chat, '', now).relations.length, 0, 'legacy cycles cannot suppress any participating fact');
    await c.saveMemoryFactReview(chat, third, 'relation', { ...cycle, decision: 'unresolved' });
    assert.equal(c.memoryFactReplacementState(chat, '', now).relations.length, 2);
});
test('a single-valued attribute keeps conflicting successors pending and preserves dated history', async () => {
    const { c, chat, a, b, third, relation } = await addThreeFacts('主居住地', ['主居住地', '现居地', '当前居住地']);
    const first = relation(a, b), conflicting = relation(a, third);
    assert.match(first.reason, /主居住地.*两个不同取值/);
    await c.saveMemoryFactReview(chat, a, 'relation', first);
    await assert.rejects(c.saveMemoryFactReview(chat, a, 'relation', conflicting), /另一个取值/);
    assert.equal(c.memoryFactSuggestions(chat, a.id).find(item => item.key === conflicting.key).decision, '');
    const now = Date.parse('2032-01-02T12:00:00Z');
    assert.equal(c.memoryFactReplacementState(chat, '', Date.parse('2031-12-30')).relations.length, 0);
    assert.equal(c.memoryFactReplacementState(chat, '以前住哪儿', now).relations.length, 0);
    assert.equal(c.memoryFactReplacementState(chat, '', now).relations.length, 1);
    third.memoryFactRelations = [{ key: conflicting.key, stamp: conflicting.stamp, owner: c.memoryFactOwner(chat),
decision: 'changed', supersedingKey: conflicting.supersedingKey, supersededKey: conflicting.supersededKey,
        effectiveDate: '2032-02-01', at: 100 }];
    const imported = JSON.stringify(chat);
    for (const day of ['2032-01-02', '2032-02-02']) {
        const states = c.memoryFactEffectiveStates(chat, day);
        for (const id of [a.id, b.id, third.id]) assert.deepEqual([...states.get('journal:' + id)], ['unknown']);
    }
    assert.equal(JSON.stringify(chat), imported);
    assert.equal(c.memoryFactReplacementState(chat, '', now).relations.length, 1, 'the future edge stays outside recall');
    third.memoryFactRelations[0].effectiveDate = '2032-01-02';
    assert.equal(c.memoryFactReplacementState(chat, '', now).relations.length, 0, 'imported conflict stays unresolved');
    third.denied = true;
    assert.equal(c.memoryFactReplacementState(chat, '', now).relations.length, 1, 'a denied source cannot create a conflict');
    third.denied = false;
    await c.saveMemoryFactReview(chat, third, 'relation', { ...conflicting, decision: 'unresolved' });
    await c.saveMemoryFactReview(chat, b, 'relation', relation(b, third));
    assert.equal(c.memoryFactReplacementState(chat, '', now).relations.length, 2);
});
test('attributes with multiple possible values retain manual fork support', async () => {
    const { c, chat, a, b, third, relation } = await addThreeFacts('饮品偏好');
    await c.saveMemoryFactReview(chat, a, 'relation', relation(a, b));
    await c.saveMemoryFactReview(chat, a, 'relation', relation(a, third));
    assert.equal(c.memoryFactReplacementState(chat, '', Date.parse('2032-01-02T12:00:00Z')).relations.length, 2);
    const states = c.memoryFactEffectiveStates(chat, '2032-01-02');
    assert.deepEqual([...states.get('journal:' + a.id)], ['historical']);
    for (const journal of [b, third]) assert.deepEqual([...states.get('journal:' + journal.id)], ['current']);
});
test('date-only and Chinese month/day questions use historical retrieval mode', () => {
    const { c, chat } = fixture();
    assert.equal(c.memoryFactQueryMode('2025/04/03 那天的偏好').mode, 'historical');
    assert.equal(c.memoryFactQueryMode('3月12号当时怎么说').mode, 'historical');
    assert.equal(c.memoryFactQueryMode('现在的偏好').mode, 'current');
});
test('source edits, withdrawal, persona changes, pending or denied journals invalidate labels', async () => {
    const { c, chat, a, fields } = fixture();
    chat.history.push({ id: 'u', role: 'user', content: a.content }); a.range = { start: 1, end: 1 };
    await c.saveMemoryFactReview(chat, a, 'add', fields(a)); assert.equal(c.memoryFactRows(chat).length, 1);
    chat.history[0].isWithdrawn = true; assert.equal(c.memoryFactRows(chat).length, 0);
    delete chat.history[0].isWithdrawn; chat.myName = '别人'; assert.equal(c.memoryFactRows(chat).length, 0);
    chat.myName = '我'; a.qualityReview = { status: 'pending' }; assert.equal(c.memoryFactRows(chat).length, 0);
    delete a.qualityReview; a.denied = true; assert.equal(c.memoryFactRows(chat).length, 0);
});
test('relationship validity is scoped to live source and active archive', async () => {
    const { c, chat, a, b, fields } = fixture();
    chat.history.push({ id: 'u', role: 'user', content: a.content }); a.range = { start: 1, end: 1 };
    await c.saveMemoryFactReview(chat, a, 'add', fields(a)); await c.saveMemoryFactReview(chat, b, 'add', fields(b));
    const pair = c.memoryFactSuggestions(chat, a.id)[0];
    await c.saveMemoryFactReview(chat, a, 'relation', { ...pair, decision: 'changed', supersedingKey: pair.a.key,
        supersededKey: pair.b.key, effectiveDate: '' });
    assert.equal(c.memoryFactReplacementState(chat, '现在喜欢什么').relations.length, 1);
    chat.history[0].isHidden = true; assert.equal(c.memoryFactReplacementState(chat, '现在喜欢什么').relations.length, 0);
    delete chat.history[0].isHidden; chat.history[0].isWithdrawn = true;
    assert.equal(c.memoryFactReplacementState(chat, '现在喜欢什么').relations.length, 0);
    delete chat.history[0].isWithdrawn;
    a.content += '来源被编辑。'; assert.equal(c.memoryFactReplacementState(chat, '现在喜欢什么').relations.length, 0);
    a.content = '我喜欢喝茶。';
    chat.activeArchiveId = 'another'; assert.equal(c.memoryFactReplacementState(chat, '现在喜欢什么').relations.length, 0);
});
test('stale editors and concurrent writes refuse to overwrite another edit', async () => {
    const { c, chat, a, fields } = fixture(), snapshot = c.memoryFactSnapshot(chat, a);
    await c.saveMemoryFactReview(chat, a, 'add', fields(a));
    await assert.rejects(c.saveMemoryFactReview(chat, a, 'add', fields(a), snapshot), /标签或存档/);
    const other = c.memoryFactSnapshot(chat, a); chat.activeArchiveId = 'b';
    await assert.rejects(c.saveMemoryFactReview(chat, a, 'remove', { id: a.memoryFacts[0].id }, other), /标签或存档/);
});
test('failed saves restore annotations in the original archive and preserve concurrent content edits', async () => {
    const { c, chat, a, fields } = fixture();
    chat.archives = [{ id: 'a', data: {} }];
    c.saveData = async () => { a.content += '保留后来编辑。'; chat.archives[0].data.memoryJournals = JSON.parse(JSON.stringify(chat.memoryJournals));
        chat.activeArchiveId = 'b'; chat.memoryJournals = [{ id: 'branch' }]; throw Error('quota'); };
    await assert.rejects(c.saveMemoryFactReview(chat, a, 'add', fields(a)), /quota/);
    assert.equal(chat.memoryJournals[0].id, 'branch');
    assert.equal(chat.archives[0].data.memoryJournals[0].memoryFacts, undefined);
    assert.match(chat.archives[0].data.memoryJournals[0].content, /保留后来编辑/);
});

test('confirmed relation survives 201 unrelated journals and still requires live sources', async () => {
    const { c, chat, a, b, fields } = fixture();
    await c.saveMemoryFactReview(chat, a, 'add', fields(a));
    await c.saveMemoryFactReview(chat, b, 'add', fields(b));
    const pair = c.memoryFactSuggestions(chat, a.id)[0];
    await c.saveMemoryFactReview(chat, a, 'relation', { ...pair, decision: 'changed', supersedingKey: pair.b.key, supersededKey: pair.a.key });
    chat.memoryJournals.push(...Array.from({length: 201}, (_, index) => ({id: 'unrelated-' + index})));
    assert.equal(c.memoryFactReplacementState(chat, '现在还喜欢喝茶吗').relations[0].superseding.journalId, b.id);
    assert.equal(c.memoryFactSuggestions(chat, a.id)[0].decision, 'changed');
    b.denied = true;
    assert.equal(c.memoryFactReplacementState(chat, '现在还喜欢喝茶吗').relations.length, 0);
});
