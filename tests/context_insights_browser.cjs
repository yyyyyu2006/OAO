// Real app, one Chromium instance. Storage, downloads, chats and network are isolated.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { fullApp, stableUI, root } = require('./helpers/full_app_browser.cjs');
const out = process.env.UVU_BROWSER_OUTPUT_DIR || path.join(root, 'outputs', 'insights');
fs.mkdirSync(out, {recursive:true});
const width = (page, width, height = 812) => page.setViewportSize({width, height});
async function snap(page, name, selector) {
    await page.waitForFunction(() => !document.querySelector('#toast-notification.show') &&
        !document.getAnimations().some(a => a.playState === 'running' && a.effect?.getComputedTiming().endTime < 1200));
    await stableUI(page, selector);
    const bounds = await page.locator(selector).evaluate(el => ({
        left:el.getBoundingClientRect().left, right:el.getBoundingClientRect().right,
        extra:el.scrollWidth - el.clientWidth, viewport:innerWidth
    }));
    assert.ok(bounds.left >= -1 && bounds.right <= bounds.viewport + 1 && bounds.extra <= 1, name + JSON.stringify(bounds));
    await page.screenshot({ path:path.join(out, name + '.png'), animations:'disabled' });
}

async function storage(page) {
    await page.evaluate(() => {
        window.protection = false;
        Object.defineProperties(navigator.storage, {
            estimate:{configurable:true, value:async()=>({usage:94*1024**2,quota:100*1024**2})},
            persisted:{configurable:true, value:async()=>window.protection},
            persist:{configurable:true, value:async()=>window.protection=true}
        });
        switchScreen('storage-analysis-screen');
    });
    const panel = page.locator('#storage-persistence-container');
    await panel.getByText(/接近上限/).waitFor();
    assert.equal(await page.locator('#storage-health-last').textContent(), '暂无本机记录');
    await snap(page, 'after-storage', '#storage-persistence-container');
    await page.locator('#manual-persist-btn').click();
    await panel.getByText('已开启').waitFor();
    assert.ok(await page.locator('#manual-persist-btn').isHidden());
    await page.locator('[data-backup-mode=import]').click();
    const shortcut = page.locator('#storage-health-export');
    assert.ok(await shortcut.isHidden());
    await page.locator('[data-backup-mode=export]').click();
    await page.locator('#storage-export-format').selectOption('json');
    await page.locator('#storage-export-purpose').selectOption('share');
    assert.match(await shortcut.textContent(), /不含密钥/);
    assert.equal(await page.evaluate(() => {
        const original = storageApplyExportOptions;
        let delegated = false;
        const btn = document.getElementById('storage-export-btn');
        const prevent = e => { delegated = true; e.stopImmediatePropagation(); };
        btn.addEventListener('click', prevent, true);
        try {
            storageApplyExportOptions = undefined;
            document.getElementById('storage-health-export').click();
        } finally {
            storageApplyExportOptions = original;
            btn.removeEventListener('click', prevent, true);
        }
        db.apiSettings = {key:'mock-setting-for-omission'};
        return delegated;
    }), false, 'a missing export filter must not start a download');
    const download = page.waitForEvent('download');
    await shortcut.click();
    const result = await download;
    assert.match(result.suggestedFilename(), /\.json$/);
    const exported = JSON.parse(fs.readFileSync(await result.path(), 'utf8'));
    assert.equal(exported.backupManifest.includeCredentials, false);
    assert.ok(!JSON.stringify(exported).includes('mock-setting-for-omission'));
    assert.ok(exported.backupManifest.categories.includes('chats'));
    assert.ok(!JSON.stringify(exported).includes('oao.local-export.v1'));
    await panel.getByText(/^含聊天/).waitFor();
    await page.evaluate(() => {
        Object.defineProperty(navigator.storage,'estimate',{value:async()=>{throw Error('denied');}});
        Object.defineProperty(navigator.storage,'persisted',{value:undefined});
        document.querySelector('.storage-content-scroll').scrollTop = 0;
    });
    await page.locator('#storage-health-refresh').click();
    await panel.getByText('读取失败').waitFor();
    await panel.getByText('浏览器未提供').waitFor();
    await width(page, 360, 620);
    await snap(page,'storage-unavailable-360','#storage-persistence-container');
}

async function books(page) {
    await page.evaluate(() => {
        const chat = {id:'books',realName:'晴',remarkName:'晴',myName:'林禾',myPersona:'喜欢记录身边小事',persona:'喜欢音乐的学生',
            statusPanel:{enabled:true,history:[]}, maxMemory:15,history:[],worldBookIds:['a','b','first','only','gone','disabled'],memoryJournals:[]};
        db.characters = [chat];
        db.groups = [{id:'group',name:'周末读书小组',me:{nickname:'林禾',persona:'我'},members:[],maxMemory:10,
            history:[],memoryJournals:[],worldBookIds:chat.worldBookIds.slice()}];
        db.worldBooks = [
            {id:'a',position:'before',name:'城市生活与海边的约定',content:'周六以前商量看展。',depth:15,rules:{advancedEnabled:true,probability:0}},
            {id:'first',position:'before',name:'周末临时闭馆后，大家重新商量的路线和时间',content:'和小禾约好改变日期。',depth:5},
            {id:'b',name:'角色称呼',position:'after',content:'大家都喜欢喊我小禾。'},
            {id:'only',name:'私聊额外设定',position:'limit_break',content:'看展的街区有八家咖啡店。'},
            {id:'disabled',name:'未支持的插入位置',position:'unsupported',content:'不应带入'}
        ].map(b => ({...b,type:'entry'}));
        ensureAllChatArchives();
        openChatRoom(chat.id,'private'); GuideSystem.cleanup();
        window.originalBooks = JSON.stringify(db.worldBooks);
        document.getElementById('char-status-btn').click();
    });
    await page.locator('.status-token-toggle[data-token-flip]').first().click();
    const usage = page.locator('.status-token-panel .oao-context-usage');
    await usage.waitFor();
    assert.match(await usage.innerText(), /世界书/);
    await snap(page,'after-tokens','.status-token-panel');
    await page.locator('.status-token-worldbook-toggle').click();
    await page.locator('.status-token-worldbook').getByText('角色称呼').waitFor();
    await width(page, 360, 620);
    await page.locator('.status-token-worldbook').getByText('角色称呼').scrollIntoViewIfNeeded();
    await snap(page,'token-detail-360','.status-token-panel');
    await page.locator('#close-status-panel-btn').click();
    await width(page, 375);
    for (const type of ['private','group']) {
        if (type === 'group') {
            await page.evaluate(() => { openChatRoom('group','group'); GuideSystem.cleanup(); });
            await width(page, 430);
        }
        await page.locator('#chat-settings-btn').click();
        const id = '#' + type + '-worldbook-preview', panel = page.locator(id);
        await panel.locator('summary').click();
        await panel.getByText(/预计带入/).waitFor();
        const text = await panel.innerText();
        assert.ok(text.includes(type === 'private' ? '预计带入 4 条' : '预计带入 3 条'));
        assert.equal(text.includes('群聊没有破限位置'), type === 'group');
        assert.ok(text.indexOf('临时闭馆') < text.indexOf('城市生活') && text.includes('绑定已失效'));
        if (type === 'group') {
            assert.equal(await page.evaluate(() => GuideSystem.canShow(document.querySelector('#setting-group-notice'), 'guide_group_notice')), false);
        }
        await panel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
        await snap(page,type === 'private' ? 'after-books' : 'group-books-430',id);
        assert.equal(await page.evaluate(() => originalBooks === JSON.stringify(db.worldBooks)),true);
        if (type === 'private') {
            await width(page,360);
            const style = await page.addStyleTag({content:':root{--app-font-scale:1.18;--oao-accent-ink:rgb(107,65,120)}'});
            assert.equal(await panel.locator('h4').first().evaluate(el=>getComputedStyle(el).color),'rgb(107, 65, 120)');
            await snap(page,'books-theme-360',id);
            await style.evaluate(el=>el.remove());
        }
        await panel.locator('summary').click();
        await panel.locator('.oao-book-row').first().waitFor({state:'detached'});
        await page.locator('#'+type+'-bound-worldbooks-toggle').click();
        await page.locator('#'+type+'-bound-worldbooks-list .bound-wb-unbind-btn').first().waitFor();
        if (type === 'private') await page.locator('#chat-settings-screen [data-tab=setting-tab-func]').click();
        const inputPanel = page.locator('#' + type + '-context-preview');
        await inputPanel.locator('summary').click();
        await inputPanel.getByText(/发送前估算/).waitFor();
        assert.match(await inputPanel.innerText(), /世界书/);
        await inputPanel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
        await snap(page, type + '-context', '#' + type + '-context-preview');
        await inputPanel.locator('summary').click();
        if (type === 'private') {
            await page.locator('#chat-settings-screen [data-tab=setting-tab-basic]').click();
            await page.evaluate(() => {
                const chat = db.characters[0];
                chat.worldBookIds = [];
                renderBoundWorldBooks('private', chat.worldBookIds);
            });
            await panel.locator('summary').click();
            await panel.getByText(/未绑定世界书/).waitFor();
        }
    }
}

async function lists(page) {
    await page.evaluate(() => {
        const chat = {id:'one',realName:'晴',remarkName:'晴',myName:'林禾',maxMemory:15,history:[],worldBookIds:[],
            avatar:'https://image.invalid/avatar.jpg',memoryJournals:Array.from({length:120},(_,i)=>({
                id:'j'+i,title:'周末一起去海洋馆看白鲸与重新安排看展的约定 '+i,createdAt:Date.now()+i,content:'回忆日记 '+i,range:{start:1,end:2}
            }))};
        db.characters=[chat]; ensureAllChatArchives(); openChatRoom(chat.id,'private'); GuideSystem.cleanup();
        renderJournalList(); switchScreen('memory-journal-screen');
    });
    const skipCount = selector => page.locator(selector).evaluateAll(els => els.filter(el =>
        !el.checkVisibility({contentVisibilityAuto:true})).length);
    const cards = page.locator('#journal-list-container .journal-card');
    const cv = locator => locator.evaluate(el=>getComputedStyle(el).contentVisibility);
    await snap(page,'after-journal','#journal-list-container');
    assert.equal(await cv(cards.first()),'visible');
    assert.equal(await cv(cards.last()),'auto');
    const journals = await skipCount('.journal-card-title');
    assert.ok(journals > 0 && journals < 120, 'only distant journal cards should be skipped');
    await cards.nth(11).locator('.delete-journal-btn').focus();
    await page.keyboard.press('Tab');
    assert.ok(await cards.nth(12).locator('.favorite-journal-btn').evaluate(el => document.activeElement === el));
    await cards.last().locator('.journal-card-title').click();
    await page.locator('#journal-detail-title').getByText(/约定 119/).waitFor();
    await page.locator('#memory-journal-detail-screen .back-btn').click();
    await page.locator('#journal-manage-btn').click();
    assert.equal(await cv(cards.last()),'visible');
    await cards.last().click();
    await page.locator('#journal-select-count').getByText('已选 1 篇').waitFor();
    await page.locator('#journal-cancel-manage-btn').click();
    await page.evaluate(() => { db.characters[0].memoryJournals.length = 16; renderJournalList(); });
    assert.equal(await cv(cards.last()),'visible');
    await page.evaluate(() => {
        const chat = db.characters[0];
        chat.moments = Array.from({length:100},(_,i)=>({id:'p'+i,timestamp:Date.now()-1000*i,author:'晴',
            comments:[],likes:[],content:'从图书馆回来了，路过海边看见一只漂亮的小猫。'+i}));
        chat.moments[0].images = ['https://image.invalid/photo.jpg'];
        chat.moments[38].content = '这是有多段内容的长动态。'.repeat(18);
        chat.momentsSocial = UvUMoments.settings(chat);
        chat.momentsSocial.enabled = true;
        switchScreen('moments-screen');renderMomentsScreen();
    });
    const posts = page.locator('#moments-feed-container .ms-post');
    await page.waitForFunction(() => ['#moments-user-avatar','.ms-post-images img'].every(q => {
        const el = document.querySelector(q); return el?.currentSrc.startsWith('data:image/svg+xml') && el.naturalWidth;
    }));
    assert.equal(await cv(posts.nth(38)),'visible');
    assert.equal(await cv(posts.last()),'auto');
    const moments = await skipCount('.ms-post-content');
    assert.ok(moments > 0 && moments < 100, 'only distant compact posts should be skipped');
    await page.locator('.ms-post-images img').first().evaluate(el=>el.scrollIntoView({block:'center'}));
    await snap(page,'moments-image-375','#moments-feed-container');
    await page.locator('.ms-post-images img').first().click();
    await page.waitForFunction(() => document.querySelector('.ms-full-image')?.naturalWidth);
    await page.locator('.ms-overlay [data-action=close]').click();
    await posts.last().getByRole('button',{name:'评论动态'}).click();
    await page.locator('.ms-composer').waitFor();
    await snap(page,'moments-tail-375','#moments-feed-container');
    assert.equal(await page.locator('#message-area [style*="content-visibility"]').count(),0);
    console.log('Offscreen descendants skipped:', journals + '/120 journals;', moments + '/100 posts');
}

async function vectors(page) {
    await page.evaluate(async () => {
        const chat = {id:'vector',realName:'晴',myName:'林禾',maxMemory:10,history:[],
            memoryJournals:[{id:'book',title:'还书计划',content:'周五下班后去图书馆南门还书。',createdAt:Date.now()}],
            autoMemorySettings:{vectorSearchEnabled:true}};
        const favorite = {id:'fixed', title:'图书馆路线', content:'走长廊到北边书架，旁边有一棵银杏树。', isFavorited:true,createdAt:Date.now()};
        chat.memoryJournals.push(favorite);
        db.characters = [chat,{id:'other',realName:'明',myName:'林禾',maxMemory:10,history:[],memoryJournals:[]}];
        db.vectorMemoryApiSettings = {provider:'newapi',url:'https://fixture.invalid/v1',key:'fixture',embeddingModel:'fixture'};
        ensureAllChatArchives(); openChatRoom(chat.id,'private'); GuideSystem.cleanup(); await saveData();
        const r = UvURequestDiagnostics, source = chat.memoryJournals[0];
        r.setEnabled(true);
        const recallTicket = r.startRecall(chat,'private');
        r.updateRecall(recallTicket,'prepared','prepared',{prepared:1});
        const fragment = '标题：' + favorite.title + '\n内容：' + favorite.content;
        const ticket = r.begin(chat,'private',{messages:[{role:'system',content:source.content + '\n' + fragment}]},
            {blocks:{vector:source.content},vectorSources:[{id:source.id,revision:memoryRecallSourceRevision(source)}],recallTicket,
                journals:[{id:favorite.id,title:favorite.title,fragment}]});
        r.finish(ticket,'completed');
        openMemoryLibrary();
    });
    const card = page.locator('.memory-library > .feature-dialog-card');
    await card.locator('button[data-view=retrieval]').click();
    await card.locator('.oao-memory-evidence > summary').click();
    const evidence = card.locator('.oao-memory-evidence');
    const source = card.locator('.oao-evidence-source').filter({hasText:'向量来源'});
    const favorite = card.locator('.oao-evidence-source').filter({hasText:'收藏日记'});
    assert.doesNotMatch(await evidence.textContent(), /银杏树|南门/);
    await favorite.locator('summary').click();
    await favorite.getByText(/银杏树/).waitFor();
    await source.locator('summary').click();
    await source.getByText(/去图书馆南门/).waitFor();
    await evidence.evaluate(el => el.scrollIntoView({block:'center'}));
    await snap(page, 'journal-evidence-375', '.oao-memory-evidence');
    await card.locator('button[data-view=main]').click();
    await source.waitFor({state:'detached'});
    await page.evaluate(() => { db.characters[0].memoryJournals[0].localOnly=true; });
    await card.locator('button[data-view=retrieval]').click();
    await card.locator('.oao-memory-evidence > summary').click();
    await source.locator('summary').click();
    await source.getByText(/无法核对原文/).waitFor();
    assert.doesNotMatch(await source.textContent(), /南门/);
    await favorite.locator('summary').click();
    await favorite.getByText(/银杏树/).waitFor();
    await page.evaluate(() => UvURequestDiagnostics.clear(db.characters[0]));
    await evidence.getByText('本页尚无此存档的请求记录。').waitFor();
    assert.equal(await evidence.locator('blockquote').count(),0);
    await page.evaluate(() => {
        const chat = db.characters[0], j = chat.memoryJournals[1];
        const fragment = '标题：' + j.title + '\n内容：' + j.content;
        const ticket = UvURequestDiagnostics.begin(chat,'private',{messages:[{role:'system',content:fragment}]},
            {journals:[{id:j.id,title:j.title,fragment}]});
        UvURequestDiagnostics.finish(ticket,'completed');
    });
    await favorite.locator('summary').click();
    await favorite.getByText(/银杏树/).waitFor();
    await page.evaluate(() => openChatRoom('other','private'));
    await favorite.waitFor({state:'detached'});
    assert.equal(await evidence.locator('blockquote').count(),0);
    assert.equal(await evidence.evaluate(el => el.open),false);
}

(async () => {
    const app = await fullApp();
    try {
        for (const check of [storage, books, lists, vectors]) {
            if (process.argv.length > 2 && !process.argv.slice(2).includes(check.name)) continue;
            const { page, context, errors } = await app.page({viewport:{width:375,height:812}});
            page.setDefaultTimeout(5500);
            try {
                await check(page);
                assert.deepEqual(errors, []);
                console.log('PASS',check.name);
            } catch (error) {
                await page.screenshot({path:path.join(out, 'failure-'+check.name+'.png')});
                console.error(check.name, errors, error);
                process.exitCode = 1;
            } finally { await context.close(); }
        }
    } finally { await app.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
