const assert = require('node:assert/strict');
const { fullApp } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    try {
        const { page, errors } = await app.page();
        const requests = [];
        let reply, hold;
        await page.route('https://pat-api.invalid/**', async route => {
            const body = route.request().postDataJSON();
            requests.push(body);
            if (hold) await hold;
            if (body.stream) {
                const delta = JSON.stringify({ choices: [{ delta: { content: reply } }] });
                return route.fulfill({ contentType: 'text/event-stream', body: 'data: ' + delta + '\n\ndata: [DONE]\n\n' });
            }
            return route.fulfill({ json: { choices: [{ message: { content: reply } }] } });
        });
        await page.evaluate(async () => {
            const chat = { id: 'pat-role', realName: '阿青', myName: '小鱼', persona: '安静耐心',
                maxMemory: 20, history: [], worldBookIds: [], memoryJournals: [], sceneMode: UvUScene.defaultMode(),
                patPatSettings: { characterEnabled: true, immediateResponseEnabled: true, immediateResponseFrequency: 'occasional',
                    userSuffixes: ['的袖口'], selectedUserSuffix: '的袖口' } };
            db.characters = [chat]; db.groups = [];
            db.apiSettings = { provider: 'newapi', url: 'https://pat-api.invalid', key: 'synthetic', model: 'mock', streamEnabled: false };
            db.cotSettings = { enabled: false };
            ensureAllChatArchives();
            await saveData();
            await openChatRoom(chat.id, 'private');
            GuideSystem.cleanup();
            const reply = window.getAiReply;
            window.getAiReply = (...args) => (window.pendingPatReply = reply(...args));
        });
        let now = Date.UTC(2026, 11, 8);
        const pat = async (advance = 13_000) => {
            now += advance;
            await page.clock.setFixedTime(now);
            await page.evaluate(async () => {
                window.pendingPatReply = null;
                const random = Math.random;
                Math.random = () => 0.5;
                try { await UvUPatPat.sendUserAction(); } finally { Math.random = random; }
            });
        };
        const finish = () => page.evaluate(() => window.pendingPatReply);
        const messages = () => page.evaluate(() => db.characters[0].history);
        const assistantMessages = async () => (await messages()).filter(message => message.role === 'assistant');

        await pat();
        assert.equal(requests.length, 0, 'occasional misses the fixed sample');
        assert.equal((await messages()).length, 1);
        await page.evaluate(() => { db.characters[0].patPatSettings.immediateResponseFrequency = 'frequent'; });
        reply = '<uvu_pat_pat_control>{"decision":"defer"}</uvu_pat_pat_control>';
        await pat(); await finish();
        assert.equal(requests.length, 1);
        assert.match(JSON.stringify(requests[0]), /「本次拍一拍」.*的袖口/);
        assert.deepEqual(await assistantMessages(), []);
        await pat(100); await finish();
        assert.equal(await page.locator('#pat-pat-action').getAttribute('data-cooling'),'true');
        assert.equal(requests.length, 1, 'cooldown suppresses another request');
        assert.equal((await messages()).length, 3, 'all user interactions remain recorded');

        await page.evaluate(() => { db.apiSettings.streamEnabled = true; });
        reply = '[阿青的消息：我听见了。]';
        await pat(); await finish();
        assert.equal(requests.length, 2);
        assert.match((await assistantMessages()).at(-1).content, /我听见了/);
        reply = '<uvu_pat_pat>{"action":"轻轻碰了碰你的手背"}</uvu_pat_pat>';
        const beforePatBack = (await assistantMessages()).length;
        await pat(); await finish();
        const ordinaryPatBack = await assistantMessages();
        assert.equal(ordinaryPatBack.length, beforePatBack + 1);
        assert.equal(ordinaryPatBack.at(-1).patPat.direction, 'char-to-user');
        assert.equal(ordinaryPatBack.at(-1).patPat.targetId, 'user_me');
        assert.equal(requests.length, 3, 'the role’s pat-back does not request another reply');

        await page.evaluate(() => {
            db.characters[0].sceneMode.enabled = true;
            db.apiSettings.streamEnabled = false;
        });
        reply = JSON.stringify({ version: 1, decision: 'defer', blocks: [] });
        await pat(); await finish();
        const scenePrompt = JSON.stringify(requests.at(-1));
        assert.match(scenePrompt, /只拍回[\s\S]*patPatAction[\s\S]*blocks/);
        assert.ok(!scenePrompt.includes('uvu_pat_pat_control'));
        assert.equal((await assistantMessages()).length, ordinaryPatBack.length);

        let release;
        hold = new Promise(resolve => { release = resolve; });
        reply = JSON.stringify({ version: 1, blocks: [], patPatAction: '伸手戳了戳你的袖口' });
        await pat();
        const responseInFlight = finish();
        await pat(100);
        release();
        await responseInFlight;
        hold = null;
        assert.equal(requests.length, 5, 'a new pat during generation stays in the chat without refiring');
        const scenePatBack = await assistantMessages();
        assert.equal(scenePatBack.length, ordinaryPatBack.length + 1);
        assert.equal(scenePatBack.at(-1).patPat.action, '伸手戳了戳你的袖口');
        assert.equal(scenePatBack.at(-1).scene, undefined, 'pat-only scenes do not create an empty scene message');
        assert.deepEqual(errors, []);
        console.log('PASS immediate frequency, saved history, model silence, streamed reply, and pat-only outcomes in chat and scenes.');
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
