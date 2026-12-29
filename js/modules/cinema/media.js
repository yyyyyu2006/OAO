export function parseLink(raw) {
    if (typeof raw !== 'string' || raw.length > 4096) throw new Error('视频链接无效');
    const url = new URL(raw.trim());
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('请输入 HTTPS 视频链接');
    const host = url.hostname, path = url.pathname.split('/').filter(Boolean);
    if (!url.port && ['youtube.com','www.youtube.com','m.youtube.com','youtu.be'].includes(host)) {
        const id = host === 'youtu.be' ? path[0] : path[0] === 'watch' ? url.searchParams.get('v') : ['shorts','embed'].includes(path[0]) ? path[1] : '';
        if (!/^[\w-]{11}$/.test(id || '')) throw new Error('没有找到 YouTube 视频编号');
        return { kind: 'youtube', source: 'embed', platformId: id, url: 'https://www.youtube.com/watch?v='+id };
    }
    if (!url.port && ['www.bilibili.com','m.bilibili.com','bilibili.com','player.bilibili.com'].includes(host)) {
        const id = path[0] === 'video' ? path[1] : url.searchParams.get('bvid');
        if (!/^BV[A-Za-z0-9]{10}$/.test(id || '')) throw new Error('请粘贴含 BV 号的普通 B站视频链接');
        const page = Math.min(999, Math.max(1, Math.trunc(Number(url.searchParams.get('p') || url.searchParams.get('page')) || 1)));
        return { kind: 'bilibili', source: 'embed', platformId: id, page, url: 'https://www.bilibili.com/video/'+id+'?p='+page };
    }
    if (host === 'b23.tv') throw new Error('请先打开短链接，再复制含 BV 号的完整地址');
    if (/\.(mp4|webm)$/i.test(url.pathname)) {
        const sessionOnly = !!(url.search || url.hash) || /(?:^|\/)[A-Za-z0-9_-]{48,}(?:\/|\.)/.test(url.pathname);
        return { kind: 'direct', source: 'local', url: url.href, ...(sessionOnly && { sessionOnly }) };
    }
    throw new Error('请粘贴 B站、YouTube 或 HTTPS 的 MP4 / WebM 链接');
}

function cueTime(value) {
    if (!/^(?:\d{2,}:)?[0-5]\d:[0-5]\d[.,]\d{3}$/.test(value)) return NaN;
    return value.replace(',','.').split(':').reduce((seconds, part) => seconds * 60 + Number(part), 0);
}

export function parseCues(text) {
    const cues = [];
    for (const block of text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').split(/\n\s*\n/)) {
        const lines = block.split('\n'), i = lines.findIndex(line => /^\s*\d[\d:,.]+\s+-->/.test(line));
        if (i < 0 || /^(NOTE|STYLE|REGION)\b/.test(lines[0])) continue;
        const [start, end] = lines[i].trim().split(/\s+-->\s+/);
        const a = cueTime(start), b = cueTime((end || '').split(/\s+/)[0]);
        const caption = lines.slice(i+1).join('\n').replace(/<[^>]*>/g,'').trim().slice(0,500);
        if (Number.isFinite(a) && b > a && caption) cues.push([a,b,caption]);
        if (cues.length >= 4000) break;
    }
    return cues.sort((a,b) => a[0]-b[0]);
}

export function currentCues(subtitle, seconds, context = false) {
    if (!subtitle || !Number.isFinite(seconds)) return '';
    const clock = seconds - subtitle.offsetSec;
    const cues = subtitle.cues.filter(([start,end]) => start <= clock && end > clock - (context ? 20 : 0));
    return cues.slice(context ? -8 : -3).map(cue => cue[2]).join('\n').slice(0, context ? 1500 : 500);
}

function nextMediaFrame(video, signal) {
    if (signal.aborted || video.seeking || video.readyState < 2 || !video.videoWidth) return Promise.resolve(null);
    if (video.paused || !video.requestVideoFrameCallback) return Promise.resolve(video.currentTime);
    return new Promise(resolve => {
        let callback, timeout;
        const cancel = () => finish(null);
        function finish(time) {
            clearTimeout(timeout);
            if (callback != null) video.cancelVideoFrameCallback?.(callback);
            signal.removeEventListener('abort',cancel);
            resolve(time);
        }
        callback = video.requestVideoFrameCallback((_,metadata) => finish(metadata.mediaTime));
        signal.addEventListener('abort',cancel,{once:true});
        timeout = setTimeout(cancel,400);
    });
}

const maxFrameBytes = 256 * 1024;
function encodeInWorker(bitmap, signal) {
    return new Promise((resolve,reject) => {
        let worker, timer;
        const cancel = () => finish(signal.reason || new DOMException('已取消','AbortError'));
        function finish(error, blob) {
            clearTimeout(timer);
            signal.removeEventListener('abort',cancel);
            worker?.terminate();
            if (error) reject(error); else resolve(blob);
        }
        try {
            worker = new Worker(new URL('./frame-worker.js',import.meta.url));
            worker.onmessage = event => finish(null,event.data);
            worker.onerror = event => { event.preventDefault(); finish(new Error('图片编码暂不可用')); };
            timer = setTimeout(() => finish(new Error('图片编码超时')),1200);
            signal.addEventListener('abort',cancel,{once:true});
            worker.postMessage(bitmap,[bitmap]);
        } catch (error) { bitmap.close(); finish(error); }
    });
}

async function encode(source, width, height, signal, sample) {
    const canvas = document.createElement('canvas'), scale = Math.min(1,640/Math.max(width,height));
    canvas.width = Math.max(1,Math.round(width*scale));
    canvas.height = Math.max(1,Math.round(height*scale));
    canvas.getContext('2d',{alpha:false}).drawImage(source,0,0,canvas.width,canvas.height);
    if (sample) {
        try { sample.luma = sampleLuma(canvas); } catch { /* exact JPEG comparison remains available */ }
    }
    let blob;
    try {
        signal.throwIfAborted();
        if (typeof Worker === 'function' && typeof OffscreenCanvas === 'function' && typeof createImageBitmap === 'function') {
            try {
                const bitmap = await createImageBitmap(canvas);
                if (signal.aborted) { bitmap.close(); signal.throwIfAborted(); }
                blob = await encodeInWorker(bitmap,signal);
            } catch (error) {
                if (signal.aborted || error.name === 'SecurityError') throw error;
            }
        }
        if (!blob) blob = await new Promise(resolve => canvas.toBlob(resolve,'image/jpeg',.72));
        if (blob?.size > maxFrameBytes) blob = await new Promise(resolve => canvas.toBlob(resolve,'image/jpeg',.46));
        signal.throwIfAborted();
        return blob?.type === 'image/jpeg' && blob.size <= maxFrameBytes ? blob : null;
    } finally { canvas.width = canvas.height = 0; }
}

export async function captureVideo(video, signal, sample) {
    const time = await nextMediaFrame(video,signal);
    if (time === null || signal.aborted || video.seeking || video.readyState < 2) return null;
    const blob = await encode(video,video.videoWidth,video.videoHeight,signal,sample);
    return blob ? {blob,time} : null;
}

export async function captureImage(file, signal) {
    if (!/^image\/(?:png|jpeg|webp|gif)$/.test(file.type) || file.size > 12*1024*1024) throw new Error('请选择 12 MB 以内的 PNG、JPEG、WebP 或 GIF 截图');
    const url = URL.createObjectURL(file), image = new Image();
    try {
        image.src = url;
        await image.decode().catch(() => { throw new Error('截图无法读取，请尝试重新选择或转换为 JPEG'); });
        signal.throwIfAborted();
        if (image.naturalWidth * image.naturalHeight > 40_000_000) throw new Error('截图尺寸太大，请裁小后重试');
        return await encode(image,image.naturalWidth,image.naturalHeight,signal);
    } finally {
        image.src = '';
        URL.revokeObjectURL(url);
    }
}

let youtubeApi;
function loadYoutube() {
    if (globalThis.YT?.Player) return Promise.resolve(globalThis.YT);
    if (youtubeApi) return youtubeApi;
    youtubeApi = new Promise((resolve,reject) => {
        const script = document.createElement('script');
        const poll = setInterval(() => { if (globalThis.YT?.Player) finish(); },100);
        const timeout = setTimeout(() => finish(new Error('YouTube 播放控制未连接')),8000);
        function finish(error) {
            clearTimeout(timeout);
            clearInterval(poll);
            if (error) { script.remove(); reject(error); } else resolve(globalThis.YT);
        }
        script.src = 'https://www.youtube.com/iframe_api';
        script.onerror = () => finish(new Error('YouTube 播放控制未连接'));
        document.head.append(script);
    }).catch(error => { youtubeApi = undefined; throw error; });
    return youtubeApi;
}

export function mountEmbed(iframe, movie, { onError, isLive }) {
    let player, ready = false;
    if (movie.kind === 'youtube') {
        const query = new URLSearchParams({ playsinline:'1', enablejsapi:'1', origin:location.origin });
        iframe.src = 'https://www.youtube.com/embed/'+movie.platformId+'?'+query;
        loadYoutube().then(YT => {
            if (!isLive()) return;
            player = new YT.Player(iframe,{
                events: {
                    onReady: () => { if (isLive()) ready = true; },
                    onError: ({data}) => { if (isLive()) onError(data === 101 || data === 150 ? '这部影片限制嵌入，请去原站观看' : 'YouTube 播放器暂无法播放，请尝试去原站'); }
                }
            });
        }).catch(() => { if (isLive()) onError('未连接播放时钟。仍可用原播放器控制，贴图时可手填时间'); });
    } else {
        iframe.src = 'https://player.bilibili.com/player.html?bvid='+movie.platformId+'&page='+movie.page+'&autoplay=0';
    }
    return {
        read() {
            if (!ready) return null;
            const time = player.getCurrentTime(), duration = player.getDuration();
            return Number.isFinite(time) ? {time,duration,playing:player.getPlayerState() === 1} : null;
        },
        pause() { if (ready) player.pauseVideo(); return ready; },
        seek(time) { if (ready && time > 0) player.seekTo(time,true); },
        close() { ready = false; iframe.removeAttribute('src'); }
    };
}

// Automatic sampling only. Compare against the last frame actually sent.
export function sampleLuma(video) {
    const tiny = document.createElement('canvas');
    tiny.width = 16; tiny.height = 9;
    const ctx = tiny.getContext('2d', {alpha:false});
    ctx.drawImage(video, 0, 0, 16, 9);
    const pixels = ctx.getImageData(0, 0, 16, 9).data;
    return Uint8Array.from({length:144}, (_,i) =>
        Math.round(.299*pixels[4*i] + .587*pixels[4*i+1] + .114*pixels[4*i+2]));
}
export function similarFrame(previous, next) {
    if (!previous || !next || previous.cue !== next.cue ||
        next.time < previous.time || next.time - previous.time >= 180) return false;
    if (next.hash && next.hash === previous.hash) return true;
    if (!previous.luma || !next.luma) return false;
    let delta = 0, peak = 0;
    for (let i = 0; i < 144; i++) {
        const diff = Math.abs(next.luma[i] - previous.luma[i]);
        delta += diff;
        peak = Math.max(peak, diff);
    }
    return delta < 144 * 3 && peak < 25;
}
