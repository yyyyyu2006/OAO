// Full app, isolated database and local model response. No real accounts or API calls.
const { fullApp } = require('./helpers/full_app_browser.cjs');
const assert = require('node:assert/strict');
const path = require('node:path');

(async () => {
    const site = await fullApp();
    try {
        const { page, errors } = await site.page();
        page.setDefaultTimeout(6000);
        const at = selector => page.locator('#oao-offline-screen').locator(selector);
        const click = selector => at(selector).first().click();
        const wait = fn => page.waitForFunction(fn);
        const state = () => page.evaluate(() => OaoOffline.ui.state.story);
        const apply = async () => {
            await click('#sheetApply');
            await at('#overlay').waitFor({ state:'hidden' });
        };
        const create = async () => {
            await click('#optBtn');
            await click('#optMenu [data-action="new"]');
        };
        const packets = [];
        await page.route('**/mock-story/**',async route => {
            packets.push(route.request().postDataJSON().messages);
            await route.fulfill({ json:{ choices:[{ message:{ content:'轻轻点头。' },finish_reason:'stop' }] } });
        });
        for (const n of [0,1]) {
            const summary = await page.evaluate(async n => {
                const card = { spec:n ? 'chara_card_v3' : 'chara_card_v2', spec_version:n ? '3.0' : '2.0',
                    data:{ name:n ? '夏雨' : '林舟', description:'书店职员', scenario:'旧书店',
                        first_mes:n ? '夏雨推开门。' : '{{char}}看向{{user}}，这里是{{scenario}}。',
                        alternate_greetings:n ? [] : ['','雨声'.repeat(36) + 'A','雨声'.repeat(36) + 'B'],
                        group_only_greetings:n ? ['{{char}}看着{{group}}。'] : [] } };
                let file = new File([JSON.stringify(card)],'a.json');
                if (n) {
                    const canvas = document.createElement('canvas');
                    const blob = await new Promise(resolve => canvas.toBlob(resolve));
                    file = new File([UvUCardPng.write(new Uint8Array(await blob.arrayBuffer()),card)],'b.png');
                }
                await handleCharacterImport(file);
                const count = document.getElementById('import-opening-count').textContent;
                document.getElementById('import-confirm-form').requestSubmit();
                return count;
            },n);
            assert.match(summary,n ? /群聊专用 1/ : /备选 2/);
            await page.waitForFunction(n => db.characters.length === n + 1 &&
                !document.getElementById('import-confirm-modal').classList.contains('visible'),n);
        }
        await page.evaluate(async () => {
            const c = db.characters[0];
            c.myName = '阿宁';
            c.archives.push({ id:'old',name:'旧存档',data:{ myName:'小安',myPersona:'游客',history:[],persona:'店主' } });
            await saveData();
            db.apiSettings = {provider:'newapi',url:location.origin+'/mock-story',key:'fixture',model:'test',streamEnabled:false};
        });
        await page.locator('[data-id="app-offline"] .app-icon').click();
        await at('#chatsBtn').waitFor();
        await create();
        assert.match(await at('.opening-preview').innerText(),/林舟看向阿宁，这里是旧书店/);
        await at('#opening-0').selectOption('manual');
        await at('.opening-box textarea').fill('单人草稿');
        await at('[data-archive]').selectOption('old');
        assert.equal(await at('#opening-0').inputValue(),'empty');
        await click('.opening-box summary');
        await at('.opening-library input[type=file]').setInputFiles({ name:'test.json',mimeType:'application/json',
            buffer:Buffer.from(JSON.stringify({ name:'不同的名字',first_mes:'{{user}}，欢迎回来。',description:'不可覆盖' })) });
        await at('.opening-import button').waitFor();
        assert.match(await at('.opening-library').innerText(),/角色名不同/);
        await click('.opening-import button');
        await at('.opening-preview').getByText('小安，欢迎回来。').waitFor();
        assert.deepEqual(await page.evaluate(async () => {
            const owner = await dexieDB.characters.get(db.characters[0].id);
            const old = owner.archives.find(a => a.id === 'old').data;
            return [owner.history.length,owner.offlineOpenings,old.offlineOpenings.first_mes,old.persona,old.history.length,db.characters.length];
        }),[0,undefined,'{{user}}，欢迎回来。','店主',0,2]);
        await click('.opening-box summary');
        await click('[data-library]');
        await click('[data-add="alternate_greetings"]');
        await at('[data-field="alternate_greetings"] textarea').fill('存档备选');
        await click('[data-save]');
        await at('#opening-0 option[value="alt1"]').waitFor({state:'attached'});
        await at('#opening-0').selectOption('alt1');
        assert.equal(await at('.opening-preview').innerText(),'存档备选');
        await click('.opening-box summary');
        await click('[data-restore]');
        await click('[data-restore]');
        await wait(() => OaoOffline.ui.$('#opening-0').value === 'empty');
        await at('[data-archive]').selectOption({index:0});
        assert.equal(await at('.opening-box textarea').inputValue(),'单人草稿');
        await at('#opening-0').selectOption('alt3');
        await apply();
        await click('[data-action="swipeR"]');
        await wait(() => OaoOffline.ui.state.story.floors[0].selected === 0);
        await at('#composerInput').press('ArrowLeft');
        await wait(() => OaoOffline.ui.state.story.floors[0].selected === 2);
        assert.equal(packets.length,0);
        assert.equal((await state()).floors[0].versions.length,3);
        await at('#composerInput').fill('有人吗？');
        await click('#sendBtn');
        await at('[data-mes="2"]').waitFor();
        assert.equal(packets.length,1);
        assert.equal(packets[0].filter(m => m.content.endsWith('雨声B')).length,1);
        assert.doesNotMatch(JSON.stringify(packets[0]),/雨声A|林舟看向阿宁/);
        await click('[data-drawer="card"]');
        await click('.card-openings > summary');
        await at('[data-find-opening]').fill('雨声');
        assert.equal(await at('.card-openings details:visible').count(),2);
        await click('.card-openings details:nth-of-type(2) summary');
        await click('[data-key="alt2"]');
        assert.equal(await at('#opening-0').inputValue(),'alt2');
        await click('#createType button:last-child');
        await at('#opening-0').selectOption('manual');
        await at('.opening-box textarea').first().fill('群像草稿');
        await click('[data-pick="1"]');
        assert.equal(await at('.opening-box textarea').first().inputValue(),'群像草稿');
        assert.equal(await at('#opening-1').inputValue(),'main0');
        await at('#openingMode').selectOption('prefer');
        assert.equal(await at('#opening-1').inputValue(),'group1');
        await at('#openingMode').selectOption('one');
        await at('#openingSpeaker').selectOption('1');
        assert.equal(await at('.opening-box').count(),1);
        await at('#openingMode').selectOption('prefer');
        await at('#opening-0').selectOption('main0');
        await click('[data-open="edit"]');
        await at('.opening-box textarea').first().fill('林舟说「请进。」');
        await click('[data-open="edit"]');
        for (const width of [320,390,1024]) {
            await page.setViewportSize({width,height:width === 320 ? 530 : 844});
            await at('#opening-1').scrollIntoViewIfNeeded();
            assert.ok(await at('#sheet').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
            if (process.env.OAO_OFFLINE_OUTPUT) await page.screenshot({path:path.join(process.env.OAO_OFFLINE_OUTPUT,width+'.png')});
        }
        await apply();
        const story = await state();
        assert.deepEqual(story.floors.map(f => f.versions[f.selected].author),story.members.map(m => m.id));
        assert.deepEqual(story.floors.map(f => f.versions[f.selected].text),['林舟说「请进。」','夏雨看着林舟、夏雨。']);
        assert.equal(packets.length,1);
        await page.evaluate(async () => {
            const {ui,prompt} = OaoOffline;
            await ui.save(s => { s.floors.push(prompt.floor(prompt.version(s,'user','后文'))); });
        });
        await click('[data-mes="0"] [data-action="swipeR"]');
        await at('#applyHere').waitFor();
        await apply();
        const branch = await state();
        assert.equal(branch.floors.length,2);
        assert.equal(branch.floors[0].selected,1);
        assert.equal(branch.branchFrom.storyId,story.id);
        const original = await page.evaluate(id => OaoOffline.store.load(id),story.id);
        assert.equal(original.floors.length,3);
        assert.equal(original.floors[0].selected,0);
        assert.deepEqual(errors,[]);
        console.log('JSON/PNG, archive supplement, draft, swipe, packet, group modes and branch OK');
    } finally { await site.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
