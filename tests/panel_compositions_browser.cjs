const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require('./helpers/browser_runtime.cjs').playwright();
const root=path.resolve(__dirname,'..'),out=path.resolve(root,'outputs/mixed-production-20261113');fs.mkdirSync(out,{recursive:true});
const html=fs.readFileSync(path.join(root,'index.html'),'utf8'),libs=require('./helpers/browser_runtime.cjs').assetMap(html);
const server=http.createServer((req,res)=>{const p=path.resolve(root,'.'+(req.url.split('?')[0]==='/'?'/index.html':req.url.split('?')[0]));if(!p.startsWith(root+path.sep))return res.writeHead(403).end();fs.readFile(p,(e,b)=>{if(e)return res.writeHead(404).end();res.setHeader('Content-Type',({'.html':'text/html','.js':'application/javascript','.css':'text/css','.webp':'image/webp'}[path.extname(p)]||'application/octet-stream')+'; charset=utf-8');res.end(b)});});
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port,browser=await chromium.launch({headless:true,executablePath:require('./helpers/browser_runtime.cjs').browserPath()});try{
 const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
 await context.addInitScript(require('./helpers/seen_release.cjs'));
 await context.addInitScript(()=>{localStorage.setItem('storage_persist_prompted','true');document.addEventListener('click',()=>{if(typeof globalRescueClickCount!=='undefined')globalRescueClickCount=0;if(typeof globalRescueLastClickTime!=='undefined')globalRescueLastClickTime=0;},true);});
 await context.route('**/*',r=>{const url=r.request().url();if(libs.has(url))return r.fulfill({path:libs.get(url),contentType:'application/javascript'});return url.startsWith(origin)||url.startsWith('data:')||url.startsWith('blob:')?r.continue():r.abort();});
 const page=await context.newPage(),errors=[],geometry=[];page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());await page.goto(origin,{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>document.getElementById('message-area')?.dataset.replyGesturesBound==='true');
 await page.evaluate(async()=>{db.characters=['one','two'].map(id=>({id,realName:id==='one'?'沈砚':'另一位',remarkName:'',avatar:'',myAvatar:'',myName:'我',persona:'旧书店',history:[],memoryJournals:[],worldBookIds:[],maxMemory:20}));db.groups=[];db.backupReminderSettings={enabled:false};db.characters[0].memoryJournals=[{id:'fixture-memory',title:'周五的约定',content:'下午一起去书店。',createdAt:Date.now(),range:{start:0,end:0},isFavorited:true}];await saveData();openChatRoom('one','private');openMemoryLibrary();});
 const memory=page.locator('.memory-library > .feature-dialog-card');await memory.locator('.panel-composition-memory').waitFor();assert.equal(await memory.locator('.panel-composition-photo').count(),4);
 async function layout(panel,name){
  for(const [width,height]of [[390,844],[320,568],[390,420],[768,1024]]){
   await page.setViewportSize({width,height});
   const g=await panel.evaluate(el=>{
    const r=el.getBoundingClientRect(),hero=el.querySelector('.panel-composition'),label=hero.querySelector('.panel-composition-name').getBoundingClientRect();
    return{x:r.x,y:r.y,right:r.right,bottom:r.bottom,overflow:el.scrollWidth-el.clientWidth,border:getComputedStyle(hero).borderTopWidth,label:{x:label.x,y:label.y,h:label.height},photos:[...hero.querySelectorAll('.panel-composition-photo')].map(b=>{const p=b.getBoundingClientRect();return{key:b.dataset.photoKey,x:p.x,y:p.y,right:p.right,bottom:p.bottom,w:p.width,h:p.height}})};
   });
   assert(g.x>=-1&&g.y>=-1&&g.right<=width+1&&g.bottom<=height+1,JSON.stringify(g));assert(g.overflow<=1,JSON.stringify(g));assert.equal(g.border,'0px','artwork has no extra outer card');
   for(const p of g.photos)assert(p.w>0&&p.right<=g.right&&p.x>=g.x,JSON.stringify(p));
   if(name==='memory'){for(const p of g.photos){assert(Math.abs(p.w-p.h)<1,'photos stay circular');assert(Math.abs(p.y-g.photos[0].y)<1,'four photos align');}}
   else{const avatar=g.photos.find(p=>p.key==='avatar');assert(Math.abs(g.label.y+g.label.h/2-avatar.y-avatar.h/2)<1,'calendar name aligns with avatar');assert(g.label.x>=avatar.right+8,'calendar name stays beside avatar');}
   geometry.push({name,width,height,...g});
  }
  await page.setViewportSize({width:390,height:844});await panel.screenshot({path:path.join(out,name+'.png'),animations:'disabled'});
 }
 await layout(memory,'memory');
 async function upload(key,asset='tavern.webp'){await page.locator('#uvu-panel-artwork [data-artwork-pick="'+key+'"]').click();await page.locator('#uvu-panel-artwork input[type=file]').setInputFiles(path.join(root,'assets/panels',asset));await page.waitForFunction(()=>!document.querySelector('#uvu-panel-artwork .panel-primary').disabled&&[...document.querySelectorAll('#uvu-panel-artwork img')].some(i=>i.src.startsWith('data:')));}
 async function selectedRefresh(){await cal.locator('.panel-composition-calendar').evaluate(el=>el.refreshPanelArtwork());}
 async function save(){await page.locator('#uvu-panel-artwork .panel-primary').click();await page.locator('#uvu-panel-artwork').waitFor({state:'detached'});}
 await memory.getByRole('button',{name:'更换头像与配图',exact:true}).click();for(const key of ['avatar','memory1','memory2','memory3'])await upload(key);await save();
 const chosen=await page.evaluate(()=>({...db.characters[0].derivedPanelAppearance}));for(const key of ['avatar','memory1','memory2','memory3'])assert(chosen[key].startsWith('data:image/webp;'));
 assert.equal(await page.evaluate(()=>db.characters[0].avatar),'','panel avatar does not change chat avatar');assert.equal(await page.evaluate(()=>db.characters[1].derivedPanelAppearance),undefined);
 await memory.getByRole('button',{name:'更换配图一',exact:true}).click();await page.getByRole('button',{name:'恢复默认',exact:true}).click();await page.keyboard.press('Escape');assert.equal(await memory.locator('[data-photo-key=memory1] img').getAttribute('src'),chosen.memory1,'cancel preserves photo');
 await memory.getByRole('button',{name:'更换配图一',exact:true}).click();await upload('memory1','avatar.webp');await page.evaluate(()=>{window.realArtworkTransaction=dexieDB.transaction;dexieDB.transaction=async()=>{throw Error('fixture quota');};});await page.locator('#uvu-panel-artwork .panel-primary').click();await page.getByRole('status').filter({hasText:'图片保存失败'}).waitFor();assert.equal(await page.evaluate(()=>db.characters[0].derivedPanelAppearance.memory1),chosen.memory1);await page.evaluate(()=>{dexieDB.transaction=realArtworkTransaction;delete window.realArtworkTransaction;});await page.keyboard.press('Escape');
 await memory.getByRole('button',{name:'设置',exact:true}).click();assert.equal(await memory.locator('.panel-composition-memory:visible').count(),0,'artwork stays out of memory settings');await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>typeof db!=='undefined'&&db.characters?.some(c=>c.id==='one'));
 await page.evaluate(()=>{openChatRoom('one','private');openMemoryLibrary();});await memory.locator('.panel-composition-memory').waitFor();assert.equal(await memory.locator('[data-photo-key=memory3] img').getAttribute('src'),chosen.memory3,'memory photo survives reload');await memory.locator('.sheet-close').click();
 await page.evaluate(()=>{localStorage.setItem('uvu-calendar-view.v1',JSON.stringify({side:'character:one',date:'2026-11-13',month:'2026-11'}));openEnvironmentCalendar();});const cal=page.locator('.uvu-calendar');await cal.locator('.panel-composition-calendar').waitFor();assert.equal(await cal.locator('.panel-composition-photo').count(),3);await page.evaluate(()=>{delete db.characters[0].derivedPanelAppearance.avatar;});await selectedRefresh();await layout(cal,'calendar');await page.evaluate(value=>{db.characters[0].derivedPanelAppearance.avatar=value;},chosen.avatar);await selectedRefresh();
 await cal.getByRole('button',{name:'更换背景',exact:true}).click();for(const key of ['calendar','calendarDetail'])await upload(key,'memos.webp');await save();assert.equal(await page.evaluate(()=>db.characters[0].derivedPanelAppearance.memory1),chosen.memory1,'calendar edits preserve memory images');
 const selected=cal.getByLabel('日历所属位置');await cal.locator('.draft-calendar-location > summary').click();await selected.selectOption('character:two');assert.equal(await cal.locator('[data-photo-key=calendar] img').getAttribute('src'),'assets/panels/tavern.webp','characters keep separate backgrounds');await selected.selectOption('user');await cal.getByRole('button',{name:'更换背景',exact:true}).click();await upload('calendar');await save();const mine=await page.evaluate(()=>db.calendarData.prefs.panelAppearance.calendar);assert(mine.startsWith('data:'));
 await cal.getByRole('button',{name:'更换背景',exact:true}).click();await upload('calendar','avatar.webp');await page.evaluate(()=>{window.realArtworkTransaction=dexieDB.transaction;dexieDB.transaction=async()=>{throw Error('fixture personal quota');};});await page.locator('#uvu-panel-artwork .panel-primary').click();await page.getByRole('status').filter({hasText:'图片保存失败'}).waitFor();assert.equal(await page.evaluate(()=>db.calendarData.prefs.panelAppearance.calendar),mine,'failed personal save keeps original image');await page.evaluate(()=>{dexieDB.transaction=realArtworkTransaction;delete window.realArtworkTransaction;});await page.keyboard.press('Escape');
 await cal.getByRole('button',{name:'更换背景',exact:true}).click();await page.evaluate(()=>{const s=document.querySelector('select[aria-label="日历所属位置"]');s.value='character:two';s.dispatchEvent(new Event('change',{bubbles:true}));});await page.locator('#uvu-panel-artwork .panel-primary').click();await page.getByRole('status').filter({hasText:'角色已改变'}).waitFor();await page.keyboard.press('Escape');
 await selected.selectOption('user');await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>typeof db!=='undefined'&&db.calendarData?.prefs?.panelAppearance);await page.evaluate(()=>openEnvironmentCalendar());await cal.locator('.panel-composition-calendar').waitFor();assert.equal(await cal.locator('[data-photo-key=calendar] img').getAttribute('src'),mine,'personal calendar image survives reload');
 await cal.getByRole('button',{name:'更换背景',exact:true}).click();await page.getByRole('button',{name:'恢复默认',exact:true}).click();await save();assert.equal(await cal.locator('[data-photo-key=calendar] img').getAttribute('src'),'assets/panels/tavern.webp');
 await cal.locator('.sheet-close').click();
 const oldCover='assets/panels/tavern.webp';
 async function openMemos(id){
  await page.evaluate(target=>{openChatRoom(target,'private');openCharacterMemos(db.characters.find(c=>c.id===target));},id);
 }
 await page.evaluate(async src=>{db.characters[0].derivedPanelAppearance.memos=src;await saveData();},oldCover);
 await openMemos('one');
 const memo=page.locator('#character-memos-dialog'),cover=memo.getByRole('button',{name:'更换备忘录封面'}),editor=page.locator('#uvu-panel-artwork');
 const coverImage=cover.locator('img');
 assert.equal(await coverImage.getAttribute('src'),oldCover);
 assert.equal(await memo.locator('.panel-composition').count(),0);
 assert.deepEqual(await cover.evaluate(b=>[b.offsetWidth,b.offsetHeight]),[84,56]);
 await cover.focus();
 await page.keyboard.press('Enter');
 assert.equal(await editor.locator('.panel-artwork-preview-cover').getAttribute('src'),oldCover);
 await editor.getByRole('button',{name:'恢复默认'}).click();
 await page.keyboard.press('Escape');
 assert.equal(await editor.count(),0);
 assert.equal(await coverImage.getAttribute('src'),oldCover,'cancel retains legacy cover');
 await page.waitForFunction(()=>document.activeElement?.matches('#character-memos-dialog .gp-memo-cover'));
 await cover.click();
 await upload('background','memos.webp');
 for(const width of [320,390]){
  await page.setViewportSize({width,height:844});
  const fit=await editor.getByRole('button',{name:'保存',exact:true}).evaluate(button=>{
   const label=document.createRange();label.selectNodeContents(button);
   return label.getClientRects().length===1&&button.scrollWidth<=button.clientWidth+1;
  });
  assert(fit,'memo cover save label fits at '+width+'px');
 }
 await editor.screenshot({path:path.join(out,'memo-cover-editor.png')});
 await save();
 const savedCover=await coverImage.getAttribute('src');
 assert.match(savedCover,/^data:image\/webp;/);
 assert.equal(await page.evaluate(()=>db.characters[0].derivedPanelAppearance.memory1),chosen.memory1);
 await cover.click();
 await editor.getByRole('button',{name:'恢复默认'}).click();
 await page.evaluate(()=>{window.memoArchive=db.characters[0].activeArchiveId;db.characters[0].activeArchiveId='another-archive';});
 await editor.getByRole('button',{name:'保存',exact:true}).click();
 await editor.getByRole('status').filter({hasText:'角色已改变'}).waitFor();
 await page.evaluate(()=>{db.characters[0].activeArchiveId=window.memoArchive;});
 await page.keyboard.press('Escape');
 assert.equal(await coverImage.getAttribute('src'),savedCover,'stale archive cannot commit a cover reset');
 await page.reload({waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>db?.characters?.some(c=>c.id==='one'));
 await openMemos('one');
 assert.equal(await coverImage.getAttribute('src'),savedCover,'cover is restored from IndexedDB');
 await memo.screenshot({path:path.join(out,'memo-cover-saved.png')});
 await memo.getByRole('button',{name:'返回',exact:true}).click();
 await openMemos('two');
 assert.equal(await coverImage.getAttribute('src'),'assets/panels/memos.webp','second character has its own cover');
 await memo.getByRole('button',{name:'返回',exact:true}).click();
 await openMemos('one');
 await cover.click();
 await editor.getByRole('button',{name:'恢复默认'}).click();
 await save();
 assert.equal(await coverImage.getAttribute('src'),'assets/panels/memos.webp');
 assert.equal(await page.evaluate(async()=>(await dexieDB.characters.get('one')).derivedPanelAppearance.memos),'');
 assert.equal(await page.evaluate(()=>db.characters[0].avatar),'','editing cover preserves chat avatar');
 assert.deepEqual(errors,[]);fs.writeFileSync(path.join(out,'verification.json'),JSON.stringify({errors,geometry},null,2));console.log('PASS memory, calendar and memo artwork, responsive layout, save/reload/reset/cancel/failure and owner isolation');
}finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}})().catch(e=>{console.error(e);process.exitCode=1;server.closeAllConnections();server.close();});
