// Character-scoped memo manager; all user text is rendered as text nodes.
function characterMemoLocalInput(timestamp) {
    if(timestamp==null)return '';
    const date=new Date(timestamp),pad=value=>String(value).padStart(2,'0');
    if(!Number.isFinite(date.getTime()))return '';
    return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// These overlays are siblings, not descendants. Check the entire stack before
// removing any surface so cancelling a notification preserves the exact editor.
function createCharacterMemoDialog(...args) {
    const dialog = createMessageForwardDialog(...args);
    const overlay = dialog.panel.parentElement;
    overlay.dataset.memoSurface = '';
    overlay.memoDialog = dialog;
    return dialog;
}

function closeCharacterMemosForSwitch() {
    const dialogs = [...document.querySelectorAll('[data-memo-surface]')].map(el => el.memoDialog).reverse();
    // Opening from the library suspends it. Only navigation (not Back) must
    // also close that specific parent and release its jobs and toast observer.
    const library = dialogs.find(dialog => dialog.parentLibrary)?.parentLibrary;
    if (library) dialogs.push(library);
    if (dialogs.some(dialog => dialog.busy)) {
        showToast('备忘录正在处理中，请稍后再切换');
        return false;
    }
    const draft = dialogs.find(dialog => dialog.hasDraft?.());
    if (draft && !confirm((draft.draftLabel || (library ? '记忆管理或备忘录' : '备忘录')) + '有未保存的修改。确定放弃修改并切换吗？')) return false;
    for (const dialog of dialogs) dialog.dismiss();
    return true;
}

function installCharacterMemoGlassMenu(panel, signal) {
    if (panel.dataset.memoGlassBound) return;
    panel.dataset.memoGlassBound = 'true';
    const overlay = panel.closest('.message-forward-overlay');
    if (!overlay) return;
    const layer = document.createElement('div');
    layer.className = 'memo-glass-layer'; layer.hidden = true; layer.setAttribute('aria-live', 'off');
    const shape = document.createElement('span'); shape.className = 'memo-glass-shape'; shape.setAttribute('aria-hidden', 'true');
    const child = document.createElement('section'); child.className = 'memo-glass-source'; child.hidden = true; child.setAttribute('aria-label', '备忘录来源');
    const childShape = document.createElement('span'); childShape.className = 'memo-glass-shape'; childShape.setAttribute('aria-hidden', 'true');
    const childContent = document.createElement('div'); childContent.className = 'memo-glass-source-content'; child.append(childShape, childContent);
    layer.append(shape, child); panel.append(layer);
    let trigger = null, details = null, menu = null, placeholder=null, motion = null, menuMotion = null, childMotion = null, submenuTrigger = null, childFrom = null, childTo = null, openTimer=null,closeTimer=null,bridge=null,previousX=0,triggerPosition=null;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)'),fine=matchMedia('(hover: hover) and (pointer:fine)');
    const rect = element => { const r = element.getBoundingClientRect(); return { x:r.left, y:r.top, width:r.width, height:r.height, radius:getComputedStyle(element).borderRadius }; };
    const move = (node, box) => { Object.assign(node.style, { left:box.x+'px', top:box.y+'px', width:box.width+'px', height:box.height+'px', borderRadius:box.radius }); };
    const animate = (node, from, to, reverse, duration=520) => {
        node.getAnimations().forEach(a=>a.cancel());
        move(node, reverse ? to : from);
        if (reduced.matches) { move(node, reverse ? from : to); return Promise.resolve(); }
        const frames = reverse ? [to,from] : [from,to];
        const animation = node.animate(frames.map(box=>({left:box.x+'px',top:box.y+'px',width:box.width+'px',height:box.height+'px',borderRadius:box.radius})), {duration,easing:'cubic-bezier(.22,.85,.28,1)',fill:'forwards'});
        return animation.finished.catch(()=>{}).then(()=>move(node,reverse?from:to));
    };
    const cleanup = () => {
        clearTimeout(openTimer);clearTimeout(closeTimer);bridge=null;
        [shape,childShape,menu].filter(Boolean).forEach(element=>element.getAnimations().forEach(animation=>animation.cancel()));motion=menuMotion=childMotion=null;
        child.hidden=true; childContent.replaceChildren(); childFrom=childTo=null;
        if(menu){if(placeholder?.parentNode){placeholder.parentNode.insertBefore(menu,placeholder);placeholder.remove();}else menu.remove();menu.removeAttribute('style');menu.removeAttribute('role');menu.classList.remove('memo-glass-menu-open');menu.querySelectorAll('[role="menuitem"]').forEach(item=>{item.removeAttribute('role');item.removeAttribute('aria-hidden');});}
        if(details){details.open=false;details.removeAttribute('data-glass-open');}
        if(trigger){trigger.setAttribute('aria-expanded','false');}
        trigger=details=menu=placeholder=submenuTrigger=null;triggerPosition=null;layer.hidden=true;
    };
    const closeChild = async (restore=false) => {
        if(child.hidden)return;
        child.getAnimations().forEach(animation=>animation.cancel()); childMotion=animate(child,childFrom,childTo,true,260);
        await childMotion; child.hidden=true; childContent.replaceChildren(); submenuTrigger?.setAttribute('aria-expanded','false');
        if(restore)submenuTrigger?.focus({preventScroll:true}); submenuTrigger=null;childFrom=childTo=null;
    };
    const close = async (restore=false, immediate=false) => {
        if(!trigger)return;
        if(!trigger.isConnected||immediate){cleanup();return;}
        const closingTrigger=trigger;
        await closeChild();
        if(trigger!==closingTrigger||!menu)return;
        if(!trigger.isConnected){cleanup();return;}
        const from=rect(trigger),to=rect(shape),menuBox=rect(menu);
        menu?.setAttribute('inert','');menu?.setAttribute('data-glass-closing','');
        motion=animate(shape,from,to,true,420);
        if(menu&&!reduced.matches){const clipFrom=`inset(${Math.max(0,from.y-menuBox.y)}px ${Math.max(0,menuBox.x+menuBox.width-from.x-from.width)}px ${Math.max(0,menuBox.y+menuBox.height-from.y-from.height)}px ${Math.max(0,from.x-menuBox.x)}px round ${from.radius})`,clipTo='inset(0 0 0 0 round 20px)';menuMotion=menu.animate([{clipPath:clipTo,opacity:1},{clipPath:clipFrom,opacity:0}],{duration:420,easing:'cubic-bezier(.22,.85,.28,1)',fill:'forwards'});}
        await motion;
        const focusTarget=restore?trigger:null; cleanup(); focusTarget?.focus({preventScroll:true});
    };
    const focusMenuItem = item => {
        if (!item || !menu) return;
        item.focus({preventScroll:true});
        const itemBox = item.getBoundingClientRect();
        const top = menu.getBoundingClientRect().top + menu.clientTop;
        const bottom = top + menu.clientHeight;
        if (itemBox.top < top) menu.scrollTop += itemBox.top - top;
        else if (itemBox.bottom > bottom) menu.scrollTop += itemBox.bottom - bottom;
    };
    const open = async (summary, keyboard=false) => {
        if(trigger===summary){close(true);return;}
        if(trigger)await close();
        const owner=summary.closest('details.memo-more'), content=owner?.querySelector(':scope > .memo-more-menu');
        if(!owner||!content)return;
        trigger=summary;details=owner;menu=content;
        const from=rect(trigger);triggerPosition={x:from.x,y:from.y};details.open=true;details.dataset.glassOpen='true';trigger.setAttribute('aria-expanded','true');
        placeholder=document.createComment('memo menu position');menu.parentNode.insertBefore(placeholder,menu);layer.hidden=false;layer.dataset.open='';layer.append(menu);menu.removeAttribute('data-glass-closing');menu.classList.add('memo-glass-menu-open');
        menu.setAttribute('role','menu');menu.querySelectorAll(':scope > button,.memo-sources > summary').forEach(item=>{item.setAttribute('role','menuitem');item.setAttribute('aria-hidden','false');});
        // Use the rendered four-row cap for both the menu and its glass shape.
        const {width:w, height:menuHeight} = rect(menu);
        const vw = window.innerWidth, vh = window.innerHeight;
        const below = vh - from.y - from.height - 12, above = from.y - 12;
        const down = below >= above;
        const h = Math.min(menuHeight, Math.max(120, (down ? below : above) - 8));
        const to={x:Math.max(12,Math.min(from.x+from.width-w,vw-w-12)),y:down?Math.min(vh-h-12,from.y+from.height+8):Math.max(12,from.y-h-8),width:w,height:h,radius:'20px'};
        menu.style.cssText='position:absolute;left:'+to.x+'px;top:'+to.y+'px;width:'+w+'px;height:'+h+'px;';
        move(shape,from);shape.style.borderRadius=from.radius;
        motion=animate(shape,from,to,false,590);menu.removeAttribute('inert');
        if(!reduced.matches){const clipFrom=`inset(${Math.max(0,from.y-to.y)}px ${Math.max(0,to.x+w-from.x-from.width)}px ${Math.max(0,to.y+h-from.y-from.height)}px ${Math.max(0,from.x-to.x)}px round ${from.radius})`;menuMotion=menu.animate([{clipPath:clipFrom,opacity:0},{clipPath:'inset(0 0 0 0 round 20px)',opacity:1}],{duration:590,easing:'cubic-bezier(.22,.85,.28,1)',fill:'forwards'});}
        menu.scrollTop = 0;
        if (keyboard) focusMenuItem(menu.querySelector('button:not(:disabled)'));
        await motion;if(trigger!==summary||!menu)return;menuMotion?.cancel();menuMotion=null;menu.style.clipPath='inset(0 0 0 0 round 20px)';menu.style.opacity='1';
    };
    const showSources = async (summary) => {
        submenuTrigger=summary;summary.setAttribute('aria-expanded','true');childContent.replaceChildren();
        const back=document.createElement('button');back.type='button';back.className='memo-glass-back';back.innerHTML=(window.UvULucide?.['arrow-left']||'')+'<span>返回</span>';back.onclick=()=>closeChild(true);childContent.append(back);
        const source=summary.closest('details.memo-sources');
        for(const p of source?.querySelectorAll(':scope > p')||[]){const row=document.createElement('p');row.textContent=p.textContent;childContent.append(row);}
        const parentRect=rect(shape),vw=innerWidth,vh=innerHeight,w=Math.min(260,vw-24),h=Math.min(Math.max(childContent.scrollHeight+24,140),vh-32),right=parentRect.x+parentRect.width+8,left=parentRect.x-w-8;
        const x=right+w<=vw-12?right:left>=12?left:Math.max(12,Math.min(parentRect.x,vw-w-12));
        const from=rect(summary),to={x,y:Math.max(12,Math.min(from.y,vh-h-12)),width:w,height:h,radius:'20px'};
        childFrom=from;childTo=to;child.hidden=false;move(childShape,{x:0,y:0,width:to.width,height:to.height,radius:to.radius});move(child,from);childMotion=animate(child,from,to,false,320);
        child.classList.add('memo-glass-source-open');await childMotion;if(submenuTrigger!==summary||child.hidden)return;
    };
    panel.addEventListener('click',event=>{
        const summary=event.target.closest('.memo-more > summary');
        if(summary){event.preventDefault();event.stopPropagation();open(summary,event.detail===0);return;}
        const source=event.target.closest('.memo-glass-menu-open .memo-sources > summary');
        if(source){event.preventDefault();event.stopPropagation();showSources(source);return;}
        if(event.target.closest('.memo-glass-menu-open > button')) close(false,true);
    },true);
    const closeChildSoon=()=>{clearTimeout(closeTimer);closeTimer=setTimeout(()=>{bridge=null;closeChild();},240);};
    panel.addEventListener('pointerover',event=>{
        if(!fine.matches||event.pointerType!=='mouse')return;
        const summary=event.target.closest('.memo-glass-menu-open .memo-sources > summary');if(!summary)return;
        clearTimeout(closeTimer);clearTimeout(openTimer);openTimer=setTimeout(()=>{if(child.hidden)showSources(summary);},160);
    });
    panel.addEventListener('pointerout',event=>{
        if(!fine.matches||event.pointerType!=='mouse')return;
        const summary=event.target.closest('.memo-glass-menu-open .memo-sources > summary');if(!summary||summary!==submenuTrigger||summary.contains(event.relatedTarget)||child.contains(event.relatedTarget))return;
        clearTimeout(openTimer);const r=rect(childShape),parent=rect(shape),toRight=r.x>=parent.x+parent.width;
        bridge={x0:event.clientX,y0:event.clientY,x:toRight?r.x:r.x+r.width,y1:r.y-6,y2:r.y+r.height+6,dir:toRight?1:-1};previousX=event.clientX;closeChildSoon();
    });
    child.addEventListener('pointerenter',()=>{clearTimeout(closeTimer);bridge=null;});
    child.addEventListener('pointerleave',event=>{if(event.pointerType==='mouse'&&!child.contains(event.relatedTarget))closeChildSoon();});
    layer.addEventListener('pointermove',event=>{
        if(!bridge||event.pointerType!=='mouse'||child.contains(event.target))return;
        const b=bridge,t=(event.clientX-b.x0)/(b.x-b.x0),toward=(event.clientX-previousX)*b.dir>=-1;previousX=event.clientX;
        if(!toward||t<0||t>1||event.clientY<(b.y0-6)+(b.y1-(b.y0-6))*t||event.clientY>(b.y0+6)+(b.y2-(b.y0+6))*t){bridge=null;closeChildSoon();}
        else{clearTimeout(closeTimer);closeTimer=setTimeout(()=>{bridge=null;closeChild();},300);}
    });
    document.addEventListener('click',event=>{if(trigger&&!menu.contains(event.target)&&!trigger.contains(event.target)&&!child.contains(event.target))close();},{capture:true,signal});
    window.addEventListener('keydown',event=>{
        if(!trigger)return;
        if(event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();if(!child.hidden)closeChild(true);else close(true);}
        else if(event.key==='Tab'){menu?.setAttribute('inert','');close();}
        else if((event.key==='ArrowDown'||event.key==='ArrowUp')&&event.target===trigger){event.preventDefault();const items=menu?.querySelectorAll('[role="menuitem"]');focusMenuItem(event.key==='ArrowDown'?items?.[0]:items?.[items.length-1]);}
        else if(event.key==='ArrowRight'&&event.target.closest('.memo-sources > summary')){event.preventDefault();showSources(event.target.closest('.memo-sources > summary'));}
        else if(event.key==='ArrowLeft'&&!child.hidden)closeChild(true);
        else if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)&&menu.contains(event.target)){
            const items=[...menu.querySelectorAll('[role="menuitem"]')].filter(item=>!item.disabled),index=items.indexOf(event.target),next=event.key==='Home'?0:event.key==='End'?items.length-1:event.key==='ArrowDown'?(index+1)%items.length:(index+items.length-1)%items.length;
            if(items.length){event.preventDefault();focusMenuItem(items[next]);}
        }
    },{capture:true,signal});
    const closeOnScroll=event=>{if(!trigger||event.target.closest?.('.memo-glass-layer,.memo-glass-menu-open'))return;requestAnimationFrame(()=>{if(!trigger||!triggerPosition)return;const current=rect(trigger);if(Math.abs(current.x-triggerPosition.x)>1||Math.abs(current.y-triggerPosition.y)>1)close();});};
    panel.addEventListener('scroll',closeOnScroll,true);
    window.addEventListener('resize',()=>trigger&&close(),{passive:true,signal});
    const observer=new MutationObserver(()=>{const watched=trigger;if(watched&&!watched.isConnected)requestAnimationFrame(()=>{if(trigger===watched&&!watched.isConnected)cleanup();});});observer.observe(panel,{childList:true,subtree:true});
    signal.addEventListener('abort', () => { observer.disconnect(); cleanup(); }, { once: true });
}
function openCharacterMemos(target, parentLibrary) {
    const chat=target || (typeof currentChatType!=='undefined'&&currentChatType==='private' ? db.characters.find(c=>c.id===currentChatId) : null);
    if(!chat)return showToast('请先打开角色私聊');
    if (!closeCharacterMemosForSwitch()) return;
    let semanticController;
    const lifetime = new AbortController();
    const owner=characterMemoOwner(chat), d=createCharacterMemoDialog('他的备忘录','character-memos-dialog',()=>{semanticController?.abort();lifetime.abort();});
    d.parentLibrary = parentLibrary;
    d.panel.classList.add('derived-settings','character-memos-panel');
    d.panel.classList.add('uvu-memo-glass-enabled');
    d.panel.dataset.panelCharacterId=String(chat.id);
    const node=(tag,cls,text)=>{
        const el=messageForwardNode(tag,cls,text);
        if(tag==='summary' && window.UvULucide?.['chevron-right']){
            const arrow=document.createElement('span');
            arrow.className='memo-chevron';
            arrow.setAttribute('aria-hidden','true');
            arrow.innerHTML=window.UvULucide['chevron-right'];
            el.prepend(arrow);
        }
        return el;
    };
    const body=node('div','derived-body'), feedback=node('p','memo-feedback');feedback.setAttribute('aria-live','polite');
    installCharacterMemoGlassMenu(d.panel, lifetime.signal);
    // Tab changes, filters and other edits rebuild the list. Keep draft titles
    // only for this open memo session, never in the chat or its archived data.
    const titleDrafts = new Map();
    d.hasDraft = () => titleDrafts.size > 0 || Boolean(d.panel.querySelector('.gp-memo-quick input')?.value.trim()) ||
        [...d.panel.querySelectorAll('[data-memo-draft]')].some(input => input.value !== input.defaultValue);
    const guard=()=>{if(!characterMemoCurrent(owner))throw new Error('当前角色、存档或用户已改变，请重新打开备忘录');};
    const impactConfirm=(note,action)=>{const impact=characterMemoImpact(chat,note.id);return !impact.linked||confirm(`${action}将同时停用 ${impact.linked} 篇关联日记／合并记忆的召回。聊天原文保留，是否继续？`);};
    let busy=false,undo=null;
    const execute=async(action)=>{if(busy)return;busy=true;d.setBusy(true);feedback.textContent='';try{guard();await action();if(characterMemoCurrent(owner)&&d.panel.isConnected)render();}catch(error){feedback.textContent=error.name==='AbortError'?'记录请求超时，请重试':error.message;}finally{busy=false;d.setBusy(false);}};
    const button=(text,action,cls='')=>{const b=node('button',cls,text);b.type='button';b.onclick=()=>execute(action);return b;};
    const settings=node('section','memo-settings draft-card');
    const toggle=(name,label)=>{const row=node('label','memo-switch-row'),i=node('input','panel-switch');i.type='checkbox';i.setAttribute('role','switch');i.setAttribute('aria-label',label);i.checked=characterMemoSettings(chat)[name];row.append(node('span','',label),i);settings.append(row);i.onchange=()=>{const value=i.checked;execute(async()=>{const next=characterMemoState(chat);next.settings={...next.settings,[name]:value};await saveCharacterMemoState(owner,next);if(name==='enabled'&&!value){const key=JSON.stringify([chat.id,owner.archive,owner.persona]);characterMemoJobs.get(key)?.abort();clearTimeout(characterMemoTimers.get(key));characterMemoTimers.delete(key);}}).then(()=>i.checked=characterMemoSettings(chat)[name]);};return i;};
    const enabled=toggle('enabled','启用备忘录'),auto=toggle('automatic','自主记录'),context=toggle('useContext','用于对话');
    const advanced=node('details','memo-options'),more=node('summary','','记录设置');advanced.open=true;advanced.append(more);
    const select=(name,label,options)=>{const row=node('label','memo-setting',label),s=node('select');s.setAttribute('aria-label',label);for(const [v,t]of options){const o=node('option','',t);o.value=v;s.append(o);}s.value=characterMemoSettings(chat)[name];s.onchange=()=>execute(async()=>{const next=characterMemoState(chat);next.settings={...next.settings,[name]:s.value};await saveCharacterMemoState(owner,next);});row.append(s);advanced.append(row);return s;};
    const mode=select('mode','记录方式',[['auto','自动保存明确事实'],['review','审核后使用'],['manual','手动整理']]);
    const api=select('apiSource','整理 API',[['journal','沿用日记 API'],['memory','独立记忆 API'],['primary','主 API'],['secondary','副 API']]);
    for(const [key,label,min,max]of [['threshold','新消息数量',2,60],['budget','记忆字数上限',200,2400]]){const row=node('label','memo-setting',label),input=node('input');input.type='number';input.min=min;input.max=max;input.value=characterMemoSettings(chat)[key];input.setAttribute('aria-label',label);input.onchange=()=>execute(async()=>{const next=characterMemoState(chat);next.settings={...next.settings,[key]:Math.max(min,Math.min(max,Number(input.value)||min))};await saveCharacterMemoState(owner,next);});row.append(input);advanced.append(row);}
    const ignored=node('details','memo-ignored');ignored.append(node('summary','','已忽略的事情'));advanced.append(ignored);
    const help=node('details','memo-guide');help.append(node('summary','','使用说明'),node('p','','自主记录在回复完成后后台运行；默认每10条新消息整理一次，最多读取最近60条。自动保存只接受有用户原文依据的明确事实，冲突和不确定内容留待审核。用于对话只选相关或置顶记录，并受字数上限限制。更换角色、存档或用户人设会隔离记录。'));
    help.append(node('p','','审核通过可单独加入日记。旧版模拟便签不会自动变成真实记忆；酒馆、文件和动态不自动采集。来源删除或修改后，该条暂停用于对话。临时记录可设到期时间；锁定或手改内容不会被自动替换。备份包含备忘录，PNG角色卡不包含这些私人记录。整理使用所选API，失败不阻止聊天；独立记忆API请在API设置内配置。'));
    help.append(node('p','','待审核详情可直接删除，返回列表后可撤销最近一次删除；重新打开后可在设置的回收站恢复，保留最近50条、最长30天，随备份保存。删除不删除原话，也不禁止以后再次记录；“忽略”会阻止再次提取。暂停、仅本地查看、到期或更正后，关联日记及合并结果也停止使用。独立复制和旧备份不随之清除。'));
    help.append(node('p','','编辑 → 事实与隐私，可修改属性、取值、肯否、主题、关联人物与有效时间；仅本地查看项不送整理、向量或MCP。设置 → 整理与隐私，可排除不希望记录的主题。新规则不删除原聊天，也不阻止原版聊天发送历史。整理中断后由你手动重试，不会刷新后自动重跑接口。'));
    help.append(node('p','','设置页可查看存档容量和每条记录的入选原因。接近500条时，可先在批量管理中导出，再手动整理。“相近记录”仅按文字匹配列出最多10组，需逐条核对，不自动合并，也不额外调用API。'));
    help.append(node('p','','排查实际注入：在本设置页展开“实际请求诊断”，打开“记录实际请求诊断”，关闭面板并正常发送一轮聊天，再回来点“刷新诊断”。可核对备忘录、向量、日记、世界书及其他附加资料是否匹配最终请求。仅本页临时记录字段、来源名称和字符数，不保存正文；清除或关闭后无法恢复，刷新页面也会清空。“本轮可用记忆”仍是当前条件预览，不能代替实际请求记录。'));
    advanced.append(help);settings.append(advanced);
    const tools=node('div','memo-toolbar'),search=node('input');search.type='search';search.placeholder='搜索记录';search.setAttribute('aria-label','搜索备忘录');
    const list=node('div','memo-list'),selection=new Set(),actions=node('div','memo-batch-actions');
    const add=button('添加',()=>edit()),run=button('整理聊天',async()=>{const result=await runCharacterMemos(chat,true);feedback.textContent=result?.skipped?'没有可整理的新消息，或当前未启用':`已整理，新增 ${result.added} 条`;});
    tools.append(search, button('写短便签', () => edit(null, { shortNote: true })));
    if (window.UvULifeUI) tools.append(window.UvULifeUI.button('今日动态', () => {
        guard();
        if (!busy) return window.UvULifeUI.open(chat, createCharacterMemoDialog);
    }));
    window.UvULife?.collect(chat).catch(error => { if (d.panel.isConnected) feedback.textContent = error.message; });
    const selected=()=>characterMemoRecords(chat).filter(n=>selection.has(n.id)&&n.owner===owner.persona);
    actions.append(button('导出所选',()=>{const notes=selected();if(!notes.length)throw new Error('请先选择记录');const blob=new Blob([JSON.stringify({version:1,character:chat.remarkName||chat.realName,notes},null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='备忘录.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}),button('加入日记',async()=>{
        const notes=selected().filter(n=>!n.shortNote&&n.status==='approved'&&(!n.expiresAt||n.expiresAt>Date.now())&&characterMemoSourceValid(chat,n));if(!notes.length)throw new Error('请先选择已确认、未到期且来源有效的记录');
        const previous=chat.memoryJournals||[],journals=notes.filter(n=>!previous.some(j=>characterMemoJournalMatches(j,n))).map(n=>characterMemoToJournal(chat,n));
        const next=[...previous,...journals];chat.memoryJournals=next;try{await saveData();}catch(error){if(chat.activeArchiveId===owner.archive&&(chat.memoryJournals===next||JSON.stringify(chat.memoryJournals)===JSON.stringify(next)))chat.memoryJournals=previous;const archive=chat.archives?.find(a=>a.id===owner.archive);if(archive?.data?.memoryJournals?.some(j=>journals.some(n=>j.id===n.id)))archive.data.memoryJournals=previous;throw error;}feedback.textContent=`已加入 ${journals.length} 条日记，是否用于对话请在记忆面板设置`;
    }));
    const undoButton=button('撤销删除',async()=>{if(!undo)return;await restoreCharacterMemo(chat,undo.note.id);undo=null;});undoButton.hidden=true;actions.append(undoButton);
    const diagnostic=node('details','memo-diagnostics');diagnostic.append(node('summary','','本轮可用记忆'));const diagnosticText=node('p');diagnostic.append(diagnosticText);
    const actualDiagnostic=node('details','memo-diagnostics');actualDiagnostic.append(node('summary','','实际请求诊断'));
    const requestToggle=node('input','panel-switch');requestToggle.type='checkbox';requestToggle.setAttribute('role','switch');requestToggle.setAttribute('aria-label','记录实际请求诊断');requestToggle.checked=globalThis.UvURequestDiagnostics?.isEnabled()===true;
    const requestRow=node('label','memo-switch-row');requestRow.append(node('span','','记录实际请求诊断'),requestToggle);actualDiagnostic.append(requestRow);
    const requestReport=node('div');requestReport.setAttribute('aria-live','polite');
    const requestLabels={offline:'线下前情',memo:'备忘录',autonomousMemo:'临时手记',memoryCommitmentCue:'记忆契机',lifeBus:'跨 App 生活背景',vector:'向量记忆',environment:'环境',mcp:'MCP',documents:'文件',music:'音乐',calendar:'日历',sticker:'表情描述',stickerKnowledge:'表情知识',shortNotes:'手写短便签',visualMemory:'历史图片记忆',visualReferenceAlbum:'参考相册'};
    const refreshRequestReport=()=>{
        requestToggle.checked = globalThis.UvURequestDiagnostics?.isEnabled() === true;
        requestReport.replaceChildren();const report=globalThis.UvURequestDiagnostics?.get(chat,'private');
        if(!report){requestReport.append(node('p','',requestToggle.checked?'暂无记录，开启后发送一轮聊天再刷新':'记录已关闭'));return;}
        const statuses={dispatched:'请求已发出',completed:'回复已完成',failed:'请求失败',cancelled:'已取消',stale:'会话已变化'};
        requestReport.append(node('p','',new Date(report.timestamp).toLocaleTimeString()+' · '+(statuses[report.status]||report.status)),node('p','',`${report.fieldCount}个文字字段 · ${report.textChars}字符 · ${report.opaqueParts}个非文字片段`));
        const describe=(item,label)=>node('p','',label+' · '+(item.matched===true?'已匹配':item.matched===null?'扫描上限内未匹配':item.chars?'未匹配':'未附加')+(item.paths.length?' · '+item.paths.join('、'):'')+(item.attached?' · 附图 '+item.attached+' 张':''));
        const evidence=globalThis.UvUMemoryEventRecall?.describe(report);
        if(evidence)requestReport.append(node('p','',evidence));
        for(const item of report.blocks) {
            requestReport.append(describe(item,item.kind==='eventMemory'?'事件证据':requestLabels[item.kind]));
            if (item.kind === 'offline') {
                const sources = item.sources.map(s => '#' + s.index + ' 版本 ' + s.version + ' · ' + new Date(s.time).toLocaleString());
                requestReport.append(node('p','',[item.chars + ' 字符', ...sources, item.reason].filter(Boolean).join(' · ')));
            }
        }
        for(const [title,items]of [['日记来源',report.journals],['世界书来源',report.worldBooks]])if(items.length){const section=node('details');section.append(node('summary','',title+' '+items.length));for(const item of items)section.append(describe(item,item.label||item.id));requestReport.append(section);}
        const fields=node('details');fields.append(node('summary','','请求字段'));for(const item of report.fields)fields.append(node('p','',item.path+' · '+item.role+' · '+item.chars+'字符'));requestReport.append(fields);
        if(report.truncated||report.sourcesTruncated)requestReport.append(node('p','','明细已达到扫描上限；未匹配不代表未发送'));
    };
    requestToggle.onchange=()=>{try{guard();globalThis.UvURequestDiagnostics.setEnabled(requestToggle.checked);refreshRequestReport();}catch(error){requestToggle.checked=globalThis.UvURequestDiagnostics?.isEnabled()===true;feedback.textContent='诊断设置保存失败：'+error.message;}};
    actualDiagnostic.append(button('刷新诊断',refreshRequestReport),button('清除诊断',()=>{globalThis.UvURequestDiagnostics?.clear(chat,'private');refreshRequestReport();}),requestReport,node('p','','仅核对请求内容和位置，不代表模型已采纳。不额外调用 API，不存正文。本页最多保留 16 个会话、1 小时，关闭即清除。'));
    actualDiagnostic.ontoggle=()=>{if(actualDiagnostic.open)refreshRequestReport();};
    globalThis.addEventListener('uvu:request-diagnostics-changed', () => {
        if (d.panel.isConnected) refreshRequestReport();
        else lifetime.abort();
    }, { signal: lifetime.signal });
    const capacity=node('p','memo-feedback'),similar=node('details','memo-diagnostics'),similarList=node('div');similar.append(node('summary','','相近记录'),node('p','','仅按文字相近提示，请核对否定、时间和人物。不会自动合并。'),button('检查相近记录',()=>{const hints=findSimilarCharacterMemos(chat);similarList.replaceChildren();for(const hint of hints){const row=node('section');row.append(node('p','',hint.first.fact+'\n'+hint.second.fact),button('查看第一条',()=>view(hint.first)),button('查看第二条',()=>view(hint.second)));similarList.append(row);}if(!hints.length)similarList.append(node('p','','未找到明显相近记录'));}),similarList);
    const semantic=node('details','memo-diagnostics'),semanticStatus=node('p'),semanticList=node('div'),semanticRun=node('button','','检查语义相近'),semanticCancel=node('button','','取消检查');
    semanticRun.type=semanticCancel.type='button';semanticCancel.hidden=true;semanticStatus.setAttribute('aria-live','polite');
    semantic.append(node('summary','','语义相近检查'),node('p','','手动检查时，将所选或最近50条有效记录发送到向量API。只给建议，不改记录。'));
    const semanticToggle=toggle('semanticHints','允许语义相近检查');semantic.append(semanticToggle.parentElement,semanticRun,semanticCancel,semanticStatus,semanticList);
    semanticCancel.onclick=()=>semanticController?.abort();
    semanticRun.onclick=async()=>{
        if(semanticController||busy)return;
        const controller=new AbortController();semanticController=controller;semanticRun.disabled=true;semanticCancel.hidden=false;semanticList.replaceChildren();semanticStatus.textContent='正在检查…';
        try{
            guard();const report=await findSemanticCharacterMemos(chat,{...(selection.size?{ids:[...selection]}:{}),signal:controller.signal,onProgress:p=>{if(d.panel.isConnected)semanticStatus.textContent=`正在检查 ${p.completed}/${p.total}`;}});
            guard();if(!d.panel.isConnected)return;
            semanticStatus.textContent=`已检查${report.scanned}条${report.scope==='selected'?'所选':'最近'}有效记录 · ${report.pairs.length}组相近提示`;
            for(const hint of report.pairs){const row=node('section');row.append(node('p','',hint.first.fact+'\n'+hint.second.fact),node('p','',hint.polarityDiffers?'含肯定与否定差异，可能表达相反含义':'请核对人物、时间与原话，相近不代表同一事实'));
                for(const [label,item]of [['查看第一条',hint.first],['查看第二条',hint.second]])row.append(button(label,()=>{const live=characterMemoRecords(chat).find(n=>n.id===item.id);if(!live||live.fact!==item.fact)throw new Error('记录已变化，请重新检查');view(live);}));semanticList.append(row);}
        }catch(error){if(d.panel.isConnected)semanticStatus.textContent=error.name==='AbortError'?'检查已取消或来源、配置已变化':error.message;}
        finally{if(semanticController===controller)semanticController=null;semanticRun.disabled=false;semanticCancel.hidden=true;}
    };
    const legacy=button('模拟便签',()=>{
        guard();
        // This synchronous navigation must release the dialog's own busy close lock.
        d.setBusy(false);
        if (!closeCharacterMemosForSwitch()) return;
        if(chat.peekData?.memos?.memos){renderMemosList(chat.peekData.memos.memos);switchScreen('peek-memos-screen');}
        else generateAndRenderPeekContent('memos',{forceRefresh:true});
    });
    let activeView=0,listView=0,category='active',favoritesOnly=false,editingEntryId=null,savingTitleId=null;
    const autonomousPanel=node('section','memo-main autonomous-memo-main'),autonomousToolbar=node('div','memo-toolbar autonomous-memo-toolbar');
    const autonomousIdentity=node('div','memo-identity');autonomousIdentity.append(node('span','draft-avatar',(chat.remarkName||chat.realName||'角').slice(0,1)),node('span','',chat.remarkName||chat.realName),node('small','',chat.archives?.find(a=>a.id===owner.archive)?.name||'当前存档'));
    const autonomousFilter=node('div','memo-tabs autonomous-memo-filters'),allEntries=node('button','','全部'),favoriteEntries=node('button','','已收藏');allEntries.type=favoriteEntries.type='button';autonomousFilter.append(allEntries,favoriteEntries);
    const autonomousStatus=node('div','memo-feedback autonomous-memo-status'),autonomousList=node('div','memo-list');
    const temporaryStatus=node('div','autonomous-memo-context');temporaryStatus.hidden=true;
    const autonomousRun=button('写一页',async()=>{const result=await window.UvUAutonomousMemos.run(chat,{force:true});feedback.textContent=result.decision==='skip'?'这次先不写':result.added?'已写下一页':result.reason==='daily-limit'?'今天的手记数量已达到上限':'没有新增手记';},'panel-primary');
    const autoSettings=node('section','memo-settings draft-card');
    async function saveAutonomous(next){guard();const previous=chat.autonomousMemos;chat.autonomousMemos=next;try{await saveData();}catch(error){if(characterMemoCurrent(owner)&&chat.autonomousMemos===next){if(previous===undefined)delete chat.autonomousMemos;else chat.autonomousMemos=previous;}throw error;}}
    const autoToggle=(field,label)=>{const row=node('label','memo-switch-row'),input=node('input','panel-switch');input.type='checkbox';input.setAttribute('role','switch');input.setAttribute('aria-label',label);row.append(node('span','',label),input);autoSettings.append(row);input.onchange=()=>execute(async()=>{const next=window.UvUAutonomousMemos.state(chat);next.settings[field]=input.checked;await saveAutonomous(next);});return input;};
    const autoEnabled=autoToggle('enabled','启用自主手记'),autoAutomatic=autoToggle('automatic','回复后按节奏判断');
    const autoSelect=node('label','memo-setting','手记 API'),autoApi=node('select');autoApi.setAttribute('aria-label','手记 API');
    for(const [value,label]of [['journal','沿用日记 API'],['memory','独立记忆 API'],['primary','主 API'],['secondary','副 API']]){const option=node('option','',label);option.value=value;autoApi.append(option);}autoSelect.append(autoApi);autoSettings.append(autoSelect);
    autoApi.onchange=()=>execute(async()=>{const next=window.UvUAutonomousMemos.state(chat);next.settings.apiSource=autoApi.value;await saveAutonomous(next);});
    const autoNumber=(field,label,min,max)=>{const row=node('label','memo-setting',label),input=node('input');input.type='number';input.min=min;input.max=max;input.value=window.UvUAutonomousMemos.state(chat).settings[field];input.setAttribute('aria-label',label);row.append(input);autoSettings.append(row);input.onchange=()=>execute(async()=>{const next=window.UvUAutonomousMemos.state(chat);next.settings[field]=Math.max(min,Math.min(max,Math.floor(Number(input.value)||min)));await saveAutonomous(next);});};
    autoNumber('cadence','每多少条新消息判断',2,60);autoNumber('maxPerDay','每日最多写入',1,5);
    const autoChoice=(field,label,options)=>{const row=node('label','memo-setting',label),select=node('select');select.setAttribute('aria-label',label);for(const [value,text] of options){const option=node('option','',text);option.value=value;select.append(option);}select.value=window.UvUAutonomousMemos.state(chat).settings[field];select.onchange=()=>execute(async()=>{const next=window.UvUAutonomousMemos.state(chat);next.settings[field]=field==='contextTtlMinutes'?Number(select.value):select.value;await saveAutonomous(next);});row.append(select);autoSettings.append(row);};
    autoChoice('contextBudget','整理上下文长度',[['compact','精简'],['standard','标准'],['expanded','较多']]);
    autoNumber('contextTurns','带入聊天有效轮数',1,8);
    autoChoice('contextTtlMinutes','带入聊天有效时长',[[15,'15 分钟'],[45,'45 分钟'],[120,'2 小时']]);
    const autoGuide=node('p','memo-note','自主手记独立保存在本角色当前存档，不进入事实召回、日记总结或查手机便签。自动判断默认关闭。封存内容需要手动揭晓。');
    const autoSettingsPage=node('section','memo-settings-page memo-autonomous-settings');autoSettingsPage.append(node('h3','','AI 自主手记设置'),autoSettings,autoGuide);
    allEntries.onclick=()=>{favoritesOnly=false;renderAutonomous();};favoriteEntries.onclick=()=>{favoritesOnly=true;renderAutonomous();};
    function renderAutonomous(){
        // Searching facts should not build hundreds of hidden AI journal cards.
        if (activeView!==1 && activeView!==3) return;
        const state=window.UvUAutonomousMemos.state(chat);
        autoEnabled.checked=state.settings.enabled;autoAutomatic.checked=state.settings.automatic;autoAutomatic.disabled=!state.settings.enabled;autoApi.value=state.settings.apiSource;
        if (activeView!==1) return;
        const entries=state.entries.filter(entry=>!favoritesOnly||entry.favorite).reverse();
        allEntries.setAttribute('aria-pressed',String(!favoritesOnly));favoriteEntries.setAttribute('aria-pressed',String(favoritesOnly));
        autonomousList.replaceChildren();autonomousStatus.replaceChildren(node('span','',`${state.entries.length} 页 · 今天 ${state.entries.filter(entry=>new Date(entry.createdAt).toDateString()===new Date().toDateString()).length}/${state.settings.maxPerDay}`));
        const temporary=chat.autonomousMemoContext;
        const contextActive=temporary&&temporary.archive===owner.archive&&temporary.expiresAt>Date.now()&&temporary.remainingTurns>0&&state.entries.some(entry=>entry.id===temporary.entryId&&(entry.visibility!=='hidden'||entry.revealed));
        temporaryStatus.hidden=!contextActive;
        temporaryStatus.replaceChildren();
        if(contextActive)temporaryStatus.append(
            node('span','',`已临时带入聊天 · 剩余 ${temporary.remainingTurns} 轮`),
            button('取消带入',async()=>{await window.UvUAutonomousMemos.cancelTemporaryContext(chat);feedback.textContent='已取消带入聊天';})
        );
        if(!entries.length)autonomousList.append(node('p','memo-empty',favoritesOnly?'还没有收藏的手记':'还没有自主手记'));
        for(const entry of entries){
            const sealed=entry.visibility==='hidden'&&!entry.revealed,card=node('article','memo-card'+(sealed?' autonomous-memo-sealed':''));card.dataset.autonomousMemoId=entry.id;
            const top=node('div','memo-card-head');top.append(node('span','memo-category',sealed?'已封存':entry.theme||'自主手记'),node('time','',new Date(entry.createdAt).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})));card.append(top);
            if(sealed)card.append(node('h3','','这页手记仍处于封存状态'),node('p','memo-note','揭晓后才能查看正文或带入聊天。'));
            else {
                if(editingEntryId===entry.id){
                    const editor=node('div','entry-title-edit'),input=node('input','inline-title'),actions=node('div','title-edit-actions'),saveTitle=node('button','','保存'),cancelTitle=node('button','','取消');
                    input.defaultValue=entry.title;input.maxLength=48;input.setAttribute('aria-label','手记标题');saveTitle.type=cancelTitle.type='button';
                    input.value=titleDrafts.get(entry.id) ?? entry.title;
                    input.readOnly=savingTitleId===entry.id;
                    input.oninput=()=>{
                        if(input.value===entry.title)titleDrafts.delete(entry.id);
                        else titleDrafts.set(entry.id,input.value);
                    };
                    saveTitle.onclick=()=>execute(async()=>{
                        const title=input.value.trim();
                        if(!title)throw new Error('请填写手记标题');
                        savingTitleId=entry.id;
                        input.readOnly=true;
                        try { await window.UvUAutonomousMemos.patchEntry(chat,entry.id,{title}); }
                        finally {
                            savingTitleId=null;
                            const current=autonomousList.querySelector('.inline-title');
                            if(current)current.readOnly=false;
                        }
                        titleDrafts.delete(entry.id);
                        editingEntryId=null;
                    });
                    cancelTitle.onclick=()=>{if(busy)return;titleDrafts.delete(entry.id);editingEntryId=null;renderAutonomous();};
                    actions.append(saveTitle,cancelTitle);editor.append(input,actions);card.append(editor);
                } else {const title=node('button','autonomous-entry-toggle',entry.title);title.type='button';title.setAttribute('aria-expanded','false');const content=node('p','memo-note autonomous-entry-content',entry.content);content.hidden=true;title.onclick=()=>{content.hidden=!content.hidden;title.setAttribute('aria-expanded',String(!content.hidden));};card.append(title,content);}
            }
            const controls=node('div','memo-card-actions'),entryInContext=contextActive&&temporary.entryId===entry.id;
            if(entryInContext)controls.append(node('span','memo-note','已带入当前聊天'));
            controls.append(button(entry.favorite?'已收藏':'收藏',async()=>{await window.UvUAutonomousMemos.patchEntry(chat,entry.id,{favorite:!entry.favorite});}));
            if(sealed)controls.append(button('揭晓',async()=>{await window.UvUAutonomousMemos.patchEntry(chat,entry.id,{revealed:true});}));
            else {
                const editing=editingEntryId===entry.id;
                const rename=button(editing?'收起':titleDrafts.has(entry.id)?'继续编辑':'改标题',()=>{
                    editingEntryId=editing?null:entry.id;
                });
                rename.setAttribute('aria-expanded',String(editing));
                if(editing)rename.setAttribute('aria-label','收起标题编辑');
                controls.append(rename,button(entryInContext?'重新带入聊天':'带入聊天',async()=>{
                    await window.UvUAutonomousMemos.useInChat(chat,entry.id);
                    const settings=window.UvUAutonomousMemos.state(chat).settings;
                    feedback.textContent=`已带入当前会话，最多保留 ${settings.contextTurns} 轮或 ${settings.contextTtlMinutes} 分钟`;
                }));
            }
            controls.append(button('删除',async()=>{
                if(!confirm('删除这页自主手记？'))return;
                await window.UvUAutonomousMemos.patchEntry(chat,entry.id,{deleted:true});
                titleDrafts.delete(entry.id);
                if(editingEntryId===entry.id)editingEntryId=null;
            },'autonomous-delete'));card.append(controls);autonomousList.append(card);
        }
    }
    const identity=node('div','memo-identity'),avatar=node('span','draft-avatar',(chat.remarkName||chat.realName||'角').slice(0,1));
    identity.append(avatar,node('span','',chat.remarkName||chat.realName),node('small','',chat.archives?.find(a=>a.id===owner.archive)?.name||'当前存档'));
    const factHeader=node('div','memo-fact-header');factHeader.append(identity,run);
    const batch=node('div','memo-batch'),reviewSelectAll=node('div','memo-review-select');
    const selectionCount=node('span','memo-selection-count');selectionCount.setAttribute('aria-live','polite');
    batch.append(selectionCount,actions);
    const records=node('div','memo-records');records.append(undoButton,batch,list);
    const main=node('section','memo-main'),review=node('section','memo-main memo-review-main');review.hidden=true;
    main.append(factHeader,tools,records);review.append(reviewSelectAll);
    autonomousToolbar.append(autonomousRun,autonomousFilter);
    autonomousPanel.append(autonomousIdentity,autonomousToolbar,autonomousStatus,temporaryStatus,autonomousList);autonomousPanel.hidden=true;
    const factSettings=node('section','memo-settings-page memo-fact-settings');
    factSettings.append(node('h3','','事实备忘录设置'),settings);
    const management=node('section','memo-settings-page memo-management-settings');
    management.append(node('h3','','诊断与管理'),capacity,diagnostic,actualDiagnostic,similar,semantic,legacy);
    const settingsPage=node('section','memo-settings-page');settingsPage.hidden=true;
    settingsPage.append(factSettings,autoSettingsPage,management);
    const renderTools=typeof mountCharacterMemoTools==='function'?mountCharacterMemoTools(chat,{owner,node,button,execute,guard,settingsPage:management,actions,list,selection,feedback,refresh:()=>render(),view}):()=>{};
    // Keep select-all available in review even before the batch bar appears.
    const selectAll=[...actions.children].find(button=>button.textContent==='选当前页');
    const reviewSelect=selectAll&&node('button','','选当前页');
    if(reviewSelect){reviewSelect.type='button';reviewSelect.onclick=()=>selectAll.click();reviewSelectAll.append(reviewSelect);}
    const syncSelection=()=>{
        batch.hidden=selection.size===0;
        selectionCount.textContent=selection.size?`已选 ${selection.size} 条`:'';
        if(reviewSelect)reviewSelect.hidden=selection.size>0||!list.querySelector('.memo-card');
    };
    const footer=node('footer','memo-footer'),done=node('button','panel-primary','完成');done.type='button';done.hidden=true;
    footer.append(done);body.append(feedback,main,autonomousPanel,review,settingsPage);d.panel.append(body,footer);
    const setView=index=>{
        if(!characterMemoCurrent(owner)){feedback.textContent='当前角色、存档或用户已改变，请重新打开备忘录';return false;}
        if(activeView!==index)feedback.textContent='';
        activeView=index;
        if((index===0||index===2)&&listView!==index){
            listView=index;selection.clear();
            (index===2?review:main).append(records);
        }
        [main,autonomousPanel,review,settingsPage].forEach((page,i)=>{page.hidden=i!==index;});
        render();
        body.scrollTop=0;
        return true;
    };
    const syncPending=window.UvUGeminiPanels.memo({panel:d.panel,body,chat,main,autonomousPanel,review,settingsPage,tools,search,add,done,setView,
        isCurrent:()=>d.panel.isConnected&&characterMemoCurrent(owner),
        setCategory:value=>{category=value;selection.clear();render();},
        quickSave:async fact=>{let saved=false;await execute(async()=>{if(characterMemoSecret(fact))throw new Error('请勿记录密钥、密码或验证码');await addManualCharacterMemo(chat,{fact,content:'',userEdited:true,locked:true});saved=true;});return saved;}});
    function render(){
        renderTools();
        renderAutonomous();
        const s=characterMemoSettings(chat);enabled.checked=s.enabled;auto.checked=s.automatic;context.checked=s.useContext;semanticToggle.checked=s.semanticHints;mode.value=s.mode;api.value=s.apiSource;run.disabled=!s.enabled;auto.disabled=s.mode==='manual';
        const failure=characterMemoFailures.get(JSON.stringify([chat.id,owner.archive,owner.persona]));if(failure&&!feedback.textContent)feedback.textContent=failure.message;
        undoButton.hidden=!undo;
        ignored.querySelectorAll(':scope > div').forEach(el=>el.remove());
        const blocked=characterMemoState(chat).blocked.filter(b=>b.owner===owner.persona);
        for(const block of blocked){const row=node('div','memo-ignored-row');row.append(node('span','',block.fact||'已清除正文的屏蔽规则'),button('允许重新记录',async()=>{const next=characterMemoState(chat);next.blocked=next.blocked.filter(b=>b!==block);const processed={...(next.processed[owner.persona]||{})};for(const id of block.sourceIds||[])delete processed[id];next.processed={...next.processed,[owner.persona]:processed};await saveCharacterMemoState(owner,next);}));ignored.append(row);}
        ignored.hidden=!blocked.length;
        const notes=characterMemoRecords(chat).filter(n=>n.owner===owner.persona);
        const term=listView===2?'':search.value.trim().toLowerCase();
        syncPending(notes.filter(note=>note.status==='pending').length);
        list.replaceChildren();
        const report=inspectCharacterMemos(chat), invalid=report.invalid;
        if(invalid){const warning=node('p','memo-data-warning',`已隔离 ${invalid} 条异常记录，请先导出完整备份后修复。`);warning.setAttribute('role','status');list.append(warning);}
        const visible=notes.filter(note=>{
            if(listView===2)return note.status==='pending';
            if(['pending','done','superseded'].includes(note.status))return false;
            if(term&&!(note.fact+' '+note.content).toLowerCase().includes(term))return false;
            if(category==='pinned')return note.pinned&&note.status==='approved';
            if(category==='计划')return note.subject==='char'||note.category===category;
            return category==='active'||note.category===category;
        });
        if(!visible.length)list.append(node('p','memo-empty',listView===2?'没有待审核的记录':notes.length?'没有匹配的记录':'还没有记下的事情'));
        for(const note of visible.slice().reverse()){
            const card=node('article','memo-card'),top=node('div','memo-card-head'),pick=node('input');card.dataset.memoId=note.id;pick.type='checkbox';pick.checked=selection.has(note.id);pick.setAttribute('aria-label','选择 '+note.fact);pick.onchange=()=>{if(pick.checked)selection.add(note.id);else selection.delete(note.id);syncSelection();};
            const sourceStatus=characterMemoSourceStatus(chat,note),expired=note.expiresAt&&note.expiresAt<=Date.now();
            const status=!sourceStatus.valid?sourceStatus.message:note.status==='pending'?'待审核':note.status==='done'?'已完成':note.status==='superseded'?'已更正':expired?'已到期':'已确认';
            const left=node('div','memo-card-head-left'),right=node('div','memo-card-head-right');
            left.append(pick);
            if(note.pinned)left.append(node('span','memo-pinned-label','置顶'));
            top.append(left,right);
            const title = node('h3','',note.fact);
            const content = note.content && note.content !== note.fact ? node('p','memo-note',note.content) : null;
            card.append(top);
            if (listView === 2) {
                card.append(title);
                if (content) card.append(content);
            } else {
                const text = node('div','memo-card-copy');
                text.append(title);
                if (content) text.append(content);
                card.classList.add('memo-card-fixed');
                card.append(text);
            }
            if(listView===2&&sourceStatus.valid&&note.sources?.[0]?.quote){
                card.append(node('blockquote','memo-review-quote',note.sources[0].quote));
            }
            const recorded=new Date(note.createdAt||Date.now()),buttons=node('div','memo-card-actions'),date=node('time','',recorded.toDateString()===new Date().toDateString()?'今天':recorded.toLocaleDateString('zh-CN',{month:'numeric',day:'numeric'}));buttons.append(node('span','memo-category',note.shortNote?'手写短便签':note.subject==='char'?'角色计划':note.category),date,button(note.status==='pending'?'审核':'查看',()=>view(note)));
            const viewAction=buttons.querySelector('button');if(viewAction){viewAction.classList.add('memo-card-view');viewAction.setAttribute('aria-label',note.status==='pending'?'审核':'查看');const eye=window.DerivedIcons?.create('Eye');if(eye)viewAction.prepend(eye);}
            const more=node('details','memo-more'),menu=node('div','memo-more-menu'),caption=node('summary','','更多');caption.setAttribute('aria-label','更多操作');caption.setAttribute('aria-expanded','false');menu.id='memo-actions-'+String(note.id).replace(/[^a-zA-Z0-9_-]/g,'-');caption.setAttribute('aria-controls',menu.id);const moreIcon=node('span','','⋯');moreIcon.setAttribute('aria-hidden','true');caption.replaceChildren(moreIcon);more.append(caption,menu);right.append(viewAction,more);menu.append(button('编辑',()=>edit(note)));
            if(note.status==='approved')menu.append(button(note.pinned?'取消置顶':'置顶',()=>changeCharacterMemo(chat,note.id,{pinned:!note.pinned})),button(note.locked?'解锁':'锁定',()=>changeCharacterMemo(chat,note.id,{locked:!note.locked})),button(note.useContext===false?'用于对话':'暂停使用',()=>changeCharacterMemo(chat,note.id,{useContext:note.useContext===false})),button('完成',()=>changeCharacterMemo(chat,note.id,{status:'done'})));
            const remove=async(suppress)=>{if(!impactConfirm(note,suppress?'不再记录':'删除'))return;const n=await deleteCharacterMemo(chat,note.id,suppress);if(n)undo={note:n,block:suppress?characterMemoState(chat).blocked.at(-1):null};selection.delete(note.id);};
            menu.append(button('删除',()=>remove(false)),button('不再记这件事',()=>remove(true)));
            if(status!=='已确认')buttons.append(node('small','memo-status',status));
            card.append(buttons);
            if(listView===2){
                const reviewActions=node('div','memo-review-actions');
                reviewActions.append(
                    note.replacesId
                        ?button('审核更正',()=>view(note))
                        :button('通过',async()=>{
                            if(!impactConfirm(note,'确认'))return;
                            await changeCharacterMemo(chat,note.id,{status:'approved'});
                            selection.delete(note.id);
                        }),
                    button('忽略',async()=>{
                        if(!impactConfirm(note,'忽略'))return;
                        const removed=await deleteCharacterMemo(chat,note.id,true);
                        selection.delete(note.id);
                        if(removed)undo={note:removed,block:characterMemoState(chat).blocked.at(-1)};
                    }),
                    button('删除',async()=>{
                        if(!impactConfirm(note,'删除'))return;
                        const removed=await deleteCharacterMemo(chat,note.id,false);
                        if(removed)undo={note:removed,block:null};
                        selection.delete(note.id);
                    })
                );
                card.append(reviewActions);
            }
            const sources=node('details','memo-sources'),sourceSummary=node('summary','','来源');sourceSummary.setAttribute('aria-haspopup','menu');sourceSummary.setAttribute('aria-expanded','false');sources.append(sourceSummary);for(const source of note.sources||[]){const m=chat.history.find(m=>m.id===source.id);sources.append(node('p','',`${m?.role==='user'?'你':'角色'} · ${source.timestamp?new Date(source.timestamp).toLocaleString():'原消息'}\n${source.quote}`));}if(note.manual)sources.append(node('p','','手动记录'));menu.append(sources);list.append(card);
        }
        syncSelection();
        window.UvUGeminiPanels.memoRows(list,chat);
        for(const action of list.querySelectorAll('.memo-more-menu > button')){
            if(action.querySelector('.gp-icon')&&!action.querySelector('.memo-glass-label'))action.append(node('span','memo-glass-label',action.getAttribute('aria-label')||action.title||''));
            if(!action.querySelector('.gp-icon')){
                const label=action.getAttribute('aria-label')||action.textContent.trim(),paths={
                    '锁定':'<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
                    '解锁':'<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>',
                    '暂停使用':'<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>'
                };
                if(paths[label]){const icon=node('span','gp-icon');icon.setAttribute('aria-hidden','true');icon.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">'+paths[label]+'</svg>';action.prepend(icon);action.setAttribute('aria-label',label);action.title=label;}
            }
        }
        capacity.textContent=`当前身份 ${report.current} 条 · 本存档 ${report.total}/${report.limit} 条`+(report.invalid?` · 已隔离 ${report.invalid} 条异常记录，请先导出完整备份后修复`:report.remaining<=50?' · 可导出后整理已完成或到期记录':'');
        const vector=typeof getVectorMemoryDiagnostics==='function'?getVectorMemoryDiagnostics(chat):{};
        const vectorChars=(vector.selected||[]).reduce((count,item)=>count+String(item.content||'').length,0);
        diagnosticText.textContent=`按当前消息预览：${report.selected} 条 · 上限 ${report.budget} 字符；实际请求还会扣除其他上下文中的重复内容。\n备忘录 ${report.preview.memoChars} 字符，约 ${report.preview.estimatedTokens} Token（本机估算）；上次向量候选 ${vectorChars} 字符。两者统计时点不同，不代表最终请求。仅约束新增资料，不截短原版历史。\n`+report.rows.map(n=>n.fact+'：'+n.reason).join('\n');
    }
    function view(note){
        guard();const v=createCharacterMemoDialog('记住的事情','character-memo-detail');v.panel.classList.add('derived-settings');
        const content=node('div','derived-body'),footer=node('footer');content.append(node('small','',note.category),node('h3','',note.fact));
        if(note.content)content.append(node('p','memo-detail-note',note.content));
        const sourceStatus=characterMemoSourceStatus(chat,note);
        if(typeof appendCharacterMemoDetails==='function')appendCharacterMemoDetails(chat,note,{node,content,button});
        if(!sourceStatus.valid)content.append(node('p','memo-status',sourceStatus.message));
        const old=note.replacesId&&characterMemoRecords(chat).find(n=>n.id===note.replacesId&&n.owner===owner.persona);
        if(note.replacesId){
            const conflict=node('section','memo-detail-source memo-conflict');conflict.append(node('h3','','原记录'),node('p','',old?.fact||'原记录已移除'));if(old?.locked)conflict.append(node('small','','已锁定'));
            if(old){
                const impact=characterMemoImpact(chat,old.id), ids=new Set(impact.journalIds);
                const list=node('details','memo-options');list.append(node('summary','',`替换影响 · ${ids.size} 篇关联记忆`));
                for(const journal of (chat.memoryJournals||[]).filter(j=>ids.has(j.id)))list.append(node('p','',(journal.autoMemory?.kind==='merged'?'大总结':'日记／记忆')+' · '+(journal.title||'未命名')));
                list.append(node('p','','独立复制的内容保留。'));conflict.append(list);
            }
            content.append(conflict);
        }
        if(note.expiresAt){
            content.append(node('p','memo-status','到期：'+new Date(note.expiresAt).toLocaleString()));
            if(note.status==='approved'&&sourceStatus.valid){
                const expiry=node('details','memo-options'), row=node('label','memo-editor-field','新的到期时间'), date=node('input'), expected=JSON.stringify(note);
                date.type='datetime-local';date.setAttribute('aria-label','新的到期时间');date.defaultValue=characterMemoLocalInput(Math.max(Date.now(),note.expiresAt)+86400000);
                v.hasDraft=()=>date.value!==date.defaultValue;
                row.append(date);expiry.append(node('summary','','延长有效期'),row,button('确认续期',async()=>{await renewCharacterMemo(chat,note.id,expected,Date.parse(date.value));v.dismiss();}));content.append(expiry);
            }
        }
        const source=node('section','memo-detail-source');source.append(node('h3','','原话'));
        if(sourceStatus.valid) for(const evidence of note.sources||[]){
            const original=chat.history.find(m=>m.id===evidence.id);
            if(!original)continue;
            const preview=node('details');preview.append(node('summary','','查看原消息'),node('p','',evidence.quote));
            if(typeof messageArea!=='undefined'&&currentChatType==='private'&&currentChatId===chat.id){
                const jump=node('button','','到原话');jump.type='button';
                jump.onclick=()=>{
                    if(!characterMemoCurrent(owner)||currentChatType!=='private'||currentChatId!==chat.id||!characterMemoSourceValid(chat,note))return showToast('原话已变化或不在当前聊天');
                    const floor=chat.history.indexOf(original);
                    if(floor<0)return showToast('原话已移除');
                    const find=()=>[...messageArea.querySelectorAll('.message-wrapper[data-id]')].find(row=>row.dataset.id===String(original.id));
                    let row=find();
                    if(!row){
                        const size=typeof MESSAGES_PER_PAGE!=='undefined'?MESSAGES_PER_PAGE:20;
                        currentPage=Math.max(currentPage,Math.ceil((chat.history.length-floor)/size));
                        renderMessages(false,false,true);
                        row=find();
                    }
                    if(!row)return showToast('原话目前折叠或不可显示');
                    if (closeCharacterMemosForSwitch()) row.scrollIntoView({block:'center'});
                };
                preview.append(jump);
            }
            source.append(preview);
        }
        if(note.manual)source.append(node('p','','手动记录'));content.append(source);
        const editButton=node('button',note.status==='pending'?'':'panel-primary','编辑');editButton.type='button';editButton.onclick=()=>{v.dismiss();edit(note);};footer.append(editButton);
        if(note.status==='approved'&&sourceStatus.valid&&note.revisions?.some(revision=>revision.status==='approved')){
            const expected=JSON.stringify(note), restore=node('button','','恢复上一审核版');restore.type='button';
            restore.onclick=()=>{if(impactConfirm(note,'恢复历史版本'))void execute(async()=>{await restoreCharacterMemoRevision(chat,note.id,expected);v.dismiss();});};
            footer.append(restore);
        }
        if(!sourceStatus.valid){const correct=node('button','','另存为手动记录');correct.type='button';correct.onclick=()=>{v.dismiss();edit(null,note);};footer.append(correct);}
        if(note.status==='pending'){
            footer.classList.add('memo-review-actions');
            const error=node('p','memo-feedback'),controls=[...footer.children].map(b=>[b,b.disabled]),snapshot=JSON.stringify(note),originalSnapshot=JSON.stringify(old);error.setAttribute('aria-live','polite');content.append(error);
            let reviewing=false;
            const review=async(action)=>{
                if(reviewing)return;reviewing=true;error.textContent='';controls.forEach(([b])=>b.disabled=true);v.setBusy(true);
                try{guard();if(JSON.stringify(characterMemoRecords(chat).find(n=>n.id===note.id))!==snapshot)throw new Error('记录已变化，请重新打开后审核');await action();guard();render();v.setBusy(false);v.dismiss();}
                catch(reason){error.textContent=reason.message;}
                finally{reviewing=false;v.setBusy(false);controls.forEach(([b,value])=>b.disabled=value);}
            };
            const remove=async(suppress)=>{if(!impactConfirm(note,suppress?'忽略':'删除'))throw new Error('已取消');const removed=await deleteCharacterMemo(chat,note.id,suppress);if(removed)undo={note:removed,block:suppress?characterMemoState(chat).blocked.at(-1):null};selection.delete(note.id);};
            const removeButton=node('button','','删除');removeButton.type='button';controls.push([removeButton,false]);removeButton.onclick=()=>review(()=>remove(false));footer.append(removeButton);
            const approve=(label,decision)=>{const action=node('button',decision==='keep-both'?'':'panel-primary',label);action.type='button';action.disabled=!sourceStatus.valid||Boolean(note.expiresAt&&note.expiresAt<=Date.now())||decision==='replace'&&(!old||old.locked||old.status!=='approved');const disabled=action.disabled;controls.push([action,disabled]);
                action.onclick=()=>review(async()=>{if(decision==='replace'&&JSON.stringify(characterMemoRecords(chat).find(n=>n.id===note.replacesId))!==originalSnapshot)throw new Error('原记录已变化，请重新打开后审核');await changeCharacterMemo(chat,note.id,{status:'approved',conflictResolution:decision});});footer.append(action);};
            if(note.replacesId){approve('替换旧记录','replace');approve('两条都保留','keep-both');const ignore=node('button','','忽略');ignore.type='button';controls.push([ignore,false]);ignore.onclick=()=>review(()=>remove(true));footer.append(ignore);}
            else approve('确认记忆');
        }
        v.panel.append(content,footer);window.UvUGeminiPanels?.shell(v.panel,content,'记住的事情',{footer,kind:'memo-detail'});
    }
    function edit(note,seed){
        guard();
        const short = Boolean(note?.shortNote || seed?.shortNote);
        const title = short ? (note ? '编辑短便签' : '写短便签') : (note ? '编辑备忘录' : '添加备忘录');
        const e=createCharacterMemoDialog(title,'character-memo-editor');e.panel.classList.add('derived-settings');const content=node('div','derived-body'),footer=node('footer'),error=node('p','memo-feedback');error.setAttribute('aria-live','polite');
        const field=(label,value,multiline=false)=>{const row=node('label','memo-editor-field',label),input=node(multiline?'textarea':'input');input.value=value||'';input.maxLength=multiline?600:400;input.setAttribute('aria-label',label);row.append(input);content.append(row);return input;};
        const initial=note||seed;
        const fact=field(short ? '短便签正文（最多 50 字）' : '记住的事情',initial?.fact);
        const text=short ? null : field('角色的便签',initial?.content,true);
        const keywords=short ? field('关键词（最多 10 个，逗号分隔）', note?.shortNote?.keywords.join('，')) : null;
        const option=(name,value)=>{
            const label=node('label','memo-switch-row'), input=node('input','panel-switch');
            input.type='checkbox';input.checked=value===true;input.setAttribute('role','switch');
            label.append(node('span','',name),input);content.append(label);return input;
        };
        const shortEnabled=short ? option('启用关键词匹配',note ? note.shortNote.enabled : true) : null;
        const primary=short ? option('允许命中时发送给当前聊天模型',note?.shortNote?.allowPrimary) : null;
        const expires=field('到期时间',characterMemoLocalInput(initial?.expiresAt));expires.type='datetime-local';
        const extra=node('details','memo-options');extra.append(node('summary','','事实与隐私'));content.append(extra);
        const metadata={};for(const [key,label]of [['attribute','属性'],['value','取值'],['topics','主题'],['relatedPeople','关联人物'],['validFrom','生效时间'],['validTo','失效时间']]){const row=node('label','memo-editor-field',label),input=node('input');input.setAttribute('aria-label',label);input.value=Array.isArray(initial?.[key])?initial[key].join('、'):key.startsWith('valid')?characterMemoLocalInput(initial?.[key]):initial?.[key]||'';if(key.startsWith('valid'))input.type='datetime-local';row.append(input);extra.append(row);metadata[key]=input;}
        const localOnly=node('input');localOnly.type='checkbox';localOnly.checked=initial?.localOnly===true;localOnly.setAttribute('aria-label','仅本地查看');const localRow=node('label','memo-switch-row');localRow.append(node('span','','仅本地查看'),localOnly);if(note)extra.append(localRow);else extra.before(localRow);
        const polarity=node('select');polarity.setAttribute('aria-label','肯定或否定');for(const [value,label]of [['unknown','未标注'],['positive','肯定'],['negative','否定']]){const option=node('option','',label);option.value=value;polarity.append(option);}polarity.value=initial?.polarity||'unknown';extra.append(polarity);
        const valueOf = field => field.type === 'checkbox' ? field.checked : field.value;
        const original = [...content.querySelectorAll('input, textarea, select')].map(field => [field, valueOf(field)]);
        e.hasDraft = () => original.some(([field, value]) => valueOf(field) !== value);
        // Preserve unchanged absolute times, including seconds and the repeated DST hour.
        const parseTime=(value,key)=>value===characterMemoLocalInput(initial?.[key])?(initial?.[key]??null):value?Date.parse(value):null;
        const save=node('button','panel-primary','保存');save.type='button';save.onclick=async()=>{save.disabled=true;e.setBusy(true);try{guard();if(!fact.value.trim())throw new Error('请填写记住的事情');if(characterMemoSecret(fact.value+(text?.value||'')))throw new Error('请勿记录密钥、密码或验证码');const expiry=parseTime(expires.value,'expiresAt');if(expires.value&&!Number.isFinite(expiry))throw new Error('到期时间无效');
            const fields={fact:fact.value.trim(),content:text?.value.trim()||'',userEdited:true,locked:true,expiresAt:expiry,localOnly:localOnly.checked,polarity:polarity.value};for(const [key,input]of Object.entries(metadata))fields[key]=key.startsWith('valid')?parseTime(input.value,key):['topics','relatedPeople'].includes(key)?input.value.split(/[、,，\n]/):input.value.trim();
            if (short) fields.shortNote = { keywords: keywords.value, enabled: shortEnabled.checked, allowPrimary: primary.checked };
            if(note)await changeCharacterMemo(chat,note.id,fields);
            else await addManualCharacterMemo(chat,{...fields,subject:seed?.subject,category:seed?.category});
            e.setBusy(false);e.dismiss();if(characterMemoCurrent(owner))render();
        }catch(reason){error.textContent=reason.message;}finally{save.disabled=false;e.setBusy(false);}};content.append(error);footer.append(save);e.panel.append(content,footer);window.UvUGeminiPanels?.shell(e.panel,content,title,{footer,kind:'memo-editor'});
    }
    search.oninput=()=>{selection.clear();render();};render();
}
