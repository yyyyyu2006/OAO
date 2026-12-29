const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require('./helpers/browser_runtime.cjs').playwright();
const root=path.resolve(__dirname,'..'),out=path.join(root,'outputs/character-card');fs.mkdirSync(out,{recursive:true});
const html=fs.readFileSync(path.join(root,'index.html'),'utf8'),libs=require('./helpers/browser_runtime.cjs').assetMap(html);
const server=http.createServer((req,res)=>{const p=path.resolve(root,'.'+(req.url.split('?')[0]==='/'?'/index.html':req.url.split('?')[0]));if(!p.startsWith(root+path.sep))return res.writeHead(403).end();fs.readFile(p,(e,b)=>{if(e)return res.writeHead(404).end();res.setHeader('Content-Type',({'.js':'application/javascript','.css':'text/css','.html':'text/html'}[path.extname(p)]||'application/octet-stream')+'; charset=utf-8');res.end(b);});});
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port,browser=await chromium.launch({headless:true,executablePath:require('./helpers/browser_runtime.cjs').browserPath()});try{
 const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',acceptDownloads:true});await context.addInitScript(require('./helpers/seen_release.cjs'));
 await context.addInitScript(()=>{localStorage.setItem('storage_persist_prompted','true');});
 await context.route('**/*',r=>{const url=r.request().url();if(libs.has(url))return r.fulfill({path:libs.get(url),contentType:'application/javascript'});if(url.startsWith(origin)||url.startsWith('data:')||url.startsWith('blob:'))return r.continue();return r.abort();});
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin,{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>document.getElementById('message-area')?.dataset.replyGesturesBound==='true');
 await page.evaluate(()=>{document.addEventListener('pointerdown',()=>{globalRescueClickCount=0;globalRescueLastClickTime=0;},true);db.characters=[{id:'card-a',characterCardSource:{spec:'chara_card_v2',spec_version:'2.1',data:{name:'谢濯',extensions:{vendor:{text:'🌧️'}}}},realName:'谢濯',remarkName:'谢濯',myName:'温苡',persona:'中文🙂\n{{char}} 认识 {{user}}',avatar:'',history:[],activeArchiveId:'archive-a',worldBookIds:['one','two'],myPersona:'PRIVATE USER',memoryJournals:[{content:'PRIVATE MEMORY'}]}];db.worldBooks=[{id:'folder',type:'folder',name:'校园设定'},{id:'one',type:'entry',parentId:'folder',name:'校区',content:'已选择的世界书',position:'before',depth:10},{id:'two',type:'entry',name:'人物关系',content:'不应导出的世界书',position:'after'},{id:'foreign',type:'entry',name:'未绑定',content:'FOREIGN'}];currentChatId='card-a';currentChatType='private';switchScreen('chat-settings-screen');loadSettingsToSidebar();});
 assert.equal(await page.locator('#chat-settings-screen>.app-header #export-character-card-btn').count(),1);
 const headerButton=await page.locator('#export-character-card-btn').boundingBox(),headerBox=await page.locator('#chat-settings-screen>.app-header').boundingBox();assert.ok(headerButton.x>headerBox.x+headerBox.width/2);assert.ok(headerButton.x+headerButton.width<=headerBox.x+headerBox.width);
 await page.screenshot({path:path.join(out,'settings-header.png')});
 // Real characters have migrated archives. Without this, a background save can
 // migrate the synthetic character after the export captures its target.
 await page.evaluate(async()=>{ensureChatArchives(db.characters[0]);await saveData();});
 await page.getByRole('button',{name:'导出角色卡',exact:true}).click();await page.locator('.cc-export-dialog').waitFor();
 assert.equal(await page.locator('.cc-persona>summary svg').count(),1);
 assert.equal(await page.locator('.cc-export-dialog').getByText('谢濯',{exact:true}).count(),1);assert.equal(await page.locator('.cc-export-dialog [data-entry]:checked').count(),2);
 await page.getByLabel('作者署名',{exact:true}).fill('作者小雨');
 await page.getByRole('button',{name:'配套世界书',exact:true}).click();
 await page.getByLabel('全选世界书',{exact:true}).uncheck();assert.equal(await page.locator('[data-entry]:checked').count(),0);
 await page.getByLabel('选择 校园设定',{exact:true}).check();assert.equal(await page.locator('[data-entry]:checked').count(),1);
 await page.getByRole('button',{name:'完成选择',exact:true}).click();await page.getByRole('button',{name:'更多卡面资料',exact:true}).click();await page.getByLabel('生日',{exact:true}).fill('06.18');await page.getByLabel('身份',{exact:true}).fill('画家');await page.getByLabel('国籍',{exact:true}).fill('虚构地区');await page.getByRole('button',{name:'完成选择',exact:true}).click();
 for(const width of [320,390,768]){await page.setViewportSize({width,height:844});await page.locator('.cc-export-overlay').evaluate(async el=>{await Promise.all(el.getAnimations({subtree:true}).map(a=>a.finished.catch(()=>{})));});await page.screenshot({path:path.join(out,'panel-'+width+'.png')});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);}
 await page.bringToFront();const download=page.waitForEvent('download',{timeout:30000}).catch(async error=>{console.log('EXPORT FAILURE',await page.locator('.cc-export-dialog').innerText());console.log('PAGE ERRORS',errors);throw error;});await page.getByRole('button',{name:'导出 PNG',exact:true}).click();const saved=await download;await saved.saveAs(path.join(out,'谢濯.png'));
 const bytes=fs.readFileSync(path.join(out,'谢濯.png'));let card;for(let offset=8;offset<bytes.length;){const length=bytes.readUInt32BE(offset);if(bytes.toString('ascii',offset+4,offset+8)==='tEXt'){const raw=bytes.subarray(offset+8,offset+8+length),zero=raw.indexOf(0);if(raw.toString('ascii',0,zero)==='chara')card=JSON.parse(Buffer.from(raw.subarray(zero+1).toString(),'base64').toString('utf8'));}offset+=length+12;}
 assert.equal(card.data.creator,'作者小雨');assert.equal(card.data.extensions.vendor,undefined);

 const preserve=page.getByLabel('保留源卡格式与扩展');
 assert.equal(await preserve.isChecked(),false);
 assert.match(await page.locator('.cc-portable').innerText(),/vendor.* B/);
 await preserve.check();
 const portableJob=page.waitForEvent('download');
 await page.getByRole('button',{name:'导出 PNG',exact:true}).click();
 const portableBytes=fs.readFileSync(await (await portableJob).path());
 const portable=await page.evaluate(b=>UvUCardPng.read(Uint8Array.from(b)),[...portableBytes]);
 assert.equal(portable.spec_version,'2.1');assert.equal(portable.data.extensions.vendor.text,'🌧️');
 assert.equal(portable.data.character_book.entries.length,1);
 if(process.env.UVU_BROWSER_OUTPUT_DIR)await page.screenshot({path:path.join(process.env.UVU_BROWSER_OUTPUT_DIR,'portable.png')});
 await preserve.uncheck();
 assert.equal(card.data.description,'中文🙂\n{{char}} 认识 {{user}}');assert.equal(card.data.character_book.entries.length,1);assert.equal(card.data.character_book.entries[0].content,'已选择的世界书');assert.ok(!JSON.stringify(card).includes('PRIVATE'));assert.ok(!JSON.stringify(card).includes('不应导出'));assert.ok(!JSON.stringify(card).includes('FOREIGN'));
 const artwork=await page.evaluate(async data=>{const bitmap=await createImageBitmap(new Blob([new Uint8Array(data)],{type:'image/png'})),c=document.createElement('canvas');c.width=bitmap.width;c.height=bitmap.height;const ctx=c.getContext('2d');ctx.drawImage(bitmap,0,0);return {width:c.width,height:c.height,band:[...ctx.getImageData(450,25,1,1).data],white:[...ctx.getImageData(30,860,1,1).data]};},Array.from(bytes));assert.equal(artwork.width,900);assert.equal(artwork.height,1200);assert.deepEqual(artwork.band,[23,25,28,255]);assert.deepEqual(artwork.white,[255,255,255,255]);assert.equal(card.data.extensions.uvu.cover.birthday,'06.18');assert.equal(card.data.extensions.uvu.cover.identity,'画家');
 const finish=await page.evaluate(async b=>{const bitmap=await createImageBitmap(new Blob([new Uint8Array(b)],{type:'image/png'})),c=document.createElement('canvas');c.width=900;c.height=1200;const x=c.getContext('2d');x.drawImage(bitmap,0,0);const corners=[[0,0],[899,0],[0,1199],[899,1199]].map(([px,py])=>x.getImageData(px,py,1,1).data[3]);const expected=document.createElement('canvas');expected.width=900;expected.height=1200;const e=expected.getContext('2d');e.fillStyle='#fff';e.fillRect(0,0,900,1200);e.fillStyle='#17191c';e.font='italic 68px "Kaiti SC", KaiTi, STKaiti, serif';e.fillText('作者小雨',60,1040);const actualPixels=x.getImageData(60,940,420,110).data,want=e.getImageData(60,940,420,110).data;return {corners,italicMatches:actualPixels.every((v,i)=>v===want[i]),previewMatches:document.querySelector('.cc-portrait').getContext('2d').getImageData(60,940,420,110).data.every((v,i)=>v===actualPixels[i]),previewBackground:getComputedStyle(document.querySelector('.cc-portrait')).backgroundColor};},Array.from(bytes));
 assert.deepEqual(finish.corners,[0,0,0,0],'rounded PNG corners must be transparent');assert.equal(finish.previewBackground,'rgba(0, 0, 0, 0)');assert.equal(finish.previewMatches,true,'author signature preview must match the downloaded PNG');assert.equal(finish.italicMatches,true,'signature must render in the approved italic style');
 await page.evaluate(async bytes=>{const original=JSON.stringify([db.characters[0],db.worldBooks]);const file=new File([new Uint8Array(bytes)],'card.png',{type:'image/png'}),parsed=await parseCharPng(file);window.cardReadback=parsed.data;window.cardBefore=original;await createCharacterFromData(parsed.data,parsed.avatar);},Array.from(bytes));
 assert.equal(await page.evaluate(()=>db.characters.length),2);assert.equal(await page.evaluate(()=>db.characters[1].persona),'中文🙂\n{{char}} 认识 {{user}}');assert.equal(await page.evaluate(()=>db.characters[1].worldBookIds.length),1);
 assert.equal(await page.evaluate(()=>db.characters[1].characterCardSource.data.creator),'作者小雨');
 await page.locator('.cc-export-dialog .sheet-close').click();await page.evaluate(()=>UvUCharacterCardUI.open(db.characters[0]));
 await page.evaluate(()=>{db.characters[0].activeArchiveId='different';db.characters[0].history=[];});await page.getByRole('button',{name:'导出 PNG',exact:true}).click();await page.getByText(/角色、存档或设定已变化/).waitFor();
 await page.locator('.cc-export-dialog .sheet-close').click();
 await page.evaluate(()=>{document.getElementById('setting-char-persona').value='尚未保存';});await page.getByRole('button',{name:'导出角色卡',exact:true}).click();assert.equal(await page.locator('.cc-export-dialog').count(),0);await page.getByText('请先保存角色设定，再导出角色卡',{exact:true}).waitFor();
 await page.evaluate(()=>{db.characters[0].avatar=location.origin+'/missing-cover.png';UvUCharacterCardUI.open(db.characters[0]);});
 await page.getByRole('button',{name:'导出 PNG',exact:true}).click();await page.getByText(/读取封面失败 HTTP 404/).waitFor();
 const photo=Buffer.from(await page.evaluate(()=>{const c=document.createElement('canvas');c.width=800;c.height=400;const x=c.getContext('2d');x.fillStyle='#ff0000';x.fillRect(0,0,800,400);x.fillStyle='#00ff00';x.fillRect(250,0,300,400);return c.toDataURL('image/png').split(',')[1];}),'base64');
 await page.getByLabel('更换角色卡封面',{exact:true}).setInputFiles({name:'local.png',mimeType:'image/png',buffer:photo});await page.getByRole('button',{name:'配套世界书',exact:true}).click();await page.getByLabel('全选世界书',{exact:true}).uncheck();await page.getByRole('button',{name:'完成选择',exact:true}).click();
 const localDownload=page.waitForEvent('download');await page.getByRole('button',{name:'导出 PNG',exact:true}).click();const localSaved=await localDownload;await localSaved.saveAs(path.join(out,'local-cover.png'));
 const localBytes=fs.readFileSync(path.join(out,'local-cover.png'));
 const localRead=await page.evaluate(async b=>{const data=new Uint8Array(b),image=await createImageBitmap(new Blob([data],{type:'image/png'})),c=document.createElement('canvas');c.width=image.width;c.height=image.height;const x=c.getContext('2d');x.drawImage(image,0,0);return {card:UvUCardPng.read(data),width:image.width,height:image.height,photo:[...x.getImageData(70,350,1,1).data],outside:[...x.getImageData(40,350,1,1).data]};},Array.from(localBytes));assert.equal(localRead.card.data.character_book,undefined);assert.equal(localRead.width,900);assert.equal(localRead.height,1200);assert.deepEqual(localRead.photo,[0,255,0,255]);assert.deepEqual(localRead.outside,[255,255,255,255]);
 const restored=await page.evaluate(async b=>{const parsed=await parseCharPng(new File([new Uint8Array(b)],'id.png',{type:'image/png'})),image=await createImageBitmap(await(await fetch(parsed.avatar)).blob()),c=document.createElement('canvas');c.width=image.width;c.height=image.height;const x=c.getContext('2d');x.drawImage(image,0,0);await createCharacterFromData(parsed.data,parsed.avatar);currentChatId=db.characters.at(-1).id;UvUCharacterCardUI.open(db.characters.at(-1));return {width:image.width,height:image.height,pixel:[...x.getImageData(10,10,1,1).data],identity:document.querySelector('.cc-cover-fields input').value};},Array.from(localBytes));assert.equal(restored.width,300);assert.equal(restored.height,400);assert.deepEqual(restored.pixel,[0,255,0,255]);
 await page.getByRole('button',{name:'更多卡面资料',exact:true}).click();assert.equal(await page.getByLabel('身份',{exact:true}).inputValue(),'角色');await page.getByRole('button',{name:'完成选择',exact:true}).click();
 const againDownload=page.waitForEvent('download');await page.getByRole('button',{name:'导出 PNG',exact:true}).click();await(await againDownload).saveAs(path.join(out,'reexported-id.png'));
 const untouchedAvatar=await page.evaluate(async b=>{const original=new Uint8Array(b),plain=UvUCardPng.write(original,{spec:'chara_card_v2',spec_version:'2.0',data:{name:'外来角色',description:'人设'}}),parsed=await parseCharPng(new File([plain],'standard.png',{type:'image/png'})),image=await createImageBitmap(await(await fetch(parsed.avatar)).blob());return {width:image.width,height:image.height};},Array.from(localBytes));assert.deepEqual(untouchedAvatar,{width:900,height:1200});
 await page.getByLabel('作者署名',{exact:true}).fill('');
 const blankSignature=await page.locator('.cc-portrait').evaluate(c=>{const p=c.getContext('2d').getImageData(60,940,420,110).data;return p.every(v=>v===255);});assert.equal(blankSignature,true,'missing author must leave the signature blank rather than use the character name');
 await page.locator('.cc-export-dialog .sheet-close').click();
 let releaseCover;const coverGate=new Promise(resolve=>{releaseCover=resolve;});await page.route('**/slow-cover.png',async route=>{await coverGate;await route.fulfill({status:200,contentType:'image/png',body:bytes});});
 await page.evaluate(()=>{currentChatId=db.characters[0].id;db.characters[0].avatar=location.origin+'/slow-cover.png';UvUCharacterCardUI.open(db.characters[0]);});
 // The preview also fetches the cover; wait specifically for the export's fetch request.
 const pendingFetch=page.waitForRequest(r=>r.url().endsWith('/slow-cover.png')&&r.resourceType()==='fetch');await page.getByRole('button',{name:'导出 PNG',exact:true}).click();await pendingFetch;
 await page.evaluate(()=>{currentChatId=db.characters[1].id;});releaseCover();await page.getByText(/角色、存档或设定已变化/).waitFor();
 await page.locator('.cc-export-dialog .sheet-close').click();
 let releaseCancel;const cancelGate=new Promise(resolve=>{releaseCancel=resolve;});await page.route('**/cancel-cover.png',async route=>{await cancelGate;await route.fulfill({status:200,contentType:'image/png',body:bytes}).catch(()=>{});});
 await page.evaluate(()=>{currentChatId=db.characters[0].id;db.characters[0].avatar=location.origin+'/cancel-cover.png';UvUCharacterCardUI.open(db.characters[0]);});
 const cancelFetch=page.waitForRequest(r=>r.url().endsWith('/cancel-cover.png')&&r.resourceType()==='fetch');await page.getByRole('button',{name:'导出 PNG',exact:true}).click();await cancelFetch;await page.getByRole('button',{name:'取消生成',exact:true}).click();await page.getByText('生成已取消或超时，可重试',{exact:true}).waitFor();releaseCancel();
 const inspections=await page.evaluate(async()=>{
    const result=[];
    for(const card of [{name:'一',description:'猫🐈',first_mes:'早',system_prompt:'提示'}, {spec:'chara_card_v2',data:{name:'二'}},
        {spec:'chara_card_v3',data:{name:'三',post_history_instructions:'提示',character_book:{entries:[{content:'书'}]}}},{name:'四'}]) {
        const r=await parseCharJson(new File([JSON.stringify(card)],'card.json'));
        showImportConfirmModal(r.data,r.avatar,r.sourceVersion);
        result.push(document.querySelector('#import-card-inspection').innerText);
    }
    return result;
 });
 assert.match(inspections[0],/V1.*Token.*system_prompt/);assert.match(inspections[1],/V2/);assert.doesNotMatch(inspections[1],/system_prompt/);
 assert.match(inspections[2],/V3.*世界书 1.*post_history_instructions/);assert.match(inspections[3],/未标明/);
 assert.deepEqual(errors,[]);console.log('PASS entry, selections, real PNG/readback/import, local cover without books, remote failure, cancellation, unsaved settings, stale target before/during export and 320/390/768 layouts');
 }finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}})().catch(e=>{console.error(e);process.exitCode=1;server.closeAllConnections();server.close();});
