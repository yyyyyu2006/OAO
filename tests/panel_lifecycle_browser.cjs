'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { fullApp, stableUI } = require('./helpers/full_app_browser.cjs');

async function checkClock(page) {
    const result = await page.evaluate(async () => {
        await initBuiltInWidgets();
        const clock = db.widgetTemplates.find(t => t.id === 'builtin-top-panel-4x2');
        const current = clock.js;
        const old = current.slice(0, current.indexOf('\nconst script =')) + '\nsetInterval(updateClock, 1000);\nupdateClock();';
        const custom = old + '\n// 我的时钟';
        clock.js = custom;
        await initBuiltInWidgets();
        const preserved = clock.js === custom;
        const migrated = [];
        for (const js of [old, old.replace(/updateClock/g,'updateClock_{{id}}')]) {
            clock.js = js;
            await initBuiltInWidgets();
            migrated.push(clock.js === current);
        }
        const start = window.setInterval, stop = window.clearInterval, timers = new Set(), counts = [];
        window.setInterval = (fn,ms,...args) => {
            const id = start(fn,ms,...args);
            if (ms === 1000 && fn.name === 'updateClock') timers.add(id);
            return id;
        };
        window.clearInterval = id => { timers.delete(id); stop(id); };
        try {
            const id = 'custom-widget-clock-test';
            db.addedWidgets = [{id,templateId:clock.id,vars:{}}];
            db.homeLayoutPages = [[id]];
            db.homeLayoutOrder = [id];
            setupHomeScreen();
            const time = document.getElementById('time-display-' + clock.id).innerText;
            setupHomeScreen();
            await Promise.resolve();
            counts.push(timers.size);
            for (const type of ['pagehide','pageshow','pageshow']) {
                window.dispatchEvent(new PageTransitionEvent(type,{ persisted:true }));
                counts.push(timers.size);
            }
            db.addedWidgets = [];
            setupHomeScreen();
            await Promise.resolve();
            window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
            counts.push(timers.size);
            return {counts,time,preserved,migrated};
        } finally { window.setInterval = start; window.clearInterval = stop; }
    });
    assert.equal(result.preserved,true);
    assert.deepEqual(result.migrated,[true,true]);
    assert.match(result.time,/^\d\d:\d\d$/);
    assert.deepEqual(result.counts,[1,0,1,1,0]);
    console.log('PASS stock clock migration, custom template, redraw, page cache and removal');
}

(async () => {
    const app = await fullApp();
    try {
        const {page,errors} = await app.page({viewport:{width:375,height:760},reducedMotion:'reduce'});
        page.setDefaultTimeout(5000);
        const shot = async name => {
            if (process.env.UVU_BROWSER_OUTPUT_DIR) await page.screenshot({path:path.join(process.env.UVU_BROWSER_OUTPUT_DIR, 'after-' + name + '.png')});
        };
        let now = Date.parse('2026-11-12T04:00:00Z');
        const tap = async selector => {
            await page.clock.setFixedTime(new Date(now += 1000));
            await page.locator(selector).tap();
        };
        await checkClock(page);
        await page.evaluate(async () => {
            db.characters = ['a','b'].map(id => ({id,realName:'朋友'+id,myName:'我',avatar:'assets/home/default-avatar.jpg',
                history:[{id:'first',role:'assistant',content:'[朋友的消息：今天的晚饭怎么样？]',timestamp:Date.now()}],memoryJournals:[],worldBookIds:[]}));
            await saveData();
            openChatRoom('a','private');
            GuideSystem.cleanup();
            startQuoteReply('first');
            await UvUCoupleSpace.open();
        });
        const notify = id => page.evaluate(id => showIncomingMessageNotifications(db.characters.find(c => c.id === id),
            [{id:String(Date.now()),role:'assistant',content:'[朋友的消息：要一起看今天的日落吗？]'}],id,'private'),id);
        const card = '.incoming-message-toast';
        await notify('a');
        await stableUI(page,card);
        await shot('notification');
        await tap(card);
        assert.equal(await page.locator('.cs-overlay').isVisible(),false);
        assert.equal(await page.locator('#reply-preview-bar').isVisible(),true);
        await page.evaluate(async () => {
            cancelQuoteReply();
            await UvUCoupleSpaceStorage.createSpace({characterId:'a',archiveId:db.characters[0].activeArchiveId || 'default',startDate:'2025-01-01'});
            await UvUCoupleSpace.open();
        });
        await tap('.cs-shortcuts [data-cs-view="letters"]');
        await tap('[data-cs-compose="letter"]');
        await page.locator('[name="letterContent"]').fill('还没写完的信');
        await notify('b');
        await tap(card); // default dialog handler declines
        assert.equal(await page.locator('[name="letterContent"]').inputValue(),'还没写完的信');
        assert.ok(await page.evaluate(() => document.body.classList.contains('cs-open') && currentChatId === 'a'));
        page.removeAllListeners('dialog');
        page.on('dialog',d => d.accept());
        await notify('b');
        await tap(card);
        assert.ok(await page.evaluate(() => !document.body.classList.contains('cs-open') && currentChatId === 'b'));
        console.log('PASS notification above couple space, original quote retained, draft cancel and confirm');
        const theme = await page.addStyleTag({content:':root{--oao-surface:#1b2025;--oao-fill:#323942;--oao-fill-strong:#353d47;--oao-ink:#edf1f5;--oao-ink-2:#c9d1df;--oao-line:#4b5260;--oao-accent-fill:#30536d;--oao-accent-ink:#c6e3ff;--oao-accent-soft:#384c60}'});
        await page.evaluate(() => {
            db.environmentSettings={enabled:false,userLocation:{name:'上海',countryCode:'CN',timezone:'Asia/Shanghai',latitude:31.23,longitude:121.47}};
            db.characters[1].environmentProfile={charLocation:{name:'东京',countryCode:'JP',timezone:'Asia/Tokyo',latitude:35.68,longitude:139.69}};
            window.L={map:()=>({fitBounds(){},setView(){},invalidateSize(){},remove(){}}),gridLayer:()=>({on(){return this},addTo(){return this}}),divIcon:o=>o,marker:()=>({addTo(){return this}})};
            UvULocationMap.open(db.characters[1]);
        });
        const panel = '.uvu-location-map';
        await stableUI(page,panel);
        await shot('map');
        for (const selector of [panel,panel+' .message-forward-header']) {
            assert.equal(await page.locator(selector).evaluate(e => getComputedStyle(e).backgroundColor),'rgb(27, 32, 37)');
        }
        await tap('.location-map-load');
        await tap('.location-map-expand');
        await stableUI(page,'.location-map-expanded');
        await shot('expanded-map');
        const fits = selector => page.locator(selector).evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= document.documentElement.clientWidth + 1);
        assert.ok(await fits(panel));
        await page.setViewportSize({width:1024,height:710});
        await page.addStyleTag({content:'html {overflow-y:scroll;scrollbar-gutter:stable}'});
        assert.ok(await fits(panel));
        await tap('.location-map-expanded-back');
        await page.evaluate(() => document.getElementById('shared-location-map').dismissForward());
        await theme.evaluate(el => el.remove());
        await page.evaluate(() => openMemoryDecaySettings());
        await stableUI(page,'.memory-decay-overlay');
        assert.ok(await fits('.memory-decay-overlay'));
        await tap('.memory-decay-help-open');
        assert.ok(await fits('.memory-decay-help-dialog'));
        await tap('.memory-decay-help-dialog [data-action="close"]');
        await tap('#memory-decay-dialog [data-action="close"]');
        console.log('PASS dark sheet and map, expanded map and decay dialogs with desktop scrollbar');
        await page.setViewportSize({width:360,height:690});
        await page.evaluate(() => openMcpSettings());
        await stableUI(page,'.mcp-workspace-summary');
        await page.locator('.mcp-workspace-summary strong').evaluate(e => e.textContent='128 项服务 · 1024 个已发现工具（含工作区和当前角色可用工具）');
        assert.ok(await fits('.mcp-workspace-summary'));
        await tap('[aria-label="网格视图"]');
        await tap('[aria-label="列表视图"]');
        await shot('mcp');
        assert.deepEqual(errors,[]);
        console.log('PASS narrow MCP summary and view buttons');
    } finally { await app.close(); }
})().catch(e => {console.error(e);process.exitCode=1;});
