// Optional lyric editing panel; all text is rendered with textContent, never HTML.
(function(root){
    'use strict';
    let active;
    const el=(tag,value,cls='')=>{const n=document.createElement(tag);if(value!==undefined)n.textContent=value;n.className=cls;return n;};
    function close(){active?.();active=null;}
    function open(track){
        close();const M=root.UvUMusic,L=root.UvUMusicLyrics;if(!M||!L)throw Error('歌词工具暂不可用');
        const previous=document.activeElement,controller=new AbortController(),overlay=el('div',undefined,'uvu-music-sheet um-lyrics-tools'),card=el('div',undefined,'um-sheet-card'),head=el('header',undefined,'um-sheet-head'),body=el('div',undefined,'um-sheet-body');
        let alive=true,result={lyric:'',translation:''},resolvedKey=track.resolvedKey||M.key(track),revision=0,offsetRevision=0,fileRead=0,ready;
        overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-label','歌词校准与来源');overlay.style.zIndex='12000';
        try{if(localStorage.getItem('uvu-music-appearance')==='dark')overlay.classList.add('um-dark');}catch(_){}
        Object.assign(card.style,{width:'min(680px,100%)',maxHeight:'90dvh',display:'flex',flexDirection:'column',overflow:'hidden'});Object.assign(body.style,{overflowY:'auto',minHeight:'0'});card.tabIndex=-1;
        const status=el('p','正在读取歌词…','um-muted');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
        function notify(){root.dispatchEvent(new CustomEvent('uvu-music-lyrics-changed',{detail:{trackKey:M.key(track)}}));}
        function button(label,action){const b=el('button',label,'um-button');b.type='button';b.onclick=async()=>{if(b.disabled)return;b.disabled=true;try{await action();}catch(e){if(alive&&e.name!=='AbortError')status.textContent=e.message||String(e);}finally{if(alive)b.disabled=false;}};return b;}
        const finish=()=>{if(!alive)return;alive=false;controller.abort();overlay.remove();document.removeEventListener('keydown',keys);if(previous?.isConnected)previous.focus();if(active===finish)active=null;};active=finish;
        function keys(event){if(!alive)return;if(event.key==='Escape'){event.preventDefault();event.stopPropagation();finish();return;}if(event.key==='Tab'){const focusable=[...card.querySelectorAll('button:not(:disabled),input:not(:disabled),select,textarea')].filter(n=>n.getClientRects().length),first=focusable[0],last=focusable.at(-1);if(!first){event.preventDefault();card.focus();}else if(event.shiftKey&&(document.activeElement===first||document.activeElement===card)){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}}}
        document.addEventListener('keydown',keys);overlay.onclick=e=>{if(e.target===overlay)finish();};head.append(el('h2','歌词校准与来源'),button('关闭',finish));card.append(head,body);overlay.append(card);document.body.append(overlay);card.focus();
        body.append(el('p',track.title+' · '+(track.artists||[]).join(' / ')),status);
        const prefsBox=el('div');Object.assign(prefsBox.style,{display:'grid',gap:'10px',margin:'16px 0'});body.append(prefsBox);
        for(const[name,label]of [['offsetEnabled','使用每首歌的时间校准'],['bilingual','原文和翻译同时显示'],['wordTiming','启用逐字歌词（TTML / YRC / 增强LRC）'],['clickSeek','允许点句跳转'],['lrclib','原来源无歌词时尝试LRCLIB']]){
            const row=el('label'),check=el('input');check.type='checkbox';check.checked=L.preferences()[name];check.setAttribute('aria-label',label);row.append(check,document.createTextNode(' '+label));prefsBox.append(row);check.onchange=async()=>{const wanted=check.checked;check.disabled=true;try{await L.setPreferences({[name]:wanted});if(alive){notify();refreshPreview();status.textContent='歌词选项已保存';}}catch(e){if(alive){check.checked=!wanted;status.textContent=e.message;}}finally{if(alive)check.disabled=false;}};
        }
        const offsetRow=el('div');Object.assign(offsetRow.style,{display:'flex',gap:'8px',flexWrap:'wrap',alignItems:'center',margin:'16px 0'});const offsetLabel=el('label','时间校准（毫秒）'),offset=el('input');offset.type='number';offset.min='-60000';offset.max='60000';offset.step='100';offset.value='0';offset.style.width='110px';offset.setAttribute('aria-label','当前播放版本的歌词偏移毫秒');offsetLabel.append(offset);offsetRow.append(offsetLabel);
        offset.oninput=()=>{offsetRevision++;};
        async function saveOffset(value){
            const start = offsetRevision;
            await ready;
            if(!alive)return;
            await L.setOffset(track,value,resolvedKey);
            if(alive){if(start===offsetRevision)offset.value=String(L.preferences().entries[L.versionKey(track,resolvedKey)]?.offsetMs||0);const toggle=prefsBox.querySelector('input');if(toggle)toggle.checked=true;notify();refreshPreview();status.textContent='已保存当前歌曲和播放版本的校准；正数延后，负数提前';}}
        offsetRow.append(button('提前0.2秒',async()=>{await ready;if(alive)await saveOffset((Number(offset.value)||0)-200);}),button('延后0.2秒',async()=>{await ready;if(alive)await saveOffset((Number(offset.value)||0)+200);}),button('保存偏移',()=>saveOffset(offset.value)),button('重置偏移',()=>saveOffset(0)));
        for (const ms of [-500,-50,50,500]) offsetRow.append(button((ms>0?'+':'')+ms+' ms',async()=>{
            await ready;
            if(!alive)return;
            offset.value=String(Math.max(-60000,Math.min(60000,(Number(offset.value)||0)+ms)));
            offsetRevision++;
            await saveOffset(offset.value);
        }));
        body.append(offsetRow);
        const editorLabel=el('label','歌词原文'),editor=el('textarea');editor.rows=7;editor.maxLength=100000;editor.setAttribute('aria-label','歌词原文编辑');editorLabel.append(editor);const transLabel=el('label','翻译（带时间标签可自动对齐）'),translation=el('textarea');translation.rows=3;translation.maxLength=100000;translation.setAttribute('aria-label','歌词翻译编辑');transLabel.append(translation);body.append(editorLabel,transLabel);
        editor.oninput=translation.oninput=()=>{revision++;refreshPreview();};
        const imports=el('div');Object.assign(imports.style,{display:'flex',gap:'8px',flexWrap:'wrap',alignItems:'center',margin:'12px 0'});const fileLabel=el('label','读取本地歌词 '),file=el('input');file.type='file';file.accept='.lrc,.txt,.ttml,.yrc,text/plain,application/ttml+xml';file.setAttribute('aria-label','选择本地歌词文件');fileLabel.append(file);const encoding=el('select');encoding.setAttribute('aria-label','本地歌词文字编码');for(const[value,label]of [['','自动识别UTF-8或UTF-16'],['utf-8','UTF-8'],['utf-16le','UTF-16 LE'],['utf-16be','UTF-16 BE'],['gb18030','GB18030']]){const o=el('option',label);o.value=value;encoding.append(o);}imports.append(fileLabel,encoding);body.append(imports);
        file.onchange = async () => {
            const selected = file.files?.[0];
            if (!selected) return;
            file.value = '';
            const request = ++fileRead, start = revision;
            const isCurrent = () => alive && request === fileRead && start === revision;
            try {
                const value = await L.readLocal(selected, { encoding: encoding.value || undefined, signal: controller.signal });
                if (!isCurrent()) return;
                editor.value = value.lyric;
                translation.value = '';
                revision++;
                refreshPreview();
                status.textContent = value.source + '已读入预览，点击“绑定当前歌词”后保存';
            } catch (error) {
                if (isCurrent() && error.name !== 'AbortError') status.textContent = error.message;
            }
        };
        const actions=el('div');Object.assign(actions.style,{display:'flex',gap:'8px',flexWrap:'wrap',margin:'12px 0'});
        actions.append(button('绑定当前歌词',async()=>{await ready;if(!alive)return;await L.bind(track,{lyric:editor.value,translation:translation.value,source:'本地修订'},resolvedKey);if(alive){notify();status.textContent='当前歌词已绑定到这首歌的当前播放版本';}}),button('解除绑定并删除本地歌词',async()=>{await ready;if(!alive)return;await L.unbind(track,resolvedKey);if(alive){notify();revision=0;await load();status.textContent='已删除这首歌当前版本的本地歌词，恢复原来源';}}),button('导出当前歌词',()=>{const type=/<(?:\w+:)?tt(?:\s|>)/i.test(editor.value)?'ttml':/^\[\d+,\d+\]/m.test(editor.value)?'yrc':'lrc',url=URL.createObjectURL(new Blob([editor.value],{type:'text/plain;charset=utf-8'})),a=el('a');a.href=url;a.download=(track.title||'歌词').replace(/[<>:"/\\|?*]/g,'_')+'.'+type;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);status.textContent='已导出编辑框里的歌词原文';}));body.append(actions);
        const searchTitle=el('h3','手选歌词来源'),queryFields=el('div');Object.assign(queryFields.style,{display:'grid',gap:'8px'});const fields={};for(const[name,label,value]of [['title','查询歌名',track.title],['artist','查询歌手',(track.artists||[]).join(' ')],['album','查询专辑',track.album],['duration','查询时长（秒）',track.duration]]){const row=el('label',label),input=el('input');input.value=String(value||'');input.setAttribute('aria-label',label);input.type=name==='duration'?'number':'text';if(name==='duration'){input.min='0';input.max='86400';}fields[name]=input;row.append(input);queryFields.append(row);}
        const candidates=el('div');body.append(searchTitle,queryFields,button('搜索LRCLIB候选',async()=>{status.textContent='正在向LRCLIB查询歌名、歌手和专辑，请核对候选时长…';const rows=await L.search({...track,title:fields.title.value,artists:[fields.artist.value],album:fields.album.value,duration:Number(fields.duration.value)||0},controller.signal);if(!alive)return;renderCandidates(rows);status.textContent=rows.length?'请选择与当前录音版本一致的歌词':'没有找到歌词，可导入本地文件或手动填写';}),candidates);
        const preview=el('div',undefined,'um-lyrics');Object.assign(preview.style,{textAlign:'center',fontSize:'14px',whiteSpace:'pre-wrap',margin:'20px 0'});preview.setAttribute('aria-label','歌词预览');body.append(el('h3','预览'),preview);
        function refreshPreview(){if(!alive)return;const prefs=L.preferences(),lines=L.timeline(track,{...result,lyric:editor.value,translation:translation.value,resolvedKey,lyricKey:L.versionKey(track,resolvedKey),lyricOptions:prefs});preview.replaceChildren();for(const row of lines.slice(0,80)){const line=el('div',row.text,'um-lyrics-line');line.style.fontSize='14px';if(row.translation)line.append(el('div',row.translation));if(prefs.wordTiming&&row.words?.length)line.title='逐字时间：'+row.words.slice(0,30).map(w=>w.text+' '+w.time.toFixed(2)+'秒').join(' / ');preview.append(line);}if(lines.length>80)preview.append(el('small','预览前80行，播放器使用完整歌词'));}
        function renderCandidates(rows){candidates.replaceChildren();for(const row of rows){const box=el('section');box.style.margin='14px 0';box.append(el('strong',row.title+' · '+row.artist),el('p',[row.album,row.duration?row.duration+'秒':'时长未知',row.instrumental?'纯音乐':''].filter(Boolean).join(' · ')),el('p',L.format(row.lyric).slice(0,180)),button('绑定此候选 · '+row.title,async()=>{await ready;if(!alive)return;await L.bind(track,{lyric:row.lyric,translation:'',source:'LRCLIB · '+row.id},resolvedKey);if(alive){editor.value=row.lyric;translation.value='';revision++;refreshPreview();notify();status.textContent='已绑定手选的LRCLIB歌词';}}));candidates.append(box);}}
        async function load(){const start=revision,offsetStart=offsetRevision;try{const value=await M.lyrics(track,controller.signal);if(!alive)return;result=value;resolvedKey=value.resolvedKey||track.resolvedKey||M.key(track);if(offsetStart===offsetRevision)offset.value=String(L.preferences().entries[L.versionKey(track,resolvedKey)]?.offsetMs||0);if(start===revision){editor.value=value.lyric||'';translation.value=value.translation||'';}renderCandidates(value.candidates||[]);refreshPreview();status.textContent=(value.instrumental?'这首歌标记为纯音乐。':'')+'歌词来源：'+(value.source||'原歌曲来源')+(value.supplementError?'；'+value.supplementError:'');}catch(e){if(alive&&e.name!=='AbortError')status.textContent='原来源读取失败：'+e.message+'；仍可导入或手动绑定歌词';}}
        ready=load();return{close:finish,element:overlay};
    }
    root.UvUMusicLyricsUI={open,close};
})(typeof window!=='undefined'?window:globalThis);
