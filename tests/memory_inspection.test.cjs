'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function setup() {
    const context = vm.createContext({
        Date,
        memoryFactInspectionSuggestions: () => [{
            key: 'pair', journal: { id: 'new' }, decision: 'changed', directionConfirmed: true, effectiveDate: '',
            reason: '同主体、同属性且时期重叠；生效日期未知',
            a: { fact: '旧内容' }, b: { fact: '新内容' }
        }]
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/modules/memory_library.js'), 'utf8'), context);
    return context;
}

test('manual memory inspection is local, read-only, archive-scoped and reports all three candidate classes', () => {
    const context = setup();
    const now = Date.UTC(2026, 11, 13);
    const chat = { id: 'one', activeArchiveId: 'current', memoryJournals: [
        { id: 'old', title: '旧版约定', content: '两人约定周六下午在旧书店见面，带上那本蓝色封面的旅行笔记。', createdAt: now - 120 * 86400000 },
        { id: 'new', title: '新版本约定', content: '两人约定周六下午在旧书店见面，带上那本蓝色封面的旅行笔记。', createdAt: now - 10 * 86400000 },
        { id: 'favorite', title: '收藏', content: '一段很久没有召回但已收藏的记忆，其原文应该继续保留。', createdAt: now - 180 * 86400000, isFavorited: true },
        { id: 'pending', title: '待审', content: '不应参与体检的草稿内容超过二十四个字符。', createdAt: now - 180 * 86400000, qualityReview: { status: 'pending' } },
        { id: 'no-date', title: '旧数据', content: '没有可靠创建时间的旧记忆，不应该被算作沉睡数据。' }
    ] };
    const before = JSON.stringify(chat);
    const result = context.memoryLibraryInspectionCandidates(chat, now);
    assert.equal(result.duplicates.length, 1);
    assert.deepEqual([result.duplicates[0].a.id, result.duplicates[0].b.id], ['old', 'new']);
    assert.equal(result.conflicts.length, 1);
    assert.equal(result.conflicts[0].journal.id, 'new');
    assert.deepEqual(Array.from(result.dormant, item => item.journal.id), ['old']);
    assert.equal(JSON.stringify(chat), before);
});
