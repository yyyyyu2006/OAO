// Real banner, nested dialogs and isolated chat storage, without real notifications.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { fullApp, stableUI, root } = require('./helpers/full_app_browser.cjs');

async function memoListeners(page) {
    const client = await page.context().newCDPSession(page);
    const ids = new Set();
    client.on('Debugger.scriptParsed', script => {
        if (script.url.includes('/character_memos_ui.js')) ids.add(script.scriptId);
    });
    await client.send('Debugger.enable');
    assert.ok(ids.size);
    return async () => {
        const events = [];
        for (const expression of ['window', 'document']) {
            const { result } = await client.send('Runtime.evaluate', { expression });
            const { listeners } = await client.send('DOMDebugger.getEventListeners', { objectId: result.objectId });
            for (const listener of listeners) if (ids.has(listener.scriptId)) events.push(expression + ':' + listener.type);
        }
        return events.sort();
    };
}

(async () => {
    const app = await fullApp(), out = path.join(process.env.UVU_TEST_OUTPUT_DIR || path.join(root,'outputs'), 'memo-notification');
    fs.mkdirSync(out, { recursive: true });
    try {
        const { page, errors } = await app.page({ viewport: { width: 360, height: 780 }, isMobile: true, reducedMotion: 'reduce' });
        page.setDefaultTimeout(5000);
        const prompts = [];
        let allow = false;
        page.removeAllListeners('dialog');
        page.on('dialog', async d => { prompts.push(d.message()); await (allow ? d.accept() : d.dismiss()); });
        const count = await memoListeners(page);
        const memo = page.locator('#character-memos-dialog'), editor = page.locator('#character-memo-editor');
        const banner = page.locator('#incoming-message-notifications .incoming-message-toast');
        const open = async () => {
            await page.evaluate(() => { openChatRoom('a','private'); GuideSystem.cleanup(); renderPeekScreen(); switchScreen('peek-screen'); });
            await page.locator('#peek-screen [data-peek-app-id="memos"]').tap();
            await stableUI(page, '#character-memos-dialog .message-forward-dialog');
        };
        const notify = async id => {
            await page.evaluate(id => {
                const chat = db.characters[1];
                const m = { id, role:'assistant', content:'[小乙的消息：明天我们还去图书馆吗？]', timestamp:Date.now() };
                chat.history.push(m);
                showIncomingMessageNotifications(chat,[m],chat.id,'private');
            }, id);
            await stableUI(page, '.incoming-message-toast');
            const hit = await banner.evaluate(el => {
                const r = el.getBoundingClientRect();
                const target = document.elementFromPoint(r.x+r.width/2, r.y+r.height/2);
                return { blocked: el.closest('[inert],[aria-hidden="true"]')?.id, other: el.contains(target) ? null : target?.className };
            });
            assert.deepEqual(hit, { blocked: undefined, other: null }, 'the actual touch target is the notification: ' + JSON.stringify(hit));
            assert.ok(await page.locator('#peek-screen').evaluate(el => !!el.closest('[inert]')), 'no background click-through');
        };
        const systemClick = () => page.evaluate(() => navigateMessageNotification({ chatId: 'b', chatType: 'private' }));
        const switched = async () => {
            await stableUI(page,'#chat-room-screen');
            assert.equal(await page.evaluate(() => currentChatId), 'b');
            assert.equal(await page.locator('[data-memo-surface]').count(), 0);
            assert.equal(await page.locator('.uvu-life-panel').count(), 0);
            assert.equal(await page.locator('#chat-room-screen').evaluate(el => el.closest('[inert]') === null), true);
            assert.deepEqual(await count(), []);
        };
        await page.evaluate(() => {
            const avatar = 'assets/home/default-avatar.jpg';
            db.characters = ['小甲','小乙'].map((realName,i) => ({ id: i ? 'b':'a', realName, remarkName:realName,
                myName:'我', avatar, myAvatar:avatar, persona:'', maxMemory:20, worldBookIds:[], history:[], memoryJournals:[], peekData:{} }));
            ensureAllChatArchives();
        });
        assert.deepEqual(await count(), []);
        for (let i = 0; i < 3; i++) {
            await open();
            assert.ok((await count()).includes('window:keydown'));
            await memo.locator('.message-forward-close').tap();
            await memo.waitFor({ state: 'detached' });
            assert.deepEqual(await count(), []);
        }
        await open();
        await notify('first');
        await page.screenshot({ path:path.join(out,'banner-360.png') });
        await banner.tap();
        await switched();
        assert.deepEqual(prompts, []);

        await open();
        const quick = memo.getByLabel('记一件事', {exact:true});
        await quick.fill('下次一起去图书馆，先借推理小说。');
        await systemClick();
        assert.match(prompts[0], /未保存/);
        assert.equal(await page.evaluate(() => currentChatId), 'a');
        assert.match(await quick.inputValue(), /推理小说/);
        await quick.fill('');
        await memo.getByRole('button',{name:'写短便签',exact:true}).tap();
        const fact = editor.getByLabel(/短便签正文/);
        await fact.fill('我喜欢坐靠窗的位置，等雨停了再回家。');
        await page.keyboard.press('Tab');
        const keywords = editor.getByRole('textbox', { name: /^关键词/ });
        assert.ok(await keywords.evaluate(e => e.matches(':focus-visible') && getComputedStyle(e).boxShadow !== 'none'));
        await page.screenshot({ path:path.join(out,'editor-360.png') });
        await notify('second');
        await banner.tap();
        assert.match(await fact.inputValue(), /靠窗/);
        assert.equal(prompts.length, 2);
        assert.equal(await page.evaluate(() => currentChatId), 'a');
        allow = true;
        await banner.focus();
        await page.keyboard.press('Enter');
        await switched();
        assert.equal(prompts.length, 3);
        assert.deepEqual(await page.evaluate(() => db.characters.map(c => characterMemoRecords(c).length)), [0,0]);

        await page.setViewportSize({ width: 390, height: 844 });
        await open();
        await memo.getByRole('button',{name:'详细新建'}).tap();
        const body = editor.getByLabel('角色的便签');
        await body.fill('和朋友约定周六再去。');
        await editor.getByLabel('记住的事情').fill('周六图书馆见');
        await page.evaluate(() => {
            const original = saveCharacterMemoState;
            saveCharacterMemoState = (...args) => new Promise((resolve, reject) => {
                window.finishMemo = () => original(...args).then(resolve, reject);
            });
        });
        await editor.getByRole('button',{ name:'保存', exact:true }).tap();
        await systemClick();
        await page.keyboard.press('Escape');
        assert.equal(await page.evaluate(() => currentChatId), 'a');
        assert.equal(await page.locator('[data-memo-surface]').count(), 2, 'a pending save must keep both surfaces');
        await page.evaluate(() => window.finishMemo());
        await editor.waitFor({ state: 'detached' });
        await systemClick();
        await switched();
        assert.equal(prompts.length, 3, 'no confirmation for saved records');
        assert.deepEqual(await page.evaluate(() => db.characters.map(c => characterMemoRecords(c).length)), [1,0]);

        // Back returns to the same library. A confirmed chat change instead
        // releases the old library as well, without closing unrelated dialogs.
        await page.evaluate(() => { openChatRoom('a','private'); GuideSystem.cleanup(); openMemoryLibrary(); });
        const library = page.locator('body > .feature-dialog.memory-library');
        await library.getByRole('group',{name:'记忆来源',exact:true}).getByRole('button',{name:'备忘录',exact:true}).tap();
        const manage = library.getByRole('button',{name:'管理备忘录',exact:true});
        await manage.tap();
        await memo.locator('.message-forward-close').tap();
        await manage.tap();
        await quick.fill('下次记得带借书证');
        allow = false;
        await systemClick();
        assert.equal(await library.count(), 1);
        assert.match(await quick.inputValue(), /借书证/);
        allow = true;
        await systemClick();
        await switched();
        assert.equal(await library.count(), 0);
        console.log('PASS memo: teardown ×3, banner hit, system click, nested cancel/discard, keyboard focus, busy save, ownership and library exit');

        await page.setViewportSize({width:375, height:812});
        const today = page.getByRole('dialog',{name:'今日动态',exact:true});
        const openToday = async () => {
            await open();
            await memo.getByRole('button',{name:'今日动态',exact:true}).tap();
            await today.getByText('今日安排',{exact:true}).waitFor();
        };
        await openToday();
        await notify('life-banner');
        await page.screenshot({path:path.join(out,'today-banner-375.png')});
        await banner.tap();
        await switched();
        await openToday();
        await today.getByRole('button',{name:'设置',exact:true}).tap();
        const toggle=page.getByLabel('App 内部联动',{exact:true});
        await toggle.tap();
        const selected=await toggle.isChecked();
        allow=false;
        await systemClick();
        assert.match(prompts.at(-1),/联动设置.*未保存/);
        assert.equal(await toggle.isChecked(),selected);
        await page.keyboard.press('Escape');
        await today.waitFor();
        await today.getByRole('button',{name:'日终小结',exact:true}).tap();
        const review=page.getByLabel('日终小结内容',{exact:true});
        await review.fill('下午去了一趟书店，没找到要买的书。');
        await notify('life-review');
        await banner.tap();
        assert.match(prompts.at(-1),/日终小结.*未保存/);
        assert.match(await review.inputValue(),/没找到/);
        allow=true;
        await systemClick();
        await switched();
        assert.equal(await page.evaluate(()=>db.characters[0].memoryJournals.length),0);

        // A late read must not re-create a dismissed review over another chat.
        await openToday();
        await page.evaluate(() => {
            const original=UvULife.dayState;
            UvULife.dayState=(...args)=>new Promise(resolve=>{
                window.endRead=()=>{ UvULife.dayState=original; resolve(original(...args)); };
            });
        });
        await today.getByRole('button',{name:'日终小结',exact:true}).tap();
        await page.waitForFunction(()=>!!window.endRead);
        await systemClick();
        await page.evaluate(()=>window.endRead());
        await switched();

        // A plan edit refreshes Today's panel. The new panel and its children
        // must still be owned by the same memo, even after a pending write.
        await page.evaluate(async()=>{
            const chat=db.characters[0],day=UvUCalendar.today(UvUCalendar.timezone(chat));
            await UvULife.updateDay(UvUCalendar.owner(chat),day,s=>{
                s.proposals.push({id:'draft',title:'去图书馆',date:day,time:'13:00',endTime:'14:00',status:'pending'});
                s.observations.push({eventId:'reading-test',type:'reading.finished',text:'今天读完一本短篇集'});
            });
            const save=UvULife.editPlan;
            UvULife.editPlan=(...args)=>new Promise((resolve,reject)=>{
                window.finishPlan=()=>{ UvULife.editPlan=save; return save(...args).then(resolve,reject); };
            });
        });
        await openToday();
        await today.getByRole('button',{name:'编辑时间与内容'}).tap();
        const plan=page.getByLabel('安排内容',{exact:true});
        await plan.fill('在图书馆门前见面');
        await page.getByRole('button',{name:'保存候选'}).tap();
        await page.waitForFunction(()=>!!window.finishPlan);
        await systemClick();
        await page.keyboard.press('Escape');
        assert.equal(await page.evaluate(()=>currentChatId),'a');
        assert.equal(await page.locator('[data-memo-surface]').count(),3);
        await page.evaluate(()=>window.finishPlan());
        await today.getByText(/图书馆门前/).waitFor();
        await today.getByRole('button',{name:'写书评草稿'}).tap();
        const social=page.getByLabel('朋友圈正文',{exact:true});
        await social.fill('这篇书评还没写完。');
        allow=false;
        await systemClick();
        assert.match(prompts.at(-1),/朋友圈草稿.*未保存/);
        assert.match(await social.inputValue(),/还没写完/);
        allow=true;
        await notify('life-social');
        await banner.tap();
        await switched();

        // A dialog opened independently must not be marked or dismissed.
        await page.evaluate(()=>UvULifeUI.settings());
        await toggle.waitFor();
        await page.evaluate(()=>openCharacterMemos(db.characters[0]));
        await memo.waitFor();
        await page.evaluate(()=>openChatRoom('a','private'));
        await toggle.waitFor();
        assert.equal(await page.locator('[data-memo-surface]').count(),0);
        await page.locator('.uvu-life-panel .message-forward-close').tap();
        console.log('PASS memo children: banner, nested draft, Escape, stale read, system switch and independent dialog');

        const title='下次一起去图书馆，别忘了带上你那本一直想给我看的书呀';
        await page.evaluate(title=>{
            db.characters[0].autonomousMemos={entries:[{id:'draft',title,content:'今天的小事',createdAt:Date.now(),
                visibility:'public',revealed:true,favorite:false}]};
            const inspect=inspectCharacterMemos;
            window.inspections=0;
            inspectCharacterMemos=(...args)=>{window.inspections++; return inspect(...args);};
        },title);
        await open();
        const ai=memo.getByRole('tab',{name:'AI 手记',exact:true});
        const record=memo.locator('[data-autonomous-memo-id="draft"]');
        const rename=memo.getByLabel('手记标题',{exact:true});
        const before=await page.evaluate(()=>window.inspections);
        await memo.getByLabel('搜索备忘录').fill('不会命中的关键词');
        assert.equal(await page.evaluate(()=>window.inspections),before+1,'one diagnostic per search render');
        assert.equal(await record.count(),0,'fact search does not render hidden AI entries');
        await ai.tap();
        const fits=async()=>assert.ok(await record.evaluate(card=>{
            const r=card.getBoundingClientRect();
            return card.scrollWidth<=card.clientWidth+1 && [...card.querySelectorAll('button')].every(b=>{
                const t=b.getBoundingClientRect();
                return t.left>=r.left && t.right<=r.right+1 && b.scrollWidth<=b.clientWidth+1 && b.scrollHeight<=b.clientHeight+1 && t.height>=32;
            });
        }), 'title and all text buttons fit inside the card');
        await stableUI(page,'[data-autonomous-memo-id="draft"]');
        await page.screenshot({path:path.join(out,'read-375.png')});
        await fits();
        await record.getByRole('button',{name:'改标题',exact:true}).tap();
        await rename.fill('未保存的新标题：雨后再去旧书店');
        await page.screenshot({path:path.join(out,'rename-375.png')});
        await fits();
        await record.getByRole('button',{name:'收起标题编辑'}).tap();
        await record.getByRole('button',{name:'继续编辑'}).tap();
        assert.match(await rename.inputValue(),/雨后再去/);
        await memo.getByRole('tab',{name:'事实记录',exact:true}).tap();
        await ai.tap();
        assert.match(await rename.inputValue(),/雨后再去/);
        await memo.locator('.autonomous-memo-filters').getByText('已收藏',{exact:true}).tap();
        assert.equal(await record.count(),0);
        allow=false;
        await page.evaluate(()=>switchScreen('home-screen'));
        assert.ok(await page.locator('#peek-screen').isVisible());
        const afterDecline=prompts.length;
        await page.evaluate(()=>switchScreen('missing-test-screen'));
        assert.equal(prompts.length,afterDecline);
        assert.ok(await page.locator('#peek-screen').isVisible());
        await page.evaluate(()=>openChatRoom('b','private'));
        assert.equal(await page.evaluate(()=>currentChatId),'a');
        assert.equal(await page.evaluate(()=>db.characters[0].autonomousMemos.entries[0].title),title);
        await memo.locator('.autonomous-memo-filters').getByText('全部',{exact:true}).tap();
        assert.match(await rename.inputValue(),/雨后再去/);
        await page.setViewportSize({width:320,height:740});
        await fits();
        await page.evaluate(()=>applyGlobalCss(':root{--oao-fill:rgb(241,233,228);--oao-z-chat-dialog:23876;} .autonomous-memo-main .memo-card-actions button {letter-spacing:1px}'));
        assert.equal(await memo.evaluate(el=>getComputedStyle(el).zIndex),'23876');
        assert.deepEqual(await record.locator('.memo-card-actions button').first().evaluate(el=>{
            const cs=getComputedStyle(el);
            return [cs.backgroundColor,cs.letterSpacing];
        }),['rgb(241, 233, 228)','1px']);
        await fits();
        const promptCount=prompts.length;
        await page.evaluate(()=>{
            const patch=UvUAutonomousMemos.patchEntry;
            UvUAutonomousMemos.patchEntry=async()=>{UvUAutonomousMemos.patchEntry=patch; throw new Error('模拟标题保存失败');};
        });
        await record.getByRole('button',{name:'保存',exact:true}).tap();
        await memo.getByText('模拟标题保存失败').waitFor();
        assert.ok(await rename.isEditable());
        assert.match(await rename.inputValue(),/雨后再去/);
        await record.getByRole('button',{name:'保存',exact:true}).tap();
        await rename.waitFor({state:'detached'});
        assert.match(await page.evaluate(()=>db.characters[0].autonomousMemos.entries[0].title),/雨后再去/);
        await page.evaluate(()=>openChatRoom('b','private'));
        await switched();
        assert.equal(prompts.length,promptCount);
        await openToday();
        await page.evaluate(()=>switchScreen('home-screen'));
        await stableUI(page,'#home-screen.active');
        assert.equal(await page.locator('[data-memo-surface],.uvu-life-panel').count(),0);
        assert.deepEqual(await count(),[]);
        assert.deepEqual(errors, []);
        console.log('PASS AI title, hidden filter, direct navigation, 375/320px, custom theme and one diagnostic per search');
    } finally { await app.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
