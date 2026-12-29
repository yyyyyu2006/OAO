// The room never receives a URL, title, user profile, screenshot or subtitle.
export function connectRoom({endpoint, media, contentId, host, id, invite, current, status, linkedPause}) {
    const base = new URL(endpoint);
    if (!(base.protocol === 'https:' || (base.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(base.hostname))) ||
        base.username || base.password || base.search || base.hash) throw Error('请使用 HTTPS 或本机地址');
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(contentId) || !(media.duration>0 && Number.isFinite(media.duration)))
        throw Error('请先加载影片，并填写相同的字母或数字版本代号');
    if (!host && (!/^[0-9a-f]{16}$/.test(id) || !invite)) throw Error('请填写房间码和邀请口令');
    const controller=new AbortController(), {signal}=controller, originalRate=media.playbackRate;
    const live=()=>!signal.aborted && current();
    let token, timer, sequence=0, applied=0, lastRequest=0, applying=false, joined=false, buffering=false;
    const route=()=>'/v1/rooms/'+id;
    async function send(path,body,leaving=false) {
        const aborter=new AbortController(), abort=()=>aborter.abort();
        if (!leaving) {
            if (!live()) throw Error('已离开');
            signal.addEventListener('abort',abort,{once:true});
        }
        const timeout=setTimeout(abort,6000);
        try {
            const response=await fetch(base.href.replace(/\/$/,'')+path,{
                method:body?'POST':'GET', headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
                body:body?JSON.stringify(body):undefined, signal:aborter.signal, credentials:'omit', redirect:'error',
                referrerPolicy:'no-referrer',cache:'no-store',keepalive:leaving
            });
            const data=await response.json();
            if (!response.ok) throw Object.assign(Error(data.error || '房间服务不可用'),{code:response.status});
            return data;
        } finally {clearTimeout(timeout);signal.removeEventListener('abort',abort);}
    }
    function stop() {
        if (signal.aborted) return;
        clearTimeout(timer); controller.abort();
        if (joined) {
            if (!host) media.playbackRate=originalRate;
            void send(route()+'/leave',{},true).catch(()=>{});
        }
    }
    function control(request) {
        if (!live() || !joined) return;
        const body={version:1,seq:++sequence};
        if (host) Object.assign(body,{position:media.currentTime,playing:!media.paused,rate:media.playbackRate});
        else body.request=request;
        return send(route()+'/control',body).catch(()=>{if(live()) status('发送失败，正在重新对时');});
    }
    async function apply(state,elapsed) {
        if (applying || !Number.isSafeInteger(state?.seq) || state.seq<=applied || media.seeking ||
            !Number.isFinite(state.position) || !Number.isFinite(state.rate) || state.rate<.5 || state.rate>2) return;
        applying=true;
        try {
            if (!Number.isFinite(elapsed) || typeof state.playing!=='boolean') return;
            const position=Math.min(media.duration,state.position+(state.playing?elapsed*state.rate:0));
            if (Math.abs(media.currentTime-position)>.45) media.currentTime=position;
            media.playbackRate=state.rate;
            if (state.playing && media.paused) await media.play();
            else if (!state.playing && !media.paused) media.pause();
            if (live()) {applied=state.seq;status('跟随房主 · '+Math.floor(position)+' 秒');}
        } catch {if(live())status('请手动播放后再次对时');}
        finally {applying=false;}
    }
    async function poll() {
        if (!live()) {stop();return;}
        try {
            if (host) await control();
            const start=Date.now(), {state,serverTime,request,guest}=await send(route()+'/state');
            if (!live()) return;
            if (host) {
                if (request && request.id>lastRequest) {
                    lastRequest=request.id;
                    if (request.type==='control') status('对方请求调整播放，请房主操作');
                    if (request.type==='buffering' && linkedPause() && !media.paused) {
                        media.pause();status('对方正在缓冲，已暂停');
                    }
                    if (request.type==='ready') status('对方已就绪，可继续播放');
                }
                if (!guest) status('等待另一台设备加入');
                else if (!request) status('对方已加入');
            } else await apply(state,Math.max(0,(serverTime-state.updatedAt+(Date.now()-start)/2)/1000));
        } catch (error) {
            if (!live()) return;
            if ([403,410].includes(error.code)) {status('房间已关闭或连接过期');stop();return;}
            status('暂时离线，正在重新对时');
        } finally { if(live()) timer=setTimeout(poll,1000); else stop(); }
    }
    async function start() {
        const settings={version:1,kind:'cinema',duration:media.duration,contentId};
        const result=await send(host?'/v1/rooms':route()+'/join',host?settings:{...settings,invite});
        if (!live()) throw Error('房间已切换');
        if (host) id=result.id;
        token=result.token;joined=true;
        if (result.kind!=='cinema') {stop();throw Error('请升级本地房间服务');}
        if (host) {
            for (const event of ['play','pause','seeked','ratechange']) media.addEventListener(event,()=>control(),{signal});
        } else {
            media.addEventListener('waiting',()=>{if (!buffering) {buffering=true;control('buffering');}},{signal});
            media.addEventListener('canplay',()=>{if (buffering) {buffering=false;control('ready');}},{signal});
        }
        void poll();
        return {id,invite:result.invite || invite};
    }
    return {start,stop,request:()=>!host && control('control'),host};
}
