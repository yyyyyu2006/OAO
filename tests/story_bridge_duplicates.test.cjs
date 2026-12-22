'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function setup() {
    const context = vm.createContext({ window: {} });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/modules/story_bridge.js'), 'utf8'), context);
    return context.window.UvUStoryBridge;
}

test('story bridge duplicate hints consider current memories and exclude unapproved or foreign sources', () => {
    const bridge = setup();
    const source = '两人约定周六下午在旧书店见面，带上那本蓝色封面的旅行笔记。';
    const journals = [
        { id: 'same', title: '旧约定', content: source, bridgeReview: { status: 'approved', sourceText: source } },
        { id: 'pending', title: '未审核', content: source, bridgeReview: { status: 'pending' } },
        { id: 'foreign-archive', content: source, bridgeReview: { status: 'approved', archiveId: 'other' } },
        { id: 'foreign-character', content: source, chatId: 'other' },
        { id: 'pending-summary', content: source, qualityReview: { status: 'pending' } }
    ];
    const match = bridge.duplicateMatch(journals, source);
    assert.equal(match.journal.id, 'same');
    assert.ok(match.score >= 0.99);
    assert.equal(bridge.duplicateMatch(journals, source, 'same', 'default', 'current'), null);
    assert.equal(bridge.duplicateMatch([...journals, { id: 'manual', content: source }], source, 'same', 'default', 'current').journal.id, 'manual');
    assert.equal(bridge.duplicateMatch(journals, '很短的句子。'), null);
    const dated = [{ id: 'earlier', content: source, timeline: '2026-12-01' }, { id: 'same-day', content: source, timeline: '2026年12月8日' }];
    assert.equal(bridge.duplicateMatch(dated, source, '', 'default', 'current', '2026/12/08').journal.id, 'same-day');
});

test('Tavern review catches short exact copies and substantial contiguous overlap with different surrounding text', () => {
    const bridge = setup();
    const short = { id: 'short', content: '我们周五再见。' };
    assert.equal(bridge.duplicateMatch([short], '我们周五再见！').score, 1);
    assert.equal(bridge.duplicateMatch([short], '我们周一再见。'), null);
    assert.equal(bridge.duplicateMatch([{ id: 'blank', content: '……' }], '…'), null);

    const shared = '两人约定周六下午在旧书店见面，带上那本蓝色封面的旅行笔记。';
    const original = { id: 'original', content: '去年冬天的早晨一直下雪，前台递来一把坏掉的黑色雨伞。' + shared };
    const imported = shared + '周末下午路过电影院，忽然看见街对面摆满了白色的花。';
    assert.equal(bridge.duplicateMatch([original], imported).overlapOnly, true);
    const exact = { id: 'exact', content: imported };
    assert.equal(bridge.duplicateMatch([original, exact], imported).journal.id, 'exact');
});
