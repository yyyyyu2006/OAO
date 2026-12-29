const assert = require('node:assert/strict');
const path = require('node:path');
const { fullApp } = require('./helpers/full_app_browser.cjs');

async function main() {
    const app = await fullApp();
    try {
        const { page, context, errors } = await app.page({ viewport: { width: 320, height: 640 } });
        page.setDefaultTimeout(6000);
        const image = {
            name: '01.png', mimeType: 'image/png',
            buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64')
        };
        await page.evaluate(async () => {
            const fixture = id => ({ id, remarkName: id, realName: id, myName: '我', persona: '测试', myPersona: '', avatar: '', activeArchiveId: 'one', history: [], maxMemory: 20, memoryJournals: [], worldBookIds: [], theme: 'blue' });
            db.characters = ['first', 'second'].map(fixture);
            db.groups = [{ ...fixture('group'), name: '群聊', theme: 'white_pink', me: { nickname: '我', avatar: '', persona: '' }, members: [] }];
            db.desktopPetSettings = { enabled: true, sizePx: 56, anchor: 'br', shape: 'circle' };
            await saveData();
            await UvULifeBus.saveSettings({ internal: true, chatContext: false });
        });
        await page.reload();
        await page.waitForFunction(() => db.characters.length === 2);
        await page.evaluate(() => openChatRoom('first', 'private'));
        const pet = page.locator('#uvu-pet-button'), menu = page.locator('#uvu-pet-menu');
        const click = name => menu.getByRole('button', { name, exact: true }).click();
        const open = async name => { await pet.click(); await click('互动'); if (name) await click(name); };
        const back = () => click('返回桌宠互动');
        const waitText = text => menu.getByText(text, { exact: true }).waitFor();
        const close = () => page.keyboard.press('Escape');

        await open('抛球接球');
        const field = menu.locator('.uvu-pet-field');
        await field.tap({ position: { x: 180, y: 35 } });
        await waitText('桌宠接住球，跑回来了。');
        await menu.getByRole('button', { name: '往左抛' }).focus();
        await page.keyboard.press('Enter');
        await waitText('桌宠正在追球…');
        await close();
        await page.waitForFunction(() => document.querySelector('[data-runner]').getAnimations().length === 0);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await open('抛球接球');
        await click('往右抛');
        await waitText('桌宠接住球，跑回来了。');
        assert.equal(await field.locator('[data-ball]').isHidden(), true);
        await back();
        await click('表情与换装');
        await menu.getByLabel('表情位置').selectOption('happy');
        await menu.getByLabel('表情图片', { exact: true }).setInputFiles(image);
        await waitText('表情图片已保存。');
        await click('使用这个表情');
        await waitText('表情已切换。');
        const saved = await pet.locator('img').getAttribute('src');
        assert.ok(saved.startsWith('data:image/webp'));
        await close();
        await page.reload();
        await pet.waitFor();
        assert.equal(await pet.locator('img').getAttribute('src'), saved);
        console.log('PASS mobile throw and keyboard directions, animation cleanup, reduced motion, uploaded expression and reload');

        await page.evaluate(() => openChatRoom('first', 'private'));
        await open('一起专注');
        await click('15 分钟');
        await menu.getByRole('timer').getByText('15:00').waitFor();
        const focus = await page.evaluate(() => ({
            id: db.desktopPetPlay.focus.id,
            owner: UvULifeBus.owner(db.characters.find(chat => chat.id === 'first'))
        }));
        await page.reload(); await pet.waitFor();
        await page.evaluate(() => openChatRoom('second', 'private'));
        await open('一起专注');
        await menu.getByRole('timer').getByText('15:00').waitFor();
        const other = await context.newPage();
        other.on('pageerror', error => errors.push(error.message));
        await other.clock.setFixedTime(new Date('2026-11-12T04:00:00Z'));
        await other.goto(app.origin);
        await other.waitForFunction(() => db.desktopPetPlay?.focus?.id);
        await page.clock.setFixedTime(new Date('2026-11-12T04:16:00Z'));
        await other.clock.setFixedTime(new Date('2026-11-12T04:16:00Z'));
        await other.reload();
        await waitText('专注完成，休息一下吧。');
        await page.waitForFunction(() => db.desktopPetPlay?.focus?.completed);
        const stats = await page.evaluate(() => db.desktopPetPlay.journal.days['2026-11-12']);
        assert.equal(stats.focus.count, 1);
        await page.waitForFunction(id => dexieDB.lifeEvents.where('type').equals('pet.interaction.created')
            .filter(event => event.payload.sessionId === id).count().then(count => count > 0), focus.id);
        const owners = await page.evaluate(async id => (await dexieDB.lifeEvents.where('type').equals('pet.interaction.created')
            .filter(event => event.payload.sessionId === id).toArray()).map(event => event.owner), focus.id);
        assert.deepEqual(owners, [focus.owner]);
        console.log('PASS F-192: after reload and switching roles, focus completion stays with the original chat and archive');
        await click('25 分钟');
        await click('取消专注');
        await waitText('已取消专注。');
        await back();
        await click('摸摸');
        await click('摸摸');
        await click('喂点心');
        await page.waitForFunction(() => {
            const day = db.desktopPetPlay?.journal?.days['2026-11-12'];
            return day?.pat?.count === 1 && day?.feed?.count === 1;
        });
        await other.close();
        await page.evaluate(async () => {
            for (let index = 1; index <= 8; index++) {
                await updateDesktopPetPlay(data => desktopPetRecordActivity(data, 'pat', Date.now() + index * 2100));
            }
        });
        await click('互动记录与装饰');
        await menu.getByLabel('佩戴装饰').selectOption('heart');
        await pet.locator('.uvu-pet-decoration').getByText('♥').waitFor();
        const backup = await page.evaluate(async () => {
            window.petBackup = await storageBuildRecoveryBackup({ settings: true });
            const modules = petBackup.modules;
            return [modules.desktopPetSettings.shape, modules.desktopPetPlay.journal.days['2026-11-12'].pat.count, storagePrepareImport({ settings: true }, modules).desktopPetPlay.decoration];
        });
        assert.deepEqual(backup, ['circle', 8, 'heart']);
        await click('清空互动记录');
        await click('确认清空并卸下装饰');
        await waitText('已记录 0 次互动');
        await page.evaluate(() => storageCommitImport({ settings: true }, petBackup.modules));
        await page.reload();
        await pet.locator('.uvu-pet-decoration').getByText('♥').waitFor();
        console.log('PASS timer reload, one cross-tab completion, cancellation, cooldown and daily cap, decoration and settings backup');

        await close();
        await page.evaluate(() => {
            db.characters[0].avatar = desktopPetDefaultArt;
            openChatRoom('first', 'private');
            document.getElementById('message-input').value = '原有草稿';
        });
        await open('会话专属桌宠');
        await menu.getByLabel('使用当前角色头像').check();
        await page.waitForFunction(() => db.desktopPetPlay.roles?.['private:first']?.avatar);
        await click('设置会话表情');
        await menu.getByLabel('表情图片', { exact: true }).setInputFiles(image);
        await waitText('表情图片已保存。');
        await click('使用这个表情');
        await waitText('表情已切换。');
        await back();
        await menu.getByLabel('快捷文字').fill('追加文字');
        await click('填入聊天输入框');
        const draft = page.locator('#message-input');
        assert.equal(await draft.inputValue(), '原有草稿 追加文字');
        assert.equal(await page.evaluate(() => db.characters[0].history.length), 0);
        await open('会话专属桌宠');
        await page.evaluate(() => openChatRoom('group', 'group'));
        await menu.waitFor({ state: 'hidden' });
        await open('会话专属桌宠');
        assert.equal(await menu.getByLabel('使用当前群聊头像').isChecked(), false);
        await click('打开会话设置');
        await page.locator('#group-settings-screen.active').waitFor().catch(error => {
            throw new Error(`Cannot open group settings. Page errors: ${errors.join(', ')}`, { cause: error });
        });
        await page.evaluate(() => openChatRoom('second', 'private'));
        await open('回复表情与动画');
        const rest = menu.getByLabel(/空闲时伸懒腰/);
        assert.equal(await rest.isChecked(),false);
        await rest.check();
        await page.waitForFunction(()=>db.desktopPetPlay.idleStages===true);
        assert.equal(await pet.locator('.uvu-pet-art').getAttribute('data-rest'),null);
        await menu.getByLabel('随聊天回复切换表情').check();
        await page.waitForFunction(() => db.desktopPetPlay.replyExpressions);
        await menu.getByLabel(/动作帧图片/).setInputFiles([image, { ...image, name: '02.png' }]);
        await waitText('已保存 2 张动作帧。');
        await click('播放动作');
        await waitText('系统已开启减少动态效果。');
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await click('播放动作');
        await waitText('动作播放完成。');
        await close();
        const state = () => pet.locator('.uvu-pet-art').getAttribute('data-reply');
        async function markReply(outcome) {
            await page.evaluate(() => {
                const chat = db.characters[1];
                window.petTestRequest = { chat, chatType: 'private', history: chat.history, archiveId: chat.activeArchiveId, controller: new AbortController() };
                chatGenerationRequests.add(petTestRequest);
                refreshChatGenerationUI();
            });
            await page.waitForFunction(() => document.querySelector('#uvu-pet-button .uvu-pet-art').dataset.reply === 'running');
            await page.evaluate(result => {
                if (result === 'completed') petTestRequest.history.push({ id: 'reply', role: 'assistant', content: '完成' });
                if (result === 'cancelled') petTestRequest.controller.abort();
                chatGenerationRequests.delete(petTestRequest);
                refreshChatGenerationUI();
            }, outcome);
            await page.waitForFunction(value => document.querySelector('#uvu-pet-button .uvu-pet-art').dataset.reply === value, outcome);
        }
        await markReply('completed');
        await markReply('cancelled');
        await markReply('failed');
        await open('表情与换装');
        await menu.getByLabel('表情位置').selectOption('angry');
        await menu.getByLabel('表情图片', { exact: true }).setInputFiles(image);
        await waitText('表情图片已保存。');
        await back();
        await click('回复表情与动画');
        const emotion = menu.getByLabel('按回复文字自动换表情');
        assert.equal(await emotion.isChecked(), false);
        await emotion.check();
        await page.waitForFunction(() => db.desktopPetPlay.emotionExpressions === true);
        await close();
        const angryArt = await page.evaluate(() => db.desktopPetPlay.expressions.angry);
        await page.evaluate(async () => {
            // Keep the happy and angry slots visually distinguishable in this fixture.
            await updateDesktopPetPlay(data => ({ ...data, expressions: { angry: data.expressions.angry }, expression: 'default' }));
        });
        const modelReady = page.waitForResponse(response => response.url().endsWith('/assets/desktop-pet/emotion-v1.json') && response.ok());
        await page.evaluate(() => {
            const chat = db.characters[1];
            const request = { chat, chatType: 'private', history: chat.history, archiveId: chat.activeArchiveId, controller: new AbortController() };
            chatGenerationRequests.add(request);
            refreshChatGenerationUI();
            window.finishPetEmotion = () => {
                chat.history.push({ id: 'emotion-text', role: 'assistant', content: '[second的消息：你怎么能这样骗我！气死我了！]', timestamp: Date.now() });
                renderMessages(false, true);
                chatGenerationRequests.delete(request);
                refreshChatGenerationUI();
            };
        });
        await page.waitForFunction(() => document.querySelector('#uvu-pet-button .uvu-pet-art').dataset.reply === 'running');
        await page.evaluate(() => finishPetEmotion());
        await modelReady;
        await page.waitForFunction(expected => document.querySelector('#uvu-pet-button img').getAttribute('src') === expected, angryArt);
        console.log('PASS real Chinese emotion model changes the pet image after a rendered reply');
        await page.evaluate(() => openChatRoom('first', 'private'));
        await page.waitForFunction(() => !document.querySelector('#uvu-pet-button .uvu-pet-art').dataset.reply);
        assert.equal(await state(), null);
        await page.evaluate(() => {
            const service = desktopPetFocusPush;
            service.supportsPush = () => true;
            service.prepare = async () => {};
            service.enable = async () => { throw new Error('请在浏览器设置中允许通知。'); };
            window.petPushCalls = [];
            service.schedule = async timer => petPushCalls.push(['schedule', timer.id, timer.endsAt]);
            service.cancel = async timer => petPushCalls.push(['cancel', timer.id]);
        });
        await open('一起专注');
        const push = menu.getByLabel('关闭网页后也提醒');
        assert.equal(await push.isChecked(), false);
        await push.check();
        await click('15 分钟');
        await waitText('请在浏览器设置中允许通知。');
        assert.equal(await page.evaluate(() => db.desktopPetPlay?.focus?.push), undefined);
        await page.evaluate(() => { desktopPetFocusPush.enable = async () => ({ endpoint: 'fixture' }); });
        await click('15 分钟');
        await waitText('已登记系统通知。到点后可在网页外收到提醒。');
        await click('取消专注');
        await waitText('已取消专注。');
        const calls = await page.evaluate(() => petPushCalls);
        assert.equal(calls.length, 2);
        assert.deepEqual(calls[1], ['cancel', calls[0][1]]);
        await close();
        assert.deepEqual(errors, []);
        if (process.env.UVU_BROWSER_OUTPUT_DIR) {
            await open();
            await page.screenshot({ path: path.join(process.env.UVU_BROWSER_OUTPUT_DIR, 'desktop-pet-complete-320.png') });
        }
        console.log('PASS private/group isolation, draft without send, local frames and generation state reset');
        await context.close();
    } finally {
        await app.close();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
