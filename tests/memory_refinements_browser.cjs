// Regression for real touch clicks: do not disable the production rescue gesture here.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require('./helpers/browser_runtime.cjs').playwright();
const root=path.resolve(__dirname,'..'),out=path.resolve(root,'outputs/memory20-memo-ui');fs.mkdirSync(out,{recursive:true});
const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
const libs=require('./helpers/browser_runtime.cjs').assetMap(html);
const server=http.createServer((req,res)=>{const f=path.resolve(root,'.'+(req.url.split('?')[0]==='/'?'/index.html':req.url.split('?')[0]));if(!f.startsWith(root+path.sep))return res.writeHead(403).end();fs.readFile(f,(e,b)=>{if(e)return res.writeHead(404).end();res.setHeader('Content-Type',({'.html':'text/html','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml'}[path.extname(f)]||'application/octet-stream')+'; charset=utf-8');res.end(b);});});
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:require('./helpers/browser_runtime.cjs').browserPath()});
try{
 const ctx=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,serviceWorkers:'block'});
 await ctx.addInitScript(require('./helpers/seen_release.cjs'));
 await ctx.addInitScript(()=>{localStorage.setItem('storage_persist_prompted','true');});
 await ctx.route('**/*',r=>{const u=r.request().url();if(libs.has(u))return r.fulfill({path:libs.get(u),contentType:'application/javascript'});return u.startsWith(origin)||u.startsWith('data:')||u.startsWith('blob:')?r.continue():r.abort();});
 const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 await page.goto(origin,{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>document.getElementById('message-area')?.dataset.replyGesturesBound==='true');
 await page.evaluate(async()=>{for(const key of ['guide_search_entry','guide_char_gallery','guide_group_summary','guide_group_notice','guide_group_gossip'])localStorage.setItem(key,'true');GuideSystem.cleanup();db.characters=[{id:'sheet-char',realName:'陆沉',remarkName:'陆沉',avatar:'',myAvatar:'',myName:'我',persona:'温和细致。',myPersona:'喜欢读书',maxMemory:20,worldBookIds:[],history:Array.from({length:60},(_,i)=>({id:'sheet-'+i,role:i%2?'assistant':'user',content:i%2?'周末一起去书店。':'我更喜欢不加糖的拿铁。',timestamp:Date.now()-i*1000})),memoryJournals:[]}];db.groups=[];db.worldBooks=[];db.backupReminderSettings={enabled:false};await saveData();openChatRoom('sheet-char','private');});
 await page.evaluate(async()=>{const chat=db.characters[0];chat.characterMemos={settings:{enabled:true,useContext:true,mode:'review'},notes:[],processed:{},blocked:[]};const a=await addManualCharacterMemo(chat,{fact:'用户怕冷',category:'习惯'}),b=await addManualCharacterMemo(chat,{fact:'用户喜欢喝茶',category:'偏好'});chat.characterMemos.notes.find(n=>n.id===b.id).status='pending';await saveData();window.memoTestA=a.id;window.memoTestB=b.id;openCharacterMemos(chat);});
 const main=page.locator('#character-memos-dialog');await main.waitFor();
 await main.getByRole('tab',{name:/待审核/}).tap();await main.locator('.memo-review-select').getByRole('button',{name:'选当前页',exact:true}).tap();await main.getByRole('button',{name:'确认所选',exact:true}).tap();
 const batch=page.locator('#character-memo-batch-confirm');await batch.waitFor();await batch.getByRole('button',{name:'确认所选',exact:true}).tap();await batch.waitFor({state:'detached'});assert.equal(await page.evaluate(()=>db.characters[0].characterMemos.notes.find(n=>n.id===memoTestB).status),'approved');
 await main.getByRole('tab',{name:'事实记录',exact:true}).tap();
 const card=fact=>main.locator('.memo-card').filter({has:page.getByRole('heading',{name:fact,exact:true})});
 await card('用户怕冷').getByRole('button',{name:'查看',exact:true}).tap();const detail=page.locator('#character-memo-detail');await detail.waitFor();await detail.getByRole('button',{name:'编辑',exact:true}).tap();
 const editor=page.locator('#character-memo-editor');await editor.waitFor();await editor.getByText('事实与隐私',{exact:true}).tap();await editor.getByLabel('主题',{exact:true}).fill('健康、生活');await editor.getByLabel('仅本地查看',{exact:true}).check();await editor.getByRole('button',{name:'保存',exact:true}).tap();await editor.waitFor({state:'detached'});
 assert.equal(await page.evaluate(()=>db.characters[0].characterMemos.notes.find(n=>n.id===memoTestA).localOnly),true);assert.ok(await page.evaluate(()=>db.characters[0].characterMemos.notes.find(n=>n.id===memoTestA).revisions.length));
 await main.getByRole('tab',{name:'整理设置',exact:true}).tap();await main.getByText('整理与隐私',{exact:true}).tap();await main.getByLabel('不记录的主题',{exact:true}).fill('银行卡');await main.getByRole('button',{name:'保存排除主题',exact:true}).tap();
 await main.getByLabel('缓存语义召回',{exact:true}).check();assert.equal(await page.evaluate(()=>db.characters[0].characterMemos.settings.semanticRecall),true);
 for(const [width,height]of [[320,740],[390,844],[402,420]]){await page.setViewportSize({width,height});assert.equal(await main.locator('.message-forward-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);await page.screenshot({path:path.join(out,'memo-tools-'+width+'.png')});}
 await page.setViewportSize({width:390,height:844});await main.getByRole('tab',{name:'事实记录',exact:true}).tap();
 await card('用户喜欢喝茶').locator('.memo-more > summary').tap();await page.locator('.memo-glass-menu-open').getByRole('menuitem',{name:'删除',exact:true}).tap();assert.equal(await page.evaluate(()=>db.characters[0].characterMemos.trash.length),1);
 await main.locator('.gp-head > button').first().tap();await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>document.getElementById('message-area')?.dataset.replyGesturesBound==='true');await page.evaluate(()=>{openChatRoom('sheet-char','private');openCharacterMemos(db.characters[0]);});
 await main.getByRole('tab',{name:'整理设置',exact:true}).tap();await main.getByText('回收站',{exact:true}).tap();await main.getByRole('button',{name:'恢复',exact:true}).tap();
 assert.equal(await page.evaluate(()=>db.characters[0].characterMemos.notes.some(n=>n.fact==='用户喜欢喝茶')),true);await main.locator('.gp-head > button').first().tap();
 await page.evaluate(()=>openMemoryLibrary());const library=page.locator('.memory-library');await library.waitFor();await library.getByRole('group',{name:'记忆来源',exact:true}).getByRole('button',{name:'备忘录',exact:true}).tap();assert.equal(await library.getByRole('button',{name:'阅读记忆',exact:true}).filter({hasText:'用户喜欢喝茶'}).isVisible(),true);assert.equal(await library.locator('.memo-status').getByText('仅本地查看',{exact:true}).count(),1,'Local-only note is visibly unavailable');assert.equal(await page.evaluate(()=>db.characters[0].memoryJournals.length),0,'Unified browsing never copies records');
 for(const width of [320,390]){
  await page.setViewportSize({width,height:844});
  const sources=library.getByRole('group',{name:'记忆来源',exact:true});
  const all=sources.getByRole('button',{name:'全部',exact:true});
  const memos=sources.getByRole('button',{name:'备忘录',exact:true});
  await all.tap();
  assert.equal(await all.getAttribute('aria-pressed'),'true');
  const geometry=await sources.evaluate(el=>({wrap:getComputedStyle(el).flexWrap,overflow:getComputedStyle(el).overflowX,count:el.children.length}));
  assert.deepEqual(geometry,{wrap:'nowrap',overflow:'auto',count:5},'source controls form a single scrollable row');
  await memos.tap();
  assert.equal(await memos.getAttribute('aria-pressed'),'true','last source is reachable at '+width+'px');
  assert.equal(await memos.evaluate(button=>{const r=button.getBoundingClientRect(),row=button.parentElement.getBoundingClientRect();return r.left>=row.left-1&&r.right<=row.right+1;}),true,'selected source is fully visible');
  assert.equal(await library.locator('.feature-dialog-card').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true,'source scrolling stays inside the panel');
 }
 await page.screenshot({path:path.join(out,'unified-memos.png')});await library.getByRole('button',{name:'阅读记忆',exact:true}).filter({hasText:'用户喜欢喝茶'}).tap();const reader=page.locator('#draft-memory-reader');await reader.waitFor();assert.equal(await reader.getByRole('heading',{name:'用户喜欢喝茶',exact:true}).isVisible(),true);assert.equal(await reader.getByText('备忘录',{exact:true}).isVisible(),true);await reader.locator('.sheet-close').tap();assert.deepEqual(errors,[]);console.log('PASS memo batch review, metadata/privacy, settings, narrow/short UI, persistent trash restore, unified browsing and reader');
}finally{await browser.close();server.closeAllConnections();server.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
