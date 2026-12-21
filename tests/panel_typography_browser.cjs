// Inspect the real app, using isolated fixtures and no account/API requests.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {fullApp,stableUI,root}=require('./helpers/full_app_browser.cjs');
const out=path.join(root,'outputs/existing-panels-20261122/additional');fs.mkdirSync(out,{recursive:true});
const sizes=[[320,568],[390,844],[768,1024],[844,390]],allowed=[12,14,15,16,18,20,24,32];
(async()=>{const app=await fullApp(),checks=[];try{const {page,errors}=await app.page({reducedMotion:'reduce'});
await page.evaluate(async()=>{db.characters=[{id:'type-char',realName:'排版测试',history:[],maxMemory:20,memoryJournals:[]}];await saveData();openChatRoom('type-char','private');});
async function audit(name,selector){await stableUI(page,selector);for(const [width,height] of sizes){await page.setViewportSize({width,height});const result=await page.locator(selector).evaluate(panel=>{const r=panel.getBoundingClientRect(),fonts=[...panel.querySelectorAll('*')].filter(e=>e.checkVisibility()&&!e.closest('svg')&&([...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim())||e.matches('select,textarea,input:not([type=hidden],[type=range],[type=checkbox],[type=radio],[type=color],[type=file])'))).map(e=>({tag:e.tagName,cls:e.className,id:e.id,text:e.textContent.slice(0,30),font:parseFloat(getComputedStyle(e).fontSize),line:getComputedStyle(e).lineHeight}));return{x:r.x,y:r.y,right:r.right,bottom:r.bottom,overflow:panel.scrollWidth-panel.clientWidth,fonts};});assert(result.x>=-1&&result.y>=-1&&result.right<=width+1&&result.bottom<=height+1,name+' bounds '+JSON.stringify(result));assert(result.overflow<=1,name+' overflow');const bad=result.fonts.filter(e=>!allowed.includes(e.font));assert.deepEqual(bad,[],name+' uses approved font sizes');checks.push({name,width,height,...result});if(width===390)await page.screenshot({path:path.join(out,name+'.png'),animations:'disabled'});}}
await page.evaluate(()=>{switchScreen('api-settings-screen');document.getElementById('uvu-pet-settings-entry').click();});await audit('pet','#uvu-pet-settings');await page.locator('#uvu-pet-settings [data-close]').click();
await page.evaluate(()=>{openChatRoom('type-char','private');UvUScene.open();});await audit('scene','#scene-mode-modal .modal-window');await page.locator('#scene-help-btn').click();assert(await page.locator('#scene-help').isVisible());await page.locator('#scene-help-back').click();await page.evaluate(()=>UvUScene.close());
await page.evaluate(()=>{UvUMusicUI.open();UvUMusicUI.accounts();});await audit('music-settings','.um-settings-sheet .um-sheet-card');await page.evaluate(()=>UvUMusicUI.close());
await page.evaluate(async()=>{(await UvUMusicUI.loadPanel('UvUMusicExtensionsUI')).open();});await audit('music-extensions','.um-extension-sheet .um-sheet-card');await page.keyboard.press('Escape');
await page.evaluate(async()=>{(await UvUMusicUI.loadPanel('UvUMusicToolsUI')).open();});await audit('music-tools','.um-tools .um-sheet-card');await page.keyboard.press('Escape');
await page.setViewportSize({width:390,height:844});
await page.evaluate(async()=>{
 openChatRoom('type-char','private');
 await addManualCharacterMemo(db.characters[0],{fact:'回书店',content:'记得带上上次借的书。'.repeat(24),subject:'user'});
 UvUPanelLayout.open();
});
await page.getByRole('button',{name:'二改界面设置',exact:true}).click();
const appearance=page.locator('#draft-appearance-workspace'),memo=page.locator('#character-memos-dialog');
async function verifyMemoSize(size){
 const body=memo.locator('.memo-card-copy > p.memo-note');
 const reading=await body.evaluate(el=>({
  size:getComputedStyle(el).fontSize,
  titleSize:getComputedStyle(el.previousElementSibling).fontSize,
  height:el.closest('.memo-card').offsetHeight,
  scrollable:el.parentElement.scrollHeight>el.parentElement.clientHeight&&getComputedStyle(el.parentElement).overflowY==='auto'
 }));
 assert.deepEqual(reading,{size:size+'px',titleSize:'16px',height:152,scrollable:true});
 await memo.screenshot({path:path.join(out,'memo-size-'+size+'.png')});
}
for(const size of [12,14,16]){
 await appearance.getByLabel('二改面板正文大小',{exact:true}).selectOption(String(size));
 await appearance.getByRole('button',{name:'保存外观',exact:true}).click();
 await page.waitForFunction(value=>document.documentElement.style.getPropertyValue('--uvu-derived-body-size')===value+'px',size,{timeout:5000});
 await page.evaluate(()=>openCharacterMemos(db.characters[0]));
 await verifyMemoSize(size);
 await memo.getByRole('button',{name:'返回',exact:true}).click();
}
await page.reload({waitUntil:'domcontentloaded'});
await page.waitForFunction(()=>db?.characters?.some(c=>c.id==='type-char'));
await page.evaluate(()=>{openChatRoom('type-char','private');openCharacterMemos(db.characters[0]);});
await verifyMemoSize(16);
assert.deepEqual(errors,[]);fs.writeFileSync(path.join(out,'verification.json'),JSON.stringify({checks,errors},null,2));console.log('PASS typography and viewport bounds for pet, scene, music settings, extensions and tools');
}finally{await app.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
