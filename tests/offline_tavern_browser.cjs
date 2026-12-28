const {fullApp}=require('./helpers/full_app_browser.cjs');
const assert=require('node:assert/strict');
const path=require('node:path');
(async()=>{
    const site=await fullApp();
    try {
        const {page,errors}=await site.page({viewport:{width:360,height:730}});
        page.setDefaultTimeout(6000);
        const at=s=>page.locator('#oao-offline-screen').locator(s);
        const click=s=>at(s).first().click();
        const wait=fn=>page.waitForFunction(fn);
        const shot=async name=>{
            if (!process.env.OAO_OFFLINE_OUTPUT) return;
            await page.waitForTimeout(350);
            await page.screenshot({path:path.join(process.env.OAO_OFFLINE_OUTPUT,name+'.png')});
        };
        const packets=[];
        await page.route('**/mock-story/**',async route=>{
            packets.push(route.request().postDataJSON().messages);
            await route.fulfill({json:{choices:[{message:{content:'收到。'},finish_reason:'stop'}],usage:{prompt_tokens:80,completion_tokens:5}}});
        });
        await page.evaluate(async()=>{
            db.characters=[{id:'lin',realName:'林舟',myName:'阿宁',activeArchiveId:'main',persona:'店主',myPersona:'顾客',
                history:[],memoryJournals:[],worldBookIds:[],maxMemory:20,archives:[{id:'main',name:'相识',data:{}}],
                characterCardSource:{data:{first_mes:'**开门** 旧书店\n<details><summary>天气</summary>晴</details>',
                    system_prompt:'从林舟视角 {{original}}',extensions:{regex_scripts:[
                        {scriptName:'招牌',findRegex:'旧书店',replaceString:'新书店',placement:[2],markdownOnly:true},
                        {scriptName:'请求',findRegex:'旧书店',replaceString:'小书店',placement:[2],promptOnly:true}]}}}}];
            await saveData();
            db.apiSettings={provider:'newapi',url:location.origin+'/mock-story',key:'fixture',model:'test',streamEnabled:false};
        });
        await page.locator('[data-id="app-offline"] .app-icon').click();
        await click('#optBtn');
        await click('#optMenu [data-action="new"]');
        await at('.opening-preview').waitFor();
        await at('.opening-preview').getByText(/新书店/).first().waitFor({state:'attached'});
        await at('.opening-preview strong').waitFor();
        await at('.opening-preview details').waitFor();
        await click('[data-open="raw"]');
        assert.match(await at('.opening-preview').textContent(),/旧书店/);
        await click('[data-open="raw"]');
        await shot('opening');
        await click('#sheetApply');
        await at('[data-mes="0"]').waitFor();
        await at('[data-mes="0"] strong').waitFor();
        await at('[data-mes="0"] details').waitFor();
        assert.match(await at('[data-mes="0"] .mes-text').innerText(),/新书店/);
        await click('[data-drawer="preset"]');
        await shot('preset');
        await click('[data-action="tavern"]');
        assert.ok(await at('#st-cardMain').isDisabled());
        for (const key of ['tavern','cardMain','keepTrace','promptRegex']) await at('#st-'+key).check({force:true});
        for (const width of [320,360,768]) {
            await page.setViewportSize({width,height:730});
            await shot('settings'+width);
            assert.ok(await at('#sheet').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
        }
        await click('#sheetApply');
        await at('#overlay').waitFor({state:'hidden'});
        await click('.preset-list summary');
        await click('[data-action="editEntry"]');
        await at('#tr-normal').check({force:true});
        await at('#tr-swipe').check({force:true});
        await at('#tr-regenerate').check({force:true});
        await page.setViewportSize({width:360,height:760});
        await at('#pForbid').scrollIntoViewIfNeeded();
        await shot('triggers');
        const positions=await at('.trigger-options .track').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().right));
        assert.equal(new Set(positions).size,1);
        assert.ok(await at('#sheet').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
        await click('#sheetApply');
        await at('#overlay').waitFor({state:'hidden'});
        assert.deepEqual(await page.evaluate(()=>OaoOffline.ui.state.story.presetEdit.entries[0].triggers),['normal','swipe','regenerate']);
        await click('#drawerClose');
        await click('[data-drawer="world"]');
        await click('[data-action="paste"]');
        await at('#pasteJSON').fill(JSON.stringify({entries:[{key:['小书店'],content:'一枚书签',position:4,depth:0}]}));
        await click('#sheetApply');
        await at('#bookScope').selectOption({index:1});
        await click('#sheetApply');
        await at('#overlay').waitFor({state:'hidden'});
        await at('#bookPriority').selectOption('player');
        await click('[data-action="saveWorld"]');
        await wait(()=>OaoOffline.ui.state.story.settings.bookPriority==='player');
        await click('#drawerClose');
        const plus=async name=>{
            await click('#optBtn');
            await click('#optMenu [data-action="'+name+'"]');
        };
        await at('#composerInput').fill('请开门。');
        await plus('preview');
        const preview=JSON.parse(await at('#requestPreview p').textContent());
        assert.match(JSON.stringify(preview),/从林舟视角/);
        assert.match(JSON.stringify(preview),/小书店/);
        assert.match(JSON.stringify(preview),/一枚书签/);
        assert.match(await at('#sheet').textContent(),/玩家书.*开场命中/s);
        assert.doesNotMatch(JSON.stringify(preview),/旧书店|新书店/);
        assert.match(await at('#sheet').textContent(),/请求正则对照/);
        assert.equal(packets.length,0);
        await click('#sheetCancel');
        await click('#sendBtn');
        await at('[data-mes="2"]').waitFor();
        assert.deepEqual(packets[0],preview.messages);
        const floor=key=>click('[data-mes="2"] [data-action="'+key+'"]');
        await floor('raw');
        await click('#sheet summary');
        assert.match(await at('#sheet').textContent(),/当次请求 · normal.*接口实测输入 80/s);
        await shot('actual');
        await click('#sheetCancel');
        await floor('swipeR');
        await wait(()=>OaoOffline.ui.state.story.floors[2].versions.length===2);
        await plus('regen');
        await wait(()=>OaoOffline.ui.state.story.floors[2].versions.length===3);
        await floor('swipeL');
        await wait(()=>OaoOffline.ui.state.story.floors[2].selected===1);
        assert.equal(packets.length,3);
        assert.deepEqual(await page.evaluate(()=>OaoOffline.ui.state.story.floors[2].versions.map(v=>v.requestSummary.trigger)),
            ['normal','swipe','regenerate']);
        assert.match(await page.evaluate(()=>OaoOffline.ui.state.story.floors[0].versions[0].text),/旧书店/);
        await plus('preview');
        await at('#requestPreview').waitFor({state:'attached'});
        assert.match(await at('#sheet').textContent(),/按同模型最近 3 次实测/);
        await click('#sheetCancel');
        await click('[data-drawer="preset"]');
        await click('[data-action="tavern"]');
        await at('#st-tavern').uncheck({force:true});
        await click('#sheetApply');
        await at('#overlay').waitFor({state:'hidden'});
        await click('#drawerClose');
        await plus('preview');
        const legacy=JSON.parse(await at('#requestPreview p').textContent());
        assert.match(JSON.stringify(legacy),/旧书店/);
        assert.doesNotMatch(JSON.stringify(legacy),/从林舟视角|小书店|一枚书签/);
        assert.deepEqual(errors,[]);
        console.log('PASS rich preview, original, prompt-only replacement, exact packet, trace, usage, swipe, regenerate, layouts');
    } finally { await site.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
