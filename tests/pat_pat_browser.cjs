const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { fullApp, root, stableUI } = require('./helpers/full_app_browser.cjs');

(async () => {
    const app = await fullApp();
    const output = path.join(root, 'outputs/pat-pat-browser');
    fs.mkdirSync(output, { recursive: true });
    try {
        const { page, context, errors } = await app.page();
        page.setDefaultTimeout(9000);
        await page.evaluate(async () => {
            document.addEventListener('pointerdown', () => { globalRescueClickCount = 0; globalRescueLastClickTime = 0; }, true);
            const chat = {
                id: 'pat-browser-char', realName: '阿青', remarkName: '阿青', myName: '小鱼', myRemarkName: '小鱼同学',
                avatar: '', myAvatar: '', maxMemory: 20, history: [], worldBookIds: [], memoryJournals: [],
                patPatSettings: { characterEnabled: false, addressMode: 'pronoun', userSuffixes: [], selectedUserSuffix: '' }
            };
            db.characters = [chat]; db.groups = []; currentChatId = chat.id; currentChatType = 'private';
            await saveData();
            window.UvUPatPat.setupSettings();
            window.UvUPatPat.setupAction();
            loadSettingsToSidebar();
            switchScreen('chat-settings-screen');
        });
        await page.locator('.settings-tab-item[data-tab="setting-tab-func"]').click();
        await stableUI(page, '#setting-tab-func');
        await page.locator('[data-open-pat-pat]').click();
        await stableUI(page, '#pat-pat-dialog');
        assert.equal(await page.locator('[data-pat-pat-enabled]').getAttribute('role'), 'switch');
        assert.equal(await page.locator('[data-pat-pat-enabled]').getAttribute('aria-label'), null,
            'visible label supplies the switch accessible name');
        assert.equal(await page.locator('[data-pat-pat-input]').getAttribute('aria-label'), '自定义后缀');
        await page.locator('[data-pat-pat-enabled]').check();
        await page.locator('[data-pat-pat-address="nickname"]').click();

        // Mock the existing API adapter and fetch so candidate generation cannot make a paid or external call.
        await page.evaluate(() => {
            db.apiSettings = { url: 'https://mock.invalid/v1', key: 'test-only', model: 'fixture', provider: 'openai' };
            window.buildChatApiRequest = () => ({ endpoint: 'https://mock.invalid/v1/chat/completions', headers: {}, requestBody: { stream: true } });
            window.patGenerationCalls = 0;
            window.fetchAiResponse = async () => {
                window.patGenerationCalls++;
                return '["的头发","的肩膀","的手背"]';
            };
        });
        await page.locator('[data-pat-pat-generate]').click();
        await page.waitForFunction(() => document.querySelectorAll('#pat-pat-dialog [data-pat-pat-select]').length === 3);
        assert.equal(await page.locator('#pat-pat-dialog [aria-pressed="true"]').count(), 1, 'generated choices do not select themselves');
        await page.locator('#pat-pat-dialog [data-pat-pat-select]').nth(1).click();
        await page.locator('[data-pat-pat-input]').fill('的袖口');
        await page.locator('[data-pat-pat-add]').click();
        assert.equal(await page.locator('#pat-pat-dialog [data-pat-pat-select]').count(), 4);
        assert.equal(await page.locator('#pat-pat-dialog [data-pat-pat-select][aria-pressed="true"]').textContent(), '的袖口');

        const beforeSave = await page.evaluate(async () => {
            const id = 'pat-browser-char';
            const before = (await dexieDB.characters.get(id)).patPatSettings;
            function rejectFirstUpdate(_changes, key) {
                if (key !== id) return;
                dexieDB.characters.hook('updating').unsubscribe(rejectFirstUpdate);
                throw new Error('fixture IndexedDB write failure');
            }
            dexieDB.characters.hook('updating', rejectFirstUpdate);
            return before;
        });
        const save = page.locator('[data-pat-pat-save]');
        await save.click();
        await page.waitForFunction(() => document.querySelector('[data-pat-pat-status]')?.textContent.includes('草稿已保留'));
        assert.deepEqual(await page.evaluate(async () => [
            db.characters[0].patPatSettings, (await dexieDB.characters.get('pat-browser-char')).patPatSettings
        ]), [beforeSave, beforeSave]);
        assert.equal(await page.locator('[data-pat-pat-enabled]').isChecked(), true);
        assert.equal(await page.locator('[data-pat-pat-select][aria-pressed="true"]').textContent(), '的袖口');
        await save.click();
        await page.locator('#pat-pat-dialog').waitFor({ state: 'hidden' });
        assert.equal(await page.evaluate(async () => (await dexieDB.characters.get('pat-browser-char')).patPatSettings.selectedUserSuffix), '的袖口');
        console.log('PASS F-196: saved settings rolled back, draft preserved and retry persisted');
        const settings = await page.evaluate(() => structuredClone(db.characters[0].patPatSettings));
        await page.locator('[data-open-pat-pat]').click();
        const field = page.locator('[data-pat-pat-input]');
        for (let i = 0; i < 25; i++) {
            await field.fill('自定义' + i);
            await field.press('Enter');
        }
        const candidates = page.locator('[data-pat-pat-select]');
        assert.equal(await candidates.count(), 29);
        await page.evaluate(() => {
            window.fetchAiResponse = async () => {
                window.patGenerationCalls++;
                return '["候选甲","候选乙","候选丙","候选丁","候选戊"]';
            };
        });
        const generate = page.locator('[data-pat-pat-generate]');
        await generate.click();
        await page.waitForFunction(() => document.querySelectorAll('[data-pat-pat-select]').length === 30);
        assert.equal(await page.evaluate(() => window.patGenerationCalls), 2);
        await generate.click();
        assert.match(await page.locator('[data-pat-pat-status]').textContent(), /候选已满/);
        assert.equal(await page.evaluate(() => window.patGenerationCalls), 2);
        assert.equal(await candidates.count(), 30);
        await page.locator('[data-pat-pat-close]').click();
        console.log('PASS F-197: 29 candidates accept one result and 30 candidates send no request');
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => db.characters.some(character => character.id === 'pat-browser-char'));
        assert.deepEqual(await page.evaluate(() => db.characters.find(character => character.id === 'pat-browser-char').patPatSettings), settings,
            'settings and candidates survive a page reload');

        await page.evaluate(async () => {
            await openChatRoom('pat-browser-char', 'private');
            currentChatId = 'pat-browser-char'; currentChatType = 'private';
            window.UvUPatPat.setActionVisibility();
        });
        assert.equal(await page.locator('#pat-pat-action').isHidden(), false, 'manual action is available in private chat');
        await page.evaluate(() => { currentChatType = 'group'; window.UvUPatPat.setActionVisibility(); });
        const groupActionState = await page.evaluate(() => ({ type: currentChatType, buttons: [...document.querySelectorAll('#pat-pat-action')].map(button => ({ hidden: button.hidden, display: getComputedStyle(button).display })) }));
        assert.equal(groupActionState.type, 'group');
        assert(groupActionState.buttons.length > 0 && groupActionState.buttons.every(button => button.hidden), 'manual action is hidden in group chat');
        await page.evaluate(() => { currentChatType = 'private'; window.UvUPatPat.setActionVisibility(); window.GuideSystem?.cleanup(); });

        await page.locator('#toggle-expansion-btn').click();
        await page.locator('#chat-expansion-panel.visible').waitFor({ state: 'visible' });
        await page.locator('#pat-pat-action').evaluate(el => { const wrapper = el.closest('.function-swiper-wrapper'); wrapper.scrollLeft = el.closest('.function-slide').offsetLeft; });
        await page.locator('#pat-pat-action').click({ force: true });
        await page.waitForFunction(() => db.characters[0].history.some(message => message.isPatPatEvent && message.patPat?.direction === 'user-to-char'));
        const sentEvent = await page.evaluate(() => {
            const message = db.characters[0].history.findLast(item => item.isPatPatEvent && item.patPat?.direction === 'user-to-char');
            return { role: message?.role, content: message?.content, suffix: message?.patPat?.suffix, sourceReplyId: message?.patPat?.sourceReplyId };
        });
        assert.equal(sentEvent.role, 'user');
        assert.equal(sentEvent.content, '[system-display:小鱼同学拍了拍阿青的袖口]');
        assert.equal(sentEvent.suffix, '的袖口');
        assert.equal(sentEvent.sourceReplyId, null);
        await page.locator('#chat-expansion-panel.visible').waitFor({ state: 'detached' }).catch(() => {});

        await page.evaluate(() => { loadSettingsToSidebar(); switchScreen('chat-settings-screen'); });
        await page.locator('.settings-tab-item[data-tab="setting-tab-func"]').click();
        await page.locator('[data-open-pat-pat]').click();
        await stableUI(page, '#pat-pat-dialog');
        assert.equal(await page.locator('[data-pat-pat-immediate]').isChecked(), false, 'immediate response is opt-in by default');
        const frequency = page.getByRole('group', { name: '即时回应频率' });
        assert.equal(await frequency.isVisible(), false);
        await page.locator('[data-pat-pat-immediate]').check();
        assert.equal(await frequency.getByRole('radio', { name: '正常' }).isChecked(), true);
        await frequency.getByRole('radio', { name: '正常' }).focus();
        await page.keyboard.press('ArrowRight');
        assert.equal(await frequency.getByRole('radio', { name: '频繁' }).isChecked(), true);
        await page.locator('[data-pat-pat-immediate]').uncheck();
        assert.equal(await frequency.isVisible(), false);
        await page.locator('[data-pat-pat-immediate]').check();
        assert.equal(await frequency.getByRole('radio', { name: '频繁' }).isChecked(), true);
        await page.locator('[data-pat-pat-save]').click();
        await page.waitForFunction(() => db.characters[0].patPatSettings.immediateResponseEnabled === true &&
            db.characters[0].patPatSettings.immediateResponseFrequency === 'frequent');
        await page.evaluate(async () => {
            window.__realGetAiReply = window.getAiReply;
            window.__patPatImmediateCalls = [];
            window.getAiReply = (...args) => { window.__patPatImmediateCalls.push(args); };
            await openChatRoom('pat-browser-char', 'private'); currentChatId = 'pat-browser-char'; currentChatType = 'private';
            window.GuideSystem?.cleanup(); window.UvUPatPat.setActionVisibility();
        });
        await page.locator('#toggle-expansion-btn').click();
        await page.locator('#chat-expansion-panel.visible').waitFor({ state: 'visible' });
        await page.locator('#pat-pat-action').evaluate(el => { const wrapper = el.closest('.function-swiper-wrapper'); wrapper.scrollLeft = el.closest('.function-slide').offsetLeft; });
        await page.locator('#pat-pat-action').evaluate(async el => {
            const random = Math.random;
            Math.random = () => 0.6;
            try { await window.UvUPatPat.sendUserAction(); } finally { Math.random = random; }
        });
        await page.waitForFunction(() => window.__patPatImmediateCalls.length === 1);
        const trigger = await page.evaluate(() => window.__patPatImmediateCalls[0]);
        const triggerEvent = await page.evaluate(() => db.characters[0].history.findLast(item => item.isPatPatEvent && item.patPat?.direction === 'user-to-char'));
        assert.equal(trigger[4].patPatMessageId, triggerEvent.id, 'one normal reply request carries the saved event identity');
        const roleActionCases = await page.evaluate(() => {
            const chat = db.characters[0];
            const actionResponse = '看见你笑了，他替你拂去肩上的雨滴。<uvu_pat_pat>{"action":"抬手替你理了理额前的碎发"}</uvu_pat_pat>';
            const parsed = window.UvUPatPat.extractRoleAction(actionResponse, true);
            const roleEvent = window.UvUPatPat.createRoleEventMessage(chat, { action: parsed.action, sourceReplyId: 'mock-reply' });
            const roleContext = window.UvUPatPat.toModelContextMessage(roleEvent, chat).content;
            const latestUserEvent = chat.history.findLast(message => message.isPatPatEvent && message.patPat?.direction === 'user-to-char');
            const userContext = window.UvUPatPat.toModelContextMessage(latestUserEvent, chat).content;
            const deferred = window.UvUPatPat.extractImmediateResponse('<uvu_pat_pat_control>{"decision":"defer"}</uvu_pat_pat_control>', true);
            const replied = window.UvUPatPat.extractImmediateResponse('我听见了，抬头看向你。', true);
            return { parsed, roleEvent, roleContext, userContext, deferred, replied };
        });
        assert.equal(roleActionCases.parsed.action, '抬手替你理了理额前的碎发', 'character action is not constrained to a pat suffix');
        assert.equal(roleActionCases.roleEvent.patPat.direction, 'char-to-user');
        assert.equal(roleActionCases.roleEvent.patPat.initiatorId, 'pat-browser-char');
        assert.equal(roleActionCases.roleEvent.patPat.targetId, 'user_me');
        assert.match(roleActionCases.roleEvent.content, /阿青抬手替小鱼同学理了理额前的碎发/);
        assert.match(roleActionCases.roleContext, /发起者：角色（阿青）；接收者：用户（小鱼同学）/);
        assert.match(roleActionCases.userContext, /发起者：用户（小鱼同学）；接收者：角色（阿青）/);
        assert.deepEqual(roleActionCases.deferred, { content: '', defer: true }, 'the character can choose not to send a reply');
        assert.deepEqual(roleActionCases.replied, { content: '我听见了，抬头看向你。', defer: false }, 'an ordinary roleplay answer remains ordinary content');
        await page.evaluate(() => { window.getAiReply = window.__realGetAiReply; });
        await page.evaluate(() => { loadSettingsToSidebar(); switchScreen('chat-settings-screen'); });
        await page.locator('.settings-tab-item[data-tab="setting-tab-func"]').click();
        await page.locator('[data-open-pat-pat]').click();
        await stableUI(page, '#pat-pat-dialog');
        assert.equal(await frequency.getByRole('radio', { name: '频繁' }).isChecked(), true, 'saved frequency survives reopening');
        await page.locator('[data-pat-pat-enabled]').uncheck();
        await page.locator('[data-pat-pat-save]').click();
        await page.waitForFunction(() => db.characters[0].patPatSettings.characterEnabled === false);
        assert.equal(await page.evaluate(() => window.UvUPatPat.rolePrompt(db.characters[0].patPatSettings)), '', 'disabled setting produces no role instruction');
        await page.locator('[data-open-pat-pat]').click();
        await stableUI(page, '#pat-pat-dialog');
        await page.locator('#pat-pat-dialog .pat-pat-scroll').evaluate(element => { element.scrollTop = 0; });
        await page.locator('#pat-pat-dialog .pat-pat-switch').first().evaluate(toggle => { toggle.checked = true; });
        await page.waitForFunction(() => getComputedStyle(document.querySelector('#pat-pat-dialog .pat-pat-switch')).backgroundColor === 'rgb(230, 247, 255)');
        const visualState = await page.evaluate(() => {
            const toggle = document.querySelector('#pat-pat-dialog .pat-pat-switch');
            const label = document.querySelector('#pat-pat-dialog .pat-pat-row-title');
            const field = document.querySelector('#pat-pat-dialog .pat-pat-field');
            const save = document.querySelector('#pat-pat-dialog .pat-pat-save');
            return {
                toggle: { width: getComputedStyle(toggle).width, height: getComputedStyle(toggle).height },
                checked: toggle.checked,
                checkedColor: getComputedStyle(toggle).backgroundColor,
                labelSize: getComputedStyle(label).fontSize,
                fieldBorder: getComputedStyle(field).borderWidth,
                saveText: save.textContent.trim(),
                saveDisplay: getComputedStyle(save).display,
                saveWritingMode: getComputedStyle(save).writingMode,
                saveIconDisplay: getComputedStyle(save.querySelector('svg')).display,
                nestedCardBorders: [...document.querySelectorAll('#pat-pat-dialog .pat-pat-section')]
                    .map(section => getComputedStyle(section).borderWidth)
            };
        });
        assert.deepEqual(visualState.toggle, { width: '44px', height: '26px' });
        assert.equal(visualState.checkedColor, 'rgb(230, 247, 255)', 'selected toggles use the approved blue accent: '+JSON.stringify(visualState));
        assert.equal(visualState.labelSize, '16px');
        assert.equal(visualState.fieldBorder, '0px');
        assert.equal(visualState.saveText, '保存');
        assert.equal(visualState.saveDisplay, 'flex');
        assert.equal(visualState.saveWritingMode, 'horizontal-tb');
        assert.equal(visualState.saveIconDisplay, 'none');
        assert(visualState.nestedCardBorders.every(border => border === '0px'), 'panel sections stay flat without card borders');
        await page.screenshot({ path: path.join(output, 'settings-390x844.png'), animations: 'disabled' });
        for (const width of [360, 430]) {
            await page.setViewportSize({ width, height: 780 });
            const controls = await frequency.evaluate(el => {
                const track = el.querySelector('.pat-pat-segmented');
                const selected = track.querySelector('input:checked + span');
                return { height: track.offsetHeight, overflow: track.scrollWidth > track.clientWidth,
                    fillsSegment: selected.offsetWidth === selected.parentElement.offsetWidth,
                    color: getComputedStyle(selected).backgroundColor };
            });
            assert.deepEqual(controls, { height: 44, overflow: false, fillsSegment: true, color: 'rgb(230, 247, 255)' });
            await page.screenshot({ path: path.join(output, `frequency-${width}.png`), animations: 'disabled' });
        }
        await page.setViewportSize({ width: 320, height: 600 });
        const compactViewport = await page.evaluate(() => {
            const dialog = document.querySelector('#pat-pat-dialog');
            const scroll = dialog.querySelector('.pat-pat-scroll');
            const footer = dialog.querySelector('.pat-pat-footer').getBoundingClientRect();
            return {
                dialog: dialog.getBoundingClientRect().toJSON(),
                footerBottom: footer.bottom,
                scrollHeight: scroll.scrollHeight,
                clientHeight: scroll.clientHeight
            };
        });
        assert(compactViewport.dialog.left >= 0 && compactViewport.dialog.right <= 320, 'dialog fits a narrow viewport');
        assert(compactViewport.footerBottom <= 600, 'save action stays inside the short viewport');
        assert(compactViewport.scrollHeight > compactViewport.clientHeight, 'long settings content scrolls inside the dialog');
        await page.locator('#pat-pat-dialog .pat-pat-scroll').evaluate(element => { element.scrollTop = element.scrollHeight; });
        await page.screenshot({ path: path.join(output, 'settings-320x600-bottom.png'), animations: 'disabled' });

        // A late candidate response from a dismissed character must never leak into the next character's panel.
        await page.evaluate(async () => {
            db.characters.push({
                id: 'pat-browser-char-2', realName: '小青', remarkName: '小青', myName: '小鱼', myRemarkName: '小鱼同学',
                history: [], worldBookIds: [], memoryJournals: [], patPatSettings: { characterEnabled: false, addressMode: 'pronoun', userSuffixes: [], selectedUserSuffix: '' }
            });
            await saveData();
        });
        await page.locator('[data-pat-pat-close]').click();
        await page.evaluate(() => { currentChatId = 'pat-browser-char-2'; currentChatType = 'private'; loadSettingsToSidebar(); switchScreen('chat-settings-screen'); });
        await page.locator('.settings-tab-item[data-tab="setting-tab-func"]').click();
        await page.locator('[data-open-pat-pat]').click();
        await stableUI(page, '#pat-pat-dialog');
        await page.evaluate(() => {
            db.apiSettings = { url: 'https://mock.invalid/v1', key: 'test-only', model: 'fixture', provider: 'openai' };
            window.buildChatApiRequest = () => ({ endpoint: 'https://mock.invalid/v1/chat/completions', headers: {}, requestBody: { stream: true } });
            window.extractAiResponseText = () => '["的迟到候选"]';
            window.fetch = () => new Promise(resolve => { window.__resolvePatPatFetch = resolve; });
        });
        await page.locator('[data-pat-pat-generate]').click();
        await page.waitForFunction(() => typeof window.__resolvePatPatFetch === 'function');
        await page.locator('[data-pat-pat-close]').click();
        await page.evaluate(() => { currentChatId = 'pat-browser-char'; currentChatType = 'private'; loadSettingsToSidebar(); switchScreen('chat-settings-screen'); });
        await page.locator('.settings-tab-item[data-tab="setting-tab-func"]').click();
        await page.locator('[data-open-pat-pat]').click();
        await stableUI(page, '#pat-pat-dialog');
        await page.evaluate(() => window.__resolvePatPatFetch({ ok: true, status: 200, json: async () => ({ fixture: true }) }));
        await page.waitForTimeout(100);
        assert.equal(await page.locator('#pat-pat-dialog [data-pat-pat-select="的迟到候选"]').count(), 0,
            'late AI candidates stay with their original chat after switching');
        assert.deepEqual(errors, [], 'no uncaught browser errors');
        console.log('PASS pat-pat settings, mocked candidates, persistence, private-only entry, opt-in single-response trigger, and disabled prompt');
        await context.close();
    } finally { await app.close(); }
})().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
