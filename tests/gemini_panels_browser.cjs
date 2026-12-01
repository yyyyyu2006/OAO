// Approved draft adapters in the full app, isolated data and blocked external services.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {fullApp,stableUI,root}=require('./helpers/full_app_browser.cjs');
(async()=>{const app=await fullApp(),out=path.join(root,'outputs/gemini-panels-20261201');fs.mkdirSync(out,{recursive:true});
try{const {page,errors}=await app.page();page.setDefaultTimeout(9000);
 await page.evaluate(async()=>{document.addEventListener('pointerdown',()=>{globalRescueClickCount=0;globalRescueLastClickTime=0;},true);window.confirm=()=>true;
 const chat={id:'gemini-fixture',realName:'林栖',remarkName:'林栖',myName:'我',persona:'喜欢阅读',myPersona:'用户',avatar:'',myAvatar:'',maxMemory:20,worldBookIds:[],history:[],memoryJournals:[]};db.characters=[chat];db.groups=[];db.worldBooks=[];currentChatId=chat.id;currentChatType='private';
 await saveData();await addManualCharacterMemo(chat,{fact:'周六下午去书店，记得带上旧书。',category:'计划',subject:'char',content:''});await addManualCharacterMemo(chat,{fact:'更喜欢直接说明安排，不用猜。',category:'沟通',subject:'user',content:''});
 await UvUMusic.saveSettings({endpoint:'',publicSources:[]});
 const settings=MCPServices.settings();settings.services=[{id:'ui-fixture',name:'资料检索服务',url:'https://fixture.invalid/mcp',enabled:false,auth:'none',protocol:'2025-03-26'}];await MCPServices.save(settings);
 });
 const pic='data:image/jpeg;base64,'+fs.readFileSync(path.join(root,'assets/home/default-avatar.jpg')).toString('base64');
 await page.evaluate(pic=>{db.myStickers=[{id:'sticker-ui-1',name:'测试表情',group:'默认',data:pic}];},pic);
 const specs=[['memo',()=>openCharacterMemos(db.characters[0])],['files',()=>openSharedDocumentDialog()],['social',()=>UvUMomentsUI.settings(db.characters[0])],['avatar',()=>openCharacterAvatarSettings()],['stickers',()=>openStickerSemanticLibrary()],['accounts',()=>UvUMusicUI.accounts()],['music-character',()=>UvUMusicUI.characterPlaylist('gemini-fixture')],['music-extensions',()=>UvUMusicExtensionsUI.open()],['mcp',()=>openMcpSettings()],['resource',()=>UvUResourceHealth.open()]];
 const checks=[];
 for(const [name,open]of specs){
  await page.evaluate(open);
  if(name==='music-character')await page.getByRole('button',{name:'推荐与邀请设置',exact:true}).click();
  const panel=page.locator('[data-gemini-panel="'+name+'"]');await panel.waitFor();
  for(const width of [320,390,1280]){await page.setViewportSize({width,height:844});await stableUI(page,'.gp-panel');
   const state=await panel.evaluate(el=>{const r=el.getBoundingClientRect(),body=el.querySelector('.gp-body');return {kind:el.dataset.geminiPanel,width:r.width,height:r.height,left:r.left,right:r.right,bg:getComputedStyle(el).backgroundColor,overflow:body.scrollWidth>body.clientWidth+1,badButtons:[...el.querySelectorAll('.gp-icon-button')].filter(b=>b.getClientRects().length).map(b=>{const r=b.getBoundingClientRect();return{label:b.getAttribute('aria-label'),w:r.width,h:r.height};}).filter(b=>b.w!==40||b.h!==40)}});
   checks.push({name,width,...state});assert.equal(state.overflow,false,name+' overflow '+width);assert.equal(state.bg,'rgb(255, 255, 255)');assert(state.width<=width);assert(state.left>=0&&state.right<=width,name+' viewport bounds '+width);assert.deepEqual(state.badButtons.filter(b=>!(b.label==='查看'&&b.w===24&&b.h===24)&&!(b.label==='添加备忘'&&b.w===44&&b.h===44)&&!(name==='accounts'&&['扫码登录','保存并连接'].includes(b.label)&&b.w>=40&&b.h===40)&&!(name==='mcp'&&b.label==='添加 MCP 服务'&&b.w>=40&&b.h===40)&&!(name==='avatar'&&b.label==='保存'&&b.w>=40&&b.h===40)),[],name+' icon sizes');
   await page.screenshot({path:path.join(out,name+'-'+width+'.png')});
  }
  await page.setViewportSize({width:390,height:844});
  // Help opens within the same panel and back restores existing controls.
  const count=await page.locator('.gp-panel').count();await panel.locator('.gp-help-button').click();assert.equal(await page.locator('.gp-panel').count(),count);
  await page.screenshot({path:path.join(out,name+'-help.png')});await panel.locator('.gp-head>button').first().click();
  if(name==='memo'){
   assert.equal(await panel.locator('.gp-foot').isVisible(),false,'help return keeps memo footer hidden');
   await panel.getByPlaceholder('记一件事…').fill('测试快速记一笔');await panel.getByRole('button',{name:'添加备忘',exact:true}).click();await page.waitForFunction(()=>characterMemoRecords(db.characters[0]).some(n=>n.fact==='测试快速记一笔'));
   await panel.getByRole('button',{name:'详细新建',exact:true}).click();const editor=page.locator('[data-gemini-panel=memo-editor]');await editor.waitFor();assert.equal(await panel.isVisible(),false);await editor.getByLabel('记住的事情',{exact:true}).fill('详细编辑仍走原保存入口');await editor.getByRole('button',{name:'保存',exact:true}).click();await editor.waitFor({state:'detached'});await panel.waitFor({state:'visible'});assert.equal(await page.evaluate(()=>characterMemoRecords(db.characters[0]).some(n=>n.fact==='详细编辑仍走原保存入口')),true);
   assert.match(await panel.locator('.gp-memo-banner strong').textContent(),/^林栖 · /);
   await panel.getByRole('tab',{name:'整理设置'}).click();await page.screenshot({path:path.join(out,'memo-settings.png')});await panel.getByRole('tab',{name:'最近记住'}).click();
  }
  if(name==='files'){
   await panel.locator('input[type=file]').setInputFiles({name:'用于验证窄屏省略和三个操作仍能并排的超长文件名称.txt',mimeType:'text/plain',buffer:Buffer.from('测试正文，保留原来的文件分享功能。')});
   await panel.locator('.gp-file-queue').waitFor();await page.setViewportSize({width:320,height:600});await page.screenshot({path:path.join(out,'files-selected.png')});const actions=await panel.locator('.gp-file-actions').evaluate(el=>[...el.children].map(n=>n.getBoundingClientRect().top));assert.equal(new Set(actions).size,1);await panel.getByRole('button',{name:'查看正文',exact:true}).click();await page.screenshot({path:path.join(out,'files-preview.png')});await panel.locator('.gp-head>button').first().click();await panel.getByRole('button',{name:'编辑副本',exact:true}).click();assert.equal(await panel.getByLabel('文件正文',{exact:true}).isEditable(),true);await panel.getByLabel('文件正文',{exact:true}).fill('副本');await panel.locator('.gp-head>button').first().click();await panel.getByRole('button',{name:'查看正文',exact:true}).click();assert.equal(await panel.getByLabel('文件正文',{exact:true}).inputValue(),'副本');await panel.locator('.gp-head>button').first().click();await panel.getByRole('button',{name:'移除文件',exact:true}).click();assert.equal(await panel.locator('.gp-file-queue').isVisible(),false);await page.setViewportSize({width:390,height:844});
  }
  if(name==='music-extensions'){
   await panel.getByRole('tab',{name:'声音',exact:true}).focus();await page.keyboard.press('ArrowRight');assert.equal(await panel.getByRole('tab',{name:'离线',exact:true}).getAttribute('aria-selected'),'true');await page.keyboard.press('Home');
   const range=panel.locator('.gp-eq-track input').first();await range.fill('4');await range.dispatchEvent('input');await panel.getByRole('button',{name:'保存声音设置',exact:true}).click();assert.equal(await page.evaluate(()=>UvUMusicExtensions.settings().bands[0]),4);
   await panel.getByRole('tab',{name:'离线',exact:true}).click();await page.screenshot({path:path.join(out,'music-cache.png')});assert.equal(await panel.locator('.gp-cache-row button').count(),1);
  }
  if(name==='mcp'){
   await panel.getByRole('button',{name:'选择服务 资料检索服务',exact:true}).click();await page.screenshot({path:path.join(out,'mcp-detail.png')});await panel.locator('.gp-head>button').first().click();
  }
  await panel.locator('.gp-head>button').first().click();await panel.waitFor({state:'detached'});
 }
 // Candidate selection is persisted through the existing form, including swipes.
 await page.evaluate(()=>{const chat=db.characters[0];chat.avatarAutonomy={candidateSources:{user:true}};chat.history=[0,1,2].map(i=>{const canvas=document.createElement('canvas');canvas.width=canvas.height=96;const cx=canvas.getContext('2d');cx.fillStyle=['#CEE4F1','#E5EDED','#A6C6E3'][i];cx.fillRect(0,0,96,96);cx.fillStyle='#181818';cx.fillText(String(i+1),44,48);return{id:'candidate-'+i,role:'user',timestamp:Date.now()+i,parts:[{type:'image',data:canvas.toDataURL()}]};});openCharacterAvatarSettings();});
 const avatar=page.locator('[data-gemini-panel=avatar]');await avatar.locator('.gp-avatar-candidate').nth(2).waitFor();const deck=avatar.locator('.gp-avatar-deck');await deck.dispatchEvent('pointerdown',{clientX:240,pointerId:1});await deck.dispatchEvent('pointerup',{clientX:160,pointerId:1});assert.equal(await avatar.locator('.gp-avatar-candidate[aria-pressed=true]').count(),1);await avatar.locator('[name="avatar-candidate-preferred"]:checked').waitFor({state:'attached'});const preferred=await page.evaluate(async()=>{const rows=[...document.querySelectorAll('.avatar-candidate-row')],index=rows.findIndex(row=>row.querySelector('input[type=radio]').checked);return(await collectAvatarCandidates(db.characters[0],{includeExcluded:true}))[index].id;});await page.screenshot({path:path.join(out,'avatar-candidates.png')});await avatar.locator('button[type=submit]').click();await page.waitForFunction(expected=>characterAvatarSettings(db.characters[0]).preferredCandidateId===expected,preferred);await avatar.locator('.gp-head>button').first().click();
 // NPC and MCP editors return to the same parent workspace after saving.
 await page.evaluate(()=>UvUMomentsUI.settings(db.characters[0]));const social=page.locator('[data-gemini-panel=social]');await social.getByRole('button',{name:'添加人物',exact:true}).click();const npc=page.locator('[data-gemini-panel=social-detail]');await npc.waitFor();await npc.getByLabel('姓名',{exact:true}).fill('测试 NPC');await npc.getByLabel('人设与口吻',{exact:true}).fill('测试人物');await npc.getByRole('button',{name:'保存',exact:true}).click();await npc.waitFor({state:'detached'});await social.waitFor({state:'visible'});assert.equal(await page.evaluate(()=>UvUMoments.settings(db.characters[0]).npcs.length),1);await social.locator('.gp-head>button').first().click();
 await page.evaluate(()=>openMcpSettings());const mcp=page.locator('[data-gemini-panel=mcp]');await mcp.getByRole('button',{name:'添加 MCP 服务',exact:true}).click();const service=page.locator('#mcp-service-editor .gp-panel');await service.waitFor();assert.equal(await mcp.isVisible(),false);await service.getByLabel('名称',{exact:true}).fill('仅保存测试');await service.getByLabel('服务接口地址',{exact:true}).fill('https://example.invalid/mcp');await service.getByRole('button',{name:'保存',exact:true}).click();await service.waitFor({state:'detached'});await mcp.waitFor({state:'visible'});assert.equal(await page.evaluate(()=>MCPServices.settings().services.some(s=>s.name==='仅保存测试')),true);await mcp.locator('.gp-head>button').first().click();await mcp.locator('.gp-head>button').first().click();
 assert.deepEqual(errors,[]);fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({checks,errors},null,2));console.log('PASS 10 full-app panels x 3 viewports, help/back, quick memo persistence, file preview/edit, equalizer persistence, MCP details; external services blocked.');
}finally{await app.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
