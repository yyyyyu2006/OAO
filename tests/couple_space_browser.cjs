const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const html = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/css/chat.css"><link rel="stylesheet" href="/css/modules/couple_space.css"><div class="expansion-grid"><button class="expansion-item" id="pat-pat-action">拍一拍</button><button class="expansion-item" id="couple-space-action" hidden>情侣空间</button></div><div id="chat-expansion-panel"></div>';

async function main() {
    const server = http.createServer((req, res) => {
        const file = req.url === '/' ? null : path.resolve(root, `.${decodeURIComponent(req.url.split('?')[0])}`);
        if (!file) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(html); return; }
        if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
        res.writeHead(200, { 'content-type': file.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8' }); fs.createReadStream(file).pipe(res);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${server.address().port}/`;
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    try {
        await page.goto(url);
        await page.addScriptTag({ path: path.join(root, 'node_modules/dexie/dist/dexie.js') });
        await page.evaluate(() => {
            window.showToast = message => { window.__toast = message; };
            window.currentChatType = 'private'; window.currentChatId = 'char-1';
            window.db = { characters: [{ id: 'char-1', activeArchiveId: 'archive-1', myName: 'Mina', remarkName: 'Ren', realName: 'Ren', memoryJournals: [] }] };
        });
        await page.addScriptTag({ path: path.join(root, 'js/modules/couple_space_storage.js') });
        await page.addScriptTag({ path: path.join(root, 'js/modules/couple_space.js') });
        const entry = page.locator('#couple-space-action');
        await page.evaluate(() => window.UvUCoupleSpace.setActionVisibility());
        if (await entry.isHidden()) throw new Error('Private chat entry should be visible');
        await entry.click();
        await page.locator('[data-cs-form="setup"] input[name="startDate"]').fill(await page.evaluate(() => window.UvUCoupleSpaceStorage.localDay()));
        await page.locator('[data-cs-form="setup"] button[type="submit"]').click();
        await page.getByText('SIDE A · OUR TAPE').waitFor();
        await page.evaluate(async () => {
            const space = await window.UvUCoupleSpaceStorage.getSpace('char-1', 'archive-1');
            const tables = await window.UvUCoupleSpaceStorage.open();
            const checkins = [1, 2].map(offset => {
                const date = new Date(); date.setDate(date.getDate() - offset);
                return { id: `seed-checkin-${offset}`, spaceId: space.id, kind: 'checkin', actor: 'user', visibility: 'public', localDate: window.UvUCoupleSpaceStorage.localDay(date), occurredAt: date.toISOString(), content: '测试连续打卡' };
            });
            await tables.events.bulkAdd(checkins);
        });
        await page.locator('[data-cs-action="checkin"]').click();
        await page.getByText(/连续打卡 3 天/).waitFor();
        await page.locator('[data-cs-action="miss"]').click();
        await page.locator('[data-cs-action="miss"]').click();
        await page.getByText(/今日想你 2 次/).waitFor();
        await page.locator('[data-cs-view="tree"]').click();
        await page.locator('.cs-photo-wall summary').click();
        const [picker] = await Promise.all([page.waitForEvent('filechooser'),page.locator('[data-cs-photo-add]').click()]);
        const rgb = await page.evaluate(()=>document.createElement('canvas').toDataURL().split(',')[1]);
        await picker.setFiles({name:'fixture.png',mimeType:'image/png',buffer:Buffer.from(rgb,'base64')});
        await page.locator('.cs-photo-wall img').waitFor({state:'visible',timeout:6000});
        assert.ok(await page.locator('.cs-photo-wall img').evaluate(img=>img.src.startsWith('data:image/')));
        await page.locator('[data-cs-action="water-tree"]').click();
        await page.locator('[data-cs-back]').click();
        await page.locator('.cs-tab[data-cs-view="diary"]').click();
        await page.locator('[data-cs-compose="diary"]').click();
        await page.locator('[data-cs-form="diary"] textarea').fill('今天一起散步');
        await page.locator('[data-cs-form="diary"] button[type="submit"]').click();
        await page.getByText('今天一起散步').waitFor();
        await page.locator('.cs-tab[data-cs-view="wishes"]').click();
        await page.locator('[data-cs-compose="wish"]').click();
        await page.locator('[data-cs-form="wish"] input[name="title"]').fill('一起看海');
        await page.locator('[data-cs-form="wish"] button[type="submit"]').click();
        await page.getByText('一起看海').waitFor();
        await page.locator('[data-cs-wish]').check();
        await page.locator('.cs-tab[data-cs-view="dates"]').click();
        await page.locator('[data-cs-compose="date"]').click();
        await page.locator('[data-cs-form="date"] input[name="title"]').fill('相识日');
        await page.locator('[data-cs-form="date"] input[name="date"]').fill(await page.evaluate(() => window.UvUCoupleSpaceStorage.localDay()));
        await page.locator('[data-cs-form="date"] button[type="submit"]').click();
        await page.getByText('相识日').waitFor();
        await page.locator('[data-cs-edit-date]').click();
        await page.locator('[data-cs-form="editDate"] input[name="title"]').fill('初见日');
        await page.locator('[data-cs-form="editDate"] button[type="submit"]').click();
        await page.getByText('初见日').waitFor();
        await page.locator('[data-cs-delete-date]').click();
        await page.getByText('记录属于你们的重要日子').waitFor();
        await page.locator('[data-cs-compose="date"]').click();
        await page.locator('[data-cs-form="date"] input[name="title"]').fill('相识日');
        await page.locator('[data-cs-form="date"] input[name="date"]').fill(await page.evaluate(() => window.UvUCoupleSpaceStorage.localDay()));
        await page.locator('[data-cs-form="date"] button[type="submit"]').click();
        await page.getByText('相识日').waitFor();
        await page.locator('[data-cs-view="letters"]').click();
        await page.locator('.mail-studio').waitFor();
        await page.locator('[data-cs-compose="letter"]').click();
        await page.locator('.compose-scene.is-active').waitFor();
        await page.locator('[name="letterContent"]').fill('未来再读');
        await page.locator('[data-cs-delivery="future"]').click();
        await page.locator('[name="letterOpenAt"]').fill(await page.evaluate(() => new Date(Date.now() + 86400000).toISOString().slice(0, 16)));
        await page.locator('[data-cs-letter-send]').click();
        await page.locator('.envelope-assembly.is-locked').waitFor();
        await page.screenshot({ path: path.join(require('node:os').tmpdir(), 'uvu-mailbox-envelope.png') });
        const mailboxWidths = await page.locator('.envelope-assembly').evaluateAll(nodes => nodes.map(node => Math.round(node.getBoundingClientRect().width)));
        if (!mailboxWidths.length || mailboxWidths[0] > 320) throw new Error(`Mailbox envelope should fit the narrow phone width: ${mailboxWidths}`);
        await page.locator('[data-cs-open-letter]').click();
        if (await page.locator('.reader-scene.is-active').count()) throw new Error('Sealed future letter should remain unread and hidden');
        await page.locator('[data-cs-compose="letter"]').click();
        await page.locator('.compose-scene.is-active').waitFor();
        await page.locator('[name="letterTitle"]').fill('拆信动画测试');
        const letterParagraphs = Array.from({ length: 12 }, (_, index) => `第${index + 1}段正文。走到路灯下时，才发现我们已经聊了很久。今晚的风很轻，我想把这一刻留下来。`);
        await page.locator('[name="letterContent"]').fill(letterParagraphs.join('\r\n\r\n'));
        await page.locator('[data-cs-letter-send]').click();
        await page.locator('.envelope-assembly:not(.is-locked)').waitFor();
        const envelope = page.locator('.envelope-assembly');
        const reader = page.locator('.reader-scene');
        const paper = reader.locator('.sheet-page-content');
        const previousLetter = page.getByRole('button', { name: '上一封' });
        const nextLetter = page.getByRole('button', { name: '下一封' });
        const shots = path.join(root, 'outputs', 'mailbox-scroll-motion');
        fs.mkdirSync(shots, { recursive: true });
        assert.equal(await previousLetter.isDisabled(), true);
        assert.equal(await nextLetter.isEnabled(), true);
        assert.deepEqual(await previousLetter.locator('svg path').evaluateAll(paths => paths.map(node => node.getAttribute('d'))), ['M19 12H5', 'm12 19-7-7 7-7']);
        assert.deepEqual(await nextLetter.locator('svg path').evaluateAll(paths => paths.map(node => node.getAttribute('d'))), ['M5 12h14', 'm12 5 7 7-7 7']);
        await page.screenshot({ path: path.join(shots, '01-envelope-arrows.png') });
        await nextLetter.click();
        await page.locator('.envelope-assembly.is-locked').waitFor();
        assert.equal(await nextLetter.isDisabled(), true);
        assert.equal(await previousLetter.isEnabled(), true);
        await previousLetter.click();
        await page.locator('.envelope-assembly:not(.is-locked)').waitFor();
        await page.evaluate(() => {
            const original = AudioContext.prototype.createBiquadFilter;
            window.__mailboxSoundFrequencies = [];
            AudioContext.prototype.createBiquadFilter = function () {
                const filter = original.call(this);
                const frequency = filter.frequency;
                Object.defineProperty(frequency, 'value', { set(value) { window.__mailboxSoundFrequencies.push(value); }, get() { return 0; } });
                return filter;
            };
        });
        await page.getByRole('button', { name: 'Sound off' }).click();
        await page.getByRole('button', { name: 'Sound on' }).waitFor();
        await page.evaluate(() => {
            window.__mailboxAnimations = [];
            window.__mailboxObserver = new MutationObserver(() => {
                const stage = document.querySelector('.mail-stage');
                if (!stage) return;
                if (!stage.querySelector('.envelope-assembly.is-unsealing')) return;
                requestAnimationFrame(() => {
                    const activeStage = document.querySelector('.mail-stage');
                    window.__mailboxAnimations = activeStage?.getAnimations({ subtree: true }).filter(animation => animation.animationName?.startsWith('uvu-mailbox-')) || [];
                    window.__mailboxAnimations.forEach(animation => animation.pause());
                    window.__mailboxObserver.disconnect();
                });
            });
            window.__mailboxObserver.observe(document.querySelector('#uvu-couple-space-root'), { childList: true, subtree: true, attributes: true });
        });
        await envelope.click();
        await page.waitForFunction(() => window.__mailboxAnimations.length === 4);
        const captureFrame = async (time, name, verify) => {
            await page.evaluate(value => window.__mailboxAnimations.forEach(animation => { animation.currentTime = value; }), time);
            await verify();
            await page.screenshot({ path: path.join(shots, `${name}.png`) });
        };
        const getMotion = () => page.evaluate(() => {
            const stage = document.querySelector('.mail-stage');
            const flap = new DOMMatrixReadOnly(getComputedStyle(stage.querySelector('.env-back-flap')).transform);
            const insert = new DOMMatrixReadOnly(getComputedStyle(stage.querySelector('.env-inner-paper')).transform);
            return { flap: flap.m22, paperY: insert.m42, envelopeOpacity: Number(getComputedStyle(stage.querySelector('.envelope-assembly')).opacity), readerOpacity: Number(getComputedStyle(stage.querySelector('.reader-scene')).opacity) };
        });
        await captureFrame(270, '02-flap-open', async () => { const motion = await getMotion(); assert(motion.flap < -.5 && motion.paperY === 0 && motion.readerOpacity === 0); });
        await captureFrame(510, '03-paper-pulled', async () => { const motion = await getMotion(); assert(motion.paperY < -40 && motion.envelopeOpacity === 1 && motion.readerOpacity === 0); });
        await captureFrame(730, '04-paper-unfolding', async () => { const motion = await getMotion(); assert(motion.paperY < -80 && motion.envelopeOpacity < 1 && motion.readerOpacity > 0 && motion.readerOpacity < 1); });
        await page.waitForTimeout(850);
        await page.evaluate(() => window.__mailboxAnimations.forEach(animation => animation.finish()));
        await page.locator('.reader-scene.is-active').waitFor();
        assert.deepEqual(await page.evaluate(() => window.__mailboxSoundFrequencies), [640, 720, 820, 640]);
        await page.locator('.sheet-page-content').getByText('第1段正文', { exact: false }).waitFor();
        const paperRight = await page.locator('.letter-sheet').evaluate(node => node.getBoundingClientRect().right);
        if (paperRight > 390) throw new Error(`Letter paper should fit inside the phone panel, right edge was ${paperRight}`);
        assert.equal(await paper.locator('.sheet-heading').count(), 1);
        assert.equal(await paper.locator('.sheet-salutation').count(), 1);
        assert.equal(await paper.locator('.sheet-signoff').count(), 1);
        assert.equal(await paper.locator('.sheet-signoff time').count(), 1);
        assert.deepEqual(await paper.locator('.sheet-paragraph').allTextContents(), letterParagraphs);
        assert.equal(await page.locator('.sheet-pager').count(), 0);
        assert.equal(await page.locator('.mail-counter').isVisible(), false);
        await page.screenshot({ path: path.join(shots, '05-reader-top.png') });
        const tuckLetter = paper.getByRole('button', { name: '收进信封' });
        await tuckLetter.scrollIntoViewIfNeeded();
        assert(await paper.evaluate(node => node.scrollTop > 0 && node.scrollHeight > node.clientHeight));
        await page.screenshot({ path: path.join(shots, '06-reader-signoff.png') });
        await page.evaluate(() => {
            window.__mailboxAnimations = [];
            window.__mailboxObserver = new MutationObserver(() => {
                if (!document.querySelector('.envelope-assembly.is-resealing')) return;
                requestAnimationFrame(() => {
                    const stage = document.querySelector('.mail-stage');
                    window.__mailboxAnimations = stage?.getAnimations({ subtree: true }).filter(animation => animation.animationName?.startsWith('uvu-mailbox-')) || [];
                    window.__mailboxAnimations.forEach(animation => animation.pause());
                    window.__mailboxObserver.disconnect();
                });
            });
            window.__mailboxObserver.observe(document.querySelector('#uvu-couple-space-root'), { childList: true, subtree: true, attributes: true });
        });
        await tuckLetter.click();
        await page.waitForFunction(() => window.__mailboxAnimations.length === 4);
        await page.evaluate(() => window.__mailboxAnimations.forEach(animation => { animation.currentTime = 180; }));
        const returnFrame = await page.evaluate(() => ({
            envelopeOpacity: Number(getComputedStyle(document.querySelector('.envelope-assembly')).opacity),
            readerOpacity: Number(getComputedStyle(document.querySelector('.reader-scene')).opacity),
            insertY: new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.env-inner-paper')).transform).m42
        }));
        assert(returnFrame.envelopeOpacity > 0 && returnFrame.readerOpacity < 1 && returnFrame.insertY < 0);
        await page.screenshot({ path: path.join(shots, '07-paper-returning.png') });
        assert.deepEqual(await page.evaluate(() => window.__mailboxSoundFrequencies), [640, 720, 820, 640, 640]);
        await page.evaluate(() => window.__mailboxAnimations.forEach(animation => animation.finish()));
        await page.locator('.reader-scene.is-active').waitFor({ state: 'detached' });
        await page.waitForFunction(() => document.activeElement?.id === 'envelopeAssembly');
        await envelope.click();
        await page.locator('.reader-scene.is-active').waitFor();
        assert.equal(await paper.evaluate(node => node.scrollTop), 0);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.locator('.reader-scene.is-active .sheet-close-btn').click();
        await page.locator('.reader-scene.is-active').waitFor({ state: 'detached' });
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await page.locator('.cs-tab[data-cs-view="home"]').click();
        await page.locator('.cs-header [data-cs-more]').click();
        const menuVisible = await page.locator('.cs-menu-shade').count();
        await page.locator('[data-cs-theme="rose"]').click();
        await page.locator('.cs-panel[data-theme="rose"]').waitFor({ timeout: 5000 });
        const theme = await page.locator('.cs-panel').getAttribute('data-theme');
        if (theme !== 'rose') throw new Error(`Theme selection did not persist: ${theme}; menu=${menuVisible}; toast=${await page.evaluate(() => window.__toast || '')}; errors=${errors.join('|')}`);
        await page.locator('.cs-header [data-cs-more]').click();
        await page.locator('[data-cs-role-settings]').click();
        await page.locator('[data-cs-form="roleSettings"] input[name="enabled"]').check();
        await page.locator('[data-cs-form="roleSettings"] input[name="allowDiary"]').check();
        await page.locator('[data-cs-form="roleSettings"] input[name="allowLetters"]').check();
        await page.locator('[data-cs-form="roleSettings"] button[type="submit"]').click();
        await page.evaluate(async () => {
            const space = await window.UvUCoupleSpaceStorage.getSpace('char-1', 'archive-1');
            await window.UvUCoupleSpaceStorage.performAction(space.id, `${space.id}:browser-role-miss-2`, { kind: 'miss', label: 'Mina 又想了 Ren 一下', resources: { love: 2 } });
        });
        await page.evaluate(async () => {
            const space = await window.UvUCoupleSpaceStorage.getSpace('char-1', 'archive-1');
            await window.UvUCoupleSpaceStorage.performAction(space.id, `${space.id}:browser-role-miss`, { kind: 'miss', label: 'Mina 想了 Ren 一下', resources: { love: 2 } });
        });
        await page.waitForFunction(async () => {
            const space = await window.UvUCoupleSpaceStorage.getSpace('char-1', 'archive-1');
            const missEvents = (await window.UvUCoupleSpaceStorage.list('events', space.id)).filter(item => item.kind === 'miss' && item.shareWithCharacter === true);
            const requests = await window.UvUCoupleSpaceStorage.list('requests', space.id);
            return missEvents.some(event => requests.some(item => item.sourceId === event.id && item.sourceKind === 'event'));
        });
        const missState = await page.evaluate(async () => {
            const space = await window.UvUCoupleSpaceStorage.getSpace('char-1', 'archive-1');
            const missEvents = (await window.UvUCoupleSpaceStorage.list('events', space.id)).filter(item => item.kind === 'miss');
            const requests = await window.UvUCoupleSpaceStorage.list('requests', space.id);
            return { missEvents, requests };
        });
        const missRequest = missState.requests.find(item => item.batchKind === 'miss' && item.batchLeaderId === item.id && item.sourceEventIds?.length === 2);
        if (!missRequest || missRequest.aggregateCount !== 2 || !missState.missEvents.filter(event => missRequest.sourceEventIds.includes(event.id)).every(event => event.shareWithCharacter)) throw new Error('The rapid miss actions were not retained as events and merged into one role request');
        await page.evaluate(() => {
            window.__missApiCalls = 0;
            window.resolveAutoMemoryApi = () => ({ url: 'https://example.test/v1', key: 'test-key', model: 'test-model', provider: 'newapi' });
            window.resolveAuxiliaryApiConfig = feature => {
                if (feature !== 'coupleSpace') throw Error('Unexpected auxiliary API feature: ' + feature);
                return window.resolveAutoMemoryApi();
            };
            window.buildChatApiRequest = (_config, messages) => { window.__missMessages = messages; return { requestBody: {}, headers: {}, endpoint: 'https://example.test/v1/chat/completions' }; };
            window.fetchAiResponse = async () => { window.__missApiCalls++; return JSON.stringify({ action: 'no_action', title: '', content: '' }); };
        });
        await page.evaluate(async () => {
            const space = await window.UvUCoupleSpaceStorage.getSpace('char-1', 'archive-1');
            window.__missBatchId = (await window.UvUCoupleSpaceStorage.list('requests', space.id)).find(item => item.batchKind === 'miss' && item.batchLeaderId === item.id && item.sourceEventIds?.length === 2)?.id;
        });
        await page.waitForFunction(() => window.__missApiCalls === 1, null, { timeout: 11000 });
        await page.waitForFunction(async () => {
            const space = await window.UvUCoupleSpaceStorage.getSpace('char-1', 'archive-1');
            return (await window.UvUCoupleSpaceStorage.list('requests', space.id)).find(item => item.id === window.__missBatchId)?.status === 'done';
        }, { timeout: 5000 });
        const missPrompt = await page.evaluate(() => ({ calls: window.__missApiCalls, payload: JSON.parse(window.__missMessages[1].content) }));
        if (missPrompt.calls !== 1 || !missPrompt.payload.context.includes('"count":2')) throw new Error(`Merged miss actions should make one API request with aggregate count: ${JSON.stringify(missPrompt)}`);
        await page.evaluate(() => {
            window.db.worldBooks = [
                { id: 'wb-guide', position: 'guidelines', depth: 1, content: 'WORLD_GUIDELINES' },
                { id: 'wb-before', position: 'before', depth: 1, content: 'WORLD_BEFORE' },
                { id: 'wb-limit', position: 'limit_break', depth: 1, content: 'WORLD_LIMIT' },
                { id: 'wb-after', position: 'after', depth: 1, content: 'WORLD_AFTER' },
                { id: 'wb-style', position: 'before', depth: 20, content: 'CUSTOM_DIARY_STYLE' }
            ];
            window.db.cotSettings = { enabled: true, activePresetId: 'active-cot' };
            window.db.cotPresets = [{ id: 'active-cot', items: [{ enabled: true, content: 'ACTIVE_COT_STYLE' }] }];
            window.memoryJournalSourcesAllowed = () => true;
            window.db.characters[0].worldBookIds = ['wb-guide', 'wb-before', 'wb-limit', 'wb-after'];
            window.db.characters[0].journalStyleSettings = { mode: 'custom', customWorldBookIds: ['wb-style'] };
            window.db.characters[0].memoryJournals = [{ id: 'favorite', title: '收藏主题', content: 'FAVORITED_MEMORY', isFavorited: true }];
            window.resolveAuxiliaryApiConfig = feature => { window.__roleApiSource = feature; return { url: 'https://example.test/v1', key: 'test-key', model: 'test-model', provider: 'newapi' }; };
            window.buildChatApiRequest = (_config, messages) => { window.__roleMessages = messages; return { requestBody: {}, headers: {}, endpoint: 'https://example.test/v1/chat/completions' }; };
            window.fetchAiResponse = async () => JSON.stringify({ action: 'diary', title: 'TA 的时光', content: '我读到了你的分享，想把这段留在我们的空间。' });
        });
        await page.locator('.cs-tab[data-cs-view="diary"]').click();
        await page.locator('[data-cs-compose="diary"]').click();
        await page.locator('[data-cs-form="diary"] textarea').fill('这条记录允许角色阅读');
        await page.locator('[data-cs-form="diary"] input[name="shareWithCharacter"]').check();
        await page.locator('[data-cs-form="diary"] button[type="submit"]').click();
        await page.getByText('这条记录允许角色阅读').waitFor();
        await page.evaluate(() => { window.db.characters[0].history = [{ role: 'user', content: '不得进入情侣空间请求的秘密聊天文本' }]; });
        await page.locator('[data-cs-role-approve]').waitFor();
        const isolation = await page.evaluate(() => ({ source: window.__roleApiSource, messages: JSON.stringify(window.__roleMessages) }));
        if (isolation.source !== 'coupleSpace' || isolation.messages.includes('不得进入情侣空间请求的秘密聊天文本')) throw new Error('Couple-space role request used the wrong API route or included ordinary chat history');
        const promptOrder = ['WORLD_LIMIT', 'WORLD_BEFORE', 'WORLD_AFTER', 'WORLD_GUIDELINES', 'ACTIVE_COT_STYLE', 'CUSTOM_DIARY_STYLE', 'FAVORITED_MEMORY'].map(text => isolation.messages.indexOf(text));
        if (promptOrder.some(index => index < 0) || promptOrder[0] > promptOrder[1] || promptOrder[1] > promptOrder[2] || promptOrder[2] > promptOrder[3] || promptOrder[3] > promptOrder[4] || promptOrder[4] > promptOrder[5] || promptOrder[5] > promptOrder[6]) throw new Error(`Role prompt should retain read-only context order and optional sources: ${JSON.stringify(promptOrder)}`);
        await page.locator('[data-cs-role-approve]').click();
        await page.getByText('我读到了你的分享，想把这段留在我们的空间。').waitFor();
        await page.evaluate(() => {
            window.captureJournalTarget = chat => ({ chat, chatId: chat.id, chatType: 'private', archiveId: chat.activeArchiveId, history: chat.history, journals: chat.memoryJournals });
            window.saveGeneratedJournal = async (target, journal) => { target.chat.memoryJournals ||= []; target.chat.memoryJournals.push(journal); window.__promotedJournal = journal; };
        });
        await page.locator('[data-cs-promote-memory]').click();
        await page.waitForFunction(() => window.db.characters[0].memoryJournals.some(item => item.source === 'couple-space'));
        const promotion = await page.evaluate(() => {
            const journal = window.db.characters[0].memoryJournals.find(item => item.source === 'couple-space');
            return { count: window.db.characters[0].memoryJournals.length, source: journal?.source, link: journal?.coupleSpaceSource?.eventId };
        });
        if (promotion.count !== 2 || promotion.source !== 'couple-space' || !promotion.link) throw new Error(`Role diary did not retain its explicit source link: ${JSON.stringify(promotion)}`);
        await page.locator('[data-cs-compose="diary"]').click();
        await page.locator('[data-cs-form="diary"] textarea').fill('角色可以选择不回应');
        await page.locator('[data-cs-form="diary"] input[name="shareWithCharacter"]').check();
        await page.evaluate(() => { window.fetchAiResponse = async () => JSON.stringify({ action: 'no_action', title: '', content: '' }); });
        await page.locator('[data-cs-form="diary"] button[type="submit"]').click();
        await page.getByText('角色可以选择不回应').waitFor();
        await page.waitForFunction(async () => {
            const space = await window.UvUCoupleSpaceStorage.getSpace('char-1', 'archive-1');
            return (await window.UvUCoupleSpaceStorage.list('requests', space.id)).some(item => item.status === 'done' && item.outcome === 'no_action');
        });
        await page.waitForFunction(() => String(window.__toast || '').includes('暂不回应'));
        if (await page.locator('[data-cs-role-approve],[data-cs-role-reject]').count()) throw new Error('A no-action result should not be shown as a publishable draft');
        await page.evaluate(() => {
            window.prompt = () => '我也很喜欢这段分享';
            window.fetchAiResponse = async () => JSON.stringify({ action: 'comment', title: '', content: '我也很喜欢这段分享。' });
        });
        await page.locator('.cs-entry:has-text("角色可以选择不回应") [data-cs-comment]').click();
        await page.waitForFunction(async () => {
            const space = await window.UvUCoupleSpaceStorage.getSpace('char-1', 'archive-1');
            return (await window.UvUCoupleSpaceStorage.list('requests', space.id)).some(item => item.status === 'draft' && item.draft?.action === 'comment');
        });
        await page.locator('.cs-tab[data-cs-view="letters"]').click();
        await page.locator('[data-cs-role-approve]').click();
        await page.waitForFunction(async () => {
            const space = await window.UvUCoupleSpaceStorage.getSpace('char-1', 'archive-1');
            const event = (await window.UvUCoupleSpaceStorage.list('events', space.id)).find(item => item.content === '角色可以选择不回应');
            return event?.comments?.some(comment => comment.actor === 'character' && comment.content === '我也很喜欢这段分享。');
        });
        await page.locator('.cs-tab[data-cs-view="diary"]').click();
        await page.evaluate(() => {
            window.fetchAiResponse = (_config, _body, _headers, _endpoint, _stream, options) => new Promise((_resolve, reject) => {
                window.__abortSignal = options.signal;
                options.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
            });
        });
        await page.locator('[data-cs-compose="diary"]').click();
        await page.locator('[data-cs-form="diary"] textarea').fill('切换角色时要取消的互动');
        await page.locator('[data-cs-form="diary"] input[name="shareWithCharacter"]').check();
        await page.locator('[data-cs-form="diary"] button[type="submit"]').click();
        await page.waitForFunction(async () => {
            const space = await window.UvUCoupleSpaceStorage.getSpace('char-1', 'archive-1');
            return (await window.UvUCoupleSpaceStorage.list('requests', space.id)).some(item => item.status === 'processing');
        });
        await page.evaluate(() => { window.currentChatId = 'char-2'; window.currentChatType = 'private'; window.UvUCoupleSpace.setActionVisibility(); });
        await page.waitForFunction(async () => {
            const space = await window.UvUCoupleSpaceStorage.getSpace('char-1', 'archive-1');
            return (await window.UvUCoupleSpaceStorage.list('requests', space.id)).some(item => item.status === 'cancelled' && item.sourceId && window.__abortSignal?.aborted);
        });
        await page.evaluate(() => { window.currentChatId = 'char-1'; window.currentChatType = 'private'; window.UvUCoupleSpace.setActionVisibility(); });
        const metrics = [];
        for (const viewport of [{ width: 320, height: 740 }, { width: 390, height: 844 }, { width: 768, height: 1024 }]) {
            await page.setViewportSize(viewport);
            const measured = await page.evaluate(() => ({ width: document.querySelector('.cs-panel').getBoundingClientRect().width, height: document.querySelector('.cs-panel').getBoundingClientRect().height, scrollWidth: document.querySelector('.cs-panel').scrollWidth, clientWidth: document.querySelector('.cs-panel').clientWidth }));
            metrics.push({ viewport: `${viewport.width}x${viewport.height}`, ...measured });
            if (measured.width > viewport.width || measured.scrollWidth > measured.clientWidth) throw new Error(`${viewport.width}px viewport overflow: ${JSON.stringify(measured)}`);
        }
        await page.screenshot({ path: path.join(require('node:os').tmpdir(), 'uvu-couple-space-home.png'), fullPage: false });
        await page.evaluate(() => { window.currentChatType = 'group'; window.UvUCoupleSpace.setActionVisibility(); });
        if (!(await entry.isHidden())) throw new Error('Group chat entry should be hidden');
        await page.evaluate(() => { window.currentChatType = 'private'; window.UvUCoupleSpace.setActionVisibility(); });
        if (errors.length) throw new Error(`Browser errors: ${errors.join('; ')}`);
        await page.locator('.cs-tab[data-cs-view="home"]').click();
        await page.locator('.cs-header [data-cs-more]').click();
        await page.locator('[data-cs-archive]').click();
        await page.locator('.cs-overlay').waitFor({ state: 'hidden' });
        await entry.click();
        await page.locator('.cs-archive-banner').waitFor();
        if (await page.locator('[data-cs-compose]').count()) throw new Error('Archived space should not expose write actions');
        await page.locator('[data-cs-restore]').click();
        await page.locator('.cs-archive-banner').waitFor({ state: 'detached' });
        const currentPair = await page.evaluate(async () => {
            const space = await window.UvUCoupleSpaceStorage.getSpace('char-1', 'archive-1');
            window.__activeCoupleSpaceId = space.id;
            return space.id;
        });
        const activeBackup = await page.evaluate(id => window.UvUCoupleSpaceStorage.exportSpace(id), currentPair);
        await page.locator('.cs-header [data-cs-more]').click();
        const fileChooserPromise = page.waitForEvent('filechooser');
        await page.locator('[data-cs-import]').click();
        const fileChooser = await fileChooserPromise;
        await fileChooser.setFiles({ name: 'couple-space.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(activeBackup)) });
        await page.getByText('SIDE A · OUR TAPE').waitFor();
        if (await page.locator('.cs-archive-banner').count()) throw new Error('Imported copy should become the active space');
        const importedState = await page.evaluate(async () => {
            const space = await window.UvUCoupleSpaceStorage.getSpace('char-1', 'archive-1');
            return { id: space.id, status: space.status, participation: space.settings.roleParticipationEnabled };
        });
        if (importedState.status !== 'active' || importedState.participation !== false) throw new Error(`Import did not apply safe active defaults: ${JSON.stringify(importedState)}`);
        console.log(JSON.stringify({ ok: true, metrics, checks: ['entry', 'setup', 'check-in', 'tree action', 'diary', 'wish completion', 'anniversary add/edit/delete', 'future letter lock', 'letter navigation arrow directions and disabled states', 'single continuous letter scroll with one title/salutation/sign-off', 'three-stage envelope opening animation and Sound on cues', 'reverse paper-to-envelope animation and focus restoration', 'reopening resets scroll', 'reduced-motion envelope close', 'theme persistence', 'role opt-in/share', 'isolated role-generation request', 'reviewed character diary', 'explicit memory-journal promotion', 'valid no-action response', 'shared public comment queues character action', 'reviewed character comment', 'chat switch cancels an in-flight role request', 'archive readonly/restore', 'backup import with previous version archived'], errors }, null, 2));
    } finally {
        await context.close(); await browser.close(); await new Promise(resolve => server.close(resolve));
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
