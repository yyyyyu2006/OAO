// Bounded display-only lyric processing. Original provider text is never edited.
(function (root) {
    'use strict';
    const MAX=100000, cache=new Map(), text=v=>typeof v==='string'?v.slice(0,MAX):'', clamp=(v,a,b)=>Math.max(a,Math.min(b,Number(v)||0));
    const newline=v=>text(v).replace(/\\r\\n|\\n/g,'\n').replace(/\r\n?/g,'\n');
    function aborted(signal){if(signal?.aborted){const e=Error('歌词操作已取消');e.name='AbortError';throw e;}}
    function format(value){const raw=newline(value);if(/<(?:\w+:)?tt(?:\s|>)/i.test(raw))return ttml(raw,false).map(r=>r.text).join('\n');if(/^\[(\d+),(\d+)\]/m.test(raw))return parse(raw).map(r=>r.text).join('\n');return raw.split('\n').filter(l=>!/^\s*\[(?:ar|al|ti|au|by|offset|re|ve|length|tool|id):[^\]]*\]\s*$/i.test(l)).map(l=>l.replace(/\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/g,'').replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g,'').trim()).join('\n').replace(/\n{3,}/g,'\n\n').trim();}
    function time(v){if(typeof v!=='string')return null;const c=v.match(/^(?:(\d{1,3}):)?(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?$/);if(c)return+c[3]>=60||(c[1]&&+c[2]>=60)?null:+(c[1]||0)*3600+ +c[2]*60+ +c[3]+Number('0.'+(c[4]||'0'));const o=v.match(/^(\d+(?:\.\d+)?)(ms|h|m|s)$/);return o?+o[1]*({ms:.001,h:3600,m:60,s:1}[o[2]]):null;}
    const entity=s=>s.replace(/&(?:amp|lt|gt|quot|apos|#\d{1,7}|#x[\da-f]{1,6});/gi,m=>{if(m[1]!=='#')return({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'"})[m.toLowerCase()]||m;const n=m[2].toLowerCase()==='x'?parseInt(m.slice(3),16):parseInt(m.slice(2),10);return n>0&&n<=0x10ffff?String.fromCodePoint(n):'';});
    function ttml(value,rich){
        // Restricted XML tokenizer: read text/times only, never insert XML into the DOM.
        if(/<!DOCTYPE|<!ENTITY/i.test(value))return[];
        const absolute=/itunes:timing|music\.apple\.com\/lyric/i.test(value),stack=[{start:0,end:Infinity}],rows=[];let row;
        for(const token of value.match(/<[^>]*>|[^<]+/g)||[]){
            if(token[0]!=='<'){const s=entity(token),top=stack.at(-1);if(row){row.text+=s;if(rich&&top.name==='span'&&top.timed&&s.trim())row.words.push({time:top.start,end:top.end,text:s});}continue;}
            if(/^<\?|^<!/.test(token))continue;const closing=/^<\//.test(token),name=token.match(/^<\/?(?:\w+:)?([\w-]+)/)?.[1]?.toLowerCase();if(!name)continue;
            if(closing){if(name==='p'&&row){row.text=row.text.trim();if(Number.isFinite(row.time)&&row.end>=row.time&&!row.invalid)rows.push(row);row=null;if(rows.length>=4000)break;}if(stack.length>1)stack.pop();continue;}
            if(name==='br'){if(row)row.text+='\n';continue;}
            const attrs={};for(const m of token.matchAll(/([\w:-]+)\s*=\s*["']([^"']*)["']/g))attrs[m[1]]=m[2];
            const p=stack.at(-1),b=time(attrs.begin),e=time(attrs.end),d=time(attrs.dur),origin=absolute?0:p.start,start=origin+(b||0),end=e!==null?origin+e:d!==null?start+d:p.end,invalid=p.invalid||(attrs.begin!==undefined&&b===null)||(attrs.end!==undefined&&e===null)||(attrs.dur!==undefined&&d===null); if(name==='span'&&row&&invalid)row.invalid=true;
            if(name==='p')row={time:start,end,text:'',invalid,...(rich?{words:[]}: {})};
            if(!/\/\s*>$/.test(token))stack.push({name,start,end,invalid,timed:b!==null&&end>=start});
        }
        return rows.sort((a,b)=>a.time-b.time).map(({invalid,...r})=>({...r,...(!Number.isFinite(r.end)?{end:undefined}:{}),...(r.words?{words:r.words.filter(w=>Number.isFinite(w.end)&&w.end>=w.time)}:{})}));
    }
    function parse(value,options={}){
        if(typeof value!=='string')return[];const raw=newline(value),rich=options.wordTiming===true;if(/<(?:\w+:)?tt(?:\s|>)/i.test(raw))return ttml(raw,rich);
        if(/^\[(\d+),(\d+)\]/m.test(raw)){const rows=[];for(const l of raw.split('\n')){const h=l.match(/^\[(\d+),(\d+)\](.*)$/);if(!h)continue;const words=[...h[3].matchAll(/\((\d+),(\d+),\d+\)([^()]*)/g)].map(m=>({time:+m[1]/1000,end:(+m[1]+ +m[2])/1000,text:m[3]}));rows.push({time:+h[1]/1000,end:(+h[1]+ +h[2])/1000,text:words.length?words.map(w=>w.text).join(''):h[3],...(rich?{words}:{})});if(rows.length>=4000)break;}return rows.sort((a,b)=>a.time-b.time);}
        const offset=clamp(raw.match(/\[offset:([+-]?\d+)\]/i)?.[1],-60000,60000)/1000,rows=[];
        for(const l of raw.split('\n')){for(const m of l.matchAll(/\[(\d{1,3}:\d{2}(?:[.:]\d{1,3})?)\]/g)){const t=time(m[1]);if(t===null)continue;const row={time:Math.max(0,t+offset),text:format(l)};if(rich){const chunks=[...l.matchAll(/<(\d{1,3}:\d{2}(?:[.:]\d{1,3})?)>([^<]*)/g)];row.words=chunks.map((c,i)=>({time:Math.max(0,(time(c[1])??t)+offset),end:i+1<chunks.length?Math.max(0,(time(chunks[i+1][1])??t)+offset):undefined,text:c[2]}));}rows.push(row);if(rows.length>=4000)break;}if(rows.length>=4000)break;}
        return rows.length?rows.sort((a,b)=>a.time-b.time):format(raw).split('\n').slice(0,4000).map(s=>({time:null,text:s}));
    }
    function align(original,translation,tolerance=.35){const lines=Array.isArray(original)?original:parse(original),other=Array.isArray(translation)?translation:parse(translation),used=new Set();return lines.map(l=>{if(l.time===null)return{...l,translation:''};let best=-1,distance=Math.max(0,Math.min(2,Number(tolerance)||.35));other.forEach((c,i)=>{if(used.has(i)||c.time===null)return;const d=Math.abs(c.time-l.time);if(d<=distance&&(best<0||d<distance)){best=i;distance=d;}});if(best>=0)used.add(best);return{...l,translation:best<0?'':other[best].text};});}
    function normalize(raw){raw=raw&&typeof raw==='object'?raw:{};const entries={};let budget=2000000;for(const[k,v]of Object.entries(raw.entries||{}).slice(0,200)){if(!v||typeof v!=='object'||k.length>2000||['__proto__','constructor','prototype'].includes(k))continue;const lyric=text(v.lyric),translation=text(v.translation);budget-=lyric.length+translation.length;if(budget<0)break;entries[k]={offsetMs:clamp(v.offsetMs,-60000,60000),bound:v.bound===true,lyric,translation,source:text(v.source).slice(0,300),updatedAt:Math.max(0,Number(v.updatedAt)||0)};}return{offsetEnabled:raw.offsetEnabled===true,bilingual:raw.bilingual===true,wordTiming:raw.wordTiming===true,clickSeek:raw.clickSeek===true,lrclib:raw.lrclib===true,entries};}
    const music=()=>root.UvUMusic,preferences=()=>normalize(music()?.library?.()?.tools?.lyrics);
    function versionKey(track,resolvedKey){return JSON.stringify([text(track?.provider).slice(0,80),text(String(track?.id||'')).slice(0,300),text(resolvedKey||track?.resolvedKey||'').slice(0,1000)]);}
    async function change(fn) {
        if (!music()?.mutateLibrary) throw Error('音乐资料库暂不可写');
        return music().mutateLibrary(library => {
            library.tools ||= {};
            const prefs = normalize(library.tools.lyrics);
            fn(prefs);
            const next = normalize(prefs);
            if (Object.keys(next.entries).length !== Object.keys(prefs.entries).length) {
                throw Error('歌词设置已达容量上限，本次修改未保存');
            }
            library.tools.lyrics = next;
        });
    }
    async function setPreferences(values){return change(p=>{for(const n of ['offsetEnabled','bilingual','wordTiming','clickSeek','lrclib'])if(typeof values?.[n]==='boolean')p[n]=values[n];});}
    async function setOffset(track,offsetMs,resolvedKey){return change(p=>{const k=versionKey(track,resolvedKey);p.entries[k]={...(p.entries[k]||{}),offsetMs:clamp(offsetMs,-60000,60000)};p.offsetEnabled=true;});}
    async function bind(track,value,resolvedKey){if(!value||typeof value.lyric!=='string')throw Error('请选择有效歌词');return change(p=>{const k=versionKey(track,resolvedKey);p.entries[k]={...p.entries[k],lyric:text(value.lyric),translation:text(value.translation),source:text(value.source||'手选歌词').slice(0,300),bound:true,updatedAt:Date.now()};});}
    function bound(track,resolvedKey){const entry=preferences().entries[versionKey(track,resolvedKey)];return entry?.bound?{lyric:entry.lyric,translation:entry.translation,source:entry.source,localRevision:true}:null;}
    async function unbind(track,resolvedKey){return change(p=>{const e=p.entries[versionKey(track,resolvedKey)];if(e){e.bound=false;e.lyric='';e.translation='';e.source='';}});}
    async function readLocal(file,options={}){aborted(options.signal);if(!file?.arrayBuffer||file.size>1048576)throw Error('歌词文件不能超过1MiB');const b=new Uint8Array(await file.arrayBuffer());aborted(options.signal);const encoding=options.encoding||(b[0]===255&&b[1]===254?'utf-16le':b[0]===254&&b[1]===255?'utf-16be':'utf-8');let lyric;try{lyric=new TextDecoder(encoding,{fatal:true}).decode(b).replace(/^\uFEFF/,'');}catch(_){throw Error('歌词编码无法识别，请选择UTF-8、UTF-16或GB18030后重试');}if(lyric.length>MAX)throw Error('歌词正文不能超过100000字');return{lyric,translation:'',source:'本地歌词：'+String(file.name||'文本').slice(0,180)};}
    const canonical=v=>String(v||'').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');
    const candidate=v=>({id:Math.max(0,Number(v?.id)||0),title:text(v?.trackName).slice(0,300),artist:text(v?.artistName).slice(0,300),album:text(v?.albumName).slice(0,300),duration:clamp(v?.duration,0,86400),instrumental:v?.instrumental===true,lyric:text(v?.syncedLyrics||v?.plainLyrics),translation:'',source:'LRCLIB'});
    async function search(track,signal){
        aborted(signal);const params=new URLSearchParams({track_name:text(track?.title).slice(0,300),artist_name:(Array.isArray(track?.artists)?track.artists.join(' '):'').slice(0,300)});if(track?.album)params.set('album_name',text(track.album).slice(0,300));if(!params.get('track_name'))return[];
        const key=params.toString()+':'+(Number(track?.duration)||0),saved=cache.get(key);if(saved&&saved.until>Date.now())return saved.rows.map(v=>({...v}));
        const response=await root.fetch('https://lrclib.net/api/search?'+params,{signal,credentials:'omit',referrerPolicy:'no-referrer',headers:{Accept:'application/json'}});aborted(signal);if(!response.ok)throw Error('LRCLIB歌词查询失败（'+response.status+'）');if(Number(response.headers?.get?.('content-length'))>1048576)throw Error('LRCLIB歌词响应过大');
        let raw;if(response.body?.getReader){const reader=response.body.getReader(),chunks=[];let length=0;try{for(;;){aborted(signal);const part=await reader.read();if(part.done)break;length+=part.value.byteLength;if(length>1048576)throw Error('LRCLIB歌词响应过大');chunks.push(part.value);}}finally{await reader.cancel().catch(()=>{});}const bytes=new Uint8Array(length);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}raw=new TextDecoder().decode(bytes);}else raw=await response.text();
        if(raw.length>1048576)throw Error('LRCLIB歌词响应过大');const body=JSON.parse(raw);aborted(signal);if(!Array.isArray(body))throw Error('LRCLIB歌词格式无效');const rows=body.slice(0,30).map(candidate);if(cache.size>=30)cache.delete(cache.keys().next().value);cache.set(key,{rows,until:Date.now()+(rows.length?600000:60000)});return rows.map(v=>({...v}));
    }
    async function resolved(track,raw={},signal){
        aborted(signal);const prefs=preferences(),k=versionKey(track,raw.resolvedKey),entry=prefs.entries[k],result={...raw,lyric:text(raw.lyric||(track?.provider==='local'?track.embeddedLyrics:'')),translation:text(raw.translation),source:raw.source||(track?.provider==='local'&&track.embeddedLyrics?'内嵌歌词':'原歌曲来源'),lyricKey:k,lyricOptions:{...prefs,entries:entry?{[k]:entry}:{}}};
        if(entry?.bound)return{...result,lyric:entry.lyric,translation:entry.translation,source:entry.source,localRevision:true};if(format(result.lyric)||!prefs.lrclib)return result;
        try{const rows=await search(track,signal);aborted(signal);const duration=Number(track?.duration)||0,exact=rows.filter(r=>canonical(r.title)===canonical(track?.title)&&canonical(r.artist)===canonical((track?.artists||[]).join(' '))&&(!track?.album||canonical(r.album)===canonical(track.album))&&duration>0&&r.duration>0&&Math.abs(duration-r.duration)<=2);if(exact.length===1)return{...result,lyric:exact[0].lyric,translation:'',source:'LRCLIB',instrumental:exact[0].instrumental};return{...result,candidates:rows,needsSelection:rows.length>0};}catch(e){if(e.name==='AbortError'||signal?.aborted){aborted(signal);throw e;}return{...result,supplementError:e.message};}
    }
    function timeline(track,result={}){const p=result.lyricOptions||preferences(),k=result.lyricKey||versionKey(track,result.resolvedKey),shift=p.offsetEnabled?(p.entries?.[k]?.offsetMs||0)/1000:0;let lines=parse(result.lyric,{wordTiming:p.wordTiming});if(p.bilingual)lines=align(lines,parse(result.translation));return lines.map(l=>({...l,time:l.time===null?null:Math.max(0,l.time+shift),...(Number.isFinite(l.end)?{end:Math.max(0,l.end+shift)}:{}),...(l.words?{words:l.words.map(w=>({...w,time:Math.max(0,w.time+shift),...(Number.isFinite(w.end)?{end:Math.max(0,w.end+shift)}:{})}))}:{})}));}
    function indexAt(lines,position){let low=0,high=lines.length-1,answer=-1;while(low<=high){const mid=(low+high)>>>1,t=lines[mid].time;if(Number.isFinite(t)&&t<=position){answer=mid;low=mid+1;}else high=mid-1;}return answer;}
    function createFollower(lines=[],options={}){let index=-1,until=0,hidden=false,gesture;return{setLines(v){lines=v;index=-1;},manualScroll(now=Date.now()){until=now+5000;},setHidden(v){hidden=!!v;},update(position,now=Date.now()){if(hidden)return{index,changed:false,follow:false};const next=indexAt(lines,position),changed=next!==index;index=next;return{index,changed,follow:changed&&now>=until};},pointerDown(x,y,now=Date.now()){gesture={x,y,now,moved:false};},pointerMove(x,y){if(gesture&&Math.hypot(x-gesture.x,y-gesture.y)>8)gesture.moved=true;},seek(i,x,y,now=Date.now()){const down=gesture;gesture=null;if(!options.clickSeek||!down||down.moved||now-down.now>600||Math.hypot(x-down.x,y-down.y)>8)return null;return Number.isFinite(lines[i]?.time)?lines[i].time:null;},resume(){until=0;index=-1;}};}
    root.UvUMusicLyrics={format,parse,align,normalize,versionKey,preferences,setPreferences,setOffset,bind,bound,unbind,readLocal,search,resolved,timeline,indexAt,createFollower,clearCache:()=>cache.clear()};
})(typeof window!=='undefined'?window:globalThis);
