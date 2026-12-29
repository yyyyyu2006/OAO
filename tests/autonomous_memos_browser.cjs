const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require('./helpers/browser_runtime.cjs').playwright();
const root=path.resolve(__dirname,'..'),out=process.env.UVU_BROWSER_OUTPUT_DIR||path.join(root,'outputs/autonomous-memo-browser');fs.mkdirSync(out,{recursive:true});
const html=fs.readFileSync(path.join(root,'index.html'),'utf8'),libs=require('./helpers/browser_runtime.cjs').assetMap(html);
const server=http.createServer((req,res)=>{const file=path.resolve(root,'.'+(req.url.split('?')[0]==='/'?'/index.html':req.url.split('?')[0]));if(!file.startsWith(root+path.sep))return res.writeHead(403).end();fs.readFile(file,(error,data)=>{if(error)return res.writeHead(404).end();res.setHeader('Content-Type',({'.html':'text/html','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml'}[path.extname(file)]||'application/octet-stream')+'; charset=utf-8');res.end(data);});});
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port,browser=await chromium.launch({headless:true,executablePath:require('./helpers/browser_runtime.cjs').browserPath()});
 try{
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,serviceWorkers:'block'});
  await context.addInitScript(require('./helpers/seen_release.cjs'));
  await context.addInitScript(()=>{localStorage.setItem('storage_persist_prompted','true');});
  await context.route('**/*',route=>{const url=route.request().url();if(libs.has(url))return route.fulfill({path:libs.get(url),contentType:'application/javascript'});return url.startsWith(origin)||url.startsWith('data:')||url.startsWith('blob:')?route.continue():route.abort();});
  const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));page.on('dialog',dialog=>dialog.accept());
  await page.goto(origin,{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>document.getElementById('message-area')?.dataset.replyGesturesBound==='true');
  await page.evaluate(async()=>{db.characters=[{id:'memo-test',realName:'林间来信',remarkName:'林间来信',myName:'我',myPersona:'读书',maxMemory:20,worldBookIds:[],activeArchiveId:'archive-a',history:[{id:'u',role:'user',content:'今天雨停了。'},{id:'a',role:'assistant',content:'窗边的绿灯还亮着。'}],memoryJournals:[],autonomousMemos:{version:1,settings:{enabled:true,automatic:false,apiSource:'journal',cadence:10,maxPerDay:2},triggers:[],entries:[{id:'sealed-1',title:'雨后的旧书店',content:'店主把营业时间写在纸上。',theme:'雨天',visibility:'hidden',revealed:false,favorite:false,createdAt:Date.now()}]}}];db.groups=[];db.worldBooks=[];db.backupReminderSettings={enabled:false};await saveData();openChatRoom('memo-test','private');});
  const memoId=await page.evaluate(async()=>{
   const chat=db.characters[0];
   const memo=await addManualCharacterMemo(chat,{fact:'怕冷的合成记录'});
   await changeCharacterMemo(chat,memo.id,{useContext:false});
   openCharacterMemos(chat);
   return memo.id;
  });
  await page.locator('#character-memos-dialog .character-memos-panel').waitFor();
  await page.getByRole('checkbox',{name:'选择 怕冷的合成记录',exact:true}).check();
  const addJournal=page.getByRole('button',{name:'加入日记',exact:true});
  for(const added of [1,0]){
   await addJournal.tap();
   await page.getByText(`已加入 ${added} 条日记`,{exact:false}).waitFor();
  }
  const linked=await page.evaluate(async memoId=>{
   const chat=db.characters[0],saved=await dexieDB.characters.get(chat.id);
   return saved.memoryJournals.filter(journal=>journal.characterMemoId===memoId)
    .map(journal=>({content:journal.content,canRecall:characterMemoJournalAllowed(chat,journal)}));
  },memoId);
  assert.deepEqual(linked,[{content:'怕冷的合成记录',canRecall:false}]);
  console.log('PASS F-202: adding a paused memo twice saves one journal and keeps it excluded from recall');
  await page.getByRole('tab',{name:'AI 手记',exact:true}).tap();
  const autoControls=await page.locator('#character-memos-dialog .autonomous-memo-toolbar').evaluate(row=>{const buttons=[...row.querySelectorAll('button')],filter=row.querySelector('.autonomous-memo-filters'),filterButtons=[...filter.querySelectorAll('button')],rowRect=row.getBoundingClientRect(),buttonRects=buttons.map(b=>b.getBoundingClientRect()),filterRects=filterButtons.map(b=>b.getBoundingClientRect());return{count:buttons.length,inBounds:buttonRects.every(r=>r.left>=rowRect.left-1&&r.right<=rowRect.right+1),filterGap:filterRects[1].left-filterRects[0].right,filterDisplayGap:getComputedStyle(filter).gap};});
  assert.equal(autoControls.count,3,'write and both filters appear as three controls');
  assert.ok(autoControls.inBounds&&Math.abs(autoControls.filterGap-8)<1&&autoControls.filterDisplayGap==='8px','write and filters fit the toolbar with consistent filter spacing: '+JSON.stringify(autoControls));
  assert.equal(await page.locator('[data-autonomous-memo-id="sealed-1"]').getByText('这页手记仍处于封存状态').count(),1);
  assert.equal(await page.locator('[data-autonomous-memo-id="sealed-1"]').getByText('店主把营业时间写在纸上。').count(),0,'sealed content stays absent from the DOM');
  await page.locator('[data-autonomous-memo-id="sealed-1"]').getByRole('button',{name:'揭晓',exact:true}).tap();
  await page.locator('[data-autonomous-memo-id="sealed-1"]').getByRole('button',{name:'雨后的旧书店',exact:true}).tap();
  assert.equal(await page.locator('[data-autonomous-memo-id="sealed-1"]').getByText('店主把营业时间写在纸上。').count(),1);
  await page.locator('[data-autonomous-memo-id="sealed-1"]').getByRole('button',{name:'改标题',exact:true}).tap();
  await page.getByLabel('手记标题').fill('雨后灯亮的书店');
  await page.locator('[data-autonomous-memo-id="sealed-1"]').getByRole('button',{name:'保存',exact:true}).tap();
  assert.equal(await page.evaluate(()=>db.characters[0].autonomousMemos.entries[0].title),'雨后灯亮的书店');
  await page.locator('[data-autonomous-memo-id="sealed-1"]').getByRole('button',{name:'收藏',exact:true}).tap();
  await page.getByRole('button',{name:'已收藏',exact:true}).tap();
  assert.equal(await page.locator('[data-autonomous-memo-id="sealed-1"]').count(),1);
  await page.getByRole('tab',{name:'整理设置',exact:true}).tap();
  await page.getByRole('switch',{name:'启用自主手记',exact:true}).check();
  await page.getByLabel('整理上下文长度').selectOption('compact');
  await page.getByLabel('带入聊天有效轮数').fill('5');
  await page.getByLabel('带入聊天有效时长').selectOption('15');
  await page.getByRole('tab',{name:'AI 手记',exact:true}).tap();
  await page.evaluate(()=>{fetchAiResponse=async()=>JSON.stringify({decision:'write',title:'雨停后的灯',content:'店主重新写了一张营业时间表。',theme:'书店',visibility:'hidden'});resolveAutoMemoryApi=()=>({url:'https://mock.invalid',key:'fake',model:'mock'});});
  await page.getByRole('button',{name:'写一页',exact:true}).tap();
  await page.waitForFunction(()=>document.querySelector('#character-memos-dialog .memo-feedback')?.textContent.includes('已写下一页'));
  assert.equal(await page.evaluate(()=>db.characters[0].autonomousMemos.entries.length),2);
  await page.locator('[data-autonomous-memo-id="sealed-1"]').getByRole('button',{name:'带入聊天',exact:true}).tap();
  assert.equal(await page.evaluate(()=>db.characters[0].autonomousMemoContext.remainingTurns),5);
  await page.locator('#character-memos-dialog .autonomous-memo-context').getByRole('button',{name:'取消带入',exact:true}).tap();
  assert.equal(await page.evaluate(()=>db.characters[0].autonomousMemoContext),undefined);
  await page.setViewportSize({width:320,height:740});
  const narrowControls=await page.locator('#character-memos-dialog .autonomous-memo-toolbar').evaluate(row=>{const width=row.getBoundingClientRect().width,buttons=[...row.querySelectorAll('button')].map(b=>{const r=b.getBoundingClientRect();return{x:r.x,right:r.right}});return{width,buttons};});
  assert.ok(narrowControls.buttons.every(b=>b.x>=-1&&b.right<=narrowControls.width+1),'memo toolbar controls remain within the narrow layout: '+JSON.stringify(narrowControls));
  const panel=page.locator('#character-memos-dialog .character-memos-panel');
  assert.equal(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true,'memo sheet stays within a narrow viewport');
  const entry=page.locator('[data-autonomous-memo-id="sealed-1"]');
  await entry.getByRole('button',{name:'带入聊天',exact:true}).tap();
  const cancelContext=page.locator('#character-memos-dialog .autonomous-memo-context').getByRole('button',{name:'取消带入',exact:true});
  await cancelContext.waitFor();
  await entry.getByRole('button',{name:'删除',exact:true}).tap();
  await entry.waitFor({state:'detached'});
  await cancelContext.waitFor({state:'hidden'});
  const afterDelete=await page.evaluate(async()=>{
   const chat=db.characters[0],saved=await dexieDB.characters.get(chat.id);
   return {status:chat.autonomousMemoContext,savedStatus:saved.autonomousMemoContext,
    context:UvUAutonomousMemos.temporaryContext(chat),kept:saved.autonomousMemos.entries.map(entry=>entry.title)};
  });
  assert.deepEqual(afterDelete,{status:undefined,savedStatus:undefined,context:'',kept:['雨停后的灯']});
  console.log('PASS F-119: deleting the active note clears its UI and saved context while preserving the other note');
  assert.deepEqual(errors,[]);await page.screenshot({path:path.join(out,'autonomous-memo-320.png')});
  console.log('PASS integrated memo tabs, hidden sealed body, reveal, favorites, mock-model writing and 320px layout');
 }finally{await browser.close();server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
