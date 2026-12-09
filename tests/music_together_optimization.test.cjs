const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const song=(id='one',extra={})=>({provider:'netease',id,title:id,artists:['Artist'],album:'',cover:'',duration:120,...extra});
const key=t=>t.provider+':'+(t.serverId?t.serverId+':':'')+t.id;
function fixture(characterId='a'){const chat={id:characterId,activeArchiveId:'one',history:[]},listeners=new Set(),h={chat,plays:[],toggles:0,state:{track:song(),queue:[song(),song('two')],queueVersion:1,queueLabel:'我的队列',phase:'playing',playing:true}},c=vm.createContext({console,URL,crypto:require('node:crypto').webcrypto,setTimeout,clearTimeout,setInterval,clearInterval,db:{characters:[chat],groups:[]},currentChatType:'private',currentChatId:characterId,captureChatSendTarget:()=>({chat,chatId:characterId,archiveId:chat.activeArchiveId,history:chat.history,type:'private'}),isChatSendTargetValid:t=>!!t&&t.archiveId===chat.activeArchiveId&&t.history===chat.history,relationshipCanSend:()=>true,relationshipCanChat:()=>true,beginChatMutation:(chat,type,messages)=>({chat,before:structuredClone(chat.history),messages}),saveChatMutation:async()=>true,isChatTargetVisible:()=>false,renderChatList(){},UvUMusic:{normalizeTrack:t=>({...t}),key,lyrics:async()=>({lyric:'[00:00]第一句'}),player:{play:async track=>{h.plays.push(track);h.state={...h.state,track,phase:'playing',playing:true};for(const fn of listeners)fn(h.state);return true;},snapshot:()=>h.state,toggle:async()=>{h.toggles++;h.state.playing=!h.state.playing;for(const fn of listeners)fn(h.state);},subscribe:fn=>{listeners.add(fn);fn(h.state);return()=>listeners.delete(fn);},stop(){}}}});c.window=c;vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/modules/music_chat.js'),'utf8'),c);return{...h,c,api:c.UvUMusicChat,get state(){return h.state;},set state(v){h.state=v;for(const fn of listeners)fn(v);},get toggles(){return h.toggles;}};}
async function accepted(h,track=song()){await h.api.share(track,{invite:true});const message=h.chat.history[0];message.music.invitation.status='accepted';await h.api.listen(track,{chat:h.chat,message});return message;}
const command=(id,action='accept')=>'<uvu_music>'+JSON.stringify({invitationId:id,action})+'</uvu_music>';

test('M34 bound queue follows next song, pauses on new queue, and explicit adoption preserves historical invitation',async()=>{
    const h=fixture(),message=await accepted(h),before=JSON.stringify(message);assert.equal(h.api.setContinuous(true),true);h.state={...h.state,track:song('two')};assert.equal(h.api.session().track.id,'two');assert.equal(h.api.session().localPlayback,true);h.state={...h.state,track:song('foreign'),queue:[song('foreign')],queueVersion:2,queueLabel:'新队列'};assert.equal(h.api.session().localPlayback,false);assert.equal(h.api.session().track.id,'two');assert.equal(h.api.adoptCurrentQueue(),true);assert.equal(h.api.session().track.id,'foreign');assert.equal(h.api.session().queueLabel,'新队列');assert.equal(JSON.stringify(message),before);
});
test('M34 disabling continuous mode freezes last together track and new inserts are not silently admitted',async()=>{
    const h=fixture();await accepted(h);h.api.setContinuous(true);h.state={...h.state,track:song('two')};assert.equal(h.api.session().track.id,'two');h.api.setContinuous(false);h.state={...h.state,track:song('one')};assert.equal(h.api.session().localPlayback,false);assert.equal(h.api.session().track.id,'two');h.state={...h.state,track:song('two')};h.api.setContinuous(true);h.state={...h.state,track:song('inserted'),queue:[song('inserted'),song('two')],queueVersion:3};assert.equal(h.api.session().localPlayback,false);assert.ok(!h.api.session().queueKeys.includes('netease:inserted'));
});
test('M37 listening time counts active playback only and is scoped by character and archive',async()=>{
    const h=fixture(),store=new Map();h.c.localStorage={getItem:key=>store.get(key)||null,setItem:(key,value)=>store.set(key,value)};h.c.__clock=1000;vm.runInContext('Date.now=()=>__clock',h.c);
    await accepted(h);assert.equal(h.api.session().listeningSeconds,0);h.c.__clock+=12500;assert.equal(h.api.session().listeningSeconds,12);
    h.c.__clock+=5000;h.state={...h.state,playing:false};assert.equal(h.api.session().listeningSeconds,17);
    h.c.__clock+=60000;assert.equal(h.api.session().listeningSeconds,17);
    const persisted=[...store.entries()].filter(([key])=>key.includes('together.seconds'));assert.equal(persisted.length,1);assert.equal(persisted[0][1],'17');
    const other=fixture('b');other.c.localStorage={getItem:key=>store.get(key)||null,setItem:(key,value)=>store.set(key,value)};other.c.__clock=200000;vm.runInContext('Date.now=()=>__clock',other.c);
    await accepted(other);assert.equal(other.api.session().listeningSeconds,0);
    const restored=fixture();restored.c.localStorage={getItem:key=>store.get(key)||null,setItem:(key,value)=>store.set(key,value)};restored.c.__clock=300000;vm.runInContext('Date.now=()=>__clock',restored.c);
    const restoredMessage=structuredClone(h.chat.history[0]);restored.chat.history.push(restoredMessage);restoredMessage.music.invitation.status='accepted';
    await restored.api.listen(restoredMessage.music.track,{chat:restored.chat,message:restoredMessage});assert.equal(restored.api.session().listeningSeconds,17);
});
test('P1 together playlist, queue, milestones, and listening time are isolated by character, archive, and invitation',async()=>{
    const store=new Map(), sharedStorage={getItem:key=>store.get(key)||null,setItem:(key,value)=>store.set(key,value)};
    const first=fixture('a');first.c.localStorage=sharedStorage;await accepted(first);first.api.adoptCurrentQueue();
    const firstSession=first.api.session();assert.deepEqual(Array.from(firstSession.playlist,track=>track.id),['one']);
    assert.deepEqual(Array.from(firstSession.sharedQueue,track=>track.id),['one','two']);
    assert.equal(first.chat.history.length,1);assert.ok(firstSession.comments.every(item=>item.text.length<=180));

    const otherCharacter=fixture('b');otherCharacter.c.localStorage=sharedStorage;await accepted(otherCharacter);
    assert.equal(otherCharacter.api.session().listeningSeconds,0);

    const otherArchive=fixture('a');otherArchive.chat.activeArchiveId='archive-two';otherArchive.c.currentChatId='a';otherArchive.c.localStorage=sharedStorage;await accepted(otherArchive);
    assert.equal(otherArchive.api.session().listeningSeconds,0);
    assert.equal([...store.keys()].filter(key=>key.includes('together.state')).length,3,'each role/archive/invitation stores separate together data');

    const previousInvitation=first.chat.history[0].music.invitation.id;await first.api.end();
    await first.api.share(song('new'),{invite:true});
    const nextMessage=first.chat.history.at(-1);nextMessage.music.invitation.status='accepted';await first.api.listen(nextMessage.music.track,{chat:first.chat,message:nextMessage});
    assert.notEqual(nextMessage.music.invitation.id,previousInvitation);
    assert.equal(first.api.session().listeningSeconds,0);
});
test('P1 one invalid saved song does not discard the rest of the together session data',async()=>{
    const h=fixture(),store=new Map();
    h.c.localStorage={getItem:key=>store.get(key)||null,setItem:(key,value)=>store.set(key,value)};
    await h.api.share(song(),{invite:true});
    const message=h.chat.history[0],invitation=message.music.invitation;
    const stateKey='uvu.music.together.state.v1:'+encodeURIComponent(JSON.stringify([h.chat.id,h.chat.activeArchiveId,invitation.id]));
    store.set(stateKey,JSON.stringify({version:1,tracks:[null,song('saved')],queue:[{},song('queued')],comments:[null,{text:'仍可恢复',createdAt:123}],milestones:['first'],updatedAt:456}));
    invitation.status='accepted';
    await h.api.listen(message.music.track,{chat:h.chat,message});
    const restored=h.api.session();
    assert.ok(restored.playlist.some(track=>track.id==='saved'));
    assert.deepEqual(Array.from(restored.sharedQueue,track=>track.id),['queued']);
    assert.ok(restored.comments.some(item=>item.text==='仍可恢复'));
    assert.deepEqual(Array.from(restored.milestones),['first']);
});
test('P1 quoteToChat only fills the current matching private input and never changes chat history',async()=>{
    const h=fixture(),message=await accepted(h),before=structuredClone(h.chat.history);
    const input={value:'',focused:false,dispatches:0,dispatchEvent(){this.dispatches++;},focus(){this.focused=true;}};
    h.c.Event=class {constructor(type){this.type=type;}};
    h.c.document={hidden:false,getElementById:id=>id==='chat-room-screen'?{classList:{contains:()=>true}}:id==='message-input'?input:null};
    assert.equal(h.api.quoteToChat(),true);assert.match(input.value,/one/);assert.equal(input.focused,true);assert.equal(input.dispatches,1);
    assert.equal(JSON.stringify(h.chat.history),JSON.stringify(before));
    h.c.currentChatId='another-character';assert.equal(h.api.quoteToChat(),false);assert.equal(JSON.stringify(h.chat.history),JSON.stringify(before));
    h.c.currentChatId=h.chat.id;h.chat.activeArchiveId='other-archive';assert.equal(h.api.quoteToChat(),false);assert.equal(JSON.stringify(h.chat.history),JSON.stringify(before));
});
test('P1 quick next advances only within the explicitly shared queue',async()=>{
    const h=fixture(),message=await accepted(h),before=JSON.stringify(message);
    h.c.UvUMusic.player.play=async track=>{h.plays.push(track);h.state={...h.state,track,phase:'playing',playing:true};return true;};
    await assert.rejects(h.api.nextTrack(),/开启连续一起听/);assert.equal(h.plays.length,1);
    assert.equal(h.api.setContinuous(true),true);
    assert.equal(await h.api.nextTrack(),true);assert.equal(h.plays.at(-1).id,'two');
    assert.equal(h.api.session().track.id,'two');assert.equal(JSON.stringify(message),before);
    h.state={...h.state,track:song('foreign'),queueVersion:2};
    assert.equal(await h.api.nextTrack(),false);
    assert.equal(JSON.stringify(message),before);
});
test('P1 song requests add or insert only in the accepted role and archive queue',async()=>{
    const h=fixture('a'),store=new Map(),sharedStorage={getItem:key=>store.get(key)||null,setItem:(key,value)=>store.set(key,value)};
    h.c.localStorage=sharedStorage;const message=await accepted(h),before=JSON.stringify(message);
    assert.throws(()=>h.api.queueTrack(song('three')),/开启连续一起听/);
    h.api.setContinuous(true);
    assert.equal(h.api.queueTrack(song('three'),true),true);
    assert.equal(h.api.queueTrack(song('three')),false);
    assert.deepEqual(Array.from(h.api.session().sharedQueue,track=>track.id),['one','three','two']);
    assert.equal(await h.api.nextTrack(),true);
    assert.equal(h.api.session().track.id,'three');
    assert.equal(JSON.stringify(message),before);
    assert.ok([...store.entries()].some(([key,value])=>key.includes(encodeURIComponent(JSON.stringify(['a','one',message.music.invitation.id])))&&value.includes('three')));
    const otherArchive=fixture('a');otherArchive.c.localStorage=sharedStorage;otherArchive.chat.activeArchiveId='archive-two';otherArchive.c.currentChatId='a';
    const otherMessage=await accepted(otherArchive);otherArchive.api.setContinuous(true);
    assert.deepEqual(Array.from(otherArchive.api.session().sharedQueue,track=>track.id),['one','two']);
    assert.notEqual(otherMessage.music.invitation.id,message.music.invitation.id);
});
test('P1 ending together while quick next is pending invalidates the late result',async()=>{
    const h=fixture(),message=await accepted(h);h.api.setContinuous(true);let finish;
    h.c.UvUMusic.player.play=()=>new Promise(resolve=>finish=resolve);
    const pending=h.api.nextTrack();await h.api.end();h.state={...h.state,track:song('two')};finish(true);
    assert.equal(await pending,false);assert.equal(h.api.session(),null);assert.equal(message.music.invitation.status,'ended');
});
test('M37 timer is unreferenced in Node and disposed when the room ends',async()=>{
    const h=fixture();let unreferenced=false,cleared=false;const timer={unref(){unreferenced=true;}};
    h.c.setInterval=()=>timer;h.c.clearInterval=value=>{cleared=value===timer;};
    await accepted(h);assert.equal(unreferenced,true);
    await h.api.end();assert.equal(cleared,true);
});
test('M33 ending a room during awaited playback cannot revive it',async()=>{
    const h=fixture(),message=await accepted(h);let finish;h.c.UvUMusic.player.play=()=>new Promise(resolve=>finish=resolve);const pending=h.api.listen(song(),{chat:h.chat,message});await h.api.end();finish(true);assert.equal(await pending,false);assert.equal(h.api.session(),null);assert.equal(message.music.invitation.status,'ended');
});
test('M33 hidden pending invitations are not included in request plans',async()=>{
    const h=fixture();await h.api.share(song(),{invite:true});h.chat.history[0].isHidden=true;assert.equal(h.api.requestPlan(h.chat.history,h.chat).invitations.length,0);
});
test('M33 hiding an accepted source ends its live binding without altering the card facts',async()=>{
    const h=fixture(),message=await accepted(h);message.isHidden=true;assert.equal(h.api.session(),null);assert.equal(message.music.invitation.status,'accepted');
});
test('M33 same song ID on another Navidrome server cannot satisfy listen playback confirmation',async()=>{
    const h=fixture(),track=song('shared',{provider:'navidrome',serverId:'server_a'});await h.api.share(track,{invite:true});const message=h.chat.history[0];message.music.invitation.status='accepted';h.c.UvUMusic.player.play=async()=>{h.state={...h.state,track:{...track,serverId:'server_b'}};return true;};await assert.rejects(h.api.listen(track,{chat:h.chat,message}),/未开始|尚未开始|播放/);assert.equal(h.api.session(),null);
});
test('M33 returning to together song never toggles another server with identical track ID',async()=>{
    const h=fixture(),track=song('shared',{provider:'navidrome',serverId:'server_a'});await accepted(h,track);h.state={...h.state,track:{...track,serverId:'server_b'}};assert.equal(h.api.session().localPlayback,false);await h.api.togglePlayback();assert.equal(h.toggles,0);assert.equal(h.plays.at(-1).serverId,'server_a');
});
test('M35 disabling autonomy in flight rejects AI offer and creates no received music card',async()=>{
    const h=fixture();let enabled=true;h.c.UvUMusicCharacter={candidates:()=>enabled?[song()]:[]};const p=h.api.requestPlan([],h.chat);enabled=false;await h.api.consumeReply(command(p.invitations[0].id,'invite'),h.chat,p);assert.equal(h.chat.history.length,0);
});
test('M36 share includes only explicitly edited excerpt and no historical lyrics/audio credentials',async()=>{
    const h=fixture();await h.api.share({...song(),url:'https://audio.test?token=SECRET',cookie:'SECRET'},{lyrics:'我选的两句\n第二句'});const message=h.chat.history[0];assert.equal(message.music.lyrics,'我选的两句\n第二句');assert.ok(!JSON.stringify(message).includes('SECRET'));assert.ok(!message.content.includes('第一句'));assert.ok(message.content.includes('所选歌词'));
});
test('M36 cancelled awaited lyric sharing produces no card and archive change cannot reroute it',async()=>{
    const h=fixture(),controller=new AbortController();let finish;h.c.UvUMusic.lyrics=()=>new Promise(resolve=>finish=resolve);const pending=h.api.share(song(),{lyrics:true,signal:controller.signal});controller.abort();finish({lyric:'迟到歌词'});await assert.rejects(pending,{name:'AbortError'});assert.equal(h.chat.history.length,0);const pending2=h.api.share(song(),{lyrics:true});h.chat.activeArchiveId='two';finish({lyric:'迟到歌词'});await assert.rejects(pending2,/存档已变化/);assert.equal(h.chat.history.length,0);
});
