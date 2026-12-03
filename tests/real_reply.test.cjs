const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function loadRealReply({ now = Date.parse('2026-12-03T12:00:00'), character = null, reply = async () => {} } = {}) {
    let currentTime = now;
    class FixedDate extends Date {
        constructor(...args) { super(...(args.length ? args : [currentTime])); }
        static now() { return currentTime; }
    }
    const chat = character || {
        id: 'role-1', activeArchiveId: 'archive-1',
        history: [{ id: 'assistant-1', role: 'assistant', timestamp: currentTime - 9 * 60 * 60 * 1000 }],
        realReply: { enabled: true, dailyFrequency: 3, initiative: 3, quietEnabled: false,
            lastDecisionAt: currentTime - 9 * 60 * 60 * 1000, sentDate: '2026-12-03', sentCount: 0 }
    };
    const window = {};
    const context = {
        window, Date: FixedDate, navigator: { onLine: true },
        db: { characters: [chat] }, getAiReply: (...args) => reply(...args),
        getChatGeneration: () => null, saveData: async () => {}, console,
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/modules/real_reply.js'), 'utf8'), context);
    return { api: window.UvURealReply, chat, setNow: value => { currentTime = value; } };
}

test('real reply settings clamp values and validate local clock format', () => {
    const { api } = loadRealReply();
    const normalized = api.normalize({ enabled: 1, dailyFrequency: 99, initiative: -4, romanceRatio: 140, quietStart: '25:90' });
    assert.equal(normalized.enabled, false);
    assert.equal(normalized.dailyFrequency, 8);
    assert.equal(normalized.initiative, 1);
    assert.equal(normalized.romanceRatio, 100);
    assert.equal(normalized.quietStart, '23:00');
    assert.equal(api.minutesOfDay('08:30'), 510);
    assert.equal(api.minutesOfDay('8:30'), null);
});

test('quiet window handles ranges that cross midnight', () => {
    const { api } = loadRealReply();
    const settings = { quietEnabled: true, quietStart: '23:00', quietEnd: '08:00' };
    assert.equal(api.isQuietNow(settings, new Date('2026-12-03T23:30:00')), true);
    assert.equal(api.isQuietNow(settings, new Date('2026-12-04T07:59:00')), true);
    assert.equal(api.isQuietNow(settings, new Date('2026-12-04T08:00:00')), false);
});

test('silent decision marker is recognized without exposing its thinking tag', () => {
    const { api } = loadRealReply();
    assert.equal(api.isSilentDecision('<thinking>decision</thinking>\n[[UVU_REAL_REPLY_SILENT]]'), true);
    assert.equal(api.isSilentDecision('Hello, I wanted to say hi.'), false);
});

test('recent chat activity delays autonomous contact without spending a decision', async () => {
    let calls = 0;
    const { api, chat } = loadRealReply({
        character: { id: 'recent', activeArchiveId: 'archive-1', history: [{ id: 'assistant-recent', role: 'assistant', timestamp: Date.parse('2026-12-03T11:59:00') }],
            realReply: { enabled: true, dailyFrequency: 3, quietEnabled: false, lastDecisionAt: Date.parse('2026-12-03T00:00:00') } },
        reply: async () => { calls++; }
    });
    await api.check();
    assert.equal(calls, 0);
    assert.equal(chat.realReply.lastDecisionAt, Date.parse('2026-12-03T00:00:00'));
});

test('autonomous request captures its triggering message and rejects stale history tails', async () => {
    let requestOptions;
    const { api, chat } = loadRealReply({
        character: { id: 'snapshot', activeArchiveId: 'archive-1', history: [{ id: 'assistant-old', role: 'assistant', timestamp: Date.parse('2026-12-03T00:00:00') }],
            realReply: { enabled: true, dailyFrequency: 3, quietEnabled: false, lastDecisionAt: Date.parse('2026-12-03T00:00:00') } },
        reply: async (...args) => { requestOptions = args[4]; }
    });
    const triggerMessage = chat.history.at(-1);
    await api.check();
    assert.equal(requestOptions.realReplyExpectedLastMessage, triggerMessage);
    assert.equal(api.isExpectedLastMessage(chat.history, triggerMessage), true);
    chat.history.push({ id: 'new-user-message', role: 'user', timestamp: Date.now() });
    assert.equal(api.isExpectedLastMessage(chat.history, triggerMessage), false);
});

test('enabled role can request an autonomous decision only after its interval', async () => {
    let calls = 0;
    const { api, chat } = loadRealReply({ reply: async (...args) => { calls++; assert.equal(args[0], 'role-1'); assert.equal(args[2], true); assert.equal(args[4].realReply, true); } });
    await api.check();
    assert.equal(calls, 1);
    assert.equal(chat.realReply.lastDecisionAt, Date.parse('2026-12-03T12:00:00'));
});

test('real reply does not run while legacy automatic messages are enabled', async () => {
    let calls = 0;
    const { api } = loadRealReply({
        character: {
            id: 'exclusive-mode', activeArchiveId: 'archive-1',
            history: [{ id: 'assistant-old', role: 'assistant', timestamp: Date.parse('2026-12-03T00:00:00') }],
            autoReply: { enabled: true },
            realReply: { enabled: true, dailyFrequency: 3, quietEnabled: false, lastDecisionAt: Date.parse('2026-12-03T00:00:00') }
        },
        reply: async () => { calls++; }
    });
    await api.check();
    assert.equal(calls, 0);
});

test('disabled roles and quiet hours never call the model', async () => {
    let calls = 0;
    const disabled = loadRealReply({ character: { id:'off', history:[{role:'assistant'}], realReply:{enabled:false} }, reply: async () => { calls++; } });
    await disabled.api.check();
    const quiet = loadRealReply({ character: { id:'quiet', history:[{role:'assistant'}], realReply:{enabled:true, dailyFrequency:3, quietEnabled:true, quietStart:'00:00', quietEnd:'23:59', lastDecisionAt:0} }, reply: async () => { calls++; } });
    await quiet.api.check();
    assert.equal(calls, 0);
});
