// Current full-page routes, real DOM and callbacks. Legacy snapshot geometry is
// superseded by semantic behavior and viewport containment, never production CSS.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {fullApp,root}=require('./helpers/full_app_browser.cjs');
(async()=>{const app=await fullApp();try{
 const {page,errors}=await app.page();page.setDefaultTimeout(8000);await page.addStyleTag({content:'#global-rescue-panel{display:none!important}'});
 await page.evaluate(async()=>{const c={id:'layout',realName:'很长的角色名称 Layout Character',myName:'我',persona:'温和',myPersona:'',history:[],memoryJournals:[],maxMemory:20,worldBookIds:[]};db.characters=[c];db.groups=[];await saveData();openChatRoom(c.id,'private');});
 const before=await page.locator('#send-message-btn').evaluate(el=>({html:el.outerHTML,font:getComputedStyle(el).font}));
 const output=path.resolve(root,'outputs/derived-panels-current');fs.mkdirSync(output,{recursive:true});
 async function inspect(name,selector){const panel=page.locator(selector).last();await panel.waitFor({state:'visible'});for(const [width,height]of [[320,740],[390,844],[768,844],[390,420]]){await page.setViewportSize({width,height});await panel.evaluate(el=>Promise.all(el.getAnimations({subtree:true}).map(a=>a.finished.catch(()=>{}))));const r=await panel.evaluate(el=>{const b=el.getBoundingClientRect();return{width:b.width,height:b.height,overflow:el.scrollWidth-el.clientWidth}});assert.ok(r.width<=width+1&&r.height<=height+1&&r.overflow<=1,name+': '+JSON.stringify(r));}await page.setViewportSize({width:390,height:844});await panel.screenshot({path:path.join(output,name+'.png'),animations:'disabled'});console.log('PASS',name);}
 await page.evaluate(()=>openSharedDocumentDialog());await inspect('file','#shared-document-dialog .shared-document-dialog');
 await page.getByLabel('选择分享文件').setInputFiles({name:'很长的文件名称-and-中文.txt',mimeType:'text/plain',buffer:Buffer.from('正文\n'.repeat(80))});
 const file=page.locator('#shared-document-dialog');
 const editCopy=file.getByRole('button',{name:'编辑副本',exact:true});
 const fileBody=file.getByLabel('文件正文',{exact:true});
 const fileBack=file.getByRole('button',{name:'返回',exact:true});
 await editCopy.click();await inspect('editor','#shared-document-dialog .shared-document-dialog');
 assert.equal(await fileBody.isEditable(),true);
 await fileBody.fill('保留的草稿');
 await fileBack.click();await editCopy.click();
 assert.equal(await fileBody.inputValue(),'保留的草稿');
 await fileBack.click();await file.getByRole('button',{name:'查看正文',exact:true}).click();
 assert.equal(await fileBody.inputValue(),'保留的草稿');
 const exportActions = file.locator('.gp-page .shared-document-export-actions');
 const exportButtons = exportActions.getByRole('button');
 assert.equal(await exportButtons.count(), 3);
 for (const [width, height] of [[390, 844], [320, 568], [360, 740], [390, 420], [768, 844]]) {
  await page.setViewportSize({ width, height });
  await exportActions.scrollIntoViewIfNeeded();
  const layout = await exportActions.evaluate(row => {
   const bounds = row.getBoundingClientRect();
   return [...row.querySelectorAll('button')].map(button => {
    const box = button.getBoundingClientRect();
    const contents = document.createRange();
    contents.selectNodeContents(button);
    const content = contents.getBoundingClientRect();
    return {
     name: button.textContent.trim(),
     x: box.left,
     right: box.right,
     y: box.top,
     bottom: box.bottom,
     fits: box.left >= bounds.left - 1 && box.right <= bounds.right + 1 &&
      content.left >= box.left - 1 && content.right <= box.right + 1
    };
   });
  });
  assert.ok(layout.every(button => button.fits), 'file export labels fit at ' + width + 'px: ' + JSON.stringify(layout));
  for (const [index, button] of layout.entries()) {
   assert.ok(layout.slice(index + 1).every(next => button.right <= next.x + 1 ||
    next.right <= button.x + 1 || button.bottom <= next.y + 1 || next.bottom <= button.y + 1),
   'file export controls do not overlap at ' + width + 'px: ' + JSON.stringify(layout));
   await exportButtons.nth(index).click({ trial: true });
  }
  if (width === 390 && height === 844) {
   await file.locator('.gp-panel').screenshot({ path: path.join(output, 'file-exports.png'), animations: 'disabled' });
  }
 }
 await page.setViewportSize({ width: 390, height: 844 });
 await fileBack.click();await fileBack.click();
 const memory = page.locator('#auto-memory-modal');
 const summaryTab = memory.locator('#auto-memory-summary-tab');
 const vectorTab = memory.locator('#auto-memory-vector-tab');
 const vectorEnabled = memory.locator('#auto-memory-vector-enabled');
 const save = memory.getByRole('button', { name: '保存', exact: true });

 await page.evaluate(() => document.getElementById('auto-memory-settings-btn').click());
 await inspect('summary', '#auto-memory-modal .auto-memory-dialog');
 assert.equal(await summaryTab.getAttribute('aria-selected'), 'true');
 assert.equal(await memory.locator('#auto-memory-stat-total').innerText(), '0');
 await memory.locator('[name=keepRecent]').fill('10');
 await save.click();
 await memory.waitFor({ state: 'hidden' });
 assert.equal(await page.evaluate(() => db.characters[0].autoMemorySettings.keepRecent), 10);

 const vectorUrl = 'https://vector.fixture.invalid/v1';
 const vectorRequests = [];
 page.on('request', request => {
  if (request.url().startsWith(vectorUrl)) vectorRequests.push(request.url());
 });
 const openVector = () => page.evaluate(() => document.getElementById('vector-memory-settings-btn').click());
 const vectorApi = memory.locator('#vector-api-panel');
 const openVectorApi = async () => {
  const section = memory.locator('#auto-memory-vector-view .uvu-am-detail > summary').filter({ hasText: '向量 API' });
  if (!(await section.locator('..').evaluate(el => el.open))) await section.click();
  if (!(await vectorApi.evaluate(el => el.open))) await vectorApi.locator(':scope > summary').click();
 };
 await openVector();
 await inspect('vector', '#auto-memory-modal .auto-memory-dialog');
 assert.equal(await vectorTab.getAttribute('aria-selected'), 'true');
 assert.equal(await memory.locator('#auto-memory-run').isHidden(), true);
 assert.equal(await memory.locator('.auto-memory-range').isVisible(), false);
 await vectorEnabled.check();
 await vectorTab.press('ArrowLeft');
 assert.equal(await summaryTab.getAttribute('aria-selected'), 'true');
 await vectorTab.click();
 await openVectorApi();
 const url = vectorApi.locator('#vector-api-url');
 assert.equal(await url.isEditable(), true);
 await url.fill(vectorUrl);
 await vectorEnabled.uncheck();
 await save.click();
 await memory.waitFor({ state: 'hidden' });

 await openVector();
 await openVectorApi();
 assert.equal(await url.inputValue(), vectorUrl);
 assert.equal(await vectorEnabled.isChecked(), false);
 await summaryTab.click();
 assert.equal(await memory.locator('[name=keepRecent]').inputValue(), '10');
 await memory.locator('#auto-memory-close').click();
 await memory.waitFor({ state: 'hidden' });
 assert.deepEqual(vectorRequests, []);
 await page.evaluate(async()=>{
  const settings=MCPServices.settings();
  settings.services=[{id:'fixture',name:'本地测试服务',url:'https://fixture.invalid/mcp',enabled:true,auth:'none',protocol:'2025-03-26'}];
  await MCPServices.save(settings);openMcpSettings();
 });
 const mcp=page.locator('#mcp-services .mcp-settings');
 const mcpBack=mcp.locator('.gp-head').getByRole('button',{name:'返回',exact:true});
 await inspect('mcp','#mcp-services .mcp-settings');
 await mcp.getByRole('button',{name:'选择服务 本地测试服务',exact:true}).click();
 await mcp.getByRole('button',{name:'管理工具授权',exact:true}).click();
 await mcp.locator('.mcp-tools-area').waitFor();
 await mcpBack.click();
 await mcp.getByRole('button',{name:'设置角色权限',exact:true}).click();
 await mcp.locator('.mcp-roles-area').waitFor();
 await mcp.getByRole('button',{name:'判断接口',exact:true}).click();
 assert.equal(await mcp.locator('.gp-heading').textContent(),'判断接口');
 await mcpBack.click();await mcpBack.click();await mcpBack.click();await mcpBack.click();
  for(const [name,open,selector,id]of [['avatar',()=>openCharacterAvatarSettings(),'#character-avatar-settings .gp-panel','character-avatar-settings'],['environment',()=>openEnvironmentSettings(true),'#environment-settings .derived-settings','environment-settings'],['relationship',()=>openRelationshipDialog(),'.relationship-dialog','chat-relationship-dialog'],['calendar',()=>openEnvironmentCalendar(),'.uvu-calendar','environment-calendar']]){await page.evaluate('('+open.toString()+')()');await inspect(name,selector);await page.evaluate(id=>document.getElementById(id).dismissForward(),id);}
 await page.evaluate(()=>switchScreen('uvu-story-bridge-screen'));await inspect('tavern','#uvu-story-bridge-screen .uvu-bridge-page');await page.getByRole('button',{name:'剧情审核',exact:true}).click();await page.locator('.uvu-bridge-review').waitFor({state:'visible'});await page.locator('#uvu-story-bridge-screen .mono-nav-back').click();await page.locator('#uvu-story-bridge-screen .mono-nav-help').click();await page.locator('#uvu-bridge-st-guide > summary').click();assert.equal(await page.locator('#uvu-bridge-st-guide ol').isVisible(),true);
 await page.emulateMedia({reducedMotion:'reduce'});assert.equal(await page.locator('.panel-segment').first().evaluate(el=>getComputedStyle(el,'::before').transitionDuration),'0s');
 await page.evaluate(()=>openChatRoom('layout','private'));assert.deepEqual(await page.locator('#send-message-btn').evaluate(el=>({html:el.outerHTML,font:getComputedStyle(el).font})),before);assert.deepEqual(errors,[]);
 console.log('PASS current routes, isolated settings saves, draft/apply, disclosures, tutorial, reduced motion and original send control');
}finally{await app.close()}})().catch(e=>{console.error(e);process.exitCode=1});
