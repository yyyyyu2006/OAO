import { connectRoom } from './remote.js?v=oao-c1';
import { openCinema, listCinema, saveMovie, deleteMovie, clearCinema, saveProgress, playbackKey, newId, exportCinema, importCinema } from './storage.js';
import { parseLink, parseCues, currentCues, captureVideo, captureImage, mountEmbed, similarFrame } from './media.js?v=oao-review-b1';
import { identity, identityCurrent, makeSession, watchTick, startTurn, cancelTurn, WATCH_INTERVAL } from './session.js';
import { cinemaSystem, cinemaService, requestComment, reportsUnsupportedVision, safeRequestError, retryDelay } from './ai.js';
import { getCinemaSpace, storeTicket, ticketStatus, syncTicket } from './sync.js';

const stamp = sec => {
    const n = Math.floor(Math.max(0,sec || 0)), pad = value => String(value).padStart(2,'0');
    return (n >= 3600 ? pad(Math.floor(n/3600))+':' : '')+pad(Math.floor(n/60)%60)+':'+pad(n%60);
};
const nameOf = chat => chat?.remarkName || chat?.realName || chat?.name || 'TA';
const icon = (name, size = 18) => '<svg width="'+size+'" height="'+size+'" viewBox="0 0 24 24" aria-hidden="true"><use href="#lucide-'+name+'"></use></svg>';
function element(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    if (tag === 'button') node.type = 'button';
    return node;
}
function avatar(node,name,src) {
    node.textContent = name.slice(0,1);
    if (!/^data:image\/(?:png|jpeg|webp|gif);base64,|^blob:/.test(src || '')) return;
    const image = element('img');
    image.alt = '';
    image.src = src;
    node.replaceChildren(image);
}
const isEmbed = s => s.movie.source === 'embed';
const visual = s => !!(!s.visionUnsupported && s.service.vision);
const readable = s => visual(s) && !isEmbed(s) && !s.frameUnavailable;
const sourceLabel = {file:'本地视频',direct:'视频直链',youtube:'YouTube · 手动贴帧',bilibili:'B站 · 手动贴帧'};
const destinationLabel = {memory:'记忆日记',couple:'情侣空间'};

export async function createCinema(root, options) {
    const lifetime = new AbortController(), {signal} = lifetime;
    const [markup, storage] = await Promise.all([
        fetch(new URL('./view.html?v=oao-c1',import.meta.url)).then(response => {
            if (!response.ok) throw new Error('影院界面加载失败');
            return response.text();
        }),
        openCinema()
    ]);
    if (!options.isActive()) return null;
    const style = element('link');
    style.rel = 'stylesheet';
    style.href = new URL('../../../css/modules/cinema.css?v=oao-c1', import.meta.url);
    const styled = new Promise((resolve, reject) => {
        style.addEventListener('load', resolve, { once: true });
        style.addEventListener('error', () => {
            style.remove();
            reject(new Error('影院样式加载失败'));
        }, { once: true });
    });
    root.append(style);
    await styled;
    if (!options.isActive()) { style.remove(); return null; }
    const view = element('template');
    view.innerHTML = markup;
    root.append(view.content);
    // Older cached cinema entry scripts still need the checkbox in the shared template.
    root.getElementById('vision-consent')?.remove();

    const byId = id => root.getElementById(id);
    const on = (id, event, fn) => byId(id).addEventListener(event,fn,{signal});
    const set = (id,value) => { const node = byId(id); if (node.textContent !== value) node.textContent = value; };
    const video = byId('real-video');
    let iframe = byId('embed-frame');
    const files = new Map(), directUrls = new Map();
    let room, pending, picker, review, toastTimer, renderId = 0, intent = 0, filter = 'all', addMode = 'local';
    const active = () => !signal.aborted && options.isActive();
    const live = s => !!s && active() && room === s && !s.controller.signal.aborted && identityCurrent(s.owner);
    const owner = () => identity(globalThis.db.characters.find(chat => String(chat.id) === byId('companion-select').value));
    function toast(text) {
        if (!active()) return;
        set('toast',text);
        const node = byId('toast');
        node.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => node.classList.remove('show'),3000);
    }
    function showRoom(show) {
        byId('view-room').classList.toggle('active',show);
        byId('view-cinema').classList.toggle('active',!show);
        options.setRoom(show);
    }
    async function lobby() {
        const id = ++renderId, select = byId('companion-select'), before = select.value;
        const chats = globalThis.db.characters;
        select.replaceChildren(...chats.map(chat => new Option(nameOf(chat),String(chat.id))));
        if (chats.some(chat => String(chat.id) === before)) select.value = before;
        select.disabled = !chats.length;
        const current = owner(), chat = current?.chat, name = chat ? nameOf(chat) : '暂无陪看角色';
        avatar(byId('lobby-avatar'),name,chat?.avatar);
        select.title = name;
        set('lobby-char-note',chat ? '本地影片可每 60 秒看一眼画面' : '添加私聊角色后即可一起看片');
        try {
            const [movies,tickets] = await listCinema(storage,current);
            const statuses = await Promise.all(tickets.map(ticket => ticketStatus(storage,ticket)));
            const progress = current ? await storage.playback.where('[characterId+archiveId+movieId]')
                .between([current.characterId,current.archiveId,Dexie.minKey],[current.characterId,current.archiveId,Dexie.maxKey],true,true).toArray() : [];
            if (!active() || id !== renderId) return;
            const recent = progress.sort((a,b) => b.updatedAt-a.updatedAt).find(row => !row.completed && row.positionSec > 0 && movies.some(movie => movie.id === row.movieId));
            const featured = movies.find(movie => movie.id === recent?.movieId) || movies[0];
            const featuredButton = byId('featured-movie-btn');
            featuredButton.hidden = !featured;
            featuredButton.querySelector('.featured-title').textContent = featured?.title || '';
            featuredButton.querySelector('.featured-desc > span').textContent = recent ? '继续上次放映' : '双人场次';
            featuredButton.onclick = () => featured && openTicket(featured);
            const list = byId('movie-list'), history = byId('history-list');
            list.replaceChildren();
            history.replaceChildren();
            for (const movie of movies.filter(item => filter === 'all' || item.source === filter)) {
                const entry = element('div','movie-entry'), row = element('button','movie-row'), info = element('div','movie-info');
                const thumb = element('div','movie-thumb movie-thumb-fallback');
                thumb.innerHTML = icon(movie.source === 'embed' ? 'link-2' : 'film',22);
                const reopen = movie.kind === 'file' && !files.has(movie.id) || movie.kind === 'direct' && !movie.url && !directUrls.has(movie.id);
                info.append(element('div','movie-name',movie.title),element('div','movie-sub',reopen ? '重新选择来源可续播' : sourceLabel[movie.kind]));
                row.append(thumb,info);
                row.insertAdjacentHTML('beforeend',icon('chevron-right'));
                row.onclick = () => openTicket(movie);
                const remove = element('button','icon-btn');
                remove.setAttribute('aria-label','移除 '+movie.title);
                remove.innerHTML = icon('x',15);
                remove.onclick = async () => {
                    if (!confirm('移除这部影片及其字幕和续播进度？已保存票根会保留。')) return;
                    try {
                        await deleteMovie(storage,movie.id);
                        files.delete(movie.id); directUrls.delete(movie.id);
                        if (active()) lobby();
                    } catch { toast('未能移除影片，请重试'); }
                };
                entry.append(row,remove); list.append(entry);
            }
            if (!list.childElementCount) list.append(element('p','draft-note','片单还没有这类影片。'));
            tickets.forEach((ticket,index) => {
                const row = element('button','stub-mini ticket-row'), info = element('div');
                info.append(element('div','stub-mini-title',ticket.title),
                    element('div','stub-mini-meta',ticket.character+' · '+(ticket.unmeasured ? '时长未测量' : stamp(ticket.seconds))));
                const state = Object.values(statuses[index]);
                row.append(info,element('span','stub-sync-state',state.some(value => value !== 'written') ? '待同步' : state.length ? '已同步' : '已留档'));
                row.onclick = () => showReview(ticket,current,false);
                history.append(row);
            });
            if (!tickets.length) history.append(element('p','draft-note','散场后，纪念票根会留在这里。'));
        } catch { toast('片单暂时无法读取，请重新进入影院'); }
    }

    function setAddMode(mode) {
        addMode = mode;
        root.querySelectorAll('[data-add-mode]').forEach(button => {
            const selected = button.dataset.addMode === mode;
            button.classList.toggle('active',selected);
            button.setAttribute('aria-pressed',String(selected));
        });
        byId('add-local-fields').style.display = mode === 'local' ? 'flex' : 'none';
        byId('add-embed-fields').style.display = mode === 'embed' ? 'flex' : 'none';
    }
    function openAdd(mode,restore = null) {
        const dialog = byId('add-movie-dialog');
        if (dialog.open) return;
        for (const id of ['local-video-input','embed-url-input','new-movie-title','subtitle-file','movie-description']) byId(id).value = '';
        byId('subtitle-offset').value = '0';
        byId('new-movie-title').value = restore?.title || '';
        byId('movie-description').value = restore?.description || '';
        dialog.restoreMovie = restore;
        dialog.addIntent = ++intent;
        set('add-error','');
        setAddMode(mode);
        dialog.showModal();
    }
    function setFilter(value) {
        filter = value;
        root.querySelectorAll('[data-filter]').forEach(node => {
            node.classList.toggle('active',node.dataset.filter === value);
            node.setAttribute('aria-pressed',String(node.dataset.filter === value));
        });
    }

    async function openTicket(movie) {
        const current = owner();
        if (!current) return toast('先在 OAO 添加一个私聊角色');
        if (movie.kind === 'file' && !files.has(movie.id)) {
            picker = movie;
            byId('reopen-video').click();
            return;
        }
        if (movie.kind === 'direct' && !movie.url && !directUrls.has(movie.id)) { openAdd('embed',movie); return; }
        const ticketIntent = ++intent;
        try {
            const [subtitle,resume] = await Promise.all([storage.subtitles.get(movie.id),storage.playback.get(playbackKey(current,movie.id))]);
            if (!active() || ticketIntent !== intent || !identityCurrent(current) || owner()?.chat !== current.chat) return;
            const service = cinemaService();
            const opening = current.chat.bilingualModeEnabled ? '灯暗了。一起看看吧。' : '我坐你旁边。开场了。';
            pending = {movie,owner:current,subtitle,resume,service};
            set('ticket-movie-name',movie.title);
            set('ticket-guests',(current.chat.myName || '你')+' & '+nameOf(current.chat));
            set('ticket-time',new Date().toLocaleString('zh-CN',{hour12:false}));
            set('ticket-number','NO. '+new Date().toLocaleDateString('sv-SE').replaceAll('-',''));
            set('ticket-source',!service.vision ? '文字陪看' : movie.source === 'embed' ? '外链 · 手动贴帧' : '每 60 秒看一眼');
            set('ticket-opening-line',opening);
            if (!byId('ticket-dialog').open) byId('ticket-dialog').showModal();
        } catch { toast('入场票根暂时无法打开，请重试'); }
    }


    function progress(s) {
        if (!identityCurrent(s.owner) || !s.measured || !Number.isFinite(s.time)) return;
        const {characterId,archiveId} = s.owner;
        saveProgress(storage,{characterId,archiveId,movieId:s.movie.id,positionSec:s.time,durationSec:s.duration,
            sessionStartedAt:s.startedAt,updatedAt:Date.now(),completed:s.completed === true}).catch(() => { if (live(s)) toast('续播进度暂未保存'); });
    }
    function closeFramePanel() {
        byId('paste-frame-dialog').hidden = true;
        byId('capture-look-btn').setAttribute('aria-expanded','false');
    }
    function leave() {
        const s = room;
        if (!s) return;
        stopRemote();
        byId('remote-dialog').close();
        set('remote-status','');
        byId('remote-version').value='';
        byId('remote-buffer').checked=false;
        room = null;
        clearInterval(s.timer);
        s.controller.abort();
        cancelTurn(s);
        progress(s);
        for (const url of s.images) URL.revokeObjectURL(url);
        video.pause();
        video.removeAttribute('src');
        video.load();
        if (s.objectURL) URL.revokeObjectURL(s.objectURL);
        if (s.embed) {
            s.embed.close();
            const fresh = iframe.cloneNode(false);
            iframe.replaceWith(fresh);
            iframe = fresh;
        }
        closeFramePanel();
        byId('danmaku-layer').replaceChildren();
        byId('comment-feed').replaceChildren();
    }
    function returnLobby() {
        leave();
        if (byId('sync-dialog').open) byId('sync-dialog').close();
        showRoom(false);
        lobby();
    }
    const warning = value => set('room-warning',value);
    function playVideo(s) {
        video.play().catch(error => {
            if (live(s) && error.name !== 'AbortError') warning('点银幕下方的播放按钮重试，或重新选择可播放的视频。');
        });
    }
    function enter(ticket) {
        const s = room = makeSession(ticket.movie,ticket.owner,{
            subtitle:ticket.subtitle, service:ticket.service,
            system:cinemaSystem(ticket.owner.chat), auto:!!ticket.service.vision && ticket.movie.source !== 'embed',
            movieName:nameOf(ticket.owner.chat), resume:ticket.resume?.completed ? 0 : ticket.resume?.positionSec || 0, measured:false
        });
        byId('watch-pace').value = String(WATCH_INTERVAL);
        showRoom(true);
        set('room-movie-title',s.movie.title);
        set('room-status-sub',s.movieName+' · 05排 07座 & 08座');
        warning('');
        set('room-preview-note',s.movie.description);
        byId('room-preview-note').hidden = !s.movie.description;
        byId('comment-input').value = '';
        byId('player-controls').hidden = isEmbed(s);
        video.hidden = isEmbed(s);
        iframe.style.display = isEmbed(s) ? 'block' : 'none';
        byId('playback-only').hidden = true;
        byId('original-link').hidden = !isEmbed(s);
        const stage = byId('screen-stage');
        if (isEmbed(s)) {
            stage.dataset.platform = s.movie.kind;
            byId('original-link').href = s.movie.url;
            warning('用原播放器控制。贴图时可填写片中时间。');
            s.embed = mountEmbed(iframe,s.movie,{isLive:() => live(s),onError:warning});
        } else {
            delete stage.dataset.platform;
            s.objectURL = s.movie.kind === 'file' ? URL.createObjectURL(files.get(s.movie.id)) : '';
            if (s.movie.kind === 'direct') video.crossOrigin = 'anonymous'; else video.removeAttribute('crossorigin');
            video.playbackRate = 1;
            video.src = s.objectURL || s.movie.url || directUrls.get(s.movie.id);
            playVideo(s);
        }
        addMessage(s,'opening',ticket.opening,null,null);
        update(s);
        s.timer = setInterval(() => tick(s),250);
    }

    function update(s) {
        if (!live(s)) return;
        const playing = !isEmbed(s) && !video.paused && !video.ended && !video.error;
        set('play-pause-label',playing ? '暂停' : '播放');
        const symbol = '#lucide-'+(playing ? 'pause' : 'play');
        const playerIcon = byId('play-pause-btn').querySelector('use');
        if (playerIcon.getAttribute('href') !== symbol) playerIcon.setAttribute('href',symbol);
        const range = byId('seek-slider');
        if (Number(range.max) !== s.duration) range.max = s.duration;
        if (!s.scrubbing && Math.floor(Number(range.value)) !== Math.floor(s.time)) range.value = s.time;
        set('time-current',stamp(s.time));
        set('time-total',s.duration ? stamp(s.duration) : '—');
        set('speed-btn',s.speed+'x');
        for (const [id,value] of [['toggle-sub-btn',s.captions],['toggle-danmaku-btn',s.bullets]]) {
            const button = byId(id);
            button.classList.toggle('on',value);
            if (button.getAttribute('aria-pressed') !== String(value)) button.setAttribute('aria-pressed',String(value));
        }
        const line = s.captions && !isEmbed(s) && video.readyState >= 2 && !video.error ? currentCues(s.subtitle,s.time) : '';
        byId('subtitle-line').style.display = line ? 'block' : 'none';
        const caption = byId('subtitle-line').firstElementChild;
        if (caption.textContent !== line) caption.textContent = line;
        if (line && byId('danmaku-layer').childElementCount) {
            const edge = byId('subtitle-line').getBoundingClientRect().top - 4;
            for (const node of [...byId('danmaku-layer').children]) {
                if (node.getBoundingClientRect().bottom > edge) node.remove();
            }
        }
        const capture = readable(s);
        set('capture-look-label',capture ? '拉TA看这幕' : visual(s) ? '贴一帧给TA看' : '聊聊这一幕');
        byId('watch-pace').hidden = !capture || !s.auto;
        byId('auto-vision-switch').hidden = !capture;
        byId('auto-vision-switch').setAttribute('aria-label','每 '+(s.pace || WATCH_INTERVAL)+' 秒自动看一眼开关');
        byId('auto-vision-switch').setAttribute('aria-checked',String(s.auto && capture));
        byId('trigger-auto-now-btn').hidden = !capture || !s.auto;
        byId('trigger-auto-now-btn').disabled = !!s.turn || !playing || s.waiting || video.seeking || document.hidden;
        set('vision-status-text',s.turn ? (s.turn.preparing ? '正在处理画面…' : 'TA 正在回应…')
            : !visual(s) ? '文字陪看' : !capture ? '可手动贴截图' : !s.auto ? '自动看画面已关闭'
            : (playing && !s.waiting && !document.hidden ? '下次看画面 ' : '暂停计时 · 剩余 ')+Math.ceil(s.left)+' 秒');
    }

    function tick(s) {
        if (!live(s)) {
            if (room === s && active()) { returnLobby(); toast('角色或存档已切换，已退出原放映厅'); }
            return;
        }
        const sample = s.embed?.read();
        if (sample && s.resume && sample.duration) { s.embed.seek(Math.min(s.resume,Math.max(0,sample.duration-.1))); s.resume = 0; }
        if (sample && Number.isFinite(sample.duration) && sample.duration > 0) {
            s.measured = true; s.time = sample.time; s.duration = sample.duration;
        }
        const playing = isEmbed(s) ? s.measured && !!sample?.playing : !video.paused && !video.ended &&
            !video.seeking && !s.waiting && !s.scrubbing && video.readyState >= 2;
        if (!isEmbed(s) && video.readyState >= 1) s.time = video.currentTime;
        const auto = s.auto && readable(s) && !s.turn && Date.now() >= (s.retryAt || 0);
        const due = watchTick(s,performance.now(),s.time,playing && !document.hidden && !s.reviewing,auto);
        if (due) turn(s,{text:'看一眼正在播的这一幕，想说话时轻声评论。',mode:'video',automatic:true});
        if (s.measured && Date.now()-(s.savedAt || 0) > 12000) { s.savedAt = Date.now(); progress(s); }
        update(s);
    }
    function addMessage(s,role,text,blob,time,pending = false) {
        const feed = byId('comment-feed'), row = element('div','msg-row '+(role === 'user' ? 'user' : 'ai'));
        const body = element('div','msg-body'), meta = element('div','msg-meta tabular');
        const who = role === 'user' ? (s.owner.chat.myName || '你') : s.movieName;
        const bubble = element('div','msg-bubble',text), profile = element('div','msg-avatar');
        const nearBottom = feed.scrollHeight-feed.scrollTop-feed.clientHeight < 64;
        if (!pending) {
            s.messages.push({id:newId(),role,text,time});
            if (s.messages.length > 200) s.messages.shift();
            if (role !== 'opening') s.interactions = (s.interactions || 0)+1;
        }
        avatar(profile,who,role === 'user' ? s.owner.chat.myAvatar : s.owner.chat.avatar);
        meta.append(element('span','',who),element('span','',time === null ? '未标时间' : stamp(time)));
        if (pending) meta.append(element('span','','发送中'));
        if (blob) {
            const preview = element('div','msg-frame-preview'), image = element('img');
            image.src = URL.createObjectURL(blob);
            s.images.push(image.src);
            if (s.images.length > 12) URL.revokeObjectURL(s.images.shift());
            image.alt = '这一幕的缩略图';
            image.onerror = () => preview.remove();
            preview.append(image); bubble.append(preview);
        }
        body.append(meta,bubble); row.append(profile,body); feed.append(row);
        if (feed.childElementCount > 200) feed.firstElementChild.remove();
        if (nearBottom || role === 'user') feed.scrollTop = feed.scrollHeight;
        return row;
    }
    function bullet(s,text) {
        if (isEmbed(s) || !s.bullets || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        const layer = byId('danmaku-layer');
        const lane = [0,1].find(i => !layer.querySelector('[data-lane="'+i+'"]'));
        if (lane === undefined) return;
        const node = element('div','danmaku-item',text.slice(0,42));
        node.dataset.lane = lane;
        node.style.top = (lane*29+4)+'px';
        layer.append(node);
        const stage = byId('screen-stage').getBoundingClientRect();
        const subtitle = byId('subtitle-line').getBoundingClientRect();
        const edge = subtitle.height ? subtitle.top - 4 : stage.bottom - stage.height * .18;
        if (node.getBoundingClientRect().bottom > edge) { node.remove(); return; }
        node.style.setProperty('--travel',(layer.clientWidth+node.offsetWidth)+'px');
        node.addEventListener('animationend',() => node.remove(),{once:true});
    }

    function currentTime(s) {
        if (isEmbed(s)) return s.embed?.read()?.time ?? null;
        return video.readyState >= 1 ? video.currentTime : null;
    }
    async function turn(s,{text,mode,file,time = currentTime(s),automatic = false,input = false,trial = false}) {
        if (!live(s) || s.reviewing) return;
        if (s.turn?.automatic && !automatic) {
            cancelTurn(s,true);
            await s.turn.done;
        }
        if (!live(s) || s.reviewing || automatic && (document.hidden || video.paused || video.seeking || s.waiting || !s.auto)) return;
        if (mode === 'image' && !visual(s)) return toast('本场未开启图片发送，可用文字描述这幕');
        if (Date.now() < (s.retryAt || 0)) return toast('服务请求太频繁，稍后再发');
        if (!s.service.text && !s.service.vision) return toast('配置模型后即可在影院陪聊');
        const job = startTurn(s,automatic);
        if (!job) { if (!automatic) toast('等 TA 回完这句再发'); return; }
        const jobSignal = job.controller.signal;
        const current = () => live(s) && s.turn === job && s.sessionToken === job.sessionToken && !jobSignal.aborted &&
            (!automatic || !document.hidden && s.auto && !video.paused && !video.seeking && !s.waiting);
        const timer = setTimeout(() => job.controller.abort('timeout'),20000);
        job.samplingVideo = mode === 'video' && readable(s);
        job.preparing = mode === 'image' || job.samplingVideo;
        s.left = s.pace || WATCH_INTERVAL;
        const draft = automatic ? null : addMessage(s,'user',text,null,time,true);
        update(s);
        job.done = (async () => {
            let blob, sample;
            try {
                try {
                    if (mode === 'image') blob = await captureImage(file,jobSignal);
                    if (job.samplingVideo) {
                        if (document.hidden) return;
                        if (automatic && !trial) sample = {};
                        const frame = await captureVideo(video,jobSignal,sample);
                        if (document.hidden || !current()) return;
                        if (frame) {
                            blob = frame.blob; time = frame.time;
                            if (sample) Object.assign(sample, {time, cue:currentCues(s.subtitle,time)});
                        }
                    }
                } catch (error) {
                    if (!current()) return;
                    if (error.name === 'SecurityError') {
                        s.frameUnavailable = true; s.auto = false;
                        warning('此片源不允许读取画面。可以贴截图或继续用文字陪聊。');
                    } else if (mode === 'image') throw error;
                }
                if (!current() || !blob && automatic) return;
                if (sample) {
                    if (crypto.subtle) {
                        const bytes = await crypto.subtle.digest('SHA-256',await blob.arrayBuffer());
                        sample.hash = new Uint8Array(bytes).join(',');
                    }
                    if (!current() || similarFrame(s.lastAutoFrame, sample)) return;
                }
                if (!blob && mode === 'image') return toast('这张截图暂时无法处理');
                if (!blob && mode === 'video' && !input && readable(s)) return toast('当前画面尚不可读，等播放稳定后再试');
                job.preparing = false;
                update(s);
                let answer;
                try { answer = await requestComment(s,text,blob,time,jobSignal); }
                catch (error) {
                    if (!current() || !blob || !reportsUnsupportedVision(error)) throw error;
                    s.visionUnsupported = true;
                    s.auto = false;
                    warning('此模型无法读取图片。本场已切到文字陪看。');
                    if (automatic) return;
                    blob = null;
                    answer = await requestComment(s,text,null,time,jobSignal);
                }
                if (!current()) return;
                if (sample) s.lastAutoFrame = sample;
                if (!automatic) {
                    draft.remove();
                    if (input && byId('comment-input').value.trim() === text) byId('comment-input').value = '';
                    if (mode === 'image') closeFramePanel();
                    addMessage(s,'user',text,blob,time);
                }
                if (answer && answer !== '…') { addMessage(s,'ai',answer,automatic ? blob : null,time); bullet(s,answer); }
            } catch (error) {
                if (live(s) && jobSignal.reason === 'timeout') warning('TA 暂时没有回应，可继续看，稍后再发。');
                else if (current()) {
                    if (error.response?.status === 429) s.retryAt = Date.now()+retryDelay(error);
                    warning(mode === 'image' && job.preparing ? error.message : safeRequestError(error));
                }
            } finally {
                draft?.remove();
                clearTimeout(timer);
                if (s.turn === job) s.turn = null;
                update(s);
            }
        })();
        await job.done;
    }


    function ticketFrom(s) {
        const excerpts = s.messages.filter(message => message.role !== 'opening').slice(-5).map(({text,time}) => ({text,time}));
        const summary = '我和'+s.movieName+'一起看《'+s.movie.title+'》。'+excerpts.slice(-3)
            .map(({text,time}) => '\n'+(time === null ? '' : stamp(time)+' ')+text.slice(0,100)).join('');
        const {characterId,archiveId} = s.owner;
        return {id:s.sessionToken,movieId:s.movie.id,title:s.movie.title,character:s.movieName,characterId,archiveId,
            startedAt:s.startedAt,endedAt:Date.now(),seconds:Math.round(s.watch),unmeasured:isEmbed(s) && !s.measured,
            count:s.interactions || 0,excerpts,summary,summaryOrigin:'local'};
    }
    function updateSync(status) {
        const values = Object.entries(status);
        set('sync-status',values.length ? values.map(([destination,state]) =>
            destinationLabel[destination]+({written:'已同步',failed:'待重试',pending:'待同步',writing:'待核对'})[state]).join(' / ') : '仅留票根');
        for (const destination of ['memory','couple']) byId('retry-'+destination).hidden = !['failed','pending','writing'].includes(status[destination]);
    }
    const currentReview = item => active() && review === item && byId('sync-dialog').open && identityCurrent(item?.owner);
    function showReview(ticket,current,editing) {
        if (!active() || !identityCurrent(current)) return;
        const self = review = {ticket,owner:current,editing};
        set('sync-movie-name',ticket.title);
        set('sync-char-name',ticket.character);
        set('sync-msg-count',ticket.count+' 条');
        set('sync-duration',ticket.unmeasured ? '未测量' : stamp(ticket.seconds));
        set('sync-summary-text',ticket.summary);
        set('sync-status',editing ? '待保存' : '已留档');
        byId('sync-actions').hidden = !editing;
        byId('confirm-sync-btn').disabled = false;
        for (const key of ['memory','couple']) {
            byId('retry-'+key).hidden = true;
            byId('retry-'+key).disabled = false;
            byId('sync-opt-'+key).checked = false;
        }
        const couple = byId('sync-opt-couple');
        couple.disabled = true;
        couple.title = '正在检查当前存档的情侣空间';
        if (!byId('sync-dialog').open) byId('sync-dialog').showModal();
        if (editing) getCinemaSpace(current).then(space => {
            if (!currentReview(self)) return;
            couple.disabled = !space;
            couple.title = space ? '' : '当前存档没有可写入的情侣空间';
            couple.closest('label').title = couple.title;
        }).catch(() => {});
        else ticketStatus(storage,ticket).then(status => { if (currentReview(self)) updateSync(status); }).catch(() => {});
    }

    for (const [id,mode] of [['open-add-movie-btn','local'],['quick-upload-local-btn','local'],['quick-paste-link-btn','embed']]) on(id,'click',() => openAdd(mode));
    root.querySelectorAll('[data-add-mode]').forEach(button => button.onclick = () => setAddMode(button.dataset.addMode));
    root.querySelectorAll('[data-filter]').forEach(button => button.onclick = () => { setFilter(button.dataset.filter); lobby(); });
    root.querySelectorAll('[data-close-dialog]').forEach(button => button.onclick = () => byId(button.dataset.closeDialog).close());
    on('companion-select','change',() => { intent++; lobby(); });
    on('cinema-back-home','click',options.goHome);
    on('save-new-movie-btn','click',async event => {
        const button = event.currentTarget, dialog = byId('add-movie-dialog'), restore = dialog.restoreMovie;
        const addIntent = dialog.addIntent;
        button.disabled = true;
        set('add-error','');
        try {
            const file = addMode === 'local' ? byId('local-video-input').files[0] : null;
            const sub = byId('subtitle-file').files[0];
            if (addMode === 'local' && (!file || !file.size || !file.type.startsWith('video/') && !/\.(mp4|webm|mov|m4v)$/i.test(file.name))) {
                throw new Error('请先选择一个有效的本地视频');
            }
            const source = file ? {kind:'file',source:'local',fileName:file.name,size:file.size,modifiedAt:file.lastModified} : parseLink(byId('embed-url-input').value);
            if (restore && source.kind !== 'direct') throw new Error('续播这部影片需要重新输入视频直链');
            if (sub && source.source === 'embed') throw new Error('外链播放器请使用平台字幕。字幕文件适用于本地视频或直链。');
            if (sub?.size > 1024*1024) throw new Error('字幕文件请控制在 1 MB 以内');
            const cues = sub ? parseCues(await sub.text()) : [];
            if (sub && !cues.length) throw new Error('未找到有效字幕时间轴，请检查 SRT / VTT');
            if (!active() || !dialog.open || dialog.addIntent !== addIntent) return;
            const now = Date.now(), id = restore?.id || newId();
            const movie = {...source,id,title:(byId('new-movie-title').value.trim() || file?.name || '未命名影片').slice(0,100),
                description:byId('movie-description').value.trim().slice(0,400),createdAt:restore?.createdAt || now,updatedAt:now};
            const subtitle = sub && {movieId:id,format:/\.vtt$/i.test(sub.name) ? 'vtt' : 'srt',cues,
                offsetSec:Math.max(-30,Math.min(30,Number(byId('subtitle-offset').value) || 0)),updatedAt:now};
            if (movie.sessionOnly) {
                directUrls.set(id,movie.url);
                delete movie.url;
                delete movie.sessionOnly;
            } else directUrls.delete(id);
            await saveMovie(storage,movie,subtitle);
            if (!active()) return;
            if (file) files.set(id,file);
            dialog.close();
            setFilter('all');
            lobby();
            toast('已加入片单');
            if (restore) openTicket(movie);
        } catch (error) { if (active()) set('add-error',error instanceof TypeError ? '请粘贴有效的视频链接' : error.message); }
        finally { button.disabled = false; }
    });
    on('reopen-video','change',event => {
        const file = event.target.files[0], movie = picker;
        event.target.value = ''; picker = null;
        if (!file || !movie) return;
        if (file.name !== movie.fileName || file.size !== movie.size) return toast('与原文件不同，可在大厅重新添加');
        if (file.lastModified !== movie.modifiedAt && !confirm('视频修改日期与上次不同，确定继续原进度？')) return;
        files.set(movie.id,file);
        openTicket(movie);
    });
    on('confirm-enter-room-btn','click',() => {
        if (!pending || !identityCurrent(pending.owner)) { byId('ticket-dialog').close(); return toast('角色或存档已变化，请重新选片'); }
        const ticket = pending;
        pending = null;
        byId('ticket-dialog').close();
        enter(ticket);
    });
    function stopRemote() {
        const session = room?.remote;
        if (room) room.remote = null;
        session?.stop();
        byId('remote-invite').value='';
        byId('remote-id').value='';
        byId('remote-ask').hidden=true;
        set('remote-open','双人');
    }
    async function joinRemote(host) {
        const s=room;
        if (!live(s) || isEmbed(s)) {set('remote-status','外链播放器请按时间手动对齐');return;}
        const id=byId('remote-id').value.trim(),invite=byId('remote-invite').value.trim();
        stopRemote();
        let attempt;
        try {
            set('remote-status','正在连接…');
            const session=connectRoom({endpoint:byId('remote-url').value.trim(), media:video,
                contentId:byId('remote-version').value.trim(),host,id,invite,
                current:()=>live(s) && s.remote===session,
                linkedPause:()=>byId('remote-buffer').checked,
                status:text=>{ if (live(s) && s.remote===session) {set('remote-status',text);set('remote-open',text.includes('请求')?'有请求':'双人');} }
            });
            s.remote=attempt=session;
            const result=await session.start();
            if (live(s) && s.remote===session) {
                byId('remote-id').value=result.id;byId('remote-invite').value=result.invite;
                byId('remote-ask').hidden=host;
                set('remote-status',host?'将房间码和口令分享给对方':'已加入，跟随房主播放');
            }
        } catch (error) {
            if (live(s) && (s.remote===attempt || (!s.remote && !attempt))) {
                stopRemote();
                set('remote-status',error.message+'，可按时间手动对齐');
            }
        }
    }
    on('remote-open','click',()=>{
        if (!room) return;
        if (isEmbed(room)) set('remote-status','外链播放器请按时间手动对齐');
        byId('remote-dialog').showModal();
    });
    on('remote-create','click',()=>joinRemote(true));
    on('remote-join','click',()=>joinRemote(false));
    on('remote-leave','click',()=>{stopRemote();set('remote-status','已离开双人房间');});
    on('remote-ask','click',()=>{room?.remote?.request();set('remote-status','已请求房主调整播放');});
    on('exit-room-btn','click',returnLobby);
    on('play-pause-btn','click',() => { if (room) video.paused ? playVideo(room) : video.pause(); });
    on('seek-slider','input',event => {
        if (!room || video.readyState < 1) return;
        room.scrubbing = true;
        cancelTurn(room);
        room.lastMediaTime = null;
        room.time = video.currentTime = Number(event.target.value);
        update(room);
    });
    for (const event of ['change','pointercancel','blur']) on('seek-slider',event,() => { if (room) room.scrubbing = false; });
    on('speed-btn','click',() => {
        if (!room) return;
        const choices = [1,1.25,1.5,2];
        video.playbackRate = room.speed = choices[(choices.indexOf(room.speed)+1)%choices.length];
        update(room);
    });
    on('toggle-sub-btn','click',() => { if (room) { room.captions = !room.captions; update(room); } });
    on('toggle-danmaku-btn','click',() => {
        if (!room) return;
        room.bullets = !room.bullets;
        if (!room.bullets) byId('danmaku-layer').replaceChildren();
        update(room);
    });
    on('watch-pace','change',() => {
        if (!room || !room.auto || !readable(room)) return;
        const value = Number(byId('watch-pace').value);
        if (![45,60,90].includes(value)) return;
        room.left = Math.max(0,value - ((room.pace || WATCH_INTERVAL) - room.left));
        room.pace = value;
        update(room);
    });
    on('auto-vision-switch','click',() => {
        if (!room || !readable(room)) return;
        room.auto = !room.auto;
        if (!room.auto) cancelTurn(room,true);
        else room.left = room.pace || WATCH_INTERVAL;
        update(room);
    });
    on('trigger-auto-now-btn','click',() => {
        if (room) turn(room,{text:'看看正在播的这一幕，轻声说一两句。',mode:'video',automatic:true,trial:true});
    });
    on('capture-look-btn','click',() => {
        if (!room) return;
        if (readable(room)) return turn(room,{text:'快看这一幕！',mode:'video'});
        if (!visual(room)) { byId('comment-input').focus(); return; }
        if (!byId('paste-frame-dialog').hidden) return closeFramePanel();
        byId('manual-frame-time').value = '';
        byId('paste-frame-dialog').hidden = false;
        byId('capture-look-btn').setAttribute('aria-expanded','true');
        byId('paste-frame-instructions').focus({preventScroll:true});
    });
    function receivePhoto(file) {
        if (!room || !file) return;
        const value = byId('manual-frame-time').value.trim();
        if (value && !/^(?:\d{1,3}:[0-5]\d|\d{1,4}):[0-5]\d$/.test(value)) return toast('片中时间可填 12:34 或 01:12:34');
        const time = value ? value.split(':').reduce((total,part) => total*60+Number(part),0) : currentTime(room);
        turn(room,{text:'给你看这一帧。',mode:'image',file,time});
    }
    on('close-frame-panel','click',() => { closeFramePanel(); byId('capture-look-btn').focus(); });
    on('paste-frame-file','change',event => { receivePhoto(event.target.files[0]); event.target.value = ''; });
    on('paste-frame-dialog','paste',event => {
        const file = Array.from(event.clipboardData?.files || []).find(item => item.type.startsWith('image/'));
        if (file) { event.preventDefault(); receivePhoto(file); }
    });
    on('quick-popcorn-btn','click',() => { if (room) turn(room,{text:'递给你一把爆米花。'}); });
    on('quick-pause-talk-btn','click',() => {
        if (!room) return;
        if (!isEmbed(room)) video.pause();
        else if (!room.embed.pause()) toast('请用原播放器暂停');
        cancelTurn(room,true);
        update(room);
        byId('comment-input').focus();
    });
    on('comment-form','submit',event => {
        event.preventDefault();
        const text = byId('comment-input').value.trim();
        if (room && text) turn(room,{text,mode:'video',input:true});
    });
    on('playback-only','click',() => {
        const s = room;
        if (!s || s.movie.kind !== 'direct') return;
        s.frameUnavailable = true;
        s.auto = false;
        s.resume = s.time;
        cancelTurn(s);
        video.removeAttribute('crossorigin');
        video.src = s.movie.url || directUrls.get(s.movie.id);
        byId('playback-only').hidden = true;
        warning('仅播放直链，可贴图或用文字聊天。');
        byId('original-link').hidden = false;
        byId('original-link').href = video.src;
        playVideo(s);
    });
    on('open-sync-btn','click',() => {
        if (!room) return;
        room.reviewing = true;
        cancelTurn(room);
        if (!isEmbed(room)) video.pause();
        else room.embed.pause();
        progress(room);
        showReview(ticketFrom(room),room.owner,true);
    });
    on('sync-dialog','close',() => {
        if (byId('sync-dialog').open) return;
        if (room && review?.saved) returnLobby();
        else if (room) room.reviewing = false;
        review = null;
    });
    on('confirm-sync-btn','click',async event => {
        const current = review, s = room, button = event.currentTarget;
        const valid = () => live(s) && currentReview(current);
        if (!current?.editing || !valid()) return;
        const destinations = ['memory','couple'].filter(destination => {
            const field = byId('sync-opt-'+destination);
            return field.checked && !field.disabled;
        });
        button.disabled = true;
        try {
            await storeTicket(storage,current.ticket,destinations);
            if (!valid()) return;
            current.editing = false;
            current.saved = true;
            byId('sync-actions').hidden = true;
            for (const destination of destinations) {
                if (!valid()) return;
                await syncTicket(storage,current.ticket,current.owner,destination,valid).catch(() => {});
            }
            if (!valid()) return;
            const status = await ticketStatus(storage,current.ticket);
            if (valid()) { updateSync(status); toast('纪念票根已保存'); }
        } catch {
            if (valid()) toast(current.saved ? '票根已保存，同步状态暂不可用' : '票根暂未保存，当前内容仍可重试');
        } finally {
            if (valid()) button.disabled = false;
        }
    });
    const actions = byId('sync-actions');
    for (const destination of ['memory','couple']) {
        const button = element('button','link-btn','重试同步'+destinationLabel[destination]);
        button.id = 'retry-'+destination;
        button.hidden = true;
        actions.after(button);
        on(button.id,'click',async () => {
            const current = review;
            if (!currentReview(current)) return;
            button.disabled = true;
            try {
                await syncTicket(storage,current.ticket,current.owner,destination,() => currentReview(current));
            } catch (error) {
                if (currentReview(current)) toast(error.message || '同步未完成，可以再试');
            } finally {
                if (currentReview(current)) {
                    const status = await ticketStatus(storage,current.ticket).catch(() => null);
                    if (currentReview(current)) {
                        if (status) updateSync(status);
                        button.disabled = false;
                    }
                }
            }
        });
    }


    for (const type of ['playing','waiting','stalled','pause','seeking','seeked','ended','loadedmetadata','timeupdate','error']) {
        video.addEventListener(type,() => {
            const s = room;
            if (!s || isEmbed(s) || !video.hasAttribute('src')) return;
            if (type === 'seeking') s.lastAutoFrame = null;
            if (type === 'loadedmetadata') {
                s.duration = Number.isFinite(video.duration) ? video.duration : 0;
                s.measured = !!s.duration;
                if (s.resume && s.duration) video.currentTime = Math.min(s.resume,Math.max(0,s.duration-.1));
                s.resume = 0;
            }
            if (type === 'playing' || type === 'seeked') s.waiting = false;
            if (type === 'waiting' || type === 'stalled' && video.readyState < 3) s.waiting = true;
            if (['waiting','pause','seeking','ended','error'].includes(type)) {
                cancelTurn(s,type !== 'seeking');
                s.lastMediaTime = null;
            }
            if (type === 'error' && video.error) {
                s.auto = false; s.frameUnavailable = true;
                warning('无法加载视频。检查视频编码、网络或直链跨域许可。');
                byId('playback-only').hidden = s.movie.kind !== 'direct' || !video.crossOrigin;
            }
            if (video.readyState >= 1) s.time = video.currentTime;
            if (type === 'playing' || type === 'seeked') s.completed = false;
            if (type === 'ended') { s.completed = true; progress(s); }
            update(s);
        },{signal});
    }
    function pauseSampling() {
        if (!room) return;
        // Abort a pending frame callback/encode, including a manual "this scene"
        // capture. Do not interrupt text or an already submitted manual request.
        if (room.turn?.automatic || (room.turn?.samplingVideo && room.turn.preparing)) cancelTurn(room);
        room.lastMediaTime = null;
        progress(room);
    }
    document.addEventListener('visibilitychange',() => {
        if (!room) return;
        if (document.hidden) pauseSampling();
        else room.lastMediaTime = null;
        update(room);
    },{signal});
    window.addEventListener('pagehide',pauseSampling,{signal});
    on('cinema-backup-open','click',() => { set('backup-status',''); byId('cinema-backup-dialog').showModal(); });
    on('cinema-export','click',async () => {
        try {
            const data = await exportCinema({includeSubtitles:byId('backup-subtitles').checked});
            if (!active()) return;
            const url = URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}));
            const link = element('a'); link.href = url; link.download = 'OAO-cinema.json';
            link.click(); setTimeout(() => URL.revokeObjectURL(url),1000);
        } catch (error) { if (active()) set('backup-status',error.message); }
    });
    on('cinema-import','change',async event => {
        const file = event.target.files[0];
        event.target.value = '';
        if (!file) return;
        try {
            if (file.size > 32*1024*1024) throw new Error('影院备份大于 32 MB，请拆分');
            const data = JSON.parse(await file.text());
            if (!active()) return;
            await importCinema(data.modules?.cinema ?? data);
            if (active()) { set('backup-status','影院数据已合并'); lobby(); }
        } catch (error) { if (active()) set('backup-status','导入失败：'+error.message); }
    });
    on('cinema-clear','click',async () => {
        const field = byId('cinema-clear-kind');
        if (!confirm('确定清理'+field.options[field.selectedIndex].text+'？')) return;
        try {
            await clearCinema(storage,field.value);
            if (field.value === 'movies') { files.clear(); directUrls.clear(); }
            if (active()) { set('backup-status','影院数据已清理'); lobby(); }
        } catch { if (active()) set('backup-status','清理未完成，请重试'); }
    });
    showRoom(false);
    lobby();
    return { close() {
        leave();
        lifetime.abort();
        clearTimeout(toastTimer);
        for (const dialog of root.querySelectorAll('dialog[open]')) dialog.close();
    } };
}
