// Real app DOM and local fixtures only. No accounts, paid APIs or rescue-counter bypass.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require('./helpers/browser_runtime.cjs').playwright();
const root=path.resolve(__dirname,'..'),out=path.join(root,'outputs/remaining-optimizations');fs.mkdirSync(out,{recursive:true});
const html=fs.readFileSync(path.join(root,'index.html'),'utf8'),libs=require('./helpers/browser_runtime.cjs').assetMap(html);
const server=http.createServer((req,res)=>{const p=path.resolve(root,'.'+(req.url.split('?')[0]==='/'?'/index.html':req.url.split('?')[0]));if(!p.startsWith(root+path.sep))return res.writeHead(403).end();fs.readFile(p,(e,b)=>{if(e)return res.writeHead(404).end();res.setHeader('Content-Type',({'.js':'application/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml'}[path.extname(p)]||'application/octet-stream')+'; charset=utf-8');res.end(b);});});
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:require('./helpers/browser_runtime.cjs').browserPath()});
try{
 const ctx=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,serviceWorkers:'block'});
 await ctx.addInitScript(()=>{localStorage.setItem('lastSeenVersion','1.8.9');localStorage.setItem('storage_persist_prompted','true');});
 await ctx.route('**/*',r=>{const u=r.request().url();if(libs.has(u))return r.fulfill({path:libs.get(u),contentType:'application/javascript'});if(u.startsWith('https://fixture.invalid/')&&u.endsWith('/models'))return r.fulfill({json:{data:[{id:'fixture'}]}});return u.startsWith(origin)||u.startsWith('data:')||u.startsWith('blob:')?r.continue():r.abort();});
 const page=await ctx.newPage(),errors=[];page.setDefaultTimeout(8000);page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 await page.goto(origin,{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>document.getElementById('message-area')?.dataset.replyGesturesBound==='true');
 await page.evaluate(async()=>{
  for(const key of ['guide_search_entry','guide_char_gallery','guide_group_summary','guide_group_notice','guide_group_gossip'])localStorage.setItem(key,'true');GuideSystem.cleanup();
  const c={id:'audit-role',realName:'陆沉',myName:'我',myPersona:'读书',persona:'教师',activeArchiveId:'main',maxMemory:20,worldBookIds:[],history:[{id:'one',role:'user',content:'我不吃花生。',timestamp:Date.now()}],memoryJournals:[{id:'j',title:'饮食记录',content:'我不吃花生。未知的旅行。',range:{start:1,end:1},isFavorited:true,createdAt:Date.now()}],moments:[{id:'post',author:'陆沉',content:'今天下课了',comments:[],likes:[]}]};db.characters=[c];db.groups=[];db.worldBooks=[];
  await addManualCharacterMemo(c,{fact:'喜欢喝绿茶'});await addManualCharacterMemo(c,{fact:'喜欢喝绿茶，少放糖'});
  await saveData();openChatRoom(c.id,'private');openCharacterMemos(c);
 });
 await page.getByRole('tab',{name:'整理设置',exact:true}).tap();
 const memo=page.locator('#character-memos-dialog');assert.match(await memo.locator('.memo-management-settings').textContent(),/本存档 2\/500/);
 await memo.getByText('本轮可用记忆',{exact:true}).tap();assert.match(await memo.locator('.memo-diagnostics').first().textContent(),/备忘录未启用/);
 await memo.locator('summary').filter({hasText:/^相近记录$/}).tap();
 await memo.getByRole('button',{name:'检查相近记录',exact:true}).tap();
 assert.equal(await memo.getByRole('button',{name:'查看第一条',exact:true}).count(),1);
 await memo.getByRole('switch',{name:'启用备忘录',exact:true}).check();await page.waitForFunction(()=>db.characters[0].characterMemos.settings.enabled===true);
 await memo.getByText('语义相近检查',{exact:true}).tap();await memo.getByRole('switch',{name:'允许语义相近检查',exact:true}).check();await page.waitForFunction(()=>db.characters[0].characterMemos.settings.semanticHints===true);
 await page.evaluate(()=>{window.semanticCalls=0;resolveVectorMemoryApi=()=>({url:'https://fixture.invalid',key:'fake',embeddingModel:'test'});requestMemoryEmbeddings=async texts=>{semanticCalls++;return texts.map(()=>[1,0]);};});
 await memo.getByRole('button',{name:'检查语义相近',exact:true}).tap();await memo.getByText('已检查2条最近有效记录 · 1组相近提示',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>semanticCalls),1);
 await memo.screenshot({path:path.join(out,'memo-semantic.png')});
 await page.evaluate(()=>{requestMemoryEmbeddings=()=>new Promise(resolve=>window.semanticRelease=resolve);});await memo.getByRole('button',{name:'检查语义相近',exact:true}).tap();await memo.getByRole('button',{name:'取消检查',exact:true}).tap();await memo.getByText('检查已取消或来源、配置已变化',{exact:true}).waitFor();await page.evaluate(()=>semanticRelease([[1,0],[1,0]]));
 await memo.screenshot({path:path.join(out,'memo-diagnostics.png')});await memo.getByRole('button',{name:'返回',exact:true}).tap();
 await page.evaluate(()=>{setupMemoryLibrary();setupMemoryLibrary();openMemoryLibrary();});assert.equal(await page.locator('#memory-library-open').count(),1);
 await page.locator('.memory-library-card[data-memory-id="j"]').getByRole('button',{name:'阅读记忆',exact:true}).tap();const reader=page.locator('#draft-memory-reader');await reader.getByRole('button',{name:'查看原文',exact:true}).tap();await reader.getByText('逐句核对',{exact:true}).tap();
 await reader.getByRole('button',{name:'第 1 楼',exact:true}).tap();assert.match(await reader.locator('.draft-memory-original').textContent(),/无逐字匹配/);
 await page.evaluate(()=>db.characters[0].history[0].content='我现在改过这句话');await reader.getByRole('button',{name:'第 1 楼',exact:true}).tap();assert.match(await reader.locator('.draft-memory-original').textContent(),/原消息已变化/);
 await reader.screenshot({path:path.join(out,'summary-sources.png')});await reader.getByRole('button',{name:'关闭',exact:true}).tap();await page.locator('.memory-library [data-action=close]').tap();
 await page.evaluate(async()=>{
  const c=db.characters[0],C=UvUCalendar,key=C.owner(c),date=C.addDays(C.today(),1);await C.saveProfile(key,{autonomy:true,reviewChanges:true});
  const a=await C.saveEvent({owner:key,title:'原备课',start:date,time:'09:00',endTime:'10:00'}),b=await C.saveEvent({owner:key,title:'保留散步',start:date,time:'18:00',endTime:'19:00'});
  window.auditOldIds=[a.id,b.id];db.apiSettings={...db.apiSettings,url:'https://fixture.invalid',key:'fixture',model:'fixture'};
  fetchAiResponse=async()=>JSON.stringify({events:[{action:'update',id:a.id,title:'调整备课',time:'10:00',endTime:'11:00'},{action:'delete',id:b.id}],mood:{mood:'calm'}});
  UvUCalendarAI.defer(c,await UvUCalendarAI.generate(c,date,undefined,{update:true}));
  localStorage.setItem('uvu-calendar-view.v1',JSON.stringify({side:'character:'+c.id,date,month:date.slice(0,7),mode:'schedule'}));await saveData();
 });
 await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>document.getElementById('message-area')?.dataset.replyGesturesBound==='true');
 await page.evaluate(()=>{GuideSystem.cleanup();openChatRoom(db.characters[0].id,'private');openEnvironmentCalendar();});
 const cal=page.locator('.uvu-calendar');await cal.getByText('更多操作',{exact:true}).tap();await cal.getByRole('button',{name:'审核安排',exact:true}).tap();const plan=page.locator('#calendar-plan-preview');assert.match(await plan.textContent(),/原安排：09:00 原备课/);
 assert.equal(await plan.locator('.calendar-check').first().evaluate(el=>getComputedStyle(el).flexDirection),'row','review checkboxes stay beside their action labels');
 await plan.getByLabel(/^删除 ·/).uncheck();await plan.screenshot({path:path.join(out,'calendar-review.png')});await plan.getByRole('button',{name:'保存',exact:true}).tap();await plan.waitFor({state:'detached'});
 assert.deepEqual(await page.evaluate(()=>UvUCalendar.state().events.map(e=>e.title)),['调整备课','保留散步']);assert.equal(await page.evaluate(()=>UvUCalendar.state().moods.length),0);
 await cal.getByRole('button',{name:'日历设置',exact:true}).tap();assert.equal(await page.locator('#calendar-preferences').getByLabel('自动安排先审核',{exact:true}).isChecked(),true);await page.locator('#calendar-preferences .sheet-close').tap();await cal.locator('.sheet-close').tap();
 await page.evaluate(async()=>{
  db.apiSettings.secondary = {enabled:true, provider:'newapi', url:'https://fixture.invalid', key:'fixture', model:'fixture'};
  const c=db.characters[0];await UvUMoments.configure(c,{enabled:true,charReplies:true,cooldown:5});fetchAiResponse=async()=>JSON.stringify({action:'comment',content:'结束了一天的课。',replyToCommentId:null});await UvUMomentsAI.generate(c,'post');UvUMomentsUI.settings(c);});
 const social = page.locator('[data-gemini-panel=social]');
 await social.locator('summary').filter({hasText:/^互动设置$/}).tap();
 await social.getByText('本次互动',{exact:true}).tap();
 assert.match(await social.textContent(),/请求 1\/1 次/);
 await social.getByRole('button',{name:'返回',exact:true}).tap();
 await page.evaluate(()=>{
  openChatRoom(db.characters[0].id,'private');const bubble=document.createElement('button');bubble.textContent='本地语音诊断样本';document.getElementById('message-area').append(bubble);
  MiniMaxSpeech.inspect(bubble,{emotion:'happy',speed:1.1,pauseCount:1,segmentDetails:[{text:'明天一起去看书。',emotion:'happy',speed:1.1,pauses:[{after:'明天',seconds:.4}],usageCharacters:8,cacheHit:false},{text:'就这样约定了。',emotion:'calm',speed:1,pauses:[],usageCharacters:0,cacheHit:true}]});
 });
 assert.equal(await page.locator('#error-modal-overlay').count(),0);
 const speech=page.locator('.minimax-message-diagnostic');await speech.getByText('语音详情',{exact:true}).tap();await speech.getByText('分段参数',{exact:true}).tap();assert.match(await speech.textContent(),/“明天”后停顿 0.4 秒/);assert.match(await speech.textContent(),/第 2 段 · calm · 语速 1 · 音频缓存/);assert.doesNotMatch(await speech.textContent(),/<#|<emotion/);await speech.screenshot({path:path.join(out,'speech-segments.png')});
 let directorCalls=0,ttsCalls=0;
 await page.route('https://director-fixture.test/**',r=>{directorCalls++;return r.fulfill({json:{choices:[{message:{content:JSON.stringify({emotion:'calm',speedMultiplier:.9,pauses:[{after:'你好，',seconds:.4}]})}}],usage:{prompt_tokens:11,completion_tokens:5}}});});
 await page.route('https://api.minimaxi.com/**',r=>{ttsCalls++;return r.abort();});
 await page.evaluate(()=>{const c=db.characters[0],message={id:'preview-voice',role:'assistant',content:'[陆沉的语音：你好，明天见。]',timestamp:Date.now()};c.history.push(message);addMessageBubble(message,c.id,'private');db.minimaxTtsSettings={...(db.minimaxTtsSettings||{}),director:{enabled:true,endpoint:'https://director-fixture.test/v1',apiKey:'fake',model:'fixture'}};switchScreen('api-settings-screen');});
 await page.getByRole('button',{name:'导演预览',exact:true}).tap();
 const preview=page.locator('#minimax-director-preview-dialog');await preview.getByLabel('预览台词',{exact:true}).fill('你好，明天见。');
 await page.evaluate(()=>{document.getElementById('minimax-director-enabled').checked=true;document.getElementById('minimax-director-endpoint').value='https://director-fixture.test/v1';document.getElementById('minimax-director-key').value='fake';document.getElementById('minimax-director-model').value='fixture';});
 await preview.getByRole('button',{name:'分析语气',exact:true}).tap();await preview.getByText('分析完成，尚未合成语音',{exact:true}).waitFor();assert.match(await preview.textContent(),/Token 11\/5/);assert.match(await preview.textContent(),/后停顿 0.4 秒/);assert.equal(directorCalls,1);assert.equal(ttsCalls,0);assert.doesNotMatch(await preview.textContent(),/<#/);
 for(const size of [{width:320,height:740},{width:390,height:420}]){await page.setViewportSize(size);assert.equal(await preview.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);await preview.screenshot({path:path.join(out,'director-preview-'+size.width+'.png')});}
 await preview.getByLabel('预览语音来源',{exact:true}).selectOption('0');assert.equal(await preview.getByLabel('预览台词',{exact:true}).getAttribute('readonly'),'');await preview.getByRole('button',{name:'分析语气',exact:true}).tap();await preview.getByText('分析完成，尚未合成语音',{exact:true}).waitFor();assert.match(await preview.textContent(),/第 1 段 · calm/);assert.equal(directorCalls,2);assert.equal(ttsCalls,0);
 await page.evaluate(()=>{db.characters[0].history=db.characters[0].history.filter(m=>m.id!=='preview-voice');});await preview.getByRole('button',{name:'播放语音',exact:true}).tap();await preview.getByText('来源或设置已变化，请重新分析',{exact:true}).waitFor();assert.equal(ttsCalls,0);assert.equal(directorCalls,2);
 await preview.locator('.sheet-close').tap();await page.setViewportSize({width:390,height:844});
 await page.evaluate(()=>switchScreen('storage-analysis-screen'));await page.getByRole('checkbox',{name:/添加分块完整性校验/}).waitFor({state:'visible'});assert.equal(await page.getByRole('checkbox',{name:/添加分块完整性校验/}).isChecked(),false);
 await page.getByRole('checkbox',{name:/添加分块完整性校验/}).check();
 const checksum=await page.evaluate(async()=>{Object.keys(selectedModules).forEach(key=>selectedModules[key]=key==='chats');let blob;const old=URL.createObjectURL;URL.createObjectURL=value=>{blob=value;return old(value)};try{await handleExport();}finally{URL.createObjectURL=old;}const json=JSON.parse(await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).text());const selected=await storageReadBackup(new File([blob],'test.ee'),{chats:true});const before=JSON.stringify(db.characters);json.modules.characters[0].history[0].content='corrupted';let error='';try{await storageReadBackup(new File([JSON.stringify(json)],'bad.json'),{chats:true});}catch(e){error=e.message;}return {has:json.backupManifest.integrity.algorithm,restored:selected.characters[0].id,error,unchanged:before===JSON.stringify(db.characters)};});
 assert.equal(checksum.has,'SHA-256');assert.equal(checksum.restored,'audit-role');assert.match(checksum.error,/characters/);assert.equal(checksum.unchanged,true);
 await page.evaluate(()=>switchScreen('uvu-story-bridge-screen'));await page.getByRole('button',{name:'剧情审核',exact:true}).tap();
 const rules=page.locator('#uvu-bridge-rule-preview');await rules.locator('summary').tap();await rules.getByLabel('检查剧情原文').fill('<content>审核正文。</content><status>秘密状态</status>');
 for(let i=0;i<6;i++)await rules.getByRole('button',{name:'检查正文',exact:true}).tap();assert.equal(await page.locator('#global-rescue-panel').count(),0,'ordinary Tavern controls do not open background rescue');assert.match(await rules.locator('pre').textContent(),/命中 content/);assert.doesNotMatch(await rules.locator('pre').textContent(),/秘密状态/);
 await rules.getByLabel('规则名称',{exact:true}).fill('我的正文');await rules.getByLabel('正文规则',{exact:true}).selectOption('custom');await rules.getByLabel('自定义正文标签',{exact:true}).fill('content');await rules.getByLabel('排除标签',{exact:true}).fill('extra');await rules.getByRole('button',{name:'保存规则',exact:true}).tap();await rules.getByText('规则已保存到当前浏览器',{exact:true}).waitFor();
 const [ruleDownload]=await Promise.all([page.waitForEvent('download'),rules.getByRole('button',{name:'导出规则',exact:true}).tap()]);const ruleFile=fs.readFileSync(await ruleDownload.path());assert.equal(JSON.parse(ruleFile).rules[0].excludeTags,'extra');
 await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>document.getElementById('message-area')?.dataset.replyGesturesBound==='true');await page.evaluate(()=>{GuideSystem.cleanup();switchScreen('uvu-story-bridge-screen');});await page.getByRole('button',{name:'剧情审核',exact:true}).tap();await rules.locator('summary').tap();assert.equal(await rules.getByLabel('已保存规则',{exact:true}).inputValue(),'我的正文');assert.equal(await rules.getByLabel('排除标签',{exact:true}).inputValue(),'extra');
 await rules.getByRole('button',{name:'删除规则',exact:true}).tap();await rules.getByLabel('导入正文规则文件',{exact:true}).setInputFiles({name:'rules.json',mimeType:'application/json',buffer:ruleFile});await rules.getByText('规则已导入；仅用于本机预览',{exact:true}).waitFor();assert.equal(await rules.getByLabel('已保存规则',{exact:true}).inputValue(),'我的正文');
 await rules.getByLabel('检查剧情原文').fill('<content>正文<extra>删除内容</extra></content>');await rules.getByRole('button',{name:'检查正文',exact:true}).tap();assert.doesNotMatch(await rules.locator('pre').textContent(),/删除内容/);
 await rules.getByLabel('导入正文规则文件',{exact:true}).setInputFiles({name:'bad.json',mimeType:'application/json',buffer:Buffer.from('{bad')});await rules.getByText(/^操作失败：/).waitFor();assert.equal(await rules.getByLabel('已保存规则',{exact:true}).inputValue(),'我的正文');
 for(const [width,height]of [[320,740],[390,844],[402,420]]){await page.setViewportSize({width,height});assert.equal(await rules.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);await rules.screenshot({path:path.join(out,'rule-preview-'+width+'.png')});}
 await page.setViewportSize({width:390,height:844});let mainCalls=0;
 await page.route('https://request-fixture.test/**',r=>{mainCalls++;return r.fulfill({json:{choices:[{message:{content:'[陆沉：好的，我记下了。]'}}]}});});
 await page.evaluate(async () => {
  const c = db.characters[0];
  // The earlier calendar review enabled a separate post-reply request on this same endpoint.
  await UvUCalendar.saveProfile(UvUCalendar.owner(c), { autonomy: false, autoGenerate: false });
  c.history = [{id:'test-question',role:'user',content:'我不吃花生。',timestamp:Date.now()}];
  c.autoMemorySettings = {};
  c.characterMemos.settings = {...c.characterMemos.settings,enabled:false,automatic:false};
  db.apiSettings = {provider:'newapi',url:'https://request-fixture.test',key:'LOCAL_KEY',model:'fixture',streamEnabled:false};
  db.cotSettings.enabled = false;
  openChatRoom(c.id,'private');
  openCharacterMemos(c);
 });
 await page.getByRole('tab',{name:'整理设置',exact:true}).tap();await memo.getByText('实际请求诊断',{exact:true}).tap();assert.equal(await memo.getByRole('switch',{name:'记录实际请求诊断',exact:true}).isChecked(),false);await memo.getByRole('switch',{name:'记录实际请求诊断',exact:true}).check();await memo.getByRole('button',{name:'返回',exact:true}).tap();
 await page.evaluate(() => getAiReply(db.characters[0].id,'private',true));
 const report = await page.evaluate(() => UvURequestDiagnostics.get(db.characters[0],'private'));
 assert.equal(report.status,'completed');
 assert.equal(report.journals[0].matched,true);
 assert.doesNotMatch(JSON.stringify(report),/LOCAL_KEY|我不吃花生/);
 await page.evaluate(()=>openCharacterMemos(db.characters[0]));await page.getByRole('tab',{name:'整理设置',exact:true}).tap();await memo.getByText('实际请求诊断',{exact:true}).tap();await memo.getByText(/回复已完成/).waitFor();await memo.getByText('日记来源 1',{exact:true}).tap();assert.match(await memo.textContent(),/已匹配/);
 for(const [width,height]of [[320,740],[390,420]]){await page.setViewportSize({width,height});assert.equal(await memo.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);await memo.screenshot({path:path.join(out,'request-diagnostic-'+width+'.png')});}
 await memo.getByRole('button',{name:'清除诊断',exact:true}).tap();await memo.getByText('暂无记录，开启后发送一轮聊天再刷新',{exact:true}).waitFor();await memo.getByRole('switch',{name:'记录实际请求诊断',exact:true}).uncheck();
 assert.equal(mainCalls, 1, 'recording and viewing diagnostics should issue only the chat request');
 assert.deepEqual(errors,[]);console.log('PASS memo semantic opt-in/cancel, refreshed calendar review/apply, director-only preview/no TTS/narrow-screen, optional backup integrity entry, existing diagnostic and Tavern controls');
}finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}})().catch(e=>{console.error(e);process.exitCode=1;server.closeAllConnections();server.close();});
