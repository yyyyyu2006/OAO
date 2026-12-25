// No real accounts, site storage, remote images or notification/backup services.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { fullApp, stableUI, root } = require('./helpers/full_app_browser.cjs');
const runtime = require('./helpers/browser_runtime.cjs');
const out = path.join(process.env.UVU_TEST_OUTPUT_DIR || path.join(root, 'outputs'), 'startup-recovery');
fs.mkdirSync(out, {recursive:true});

async function startup(app) {
    const libs = runtime.assetMap(fs.readFileSync(path.join(root,'index.html'),'utf8'));
    const context = await app.browser.newContext({viewport:{width:375,height:812}, isMobile:true, hasTouch:true, serviceWorkers:'block'});
    await context.route('**/*', route => {
        const url = route.request().url();
        if (libs.has(url)) return route.fulfill({path:libs.get(url),contentType:'application/javascript'});
        return url.startsWith(app.origin) || /^(data|blob):/.test(url) ? route.continue() : route.abort();
    });
    await context.addInitScript(() => {
        if (window !== window.top) return;
        Object.defineProperty(navigator.storage, 'persisted', {value:async()=>localStorage.getItem('storage_persist_prompted')
            ? false : new Promise(resolve => { window.finishPersistenceRead = () => resolve(false); })});
        Object.defineProperty(navigator.storage, 'persist', {value:async()=>true});
        window.stacked = false;
        new MutationObserver(() => {
            if (document.querySelectorAll('#update-log-modal.visible, #persistence-modal.visible, .guide-overlay.visible').length > 1) window.stacked = true;
        }).observe(document, {subtree:true,childList:true,attributes:true,attributeFilter:['class']});
    });
    const page = await context.newPage(), dialogs = [], errors = [];
    page.setDefaultTimeout(5000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', async d => { dialogs.push(d.message()); await d.dismiss(); });
    page.on('response', response => {
        if (response.url().startsWith(app.origin) && response.status() >= 400) errors.push(response.url());
    });
    await page.goto(app.origin, {waitUntil:'domcontentloaded'});
    await page.locator('#update-log-modal.visible').waitFor();
    const anchor = await page.evaluate(async () => {
        await dataPersistenceQueue;
        const row = await dexieDB.globalSettings.get('backupReminderSettings');
        return { start: db.backupReminderSettings.lastReminderTime, stored: row?.value.lastReminderTime };
    });
    assert.ok(anchor.start > 0 && anchor.stored === anchor.start, 'first-run interval is persisted');
    await page.locator('#close-update-log-modal').click({timeout:15000});
    await page.waitForFunction(() => !!window.finishPersistenceRead);
    assert.equal(await page.evaluate(() => runStartupPrompts(() => {}) === startupQueue), true);
    await page.evaluate(() => GuideSystem.show(document.querySelector('#home-screen .app-icon[data-target="chat-list-screen"]'),
        { text:'打开聊天列表', position:'bottom' }, 'guide_startup_test'));
    await stableUI(page, '.guide-overlay.visible');
    await page.evaluate(() => window.finishPersistenceRead());
    await stableUI(page, '.guide-overlay.visible');
    assert.equal(await page.locator('#persistence-modal').count(), 0, 'slow storage may not displace an active guide');
    await page.evaluate(() => {
        const dialog = document.createElement('dialog');
        dialog.id = 'test-foreground';
        document.body.append(dialog);
        dialog.show();
    });
    await page.locator('.guide-btn-primary').tap();
    await page.waitForFunction(() => !document.querySelector('.guide-overlay.visible'));
    assert.equal(await page.locator('#persistence-modal').count(), 0, 'wait for the remaining foreground dialog');
    await page.evaluate(() => document.getElementById('test-foreground').close());
    await stableUI(page, '#persistence-modal.visible');
    await page.screenshot({path:path.join(out,'persistence-375.png')});
    assert.equal(await page.evaluate(() => window.stacked), false);
    assert.deepEqual(dialogs, []);
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'persist-allow-btn');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !startupPromptsPending);
    await page.evaluate(() => checkBackupReminder());
    assert.deepEqual(dialogs, [], 'no three-day warning for a new install');
    await page.evaluate(async () => {
        db.backupReminderSettings.lastReminderTime = Date.now() - 4*86400000;
        await checkBackupReminder();
        await checkBackupReminder();
    });
    assert.equal(dialogs.length, 1);
    assert.match(dialogs[0], /备份提醒/);
    const beforeReload = await page.evaluate(() => db.backupReminderSettings.lastReminderTime);
    await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForFunction(() => document.getElementById('message-area')?.dataset.replyGesturesBound==='true');
    assert.equal(await page.evaluate(() => db.backupReminderSettings.lastReminderTime), beforeReload);
    await page.waitForFunction(() => [...document.querySelectorAll('#home-screen img')].every(i => i.complete && i.naturalWidth));
    await stableUI(page,'#home-screen');
    const broken = await page.evaluate(() => [...document.images].filter(i => i.getAttribute('src')?.startsWith('https://i.postimg.cc/') && !i.naturalWidth).map(i=>i.id || i.alt));
    assert.deepEqual(broken, []);
    assert.equal(await page.locator('#home-image-retry').isVisible(), false);
    await page.screenshot({path:path.join(out,'home-375.png')});
    await page.evaluate(() => { document.getElementById('moments-cover-img').src = MOMENT_PLACEHOLDER_IMAGES[0]; });
    await page.waitForFunction(() => {
        const cover = document.getElementById('moments-cover-img');
        return cover.naturalWidth && cover.currentSrc.endsWith('assets/home/default-photo.jpg');
    });
    const icon = page.locator('#home-screen .app-icon[data-target="chat-list-screen"] img').first();
    assert.ok(await icon.evaluate(el => el.src.startsWith('https://i.postimg.cc/') && el.currentSrc.startsWith('data:image/svg+xml')));
    await icon.evaluate(el => { el.src = 'assets/home/default-avatar.jpg'; });
    await page.waitForFunction(() => document.querySelector('#home-screen .app-icon[data-target="chat-list-screen"] img').currentSrc.endsWith('default-avatar.jpg'));
    assert.equal(await icon.getAttribute('srcset'), null, 'later custom image replaces fallback');
    await page.evaluate(() => { db.customIcons['chat-list-screen']='https://images.test/my-signed-icon.png?v=123'; setupHomeScreen(); });
    await page.locator('#home-image-retry').waitFor({state:'visible'});
    assert.equal(await icon.getAttribute('src'), 'https://images.test/my-signed-icon.png?v=123');
    await page.evaluate(() => { delete db.customIcons['chat-list-screen']; setupHomeScreen(); });
    await page.locator('#home-image-retry').waitFor({state:'hidden'});
    await page.evaluate(() => {
        document.getElementById('pc-avatar').src = '';
        document.getElementById('mp-panel-char-avatar').src = 'https://images.test/unavailable-persona.jpg';
        document.getElementById('moments-cover-img').src = 'https://images.test/unavailable.jpg';
    });
    await page.waitForFunction(() => ['pc-avatar', 'mp-panel-char-avatar', 'moments-cover-img'].every(id => {
        const el = document.getElementById(id);
        return el.currentSrc.startsWith('data:image/svg+xml,') && el.naturalWidth > 0;
    }));
    assert.equal(await page.locator('#pc-avatar').getAttribute('src'), '');
    assert.equal(await page.locator('#moments-cover-img').getAttribute('src'), 'https://images.test/unavailable.jpg');
    await page.evaluate(() => { document.getElementById('pc-avatar').src = 'assets/home/default-friend.jpg'; });
    await page.waitForFunction(() => document.getElementById('pc-avatar').currentSrc.endsWith('default-friend.jpg'));
    assert.equal(await page.locator('#pc-avatar').getAttribute('srcset'), null);
    console.log('PASS fresh install, ordered dialogs, reminder clock + reload, offline default icons and custom retries');
    return {page, errors, dialogs};
}

async function tutorial(page) {
    const groups = page.locator('#tutorial-content-area .tutorial-item');
    for (const [name, step] of [['写在前面','备份数据'], ['软件介绍','API 地址'], ['404','AI 回复'], ['404-群聊','选择群成员']]) {
        const header = page.getByRole('button', {name, exact:true});
        const section = groups.filter({has:header});
        await header.tap();
        await section.getByText(step,{exact:false}).waitFor();
        await section.locator('img').first().waitFor({state:'detached'});
        assert.equal(await section.locator('.tutorial-content p').count(), 1, name + ' has a single offline guide');
        assert.ok(await section.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    }
    await page.getByRole('button',{name:'写在前面',exact:true}).scrollIntoViewIfNeeded();
    await page.waitForFunction(() => !document.querySelector('#toast-notification.show'));
    await page.screenshot({path:path.join(out,'tutorial-offline-375.png')});
    // A failed page must not replace another page that loaded successfully.
    await page.route('**/VvsJRh6q/IMG-20250713-162647.jpg',route => route.fulfill({
        path:path.join(root,'assets/home/default-photo.jpg'), contentType:'image/jpeg'
    }));
    await page.evaluate(() => renderTutorialContent());
    await page.getByRole('button',{name:'软件介绍',exact:true}).tap();
    const partial = page.locator('.tutorial-item.open .tutorial-content');
    await partial.getByText('API 地址',{exact:false}).waitFor();
    await page.waitForFunction(() => {
        const imgs = document.querySelectorAll('.tutorial-item.open .tutorial-content img');
        return imgs.length === 1 && imgs[0].naturalWidth > 0;
    });
    console.log('PASS tutorial: nine unavailable images in four sections + mixed loading');
}

async function navigation(page) {
    for (const id of ['chat-list-screen','storage-analysis-screen','customize-screen','world-book-screen','tutorial-screen','widget-market-screen','api-settings-screen']) {
        await page.evaluate(() => { GuideSystem.cleanup(); switchScreen('home-screen'); });
        const icon = page.locator('#home-screen .app-icon[data-target="'+id+'"]').first();
        const before = await page.evaluate(() => screenRequestId);
        await icon.tap();
        await page.locator('#'+id+'.active').waitFor();
        assert.equal(await page.evaluate(() => screenRequestId) - before, 1, id+' uses one navigation');
        if (id==='customize-screen') assert.ok(await page.locator('#customize-form .kkt-item').count());
        if (id==='tutorial-screen') await tutorial(page);
    }
    const stream = page.locator('label.kkt-switch:has(#stream-switch) .kkt-slider').first();
    for (let i=0;i<6;i++) await stream.tap();
    const heading=page.locator('#api-settings-screen h1.title');
    for (let i=0;i<5;i++) await heading.tap();
    assert.equal(await page.locator('#global-rescue-panel').count(),0);
    await page.evaluate(() => { db.globalCss = '.message-bubble { letter-spacing: 1px; }'; applyGlobalCss(db.globalCss); });
    await page.locator('#api-url').focus();
    await page.keyboard.press('Tab');
    assert.ok(await page.locator('#api-key').evaluate(el => el.matches(':focus-visible') && getComputedStyle(el).boxShadow!=='none'));
    await page.evaluate(() => switchScreen('home-screen'));
    await stableUI(page,'#home-screen');
    const point = await page.evaluate(() => {
        for (let y=20; y<innerHeight; y+=8) for (let x=8;x<innerWidth;x+=12) {
            const el = document.elementFromPoint(x,y);
            if (el?.matches('#home-screen,.home-screen-swiper,.home-screen-page,.home-grid-layout,.page-indicator')) return {x,y};
        }
    });
    assert.ok(point,'there is a tappable blank area');
    for (let i=0;i<4;i++) await page.touchscreen.tap(point.x,point.y);
    assert.equal(await page.locator('#global-rescue-panel').count(),0);
    await page.touchscreen.tap(point.x,point.y);
    await page.locator('#rescue-cancel-btn').tap();
    assert.match(await page.evaluate(() => db.globalCss), /message-bubble/);
    await page.evaluate(() => { isHomeEditMode = true; });
    await page.locator('#home-screen .app-icon[data-target="chat-list-screen"]').first().tap();
    assert.equal(await page.locator('#home-screen').isVisible(),true);
    await page.evaluate(() => { isHomeEditMode = false; });
    console.log('PASS single navigation ×7, edit lock, API focus, rapid switches, five real background taps + safe cancel');
}

async function clearPeek(page) {
    await page.evaluate(async () => {
        const avatar = 'assets/home/default-avatar.jpg';
        db.characters = ['小甲','小乙'].map((realName,i) => ({id:i?'b':'a', realName, remarkName:realName, myName:'我', avatar, myAvatar:avatar,
            persona:'', maxMemory:20, worldBookIds:[], history:[{id:'m'+i,role:'user',content:'周六一起去图书馆',timestamp:Date.now()}],
            memoryJournals:[], peekScreenSettings:{generationCounts:{cart:4}}, peekData:{memos:{memos:[{title:'模拟便签'+i,content:'仅供测试'}]}}}));
        ensureAllChatArchives();
        openChatRoom('a','private'); GuideSystem.cleanup();
        await addManualCharacterMemo(db.characters[0],{fact:'仅属于小甲的事实记录',content:''});
        renderPeekScreen(); switchScreen('peek-screen');
    });
    await page.locator('#peek-settings-btn').tap();
    const clear = page.locator('#clear-peek-data-btn');
    await clear.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => [...document.querySelectorAll('.peek-settings-content img')].every(i=>i.naturalWidth));
    await page.waitForFunction(() => !document.querySelector('#toast-notification.show'));
    await stableUI(page, '#peek-wallpaper-modal.visible');
    await page.screenshot({path:path.join(out,'peek-settings-375.png')});
    const peek = () => page.evaluate(() => db.characters.map(c => Object.keys(c.peekData).length));
    const confirms = [];
    let consent = false;
    page.removeAllListeners('dialog');
    page.on('dialog', async d => { confirms.push(d.message()); await (consent ? d.accept() : d.dismiss()); });
    await clear.tap();
    assert.match(confirms[0],/小甲.*当前存档/);
    assert.deepEqual(await peek(),[1,1]);
    consent = true;
    await page.evaluate(() => { currentChatId = 'b'; });
    await clear.tap();
    await page.evaluate(() => { currentChatId = 'a'; generatingPeekApps.add('memos'); });
    await clear.tap();
    assert.equal(confirms.length,1);
    assert.deepEqual(await peek(),[1,1]);
    await page.evaluate(() => {
        generatingPeekApps.clear();
        const fail = () => { throw new Error('test storage failure'); };
        dexieDB.characters.hook('updating', fail);
        window.allowWrite = () => dexieDB.characters.hook('updating').unsubscribe(fail);
    });
    await clear.tap();
    await page.waitForFunction(() => !document.querySelector('#clear-peek-data-btn').disabled);
    assert.deepEqual(await peek(),[1,1]);
    await page.evaluate(() => window.allowWrite());
    await clear.tap();
    await page.waitForFunction(() => !document.querySelector('#clear-peek-data-btn').disabled);
    assert.equal(confirms.length,3);
    assert.deepEqual(await peek(),[0,1]);
    const saved = await page.evaluate(async () => {
        const [a,b] = await dexieDB.characters.bulkGet(['a','b']);
        return [Object.keys(a.peekData).length, b.peekData.memos.memos[0].title, a.peekScreenSettings.generationCounts.cart,
            a.history[0].content, a.characterMemos.notes[0].fact];
    });
    assert.deepEqual(saved,[0,'模拟便签1',4,'周六一起去图书馆','仅属于小甲的事实记录']);
    console.log('PASS clear peek: cancel, stale role, in-progress generation, failed write rollback, confirmed persisted isolation');
}

(async () => {
    const app = await fullApp();
    try {
        const {page,errors} = await startup(app);
        if (!process.argv.includes('--startup-only')) {
            await navigation(page);
            await clearPeek(page);
        }
        assert.deepEqual(errors,[]);
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode=1; });
