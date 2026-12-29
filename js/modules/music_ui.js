(function (root) {
    'use strict';
    const M = root.UvUMusic, C = root.UvUMusicCatalog, names = { netease: '网易云', qq: 'QQ 音乐', local: '本地', 'gd-netease': 'GD · 网易云',navidrome:'自建音乐库' };
    let screen, main, mini, tab = 'home', sheet, sheetClose, searchController, searchSequence = 0, query = '', provider = '', results = [], searchPages = new Map(), searchEndpoint = '', hasMore = false, searchError = '', debounce, shareTarget, renderedLibrary, searchLoading = false, favoriteLimit = 50, playbackSignature = '';
    const librarySource = () => typeof db !== 'undefined' ? db.musicLibrary : root.db?.musicLibrary;
    const tabScroll={home:0,discover:0,radio:0,library:0,search:0};
    let libraryPage = '', appearance = 'light';
    try { appearance = localStorage.getItem('uvu-music-appearance') === 'dark' ? 'dark' : 'light'; } catch (_) {}
    function selectTab(id){tabScroll[tab]=main.scrollTop;tab=id;libraryPage='';render(tabScroll[id]||0);if(id==='home')void refreshRecommendations(false);}
    function applyAppearance(){screen?.classList.toggle('um-dark',appearance==='dark');sheet?.classList.toggle('um-dark',appearance==='dark');}
    function returnToPhone(){closeSheet();if(shareTarget&&typeof isChatSendTargetValid==='function'&&isChatSendTargetValid(shareTarget)&&typeof openChatRoom==='function')openChatRoom(shareTarget.chatId,'private');else if(typeof switchScreen==='function')switchScreen('home-screen');}
    const el = (tag, text, cls = '') => { const node = document.createElement(tag); node.className = cls; if (text !== undefined) node.textContent = text; return node; };
    const toast = error => { if (typeof showToast === 'function') showToast(String(error?.message || error).slice(0, 250)); };
    const panelScripts = {
        UvUMusicFeaturesUI: 'js/modules/music_features_ui.js?v=20261211-rank-entry',
        UvUMusicToolsUI: 'js/modules/music_tools_ui.js?v=20261224-inline-controls',
        UvUMusicLyricsUI: 'js/modules/music_lyrics_ui.js?v=oao-review-b1',
        UvUMusicExtensionsUI: 'js/modules/music_extensions_ui.js?v=oao-audio-cache'
    };
    const panelLoads = new Map();
    async function loadPanel(name) {
        if (!Object.hasOwn(panelScripts, name)) throw Error('未知音乐面板');
        if (root[name]) return root[name];
        if (panelLoads.has(name)) return panelLoads.get(name);
        const script = document.createElement('script');
        script.src = panelScripts[name];
        const load = new Promise((resolve, reject) => {
            const fail = () => reject(Error('音乐面板暂时无法载入，请检查网络后重试'));
            script.onload = () => root[name] ? resolve(root[name]) : fail();
            script.onerror = fail;
        });
        panelLoads.set(name, load);
        document.head.append(script);
        try { return await load; }
        catch (error) { script.remove(); throw error; }
        finally { panelLoads.delete(name); }
    }
    async function openPanel(name, open) {
        const owner = sheet, active = document.querySelector('.screen.active');
        const panel = await loadPanel(name);
        if (sheet === owner && document.querySelector('.screen.active') === active) open(panel);
    }
    function icon(name) { const image = el('img'); image.src = 'assets/music/icons/' + name + '.svg'; image.alt = ''; image.setAttribute('aria-hidden', 'true'); return image; }
    function button(label, action, name, cls = '') {
        const b = el('button', name ? undefined : label, 'um-button ' + (name ? 'um-icon ' : '') + cls); b.type = 'button'; b.title = label; b.setAttribute('aria-label', label);
        if (name) b.append(icon(name));
        b.onclick = async event => { event.stopPropagation(); if (b.disabled) return; b.disabled = true; try { await action(event); } catch (e) { toast(e); } finally { b.disabled = false; } }; return b;
    }
    function cover(track, cls = '') {
        const image = el('img', undefined, 'um-cover ' + cls); image.src = track?.cover || 'assets/music/cover-placeholder.svg'; image.alt = track?.title || ''; image.loading = 'lazy'; image.referrerPolicy = 'no-referrer';
        image.onerror = () => { image.onerror = null; image.src = 'assets/music/cover-placeholder.svg'; }; return image;
    }
    const clock = seconds => { const n = Math.floor(Math.max(0, Number(seconds) || 0)); return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0'); };
    function section(title, action) { const box = el('section', undefined, 'um-section'), head = el('div', undefined, 'um-section-head'); head.append(el('h2', title)); if (action) head.append(action); box.append(head); return box; }
    function publicPlaybackControl(onBusy = () => {}) {
        const label = el('label', undefined, 'um-check um-public-playback'), check = el('input');
        check.type = 'checkbox'; check.checked = M.settings().playbackSource === 'public';
        check.setAttribute('aria-label', '公共源播放');
        label.title = '用于全部网易云和 QQ 歌曲；QQ 歌曲按歌名与歌手匹配';
        label.append(check, document.createTextNode('公共源播放'));
        check.onchange = async () => {
            const wanted = check.checked; check.disabled = true; onBusy(true);
            try { await M.saveSettings(wanted ? { publicSources:['gd-netease'], playbackSource:'public' } : { playbackSource:'account' }); }
            catch (error) { toast(error); }
            finally { check.checked = M.settings().playbackSource === 'public'; check.disabled = false; onBusy(false); }
        };
        return label;
    }
    function empty(parent, title, action) { const box = el('div', undefined, 'um-empty'); box.append(icon('music-2'), el('p', title)); if (action) box.append(action); parent.append(box); }
    function trackRows(parent, tracks, options = {}) {
        let visible=0;const more=button('显示更多歌曲',()=>append());
        function append(){more.remove();tracks.slice(visible,visible+60).forEach(track => {
            const row = el('div', undefined, 'um-track'), play = el('button', undefined, 'um-track-main'); play.type = 'button'; play.setAttribute('aria-label', '播放 ' + track.title);
            const info = el('span', undefined, 'um-track-info'); info.append(el('strong', track.title), el('small', track.artists.join(' / ') || '未知歌手'));
            play.append(cover(track), info); play.onclick = () => {
                const playback = options.play || (song => M.player.play(song, tracks, {
                    label: options.label || (options.playlistId ? '歌单' : tab === 'search' ? '搜索结果' : '喜欢的歌')
                }));
                void Promise.resolve(playback(track)).catch(toast);
            };
            row.append(play, button('更多 · ' + track.title, () => trackMenu(track, options, options.target), 'ellipsis')); parent.append(row);
        });visible+=60;if(visible<tracks.length)parent.append(more);}append();
    }
    function modal(title, render, onClose, goBack = closeSheet) {
        closeSheet();
        const previousFocus = document.activeElement, overlay = el('div', undefined, 'uvu-music-sheet'), card = el('div', undefined, 'um-sheet-card'), head = el('header', undefined, 'um-sheet-head');
        overlay.classList.toggle('um-dark',appearance==='dark');overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true'); overlay.setAttribute('aria-label', title); card.tabIndex = -1;
        const body = el('div', undefined, 'um-sheet-body'); head.append(el('h2', title), button('关闭', closeSheet, 'x')); card.append(head, body); overlay.append(card); sheet = overlay;
        const keyHandler = event => {
            if (event.key === 'Escape') { event.preventDefault(); goBack(); }
            if (event.key === 'Tab') {
                const controls = [...card.querySelectorAll('button:not(:disabled),input,select,textarea,[tabindex="0"]')].filter(n => n.getClientRects().length);
                const first = controls[0], last = controls.at(-1);
                if (!controls.length) { event.preventDefault(); card.focus(); }
                else if (event.shiftKey && (document.activeElement === first || document.activeElement === card)) { event.preventDefault(); last.focus(); }
                else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
            }
        };
        overlay.addEventListener('keydown', keyHandler); overlay.onclick = event => { if (event.target === overlay) closeSheet(); };
        sheetClose = () => { onClose?.(); previousFocus?.isConnected && previousFocus.focus(); }; document.body.append(overlay); render(body, overlay); card.focus(); return body;
    }
    function closeSheet() {
        if (!sheet) return;
        const done = sheetClose; sheet.remove(); sheet = sheetClose = null;
        // Return portalled controls before the dialog restores focus to its opener.
        root.dispatchEvent(new CustomEvent('music-sheet-state'));
        done?.();
    }
    function finishSheet(body) {
        // A completed save belongs to its original dialog, not a later one.
        if (!sheet?.contains(body)) return;
        closeSheet(); render();
    }
    function share(track, invite = false, capturedTarget = shareTarget) {
        const controller = new AbortController(); let alive = true;
        modal(invite ? '邀请一起听' : '分享音乐', body => {
            const preview = el('div', undefined, 'um-track'), info = el('div', undefined, 'um-track-info'); info.append(el('strong', track.title), el('small', track.artists.join(' / '))); preview.append(cover(track), info); body.append(preview);
            const lyrics = el('textarea'); lyrics.rows = 4; lyrics.maxLength = 2000; lyrics.placeholder = '附上歌词片段（可选）'; lyrics.setAttribute('aria-label', '分享歌词片段');
            const status = el('p', '', 'um-muted'); status.setAttribute('aria-live', 'polite');
            const countLabel=el('label','歌词片段行数'),count=el('input');count.type='number';count.min=1;count.max=12;count.value='3';countLabel.append(count);body.append(countLabel,button('选择当前句起的片段',async()=>{const draft=lyrics.value;const data=await M.lyrics(track,controller.signal);if(!alive)return;if(lyrics.value!==draft){status.textContent='已保留手动填写的歌词';return;}const lines=root.UvUMusicLyrics.timeline(track,data),state=M.player.snapshot(),index=state.track&&M.key(state.track)===M.key(track)?root.UvUMusicLyrics.indexAt(lines,state.position):0;lyrics.value=lines.slice(Math.max(0,index),Math.max(0,index)+Math.max(1,Math.min(12,Number(count.value)||3))).map(l=>l.text).join('\n').slice(0,2000);status.textContent='下方是实际会发送的片段，可继续修改';}));
            const progressLabel=el('label',undefined,'um-check'),progress=el('input');progress.type='checkbox';progressLabel.append(progress,document.createTextNode('附上当前播放位置'));body.append(progressLabel);
            if (track.provider !== 'local') {
                const read = button('读取歌词', async () => {
                    const draft = lyrics.value; status.textContent = '正在读取…'; status.removeAttribute('title');
                    try {
                        const data = await M.lyrics(track, controller.signal);
                        if (!alive) return;
                        if (lyrics.value === draft) { lyrics.value = root.UvUMusicLyrics.format(data.lyric).slice(0, 2000); status.textContent = lyrics.value ? '可删改后发送' : '暂无歌词'; }
                        else status.textContent = '已保留手动填写的歌词';
                        read.textContent = '读取歌词'; read.setAttribute('aria-label', '读取歌词'); read.title = '读取歌词';
                    } catch (error) {
                        if (!alive) return;
                        status.textContent = invite ? '歌词读取失败，可重试或直接发送邀请' : '歌词读取失败，可重试或直接分享';
                        status.title = error.message;
                        read.textContent = '重试读取歌词'; read.setAttribute('aria-label', '重试读取歌词'); read.title = '重试读取歌词';
                    }
                });
                body.append(read);
            }
            body.append(lyrics, status, button(invite ? '发送邀请' : '发送', async () => {
                const current=M.player.snapshot();const position=progress.checked&&current.track&&M.key(current.track)===M.key(track)?'（分享时播放位置 '+clock(current.position)+'）\n':'';
                const sent = await root.UvUMusicChat.share(track, { invite, lyrics: (position+lyrics.value.trim()).slice(0,2000), ...(capturedTarget ? { target: capturedTarget } : {}) });
                if (sent && alive) { closeSheet(); toast(invite ? '已发送一起听邀请' : '已分享音乐'); if (capturedTarget && typeof isChatSendTargetValid === 'function' && isChatSendTargetValid(capturedTarget) && typeof openChatRoom === 'function') openChatRoom(capturedTarget.chatId, 'private'); }
            }, undefined, 'um-primary'));
        }, () => { alive = false; controller.abort(); });
    }
    function trackMenu(track, options = {}, target = shareTarget) {
        modal(track.title, body => {
            body.append(button('播放下一首', () => { if (!M.player.enqueue(track, true)) { toast('播放队列已满，请移除部分歌曲后重试'); return; } closeSheet(); }, undefined, 'um-wide'),
                button(M.library().favorites.some(t => M.key(t) === M.key(track)) ? '取消喜欢' : '加入喜欢', async () => { await M.toggleFavorite(track); finishSheet(body); }, undefined, 'um-wide'),
                button('加入歌单', () => choosePlaylist(track), undefined, 'um-wide'),
                button('分享给角色', () => { closeSheet(); share(track, false, target); }, undefined, 'um-wide'),
                button('邀请一起听', () => { closeSheet(); share(track, true, target); }, undefined, 'um-wide'));
            if (options.playlistId) body.append(button('从歌单移除', async () => { await M.removeFromPlaylist(options.playlistId, M.key(track)); finishSheet(body); }, undefined, 'um-wide'));
            body.append(button('歌词设置', () => openLyricsSettings(track), undefined, 'um-wide'));
            if(track.availability!=='unknown'||track.bitrate||track.codec)body.append(el('p',({full:'完整音源',preview:'试听音源',unavailable:'当前不可用',unknown:'权限未知'}[track.availability]||'权限未知')+(track.bitrate?' · '+track.bitrate+' kbps':'')+(track.codec?' · '+track.codec:''),'um-muted'));
            if (track.provider === 'qq' && M.settings().playbackSource === 'public' && root.UvUPublicMusic?.candidates)
                body.append(button('选择公共音源', () => publicCandidatePanel(track), undefined, 'um-wide'));
            if (track.provider === 'local') body.append(button('编辑歌曲资料',()=>editLocal(track),undefined,'um-wide'),button('删除本地音乐', async () => {
                const confirmed = typeof showConfirm === 'function' ? await showConfirm('删除本地音乐', '同时移出本机资料库、歌单和队列。聊天中已分享的歌曲卡片仍会保留。') : root.confirm('删除这首本地音乐？');
                if (!confirmed) return; await M.deleteLocal(track); finishSheet(body);
            }, undefined, 'um-wide'));
            if (track.pageUrl) { const a = el('a', '在来源平台查看', 'um-link'); a.href = track.pageUrl; a.target = '_blank'; a.rel = 'noopener noreferrer'; body.append(a); }
        });
    }
    function publicCandidatePanel(track) {
        const controller = new AbortController(); let alive = true;
        modal('选择公共音源', body => {
            const status = el('p', '正在读取…', 'um-muted'), list = el('div');
            body.append(el('strong', track.title), el('small', track.artists.join(' / ') + (track.album ? ' · ' + track.album : '')), status, list);
            body.append(button('撤销音源选择', async () => { await root.UvUPublicMusic.clearMatch(track); status.textContent = '已撤销，下次播放重新匹配'; }));
            void root.UvUPublicMusic.candidates(track, controller.signal).then(songs => {
                if (!alive) return; status.textContent = songs.length ? '' : '没有相同歌名与歌手的候选';
                for (const song of songs) {
                    const choice = button(song.title + ' · ' + (song.album || '未知专辑'), async () => {
                        await root.UvUPublicMusic.chooseMatch(track, song); closeSheet(); await M.player.play(track, undefined, { reloadSource: true });
                    }, undefined, 'um-wide');
                    choice.replaceChildren(el('strong', song.title), el('small', song.artists.join(' / ') + ' · ' + (song.album || '未知专辑'))); list.append(choice);
                }
            }).catch(error => { if (alive) status.textContent = error.message; });
        }, () => { alive = false; controller.abort(); });
    }
    function editLocal(track){
        modal('歌曲资料',body=>{const fields={};for(const [name,label,value]of [['title','歌名',track.title],['artists','歌手',track.artists.join(' / ')],['album','专辑',track.album],['cover','封面链接',track.cover]]){const field=el('label',label,'um-muted'),input=el('input');input.value=value||'';input.setAttribute('aria-label',label);field.append(input);body.append(field);fields[name]=input;}
            body.append(button('保存',async()=>{await M.updateLocal(track,{title:fields.title.value,artists:fields.artists.value.split(/\s*\/\s*/).filter(Boolean),album:fields.album.value,cover:fields.cover.value});finishSheet(body);},undefined,'um-primary'));
        });
    }
    function choosePlaylist(track) {
        modal('加入歌单', body => {
            const list = M.library().playlists;
            for (const item of list) body.append(button(item.name, async () => { await M.addToPlaylist(item.id, track); finishSheet(body); }, undefined, 'um-wide'));
            body.append(button('新建歌单', () => createPlaylist(track), undefined, 'um-wide'));
        });
    }
    function createPlaylist(track) {
        modal('新建歌单', body => {
            const input = el('input'); input.placeholder = '歌单名称'; input.maxLength = 160; input.setAttribute('aria-label', '歌单名称');
            body.append(input, button('创建', async () => { const item = await M.addPlaylist(input.value); if (track) await M.addToPlaylist(item.id, track); finishSheet(body); }, undefined, 'um-primary'));
        });
    }
    function importPlaylistPanel(reference) {
        const controller = new AbortController(); let alive = true, draft, visible = 50, reading = false;
        modal('导入歌单', (body, overlay) => {
            overlay.classList.add('um-import-sheet');
            const form = el('form', undefined, 'um-import-form'), source = el('select'), input = el('input');
            source.setAttribute('aria-label', '音乐平台');
            for (const [value, label] of [['', '自动识别'], ['netease', '网易云'], ['qq', 'QQ 音乐']]) { const option = el('option', label); option.value = value; source.append(option); }
            source.value = reference?.provider || ''; input.type = 'text'; input.maxLength = 4096; input.placeholder = '粘贴歌单链接或 ID'; input.setAttribute('aria-label', '歌单链接'); input.autocomplete = 'off'; input.spellcheck = false;
            if (reference) input.value = reference.id;
            const fields = el('div', undefined, 'um-import-source'); fields.append(source, input);
            const status = el('p', '', 'um-muted um-import-status'); status.setAttribute('role', 'status');
            const preview = el('div', undefined, 'um-import-preview'), name = el('input'); name.setAttribute('aria-label', '歌单名称'); name.placeholder = '歌单名称'; name.maxLength = 160; name.hidden = true;
            const save = button('保存歌单', async () => {
                if (!draft || reading) return;
                const saved = await M.importPlaylist({ ...draft, name: name.value }, controller.signal);
                if (!alive) return;
                closeSheet(); tab = 'library'; libraryPage = '播放列表'; render(0); toast('已导入 ' + saved.tracks.length + ' 首');
            }, undefined, 'um-primary'); save.disabled = true;
            const draw = () => {
                preview.replaceChildren();
                for (const track of draft.tracks.slice(0, visible)) {
                    const row = el('div', undefined, 'um-track'), info = el('div', undefined, 'um-track-info');
                    info.append(el('strong', track.title), el('small', track.artists.join(' / ') || '未知歌手')); row.append(cover(track), info); preview.append(row);
                }
                if (draft.tracks.length > visible) preview.append(button('查看更多', () => { visible += 50; draw(); }));
            };
            let automaticName = '';
            const reset = () => { draft = undefined; save.disabled = true; name.hidden = true; preview.replaceChildren(); status.textContent = ''; };
            input.oninput = source.onchange = reset;
            function showName(value) {
                const isOriginal = reference?.provider === value.provider && String(reference.id) === value.id;
                const next = (isOriginal && reference.name) || value.name;
                if (!name.value || name.value === automaticName) name.value = next;
                automaticName = next;
                name.hidden = false;
            }
            const read = async () => {
                if (reading) return; const resume = draft?.partial ? draft : undefined; if (!resume) reset(); reading = true; save.disabled = true; input.disabled = source.disabled = true; status.textContent = '正在读取歌单…';
                try {
                    const result = await M.previewPlaylist(input.value, source.value, controller.signal, count => { if (alive) status.textContent = '已读取 ' + count + ' 首…'; }, resume);
                    if (!alive) return; draft = result; visible = 50; source.value = result.provider;
                    showName(draft); save.disabled = false;
                    status.textContent = '已读取 ' + draft.tracks.length + ' 首' + (Number.isInteger(draft.total) ? ' / 服务返回 ' + draft.total + ' 首' : ' · 平台总数未知') + (draft.reason ? ' · ' + draft.reason : ''); save.textContent = '保存歌单'; save.setAttribute('aria-label', save.textContent); draw();
                } catch (error) { if (alive) { if (error.preview) { draft = error.preview; showName(draft); save.disabled = false; save.textContent = '仅保存已读取歌曲'; save.setAttribute('aria-label', save.textContent); draw(); } status.textContent = error.preview ? '已读取 ' + draft.tracks.length + ' 首 · ' + draft.reason : error.message; } }
                finally { reading = false; if (alive) { input.disabled = source.disabled = false; readButton.textContent = draft?.partial && !draft.restartRequired ? '继续读取失败页' : '重新预览歌单'; readButton.setAttribute('aria-label', readButton.textContent); } }
            };
            const readButton = button('预览歌单', read); form.append(fields, readButton); form.onsubmit = event => { event.preventDefault(); void read(); };
            const actions = el('div', undefined, 'um-actions'); actions.append(save);
            body.append(form, status, name, preview, actions);
            if (!M.settings().endpoint) body.append(el('p', '读取平台歌单需要连接音乐网关；私密歌单可能需要登录。', 'um-muted'), button('连接音乐服务', accountsPanel));
            if (reference) void read();
        }, () => { alive = false; controller.abort(); });
    }
    function returnToPlaylist(id, editing = false) {
        const current = M.library().playlists.find(value => value.id === id);
        if (current) openPlaylist(current, undefined, editing);
    }
    function renamePlaylistPanel(item) {
        const id = item.id;
        let alive = true;
        modal('修改歌单名称', (body, overlay) => {
            const input = el('input'), actions = el('div', undefined, 'um-actions');
            input.value = M.library().playlists.find(value => value.id === id)?.name || item.name;
            input.maxLength = 160; input.required = true; input.setAttribute('aria-label', '歌单名称');
            const save = button('保存', async () => {
                input.setCustomValidity(input.value.trim() ? '' : '请输入歌单名称');
                if (!input.reportValidity()) return;
                await M.renamePlaylist(id, input.value.trim());
                render();
                if (alive) { closeSheet(); returnToPlaylist(id); }
            });
            input.oninput = () => input.setCustomValidity('');
            input.onkeydown = event => {
                if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); save.click(); }
            };
            const cancel = () => { closeSheet(); returnToPlaylist(id); };
            actions.append(button('取消', cancel), save); body.append(input, actions);
            const dismiss = overlay.querySelector('.um-sheet-head button');
            dismiss.setAttribute('aria-label', '取消修改'); dismiss.onclick = cancel;
            queueMicrotask(() => { if (alive) { input.focus(); input.select(); } });
        }, () => { alive = false; });
    }
    function playlistOptions(item) {
        modal('歌单选项', (body, overlay) => {
            body.append(button('修改歌单名称', () => renamePlaylistPanel(item), undefined, 'um-wide'),
                button('管理歌曲', () => returnToPlaylist(item.id, true), undefined, 'um-wide'));
            overlay.querySelector('.um-sheet-head button').onclick = () => { closeSheet(); returnToPlaylist(item.id); };
        });
    }
    function openPlaylist(item, cloudProvider, startEditing = false) {
        let page = 0, tracks = [], pending = false, alive = true, editing=startEditing, unsubscribe,visible=60;
        const selected=new Set(), controller = new AbortController(), managed=!cloudProvider&&!item.kind;
        modal(item.name, (body, overlay) => {
            overlay.classList.add('um-collection-sheet');
            const head=overlay.querySelector('.um-sheet-head');head.querySelector('h2').textContent='';head.querySelector('button img').src='assets/music/icons/chevron-left.svg';
            const top=el('div',undefined,'um-collection-top');top.append(button('添加歌曲',()=>{closeSheet();selectTab('search');},'plus'),button('歌单选项',()=>{if(managed)playlistOptions(item);else queuePanel();},'ellipsis'));head.append(top);
            const hero=el('div',undefined,'um-collection-art');
            if(item.kind==='favorites')hero.append(icon('star-solid'));else hero.append(cover(item.cover?{cover:item.cover}:item.tracks?.[0]));
            const heading=el('div',undefined,'um-collection-name'),count=el('small');heading.append(el('h1',item.name),count);
            const tools=el('div',undefined,'um-playlist-tools'),list = el('div',undefined,'um-playlist-songs'), footer = el('div', undefined, 'um-actions');
            const playback = publicPlaybackControl(); playback.hidden = true;
            body.append(hero,heading,tools,playback,list,footer);
            const dock=el('div',undefined,'um-bottom um-compact-bottom'),dockMini=el('div',undefined,'um-mini');
            dock.append(button('回到主页',()=>{closeSheet();selectTab('home');},'house'),dockMini,button('前往搜索',()=>{closeSheet();selectTab('search');},'search'));overlay.querySelector('.um-sheet-card').append(dock);
            unsubscribe=M.player.subscribe(state=>paintMini(dockMini,state));
            const queueLimit = M.queueLimit || 500;
            const playBatch = track => {
                const index = tracks.findIndex(item => M.key(item) === M.key(track));
                if (index < 0) return;
                const start = Math.floor(index / queueLimit) * queueLimit;
                const batch = tracks.slice(start, start + queueLimit);
                const label = tracks.length > queueLimit ? item.name + ' · ' + (start + 1) + '–' + (start + batch.length) : item.name;
                return M.player.play(track, batch, { label });
            };
            const draw=()=>{tools.replaceChildren();list.replaceChildren();
                count.textContent=tracks.length+' 首歌曲';footer.classList.toggle('um-editing',editing);
                playback.hidden = !tracks.some(t => t.provider === 'netease' || t.provider === 'qq');
                const play=button(tracks.length > queueLimit ? '播放前 ' + queueLimit + ' 首' : '播放全部',
                    () => tracks.length && playBatch(tracks[0]), undefined, 'um-play-pill');
                play.replaceChildren(icon('play-solid'), el('span', tracks.length > queueLimit ? '播放前 ' + queueLimit + ' 首' : '播放'));
                const shuffle=button(tracks.length > queueLimit ? '分段随机播放' : '随机播放',()=>{
                    if(!tracks.length)return;
                    M.player.setMode('shuffle');
                    return playBatch(tracks[Math.floor(Math.random()*tracks.length)]);
                },'shuffle','um-shuffle-pill');shuffle.append(el('span','随机'));play.disabled=shuffle.disabled=!tracks.length;
                tools.append(shuffle,play,button(managed?(editing?'完成':'管理'):'播放队列',()=>{if(managed){editing=!editing;draw();}else queuePanel();},managed?'list-filter':'list-music'));
                if (!editing && tracks.length > queueLimit) {
                    const ranges = el('div', undefined, 'um-actions');
                    for (let start = queueLimit; start < tracks.length; start += queueLimit) {
                        ranges.append(button('播放第 ' + (start + 1) + '–' + Math.min(start + queueLimit, tracks.length) + ' 首',
                            () => playBatch(tracks[start])));
                    }
                    list.append(ranges);
                }
                if(managed&&editing){const manage=el('div',undefined,'um-manage-tools');manage.append(button('全选',()=>{tracks.forEach(t=>selected.add(M.key(t)));draw();}),button('移除所选',async()=>{await M.removePlaylistTracks(item.id,[...selected]);selected.clear();tracks=M.library().playlists.find(p=>p.id===item.id)?.tracks||[];draw();render();}));list.append(manage);}
                if(managed&&editing){tracks.slice(0,visible).forEach((track,index)=>{const row=el('div',undefined,'um-queue-row'),check=el('input');check.type='checkbox';check.checked=selected.has(M.key(track));check.setAttribute('aria-label','选择 '+track.title);check.onchange=()=>check.checked?selected.add(M.key(track)):selected.delete(M.key(track));const title=el('span',track.title,'um-track-info');const up=button('上移 '+track.title,async()=>{await M.reorderPlaylist(item.id,index,index-1);tracks=M.library().playlists.find(p=>p.id===item.id)?.tracks||[];draw();},'chevron-left');up.style.transform='rotate(90deg)';up.disabled=index===0;row.append(check,title,up);list.append(row);});if(visible<tracks.length)list.append(button('显示更多歌曲',()=>{visible+=60;draw();}));}
                else trackRows(list,tracks,{...(managed?{playlistId:item.id}:{}),label:item.name,play:playBatch});if(!tracks.length)empty(list,'还没有歌曲',button('搜索音乐',()=>{closeSheet();selectTab('search');}));
            };
            const load = async () => {
                if (pending) return; pending = true;
                try {
                    const nextPage = page + 1;
                    const data = cloudProvider ? await M.playlist(cloudProvider, item.id, nextPage, controller.signal) : { tracks: item.kind?item.tracks||[]:M.library().playlists.find(p=>p.id===item.id)?.tracks || [], hasMore: false };
                    if (!alive || controller.signal.aborted) return;page = nextPage;const keys=new Set(tracks.map(M.key));for(const t of data.tracks){const id=M.key(t);if(!keys.has(id)){keys.add(id);tracks.push(t);}}draw();footer.replaceChildren();
                    if (data.hasMore) footer.append(button('加载更多', load));
                    if (cloudProvider) footer.append(button('导入到资料库', () => importPlaylistPanel({ provider: cloudProvider, id: item.id, name: item.name })));
                    if (managed) footer.append(button('重命名',()=>renamePlaylistPanel(item)),button('删除歌单', async () => { if (!root.confirm('删除这个歌单？音乐文件会保留。')) return; await M.deletePlaylist(item.id); finishSheet(body); }));
                } catch (e) { if (alive) { toast(e); if (!page) { footer.replaceChildren(); footer.append(button('重试读取', load)); } } } finally { pending = false; }
            }; void load();
        }, () => { alive = false; controller.abort();unsubscribe?.(); });
    }
    async function importFiles(files) {
        const controller = new AbortController(), failures = []; let alive = true, count = 0, processed = 0, status, stop;
        modal('导入音乐', body => { status = el('p', '正在导入…', 'um-muted'); status.setAttribute('role', 'status'); stop = button('停止导入', () => { controller.abort(); stop.disabled = true; status.textContent = '正在停止；已保存的歌曲会保留'; }); body.append(status, stop); }, () => { alive = false; controller.abort(); });
        for (const file of files) {
            if (controller.signal.aborted) break;
            try { await M.importLocal(file, { signal: controller.signal }); count++; }
            catch (error) { if (error.name !== 'AbortError') failures.push({ name: file.name, reason: error.message }); }
            processed++;
            if (alive) status.textContent = `已处理 ${processed}/${files.length} · 已保存 ${count} · 失败 ${failures.length}`;
        }
        if (alive) { status.textContent = `${controller.signal.aborted ? '已停止' : '导入完成'} · 已保存 ${count} 首 · 失败 ${failures.length}`; stop.hidden = true; if (failures.length) { const details = el('details'), list = el('ul'); details.append(el('summary', '查看失败文件')); for (const failure of failures) list.append(el('li', failure.name + '：' + failure.reason)); details.append(list); status.after(details); } }
        render(); return { count, failures, cancelled: controller.signal.aborted };
    }
    function importButton() { return button('导入音乐', () => document.getElementById('um-local-files').click(), 'plus'); }
    function artworkShelf(parent, tracks) {
        const shelf = el('div', undefined, 'um-artwork-shelf');
        for (const track of tracks) {
            const card = el('article', undefined, 'um-artwork-card');
            const play = button('播放 ' + track.title, () => M.player.play(track, tracks,{label:'最近播放'}), undefined, 'um-artwork-play');
            play.replaceChildren(cover(track));
            const caption = el('div', undefined, 'um-artwork-caption'), info = el('div', undefined, 'um-track-info');
            info.append(el('strong', track.title), el('small', track.artists.join(' / ') || '未知歌手'));
            caption.append(info, button('更多 · ' + track.title, () => trackMenu(track, {}), 'ellipsis'));
            card.append(play, caption); shelf.append(card);
        }
        parent.append(shelf);
    }
    function favoritesCollection() { return { name: '喜爱歌曲', kind: 'favorites', tracks: M.library().favorites }; }
    function collectionSection(title, tracks) {
        const box=section(title),head=box.querySelector('.um-section-head'),link=button(title,()=>openCollection(title,tracks),undefined,'um-section-open');
        link.replaceChildren(head.firstChild,icon('chevron-right'));head.append(link);return box;
    }
    function renderCatalogGrid(parent, items) {
        const grid = el('div', undefined, 'um-playlist-grid');
        for (const item of items) {
            const row = button(item.name, () => openPlaylist(item), undefined, 'um-playlist');
            const artwork = item.kind === 'favorites' ? el('span', undefined, 'um-fave-art') : cover(item.cover?{cover:item.cover}:item.tracks?.find(track=>track.cover)||item.tracks?.[0]);
            if (item.kind === 'favorites') artwork.append(icon('star-solid'));
            row.replaceChildren(artwork, el('strong', item.name), el('small', item.subtitle || ((item.tracks || []).length + ' 首歌曲'))); grid.append(row);
        }
        parent.append(grid);
    }
    const recommended = { scope:'', items:[], pending:false, started:0, updated:0, error:'', controller:null };
    const recommendationScope = () => { const settings=M.settings(); return JSON.stringify([settings.endpoint,settings.providers,settings.publicSources]); };
    async function refreshRecommendations(force) {
        const scope=recommendationScope(), now=Date.now();
        if(recommended.scope===scope && (recommended.pending || now-recommended.started<10000 || !force&&now-recommended.updated<1800000)){if(force&&!recommended.pending&&now-recommended.started<10000)toast('请稍等几秒再换一批');return;}
        recommended.controller?.abort(); const controller=new AbortController();
        if(recommended.scope!==scope)recommended.items=[];
        Object.assign(recommended,{scope,controller,pending:true,started:now,error:''});
        if(tab==='home')render();
        try {
            const lib=M.library(), settings=M.settings(), providers=settings.publicSources.includes('gd-netease')?['gd-netease']:settings.endpoint?settings.providers:[];
            const additions=[], failures=[];
            if(providers.length)for(const item of C.recommendationPlan(lib)) {
                try {
                    const data=await M.search(item.query,providers,1,controller.signal);
                    if(controller.signal.aborted||recommendationScope()!==scope)return;
                    if(data.tracks.length){
                        const tracks=[...data.tracks];
                        if(providers[0]==='gd-netease'&&root.UvUPublicMusic?.artwork){
                            const first=tracks[0];
                            try { const art=await root.UvUPublicMusic.artwork(first,controller.signal);if(art)tracks[0]={...first,cover:art}; } catch(_) { /* A missing cover must not discard a valid playlist. */ }
                        }
                        if(controller.signal.aborted||recommendationScope()!==scope)return;
                        additions.push({...item,cover:tracks[0].cover,tracks,subtitle:providers[0]==='gd-netease'?'公共源精选':'音乐源精选'});
                    }
                    for(const error of data.errors||[])if(error.message)failures.push(error.message);
                } catch(error) { if(controller.signal.aborted||recommendationScope()!==scope)return;failures.push(String(error.message||'推荐暂时不可用')); }
            }
            if(controller.signal.aborted||recommendationScope()!==scope)return;
            if(additions.length||!failures.length||!recommended.items.length)recommended.items=C.recommendations(lib,additions);
            if(!failures.length)recommended.updated=Date.now();
            recommended.error=failures.length?failures[0]:providers.length&&!additions.length?'暂时没有新的推荐':!providers.length&&!recommended.items.length?'导入歌曲或连接音乐源，开始发现音乐':'';
        } finally {
            if(recommended.controller===controller) {recommended.pending=false;if(tab==='home'&&screen?.classList.contains('active'))render();}
        }
    }
    function recommendationSection(lib) {
        const valid=recommended.scope===recommendationScope(), items=valid?recommended.items:[];
        const refresh=button('换一批推荐',()=>refreshRecommendations(true),'refresh-cw','um-refresh');
        refresh.disabled=valid&&recommended.pending;
        const box=section('专属精选推荐',refresh);box.classList.add('um-recommendations');box.setAttribute('aria-busy',String(valid&&recommended.pending));
        renderFeatureRail(box,items.length?items:C.recommendations(lib));
        if(valid&&(recommended.pending||recommended.error)){const status=el('p',recommended.pending?'正在更新…':recommended.error,'um-recommendation-status');status.setAttribute('role','status');box.append(status);}
        return box;
    }
    function renderFeatureRail(parent, items) {
        const rail = el('div', undefined, 'um-feature-rail');
        for (const item of items) {
            const action = item.play || (() => openPlaylist(item));
            const row = button(item.name, action, undefined, 'um-feature');
            row.replaceChildren(el('span', item.eyebrow || '音乐精选', 'um-eyebrow'), el('strong', item.name, 'um-feature-title'), el('span', item.subtitle || item.tracks?.[0]?.artists?.join(' / ') || '你的音乐', 'um-feature-artist'), cover(item.cover?{cover:item.cover}:item.tracks?.find(track=>track.cover)||item.tracks?.[0] || {})); rail.append(row);
        }
        if (!items.length) { const start = button('搜索音乐', () => selectTab('search'), undefined, 'um-start-card'); start.replaceChildren(icon('music-2'), el('strong', '从喜欢的歌开始'), el('span', '搜索音乐')); rail.append(start); }
        parent.append(rail);
    }
    function openCollection(name, tracks) { openPlaylist({ name, tracks, kind: 'collection' }); }
    function characterPlaylistPanel(selectedId) {
        const characters = typeof db !== 'undefined' ? db.characters || [] : [];
        let saved = ''; try { saved = localStorage.getItem('uvu-music-character') || ''; } catch (_) {}
        const chat = characters.find(c => c.id === (selectedId || saved)) || characters.find(c => c === shareTarget?.chat) || characters[0];
        const controller = new AbortController(); let alive = true;
        modal('角色歌单', body => {
            body.classList.add('um-character-playlist');
            if (!chat) { empty(body, '还没有角色'); return; }
            try { localStorage.setItem('uvu-music-character', chat.id); } catch (_) {}
            const select = el('select', undefined, 'um-character-select'); select.setAttribute('aria-label', '选择歌单角色');
            for (const item of characters) { const option = el('option', item.remarkName || item.realName || item.name || '角色'); option.value = item.id; select.append(option); }
            select.value = chat.id; select.onchange = () => characterPlaylistPanel(select.value);
            const choice = el('div', undefined, 'um-character-choice'), songs = el('div', undefined, 'um-character-tracks'), status = el('p', '', 'um-muted um-character-status'); status.setAttribute('aria-live', 'polite');
            const name = (chat.remarkName || chat.realName || chat.name || '角色') + '的歌单';
            const draw = () => { songs.replaceChildren(); const value = root.UvUMusicCharacter.profile(chat); trackRows(songs, value.tracks, { label: name, target: typeof captureChatSendTarget === 'function' ? captureChatSendTarget(chat.id, 'private') : null }); play.disabled = !value.tracks.length; if (!value.tracks.length) empty(songs, '还没有歌单'); };
            const refresh = button('刷新角色歌单', async () => {
                check.disabled = true; const source=root.UvUMusicCharacter.options(chat).apiSource;status.textContent='正在通过'+({primary:'主API',secondary:'副API',custom:'独立API'}[source])+'挑选歌曲…';
                try {
                    const result = await root.UvUMusicCharacter.refresh(chat, controller.signal, { preview: true });
                    if (alive) {
                        songs.replaceChildren(); const selects = [];
                        const keep = el('input'); keep.type = 'checkbox'; keep.checked = true;
                        const keepLabel = el('label', undefined, 'um-check'); keepLabel.append(keep, document.createTextNode('保留原歌单，仅补充新歌（原有' + result.profile.tracks.length + '首）')); songs.append(keepLabel);
                        const summary = el('p', '', 'um-muted'); songs.append(summary);
                        const update = () => { const selected = selects.map(s => s.value).filter(Boolean), old = new Set(result.profile.tracks.filter(t=>keep.checked||root.UvUMusicCharacter.options(chat).locked.includes(M.key(t))).map(M.key)); summary.textContent = '新增 ' + new Set(selected.filter(id => !old.has(id))).size + ' 首 · 保留 ' + old.size + ' 首 · 未选择 ' + (selects.length - selected.length) + ' 首'; };
                        result.choices.forEach(item => {
                            const label = el('label', undefined, 'um-character-review-row'), select = el('select'); label.append(el('span', item.title + ' · ' + item.artists.join(' / '))); select.setAttribute('aria-label', '选择歌曲版本：' + item.title);
                            const none = el('option', item.selected ? '跳过此歌' : '未准确匹配，请手选版本或跳过'); none.value = ''; select.append(none);
                            item.candidates.forEach(track => { const option = el('option', track.title + ' · ' + track.artists.join(' / ') + ' · ' + track.provider); option.value = M.key(track); select.append(option); });
                            select.value = item.selected; select.onchange = update; selects.push(select); label.append(select); songs.append(label);
                        }); keep.onchange = update; update();
                        const reviewActions = el('div', undefined, 'um-character-review-actions');
                        reviewActions.append(button('保存所选版本', async () => { try { await result.commit(selects.map(s => s.value), keep.checked); if (alive) { draw(); status.textContent = '角色歌单已保存'; } } catch (error) { if (alive) status.textContent = error.message; } }, undefined, 'um-primary'), button('取消刷新', () => { draw(); status.textContent = '已取消，原歌单保留'; })); songs.append(reviewActions);
                        status.textContent = '检查版本和新增/保留数量后保存；未准确匹配的歌曲不会自动替换。';
                    }
                }
                catch (error) { if (alive) status.textContent = error.message; }
                finally { if (alive) check.disabled = false; }
            }, 'refresh-cw');
            const optsBtn = button('推荐与邀请设置',()=>characterOptions(chat),'list-filter');
            body.parentElement?.querySelector('.um-sheet-head')?.append(optsBtn);
            choice.append(select, refresh);
            const actions = el('div', undefined, 'um-character-actions'), play = button('播放全部', () => { const list = root.UvUMusicCharacter.profile(chat).tracks; if (list.length) return M.player.play(list[0], list, { label: name }); }, 'play');
            play.append(el('span', '播放全部')); actions.append(play);
            const label = el('label', undefined, 'um-check um-character-autonomy'), check = el('input'); check.type = 'checkbox'; check.className = 'pa-sw'; check.checked = root.UvUMusicCharacter.profile(chat).autonomous; check.setAttribute('aria-label', '允许角色主动邀请一起听'); check.setAttribute('role','switch'); label.append(document.createTextNode('主动邀请'), check);
            check.onchange = async () => { const wanted = check.checked; check.disabled = true; try { await root.UvUMusicCharacter.setAutonomous(chat, wanted); } catch (error) { if (alive) status.textContent = error.message; } finally { if (alive) { check.checked = root.UvUMusicCharacter.profile(chat).autonomous; check.disabled = false; } } };
            const foot = el('footer', undefined, 'um-sheet-foot'); foot.append(actions);
            body.append(choice, label, status, songs); body.after(foot); draw();
        }, () => { alive = false; controller.abort(); });
    }
    function renderLibrary(lib) {
        const tracks = C.saved(lib);
        if (!libraryPage) {
            const links = el('div', undefined, 'um-library-links');
            for (const [name, image] of [['播放列表','list-music'],['角色歌单','headphones'],['艺人','user-round'],['专辑','disc-3'],['歌曲','music-2'],['本地音乐','download']]) {
                const b = button(name, () => { if (name === '角色歌单') return characterPlaylistPanel(); libraryPage = name; render(0); }, undefined, 'um-library-link'); b.replaceChildren(icon(image), el('span', name), icon('chevron-right')); links.append(b);
            }
            main.append(links);const added=C.recentAdded(lib); const recent = collectionSection('最近添加',added); renderCatalogGrid(recent, C.albums(added).slice(0, 12).map(x => ({ ...x, kind:'collection', subtitle:x.tracks[0]?.artists?.join(' / ') }))); main.append(recent); return;
        }
        if (libraryPage === '播放列表') { const actions = el('div', undefined, 'um-playlist-import-actions'); actions.append(button('新建歌单', () => createPlaylist()), button('导入歌单', () => importPlaylistPanel())); main.append(actions); const box = section(''); renderCatalogGrid(box, [favoritesCollection(), ...lib.playlists]); main.append(box); return; }
        if (libraryPage === '艺人' || libraryPage === '专辑') { const box = section(''); const groups = libraryPage === '艺人' ? C.artists(tracks) : C.albums(tracks); renderCatalogGrid(box, groups.map(x => ({ ...x, kind:'collection', subtitle:x.tracks.length + ' 首歌曲' }))); if (!tracks.length) empty(box, '资料库为空', importButton()); main.append(box); return; }
        const box = section(''), songs = libraryPage === '本地音乐' ? tracks.filter(t => t.provider === 'local') : tracks; trackRows(box, songs.slice(0, favoriteLimit), { label: libraryPage }); if (songs.length > favoriteLimit) box.append(button('查看全部', () => { favoriteLimit += 50; render(); })); if (!songs.length) empty(box, '还没有歌曲', button('导入音乐', () => document.getElementById('um-local-files').click())); main.append(box);
    }
    function characterOptions(chat){const A=root.UvUMusicCharacter,prefs=A.options(chat);modal('角色音乐设置',(body,overlay)=>{
        overlay.classList.add('um-settings-sheet','um-character-options');
        const source=el('select');source.setAttribute('aria-label','推荐API来源');for(const [value,name]of [['primary','主API'],['secondary','副API'],['custom','独立API']]){const option=el('option',name);option.value=value;source.append(option);}source.value=prefs.apiSource;const sourceLabel=el('label',undefined,'um-character-source');sourceLabel.append(el('span','推荐使用'),source);body.append(sourceLabel);
        const custom=el('div'),fields={},saved=A.customApi();for(const [key,name]of [['url','独立接口地址'],['key','独立接口密钥'],['model','独立模型']]){const label=el('label',name),input=el('input');input.type=key==='key'?'password':'text';input.value=saved[key]||'';input.setAttribute('aria-label',name);label.append(input);custom.append(label);fields[key]=input;}custom.hidden=source.value!=='custom';source.onchange=()=>custom.hidden=source.value!=='custom';body.append(custom);
        const checks={};for(const [key,name]of [['recent','推荐时使用最近6条有效文字'],['preferences','推荐时使用下方已确认的音乐偏好'],['currentChatOnly','只在当前打开的此角色聊天中主动邀请']]){const label=el('label',undefined,'um-check'),check=el('input');check.type='checkbox';check.checked=prefs[key];label.append(check,el('span',name));body.append(label);checks[key]=check;}
        const preference=el('textarea');preference.rows=3;preference.maxLength=2000;preference.value=prefs.preferenceText;const preferenceLabel=el('label','已确认的音乐偏好');preferenceLabel.append(preference);body.append(preferenceLabel);
        const cooldown=el('input');cooldown.type='number';cooldown.min=30;cooldown.max=10080;cooldown.value=prefs.cooldown;const coolLabel=el('label',undefined,'um-character-cooldown');coolLabel.append(el('span','主动邀请间隔（分钟）'),cooldown);body.append(coolLabel);
        const inviteKeys=new Set(prefs.inviteKeys),allowed=el('div');allowed.append(el('p','允许主动邀请的歌曲（不勾选则使用完整角色歌单）','um-muted'));for(const track of A.profile(chat).tracks){const label=el('label',undefined,'um-check'),check=el('input');check.type='checkbox';check.checked=inviteKeys.has(M.key(track));check.onchange=()=>check.checked?inviteKeys.add(M.key(track)):inviteKeys.delete(M.key(track));label.append(check,document.createTextNode(track.title));allowed.append(label);}body.append(allowed);
        const footer=el('footer',undefined,'um-character-options-footer');footer.append(button('保存设置',async()=>{if(source.value==='custom')A.customApi({url:fields.url.value,key:fields.key.value,model:fields.model.value});await A.setOptions(chat,{apiSource:source.value,recent:checks.recent.checked,preferences:checks.preferences.checked,currentChatOnly:checks.currentChatOnly.checked,preferenceText:preference.value,cooldown:Number(cooldown.value),inviteKeys:[...inviteKeys]});characterPlaylistPanel(chat.id);},undefined,'um-primary'));overlay.querySelector('.um-sheet-card').append(footer);
        const manage=el('div',undefined,'um-character-manage');A.profile(chat).tracks.forEach((track,index)=>{const row=el('div',undefined,'um-track'),id=M.key(track);row.append(el('span',track.title,'um-track-info'),button(prefs.locked.includes(id)?'解锁':'锁定',async()=>{await A.editTracks(chat,{lock:id});characterOptions(chat);}),button('上移',async()=>{await A.editTracks(chat,{from:index,to:index-1});characterOptions(chat);}),button('删除',async()=>{await A.editTracks(chat,{remove:id});characterOptions(chat);}),button('不再推荐',async()=>{await A.editTracks(chat,{remove:id,exclude:A.excludeKey(track.title)});characterOptions(chat);}));manage.append(row);});body.append(manage);
        if(prefs.excluded.length)body.append(button('清空不再推荐清单',async()=>{await A.setOptions(chat,{excluded:[]});characterOptions(chat);}));
        root.UvUGeminiPanels?.musicCharacter({body,overlay,chat,playlist:()=>characterPlaylistPanel(chat.id)});
    });}
    function render(scroll) {
        if (!screen) return; renderedLibrary = librarySource(); applyAppearance();
        if(recommended.scope && recommended.scope!==recommendationScope()){recommended.controller?.abort();Object.assign(recommended,{scope:'',items:[],pending:false,updated:0,controller:null,error:''});}
        const previousScroll = scroll === undefined ? main.scrollTop : scroll; main.replaceChildren();
        screen.querySelectorAll('[data-um-tab]').forEach(b => { const selected = b.dataset.umTab === tab; b.classList.toggle('active', selected); b.setAttribute('aria-selected', String(selected)); });
        const hero = el('header', undefined, 'um-hero'), tools = el('div', undefined, 'um-hero-tools');
        const heading = el('h1'), homeTitle = el('button', libraryPage || ({home:'主页',discover:'新发现',radio:'广播',library:'资料库',search:'搜索'}[tab]), 'um-home-title');
        homeTitle.type = 'button'; homeTitle.title = '返回小手机桌面'; homeTitle.onclick = () => { closeSheet(); if (typeof switchScreen === 'function') switchScreen('home-screen'); };
        heading.append(homeTitle); hero.append(heading, tools);
        if (libraryPage) tools.append(button('返回资料库', () => { libraryPage = ''; render(0); }, 'chevron-left'));
        tools.append(button('音乐工具', () => musicTools(), 'ellipsis'),button('音乐账号与设置', accountsPanel, 'circle-user-round', 'um-avatar')); main.append(hero);
        if (tab === 'search') { renderSearch(); main.scrollTop = previousScroll; return; }
        const lib = M.library(), tracks = C.available(lib);
        if (tab === 'library') renderLibrary(lib);
        else if (tab === 'home') {
            main.append(recommendationSection(lib));
            const history = collectionSection('最近播放',lib.recent); if (lib.recent.length) artworkShelf(history, lib.recent.slice(0, 10)); else empty(history, '还没有播放记录'); main.append(history);
            const invite = root.UvUMusicChat?.session?.(); if (invite) { const together = section('一起听'), character = typeof db !== 'undefined' ? db.characters.find(c => c.id === invite.chatId) : null; together.classList.add('um-together-summary'); together.append(el('p', '与' + (character?.remarkName || character?.realName || '角色') + '一起听 · ' + invite.track.title + (invite.localPlayback ? '' : ' · 已暂停')), button('结束一起听', async () => { await root.UvUMusicChat.end(); render(); }, 'x')); main.append(together); }
        } else if (tab === 'discover') {
            renderFeatureRail(main, [...lib.playlists.filter(p => p.tracks.length).slice(0, 4), ...(lib.favorites.length ? [favoritesCollection()] : [])].map(x => ({...x, eyebrow:'你的精选'})));
            const picks = collectionSection('音乐精选',tracks), pages = el('div', undefined, 'um-song-pages'); for (let i = 0; i < Math.min(tracks.length, 16); i += 4) { const page = el('div', undefined, 'um-song-page'); trackRows(page, tracks.slice(i, i + 4), {label:'音乐精选'}); pages.append(page); } if (!tracks.length) empty(picks, '收藏音乐后，在这里发现更多', button('搜索音乐', () => selectTab('search'))); else picks.append(pages); main.append(picks);
            const albums = collectionSection('此刻想听',tracks); renderCatalogGrid(albums, C.albums(tracks).slice(0, 6).map(x => ({...x, kind:'collection', subtitle:x.tracks[0]?.artists?.join(' / ')}))); main.append(albums);
        } else if (tab === 'radio') {
            const channels = [...(tracks.length ? [{name:'你的音乐电台', tracks}] : []), ...C.artists(tracks).slice(0, 8).map(x => ({...x, name:x.name + '电台'}))];
            const start = item => { M.player.setMode('shuffle'); return M.player.play(item.tracks[Math.floor(Math.random() * item.tracks.length)], item.tracks, {label:item.name}); };
            renderFeatureRail(main, channels.slice(0, 3).map(x => ({...x, eyebrow:'随机音乐', subtitle:x.tracks.length + ' 首歌曲', play:() => start(x)})));
            const list = section('音乐电台'); list.classList.add('um-radio-list'); for (const channel of channels) { const row = el('div', undefined, 'um-track'), play = button(channel.name, () => start(channel), undefined, 'um-track-main'); play.replaceChildren(cover(channel.tracks[0]), el('strong', channel.name, 'um-track-info')); row.append(play, button('查看 ' + channel.name, () => openCollection(channel.name, channel.tracks), 'ellipsis')); list.append(row); } if (!channels.length) empty(list, '先导入或收藏歌曲'); main.append(list);
        }
        main.scrollTop = previousScroll;
    }
    function renderSearch() {
        if (!provider) provider = M.settings().endpoint ? 'all' : 'gd-netease';
        const form = el('form', undefined, 'um-search'), input = el('input'); input.type = 'search'; input.placeholder = '艺人、歌曲、专辑'; input.setAttribute('aria-label', '搜索音乐'); input.value = query;
        const submit = button('搜索', () => runSearch(true), 'search'); form.append(submit,input); form.onsubmit = e => { e.preventDefault(); query = input.value.trim(); void runSearch(true); };
        input.oninput = () => { query = input.value.trim(); clearTimeout(debounce); searchController?.abort(); ++searchSequence; searchLoading = false; searchError = ''; results = []; hasMore = false; renderSearchResults(); debounce = setTimeout(() => void runSearch(true), provider === 'gd-netease' ? 900 : 450); };
        const sources = el('div', undefined, 'um-sources');
        const credit = publicCredit(); credit.hidden = provider !== 'gd-netease';
        for (const [id, label] of [['gd-netease', '公共源'], ['all', '全部'], ['netease', '网易云'], ['qq', 'QQ 音乐']]) { const b = button(label, () => { query = input.value.trim(); provider = id; credit.hidden = id !== 'gd-netease'; for (const child of sources.children) { const active = child === b; child.classList.toggle('active', active); child.setAttribute('aria-pressed', String(active)); } void runSearch(true); }); b.classList.toggle('active', id === provider); b.setAttribute('aria-pressed', String(id === provider)); sources.append(b); }
        main.append(form, sources, credit, el('p', searchError, 'um-muted um-search-status'));
        if(!query&&M.library().searches?.length){const history=el('div',undefined,'um-search-recents');for(const q of M.library().searches)history.append(button(q,()=>{query=q;input.value=q;history.remove();return runSearch(true);}));history.append(button('清空搜索记录',async()=>{await M.clearSearches();history.remove();},'x'));main.append(history);}
        const browse=el('div',undefined,'um-browse');browse.append(section('浏览分类'));const grid=el('div',undefined,'um-category-grid');
        for(const label of ['华语流行','轻声慢听','独立音乐','晚间时光'])grid.append(button(label,()=>{query=label;input.value=label;return runSearch(true);},undefined,'um-category'));browse.append(grid);main.append(browse);
        main.append(el('div', undefined, 'um-search-results'), el('div', undefined, 'um-search-more')); renderSearchResults();
    }
    function renderSearchResults() {
        if (tab !== 'search') return;
        const list = main.querySelector('.um-search-results'); if (!list) return;
        main.querySelector('.um-search-status').textContent = searchError; list.replaceChildren(); trackRows(list, results);
        main.querySelector('.um-browse').hidden=!!query;
        if (provider === 'gd-netease' && !M.settings().publicSources.includes('gd-netease')) empty(list, '开启公共源后即可搜索', button('开启公共源', () => accountsPanel('public')));
        else if (query && !results.length && !searchError) empty(list, '没有找到歌曲');
        const more = main.querySelector('.um-search-more'); more.replaceChildren(); if (hasMore) { const b = button('加载更多', () => runSearch(false), undefined, 'um-load-more'); b.disabled = searchLoading; more.append(b); }
    }
    async function runSearch(reset) {
        clearTimeout(debounce);
        const endpoint = M.settings().endpoint;
        reset ||= searchEndpoint !== endpoint;
        if (!reset && searchLoading) return;
        if (reset) {
            results = [];
            searchPages = new Map((provider === 'all' ? ['netease', 'qq'] : [provider]).map(source => [source, 1]));
            searchEndpoint = endpoint;
            hasMore = false;
        }
        if (!query) { searchError = ''; renderSearchResults(); return; }
        searchController?.abort();
        const controller = new AbortController(), seq = ++searchSequence;
        searchController = controller;
        searchLoading = true;
        searchError = '正在搜索…';
        renderSearchResults();
        const pages = new Map();
        for (const [source, page] of searchPages) {
            if (!pages.has(page)) pages.set(page, []);
            pages.get(page).push(source);
        }
        const seen = new Set(results.map(M.key)), errors = [];
        let found = false;
        try {
            for (const [page, sources] of pages) {
                try {
                    const data = await M.search(query, sources, page, controller.signal);
                    if (seq !== searchSequence || endpoint !== M.settings().endpoint) return;
                    const failures = Array.isArray(data.errors) ? data.errors : Object.entries(data.errors || {})
                        .map(([provider, message]) => ({ provider, message }));
                    errors.push(...failures);
                    for (const source of sources) {
                        if (failures.some(error => !error.provider || error.provider === source)) continue;
                        if ((data.moreByProvider?.[source] ?? data.hasMore) && page < 100) searchPages.set(source, page + 1);
                        else searchPages.delete(source);
                    }
                    for (const track of data.tracks) {
                        const id = M.key(track);
                        if (!seen.has(id)) { results.push(track); seen.add(id); found = true; }
                    }
                } catch (error) {
                    if (seq !== searchSequence || controller.signal.aborted || endpoint !== M.settings().endpoint) return;
                    errors.push(...sources.map(provider => ({ provider, message: error.message })));
                }
            }
            results = results.slice(0, 500);
            hasMore = searchPages.size > 0 && results.length < 500;
            searchError = errors.map(error => (names[error.provider] || error.provider) + '：' + String(error.message)).join('；');
            if (reset && found) void M.rememberSearch(query).catch(() => {});
        } finally {
            if (seq === searchSequence) {
                searchLoading = false;
                renderSearchResults();
            }
        }
    }
    function updateMini(state) { if(mini)paintMini(mini,state); }
    function paintMini(mini,state) {
        mini.hidden = !state.track;
        if (!state.track) { mini.replaceChildren(); delete mini.dataset.key; return; }
        const track = state.track;
        if (mini.dataset.key !== M.key(track)) {
            mini.dataset.key = M.key(track); mini.replaceChildren(); const open = el('button', undefined, 'um-mini-open'); open.type = 'button'; open.setAttribute('aria-label', '展开播放器');
            const info = el('span', undefined, 'um-track-info'); info.append(el('strong', track.title), el('small', track.artists.join(' / ') || names[track.provider])); open.append(cover(track), info); open.onclick = nowPlaying;
            mini.append(open, button('播放或暂停', () => M.player.toggle(), 'play'), button('下一首', () => M.player.next(), 'skip-forward'), el('span', undefined, 'um-mini-progress'));
        }
        mini.querySelector('.um-track-info strong').textContent=track.title;mini.querySelector('.um-track-info small').textContent=track.artists.join(' / ')||names[track.provider];
        const artwork=mini.querySelector('.um-cover'),coverURL=track.cover||'';if(artwork.dataset.cover!==coverURL){artwork.dataset.cover=coverURL;artwork.src=coverURL||'assets/music/cover-placeholder.svg';}
        const toggle = mini.querySelector('[aria-label="播放或暂停"] img'); toggle.src = 'assets/music/icons/' + (state.playing ? 'pause' : 'play') + '.svg';
        mini.querySelector('.um-mini-progress').style.width = Math.max(0, Math.min(100, state.duration ? state.position / state.duration * 100 : 0)) + '%';
    }
    function nowPlaying() {
        if (document.getElementById('chat-room-screen')?.classList.contains('active') && typeof captureChatSendTarget === 'function') { const target = captureChatSendTarget(); if (target?.type === 'private') shareTarget = target; }
        let unsubscribe;
        modal('正在播放', body => {
            body.classList.add('um-now-playing'); body.closest('.uvu-music-sheet').classList.add('um-player-sheet');
            const head=body.closest('.um-sheet-card').querySelector('.um-sheet-head');head.querySelector('button img').src='assets/music/icons/chevron-down.svg';head.prepend(head.querySelector('button'));head.append(button('更多播放选项',playerOptions,'ellipsis'));
            const artwork = cover(null, 'um-artwork'), title = el('h2'), artist = el('p', undefined, 'um-muted'), status = el('p', undefined, 'um-player-status'), slider = el('input'), timing = el('div', undefined, 'um-timing');
            const elapsed = el('span'), remaining = el('span'); timing.append(elapsed, remaining);
            slider.type = 'range'; slider.min = 0; slider.max = 1; slider.step = .1; slider.setAttribute('aria-label', '播放进度'); slider.onchange = () => M.player.seek(Number(slider.value));
            const controls = el('div', undefined, 'um-player-controls'), previous = button('上一首', () => M.player.previous(), 'skip-back'), toggle = button('播放或暂停', () => M.player.toggle(), 'play', 'um-primary'), next = button('下一首', () => M.player.next(), 'skip-forward'); controls.append(previous, toggle, next);
            const tools = el('div', undefined, 'um-player-tools');
            const like=button('喜欢', async () => { const t = M.player.snapshot().track; if (t) { await M.toggleFavorite(t); like.classList.toggle('active',M.library().favorites.some(x=>M.key(x)===M.key(t)));toast('已更新喜欢的歌'); } }, 'heart');
            tools.append(button('歌词', lyricsPanel, 'captions'),button('桌面歌词设置与解锁',()=>root.UvUMusicLyricsOverlay?.open(),'music-2'),button('一起听', async () => { const t = M.player.snapshot().track; if (t) { closeSheet(); await share(t, true); } }, 'headphones'),button('播放队列', queuePanel, 'list-music'));
            const titleRow=el('div',undefined,'um-player-title'),info=el('div',undefined,'um-track-info');info.append(title,artist);titleRow.append(info,like);
            const volume=el('div',undefined,'um-volume'),level=el('input');level.type='range';level.min=0;level.max=1;level.step=.01;level.setAttribute('aria-label','音量');level.oninput=()=>M.player.setVolume(Number(level.value));volume.append(icon('volume-1'),level,icon('volume-2'));
            body.append(artwork,titleRow,status,slider,timing,controls,volume,tools);
            unsubscribe = M.player.subscribe(state => {
                const t = state.track; if (t) { artwork.src = t.cover || 'assets/music/cover-placeholder.svg'; title.textContent = t.title; artist.textContent = t.artists.join(' / '); }
                slider.max = state.duration || 1; if (document.activeElement !== slider) slider.value = state.position; elapsed.textContent = clock(state.position); remaining.textContent = '−' + clock(Math.max(0, state.duration - state.position));
                toggle.firstChild.src = 'assets/music/icons/' + (state.playing ? 'pause' : 'play') + '.svg';
                status.textContent = state.error || (state.phase === 'loading' ? '正在加载…' : t?.availability === 'preview' ? '平台试听' : state.sleepAt ? '定时关闭 · ' + new Date(state.sleepAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');
                if(document.activeElement!==level)level.value=state.volume;like.classList.toggle('active',!!t&&M.library().favorites.some(x=>M.key(x)===M.key(t)));like.setAttribute('aria-pressed',String(like.classList.contains('active')));
            });
        }, () => unsubscribe?.());
    }
    const modeNames={order:'顺序播放',list:'列表循环',one:'单曲循环',shuffle:'随机播放'};
    function playerOptions(){modal('播放选项',body=>{
        const state=M.player.snapshot(), t=state.track;
        body.append(button('应用内桌面歌词',()=>root.UvUMusicLyricsOverlay?.open(),'music-2'));
        body.append(button(modeNames[state.mode],modePanel,'repeat'),button('定时关闭',sleepPanel,'moon'),button('分享',()=>{const current=M.player.snapshot().track;if(current)share(current);},'share-2'));
        if(t)body.append(button('歌曲菜单',()=>trackMenu(t),'ellipsis'));
        if(root.UvUMusicChat?.session())body.append(button('本次一起听范围',togetherPanel));
        if(state.errorCode==='account') body.append(button('登录音乐账号',()=>accountsPanel('account')),button('查看公共音乐',()=>accountsPanel('public')));
        else if(state.phase==='error'||state.phase==='blocked')body.append(button(state.phase==='blocked'?'手动播放':'重取本曲音源',()=>M.player.retry()));
        const label=el('label',undefined,'um-check um-public-toggle'), check=el('input'); check.type='checkbox'; check.checked=M.player.checkpointEnabled();
        const last=M.player.checkpoint(), resume=last?button('续听 '+last.track.title+' · '+clock(last.position),()=>{ if(M.player.checkpointEnabled()){nowPlaying();void M.player.resumeCheckpoint();} }):null;
        check.onchange=()=>{if(!M.player.setCheckpoint(check.checked)){check.checked=M.player.checkpointEnabled();toast('此页面无法保存续听进度');}if(resume)resume.hidden=!check.checked;};
        label.append(check,document.createTextNode('记住本标签页的播放进度'));body.append(label);if(resume)body.append(resume);
        body.append(button('播放与故障设置',playbackSettings));
    });}
    function togetherPanel() {
        if (!root.UvUMusicChat?.session()) return;
        let unsubscribe, refreshTimer, update, alive = true, playbackSignature = '';
        const render = body => {
            if (!alive) return;
            const session = root.UvUMusicChat?.session();
            if (!session) { closeSheet(); return; }
            const state = M.player.snapshot();
            body.replaceChildren(
                el('p', '与' + session.characterName + '一起听', 'um-muted'),
                el('strong', session.track.title),
                el('p', (session.localPlayback ? '正在播放' : '已暂停') + ' · ' + clock(session.listeningSeconds) + ' 同频' +
                    (session.continuous ? ' · 当前队列 ' + session.queueKeys.length + ' 首' : ' · 只听本首') +
                    (session.queueLabel ? ' · ' + session.queueLabel : ''), 'um-muted'),
                button(session.localPlayback ? '暂停一起听' : '回到本次一起听歌曲', () => root.UvUMusicChat.togglePlayback()),
                button('只听本首', () => { root.UvUMusicChat.setContinuous(false); togetherPanel(); }),
                button('连续听当前绑定队列', () => { root.UvUMusicChat.setContinuous(true); togetherPanel(); }),
                button('确认将现队列用于本次一起听', () => { root.UvUMusicChat.adoptCurrentQueue(); togetherPanel(); }),
                button('引用到聊天', () => {
                    if (!root.UvUMusicChat.quoteToChat()) toast('当前角色或存档已变化，请回到对应私聊后重试');
                    else toast('已填入聊天输入框');
                })
            );
            if (session.comments.length) {
                body.append(el('p', '最近的听歌心情', 'um-muted'));
                for (const item of session.comments.slice(-3)) body.append(el('p', item.text, 'um-muted'));
            }
            if (session.milestones.length) body.append(el('p', '同频记录 · ' + session.milestones.map(id => ({ first: '开始一起听', five: '5 分钟', fifteen: '15 分钟' }[id])).join(' · '), 'um-muted'));
            if (session.playlist.length) {
                body.append(el('p', '双人歌单 · ' + session.playlist.length + ' 首', 'um-muted'));
                for (const track of session.playlist) body.append(el('p', track.title + ' · ' + (track.artists.join(' / ') || '未知歌手'), 'um-muted'));
            }
            if (session.sharedQueue.length) {
                body.append(el('p', '共享点歌队列 · ' + session.sharedQueue.length + ' 首', 'um-muted'));
                for (const track of session.sharedQueue) body.append(el('p', track.title, 'um-muted'));
            } else {
                for (const track of state.queue.filter(track => session.queueKeys.includes(M.key(track))).slice(0, 60)) body.append(el('p', track.title, 'um-muted'));
            }
        };
        modal('本次一起听', body => {
            update = () => render(body);
            update();
            unsubscribe = M.player.subscribe(state => {
                const signature = JSON.stringify([state.track && M.key(state.track), state.playing, state.phase, state.queueVersion, state.queueLabel]);
                if (signature === playbackSignature) return;
                playbackSignature = signature;
                update();
            });
            root.addEventListener('music-chat-state', update);
            refreshTimer = root.setInterval(update, 15000);
        }, () => {
            alive = false;
            unsubscribe?.();
            if (update) root.removeEventListener('music-chat-state', update);
            root.clearInterval(refreshTimer);
        });
    }
    function musicTools(restoreRankFocus = false) {
        const body = modal('音乐工具', body => {
            body.append(
                button('歌单、导入与存储', () => openPanel('UvUMusicToolsUI', panel => { closeSheet(); panel.open(); }), undefined, 'um-wide'),
                button('离线、声音、自建库与跨设备', () => openPanel('UvUMusicExtensionsUI', panel => { closeSheet(); panel.open(); }), undefined, 'um-wide'),
                button('播放与故障设置', playbackSettings, undefined, 'um-wide'),
                button('角色歌单', characterPlaylistPanel, undefined, 'um-wide')
            );
            const rank = button('听歌时长与好友榜', () => openPanel('UvUMusicFeaturesUI', openMusicRank), undefined, 'um-wide um-rank-entry');
            rank.append(icon('chevron-right'));
            body.append(rank);
        });
        body.closest('.uvu-music-sheet')?.classList.add('um-tools-menu-sheet');
        if (restoreRankFocus) body.querySelector('.um-rank-entry')?.focus();
    }
    function openLyricsSettings(track) {
        return openPanel('UvUMusicLyricsUI', panel => { closeSheet(); panel.open(track); });
    }
    function openMusicRank(panel) {
        const goBack = () => musicTools(true);
        modal('听歌时长与好友榜', (body, overlay) => {
            overlay.classList.add('um-rank-sheet');
            overlay.querySelector('.um-sheet-head').remove();
            panel.mountStats(body, goBack);
        }, undefined, goBack);
    }
    function playbackSettings(){modal('播放与故障设置',body=>{body.classList.add('um-playback-settings');const prefs=M.library().tools?.playback||{};for(const [field,title]of [['recoverNetwork','缓冲超时后尝试恢复一次'],['refreshExpired','已确认地址过期时重取一次'],['singlePage','同一站点只在一个页面播放'],['persistentCheckpoint','关闭浏览器后保留续听位置']]){const label=el('label',undefined,'um-check'),check=el('input');check.type='checkbox';check.checked=prefs[field]===true;check.onchange=async()=>{check.disabled=true;try{await M.configurePlayback({[field]:check.checked});}catch(e){check.checked=M.library().tools?.playback?.[field]===true;toast(e);}finally{check.disabled=false;}};label.append(check,document.createTextNode(title));body.append(label);}body.append(el('p','页面协调：'+({locks:'支持独占播放',broadcast:'仅支持页面通知，不能保证独占',unavailable:'当前浏览器不支持，需手动暂停其他页面'}[root.UvUMusicRuntime?.coordinator.support()]||'当前浏览器不支持'),'um-muted'));const last=M.player.checkpoint();if(last)body.append(button('继续 '+last.track.title+' · '+clock(last.position),()=>M.player.resumeCheckpoint()));const report=el('textarea');report.readOnly=true;report.rows=8;report.setAttribute('aria-label','脱敏音乐故障报告');report.value=M.diagnostics();body.append(report,button('刷新诊断',()=>{report.value=M.diagnostics();}),button('复制报告',async()=>{await navigator.clipboard.writeText(report.value);toast('已复制');}),button('重置冷却',()=>{for(const p of ['netease','qq','gd-netease','navidrome'])root.UvUMusicRuntime?.sourceState(p,{failures:0,cooldownUntil:0});toast('已解除冷却，可手动重试');}));const actions=el('div',undefined,'gp-playback-actions');actions.append(...[...body.children].slice(-3));body.append(actions);const panel=body.parentElement;panel.closest('.uvu-music-sheet').classList.add('um-settings-sheet');root.UvUGeminiPanels?.shell(panel,body,'播放与故障设置',{kind:'music-playback'});});}
    function modePanel(){modal('播放模式',body=>{for(const [value,label]of Object.entries(modeNames)){const b=button(label,()=>{M.player.setMode(value);nowPlaying();},undefined,'um-wide um-mode-choice');b.setAttribute('aria-pressed',String(M.player.snapshot().mode===value));body.append(b);}const label=el('label',undefined,'um-check um-public-toggle'),check=el('input');check.type='checkbox';check.checked=M.player.snapshot().skipUnavailable;check.onchange=()=>M.player.setSkipUnavailable(check.checked);label.append(check,document.createTextNode('跳过不可播放歌曲'));body.append(label);});}
    function queuePanel() {
        let unsubscribe,last='';modal('播放队列',body=>{
            body.closest('.uvu-music-sheet').classList.add('um-queue-sheet');
            const heading=el('div',undefined,'um-queue-heading'),art=cover(M.player.snapshot().track),info=el('div',undefined,'um-track-info'),title=el('strong'),artist=el('small');info.append(title,artist);heading.append(art,info,button('返回播放器',nowPlaying,'chevron-down'));body.append(heading);
            const tools=el('div',undefined,'um-queue-tools'),list=el('div');tools.append(button('播放模式',modePanel,undefined),button('清空队列',()=>{M.player.clear();},undefined));body.append(tools,list);
            unsubscribe=M.player.subscribe(state=>{const signature=JSON.stringify([state.queue.map(M.key),state.track&&M.key(state.track),state.playing,state.queueLabel]);if(signature===last)return;last=signature;list.replaceChildren();title.textContent=state.track?.title||'待播清单';artist.textContent=state.track?.artists.join(' / ')||'';art.src=state.track?.cover||'assets/music/cover-placeholder.svg';
                if(state.queueLabel)list.append(el('p',state.queueLabel,'um-muted'));
                state.queue.forEach((track,index)=>{const row=el('div',undefined,'um-queue-row'),current=state.track&&M.key(track)===M.key(state.track);row.classList.toggle('current',!!current);
                    const play=button((current?'正在播放 · ':'')+track.title,()=>M.player.play(track),undefined,'um-queue-title');
                    play.replaceChildren(el('strong',track.title),el('small',track.artists.join(' / ')));
                    const up=button('上移 '+track.title,()=>M.player.move(index,index-1),'chevron-left');up.style.transform='rotate(90deg)';up.disabled=index===0;
                    row.append(cover(track),play,button('下一首播放 '+track.title,()=>M.player.enqueue(track,true),'skip-forward'),up,button('移出队列 '+track.title,()=>M.player.remove(index),'x'));list.append(row);});if(!state.queue.length)empty(list,'队列为空');
            });
        },()=>unsubscribe?.());
    }
    function sleepPanel() { let timer,unsubscribe; modal('定时关闭', body => {
        const status=el('p',undefined,'um-muted');body.append(status);
        const update=()=>{const current=M.player.snapshot();status.textContent=current.sleepAt?'剩余 '+clock(Math.max(0,(current.sleepAt-Date.now())/1000))+' · 到时暂停并保留一起听邀请':current.sleepMode==='track'?'播完当前歌曲后停止':current.sleepMode==='album'?'播完整个专辑后停止':'未设置定时';};
        update();unsubscribe=M.player.subscribe(update);timer=setInterval(update,1000);
        for (const n of [10,15,30,45,60]) body.append(button(n+' 分钟后关闭',()=>{M.player.setSleep(n);closeSheet();},undefined,'um-wide'));
        const label=el('label','自定义分钟'),minutes=el('input');minutes.type='number';minutes.min=1;minutes.max=1440;minutes.value='45';label.append(minutes);body.append(label,button('设置倒计时',()=>{const n=Number(minutes.value);if(!Number.isFinite(n)||n<1||n>1440)throw Error('请填写1至1440分钟');M.player.setSleep(n);closeSheet();}));
        for(const [mode,name]of [['track','播完本首停止'],['album','播完本专辑停止']])body.append(button(name,()=>{M.player.setSleep({mode});closeSheet();},undefined,'um-wide'));
        if(M.player.snapshot().sleepAt||M.player.snapshot().sleepMode)body.append(button('取消定时关闭',()=>{M.player.setSleep(0);closeSheet();},undefined,'um-wide'));
    },()=>{clearInterval(timer);unsubscribe?.();}); }
    function lyricsPanel() {
        const track = M.player.snapshot().track;
        if (!track) return;
        const controller = new AbortController();
        const trackKey = M.key(track), versionKey = track.resolvedKey || trackKey;
        const sameVersion = song => song && M.key(song) === trackKey && (song.resolvedKey || trackKey) === versionKey;
        let alive = true, unsubscribe, unsubscribePlayback, onVisibility, refreshQueued = false;
        modal('歌词', body => {
            body.classList.add('um-lyrics-body'); body.closest('.uvu-music-sheet').classList.add('um-lyrics-sheet');
            const ambient=cover(track,'um-lyrics-ambient');ambient.alt='';ambient.setAttribute('aria-hidden','true');body.closest('.um-sheet-card').prepend(ambient);
            const heading = el('div', undefined, 'um-lyrics-heading'); heading.append(cover(track), el('strong', track.title), el('span', track.artists.join(' / ')));
            const favorite=button('喜欢这首歌',async()=>{await M.toggleFavorite(track);const selected=M.library().favorites.some(item=>M.key(item)===M.key(track));favorite.setAttribute('aria-pressed',String(selected));favorite.firstChild.src='assets/music/icons/'+(selected?'star-solid':'star')+'.svg';},M.library().favorites.some(item=>M.key(item)===M.key(track))?'star-solid':'star','um-lyrics-favorite');
            favorite.setAttribute('aria-pressed',String(M.library().favorites.some(item=>M.key(item)===M.key(track))));
            heading.append(favorite,button('歌曲选项',()=>trackMenu(track),'ellipsis','um-lyrics-more'));
            const tools=el('div',undefined,'um-lyrics-tools'),words = el('div', '正在读取…', 'um-lyrics'); body.append(heading,tools, words);let following=true,lines=[],current=-1,followAt=0;
            const follow=button('跟随播放',()=>{following=true;current=-1;paint(M.player.snapshot());});follow.hidden=true;tools.append(follow,button('歌词设置', () => openLyricsSettings(track)));
            let previewTime = null;
            const jump = button('跳转至', () => {
                if (!alive || !sameVersion(M.player.snapshot().track) || !Number.isFinite(previewTime) ||
                    !root.UvUMusicLyrics.preferences().clickSeek) return;
                M.player.seek(previewTime);
                follow.click();
            });
            jump.hidden = true;
            tools.prepend(jump);
            words.addEventListener('scroll', () => {
                if (following || !alive || !words.querySelector('button.um-lyrics-line')) return;
                const bounds = words.getBoundingClientRect();
                const line = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height * .45)?.closest('.um-lyrics-line');
                previewTime = line && words.contains(line) ? lines[Array.prototype.indexOf.call(words.children,line)]?.time : null;
                jump.hidden = !Number.isFinite(previewTime);
                if (!jump.hidden) {
                    jump.textContent = jump.title = '跳转至 ' + clock(previewTime);
                    jump.setAttribute('aria-label',jump.title);
                }
            }, {passive:true});
            words.tabIndex=0; words.setAttribute('aria-label','歌词正文');
            const manual=()=>{following=false;followAt=Date.now()+5000;follow.hidden=false;words.scrollTo({top:words.scrollTop,behavior:'instant'});};words.addEventListener('wheel',manual,{passive:true});words.addEventListener('touchmove',manual,{passive:true});words.addEventListener('keydown',e=>{if(['PageDown','PageUp','ArrowDown','ArrowUp','Home','End'].includes(e.key))manual();});
            const paint=state=>{
                if (!alive || document.hidden || !sameVersion(state.track)) return;
                if(!following&&Date.now()>=followAt){following=true;current=-1;}
                if(following){jump.hidden=true;follow.hidden=true;previewTime=null;}
                const index=root.UvUMusicLyrics.indexAt(lines,state.position),line=lines[index];
                if(line?.words){
                    const elements=words.children[index]?.querySelectorAll('.um-lyrics-word');
                    line.words.forEach((word,i)=>elements?.[i]?.classList.toggle('um-word-current',word.time<=state.position&&state.position<(word.end??line.words[i+1]?.time??Infinity)));
                }
                if(index===current)return;
                const previous=current;
                words.children[current]?.querySelectorAll('.um-word-current').forEach(n=>n.classList.remove('um-word-current'));
                current=index;
                [...words.children].forEach((row,i)=>{
                    row.classList.toggle('current',i===index);
                    if(i===index)row.setAttribute('aria-current','true');else row.removeAttribute('aria-current');
                });
                if(following&&index>=0){
                    const row=words.children[index];
                    // Initial render and distant seeks land immediately. Normal line changes glide inside the lyric region.
                    const smooth=previous>=0&&Math.abs(index-previous)===1&&!root.matchMedia('(prefers-reduced-motion: reduce)').matches;
                    words.scrollTo({top:Math.max(0,words.scrollTop+row.getBoundingClientRect().top-words.getBoundingClientRect().top-words.clientTop-words.clientHeight*.45),behavior:smooth?'smooth':'instant'});
                    follow.hidden=true;
                }
            };
            const playback=el('div',undefined,'um-lyrics-playback'),seek=el('input'),timing=el('div',undefined,'um-timing'),elapsed=el('span'),remaining=el('span'),controls=el('div',undefined,'um-player-controls');
            seek.type='range';seek.min=0;seek.max=1;seek.step=.1;seek.setAttribute('aria-label','播放进度');seek.onchange=()=>M.player.seek(Number(seek.value));timing.append(elapsed,remaining);
            const toggle=button('播放或暂停',()=>M.player.toggle(),'play','um-primary');controls.append(button('上一首',()=>M.player.previous(),'skip-back'),toggle,button('下一首',()=>M.player.next(),'skip-forward'));
            const volume=el('div',undefined,'um-volume'),level=el('input');level.type='range';level.min=0;level.max=1;level.step=.01;level.setAttribute('aria-label','音量');level.oninput=()=>M.player.setVolume(Number(level.value));volume.append(icon('volume-1'),level,icon('volume-2'));
            const bottomTools=el('div',undefined,'um-player-tools');bottomTools.append(button('返回播放器',nowPlaying,'captions'),button('一起听',async()=>{const t=M.player.snapshot().track;if(t)await share(t,true);},'headphones'),button('播放队列',queuePanel,'list-music'));
            playback.append(seek,timing,controls,volume,bottomTools);body.append(playback);
            unsubscribePlayback=M.player.subscribe(state=>{seek.max=state.duration||1;if(document.activeElement!==seek)seek.value=state.position;if(document.activeElement!==level)level.value=state.volume;elapsed.textContent=clock(state.position);remaining.textContent='−'+clock(Math.max(0,state.duration-state.position));toggle.firstChild.src='assets/music/icons/'+(state.playing?'pause':'play')+'.svg';if (state.track && !sameVersion(state.track) && !refreshQueued) {
                refreshQueued = true;
                controller.abort();
                queueMicrotask(() => {
                    refreshQueued = false;
                    if (alive && M.player.snapshot().track) lyricsPanel();
                });
            }});
            void M.lyrics(track, controller.signal).then(data => { if (alive && !controller.signal.aborted) {
                let translation=false;const renderWords=()=>{jump.hidden=true;previewTime=null;lines=root.UvUMusicLyrics.timeline(track,translation?{...data,lyric:data.translation,translation:''}:data);words.replaceChildren();for(const line of lines){const row=el(data.lyricOptions?.clickSeek&&line.time!==null?'button':'span',(line.text||'\u00a0')+(line.translation?'\n'+line.translation:''),'um-lyrics-line');if(line.words?.length){row.replaceChildren();for(const word of line.words)row.append(el('span',word.text,'um-lyrics-word'));if(line.translation)row.append(el('small','\n'+line.translation));}if(row.tagName==='BUTTON'){row.type='button';row.setAttribute('aria-label','跳转至 '+clock(line.time)+' '+line.text);let gesture;row.onpointerdown=e=>{gesture={x:e.clientX,y:e.clientY,time:Date.now(),moved:false};};row.onpointermove=e=>{if(gesture&&Math.hypot(e.clientX-gesture.x,e.clientY-gesture.y)>8)gesture.moved=true;};row.onclick=e=>{if(e.detail!==0&&(!gesture||gesture.moved||Date.now()-gesture.time>600))return;gesture=null;const s=M.player.snapshot();if(sameVersion(s.track))M.player.seek(line.time);};}words.append(row);}if(!lines.some(l=>l.text))words.textContent='暂无歌词';current=-1;paint(M.player.snapshot());};
                if(data.translation)tools.append(button('原文 / 翻译',()=>{translation=!translation;renderWords();}));renderWords();unsubscribe=M.player.subscribe(paint);onVisibility=()=>{if(!document.hidden){current=-1;paint(M.player.readState());}};document.addEventListener('visibilitychange',onVisibility);
            } }).catch(e => { if (alive && !controller.signal.aborted) words.textContent = e.message; });
        }, () => { alive = false; controller.abort();unsubscribe?.();unsubscribePlayback?.();if(onVisibility)document.removeEventListener('visibilitychange',onVisibility); });
    }
    function tutorial() {
        const details = el('details', undefined, 'um-tutorial'); details.append(el('summary', '连接教程'));
        details.append(el('p', '公共源：在上方开启 GD 音乐台后，到搜索页选择“公共源”。个人学习使用，无需部署、登录或填写服务地址；当前接入网易云。搜索结果不保证可播放，遇到限流请稍后再试。'));
        details.append(el('p', '已内置音乐服务时，直接点网易云或 QQ 音乐的“扫码登录”，无需填写地址。未部署时账号登录暂不可用；本地音乐和公共源仍可使用。下面是部署者操作，玩家无需执行。'));
        details.append(el('p', '扫码方式：网易云请用网易云音乐 App；QQ 音乐账号请用 QQ App 的扫一扫授权，同一手机可截图后从相册识别。若平台提示设备环境异常，请停止连续扫码并按官方页面处理。'));
        details.append(el('p', '免费 Render：部署者在 Render 控制台选 New → Blueprint，连接 UvU 仓库并使用根目录 render.yaml，确认方案为 Free。成功后将分配的 HTTPS 地址填入音乐服务配置。免费实例闲置后会休眠，连接时可能需要等待约一分钟；服务重启后需要重新扫码，“记住此设备”不能跨重启保留平台登录。无需执行下面的自建服务器命令。'));
        details.append(el('p', '1. 在支持 Node.js 22 的电脑或服务器中，进入 UvU 仓库目录，执行：'));
        const code = el('pre'); code.append(el('code', 'node services/music-gateway/launch.mjs')); details.append(code);
        details.append(el('p', '2. 命令会安装引擎、首次生成私密配置并启动网关。部署者配置 HTTPS 并验证后，将公开服务地址填入 js/modules/music_config.js 的 endpoint，再更新网页。该文件只放地址，不放密钥。已有 .env 不会被覆盖，修改配置后可用下方命令启动。'));
        const envCode = el('pre'); envCode.append(el('code', 'node --env-file=services/music-gateway/.env services/music-gateway/start.mjs')); details.append(envCode);
        details.append(el('p', '网页和服务在同一台电脑时，可用 http://127.0.0.1:8787 测试。手机上的 127.0.0.1 指手机自身；连接电脑服务请使用配置好的 HTTPS 地址。'));
        details.append(el('p', '3. 玩家选择网易云或 QQ 音乐“扫码登录”，用对应官方 App 确认。同一手机可保存二维码后在官方 App 相册识别（以平台支持为准）。需要自建服务时展开“更换音乐服务”；留空并保存可恢复内置服务。'));
        details.append(el('p', '4. 在搜索中选择来源，或打开账号歌单。一次搜索最多显示 500 首，可细化关键词。歌曲菜单可收藏、分享、邀请一起听；分享前可读取和删改歌词片段。char 根据歌名、歌手与所附歌词回应。'));
        details.append(el('p', '导入歌单：资料库 → 播放列表 → 导入歌单。粘贴网易云或 QQ 音乐的完整歌单链接，先预览，再修改名称并保存。只有数字 ID 时先选择平台；短链接请复制完整链接。预览显示已读数量、服务返回总数及停止原因；中途失败可继续读取失败页，也可明确选择仅保存已读取歌曲，取消不保存。读取歌单需要音乐网关，私密歌单可能需要登录。保存后可在歌单中开启“公共源播放”，不用扫码即可尝试播放。此设置用于全部平台歌曲；网易云按原 ID 读取，QQ 按歌名与歌手匹配，可在歌曲菜单“选择公共音源”对照候选并撤销。已有歌单无需重新导入；公共源不保证每首歌可用。'));
        details.append(el('p', '本地音乐：资料库中点击导入，可一次选择多个音频。文件依次读取，进度显示成功与失败数量；停止或关闭面板会取消后续文件，已经保存的歌曲仍保留。完成后展开失败清单查看文件名和原因，再选择这些文件重试。'));
        details.append(el('p', '角色歌单：资料库 → 角色歌单，或音乐账号 → 角色歌单。选定角色后点击刷新，使用聊天 API 按人设与最近对话推荐歌曲，再到已启用的音乐源匹配真实歌曲；刷新会消耗一次模型请求。先预览歌曲版本，无法唯一匹配时手选版本或跳过；默认保留旧歌单，点击“保存所选版本”后才更新。取消或失败保留旧歌单。可播放全部或单曲播放；歌曲菜单仍可分享、邀请一起听。开启“允许主动邀请一起听”后，该角色可在正常聊天回复时选择歌单歌曲邀请你，点击邀请卡片的播放图标接受，叉号婉拒；接受前不会自动播放。已有有效邀请时不重复邀请，主动邀请至少间隔 30 分钟。关闭开关后不会在普通聊天中加入角色歌单提示。'));
        details.append(el('p', '登录状态保留在音乐服务中。默认会话有效期 24 小时，重启服务后需重新登录。“记住此设备”需要服务配置加密存储，新会话可保留 7 天；已有会话改选项只影响浏览器保存，服务有效期不延长。平台会员、地区、试听与版权限制仍然适用。备份包含歌单资料，不包含账号凭据或本地音频。一起听是与 char 的聊天互动，不代表另一台设备同步播放；后台播放与锁屏控制取决于系统和浏览器。'));
        return details;
    }
    function publicCredit() {
        const line = el('p', undefined, 'um-muted um-public-credit'), link = el('a', 'GD 音乐台');
        link.href = 'https://music.gdstudio.xyz/'; link.target = '_blank'; link.rel = 'noopener noreferrer';
        line.append(document.createTextNode('来源：'), link); return line;
    }
    function accountsPanel(initialTab = 'account') {
        const controller = new AbortController(); let alive = true;
        modal('音乐账号', (body, overlay) => {
            overlay.classList.add('um-settings-sheet');
            const appearanceBox=el('details',undefined,'um-appearance-settings'),choices=el('div',undefined,'um-appearance');appearanceBox.append(el('summary','外观'));
            for(const [value,label]of [['light','白色'],['dark','深色']]){const b=button(label,()=>{appearance=value;try{localStorage.setItem('uvu-music-appearance',value);}catch(_){}applyAppearance();for(const child of choices.children)child.setAttribute('aria-pressed',String(child===b));});b.setAttribute('aria-pressed',String(appearance===value));choices.append(b);}appearanceBox.append(choices);body.append(appearanceBox,button('导入音乐',()=>document.getElementById('um-local-files').click(),'plus'),button('返回小手机',returnToPhone,'house'));
            const publicBox = section('公共音乐'), publicLabel = el('label', undefined, 'um-check um-public-toggle'), publicCheck = el('input');
            publicCheck.type = 'checkbox'; publicCheck.checked = M.settings().publicSources.includes('gd-netease'); publicCheck.setAttribute('aria-label', '启用 GD 音乐台公共源');
            publicLabel.append(publicCheck, document.createTextNode('GD 音乐台 · 网易云'));
            const publicStatus = el('p', '', 'um-muted'); publicStatus.setAttribute('aria-live','polite');
            const playback = publicPlaybackControl(busy => { publicCheck.disabled = busy; if (!busy) publicCheck.checked = M.settings().publicSources.includes('gd-netease'); });
            publicBox.append(publicLabel, playback, publicStatus, publicCredit()); body.append(publicBox);
            publicCheck.onchange = async () => {
                const wanted = publicCheck.checked; publicCheck.disabled = true; playback.querySelector('input').disabled = true;
                try {
                    await M.saveSettings({ publicSources: wanted ? ['gd-netease'] : [] });
                    clearTimeout(debounce); searchController?.abort(); ++searchSequence; searchLoading = false; results = []; hasMore = false; searchError = '';
                    if (wanted) provider = 'gd-netease'; else if (provider === 'gd-netease') provider = 'all';
                    if (tab === 'search') render();
                    if (alive) publicStatus.textContent = wanted ? '已开启。到搜索页选择“公共源”即可使用。' : '已关闭';
                } catch (error) { if (alive) { publicCheck.checked = !wanted; publicStatus.textContent = error.message; } }
                finally { publicCheck.disabled = false; playback.querySelector('input').disabled = false; playback.querySelector('input').checked = M.settings().playbackSource === 'public'; }
            };
            const form = el('form', undefined, 'um-account-form'), label = el('label', '音乐服务地址'), input = el('input'); input.type = 'url'; input.placeholder = M.gateway().defaultEndpoint || 'https://music.example.com'; input.value = M.gateway().customEndpoint; label.append(input);
            const remember = el('label', undefined, 'um-check'), checkbox = el('input'); checkbox.type = 'checkbox'; checkbox.checked = M.settings().remember; remember.append(checkbox, document.createTextNode('记住此设备'));
            const output = el('p', '', 'um-muted'); output.setAttribute('aria-live', 'polite'); const accounts = el('div', undefined, 'um-accounts');
            const hostingNote = el('p', '', 'um-muted um-hosting-note'); hostingNote.hidden = true;
            const accountBox = section('账号音乐'), service = el('details', undefined, 'um-gateway-settings'), serviceTitle = el('summary', M.settings().endpoint ? '更换音乐服务' : '配置音乐服务');
            form.append(label, button('保存并连接', () => connect())); form.onsubmit = e => { e.preventDefault(); void connect(); };
            service.append(serviceTitle, form); accountBox.append(remember, accounts, output, hostingNote, service);
            const libraryActions=el('div',undefined,'um-account-library');libraryActions.append(button('导入歌单',()=>importPlaylistPanel(),'list-plus'),button('角色歌单',()=>characterPlaylistPanel(),'headphones'));accounts.after(libraryActions);
            body.prepend(accountBox);
            const clearCache=button('清理缓存',()=>{M.clearMetadataCache();toast('已清理歌词与公共源临时数据');},undefined,'um-text-button'),clearRecent=button('清空播放记录',async()=>{await M.clearRecent();render();},undefined,'um-text-button');
            const accountPane=el('div',undefined,'um-settings-pane'),publicPane=el('div',undefined,'um-settings-pane'),tablist=el('div',undefined,'um-settings-tabs');
            accountPane.append(...[...body.children].filter(child=>child!==publicBox));publicPane.append(publicBox,clearCache,clearRecent);
            tablist.setAttribute('role','tablist');tablist.setAttribute('aria-label','音乐设置分类');
            const panes=[accountPane,publicPane],tabs=[];
            function selectTab(index,focus=false){panes.forEach((pane,i)=>pane.hidden=i!==index);tabs.forEach((tab,i)=>{tab.setAttribute('aria-selected',String(i===index));tab.tabIndex=i===index?0:-1;});body.scrollTop=0;if(focus)tabs[index].focus();}
            for(const [index,name] of ['账号音乐','公共音乐'].entries()){
                const tab=button(name,()=>selectTab(index));tab.id='um-settings-tab-'+index;tab.setAttribute('role','tab');
                panes[index].setAttribute('role','tabpanel');panes[index].setAttribute('aria-labelledby',tab.id);tabs.push(tab);tablist.append(tab);
                tab.addEventListener('keydown',event=>{const next={ArrowRight:(index+1)%2,ArrowLeft:(index+1)%2,Home:0,End:1}[event.key];if(next!==undefined){event.preventDefault();selectTab(next,true);}});
            }
            const help=el('div',undefined,'um-settings-help'),guide=tutorial();guide.open=true;guide.querySelector('summary').hidden=true;
            help.append(el('h3','使用说明'),el('p','公共音乐仅供个人学习、非商业使用；每 5 分钟最多 50 次请求。','um-muted'),guide);help.hidden=true;
            const head=overlay.querySelector('.um-sheet-head'),helpButton=button('使用说明',()=>{
                const show=help.hidden;help.hidden=!show;tablist.hidden=show;panes.forEach((pane,i)=>pane.hidden=show||tabs[i].getAttribute('aria-selected')!=='true');
                helpButton.setAttribute('aria-label',show?'返回音乐设置':'使用说明');helpButton.title=show?'返回音乐设置':'使用说明';body.scrollTop=0;
            },undefined,'um-icon um-settings-help-button');helpButton.innerHTML=root.UvULucide?.['circle-help']||'?';head.insertBefore(helpButton,head.lastElementChild);
            head.after(tablist);body.append(accountPane,publicPane,help);selectTab(initialTab==='public'?1:0);
            checkbox.onchange = async () => {
                checkbox.disabled = true;
                try { await M.saveSettings({ remember: checkbox.checked }); }
                catch (e) { if (alive) { checkbox.checked = M.settings().remember; output.textContent = e.message; } }
                finally { checkbox.disabled = false; }
            };
            let refreshAccountPresentation = () => {};
            function drawAccounts(data = { accounts: [] }) {
                accounts.replaceChildren();
                for (const p of ['netease', 'qq']) {
                    const account = data.accounts.find(a => a.provider === p), row = el('div', undefined, 'um-account'), copy = el('div'); copy.append(el('strong', names[p]), el('small', account?.loggedIn ? account.user?.name || '已登录' : '未登录')); row.append(copy);
                    if (account?.loggedIn) row.append(button('歌单', () => cloudPlaylists(p)), button('退出', async () => { await M.logout(p); if (alive) await refresh(); }, 'log-out'));
                    else {
                        const login = button('扫码登录', async () => { await M.saveSettings({ remember: checkbox.checked }); if (alive) qrPanel(p); });
                        login.disabled = !M.settings().endpoint; row.append(login);
                    }
                    accounts.append(row);
                }
                refreshAccountPresentation();
            }
            async function refresh() {
                const endpoint = M.settings().endpoint;
                const health = await M.connect(controller.signal);
                if (!alive || M.settings().endpoint !== endpoint) return;
                if (!health.ok || health.ready === false) throw new Error('服务已连接，平台引擎尚未安装，请由部署者检查部署日志');
                const data = await M.accounts(controller.signal);
                if (alive && M.settings().endpoint === endpoint && !connecting) displayConnection(health, data);
            }
            function displayConnection(health, data) {
                hostingNote.hidden = health.deployment?.ephemeral !== true;
                hostingNote.textContent = hostingNote.hidden ? '' : '免费服务重启后需重新扫码登录';
                drawAccounts(data);
            }
            let connecting = false;
            async function connect() {
                if (connecting) return; connecting = true; output.textContent = '正在连接…';
                try {
                    const oldEndpoint = M.settings().endpoint;
                    const connection = await M.switchGateway(input.value.trim(), checkbox.checked, controller.signal);
                    if (oldEndpoint !== M.settings().endpoint) {
                        if (tab === 'search' && query) void runSearch(true);
                        else {
                            searchController?.abort();
                            ++searchSequence;
                            searchLoading = false;
                            results = [];
                            searchPages.clear();
                            hasMore = false;
                        }
                    }
                    if (!alive) return;
                    displayConnection(connection.health, connection.accounts);
                    output.textContent = '';
                    serviceTitle.textContent = '更换音乐服务';
                    service.open = true;
                }
                catch (e) { if (alive) output.textContent = e.message; }
                finally { connecting = false; }
            }
            root.UvUGeminiPanels?.accounts({body,overlay,help,helpButton,accounts,accountBox,onAccounts:fn=>{refreshAccountPresentation=fn;}});
            drawAccounts();
            if (M.settings().endpoint) {
                output.textContent = '正在连接音乐服务…';
                void refresh().then(() => { if (alive) output.textContent = ''; }).catch(e => { if (alive) output.textContent = '音乐服务连接失败：' + e.message; });
            }
            else output.textContent = '音乐登录服务尚未部署';
        }, () => { alive = false; controller.abort(); });
    }
    function qrPanel(p) {
        let alive = true, timer,onVisibility; const controller = new AbortController();
        modal(names[p] + ' · 扫码登录', body => {
            const area = el('div', undefined, 'um-qr'), status = el('p', '正在连接音乐服务…'); status.setAttribute('aria-live', 'polite'); body.append(area, status);
            void (async () => {
                try {
                    const health = await M.connect(controller.signal); if (!alive) return;
                    if (!health.ok || health.ready === false) throw new Error('音乐平台引擎尚未就绪，请稍后重试或联系部署者');
                    status.textContent = '正在获取二维码…';
                    const qr = await M.createQR(p, controller.signal); if (!alive) return;
                    if (/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(qr.image || '') && qr.image.length < 600000) { const image = el('img'); image.src = qr.image; image.alt = names[p] + ' 登录二维码'; area.append(image); }
                    else if (qr.url && root.qrcode) { const value = new URL(qr.url); const allowed = p === 'netease' ? ['music.163.com'] : ['y.qq.com', 'ssl.ptlogin2.qq.com', 'xui.ptlogin2.qq.com']; if (value.protocol !== 'https:' || !allowed.includes(value.hostname) || qr.url.length > 2000) throw new Error('登录二维码地址无效'); const code = root.qrcode(0, 'M'); code.addData(qr.url); code.make(); area.innerHTML = code.createSvgTag({ cellSize: 4, margin: 4, scalable: true }); }
                    else throw new Error('服务没有返回有效二维码');
                    const scanner = p === 'qq' ? 'QQ App' : '网易云音乐 App';
                    const scanHint = '请用' + scanner + '的扫一扫识别二维码';
                    status.textContent = scanHint;
                    body.append(el('p', p === 'qq' ? '此码用于 QQ 账号授权；请在 QQ 的扫一扫中选择相册识别。' : '若提示设备环境异常，请先停止扫码，按网易云页面提示处理后再试。', 'um-muted'));
                    let failures = 0,polling=false,terminal=false;
                    const poll = async () => {
                        if (!alive||terminal||polling||document.hidden) return;
                        if (Date.now() >= qr.expiresAt) { terminal=true;status.textContent = '二维码已过期，请重新获取'; body.append(button('重新获取', () => qrPanel(p))); return; }
                        polling=true;try {
                            const data = await M.pollQR(p, qr.id, controller.signal); if (!alive) return;
                            if (data.status === 'authorized') { terminal=true;toast('登录成功'); accountsPanel(); return; }
                            if (data.status === 'expired') { terminal=true;status.textContent = '二维码已过期'; body.append(button('重新获取', () => qrPanel(p))); return; }
                            failures = 0; status.textContent = data.status === 'scanned' ? '已扫码，请在' + scanner + '确认' : scanHint; timer = setTimeout(poll, 2500);
                        } catch (e) {
                            if (!alive || controller.signal.aborted) return;
                            if (['unauthorized', 'qr_expired', 'invalid_qr'].includes(e.code) || [400, 401, 403, 404, 409].includes(e.status)) { terminal=true;status.textContent = e.message; body.append(button('重新获取', () => qrPanel(p))); return; }
                            status.textContent = '查询暂时失败：' + e.message;
                            if (++failures <= 4 && Date.now() < qr.expiresAt) { status.textContent += '，正在重试…'; timer = setTimeout(poll, Math.min(10000, 1500 * 2 ** failures)); }
                            else {terminal=true;body.append(button('继续查询', event => { event?.currentTarget?.remove(); failures = 0;terminal=false;void poll(); }));}
                        }finally{polling=false;}
                    }; onVisibility=()=>{clearTimeout(timer);if(!document.hidden)void poll();};document.addEventListener('visibilitychange',onVisibility);timer = setTimeout(poll, 2000);
                } catch (e) { if (alive) status.textContent = e.message; }
            })();
        }, () => { alive = false; clearTimeout(timer);if(onVisibility)document.removeEventListener('visibilitychange',onVisibility);controller.abort(); });
    }
    function cloudPlaylists(p) {
        const controller = new AbortController(); let alive = true;
        modal(names[p] + ' · 我的歌单', body => { const status = el('p', '正在读取…', 'um-muted'); body.append(status); void M.playlists(p, controller.signal).then(data => { if (!alive) return; status.textContent = data.playlists.length ? '' : '暂无歌单'; data.playlists.forEach(item => body.append(button(item.name, () => openPlaylist(item, p), undefined, 'um-wide'))); }).catch(e => { if (alive) status.textContent = e.message; }); }, () => { alive = false; controller.abort(); });
    }
    function open(target) { shareTarget = target || null; if (typeof switchScreen === 'function') switchScreen('uvu-music-screen'); else { document.querySelectorAll('.screen.active').forEach(n => n.classList.remove('active')); screen.classList.add('active'); } render(); if(tab==='home')void refreshRecommendations(false); }
    function mount() {
        if (screen) return; screen = el('div', undefined, 'screen'); screen.id = 'uvu-music-screen';
        main = el('main', undefined, 'um-main'); mini = el('div', undefined, 'um-mini'); mini.hidden = true;
        const nav = el('nav', undefined, 'um-nav'), navWrap = el('div', undefined, 'um-nav-wrap'); nav.setAttribute('aria-label', '音乐导航'); navWrap.append(nav);
        for (const [id, title, image] of [['home', '主页', 'house'],['discover','新发现','layout-grid'],['radio','广播','radio'], ['library', '资料库', 'library-big'], ['search', '搜索', 'search']]) { const b = button(title, () => { clearTimeout(debounce); selectTab(id); if (id === 'search' && query && !results.length && !searchLoading) void runSearch(true); }, image); b.dataset.umTab = id; b.append(el('span', title)); nav.append(b); }
        const file = el('input'); file.id = 'um-local-files'; file.type = 'file'; file.accept = 'audio/*'; file.multiple = true; file.hidden = true; file.onchange = async () => { const files = [...file.files]; file.value = ''; await importFiles(files); };
        const bottom=el('div',undefined,'um-bottom');bottom.append(mini,navWrap);screen.append(main,bottom,file); (document.querySelector('.phone-screen') || document.body).append(screen);
        M.player.subscribe(updateMini); root.addEventListener('music-state', event => {
            const state = event.detail, signature = (state?.track ? M.key(state.track) : '') + ':' + Boolean(state?.playing), changed = signature !== playbackSignature; playbackSignature = signature;
            if (screen.classList.contains('active') && tab !== 'search' && (renderedLibrary !== librarySource() || recommended.scope && recommended.scope!==recommendationScope() || tab === 'home' && changed)) render();
        });
        root.addEventListener('music-chat-state', () => { if (screen.classList.contains('active') && tab === 'home') render(); });
        document.addEventListener('click', event => { if (event.target.closest?.('#share-music-btn')) { event.preventDefault(); const target = typeof captureChatSendTarget === 'function' ? captureChatSendTarget() : null; open(target?.type === 'private' ? target : null); } if (event.target.closest?.('[data-target="uvu-music-screen"]')) { shareTarget = null; render(); if(tab==='home')void refreshRecommendations(false); } });
        render();
    }
    root.UvUMusicUI = { open, nowPlaying, accounts: accountsPanel, close: closeSheet, mount, queue:queuePanel, trackMenu, characterPlaylist:characterPlaylistPanel,tools:musicTools,playbackSettings,loadPanel };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})(window);
