// Real local Service Worker, Web Locks, PiP, IndexedDB. Model and system notifications are isolated.
const assert = require('node:assert/strict');
const {fullApp} = require('./helpers/full_app_browser.cjs');
(async () => {
    const app = await fullApp();
    try {
        const {page, context, errors} = await app.page({serviceWorkers:'allow'});
        page.setDefaultTimeout(6500);
        const click = selector => page.locator(selector).click();
        const evaluate = (fn,arg) => page.evaluate(fn,arg);
        page.on('console', m => { if (m.type()==='error') console.log(m.text().slice(0,120)); });
        await page.waitForFunction(() => !!navigator.serviceWorker.controller);
        await evaluate(async () => {
            window.addEventListener('click', () => { globalRescueClickCount = 0; globalRescueLastClickTime = 0; }, true);
            window.setHidden = state => {
                for (const [name, value] of [['hidden',state],['visibilityState',state?'hidden':'visible']]) {
                    Object.defineProperty(document,name,{configurable:true,value});
                }
                document.dispatchEvent(new Event('visibilitychange'));
            };
            db.characters=['one','two','real'].map(id=>({
                id,realName:id, remarkName:id,myName:'我',myPersona:'',persona:'',worldBookIds:[],maxMemory:20,avatar:'assets/home/default-friend.jpg',
                autoReply:{enabled:id!=='real',interval:1,lastTriggerTime:0},
                realReply:{enabled:id==='real',dailyFrequency:4,lastDecisionAt:1,quietEnabled:false},
                history:[{role:'assistant',id:'old-'+id,content:'[消息]',timestamp:Date.now()-86400000}]
            }));
            ensureAllChatArchives();
            db.apiSettings={url:'https://companion.invalid',key:'fixture',model:'fixture',provider:'newapi',streamEnabled:false,keepAliveEnabled:true};
            await saveData();
            await KeepAliveManager.setEnabled(true,{screenAwake:false,compatibilityAudio:false});
            window.calls=[]; window.sent=[];
            systemNotificationsEnabled=true;
            Object.defineProperty(window,'Notification',{configurable:true,value:{permission:'granted'}});
            navigator.serviceWorker.getRegistration=async()=>({active:{},showNotification:async(title,options)=>sent.push(options.data)});
            window.originalFetch=window.fetch;
            window.fetch=async (url,init)=>{
                if (!String(url).startsWith('https://companion.invalid')) return originalFetch(url,init);
                calls.push(init.body);
                if (window.hold) await new Promise(resolve=>window.finishRequest=resolve);
                const content=window.silent?'[[UVU_REAL_REPLY_SILENT]]':'[one的消息：模拟消息]';
                return Response.json({choices:[{message:{content}}]});
            };
            window.check=()=>KeepAliveManager.scheduled('autoReply',checkAutoReply);
            switchScreen('api-settings-screen');
        });
        await click('#keep-alive-diagnostics > summary');
        await click('#oao-companion > summary');
        const open=async (role,minutes=15)=>{
            await page.selectOption('#companion-duration', String(minutes));
            if (role) {
                await page.check('#companion-allow');
                await page.selectOption('#companion-role',role);
            }
            await click('[data-mode="video"]');
            await page.waitForFunction(()=>OAOCompanion.snapshot().phase==='open');
            assert.equal(await evaluate(()=>OAOCompanion.snapshot().until-Date.now()),minutes*60000);
        };
        const close=async()=>{
            await evaluate(()=>OAOCompanion.close());
            await page.waitForFunction(()=>!document.pictureInPictureElement);
            await evaluate(()=>setHidden(false));
            assert.equal(await page.isChecked('#companion-allow'),false);
        };
        await open(null,30);
        await evaluate(async()=>{setHidden(true);await check()});
        assert.equal(await evaluate(()=>calls.length),0);
        await close();
        await open('one',60);
        await evaluate(async()=>{
            Object.defineProperty(navigator,'onLine',{configurable:true,value:false});
            window.dispatchEvent(new Event('offline'));
            setHidden(true);
            await check();
        });
        assert.match(await evaluate(()=>OAOCompanion.snapshot().notice),/离线/);
        await evaluate(async()=>{
            delete navigator.onLine;
            window.dispatchEvent(new Event('online'));
            await check();
        });
        assert.equal(await evaluate(()=>calls.length),0);
        await evaluate(()=>setHidden(false));
        assert.match(await evaluate(()=>OAOCompanion.snapshot().notice),/已恢复/);
        await evaluate(()=>setHidden(true));
        const another=await context.newPage();
        await another.goto(app.origin+'/?other=1',{waitUntil:'domcontentloaded'});
        await evaluate(()=>check());
        assert.equal(await evaluate(()=>calls.length),0);
        assert.match(await evaluate(()=>OAOCompanion.snapshot().notice), /单窗口/);
        await another.close();
        await evaluate(async()=>{
            const chat=db.characters[0], id=chat.activeArchiveId;
            chat.activeArchiveId='wrong';
            await check();
            chat.activeArchiveId=id;
        });
        assert.equal(await evaluate(()=>calls.length),0);
        await close();
        await open('one');
        await evaluate(async()=>{
            setHidden(true);
            await Promise.all([check(),check()]);
            await check();
        });
        console.log('auto', await evaluate(()=>({notice:OAOCompanion.snapshot().notice,calls:calls.length,
            history:db.characters.map(c=>c.history.length),sent:sent.length,errors:KeepAliveManager.getDiagnostics().errors})));
        assert.equal(await evaluate(()=>calls.length),1);
        await page.waitForFunction(()=>sent.length>0);
        assert.deepEqual(await evaluate(()=>sent),[{chatId:'one',chatType:'private'}]);
        assert.deepEqual(await evaluate(async()=> (await dexieDB.characters.bulkGet(['one','two','real'])).map(c=>c.history.length)),[2,1,1]);
        await close();
        await evaluate(()=>{localStorage.removeItem('uvu-keepalive-tasks.v1:autoReply');window.silent=true;});
        await open('real');
        await evaluate(async()=>{setHidden(true);await check();await check()});
        assert.equal(await evaluate(()=>calls.length),2);
        assert.equal(await evaluate(()=>sent.length),1);
        assert.equal(await evaluate(()=>db.characters[2].history.length),1);
        await close();
        await open('two');
        await evaluate(()=>{
            const original=Date.now, now=original();
            Date.now=()=>now+900001;
            window.dispatchEvent(new Event('online'));
            Date.now=original;
        });
        assert.equal(await evaluate(()=>OAOCompanion.snapshot().phase),'closed');
        assert.match(await evaluate(()=>OAOCompanion.snapshot().notice),/已到/);
        await close();
        await open('two');
        await evaluate(async()=>{
            setHidden(true);localStorage.removeItem('uvu-keepalive-tasks.v1:autoReply');
            await KeepAliveManager.setEnabled(false);
            await KeepAliveManager.setEnabled(true,{screenAwake:false});
            await check();
        });
        assert.equal(await evaluate(()=>calls.length),2);
        await close();
        await open(null);
        await evaluate(()=>{
            openChatRoom('one','private');
            window.hold=true;window.silent=false;
            window.turn=getAiReply('one','private');
        });
        await page.waitForFunction(()=>!!window.finishRequest || !chatGenerationRequests.size);
        assert.ok(await evaluate(()=>!!window.finishRequest));
        await evaluate(async()=>{setHidden(true);await check();OAOCompanion.close();finishRequest();await turn});
        await page.waitForFunction(()=>sent.length===2);
        assert.equal(await evaluate(()=>calls.length),3);
        assert.equal(await evaluate(async()=>(await dexieDB.characters.get('one')).history.length),3);
        await evaluate(async()=>{
            setHidden(false);
            db.apiSettings.streamEnabled=true;
            window.fetch=async(url,init)=>{
                if(!String(url).startsWith('https://companion.invalid'))return originalFetch(url,init);
                calls.push(init.body);
                return new Response(new ReadableStream({start(controller){
                    const send=content=>controller.enqueue(new TextEncoder().encode('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n'));
                    send('[one的消息：流式');
                    window.endStream=()=>{send('完成]');controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));controller.close()};
                }}),{headers:{'Content-Type':'text/event-stream'}});
            };
            switchScreen('api-settings-screen');
        });
        await open(null);
        await evaluate(()=>{openChatRoom('one','private');db.apiSettings.streamEnabled=true;window.turn=getAiReply('one','private')});
        await page.waitForFunction(()=>!!window.endStream);
        await evaluate(async()=>{setHidden(true);endStream();await turn});
        await page.waitForFunction(()=>sent.length===3);
        assert.equal(await evaluate(()=>calls.length),4);
        assert.match(await evaluate(async()=>(await dexieDB.characters.get('one')).history.at(-1).content),/流式完成/);
        await close();
        assert.deepEqual(errors,[]);
        console.log('PASS single grant, multi-tab, archive, expiry, revoke, silent reply, in-flight completion and notification');
    } finally {await app.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
