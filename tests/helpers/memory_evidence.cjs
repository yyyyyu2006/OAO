const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { fixture, current } = require('./chat_request_fixture.cjs');

function evidenceFixture(settings = {}, type = 'private', provider = 'newapi') {
    const app = fixture(current, provider, 'uwu', type);
    const { c, chat } = app;
    Object.assign(c, { URL, crypto: globalThis.crypto, structuredClone, saveData: async () => {}, TextEncoder });
    c.db[type === 'private' ? 'groups' : 'characters'] = [];
    if (type === 'private') delete chat.members;
    const load = name => vm.runInContext(fs.readFileSync(path.join(current, 'js/modules', name + '.js'), 'utf8'), c, { filename: name });
    ['memory_fact_review', 'memory_continuity', 'memory_event_index', 'memory_event_recall', 'request_memory_diagnostics'].forEach(load);
    Object.assign(chat, { myName: '小禾', history: [], memoryJournals: [], autoMemorySettings: settings });
    const sent = c.fetch, embeddings = [];
    c.db.vectorMemoryApiSettings = { provider: 'newapi', url: 'https://test.invalid/v1', key: 'mock', embeddingModel: 'mock', batchSize: 8 };
    c.fetch = async (url, options) => {
        if (!url.includes('/embeddings')) return sent(url, options);
        const inputs = [JSON.parse(options.body).input].flat();
        embeddings.push(inputs);
        return { ok: true, json: async () => ({ data: inputs.map((value, index) => ({
            index, embedding: /洗澡|成都/.test(value) ? [0, 1] : [1, 0]
        })) }) };
    };
    const say = (role, text, more = {}) => {
        const content = '[' + (role === 'user' ? '小禾' : '晴') + '的消息：' + text + ']';
        const message = { id: 'm' + chat.history.length, role, content, parts: [{ type: 'text', text: content }],
            timestamp: c.Date.now() - 90000000 + chat.history.length * 1000, ...more };
        chat.history.push(message);
        return message;
    };
    async function move(date = '2026-02-10') {
        const old = { id: 'old', title: '旧住所', content: '我住在杭州。', createdAt: 100 };
        const next = { id: 'next', title: '新住所', content: '我搬到了成都。', createdAt: 200 };
        chat.memoryJournals.push(old, next);
        for (const [journal, value] of [[old, '杭州'], [next, '成都']]) {
            await c.saveMemoryFactReview(chat, journal, 'add', { subject: 'user', fact: journal.content,
                attribute: '主居住地', value, polarity: 'positive', period: 'current' });
        }
        const pair = c.memoryFactSuggestions(chat, old.id)[0];
        await c.saveMemoryFactReview(chat, old, 'relation', { ...pair, decision: 'changed',
            supersedingKey: pair.b.key, supersededKey: pair.a.key, effectiveDate: date });
        return { old, next };
    }
    async function request(text) {
        if (text) say('user', text, { timestamp: c.Date.now() });
        const before = app.requests.length;
        await c.getAiReply(chat.id, type);
        if (app.errors.length || app.requests.length !== before + 1) throw Error('主请求次数异常：' + JSON.stringify(app.errors));
        return JSON.stringify(app.requests.at(-1));
    }
    return { ...app, say, request, move, load, embeddings };
}
module.exports = { evidenceFixture };
