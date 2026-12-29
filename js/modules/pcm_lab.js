// Isolated playback test. Never infer the format of unlabelled provider bytes.
export function decoder({format,channels,rate}) {
    if (format!=='s16le' || ![1,2].includes(channels) || ![16000,24000,32000,44100,48000].includes(rate))
        throw Error('无法确认 PCM 音频格式');
    let tail = new Uint8Array(), seq=0, total=0;
    return {
        push(bytes,index) {
            if (index!==seq || !(bytes instanceof Uint8Array)) throw Error('音频分包顺序错误');
            seq++;
            const all=new Uint8Array(tail.length+bytes.length);
            all.set(tail); all.set(bytes,tail.length);
            const usable=all.length-all.length%(channels*2);
            tail=all.slice(usable);
            const view=new DataView(all.buffer), out=new Float32Array(usable/2);
            for(let i=0;i<out.length;i++) out[i]=view.getInt16(i*2,true)/32768;
            total+=out.length;
            return out;
        },
        finish() { if (tail.length || !total) throw Error('音频为空或末帧不完整'); }
    };
}
export function sentences(text) {
    const parts=[];
    let part='';
    for(const [token] of text.matchAll(/<#.*?#>|\([^()]*\)|（[^（）]*）|\[[^\]]*\]|[\s\S]/gu)) {
        part+=token;
        if (/^[。！？!?\n]$/.test(token)) {parts.push(part);part='';}
    }
    if(part) parts.push(part);
    return parts;
}
let active;
export function stop(immediate=false) {
    const job=active;
    if (!job) return;
    active=null;
    clearInterval(job.watch);
    const {context,gain}=job;
    if (immediate || context.state!=='running') {void context.close();return;}
    const now=context.currentTime;
    gain.gain.setValueAtTime(gain.gain.value,now);
    gain.gain.linearRampToValueAtTime(0,now+.03);
    setTimeout(()=>context.close(),45);
}
export async function demo(ms,valid,report) {
    stop(true);
    if (![80,120,200].includes(ms) || !globalThis.AudioWorkletNode) throw Error('浏览器不支持此次 PCM 试验');
    const rate=32000, context=new AudioContext({sampleRate:rate}), gain=context.createGain();
    const job=active={context,gain};
    const current=()=>active===job && valid() && !document.hidden;
    job.watch=setInterval(()=>{if(!current() && active===job)stop(true);},80);
    let started;
    try {
        await context.resume();
        await context.audioWorklet.addModule(new URL('./pcm_worklet.js?v=oao-c1',import.meta.url));
        if(!current())return;
        const node=new AudioWorkletNode(context,'oao-speech-queue',{outputChannelCount:[1],processorOptions:{ms}});
        node.connect(gain).connect(context.destination);
        let first;
        node.port.onmessage=({data})=>{
            if(!current())return;
            if(data.error){report('缓冲已满，已停止');stop(true);}
            if(data.start && first===undefined){first=Math.round(performance.now()-started);report('开始播放 · '+first+' ms');}
            if(data.done){report('首包到播放约 '+first+' ms · 缓冲中断 '+data.underruns+' 次 · 无收费请求');stop();}
        };
        node.onprocessorerror=()=>{if(current()){report('音频处理失败');stop(true);}};
        const pcm=decoder({format:'s16le',channels:1,rate});
        let index=0, sentBytes=0;
        const streamStart=started=performance.now();
        // Short test pulses in lieu of network speech. Feed one sentence at a time.
        for (const sentence of sentences('第一句。<#0.2#>(sighs)第二句！')) {
            const frames=rate*(sentence.includes('<#')?1:.8);
            const view=new DataView(new ArrayBuffer(frames*2));
            for(let i=0;i<rate*.28;i++){
                const t=i/rate;
                view.setInt16(2*i,3200*Math.sin(t*2*Math.PI*440)*Math.sin(Math.PI*t/.28)**2,true);
            }
            for(let pos=0;pos<view.byteLength;pos+=1281) {
                if(!current()) return;
                const chunk=new Uint8Array(view.buffer,pos,Math.min(1281,view.byteLength-pos));
                const samples=pcm.push(chunk,index++);
                node.port.postMessage(samples,[samples.buffer]);
                sentBytes+=chunk.length;
                const remaining=streamStart+sentBytes*1000/(rate*2)-performance.now();
                if(remaining>0)await new Promise(resolve=>setTimeout(resolve,remaining));
            }
        }
        pcm.finish();node.port.postMessage('end');
    } catch (error) {
        if(active===job) {stop(true);throw error;}
    }
}
