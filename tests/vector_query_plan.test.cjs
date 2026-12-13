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
