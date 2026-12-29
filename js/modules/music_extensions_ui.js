(function(root){
    'use strict';
    let closeCurrent;
    const element=(tag,text,cls='')=>{const n=document.createElement(tag);n.className=cls;if(text!==undefined)n.textContent=text;return n;};
    function open(){
        closeCurrent?.();const E=root.UvUMusicExtensions,M=root.UvUMusic;if(!E||!M)return;
        const previous=document.activeElement,overlay=element('div',undefined,'uvu-music-sheet um-settings-sheet um-extension-sheet'),card=element('div',undefined,'um-sheet-card'),head=element('header',undefined,'um-sheet-head'),body=element('div',undefined,'um-sheet-body');
        overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-label','音乐扩展');card.tabIndex=-1;
        try{overlay.classList.toggle('um-dark',localStorage.getItem('uvu-music-appearance')==='dark');}catch(_){}
        if(!document.getElementById('uvu-music-extension-style')){const style=element('style');style.id='uvu-music-extension-style';style.textContent='.um-extension-sheet .um-settings-tabs{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}.um-extension-sheet .um-settings-tabs button{box-sizing:border-box;padding:6px 3px;min-width:0;min-height:32px;width:auto;border-radius:9px;font-size:12px;white-space:nowrap}.um-extension-sheet .um-settings-pane>.um-button{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;width:calc(50% - 8px);min-width:0;max-width:100%;min-height:32px;margin:0 8px 8px 0;padding:4px 8px;border-radius:9px;font-size:12px;line-height:1.4;vertical-align:middle}.um-extension-sheet input[type=file]{box-sizing:border-box;min-height:32px;padding:3px 6px;font-size:12px}.um-extension-sheet input[type=file]::file-selector-button{min-height:26px;margin-right:8px;padding:3px 8px;border:0;border-radius:7px;background:var(--um-control);color:inherit;font:inherit}';document.head.append(style);}
        let alive=true,client=null,roomInfo=null,latestState=null,follow=false,unsubscribe=null,publishAt=0,applying=false,lastRevision=-1,lastKey='',sharedRevision=0,base={version:1,playlists:[]},preview=null;
        const drift=E.sync.driftControl(seconds=>M.player.seek(seconds));
        let precision=false, generation=0;
        const background=()=>{if(document.hidden)drift.reset();};
        document.addEventListener('visibilitychange',background);
        const jobs=new Set(),statuses=[];let activeIndex=0;
        const report=(v,index=activeIndex)=>{if(!alive||!statuses[index])return;const text=String(v?.message||v);statuses[index].textContent=text.replace('请先开启此扩展：sync','请先开启跨设备同步');};
        function button(label,action,cls=''){const b=element('button',label,'um-button '+cls);b.type='button';b.onclick=async()=>{if(b.disabled)return;try{const pending=action();if(pending&&typeof pending.then==='function'){b.disabled=true;await pending;}}catch(e){if(e.name!=='AbortError')report(e,panels.findIndex(p=>p.contains(b)));}finally{b.disabled=false;}};return b;}
        function field(parent,label,type='text',value='',placeholder=''){const wrap=element('label',label),input=element('input');input.type=type;input.value=value;input.placeholder=placeholder;input.setAttribute('aria-label',label);wrap.append(input);parent.append(wrap);return input;}
        function check(parent,label,checked,action){const wrap=element('label',undefined,'um-check'),input=element('input');input.type='checkbox';input.checked=checked;wrap.append(input,document.createTextNode(label));input.onchange=()=>{try{action(input.checked);}catch(e){input.checked=!input.checked;report(e,panels.indexOf(parent));}};parent.append(wrap);return input;}
        const panels=[],tabs=[],tablist=element('div',undefined,'um-settings-tabs');tablist.setAttribute('role','tablist');tablist.setAttribute('aria-label','音乐扩展分类');
        function select(index){activeIndex=index;panels.forEach((p,i)=>p.hidden=i!==index);tabs.forEach((b,i)=>{b.setAttribute('aria-selected',String(i===index));b.tabIndex=i===index?0:-1;});}
        for(const [index,name]of ['离线音频','声音','自建音乐库','跨设备'].entries()){const pane=element('section',undefined,'um-settings-pane um-account-form'),tab=button(name,()=>select(index));tab.setAttribute('role','tab');tab.id='um-ext-tab-'+index;pane.setAttribute('role','tabpanel');pane.setAttribute('aria-labelledby',tab.id);tab.addEventListener('keydown',e=>{const to={ArrowRight:(index+1)%4,ArrowLeft:(index+3)%4,Home:0,End:3}[e.key];if(to!==undefined){e.preventDefault();select(to);tabs[to].focus();}});const message=element('p','','um-muted');message.setAttribute('role','status');message.setAttribute('aria-live','polite');statuses.push(message);pane.append(message);panels.push(pane);tabs.push(tab);tablist.append(tab);}
        const close=()=>{if(!alive)return;alive=false;generation++;drift.reset();document.removeEventListener("visibilitychange",background);for(const c of jobs)c.abort();stopOfflineTracking?.();unsubscribe?.();client?.stop();if(client)void client.leave().catch(()=>{});overlay.remove();closeCurrent=null;if(previous?.isConnected)previous.focus();};closeCurrent=close;
        const help=element('aside',undefined,'um-extension-help'),helpButton=button('',()=>showHelp(help.hidden),'um-extension-help-button');help.id='um-extension-help';help.setAttribute('aria-label','扩展使用说明');help.tabIndex=0;helpButton.append(element('span','?','um-extension-help-glyph'));helpButton.title='扩展使用说明';helpButton.setAttribute('aria-label','扩展使用说明');helpButton.setAttribute('aria-controls',help.id);helpButton.setAttribute('aria-expanded','false');help.hidden=true;
        function showHelp(visible){help.hidden=!visible;helpButton.setAttribute('aria-expanded',String(visible));}
        for(const note of ['离线音频：只保存自己的本地或已授权音频。网络来源须允许完整跨域下载。会员在线播放权限不自动等于离线下载权限。授权确认只针对本次手动保存。','声音：下一次载入歌曲时生效。不允许跨域读取的来源继续使用原播放器。ReplayGain 只按歌曲已有的增益标签补偿，缺标签不补偿。此功能淡出后切曲，不承诺无缝衔接。','自建音乐库：凭据保存在当前标签页的会话空间，不进入音乐库和导出文件。自建服务器需允许当前网站跨域访问，缺歌词和封面时会使用空白文字或占位图。','跨设备：需要单独运行 services/music-sync/server.cjs 服务，默认地址 http://127.0.0.1:3211。只传歌曲标识、播放控制和明确同步的歌单。双方分别使用自己的合法音源。房间只有两人，房主控制播放，关闭此面板会离开房间。','歌单同步：先读取远端差异，再确认保留本机、采用远端或合并双方。删除和编辑冲突必须选择。另一台设备修改后要重新读取，不能覆盖旧版本。下载和导入快照支持离线传递。'])help.append(element('p',note,'um-muted'));
        head.append(element('h2','音乐扩展'),helpButton,button('关闭',close));card.append(head,tablist,body,help);body.append(...panels);overlay.append(card);
        overlay.onclick=e=>{if(e.target===overlay)close();else if(!help.hidden&&!help.contains(e.target)&&!helpButton.contains(e.target))showHelp(false);};overlay.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();if(!help.hidden){showHelp(false);helpButton.focus();}else close();}if(e.key==='Tab'){const controls=[...card.querySelectorAll('button:not(:disabled),input:not(:disabled),select,textarea,[tabindex="0"]')].filter(n=>n.getClientRects().length);const first=controls[0],last=controls.at(-1);if(e.shiftKey&&(document.activeElement===first||document.activeElement===card)){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}}});
        async function job(fn){const controller=new AbortController();jobs.add(controller);try{return await fn(controller.signal,controller);}finally{jobs.delete(controller);}}
        const reportOffline=v=>report(v,0);
        const off=panels[0];check(off,'开启授权音频缓存',E.settings().offline,v=>{E.configure({offline:v});reportOffline(v?'已开启，仅手动保存已授权歌曲':'缓存已关闭，正在下载的任务已取消');});
        const capacity=field(off,'音频缓存上限（MB）','number',E.settings().maxCacheMB);capacity.min='1';capacity.max='2048';off.append(button('保存容量',()=>{E.configure({maxCacheMB:Number(capacity.value)});capacity.value=E.settings().maxCacheMB;reportOffline('已保存容量上限');}));
        let authorizedRecording = '';
        const recordingSignature = track => track ? JSON.stringify([M.key(track), track.resolvedKey || '', track.version || '']) : '';
        const authorized = check(off, '我确认有权离线保存这首音频', false, checked => {
            authorizedRecording = checked ? recordingSignature(M.player.snapshot().track) : '';
            if (checked && !authorizedRecording) throw Error('请先选择一首歌');
        });
        const stopOfflineTracking = M.player.subscribe(({ track }) => {
            if (authorizedRecording && authorizedRecording !== recordingSignature(track)) {
                authorizedRecording = '';
                authorized.checked = false;
            }
        });
        const cacheList = element('div'), cacheStatus = element('p', '', 'um-muted');
        async function refreshCache() {
            try {
                const rows = await E.offline.list();
                if (!alive) return;
                cacheList.replaceChildren();
                cacheStatus.textContent = '已用 ' + (rows.reduce((bytes, row) => bytes + row.size, 0) / 1048576).toFixed(2) + ' MB / ' + E.settings().maxCacheMB + ' MB';
                for (const row of rows) {
                    const line = element('div', undefined, 'um-track');
                    const kind = { full: '全曲', preview: '试听', unknown: '版本未标明' }[row.availability];
                    line.append(element('span', [row.title || '音频', kind, (row.size / 1048576).toFixed(2) + ' MB'].join(' · ')),
                        button('删除', async () => { await E.offline.remove(row.key); await refreshCache(); }));
                    cacheList.append(line);
                }
                if (!rows.length) cacheList.append(element('p', '尚未保存音频', 'um-muted'));
            } catch (error) { reportOffline(error); }
        }
        off.append(button('保存当前歌曲', async () => {
            const track = M.player.snapshot().track;
            const signature = recordingSignature(track);
            const confirmed = authorized.checked && signature === authorizedRecording;
            authorized.checked = false;
            authorizedRecording = '';
            if (!track) throw Error('请先选择一首歌');
            if (!confirmed) throw Error('请先确认当前音频的离线保存权限');
            const saved = await job(async signal => {
                reportOffline('正在读取并保存音频…');
                const source = await M.resolveSource(track, signal);
                if (signature !== recordingSignature(M.player.snapshot().track) ||
                    (track.resolvedKey && track.resolvedKey !== 'unknown-offline' && source.resolvedKey && track.resolvedKey !== source.resolvedKey)) {
                    throw Error('当前录音已切换，请重新确认离线保存权限');
                }
                return E.offline.cache(track, { ...source, authorized: true, signal, onProgress(progress) {
                    reportOffline('已下载 ' + (progress.loaded / 1048576).toFixed(2) + ' MB' +
                        (progress.total ? ' / ' + (progress.total / 1048576).toFixed(2) + ' MB' : ''));
                } });
            });
            await refreshCache();
            reportOffline({ full: '完整音频已保存，可离线播放和拖动进度', preview: '试听音频已保存，可离线播放', unknown: '音频已保存，来源未标明是否为全曲' }[saved.availability]);
        }), button('取消下载', () => {
            for (const controller of jobs) controller.abort();
            reportOffline('已取消当前任务');
        }), cacheStatus, cacheList, button('查看缓存', refreshCache), button('清空音频缓存', async () => {
            for (const controller of jobs) controller.abort();
            await E.offline.clear();
            await refreshCache();
            reportOffline('音频缓存已清空');
        }));
        const reportSound=v=>report(v,1);
        const sound=panels[1];
        for(const [key,label]of [['eq','开启均衡器'],['replayGain','使用歌曲自带的 ReplayGain 音量标签'],['fade','开启淡入淡出']])check(sound,label,E.settings()[key],v=>{E.configure({[key]:v});reportSound('已保存，下次载入歌曲生效');});
        const bands=[];for(const [i,hz]of [60,230,910,3600,14000].entries()){const input=field(sound,hz+' Hz（-12 至 +12 dB）','range',E.settings().bands[i]);input.min='-12';input.max='12';input.step='1';bands.push(input);}
        const fadeMs=field(sound,'淡入淡出时长（毫秒）','number',E.settings().fadeMs);fadeMs.min='50';fadeMs.max='5000';const saveSound=button('保存声音设置',()=>{E.configure({bands:bands.map(v=>Number(v.value)),fadeMs:Number(fadeMs.value)});reportSound('已保存声音设置');});sound.append(saveSound);
        const reportLibrary=v=>report(v,2);
        const nav=panels[2];check(nav,'开启自己的 Navidrome / OpenSubsonic 音乐库',E.settings().navidrome,v=>{E.configure({navidrome:v});reportLibrary(v?'已开启，请连接自己的服务器':'自建库已关闭，正在读取的任务已取消');});
        const nc=E.navidrome.settings(),navURL=field(nav,'自建音乐库地址','url',nc.endpoint||'','https://music.example.com'),username=field(nav,'音乐库用户名','text',nc.username||''),password=field(nav,'音乐库密码','password');password.autocomplete='current-password';const apiKey=field(nav,'服务器提供的 API Key','password');apiKey.parentElement.hidden=true;apiKey.autocomplete='off';nav.append(button('检查连接方式',async()=>{const d=await job(s=>E.navidrome.discover(navURL.value,s));apiKey.parentElement.hidden=!d.extensions.some(e=>e.name==='apiKeyAuthentication');reportLibrary(d.extensions.some(e=>e.name==='formPost')?'服务器支持表单 POST，可继续连接':'服务器未声明 formPost，需要先升级服务');}));
        nav.append(button('连接并检查能力',async()=>{await E.navidrome.configure({endpoint:navURL.value,username:username.value,password:password.value,...(apiKey.value?{apiKey:apiKey.value}:{})});password.value='';apiKey.value='';const r=await job(s=>E.navidrome.capabilities(s));reportLibrary(`已连接，接口版本 ${r.version}，扩展 ${r.extensions.length} 项`);}),button('断开并清除凭据',()=>{E.navidrome.disconnect();password.value='';reportLibrary('已清除当前标签页的自建库凭据');}));
        const query=field(nav,'搜索自己的歌曲','search'),navResults=element('div'),lyrics=element('pre','','um-muted');lyrics.style.whiteSpace='pre-wrap';let offset=0;
        function tracks(parent,values){for(const track of values){const row=element('div',undefined,'um-track'),info=element('span',undefined,'um-track-info');info.append(element('strong',track.title),element('small',track.artists.join(' / ')||'未知歌手'));row.append(info,button('播放',()=>M.player.play(track,values)),button('歌词',async()=>{const r=await job(s=>E.navidrome.lyrics(track,s));lyrics.textContent=r.text||'暂无歌词';}),button('喜欢',()=>M.toggleFavorite(track)));parent.append(row);}}
        async function search(more){if(!more){offset=0;navResults.replaceChildren();}const r=await job(s=>E.navidrome.search(query.value,{offset,count:30,signal:s}));if(!alive)return;tracks(navResults,r.tracks);offset=r.nextOffset;moreBtn.hidden=!r.hasMore;reportLibrary(r.tracks.length?'已读取歌曲':'没有找到歌曲');}
        const moreBtn=button('读取下一页',()=>search(true));moreBtn.hidden=true;nav.append(button('搜索音乐库',()=>search(false)),navResults,moreBtn,lyrics,button('读取服务器歌单',async()=>{const rows=await job(s=>E.navidrome.playlists(s));if(!alive)return;navResults.replaceChildren();for(const p of rows)navResults.append(button(p.name+' · '+p.trackCount+' 首',async()=>{const draft=await job(s=>E.navidrome.playlist(p.id,s));if(!alive)return;navResults.replaceChildren();navResults.append(element('h3',draft.name),button('保存此歌单到本机',async()=>{await M.mutateLibrary(lib=>{if(lib.playlists.length>=100)throw Error('歌单已达上限');lib.playlists.push({id:'nav_'+root.crypto.randomUUID().replace(/-/g,''),name:draft.name,tracks:draft.tracks});return lib;});reportLibrary('歌单已保存到本机，凭据未写入');}));tracks(navResults,draft.tracks);}));reportLibrary(rows.length?'请选择一个歌单':'服务器没有可读歌单');}));
        const reportSync=v=>report(v,3);
        const sync=panels[3];check(sync,'开启跨设备与真人一起听',E.settings().sync,v=>{E.configure({sync:v});if(!v){generation++;drift.reset();follow=precision=false;followBox.checked=precisionBox.checked=publishBox.checked=false;latestState=null;roomInfo=null;unsubscribe?.();unsubscribe=null;client?.stop();}reportSync(v?'已开启，填写独立同步服务地址后再创建或加入房间':'已关闭同步任务');});
        const service=field(sync,'同步服务地址','url','','http://127.0.0.1:3211'),roomId=field(sync,'房间码'),invite=field(sync,'邀请口令','password'),roomStatus=element('p','','um-muted'),planBox=element('div');invite.autocomplete='off';
        async function apply(state){if(applying||!state?.track)return;const captured=generation;drift.reset();applying=true;try{const local=M.player.snapshot(),same=local.track&&M.key(local.track)===M.key(state.track);if(!same){await M.player.play(state.track,undefined,{resumeAt:state.position});if(captured!==generation)return;if(!state.playing&&M.player.snapshot().playing)await M.player.toggle();}else{if(Math.abs(local.position-state.position)>1.5)M.player.seek(state.position);if(local.playing!==state.playing)await M.player.toggle();}if(captured!==generation)return;if(M.player.snapshot().phase==='error')throw Error('这台设备没有可播放的来源，请检查自己的账号与权限');lastKey=M.key(state.track);lastRevision=state.revision;reportSync('已按房主的曲目和进度对齐');}finally{applying=false;}}
        async function prepare(){
            const captured=++generation;
            drift.reset();unsubscribe?.();unsubscribe=null;latestState=null;roomInfo=null;publishBox.checked=false;
            client?.stop();if(client)await client.leave().catch(()=>{});
            if (captured!==generation) throw Error('房间已切换');
            lastRevision=-1;lastKey='';
            client=E.sync.createClient({endpoint:service.value,onState:s=>{
                if(!alive||generation!==captured||s.revision<lastRevision)return;
                latestState=s;
                if(!follow || document.hidden || roomInfo?.role!=='guest' || applying || !s.track)return;
                const current=M.player.snapshot();
                const same=current.track && M.key(current.track)===M.key(s.track);
                if(same && current.duration && s.track.duration && Math.abs(current.duration-s.track.duration)>2){
                    drift.reset();reportSync('曲目时长不同，请核对版本');return;
                }
                if(same && current.playing===s.playing && current.playing && !document.hidden){
                    const delta=drift.sample(M.player.syncMedia(),s,precision);
                    if(precision && delta===undefined)return;
                    if(delta!==undefined) {
                        reportSync((precision?'自动纠偏':'测量中')+' · 估计偏差 '+Math.round(delta*1000)+' ms');
                        if(precision){lastRevision=s.revision;lastKey=M.key(s.track);return;}
                    }
                } else drift.reset();
                if(!same||s.revision!==lastRevision||!lastKey||current.playing!==s.playing||Math.abs(current.position-s.position)>1.5)
                    void apply(s).catch(reportSync);
            },onParticipants:p=>{if(alive&&captured===generation)roomStatus.textContent=(roomInfo?.role==='host'?'你是房主':'你是来宾')+' · '+(p.guest?'两人已连接':'等待另一人');},onError:e=>{if(captured===generation){drift.reset();reportSync('连接中断，将自动重连：'+e.message);}}});}
        async function enter(host){
            await prepare();
            const owner=client,captured=generation;
            const info=host?await owner.create():await owner.join(roomId.value.trim(),invite.value.trim());
            if(!alive || captured!==generation || client!==owner){await owner.leave().catch(()=>{});return;}
            roomInfo=info;
            if(host){roomId.value=info.id;invite.value=info.invite;invite.type='text';followBox.checked=follow=false;}
            reportSync(host?'房间已创建，请把房间码和邀请口令交给另一人':'已加入房间，可手动对齐或勾选跟随房主');
            void owner.start();
        }
        sync.append(button('创建房间',()=>enter(true)),button('加入房间',()=>enter(false)),roomStatus,button('发当前曲目',async()=>{if(!client)throw Error('请先创建房间');await client.publish(M.player.snapshot());reportSync('已发送当前曲目和进度');}),button('对齐播放',async()=>{if(!client)throw Error('请先加入房间');await apply(await client.poll());}));
        const followBox=check(sync,'自动跟随房主播放',false,v=>{follow=v;if(!v)drift.reset();if(v&&latestState&&roomInfo?.role==="guest")void apply(latestState).catch(reportSync);});
        const precisionBox=check(sync,'跟随时自动纠偏（实验）',false,v=>{precision=v;if(!v)drift.reset();});
        const publishBox=check(sync,'房主持续发布当前播放',false,v=>{unsubscribe?.();unsubscribe=null;if(v){if(!client||roomInfo?.role!=='host')throw Error('请先创建房间成为房主');unsubscribe=M.player.subscribe(s=>{if(Date.now()-publishAt<1000)return;publishAt=Date.now();void client.publish(s).catch(reportSync);});}});
        function showPreview(remote){preview=E.sync.preview(E.sync.snapshot(M.library().playlists),remote,base);planBox.replaceChildren();const choices=Object.create(null);for(const row of preview.rows){const box=element('div'),select=element('select');select.setAttribute('aria-label','合并选择 '+(row.local?.name||row.remote?.name||row.id));for(const [v,label]of [['','请选择'],['local','保留本机'],['remote','采用另一台设备'],['both','合并双方歌曲']]){if(v==='both'&&(!row.local||!row.remote))continue;const option=element('option',label);option.value=v;select.append(option);}select.value=row.selected||'';choices[row.id]=select.value;select.onchange=()=>choices[row.id]=select.value;box.append(element('p',(row.local?.name||row.remote?.name||row.id)+(row.conflict?' · 有冲突':'')+(row.local&&!row.remote?' · 另一边已删除或不存在':'')),select);planBox.append(box);}planBox.append(button('确认将预览结果写入本机',async()=>{const result=E.sync.merge(preview,choices);await M.mutateLibrary(lib=>({...lib,playlists:result}));base=E.sync.snapshot(result);preview=null;planBox.replaceChildren();reportSync('已按你的选择合并到本机。要传给另一台设备，请继续发送本机歌单。');}));reportSync('已显示差异，请确认保留、采用或合并');}
        sync.append(button('预览歌单',async()=>{if(!client)throw Error('请先加入房间');const remote=await client.load();sharedRevision=remote.revision;showPreview(remote.snapshot);}),button('发送歌单',async()=>{if(!client)throw Error('请先加入房间');const local=E.sync.snapshot(M.library().playlists),saved=await client.save(local,sharedRevision);sharedRevision=saved.revision;base=local;reportSync('歌单已发送，另一台设备需要预览并确认合并');}),button('下载歌单',()=>{const blob=new Blob([JSON.stringify(E.sync.snapshot(M.library().playlists),null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=element('a');a.href=url;a.download='uvu-playlists-snapshot.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}),planBox);
        const file=field(sync,'选择另一台设备的离线歌单快照','file');file.accept='.json,application/json';file.onchange=()=>{void(async()=>{const f=file.files?.[0];if(!f)return;if(f.size>2*1024*1024)throw Error('快照文件超过 2 MB');showPreview(JSON.parse(await f.text()));})().catch(reportSync);};
        sync.append(button('离开房间',async()=>{unsubscribe?.();unsubscribe=null;generation++;drift.reset();follow=precision=false;followBox.checked=precisionBox.checked=publishBox.checked=false;const owner=client;client=null;roomInfo=null;latestState=null;invite.value='';invite.type='password';if(owner)await owner.leave();roomStatus.textContent='已离开';reportSync('已离开房间');}));
        select(0);document.body.append(overlay);
        root.UvUGeminiPanels?.extensions({panel:card,body,head,help,helpButton,panels,bands,tabs,tablist,select,off,clear:[...off.querySelectorAll('button')].find(b=>b.textContent==='清空音频缓存'),saveSound});card.focus();
    }
    root.UvUMusicExtensionsUI={open,close:()=>closeCurrent?.()};
})(typeof window!=='undefined'?window:globalThis);
