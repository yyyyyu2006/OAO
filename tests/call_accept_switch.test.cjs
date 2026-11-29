'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function fixture(targetType) {
    const target = { id: `target-${targetType}`, history: [], avatar: 'target-avatar', remarkName: '目标角色', name: '目标群聊' };
    const other = { id: 'other', history: [] };
    const nodes = new Map();
    const getNode = id => {
        if (!nodes.has(id)) {
            const classes = new Set();
            nodes.set(id, { style: {}, textContent: '', classList: {
                add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name)
            } });
        }
        return nodes.get(id);
    };
    const events = [];
    const db = { characters: targetType === 'private' ? [target, other] : [other], groups: targetType === 'group' ? [target] : [] };
    const context = vm.createContext({
        window: {}, db, currentChatId: 'other', currentChatType: targetType === 'private' ? 'group' : 'private',
        document: { getElementById: getNode }, setTimeout: fn => { fn(); return 1; }, clearTimeout() {},
        console: { error() {}, warn() {} }, showToast() {},
        openChatRoom(id, type) { events.push(['open', id, type]); context.currentChatId = id; context.currentChatType = type; }
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/modules/video_call.js'), 'utf8'), context);
    const module = vm.runInContext('VideoCallModule', context);
    module.state.incomingChat = target;
    module.state.callType = 'voice';
    module.startCall = (type, incoming, chat) => events.push(['start', type, incoming, chat, context.currentChatId, context.currentChatType]);
    return { module, target, events };
}

test('accepting a private call from another room switches to the private target before starting', () => {
    const f = fixture('private');
    f.module.acceptCall();
    assert.deepEqual(f.events.map(event => event.slice(0, 3)), [
        ['open', f.target.id, 'private'], ['start', 'voice', true]
    ]);
    assert.equal(f.events[1][3], f.target);
    assert.deepEqual(f.events[1].slice(4), [f.target.id, 'private']);
});

test('accepting a group call from another room switches to the group target before starting', () => {
    const f = fixture('group');
    f.module.acceptCall();
    assert.deepEqual(f.events.map(event => event.slice(0, 3)), [
        ['open', f.target.id, 'group'], ['start', 'voice', true]
    ]);
    assert.equal(f.events[1][3], f.target);
    assert.deepEqual(f.events[1].slice(4), [f.target.id, 'group']);
});
