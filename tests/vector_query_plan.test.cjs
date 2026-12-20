const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function fixture() {
    const context = vm.createContext({
        getVectorMemoryMessageText: (_chat, message) => String(message.content || ''),
        getVectorMemoryQuery: (_chat, messages) => messages.map(message => `${message.role}: ${message.content || ''}`).join('\n'),
        memoryJournalSourcesAllowed: () => true
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/modules/vector_memory_tools.js'), 'utf8'), context);
    return vm.runInContext('VectorMemoryTools', context);
}

test('smart query skips only an exact plain-text greeting or a message made only of symbols', () => {
    const tools = fixture();
    const history = [{ role: 'assistant', content: '上次我们说要把蛋糕留到周末。' }];

    for (const content of ['早安', '抱抱', '嗯嗯', '✨♡']) {
        const plan = tools.planRecallQuery({}, [...history, { role: 'user', content }]);
        assert.equal(plan.state, 'skipped', content);
    }
});

test('smart query lets short questions, negations, quoted text and attachments reach retrieval', () => {
    const tools = fixture();
    const prior = { role: 'assistant', content: '上次我们说要把蛋糕留到周末。' };

    for (const message of [
        { role: 'user', content: '蛋糕呢' },
        { role: 'user', content: '不是他' },
        { role: 'user', content: '嗯', quote: { content: '你上次说的计划还记得吗' } },
        { role: 'user', content: '早安', imageDescription: '海边的晚霞' },
        { role: 'user', content: '嗯', parts: [{ type: 'text', text: '嗯' }, { type: 'image', description: '一张旧照片' }] }
    ]) {
        assert.equal(tools.planRecallQuery({}, [prior, message]).state, 'search', JSON.stringify(message));
    }
});

test('long user questions search independently while explicit short follow-ups retain recent context', () => {
    const tools = fixture();
    const messages = [
        { role: 'user', content: '无关闲聊里的电影名字' },
        { role: 'assistant', content: '上周我们聊过蓝色蛋糕和周末计划。' },
        { role: 'user', content: '我们上次约好什么时候一起去看那部电影，后来有没有改时间？' }
    ];
    const long = tools.planRecallQuery({}, messages);
    assert.equal(long.query, messages[2].content);

    const short = tools.planRecallQuery({}, [...messages.slice(0, 2), { role: 'user', content: '那后来呢' }]);
    assert.match(short.query, /蓝色蛋糕/);
    assert.match(short.query, /那后来呢/);
});

test('short follow-ups can reuse only a still-valid source from the immediately previous delivered reply', () => {
    const tools = fixture();
    const chat = { memoryJournals: [{ id: 'j1', title: '周末的蛋糕', content: '约好周末一起做蓝莓蛋糕。' }] };
    const history = [{ role: 'assistant', id: 'reply-1' }, { role: 'user', content: '那后来呢' }];
    const state = { archiveId: 'archive-a', history, replyId: 'reply-1', replyFingerprint: 'reply-v1', sources: [{ id: 'j1', fingerprint: 'v1' }] };
    const valid = tools.validFollowUpSources(chat, state, 'archive-a', history, () => 'v1', () => 'reply-v1');
    assert.equal(valid.length, 1);
    assert.match(tools.planRecallQuery(chat, history, valid).query, /周末一起做蓝莓蛋糕/);

    assert.equal(tools.validFollowUpSources(chat, state, 'archive-b', history, () => 'v1', () => 'reply-v1').length, 0);
    assert.equal(tools.validFollowUpSources(chat, state, 'archive-a', [...history, { role: 'assistant', id: 'extra' }], () => 'v1', () => 'reply-v1').length, 0);
    assert.equal(tools.validFollowUpSources(chat, state, 'archive-a', history, () => 'edited', () => 'reply-v1').length, 0);
    assert.equal(tools.validFollowUpSources(chat, state, 'archive-a', [...history], () => 'v1', () => 'reply-v1').length, 0);
    assert.equal(tools.validFollowUpSources(chat, state, 'archive-a', history, () => 'v1', () => 'regenerated').length, 0);
    chat.memoryJournals[0].vectorSupersededBy = 'j2';
    assert.equal(tools.validFollowUpSources(chat, state, 'archive-a', history, () => 'v1', () => 'reply-v1').length, 0);
});

test('date queries resolve local relative days, weekdays, explicit dates, and yearless dates', () => {
    const tools = fixture();
    const now = new Date(2026, 11, 13, 12, 0, 0);
    const cases = [
        ['昨天', '2026-12-12'], ['前天', '2026-12-11'], ['上周三', '2026-12-02'], ['本周三', '2026-12-09'],
        ['本周一', '2026-12-07'], ['下周二', '2026-12-15'], ['2026年3月12日', '2026-03-12'],
        ['3月12号', '03-12']
    ];
    for (const [query, expected] of cases) {
        const range = tools.resolveDateQuery(query, now);
        assert.ok(range, query);
        assert.equal(range.kind === 'month-day' ? `${String(range.month).padStart(2, '0')}-${String(range.day).padStart(2, '0')}` : range.start, expected, query);
    }
    assert.equal(tools.resolveDateQuery('上次聊到的周三那顿饭', now), null);
    assert.equal(tools.resolveDateQuery('2026年2月30号', now), null);
});

test('date and title hints match only explicit dates or sufficiently distinctive exact titles', () => {
    const tools = fixture();
    const date = tools.resolveDateQuery('上周三那次', new Date(2026, 11, 13, 12));
    const exact = tools.matchQueryHints('上周三那次，海边烟火', {
        title: '海边烟火', timeline: '2026-12-02T20:00:00+08:00', createdAt: 1000
    }, date);
    assert.equal(exact.dateMatch, true);
    assert.equal(exact.titleMatch, true);
    const unrelated = tools.matchQueryHints('上周三那次，海边烟火', {
        title: '其他标题', timeline: '2026-12-03', createdAt: 1000
    }, date);
    assert.equal(unrelated.dateMatch, false);
    assert.equal(unrelated.titleMatch, false);
    assert.equal(tools.matchQueryHints('要不要', { title: '要不要' }, null).titleMatch, false);
    assert.equal(tools.matchQueryHints('海边烟火', { title: '海边烟火之后' }, null).titleMatch, false);
});

test('relative date cache keys change across local midnight while explicit dates stay stable', () => {
    const tools = fixture();
    const beforeMidnight = tools.resolveDateQuery('昨天的事', new Date(2026, 11, 13, 23, 59));
    const afterMidnight = tools.resolveDateQuery('昨天的事', new Date(2026, 11, 14, 0, 1));
    assert.notEqual(beforeMidnight.cacheKey, afterMidnight.cacheKey);
    assert.equal(tools.resolveDateQuery('2026-03-12', new Date(2026, 11, 13)).cacheKey,
        tools.resolveDateQuery('2026-03-12', new Date(2027, 0, 1)).cacheKey);
});

test('date hints recognize only confirmed event ranges and can reject stale fact annotations', () => {
    const tools = fixture(), date = tools.resolveDateQuery('2026-03-12');
    const journal = { memoryFacts: [
        { confirmed: false, period: 'range', from: '2026-03-10', to: '2026-03-15' },
        { confirmed: true, period: 'current', from: '2026-03-10', to: '2026-03-15' },
        { confirmed: true, period: 'range', from: '2026-03-15', to: '2026-03-10' },
        { confirmed: true, period: 'range', from: '2026-03-10', to: '2026-03-15' }
    ] };
    assert.equal(tools.matchQueryHints('2026-03-12', journal, date).dateMatch, true);
    assert.equal(tools.matchQueryHints('2026-03-12', journal, date, () => false).dateMatch, false);
});

test('F-122 month and day must occur inside the confirmed interval in a real calendar year', () => {
    const tools = fixture();
    const match = (query, from, to, canUse) => tools.matchQueryHints(query, {
        memoryFacts: [{ confirmed: true, period: 'range', from, to }]
    }, tools.resolveDateQuery(query), canUse).dateMatch;
    assert.equal(match('5月1日', '2024-04-04', '2025-04-08'), true);
    assert.equal(match('5月1日', '2024-05-02', '2025-04-30'), false);
    assert.equal(match('2月29日', '2023-03-01', '2024-03-01'), true);
    assert.equal(match('2月29日', '2025-01-01', '2027-12-31'), false);
    assert.equal(match('5月1日', '2024-04-04', '2025-04-08', () => false), false);
});
