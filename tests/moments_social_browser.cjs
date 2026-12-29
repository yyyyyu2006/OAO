'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require('./helpers/browser_runtime.cjs').playwright();
const root=path.resolve(__dirname,'..'),out=path.join(root,'outputs/moments-social');fs.mkdirSync(out,{recursive:true});
const html=fs.readFileSync(path.join(root,'index.html'),'utf8'),libs=require('./helpers/browser_runtime.cjs').assetMap(html);
const server=http.createServer((req,res)=>{const p=path.resolve(root,'.'+(req.url.split('?')[0]==='/'?'/index.html':req.url.split('?')[0]));if(!p.startsWith(root+path.sep))return res.writeHead(403).end();fs.readFile(p,(e,b)=>{if(e)return res.writeHead(404).end();res.setHeader('Content-Type',({'.js':'application/javascript','.css':'text/css','.html':'text/html'}[path.extname(p)]||'application/octet-stream')+'; charset=utf-8');res.end(b);});});
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port,browser=await chromium.launch({headless:true,executablePath:require('./helpers/browser_runtime.cjs').browserPath()});try{
 const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});await context.addInitScript(require('./helpers/seen_release.cjs'));
 await context.addInitScript(()=>{localStorage.setItem('storage_persist_prompted','true');});
 await context.route('**/*',r=>{const url=r.request().url();if(libs.has(url))return r.fulfill({path:libs.get(url),contentType:'application/javascript'});if(url.startsWith(origin)||url.startsWith('data:')||url.startsWith('blob:'))return r.continue();return r.abort();});
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 await page.goto(origin,{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>document.getElementById('message-area')?.dataset.replyGesturesBound==='true');
 await page.evaluate(async origin=>{db.characters=[{id:'social-a',realName:'谢濯',myName:'温苡',persona:'说话简短，和同学熟悉。',history:[],memoryJournals:[],maxMemory:20,worldBookIds:[],moments:[{id:'post-a',author:'谢濯',content:'今天终于忙完了。',timestamp:Date.now(),comments:[],likes:[]}]}];db.groups=[];db.apiSettings={...db.apiSettings,provider:'newapi',url:origin,key:'fixture',model:'fixture',secondary:{enabled:true,provider:'newapi',url:origin,key:'secondary-fixture',model:'secondary-fixture'}};await saveData();currentChatId='social-a';currentChatType='private';switchScreen('moments-screen');renderMomentsScreen();},origin);
 assert.equal(await page.locator('.ms-post').count(),0,'legacy mode stays in legacy renderer');
 await page.getByRole('button',{name:'动态互动设置',exact:true}).click();let dialog=page.locator('.ms-overlay').last();
 await dialog.getByLabel('开启动态互动',{exact:true}).check();await dialog.getByLabel('角色自动回复',{exact:true}).uncheck();await dialog.getByLabel('NPC 参与',{exact:true}).uncheck();await dialog.locator('details').filter({has:page.getByLabel('间隔 / 秒',{exact:true})}).evaluate(el=>el.open=true);await dialog.getByLabel('间隔 / 秒',{exact:true}).fill('5');await dialog.getByRole('button',{name:'保存',exact:true}).click();
 await page.waitForSelector('.ms-post');
 await page.evaluate(()=>{const p=db.characters[0].moments[0];window.beforeFold=p.content;p.content='一行\n'.repeat(9);renderMomentsScreen();});
 const expand=page.locator('.ms-post').getByRole('button',{name:'全文',exact:true});
 await expand.click({timeout:5000});assert.equal(await page.locator('.ms-post-content.is-clamped').count(),0);
 await page.evaluate(()=>{db.characters[0].moments[0].content=beforeFold;renderMomentsScreen();});
 const rollback=await page.evaluate(async()=>{
    const api=window.UvUMoments, prior=api.toggleLike;let fail;
    api.toggleLike=()=>new Promise((_,reject)=>fail=reject);
    const button=document.querySelector('.ms-post [aria-label="点赞"]');
    try{
        document.querySelector('.ms-post-content').dispatchEvent(new MouseEvent('dblclick'));
        const started=button.getAttribute('aria-pressed');
        fail(Error('fixture')); await new Promise(r=>setTimeout(r,0));
        return [started,button.getAttribute('aria-pressed')];
    }finally{api.toggleLike=prior;}
 });
 assert.deepEqual(rollback,['true','false']);assert.equal(await page.locator('.ms-post-content').textContent(),'今天终于忙完了。');
 await page.getByRole('button',{name:'动态互动设置',exact:true}).click();dialog=page.locator('.ms-overlay').last();await dialog.getByRole('button',{name:'添加人物',exact:true}).click();const npc=page.locator('.ms-overlay').last();
 await npc.getByLabel('姓名',{exact:true}).fill('陈硕');await npc.getByLabel('人设与口吻',{exact:true}).fill('爱开玩笑，谢濯的同学');await npc.getByLabel('与角色的关系',{exact:true}).fill('同学');await npc.getByRole('button',{name:'保存',exact:true}).click();
 await dialog.locator('.ms-npc-info').getByText('陈硕',{exact:true}).waitFor({state:'visible'});await dialog.getByRole('button',{name:'保存',exact:true}).click();
 await page.getByRole('button',{name:'评论动态',exact:true}).click();await page.locator('.ms-composer textarea').fill('<img src=x onerror="window.injection=1">你好');await page.getByRole('button',{name:'发送评论',exact:true}).click();
 await page.waitForFunction(()=>db.characters[0].moments[0].comments.length===1);assert.equal(await page.evaluate(()=>window.injection),undefined);assert.equal(await page.locator('.ms-comment img').count(),0);
 await page.evaluate(async()=>{const chat=db.characters[0];await UvUMoments.configure(chat,{charReplies:true,npcsEnabled:true});window.socialBodies=[];fetchAiResponse=async(config,body)=>{window.socialBodies.push(body);const payload=JSON.parse(body.messages[body.messages.length-1].content);return JSON.stringify({action:'comment',content:payload.speaker.ref.kind==='character'?'知道了，等你。':'晚上吃饭吗？',replyToCommentId:payload.allowedReplyIds[0]||null});};chat.moments[0].lastSocialAttemptAt=0;});
 await page.getByRole('button',{name:'动态操作',exact:true}).click();await page.locator('.ms-overlay').last().getByRole('button',{name:'生成互动',exact:true}).click();
 await page.waitForFunction(()=>document.querySelectorAll('.ms-comment').length===3);assert.equal(await page.locator('.ms-comment').count(),3);assert.equal(await page.evaluate(()=>db.characters[0].history.filter(m=>m.role==='user').length),1);
 for(const width of [320,390,768]){await page.setViewportSize({width,height:844});await page.screenshot({path:path.join(out,'feed-'+width+'.png')});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'no document overflow');const bad=await page.locator('.ms-post button,.ms-feed-tools button').evaluateAll(els=>els.filter(el=>el.getBoundingClientRect().width>110).map(el=>el.textContent));assert.deepEqual(bad,[]);}
 await page.setViewportSize({width:390,height:844});await page.getByRole('button',{name:'动态互动设置',exact:true}).click();await page.locator('.ms-overlay').evaluate(async el=>{await Promise.all(el.getAnimations({subtree:true}).map(a=>a.finished.catch(()=>{})));});await page.screenshot({path:path.join(out,'settings-390.png')});assert.equal(await page.locator('.ms-overlay input.gp-switch').first().evaluate(el=>el.getBoundingClientRect().width),44);await page.locator('.ms-overlay .gp-head>button').first().click();
 await page.getByRole('button',{name:/^新互动/}).click();dialog=page.locator('.ms-overlay').last();await dialog.getByRole('button',{name:/知道了/}).click();await page.locator('.ms-overlay').last().getByRole('button',{name:'关闭',exact:true}).click();
 await page.getByRole('button',{name:'动态操作',exact:true}).click();await page.locator('.ms-overlay').last().getByRole('button',{name:'整理为记忆',exact:true}).click();dialog=page.locator('.ms-overlay').last();await dialog.getByLabel('摘要',{exact:true}).fill('谢濯与温苡、陈硕在动态中约定稍后见面。');await dialog.getByRole('button',{name:'审核并保存',exact:true}).click();await page.waitForFunction(()=>db.characters[0].memoryJournals.length===1);
 await page.getByRole('button',{name:'评论动态',exact:true}).click();await page.locator('.ms-composer textarea').fill('稍后发送的草稿');
 await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>typeof UvUMomentsUI!=='undefined'&&db.characters.some(c=>c.id==='social-a'));await page.evaluate(()=>{currentChatId='social-a';currentChatType='private';switchScreen('moments-screen');renderMomentsScreen();});assert.equal(await page.locator('.ms-comment').count(),3);assert.equal(await page.evaluate(()=>db.characters[0].memoryJournals[0].source),'moments');assert.equal(await page.locator('.ms-composer textarea').inputValue(),'稍后发送的草稿');
 // A thousand comments render in bounded pages; notifications focus their exact comment.
 await page.evaluate(()=>{const chat=db.characters[0],post=chat.moments[0];post.comments=Array.from({length:1003},(_,i)=>({id:'long-'+i,authorRef:{kind:'character',id:chat.id},author:chat.realName,content:'长线程评论'+i,read:i!==975,timestamp:Date.now()}));renderMomentsScreen();UvUMomentsUI.detail(chat,UvUMoments.view(chat)[0]);});
 dialog=page.locator('.ms-overlay').last();assert.equal(await dialog.locator('.ms-comment').count(),50);await dialog.getByRole('button',{name:/加载更多评论/}).click();assert.equal(await dialog.locator('.ms-comment').count(),100);await dialog.getByRole('button',{name:'关闭',exact:true}).click();
 await page.evaluate(()=>{db.characters[0].moments[0].comments[975].read=false;UvUMomentsUI.notifications(db.characters[0]);});await page.locator('.ms-overlay').last().getByRole('button',{name:/长线程评论975/}).click();assert.equal(await page.locator('.ms-overlay').last().locator('[data-comment-id="long-975"]').count(),1);await page.locator('.ms-overlay').last().getByRole('button',{name:'关闭',exact:true}).click();
 await page.evaluate(async()=>{const chat=db.characters[0];await UvUMoments.updatePost(chat,chat.moments[0].id,{audience:[{kind:'character',id:chat.id}]});renderMomentsScreen();UvUMomentsUI.notifications(chat);});assert.equal(await page.locator('.ms-post').count(),0);assert.match(await page.locator('.ms-overlay').last().textContent(),/暂无新互动/);
 assert.deepEqual(errors,[]);console.log('PASS social settings, NPC editor, safe text rendering, exact replies, independent real request builder, memory approval, IndexedDB reload and 320/390/768 layouts.');
 }finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}})().catch(e=>{console.error(e);process.exitCode=1;server.closeAllConnections();server.close();});
