/* Approved Gemini panel draft, 2026-12-01. Presentation adapters only.
 * Original controls retain their callbacks, form owners and captured targets. */
(function (root) {
    'use strict';
    const node = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
    const q = (n, s) => n.querySelector(s);
    const all = (n, s) => [...n.querySelectorAll(s)];
    function icon(name) {
        const box = node('span', 'gp-icon'); box.setAttribute('aria-hidden', 'true');
        box.innerHTML = name === 'Trash' ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2M10 11v6M14 11v6"/></svg>' : '<svg viewBox="0 0 24 24" fill="none">' + (root.UvUReiconPaths?.[name] || root.UvUReiconPaths?.ChevronRight || '') + '</svg>';
        return box;
    }
    function glyph(b, name, label) {
        if (!b) return b;
        b.replaceChildren(icon(name)); b.classList.add('gp-icon-button');
        if (label) { b.setAttribute('aria-label', label); b.title = label; }
        return b;
    }
    function button(label, name, action) {
        const b = node('button'); b.type = 'button'; glyph(b, name, label); if (action) b.onclick = action; return b;
    }
    function portrait(src, cls = '') {
        const img = node('img', cls); img.alt = ''; img.src = src || 'assets/home/default-avatar.jpg';
        img.onerror = () => { img.onerror = null; img.src = 'assets/home/default-avatar.jpg'; }; return img;
    }
    const nameOf = chat => chat?.remarkName || chat?.realName || chat?.name || '角色';
    function banner(chat, memoIsCurrent) {
        const bar = node('div', memoIsCurrent ? 'gp-memo-banner' : 'gp-playlist-banner'), copy = node('div');
        copy.append(node('strong', '', nameOf(chat)), node('span', 'gp-banner-meta', chat?.archives?.find(a => a.id === chat.activeArchiveId)?.name || '当前存档'));
        bar.append(portrait(chat?.derivedPanelAppearance?.avatar || chat?.avatar), copy);
        bar.dataset.archiveName=copy.lastChild.textContent;
        if (memoIsCurrent) {
            const cover = node('button', 'gp-memo-cover');
            cover.type = 'button';
            cover.setAttribute('aria-label', '更换备忘录封面');
            cover.title = '更换备忘录封面';
            const paintCover = () => cover.replaceChildren(portrait(chat.derivedPanelAppearance?.memos || 'assets/panels/memos.webp'));
            cover.onclick = () => {
                if (!memoIsCurrent()) return showToast('当前角色、存档或用户已改变，请重新打开备忘录');
                root.UvUPanelArtwork.editMemoCover(chat, memoIsCurrent, paintCover, () => cover.focus({preventScroll:true}));
            };
            paintCover();
            bar.append(cover);
        }
        return bar;
    }
    function compact(scope) {
        const names = { '添加':'Add', '记一笔':'Add', '保存':'Check', '保存设置':'Check', '保存配置':'Check', '应用':'Check', '完成':'Check', '取消':'X', '关闭':'X', '查看':'Eye', '审核':'Eye', '编辑':'Edit', '编辑副本':'Edit', '删除':'Trash', '移除':'Trash', '置顶':'Pin', '取消置顶':'Pin', '展开':'Layers', '收起':'Layers', '刷新':'Refresh', '重新检查':'Refresh', '刷新记录':'Refresh', '清理缓存':'Trash', '清空音频缓存':'Trash', '搜索':'Search', '查找':'Search', '复制全文':'Copy', '上一页':'ArrowLeft', '上一段':'ArrowLeft', '下一页':'ChevronRight', '下一段':'ChevronRight', '新增服务':'Add', '保存判断配置':'Check', '保存角色授权':'Check', '保存授权':'Check', '参数 / 调用':'Play', '停止请求':'X', '保存声音设置':'Check', '保存容量':'Check', '保存并连接':'Check', '扫码登录':'Qr', '退出':'X', '歌单':'Music', '不再记这件事':'X', '撤销删除':'Undo', '保存并检查':'Scan', '清除识图缓存':'Trash', '撤销上次换头像':'Undo', '重试失败':'Refresh', '开始识图':'Scan', '暂停':'X', '确认并保存':'Check' };
        const short = { '允许角色主动评论':'主动评论', '保存当前歌曲':'保存歌曲', '取消下载':'取消下载', '查看缓存':'查看缓存', '连接并检查能力':'连接', '断开并清除凭据':'断开', '检查连接方式':'检测', '搜索音乐库':'搜索', '读取下一页':'下一页', '读取服务器歌单':'服务器歌单', '发当前曲目':'发送曲目', '确认将预览结果写入本机':'确认合并', '清空不再推荐清单':'清空屏蔽', '返回小手机':'返回', '导入音乐':'导入', '导入歌单':'导入歌单', '角色歌单':'角色歌单', '清空播放记录':'清空记录', '清空待用结果':'清空结果', '撤销此对象授权':'撤销授权', '允许重新记录':'重新记录', '检查相近记录':'相近记录', '查看第一条':'第一条', '查看第二条':'第二条', '检查语义相近':'语义检查', '刷新诊断':'刷新诊断', '清除诊断':'清除诊断', '整理聊天':'整理', '应用待确认建议':'应用建议', '确认更换我的头像':'应用建议', '确认使用这块裁剪头像':'应用裁切', '管理工具授权':'工具授权', '设置角色权限':'角色授权', '测试 / 刷新工具':'测试连接', '导出脱敏诊断':'导出诊断', '日历与天气':'环境设置', '管理工具':'工具管理', '打开教程':'使用说明' };
        for (const b of all(scope, 'button')) {
            if (b.classList.contains('gp-icon-button') || b.querySelector('strong,img') || b.closest('.shared-document-actions,.shared-document-tools')) continue;
            const text = b.textContent.trim();
            // Keep a visible verb on standalone actions. Compact icons still belong in toolbars.
            if (b.closest('#mcp-service-editor, #character-memo-editor, #character-memo-detail') &&
                (text === '保存' || text === '编辑') && !b.closest('.memo-more')) {
                b.classList.add('panel-primary');
                continue;
            }
            if (names[text]) glyph(b, names[text], b.getAttribute('aria-label') || text);
            else if (short[text]) { b.setAttribute('aria-label', text); b.title = text; b.textContent = short[text]; }
        }
        for (const check of all(scope, 'input[type=checkbox]')) {
            if (check.closest('.gp-selection,.memo-card-head')) continue;
            check.classList.add('gp-switch'); const label = check.closest('label'); if (label) label.classList.add('gp-switch-row');
        }
    }
    function shell(panel, body, title, opts = {}) {
        if (panel.geminiShell) return panel.geminiShell;
        panel.dataset.geminiPanel = opts.kind || title; panel.classList.add('gp-panel');
        panel.closest('.message-forward-overlay,.feature-dialog,.uvu-music-sheet')?.classList.add('gp-overlay');
        body.classList.add('gp-body');
        const head = q(panel, ':scope > .message-forward-header,:scope > header'), heading = q(head, 'strong,h2');
        head.classList.add('gp-head'); heading.textContent = title; heading.classList.add('gp-heading');
        const close = q(head, '.message-forward-close,[data-close],[data-action=close],button:last-child');
        glyph(close, 'ArrowLeft', '返回'); head.prepend(close);
        // A detail screen replaces the visible workspace and returns to its exact state.
        const previousPanel = all(document, '.gp-panel').filter(n => n !== panel && n.getClientRects().length && !n.closest('.gp-suspended')).at(-1);
        const previousSurface = previousPanel?.closest('.gp-overlay') || previousPanel;
        if (previousSurface) {
            const focused = document.activeElement;
            previousSurface.classList.add('gp-suspended');
            const surface = panel.closest('.gp-overlay') || panel;
            const observer = new MutationObserver(() => {
                if (surface.isConnected) return;
                observer.disconnect(); previousSurface.classList.remove('gp-suspended');
                if (focused?.isConnected) focused.focus({preventScroll:true});
            });
            observer.observe(surface.parentElement, {childList:true});
        }
        const footer = opts.footer || q(panel, ':scope > footer,:scope > .mcp-actions'); footer?.classList.add('gp-foot');
        const frames = [];
        // Existing close listeners are retained. Subpages consume the click before them.
        close.addEventListener('click', event => { if (!frames.length) return; event.preventDefault(); event.stopImmediatePropagation(); back(); }, true);
        function back() {
            const frame = frames.pop(); if (!frame) return;
            for (const {n, anchor, hidden, expanded} of frame.slots) { anchor.replaceWith(n); n.hidden = hidden; if (expanded !== undefined) n.open = expanded; }
            frame.page.remove(); body.hidden = frame.state.bodyHidden;
            if (footer) footer.hidden = frame.state.footerHidden;
            heading.textContent = frame.state.title;
            const parent = frames.at(-1); if (parent) parent.page.hidden = false;
            panel.classList.toggle('gp-page-open', frames.length > 0);
            frame.onBack?.(); if (frame.previous?.isConnected) frame.previous.focus({preventScroll:true});
        }
        function open(title, nodes, onBack) {
            const parent = frames.at(-1), page = node('section', 'gp-page'), pageBody = node('div', 'gp-page-body');
            page.append(pageBody); panel.append(page);
            const previous = document.activeElement, state={title:heading.textContent,bodyHidden:body.hidden,footerHidden:footer?.hidden}, slots = nodes.filter(Boolean).map(n => { const anchor = document.createComment('panel-return'); n.before(anchor); return { n, anchor, hidden:n.hidden, expanded:n.tagName === 'DETAILS' ? n.open : undefined }; });
            if (parent) parent.page.hidden = true;
            for (const { n } of slots) { n.hidden = false; if (n.tagName === 'DETAILS') n.open = true; pageBody.append(n); }
            body.hidden = true; if (footer) footer.hidden = true; panel.classList.add('gp-page-open'); page.hidden = false; heading.textContent = title; pageBody.scrollTop = 0;
            frames.push({page,slots,state,previous,onBack});
            close.focus({preventScroll:true}); compact(pageBody);
        }
        const helpContent = node('section', 'gp-help-source'); helpContent.hidden = true; panel.append(helpContent);
        const help = button('使用说明', 'HelpCircle', () => open('使用说明', [...helpContent.children])); help.classList.add('gp-help-button'); head.append(help);
        function notes(nodes) { for (const n of nodes.filter(Boolean)) { if (n.tagName === 'DETAILS') { n.open = true; q(n, ':scope > summary')?.classList.add('gp-help-summary'); } helpContent.append(n); } }
        notes(opts.notes || []);
        panel.addEventListener('keydown', event => { if (event.key === 'Escape' && frames.length) { event.preventDefault(); event.stopPropagation(); back(); } }, true);
        compact(panel);
        const api = { panel, body, head, heading, footer, help, notes, open, back };
        panel.geminiShell = api; return api;
    }
    function tabs(names, change, initial = 0) {
        const nav = node('nav', 'gp-tabs'); nav.setAttribute('role','tablist'); const buttons = [];
        const mark = i => buttons.forEach((b, k) => { b.setAttribute('aria-selected',String(k===i)); b.tabIndex=k===i?0:-1; });
        const select = (i, focus) => { if(change(i)===false)return; mark(i); if(focus)buttons[i].focus(); };
        names.forEach((text, i) => { const b = node('button', '', text); b.type='button';b.setAttribute('role','tab');b.onclick=()=>select(i); b.onkeydown=e=>{const j={ArrowRight:(i+1)%names.length,ArrowLeft:(i+names.length-1)%names.length,Home:0,End:names.length-1}[e.key];if(j!==undefined){e.preventDefault();select(j,true);}};buttons.push(b);nav.append(b); });
        mark(initial); return {nav,select,mark,buttons};
    }
    function memo(ctx) {
        const { panel, body, chat, main, autonomousPanel, review, settingsPage, tools, search, add, done, setView, setCategory, quickSave } = ctx;
        const s = shell(panel,body,'角色备忘录',{notes:[q(settingsPage,'.memo-guide')],kind:'memo'});
        q(main,'.memo-identity')?.replaceWith(banner(chat,ctx.isCurrent));
        const searchRow=node('div','gp-search');
        search.before(searchRow);searchRow.append(icon('Search'),search,add);
        glyph(add,'Add','详细新建');

        const quick=node('form','gp-memo-quick'),input=node('input');
        quick.hidden=false;done.hidden=true;s.footer.hidden=false;
        input.placeholder='记一件事…';input.setAttribute('aria-label','记一件事');input.maxLength=400;
        const plus=button('添加备忘','Add');plus.type='submit';quick.append(input,plus);
        s.footer.prepend(quick);
        quick.onsubmit=async event=>{
            event.preventDefault();
            const value=input.value.trim();if(!value)return;
            plus.disabled=true;
            try{if(await quickSave(value))input.value='';}finally{plus.disabled=false;}
        };

        const pages=[main,autonomousPanel,review,settingsPage];
        const nav=tabs(['事实记录','AI 手记','待审核','整理设置'],index=>{
            if(!setView(index))return false;
            quick.hidden=index!==0;
            done.hidden=index!==3;
            s.footer.hidden=quick.hidden&&done.hidden;
        });
        nav.nav.classList.add('gp-memo-nav');
        nav.nav.setAttribute('aria-label','备忘录视图');
        s.head.after(nav.nav);
        pages.forEach((page,index)=>{
            const tab=nav.buttons[index];
            tab.id='character-memos-tab-'+index;
            page.id='character-memos-view-'+index;
            page.setAttribute('role','tabpanel');
            page.setAttribute('aria-labelledby',tab.id);
        });
        const badge=node('span','gp-memo-pending-count','0');
        badge.setAttribute('aria-hidden','true');
        nav.buttons[2].append(badge);

        const chips=node('div','gp-chips');
        chips.setAttribute('role','group');chips.setAttribute('aria-label','备忘录分类');
        for(const [value,label] of [['active','全部'],['计划','角色计划'],['沟通','沟通偏好'],['事实','重要事实'],['pinned','置顶']]){
            const chip=node('button','',label);
            chip.type='button';chip.dataset.memoCategory=value;
            chip.setAttribute('aria-pressed',String(value==='active'));
            chip.onclick=()=>{
                for(const other of chips.children)other.setAttribute('aria-pressed',String(other===chip));
                setCategory(value);
            };
            chips.append(chip);
        }
        tools.append(chips);
        glyph(done,'Check','返回列表');done.onclick=()=>nav.select(0,true);
        const extras=all(settingsPage,'p:not([aria-live]):not(.memo-feedback)');
        s.notes(extras.filter(n=>!n.closest('.memo-diagnostics,.memo-ignored,.memo-trash,.memo-autonomous-settings')));
        compact(panel);
        return count=>{
            badge.textContent=String(count);
            nav.buttons[2].setAttribute('aria-description',count+' 条待审核记录');
        };
    }
    function memoRows(list, chat) {
        const records=chat?root.characterMemoRecords(chat).filter(row=>row.owner===root.characterMemoOwner(chat).persona):[];
        for (const card of all(list,':scope > .memo-card')) {
            const date=q(card,'time'),time=node('time','gp-memo-time',date?.textContent||'');date?.remove();
            const record=records.find(row=>String(row.id)===card.dataset.memoId);
            if(record){const recorded=new Date(record.createdAt);if(recorded.toDateString()===new Date().toDateString())time.textContent=recorded.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});}
            const row=node('div','gp-memo-time-row');card.before(row);row.append(time,card);card.classList.add('gp-memo-fact');card.tabIndex=0;
            const pinned=all(card,'button').some(b=>b.textContent==='取消置顶');card.classList.toggle('gp-pinned',pinned);
            const category=q(card,'.memo-category');
            if(record&&category){category.textContent+=' · '+(record.subject==='char'?'char':record.subject==='user'?'user':'其他');const expiry=node('span','gp-muted',record.expiresAt?new Date(record.expiresAt).toLocaleDateString('zh-CN',{month:'numeric',day:'numeric'}):'长期有效');q(card,'.memo-card-actions')?.append(expiry);}
            const select=q(card,'.memo-card-head input');if(select)select.classList.add('gp-selection');
        }
        if(chat){const hero=q(list.closest('.gp-panel'),'.gp-memo-banner');if(hero){q(hero,'strong').textContent=nameOf(chat)+' · '+hero.dataset.archiveName;q(hero,'.gp-banner-meta').textContent=records.filter(n=>!['done','superseded'].includes(n.status)).length+' 条记录';}}
        compact(list);
    }
    function documents(c) {
        const {panel,body,context,upload,uploadText,choose,editor,fileHeader,name,fileMeta,previewHeading,edit,text,pages,encoding,downloads,tutorial,help,actions,send,removeFile} = c;
        help.remove();const s=shell(panel,body,'文件分享',{notes:[tutorial],footer:actions,kind:'files'});context.hidden=true;
        const uploadMark = node('span', 'gp-upload-mark');
        uploadMark.append(icon('Upload'));
        uploadText.replaceChildren(choose, node('small', '', '文档、PDF 或表格 · 最大 5 MB'));
        upload.prepend(uploadMark);
        upload.classList.add('gp-upload');
        upload.setAttribute('aria-label', '上传文件');
        const queue=node('section','gp-file-queue'),heading=node('h3','','已选文件'),row=node('div','gp-file-row'),identity=node('div','gp-file-copy'),label=node('strong'),meta=node('span');
        identity.append(label,meta);row.append(icon('Document'),identity);const fileActions=node('div','gp-file-actions');
        const read=button('查看正文','Eye',()=>{s.open('正文预览',[editor,downloads]);c.paintPage();}),editCopy=button('编辑副本','Edit',()=>{s.open('编辑副本',[editor,downloads]);edit.click();});
        const remove=button('移除文件','Trash',()=>{if(removeFile()){s.back();sync();}});
        for (const [action, caption] of [[read, '预览'], [editCopy, '编辑'], [remove, '移除']]) {
            action.classList.remove('gp-icon-button');
            action.append(node('span', '', caption));
        }
        fileActions.append(read, editCopy, remove);
        row.append(fileActions);
        queue.append(heading, row);
        editor.before(queue);fileHeader.classList.add('gp-file-editor-header');previewHeading.hidden=true;
        const originalHidden=editor.hidden;editor.classList.add('gp-document-editor');
        const target=node('div','gp-row');target.append(node('span','','发送目标'),node('span','gp-muted',context.querySelector('strong')?.textContent||'当前私聊'));queue.append(target);
        const encodingRow=node('label','gp-row','文本编码'),anchor=document.createComment('encoding');encoding.before(anchor);encodingRow.append(encoding);queue.append(encodingRow);
        function sync(){queue.hidden=editor.hidden;label.textContent=name.value||'未命名文件';label.title=label.textContent;meta.textContent=fileMeta.textContent;encodingRow.hidden=encoding.hidden;read.disabled=editCopy.disabled=editor.hidden||upload.disabled;remove.disabled=upload.disabled;}
        sync();
        // Explicit refresh hooks, not a global DOM rewrite. Editor remains the source of truth.
        c.bindRefresh(sync);editor.hidden=originalHidden;
        send.classList.add('panel-primary');
        s.panel.classList.add('gp-files-home');
        return s;
    }
    function social(c) {
        const panel=c.d.body.parentElement, s=shell(panel,c.d.body,'动态互动',{footer:c.d.foot,notes:[c.help],kind:'social'});
        const stats=node('section','gp-social-stats'); for(const [value,label]of [[Math.round(c.config.cooldown)+'s','互动间隔'],[c.config.maxReplies,'每次上限'],[c.config.npcs.length,'互动 NPC']]){const item=node('div');item.append(node('b','',String(value)),node('span','',label));stats.append(item);}c.d.body.prepend(stats);
        c.count.addEventListener('input',()=>stats.children[1].firstChild.textContent=c.count.value);c.cooldown.addEventListener('input',()=>stats.children[0].firstChild.textContent=c.cooldown.value+'s');
        const people=node('div','gp-social-people'),label=node('h3','','动态可见圈');stats.after(label,people);
        function draw(){people.replaceChildren();const entries=[{...c.chat,name:nameOf(c.chat),enabled:c.inputs.charReplies.checked},...c.npcs()];for(const person of entries){const tile=node('button','gp-person');tile.type='button';tile.setAttribute('aria-pressed',String(person.enabled!==false));tile.append(portrait(person.avatar),node('span','',person.name));tile.onclick=()=>person.id===c.chat.id?c.inputs.charReplies.click():c.editNpc(person);people.append(tile);}stats.children[2].firstChild.textContent=String(c.npcs().length);}
        draw();c.onRedraw(draw);c.inputs.charReplies.addEventListener('change',draw);
        const api=node('div','gp-row');api.append(node('span','','判断接口'),node('span','gp-muted','副 API'));c.inputs.npcsEnabled.closest('label').after(api);
        const advanced=node('details','gp-disclosure');advanced.append(node('summary','','互动设置'),c.inputs.npcThreads.closest('label'),c.count.closest('.ms-pair'));
        c.list.after(advanced);for(const n of all(c.d.body,':scope > .ms-field,:scope > .ms-details:not(.ms-settings-help)'))advanced.append(n);
        const notes=all(c.d.body,'.ms-note');s.notes(notes);compact(panel);
    }
    function avatar(c) {
        const {panel,body,chat,fields}=c,s=shell(panel,body,'角色头像设置',{notes:all(body,'.derived-help'),kind:'avatar'});
        const source=fields.sourceUser.closest('fieldset'),auth=fields.allowImageAnalysis.closest('fieldset');
        const preview=q(body,'.avatar-candidate-preview'),list=q(body,'.avatar-candidate-list');preview.open=true;preview.classList.add('gp-avatar-options');
        const stage=node('section','gp-avatar-stage'),deck=node('div','gp-avatar-deck'),caption=node('div','gp-avatar-caption'),nav=node('div','gp-avatar-nav');let index=0,items=[];
        const choose=i=>{if(!items.length)return;const at=(i+items.length)%items.length;items[at].row&&q(items[at].row,'input[type=radio]')?.click();paint(at);};
        const prev=button('上一张','ChevronLeft',()=>choose(index-1)),next=button('下一张','ChevronRight',()=>choose(index+1));nav.append(prev,next);
        for (const [control, name] of [[prev, 'chevron-left'], [next, 'chevron-right']]) {
            const svg = root.UvULucide?.[name];
            if (svg) q(control, '.gp-icon').innerHTML = svg;
        }
        caption.append(node('span'),node('span','gp-muted'));stage.append(deck,caption);body.prepend(stage);list.before(nav);
        function paint(i){if(!items.length)return;index=(i+items.length)%items.length;all(deck,'button').forEach((b,k)=>{const delta=k-index;b.style.setProperty('--offset',delta);b.style.zIndex=String(k===index?20:10-Math.abs(delta));b.style.opacity=Math.abs(delta)>2?'0':'1';b.style.pointerEvents=Math.abs(delta)>2?'none':'auto';b.tabIndex=Math.abs(delta)>2?-1:0;b.setAttribute('aria-pressed',String(k===index));});caption.firstChild.textContent=items[index].label;caption.lastChild.textContent=(index+1)+' / '+items.length;}
        function refresh(){const rows=all(list,'.avatar-candidate-row');items=rows.map(row=>({src:q(row,'img').src,label:q(row,'span').textContent.trim(),row}));if(!items.length)items=[{src:chat.avatar||'assets/home/default-avatar.jpg',label:'当前头像'}];deck.replaceChildren();items.forEach((item,i)=>{const b=node('button','gp-avatar-candidate');b.type='button';b.setAttribute('aria-label',item.label);b.append(portrait(item.src),node('span','',item.label));b.onclick=()=>choose(i);deck.append(b);});const selected=rows.findIndex(row=>q(row,'input[type=radio]').checked);paint(selected>=0?selected:Math.min(index,items.length-1));compact(list);}
        c.onCandidates(refresh);refresh();
        let start,swiped=false;deck.addEventListener('pointerdown',e=>{start=e.clientX;swiped=false;});deck.addEventListener('pointerup',e=>{if(start!==undefined&&Math.abs(e.clientX-start)>24){swiped=true;choose(index+(e.clientX<start?1:-1));}start=undefined;});deck.addEventListener('click',e=>{if(swiped){e.preventDefault();e.stopImmediatePropagation();swiped=false;}},true);deck.addEventListener('pointercancel',()=>start=undefined);
        deck.addEventListener('keydown', event => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            choose(index + (event.key === 'ArrowRight' ? 1 : -1));
            // A card leaving the fan is no longer visible or keyboard-reachable.
            q(deck, '[aria-pressed=true]')?.focus({ preventScroll: true });
        });
        const advanced=node('details','gp-disclosure');advanced.append(node('summary','','判断设置'));const nodes=[source,auth,fields.initiative.closest('label'),fields.cooldownHours.closest('label'),fields.every.closest('label'),fields.condition.closest('label'),preview];body.append(advanced);for(const n of nodes)advanced.append(n);
        const primaryLabels={enabled:'自主换头像',allowImageAnalysis:'识别画面',allowUserAvatarChange:'用户头像',allowCropUserAvatarForCharacter:'头像裁切',sharePersona:'提供人设',shareRecentChat:'提供近聊'};for(const [key,label]of Object.entries(primaryLabels)){const input=fields[key],wrap=input.closest('label');input.setAttribute('aria-label',wrap.textContent);[...wrap.childNodes].filter(n=>n.nodeType===3).forEach(n=>n.remove());wrap.append(node('span','',label));}
        const confirmRow=node('label','gp-switch-row'),confirm=node('input');confirm.type='checkbox';confirm.classList.add('gp-switch');confirm.setAttribute('aria-label','更换前需确认');confirm.checked=fields.changePolicy.value==='confirm';confirmRow.append(node('span','','更换前需确认'),confirm);
        confirm.onchange=()=>{fields.changePolicy.value=confirm.checked?'confirm':'automatic';fields.changePolicy.dispatchEvent(new Event('change',{bubbles:true}));};fields.changePolicy.addEventListener('change',()=>confirm.checked=fields.changePolicy.value==='confirm');advanced.prepend(fields.changePolicy.closest('label'));advanced.prepend(q(advanced,'summary'));
        stage.after(fields.enabled.closest('label'),confirmRow,fields.allowCropUserAvatarForCharacter.closest('label'));
        auth.classList.add('gp-avatar-permissions');
        const cache=q(body,'[data-clear-avatar-cache]');auth.append(cache);
        const foot = q(body, 'footer');
        if (foot) {
            // Keep every control in its original form. Only the fields scroll;
            // the action row must not cover a disclosure or intercept its tap.
            const scroll = node('div', 'gp-avatar-scroll');
            scroll.append(...Array.from(body.children).filter(el => el !== foot));
            body.prepend(scroll);
            foot.classList.add('gp-avatar-foot');
        }
        compact(panel);
    }
    function stickers(c) {
        const {dialog,body,picker,editor}=c,s=shell(dialog,body,'表情联想',{notes:[...all(body,'details'),q(body,'[data-provider]')],kind:'stickers'});
        const grid=node('div','gp-sticker-grid');q(body,'.sticker-semantic-filters').after(grid);
        const pane=node('section','gp-sticker-record');const record=q(body,'[data-record]');editor.before(pane);pane.append(picker.closest('label'),record,editor);pane.classList.add('gp-sticker-detail');
        function draw(){grid.replaceChildren();for(const [i,sticker]of c.choices().entries()){const b=node('button','gp-sticker');b.type='button';b.append(portrait(sticker.data),node('span','',sticker.name||'未命名表情'));b.onclick=()=>{picker.value=String(i);picker.dispatchEvent(new Event('change'));if(picker.value===String(i))s.open('表情语义',[pane]);};grid.append(b);}if(!grid.children.length)grid.append(node('p','gp-muted','暂无表情'));}
        c.onRefresh(draw);draw();compact(dialog);
    }
    function accounts(c) {
        const {body,overlay,help,helpButton}=c,panel=q(overlay,'.um-sheet-card');helpButton.remove();const footer=node('footer'),save=q(c.accountBox,'.um-account-form>button');if(save){save.classList.add('panel-primary');footer.append(save);panel.append(footer);}const s=shell(panel,body,'音乐账号',{notes:[help],footer,kind:'accounts'});
        c.accounts.classList.add('gp-music-accounts');c.accountBox.querySelector('h3')?.remove();c.accountBox.prepend(c.accounts);
        const service=q(c.accountBox,'.um-gateway-settings');if(service){service.open=true;service.classList.add('gp-flat-settings');const label=q(service,'label');q(label,'input')?.setAttribute('aria-label','音乐服务地址');label.firstChild.textContent='自定义 HTTPS 网关';}
        const library=q(c.accountBox,'.um-account-library');if(library)s.notes([library]);
        const notes=all(body,'.um-hosting-note');s.notes(notes);
        c.onAccounts(()=>{all(c.accounts,':scope > .um-account').forEach(card=>{card.classList.add('gp-account-card');card.classList.toggle('gp-account-connected',q(card,'small')?.textContent!=='未登录');card.prepend(icon('Radio'));const provider=q(card,'strong');if(provider)provider.classList.add('gp-provider');compact(card);for(const b of all(card,'button')){const label=b.getAttribute('aria-label')||b.textContent;glyph(b,/扫码|登录/.test(label)?'Qr':/退出/.test(label)?'X':'Music',label);}});});
        compact(panel);
    }
    function musicCharacter(c) {
        const {body,overlay,chat}=c,panel=q(overlay,'.um-sheet-card'),s=shell(panel,body,'角色音乐设置',{kind:'music-character'});
        const hero=banner(chat);hero.append(button('查看角色歌单','Music',c.playlist));body.prepend(hero);
        const labels=['使用近期聊天','使用音乐偏好','仅当前聊天'];all(body,'.um-check').slice(0,3).forEach((label,i)=>{const input=q(label,'input');input.setAttribute('aria-label',label.textContent);[...label.childNodes].filter(n=>n.nodeType===3||n.nodeType===1&&n.tagName==='SPAN').forEach(n=>n.remove());label.append(node('span','',labels[i]));});
        const allowed=q(body,'.um-character-manage');if(allowed){const details=node('details','gp-disclosure');allowed.before(details);details.append(node('summary','','管理曲目'),allowed);}
        const cooldown=q(body,'.um-character-cooldown input');if(cooldown){const row=cooldown.closest('label'),stepper=node('div','gp-stepper');row.append(stepper);const label=q(row,'span');if(label)label.textContent='邀请间隔 / 分';const adjust=delta=>{const value=Number(cooldown.value)||Number(cooldown.min);cooldown.value=String(Math.max(Number(cooldown.min),Math.min(Number(cooldown.max),value+delta)));cooldown.dispatchEvent(new Event('input',{bubbles:true}));};stepper.append(button('减少间隔','ChevronLeft',()=>adjust(-30)),cooldown,button('增加间隔','ChevronRight',()=>adjust(30)));}
        s.notes(all(body,'.um-muted'));compact(panel);
    }
    function extensions(c) {
        const {panel,body,head,help,helpButton,panels,bands,tabs:oldTabs,tablist,select,off,clear,saveSound}=c;helpButton.remove();const s=shell(panel,body,'音乐扩展',{notes:[help],kind:'music-extensions'});
        const order=[1,0,2,3],names=['声音','离线','自建库','跨设备'];tablist.classList.add('gp-tabs');order.forEach((index,k)=>{const b=oldTabs[index];b.textContent=names[k];tablist.append(b);b.addEventListener('keydown',e=>{const to={ArrowRight:(k+1)%4,ArrowLeft:(k+3)%4,Home:0,End:3}[e.key];if(to!==undefined){e.preventDefault();e.stopImmediatePropagation();select(order[to]);oldTabs[order[to]].focus();}},true);});select(1);
        const sound=panels[1],surface=node('section','gp-eq-surface'),eq=node('div','gp-eq-bands');surface.append(node('h3','','均衡器'),eq);sound.prepend(surface);
        bands.forEach((input,i)=>{const label=input.closest('label'),band=node('div','gp-eq-band'),value=node('b'),track=node('div','gp-eq-track'),fill=node('i'),hz=[60,230,910,3600,14000][i];value.textContent=input.value;track.append(fill,input);band.append(value,track,node('span','',hz>=1000?(hz/1000)+'k':String(hz)));eq.append(band);label.remove();input.setAttribute('aria-label',hz+' Hz 均衡增益');const paint=()=>{value.textContent=input.value;fill.style.height=((Number(input.value)+12)/24*100)+'%';};input.addEventListener('input',paint);paint();});
        const reset=node('button','','归零');reset.type='button';reset.onclick=()=>bands.forEach(input=>{input.value=0;input.dispatchEvent(new Event('input'));});const tools=node('div','gp-row');tools.append(reset,saveSound);surface.append(tools);
        const first=q(off,'label:has(input[type=checkbox])');if(first){
            const row=node('div','gp-cache-row'),input=q(first,'input'),label=node('label');
            input.id='gp-offline-cache-enabled';label.htmlFor=input.id;
            label.append(...[...first.childNodes].filter(n=>n!==input));first.replaceWith(row);row.append(label,clear,input);
        }
        compact(panel);
        // Save buttons paired with the preceding field; controls remain in their original form.
        for(const pane of panels)for(const b of all(pane,':scope > button.gp-icon-button')){const prior=b.previousElementSibling;if(prior?.tagName==='LABEL'&&q(prior,'input:not([type=checkbox])')){prior.classList.add('gp-input-action');prior.append(b);}}
    }
    function mcp(c) {
        const {panel,body,serviceArea,serviceDetailArea,toolsArea,roleArea,permissionArea,plannerArea,logsArea,configRow,tutorial,forChat}=c;
        const s=shell(panel,body,'MCP 服务',{notes:[tutorial],kind:'mcp'});
        const global=q(body,':scope > label'),recent=node('div','gp-mcp-recent'),recentCopy=node('div');
        if(global){const label=q(global,'span');if(label){q(global,'input').setAttribute('aria-label',label.textContent);label.textContent='启用 MCP 服务';}}
        const roles=()=>s.open('角色与调用设置',[roleArea]);
        const roleRoutes=node('nav','gp-mcp-routes');roleArea.append(roleRoutes);
        for(const [label,content]of [['判断接口',[plannerArea]],['权限总览',[permissionArea]],['配置管理',[configRow]]]){
            const b=node('button','gp-route',label);b.type='button';b.onclick=()=>s.open(label,content);roleRoutes.append(b);
        }
        const logs=()=>{logsArea.open=true;s.open('最近调用',[logsArea]);};
        recentCopy.append(node('strong','','最近调用'),node('span','gp-muted'));
        recent.append(recentCopy,button('查看调用','Layers',logs));body.append(recent);
        const roleEntry=button('角色授权','Settings',roles);s.notes([roleEntry]);
        roleArea.hidden=permissionArea.hidden=plannerArea.hidden=logsArea.hidden=configRow.hidden=true;
        plannerArea.open=true;
        serviceDetailArea.hidden=toolsArea.hidden=true;
        panel.monoNavigate=view=>{
            if(view==='service')s.open('服务详情',[serviceDetailArea]);
            else if(view==='tools')s.open('工具授权',[toolsArea]);
            else if(view==='roles')roles();
            else s.back();
        };
        c.onRender(()=>{
            const summary=q(serviceArea,'.mcp-workspace-summary');
            if(summary){
                q(summary,'small').hidden=true;
                body.prepend(summary);summary.after(global,serviceArea);
                summary.setAttribute('role','button');summary.tabIndex=0;summary.setAttribute('aria-label','角色与调用设置');summary.title='角色与调用设置';
                summary.onclick=roles;summary.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();roles();}};
                const text=q(summary,'strong');text.textContent=text.textContent.replace(' 项服务',' 项服务').replace(' 个已发现工具',' 个工具');
                all(body,':scope > .mcp-workspace-summary').filter(n=>n!==summary).forEach(n=>n.remove());
            }
            const heading=q(serviceArea,'.mcp-service-list-heading > strong');if(heading)heading.textContent='已配置服务';
            const add=q(serviceArea,'.mcp-service-list-tools > button');
            if(add){all(s.footer,':scope > .gp-mcp-add').forEach(n=>n.remove());glyph(add,'Add','添加 MCP 服务');add.classList.add('gp-mcp-add','panel-primary');s.footer.append(add);}
            for(const b of all(serviceArea,'.mcp-service-view-toggle button')){b.textContent=b.getAttribute('aria-label').includes('网格')?'网格':'列表';}
            for(const entry of all(serviceArea,'.mcp-service-item')){
                if(!q(entry,':scope > .gp-icon'))entry.prepend(icon('Folder'));
                const state=q(entry,'.mcp-service-state'),meta=q(entry,'.mcp-service-copy small');
                if(state&&meta){meta.append(document.createTextNode(' · '),state);}
                entry.append(icon('ChevronRight'));
            }
            const rows=root.MCPServices.logs().slice(-2);
            recentCopy.lastChild.textContent=rows.map(row=>(row.toolName||'工具判断')+' · '+row.status).join('　')||'暂无调用';
            compact(panel);
        });
        if(forChat)roles();
        compact(panel);
    }
    function resource(c) {
        const {panel,body,help,refresh,inspect}=c,content=node('div');body.before(content);content.append(body);const s=shell(panel,content,'资源健康',{notes:[help],kind:'resource'});
        const summary=node('section','gp-resource-summary'),total=node('b'),summaryRow=node('div','gp-row');summaryRow.append(node('strong','','全部资源'),total);summary.append(summaryRow);content.prepend(summary);
        const stats=node('section','gp-resource-stats');for(const label of ['已检查','加载失败']){const item=node('div');item.append(node('strong','',label),node('b','','0'));stats.append(item);}summary.after(stats);
        const issues=node('section','gp-resource-issues'),heading=node('div','gp-section-head');heading.append(node('h3','','异常资源'),refresh);stats.after(heading,issues);body.hidden=true;
        summary.tabIndex=0;summary.setAttribute('role','button');summary.setAttribute('aria-label','查看全部资源');summary.onclick=()=>s.open('全部资源',[body]);summary.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();summary.click();}};
        const paint=()=>{
            const rows=inspect(),failed=rows.map((row,index)=>({...row,index})).filter(i=>/未成功加载|加载失败|尚未取得/.test(i.state));
            total.textContent=rows.length+' 项';stats.children[0].lastChild.textContent=String(rows.length);stats.children[1].lastChild.textContent=String(failed.length);issues.replaceChildren();
            for(const row of failed){const b=node('button','gp-resource-item');b.type='button';const copy=node('span');copy.append(node('strong','',row.type),node('span','gp-muted',row.resource));b.append(icon('HelpCircle'),copy,icon('ChevronRight'));b.onclick=()=>s.open('资源详情',[body.children[row.index]]);issues.append(b);}
            if(!failed.length)issues.append(node('p','gp-muted','暂无加载失败'));
        };paint();glyph(refresh,'Refresh','重新检查');const original=refresh.onclick;refresh.onclick=()=>{original();paint();compact(panel);};
        compact(panel);return s;
    }
    root.UvUGeminiPanels=Object.freeze({shell,compact,icon,glyph,portrait,banner,memo,memoRows,documents,social,avatar,stickers,accounts,musicCharacter,extensions,mcp,resource});
})(window);
