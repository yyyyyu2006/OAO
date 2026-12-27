const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fullApp, root } = require('./helpers/full_app_browser.cjs');
const output = process.env.OAO_OFFLINE_OUTPUT || path.resolve(root,'outputs/offline');
fs.mkdirSync(output,{ recursive:true });

async function seed(page) {
    await page.evaluate(async () => {
        db.characters = [{id:'alpha',realName:'闻舟',remarkName:'闻舟',myName:'宁',myPersona:'读者',persona:'书商',
            history:[],memoryJournals:[],worldBookIds:[],activeArchiveId:'reading',archives:[{id:'reading',name:'初见',data:{}}]}];
        db.apiSettings = {provider:'newapi',url:location.origin+'/fiction',key:'fixture',model:'test',streamEnabled:false};
        await saveData();
        await loadOfflineApp();
        const {store,binding,prompt,world} = OaoOffline;
        const chat = db.characters[0];
        for (const count of [20,200]) {
            const member = binding.create(chat);
            const row = store.create('书店 '+count,[member]);
            row.theme.customCss = Array.from({length:100},(_,i)=>'.reader'+i+' { color: #335566; }').join('\n');
            row.books = Array.from({length:50},(_,i)=> world.normalize({
                id:'book'+i,content:'沿街的旧书店，今夜安静得很。'.repeat(80)+i,position:'before'
            }));
            for(let i=0;i<count;i++){
                const version = k => prompt.version(row,i%2?'assistant':'user',
                    '第'+i+'楼，第'+k+'版。\n\n'+'店外雨停，檐下一滴水落在台阶上。'.repeat(15),
                    i%2?chat.id:'');
                const floor = i%2 ? prompt.floor(version(1),version(2),version(3)) : prompt.floor(version(1));
                row.floors.push(floor);
            }
            const saved=await store.save(row);
            localStorage.setItem('oao-offline-last',saved.id);
        }
    });
}

async function measure(page,count) {
    return page.evaluate(async count => {
        const {ui,store,prompt} = OaoOffline;
        const row = (await store.list()).find(s=>s.title === '书店 '+count);
        const scroll = ui.$('#chatScroll');
        const frame = () => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        const measure = async work => {
            const start=performance.now();
            await work();
            await frame();
            return Math.round(performance.now()-start);
        };
        const bytes = new Blob([JSON.stringify(row)]).size;
        const open=await measure(()=>ui.select(row.id));
        const rendering=ui.root.querySelectorAll('article').length;
        const bottom=scroll.scrollHeight-scroll.clientHeight-scroll.scrollTop;
        const recovered=await measure(()=>ui.select(row.id));
        const scrollMs=await measure(async()=>{
            scroll.scrollTop=0;
            await frame();
            scroll.scrollTop=scroll.scrollHeight;
        });
        const swap=await measure(()=>ui.actions.swipeR(ui.$('[data-mes="'+(count-1)+'"] [data-action="swipeR"]')));
        const selected=ui.state.story.floors.at(-1).selected;
        const start=performance.now();
        const compiled=prompt.compile(ui.state.story,'alpha');
        const compile=Math.round(performance.now()-start);
        const add=await measure(()=>ui.save(story=>{
            story.floors.push(prompt.floor(prompt.version(story,'user','新增一楼')));
        },{scroll:true}));
        const saved=(await store.load(row.id)).floors.length;
        return {count,bytes,open,recovered,scrollMs,swap,compile,add,rendering,bottom,selected,saved,
            used:compiled.cost,budget:compiled.budget,world:compiled.books.length};
    },count);
}

async function migration(site, page, context) {
    // Use the actual schemas in a second, disposable database on the test origin.
    const source = fs.readFileSync(path.join(root, 'js/db.js'), 'utf8');
    const version = source.match(/dexieDB\.version\(15\)\.stores\(\{[^}]+\}\);/)[0];
    const schema = source.match(/dexieDB\.version\(\d+\)\.stores\(\{[^}]+\}\);/g).filter(s => s !== version).join('\n');
    const name = 'oao-story-upgrade-fixture';
    const before = await page.evaluate(async ({ name, schema, version }) => {
        const legacy = () => {
            const db = new Dexie(name);
            new Function('dexieDB', schema)(db);
            return db;
        };
        const old = legacy();
        await old.characters.put({ id:'upgrade-reader', realName:'初识', remarkName:'初识', myName:'宁',
            persona:'书店里相识', history:[], worldBookIds:[], memoryJournals:[] });
        old.close();
        const interrupted = legacy();
        new Function('dexieDB', version)(interrupted);
        interrupted.version(15).upgrade(() => { throw new Error('模拟升级中断'); });
        const failed = await interrupted.open().then(() => false, e => e.message.includes('模拟升级中断'));
        interrupted.close();
        const hold = window.legacyStoryConnection = legacy();
        hold.on('versionchange', () => false);
        const row = await hold.characters.get('upgrade-reader');
        return { failed, persona:row.persona, version:hold.verno };
    }, { name, schema, version });
    assert.deepEqual(before, { failed:true, persona:'书店里相识', version:14 });
    const next = await context.newPage();
    const errors = [];
    next.on('pageerror', error => errors.push(error.message));
    next.on('dialog', dialog => dialog.dismiss());
    await next.route('**/js/db.js*', route => route.fulfill({
        contentType:'application/javascript',
        body:source.replace(/dexieDB = new Dexie\('[^']+'\)/, "dexieDB = new Dexie('" + name + "')")
    }));
    try {
        await next.goto(site.origin, { waitUntil:'domcontentloaded' });
        await next.locator('#toast-notification.show .toast-message').filter({hasText:/关闭其他.*页面/}).waitFor({timeout:6000});
        await page.evaluate(() => window.legacyStoryConnection.close());
        await next.waitForFunction(() => document.getElementById('message-area')?.dataset.replyGesturesBound === 'true');
        const migrated = await next.evaluate(async () => {
            const saved = await dexieDB.characters.get('upgrade-reader');
            const chat = db.characters.find(c => c.id === saved.id);
            const { store, binding } = OaoOffline;
            const story = await store.save(store.create('升级后剧情', [binding.create(chat)]));
            return { persona:saved.persona, title:(await store.load(story.id)).title, version:dexieDB.verno };
        });
        assert.deepEqual(migrated, { persona:'书店里相识', title:'升级后剧情', version:15 });
        const oldClient = await page.evaluate(async ({ name, schema }) => {
            const db = new Dexie(name);
            new Function('dexieDB', schema)(db);
            try { await db.open(); return 'opened'; }
            catch (error) { return error.name; }
            finally { db.close(); }
        }, { name, schema });
        console.log('Older v14 client opening the upgraded copy:', oldClient);
        assert.equal(oldClient,'VersionError');
        await next.reload({ waitUntil:'domcontentloaded' });
        await next.waitForFunction(() => document.getElementById('message-area')?.dataset.replyGesturesBound === 'true');
        assert.equal(await next.evaluate(async () => (await OaoOffline.store.list())[0]?.title), '升级后剧情');
        assert.deepEqual(errors, []);
        console.log('Aborted upgrade, blocked connection, resume and v15 reopen OK');
    } finally {
        await page.evaluate(() => window.legacyStoryConnection.close());
        await next.close();
    }
}

(async()=>{
    const site=await fullApp();
    try {
        const {page,context,errors}=await site.page();
        page.setDefaultTimeout(8000);
        await migration(site, page, context);
        let requests=0;
        await page.route('**/fiction/**',route=>{
            // On reload OAO can refresh its model list independently of story generation.
            if (route.request().method()==='GET' && route.request().url().endsWith('/models')) {
                return route.fulfill({json:{data:[{id:'test'}]}});
            }
            requests++;
            return route.fulfill({json:{choices:[{message:{content:'接着读吧。'},finish_reason:'stop'}]}});
        });
        await seed(page);
        const enter = async () => {
            await page.locator('[data-id="app-offline"] .app-icon').click();
            await page.locator('#oao-offline-screen #composerInput').waitFor();
        };
        await enter();
        const host=page.locator('#oao-offline-screen');
        const at=selector=>host.locator(selector);
        await at('[data-mes="199"]').waitFor();
        const timings=[];
        for(const count of [20,200]) {
            const sample=await measure(page,count);
            console.log('Story timings (ms)',JSON.stringify(sample));
            assert.equal(sample.rendering,count);
            assert.ok(Math.abs(sample.bottom)<2,'opens on latest floor');
            assert.equal(sample.selected,1);
            assert.equal(sample.saved,count+1);
            assert.equal(sample.world,50);
            assert.ok(sample.used<=sample.budget);
            timings.push(sample);
        }
        fs.writeFileSync(path.join(output,'10-perf.json'),JSON.stringify(timings,null,2));
        await page.screenshot({path:path.join(output,'10-200.png')});
        const input=at('#composerInput');
        const quota = active=>page.evaluate(enabled=>{
            const hook=dexieDB.offlineStories.hook('updating');
            if (enabled) {
                window.failQuota=()=>{throw new DOMException('模拟容量限制','QuotaExceededError');};
                hook.subscribe(window.failQuota);
            } else hook.unsubscribe(window.failQuota);
        },active);
        await quota(true);
        await input.fill('断点保留的输入');
        await at('#sendBtn').click();
        await at('#toast.on').waitFor();
        assert.equal(await input.inputValue(),'断点保留的输入');
        assert.equal(requests,0);
        assert.match(await at('#toast').textContent(),/空间不足|待保存/);
        await page.screenshot({path:path.join(output,'10-quota.png')});
        await page.reload({waitUntil:'domcontentloaded'});
        await page.waitForFunction(()=>document.getElementById('message-area')?.dataset.replyGesturesBound==='true');
        await page.evaluate(()=>GuideSystem.cleanup());
        await enter();
        await at('[data-mes="200"]').waitFor();
        assert.equal(await input.inputValue(),'断点保留的输入');
        await at('#sendBtn').click();
        await at('[data-mes="202"]').waitFor();
        assert.equal(requests,1);
        assert.equal(await input.inputValue(),'');
        assert.equal(await page.evaluate(()=>OaoOffline.ui.state.story.floors.filter(f=>
            OaoOffline.prompt.selected(f).text==='断点保留的输入').length),1);
        console.log('Quota error, reload, recovered input, one committed retry OK');

        const sibling=await context.newPage();
        sibling.on('pageerror',e=>errors.push(e.message));
        sibling.on('dialog',dialog=>dialog.dismiss());
        await sibling.goto(site.origin,{waitUntil:'domcontentloaded'});
        await sibling.waitForFunction(()=>document.getElementById('message-area')?.dataset.replyGesturesBound==='true');
        const before=await page.evaluate(()=>OaoOffline.ui.state.story.stamp);
        await sibling.evaluate(async()=>{
            const {store}=OaoOffline;
            const story=await store.load(localStorage.getItem('oao-offline-last'));
            story.title='另一个窗口的修改';
            await store.save(story);
        });
        await input.fill('过期窗口输入');
        await at('#sendBtn').click();
        await at('#toast').getByText(/其他窗口/).waitFor({state:'attached'});
        const actual=await page.evaluate(()=>OaoOffline.store.load(OaoOffline.ui.state.story.id));
        assert.equal(actual.title,'另一个窗口的修改');
        assert.notEqual(actual.stamp,before);
        assert.equal(actual.floors.length,203);
        assert.equal(requests,1);
        assert.equal(await input.inputValue(),'过期窗口输入');
        await sibling.close();
        assert.deepEqual(errors,[]);
        console.log('Second tab wins without a silent overwrite or a duplicate request');

        await page.evaluate(async()=>{
            const {ui,store,binding}=OaoOffline;
            ui.$('#composerInput').value = ui.state.story.draft;
            const row = store.create('流式中断',[binding.create(db.characters[0])]);
            binding.link(row.members[0],db.characters[0],true);
            row.settings.streaming = true;
            const saved = await store.save(row);
            await ui.select(saved.id);
            // A native stream with no end marker simulates reloading between chunks,
            // even where a proxy buffers the entire HTTP body before delivery.
            const original = window.fetch;
            window.fetch = (url,options) => {
                if (options?.method !== 'POST' || !String(url).includes('/fiction/')) return original(url,options);
                return Promise.resolve(new Response(new ReadableStream({
                    start(controller) {
                        const line = 'data: {"choices":[{"delta":{"content":"雨声渐渐"}}]}\n\n';
                        controller.enqueue(new TextEncoder().encode(line));
                    }
                }),{headers:{'Content-Type':'text/event-stream'}}));
            };
        });
        await input.fill('屋外还在下雨吗？');
        await at('#sendBtn').click();
        await at('#typingText').filter({hasText:'雨声渐渐'}).waitFor();
        const reload = async () => {
            await page.reload({waitUntil:'domcontentloaded'});
            await page.waitForFunction(()=>document.getElementById('message-area')?.dataset.replyGesturesBound==='true');
            await page.evaluate(()=>GuideSystem.cleanup());
            await enter();
            await at('[data-mes="0"]').waitFor();
        };
        await reload();
        await at('[data-action="retry"]').waitFor();
        assert.equal(requests,1);
        assert.match(await at('#chatBody').innerText(),/雨声渐渐/);
        assert.equal(await at('article').count(),1);
        const recent = await page.evaluate(()=>{
            const {ui,continuity} = OaoOffline;
            const s = ui.state.story;
            return continuity.fromStory(s,s.members[0],db.characters[0]).text;
        });
        assert.doesNotMatch(recent,/雨声渐渐/);
        await at('[data-action="resume"]').click();
        await at('[data-mes="1"]').waitFor();
        assert.match(await at('[data-text="1"]').textContent(),/雨声渐渐接着读吧。/);
        await reload();
        assert.equal(requests,2);
        assert.equal(await at('article').count(),2);
        assert.equal(await at('[data-action="resume"]').count(),0);
        assert.deepEqual(errors,[]);
        console.log('Reload during streaming, isolated partial recovery, explicit resume without duplicate turns OK');

        const otherTab = await context.newPage();
        otherTab.on('dialog', dialog => dialog.dismiss());
        otherTab.on('pageerror', error => errors.push(error.message));
        try {
            await otherTab.goto(site.origin,{waitUntil:'domcontentloaded'});
            await otherTab.waitForFunction(()=>document.getElementById('message-area')?.dataset.replyGesturesBound==='true');
            const changePlayer = persona => otherTab.evaluate(async value => {
                db.characters.find(c => c.id === 'alpha').myPersona = value;
                await saveData();
            },persona);
            await changePlayer('新身份');
            await input.fill('我再借本书。');
            await at('#sendBtn').click();
            await at('#chatBody').getByText(/玩家身份已变更/).waitFor();
            assert.equal(requests,2);
            assert.equal(await at('article').count(),3);
            await changePlayer('读者');
            await at('[data-action="retry"]').click();
            await at('[data-mes="3"]').waitFor();
            assert.equal(requests,3);
            assert.equal(await at('article').filter({hasText:'我再借本书。'}).count(),1);
            assert.deepEqual(errors,[]);
            console.log('Cross-tab player change without phone history blocks sending; restored identity retries one input OK');

            const capture = () => page.evaluate(async () => {
                const {continuity} = OaoOffline;
                const chat = db.characters.find(c => c.id === 'alpha');
                const previous = window.phoneAccess;
                const current = window.phoneAccess = await continuity.capture(chat);
                const view = continuity.project(current);
                return {
                    previousValid:continuity.current(previous),
                    version:view.exclusivePromptVersion,
                    text:current.bridge.text, reason:current.bridge.reason
                };
            });
            const setExclusions = topics => otherTab.evaluate(async values => {
                const chat = db.characters.find(c => c.id === 'alpha');
                const draft = characterMemoState(chat);
                draft.settings.excludedTopics = values;
                await saveCharacterMemoState(characterMemoOwner(chat),draft);
            },topics);
            assert.match((await capture()).text,/再借本书/);
            await setExclusions(['再借本书']);
            const blocked = await capture();
            assert.equal(blocked.previousValid,false,'a pending phone response must expire when another tab excludes its source');
            assert.equal(blocked.version,'tt');
            assert.equal(blocked.text,'');
            assert.match(blocked.reason,/隐私/);
            await setExclusions([]);
            assert.match((await capture()).text,/再借本书/);
            assert.equal(requests,3);
            assert.deepEqual(errors,[]);
            console.log('Saved exclusion expires a pending phone response across tabs; T.T stays active and fresh consent resumes OK');
        } finally {
            await otherTab.close();
        }
    } finally { await site.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
