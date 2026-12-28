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
        const act=name=>'[data-action="'+name+'"]';
        const plus=async name=>{await click('#optBtn');await click('#optMenu '+act(name));};
        const apply=async()=>{await click('#sheetApply');await at('#overlay').waitFor({state:'hidden'});};
        await page.evaluate(async()=>{
            db.characters=['林舟','阿岚'].map((realName,i)=>({id:'actor'+i,realName,myName:'阿宁',myPersona:'顾客',
                persona:'店主',history:[],memoryJournals:[],worldBookIds:[],maxMemory:20,activeArchiveId:'main',
                archives:[{id:'main',name:'初遇',data:{}},{id:'other',name:'重逢',data:{myName:'小云',myPersona:'店员'}}]}));
            await saveData();
        });
        await page.locator('[data-id="app-offline"] .app-icon').click();
        await at('#optBtn').waitFor();
        const results={};
        const check=(name,value)=>{results[name]=!!value;};
        const packets=[];
        await page.route('**/mock-accept/**',async r=>{
            packets.push(r.request().postDataJSON());
            await r.fulfill({json:{choices:[{message:{content:'新的开场'},finish_reason:'stop'}]}});
        });
        await page.evaluate(async()=>{
            const {ui,binding,store}=OaoOffline;
            db.apiSettings={provider:'newapi',url:location.origin+'/mock-accept',key:'fixture',model:'test',streamEnabled:false};
            const s=store.create('聚会',db.characters.map(binding.create));
            s.groupMode='natural';
            s.whisper='aside';
            s.draft='只给自己';
            await store.save(s);
            await ui.select(s.id);
        });
        await plus('nextTurn');
        await wait(()=>!OaoOffline.ui.state.busy);
        const current=()=>page.evaluate(()=>OaoOffline.ui.state.story);
        check('保留仅自己草稿范围',(await current()).whisper==='aside');
        await click('#sendBtn');
        await wait(()=>!OaoOffline.ui.state.busy);
        check('不向模型发送仅自己草稿',packets.length===0 && (await current()).floors[0].versions[0].private);
        await click(act('member')+'[data-i="1"]');
        await click(act('whisper'));
        await wait(()=>OaoOffline.ui.state.story.whisper==='actor1');
        await at('#composerInput').fill('只给阿岚');
        await click(act('groupMode'));
        await at('#groupMode').selectOption('pool');
        await apply();
        await plus('nextTurn');
        await wait(()=>!OaoOffline.ui.state.busy);
        check('切换模式和下一位发言保留私语',(await current()).whisper==='actor1' && packets.length===0);
        await click(act('member')+'[data-i="1"]');
        await at('#present').uncheck({force:true});
        await click('#sheetApply');
        await at('#toast').getByText(/退场/).waitFor({state:'attached'});
        await click('#sheetCancel');
        check('私语未处理时阻止对象退场',(await current()).members[1].present);
        await click('#sendBtn');
        await wait(()=>!OaoOffline.ui.state.busy && OaoOffline.ui.state.story.floors.length===3);
        const pair=(await current()).floors.slice(1).map(f=>f.versions[0]);
        check('私语仅发给指定成员',pair.every(v=>v.private && v.audience.join(',')==='actor1') &&
            packets.length===1 && JSON.stringify(packets[0]).includes('只给阿岚') && !JSON.stringify(packets[0]).includes('只给自己'));
        await page.evaluate(()=>{
            db.characters[0].characterCardSource={data:{first_mes:'书店',alternate_greetings:['开场乙'],
                extensions:{regex_scripts:[{scriptName:'深度',findRegex:'书店',replaceString:'书屋',placement:[2],markdownOnly:true,maxDepth:0}]}}};
        });
        await plus('new');
        await click('#createType button:last-child');
        await click('[data-pick="1"]');
        await at('#opening-0').selectOption('main0');
        await at('#opening-1').selectOption('manual');
        await at('#opening-1-edit').fill('下一位');
        await at('.opening-preview').first().getByText('书店').waitFor();
        check('手写楼参与预览深度',await at('.opening-preview').first().innerText()==='书店');
        await at('#opening-1-edit').fill('');
        await at('.opening-preview').first().getByText('书屋').waitFor();
        await at('#opening-1').selectOption('empty');
        await page.waitForTimeout(500);
        const preview=await at('.opening-preview').first().innerText();
        await shot('depth-preview');
        await apply();
        await page.waitForTimeout(500);
        const rendered=await at('[data-mes="0"] .mes-text').innerText();
        check('跳过成员后的正则预览深度',preview===rendered && rendered==='书屋');
        await plus('regen');
        await wait(()=>!OaoOffline.ui.state.busy && OaoOffline.ui.state.story.floors[0].versions.length===3);
        await click('[data-mes="0"] '+act('swipeL'));
        await page.waitForTimeout(250);
        check('生成后切开场先提示分支',await at('#applyHere').isVisible());
        const parent=(await current()).id;
        await apply();
        const old=await page.evaluate(id=>OaoOffline.store.load(id),parent);
        check('分支保留生成原档',(await current()).branchFrom?.storyId===parent &&
            (await current()).floors[0].selected===1 && old.floors[0].selected===2 && packets.length===2);
        await page.evaluate(async()=>{
            const {ui}=OaoOffline;
            await ui.save(s=>{
                s.theme={themeId:'night',reading:true,readingWidth:560};
                s.settings.tavern=true;
                s.presetEdit=OaoOffline.preset.parse({prompts:[{identifier:'main',content:'原文 {{greeting::99}}'},{identifier:'chatHistory',marker:true}]});
                s.presetId=s.presetEdit.id;
            });
        });
        await at('#composerInput').fill('好久不见');
        await plus('preview');
        await at('#requestPreview').waitFor({state:'attached'});
        check('宏越界可见',/越界/.test(await at('#sheet').textContent()));
        await at('#sheet summary').filter({hasText:'宏来源'}).click();
        await shot('macro');
        await click('#sheet '+act('editEntry'));
        check('回到宏所在的预设条目',await at('#pText').inputValue()==='原文 {{greeting::99}}');
        await click('#sheetCancel');
        await page.evaluate(async()=>{
            const {ui,binding,store}=OaoOffline;
            const s=store.create('旁白',[binding.create(db.characters[0])]);
            const data=OaoOffline.jsonl.parse(JSON.stringify({name:'旁白',mes:'下雨',extra:{type:'narrator'},is_user:false}));
            const imported=await OaoOffline.jsonl.create(data,s.members,'旁白');
            await store.save(imported);
            await ui.select(imported.id);
        });
        await plus('regen');
        await page.waitForTimeout(350);
        const message=await at('#toast').textContent();
        check('单人旁白不会产生无效任务',/单人剧情的旁白/.test(message) && !(await current()).pending && packets.length===2);
        console.log({preview,rendered,message,results,packets:packets.length});
        assert.deepEqual(errors,[]);
        assert.ok(Object.values(results).every(Boolean));
    } finally { await site.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
