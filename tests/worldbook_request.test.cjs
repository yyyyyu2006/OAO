const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { EventTarget, Event } = globalThis;
const { root: baselineRoot, available: baselineAvailable } = require('./helpers/baseline_1900.cjs').baseline1900();
const repoRoot = path.resolve(__dirname, '..');
function fixture(provider, placeholder, type, injectedRole, sourceRoot = repoRoot) {
    const requests = [], errors = [];
    const chat = { id: 'world-test', realName: '晴', myName: '我', name: '群', maxMemory: 20, worldBookIds: ['head', 'middle', 'tail', 'off'], history: [
        { role: 'assistant', content: 'FLOOR_A', timestamp: 1700000000000 },
        { role: 'user', content: 'FLOOR_B', timestamp: 1700000001000 },
        { role: 'assistant', content: 'FLOOR_C', timestamp: 1700000002000 },
        { role: 'user', content: 'FLOOR_D', timestamp: 1700000003000 },
    ] };
    let rolls = 0;
    const c = vm.createContext({ db: { characters: type === 'private' ? [chat] : [], groups: type === 'group' ? [chat] : [], worldBooks: [
        { id:'head', position:'before', content:'WORLD_HEAD', rules:{advancedEnabled:true,constant:true,probability:50} },
        { id:'middle', position:'before', depth:1, content:'WORLD_MIDDLE', rules:{advancedEnabled:true,constant:true,chatDepth:2,role:'system'} },
        { id:'tail', position:'after', depth:2, content:'WORLD_TAIL', rules:{advancedEnabled:true,constant:true,chatDepth:0,role:injectedRole} },
        { id:'off', position:'before', content:'WORLD_PREVIOUSLY_DISABLED', rules:{advancedEnabled:true,enabled:false} }
    ], apiSettings:{provider,url:'https://test.invalid',key:'fake',model:'test',streamEnabled:false} },
        AbortController, structuredClone, setTimeout, clearTimeout,
        Math: Object.assign(Object.create(Math), { random: () => { rolls++; return 0.1; } }),
        console:{log(){},error(){},warn(){}}, currentChatId:chat.id,currentChatType:type,isGenerating:false,
        AudioManager:{unlock(){}},getReplyBtn:{},regenerateBtn:{},typingIndicator:{style:{}},messageArea:{},
        filterHistoryForAI:(chat,history)=>history.map(m=>({...m})),pad:n=>String(n).padStart(2,'0'),getRandomValue:v=>v,
        fetch:async (url,init)=>{requests.push(JSON.parse(init.body)); const payload=provider==='gemini'?{candidates:[{content:{parts:[{text:'reply'}]}}]}:{choices:[{message:{content:'reply'}}]}; return {ok:true,headers:{get:()=>''},text:async()=>JSON.stringify(payload),json:async()=>payload};},
        showApiError:error=>errors.push(error.message),
    });
    require('./helpers/api_transport.cjs')(c);
    vm.runInContext(fs.readFileSync(path.join(repoRoot,'js/modules/worldbook_rules.js'),'utf8'),c);
    c.generatePrivateSystemPrompt = c.generateGroupSystemPrompt = chat => 'ORIGINAL_RULES\n' + ['limit_break','before','after','guidelines'].map(position => (chat.worldBookIds || []).map(id => c.db.worldBooks.find(b => b.id === id && b.position === position)).filter(Boolean).sort((a,b)=>(a.depth||100)-(b.depth||100)).map(b=>b.content).join('\n')).join('\n') + (placeholder ? '\n【动态插入: 聊天记录】\nORIGINAL_END' : '');
    vm.runInContext(fs.readFileSync(path.join(sourceRoot,'js/modules/chat_ai.js'),'utf8'),c);
    const realDelivery = c.handleAiReplyContent;
    c.handleAiReplyContent=async()=>{};
    return {c,chat,requests,errors,realDelivery,rolls:()=>rolls};
}
for(const provider of ['newapi','gemini'])for(const placeholder of [false,true])test(`actual diagnostic preserves ${provider}/${placeholder} body and static selection`,async()=>{
 const plain=fixture(provider,placeholder,'private','system'),observed=fixture(provider,placeholder,'private','system');
 observed.c.localStorage={getItem:()=>null,setItem(){}};
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/modules/request_memory_diagnostics.js'),'utf8'),observed.c);
 observed.c.UvURequestDiagnostics.setEnabled(true);
 await plain.c.getAiReply(plain.chat.id,'private');await observed.c.getAiReply(observed.chat.id,'private');
 assert.deepEqual(observed.errors,[]);assert.deepEqual(observed.requests,plain.requests);assert.equal(observed.rolls(),plain.rolls());
 const report=observed.c.UvURequestDiagnostics.get(observed.chat,'private');assert.equal(report.status,'completed');assert.ok(report.worldBooks.some(b=>b.id==='middle'&&b.matched));assert.ok(report.worldBooks.some(b=>b.id==='off'&&b.matched));assert.ok(report.fieldCount>0);
});

for (const provider of ['newapi', 'gemini']) test(`secondary injection diagnostics observe the real ${provider} request without changing it`, async () => {
 const plain=fixture(provider,false,'private','system'),observed=fixture(provider,false,'private','system');
 for(const f of [plain,observed]){
  f.c.window=f.c;f.c.globalThis=f.c;
  f.c.UvUAutonomousMemos={temporaryContext:()=> '\n\n【临时手记回看】PRIVATE_AUTONOMOUS_NOTE\n【临时手记结束】',schedule(){},consumeTemporaryContext:async()=>{}};
  f.c.buildPromptWithVectorMemory=(chat,build)=>build()+'\n\n[记忆契机]\nPRIVATE_COMMITMENT_CUE';
  f.c.UvULifeBus={chatContextEnabled:()=>true,appendContext:async body=>{
   const next=structuredClone(body),block='\n\n<secondary_life_context priority="low">PRIVATE_LIFE_EVENT</secondary_life_context>';
   if(provider==='gemini')next.system_instruction.parts[0].text+=block;
   else next.messages[0].content+=block;
   return next;
  }};
 }
 observed.c.localStorage={getItem:()=>null,setItem(){}};
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/modules/request_memory_diagnostics.js'),'utf8'),observed.c);
 observed.c.UvURequestDiagnostics.setEnabled(true);
 await plain.c.getAiReply(plain.chat.id,'private');await observed.c.getAiReply(observed.chat.id,'private');
 assert.deepEqual(observed.errors,[]);assert.deepEqual(observed.requests,plain.requests);
 const report=observed.c.UvURequestDiagnostics.get(observed.chat,'private');
 const blocks=Object.fromEntries(report.blocks.map(item=>[item.kind,item]));
 for(const kind of ['autonomousMemo','memoryCommitmentCue','lifeBus'])assert.equal(blocks[kind].matched,true,kind);
 assert.doesNotMatch(JSON.stringify(report),/PRIVATE_AUTONOMOUS_NOTE|PRIVATE_COMMITMENT_CUE|PRIVATE_LIFE_EVENT/);
});

for (const provider of ['newapi', 'gemini']) for (const internal of [false, true]) test(`real chat builder keeps life setting A=${internal} byte-identical to 1900 when B is off: ${provider}`, { skip: !baselineAvailable }, async () => {
    const baseline = fixture(provider, false, 'private', 'system', baselineRoot);
    const current = fixture(provider, false, 'private', 'system');
    class DetailEvent extends Event { constructor(type, options = {}) { super(type); this.detail = options.detail; } }
    current.c.window = current.c; current.c.globalThis = current.c;
    current.c.EventTarget = EventTarget; current.c.Event = Event; current.c.CustomEvent = DetailEvent;
    const settings = new Map();
    current.c.dexieDB = { globalSettings: { get: async key => settings.has(key) ? { key, value: settings.get(key) } : undefined,
        put: async row => { settings.set(row.key, row.value); } } };
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/modules/life_bus.js'), 'utf8'), current.c);
    await current.c.UvULifeBus.saveSettings({ internal, chatContext: false });
    await baseline.c.getAiReply(baseline.chat.id, 'private');
    await current.c.getAiReply(current.chat.id, 'private');
    assert.equal(current.requests.length, 1);
    assert.equal(Buffer.from(JSON.stringify(current.requests[0])).compare(Buffer.from(JSON.stringify(baseline.requests[0]))), 0);
});

for (const provider of ['newapi', 'gemini']) test(`real ${provider} request appends B only after the complete 1900 system prompt`, async () => {
    const baseline = fixture(provider, false, 'private', 'system');
    const current = fixture(provider, false, 'private', 'system');
    class DetailEvent extends Event { constructor(type, options = {}) { super(type); this.detail = options.detail; } }
    const configureCalendar = fixture => {
        vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/modules/calendar_core.js'), 'utf8'), fixture.c);
        fixture.c.db.characters = [fixture.chat];
        fixture.c.db.calendarData = { version: 3, revision: 0, events: [], moods: [], periods: [], observations: [],
            profiles: [{ owner: fixture.c.UvUCalendar.owner(fixture.chat), shareSchedule: true, shareMood: false }],
            prefs: { cycleDays: 28, periodDays: 5, predictionEnabled: true, ovulationEnabled: true } };
        const owner = fixture.c.UvUCalendar.owner(fixture.chat), today = fixture.c.UvUCalendar.today();
        fixture.c.db.calendarData.events.push({ id: 'shared-day', owner, title: '已授权约定', start: today, end: today, time: '', endTime: '', repeat: 'none', until: '', except: [], note: '', location: '', color: '#a9cbea', locked: false, status: 'planned', source: 'manual', rev: 1 });
    };
    configureCalendar(baseline);
    configureCalendar(current);
    baseline.c.window = baseline.c;
    current.c.window = current.c; current.c.globalThis = current.c;
    current.c.EventTarget = EventTarget; current.c.Event = Event; current.c.CustomEvent = DetailEvent;
    const settings = new Map();
    current.c.dexieDB = { globalSettings: { get: async key => settings.has(key) ? { key, value: settings.get(key) } : undefined,
        put: async row => { settings.set(row.key, row.value); } } };
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/modules/life_bus.js'), 'utf8'), current.c);
    await current.c.UvULifeBus.saveSettings({ internal: false, chatContext: true });
    await baseline.c.getAiReply(baseline.chat.id, 'private');
    await current.c.getAiReply(current.chat.id, 'private');
    assert.equal(baseline.requests.length, 1, baseline.errors.join('; ') || '1900 fixture did not issue a request');
    assert.equal(current.requests.length, 1, current.errors.join('; ') || 'current fixture did not issue a request');
    const body = current.requests[0];
    const system = provider === 'gemini' ? body.system_instruction.parts.map(item => item.text).join('\n') : body.messages.find(item => item.role === 'system').content;
    const baselineBody = baseline.requests[0];
    const baselineSystem = provider === 'gemini' ? baselineBody.system_instruction.parts.map(item => item.text).join('\n') : baselineBody.messages.find(item => item.role === 'system').content;
    assert.match(system, /已授权约定/);
    assert.match(system, /<secondary_life_context priority="low">/);
    assert.ok(system.startsWith('ORIGINAL_RULES'));
    assert.ok(system.endsWith('</secondary_life_context>'));
    const rule = '\n\n【附加资料使用规则】';
    assert.equal((system.match(/【附加资料使用规则】/g) || []).length, 1);
    assert.match(system, /仅在与当前话题相关时自然参考，并沿用角色设定、世界书、聊天规则和角色原有的表达方式/);
    const prefix = baselineSystem.slice(0, baselineSystem.indexOf(rule));
    assert.equal(system.slice(0, system.indexOf(rule)), prefix);
    assert.ok(system.startsWith(baselineSystem));
    assert.ok(system.indexOf('【已授权日历资料】') < system.indexOf('<secondary_life_context'));
    const history = provider === 'gemini' ? body.contents : body.messages.filter(item => item.role !== 'system');
    assert.ok(!JSON.stringify(history).includes('secondary_life_context'));
});
test('broken optional request observer does not suppress ordinary replies',async()=>{
 const f=fixture('newapi',false,'private','system');f.c.UvURequestDiagnostics={isEnabled:()=>true,begin:()=>{throw Error('observer failed');},finish:()=>{throw Error('observer failed');}};
 await f.c.getAiReply(f.chat.id,'private');assert.equal(f.requests.length,1);assert.deepEqual(f.errors,[]);
});
test('broken optional diagnostic toggle does not suppress ordinary replies',async()=>{
 const f=fixture('newapi',false,'private','system');f.c.UvURequestDiagnostics={isEnabled:()=>{throw Error('toggle failed');}};await f.c.getAiReply(f.chat.id,'private');assert.equal(f.requests.length,1);assert.deepEqual(f.errors,[]);
});
test('unselected advanced rules preserve bound worldbooks and legacy depth order', async () => {
    const f = fixture('newapi', false, 'private', 'system');
    f.c.db.worldBooks.forEach(book => { book.rules.advancedEnabled = false; });
    f.c.db.worldBooks.find(book => book.id === 'head').depth = 3;
    f.c.db.worldBooks.find(book => book.id === 'middle').depth = 1;
    f.c.db.worldBooks.find(book => book.id === 'tail').depth = 2;
    await f.c.getAiReply(f.chat.id, 'private');
    const text = JSON.stringify(f.requests[0]);
    for (const word of ['WORLD_HEAD', 'WORLD_MIDDLE', 'WORLD_TAIL', 'WORLD_PREVIOUSLY_DISABLED']) assert.ok(text.includes(word), text);
    assert.equal(f.rolls(), 0);
    const system = f.requests[0].messages.find(message => message.role === 'system').content;
    assert.ok(system.indexOf('WORLD_MIDDLE') < system.indexOf('WORLD_TAIL'));
    assert.ok(system.indexOf('WORLD_HEAD') < system.indexOf('WORLD_TAIL')); // Original positions take priority over cross-position depth.
});
for (const provider of ['newapi','gemini']) for (const placeholder of [false,true]) for (const type of ['private','group']) for (const role of ['system','user','assistant']) {
    test('static worldbook request ' + [provider,placeholder,type,role].join('/'), async () => {
        const f=fixture(provider,placeholder,type,role), original=JSON.stringify(f.chat.history);
        await f.c.getAiReply(f.chat.id,type);
        assert.deepEqual(f.errors,[]);assert.equal(f.requests.length,1);assert.equal(f.rolls(),0);
        const body=f.requests[0], text=JSON.stringify(body), sequence=provider==='gemini'?body.contents:body.messages;
        const systemText=provider==='gemini'?body.system_instruction.parts.map(part=>part.text).join('\n'):
            body.messages.filter(message=>message.role==='system').map(message=>message.content).join('\n');
        for(const word of ['WORLD_HEAD','WORLD_MIDDLE','WORLD_TAIL'])assert.equal(text.split(word).length-1,1,text);
        assert.ok(text.includes('WORLD_PREVIOUSLY_DISABLED'));assert.ok(!text.includes('worldBookInjection'));
        assert.equal(JSON.stringify(f.chat.history),original);
        assert.ok(systemText.includes('WORLD_HEAD')&&systemText.includes('WORLD_MIDDLE')&&systemText.includes('WORLD_TAIL'),text);
        assert.ok(!sequence.some(m=>m.worldBookInjection));
        const latest=sequence.find(m=>JSON.stringify(m).includes('FLOOR_D'));
        assert.ok(JSON.stringify(latest).includes('<user_input>'),text);
        assert.ok(!JSON.stringify(sequence.filter(message=>message.role!=='system')).includes('WORLD_MIDDLE'));
        assert.ok(systemText.indexOf('WORLD_MIDDLE')<systemText.indexOf('ORIGINAL_END')||!placeholder,text);
        if(provider==='newapi')assert.equal(sequence.at(-1).role,'user');
    });
}
for (const provider of ['newapi','gemini']) test('call summary ignores removed activation switches: ' + provider, async () => {
    const f=fixture(provider,false,'private','system');
    f.c.resolveAuxiliaryApiConfig=(route,config)=>config;
    f.c.getContextMemoryJournals=()=>[];
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/modules/chat_ai_call.js'),'utf8'),f.c);
    assert.equal(await f.c.generateCallSummary(f.chat,[{role:'user',type:'audio',content:'通话内容'}]),'reply');
    assert.equal(f.requests.length,1);const text=JSON.stringify(f.requests[0]);
    assert.ok(text.includes('WORLD_HEAD'));assert.ok(text.includes('WORLD_PREVIOUSLY_DISABLED'));
});

for (const provider of ['newapi','gemini']) test('scene uses static worldbooks without changing history or running online tools: '+provider,async()=>{
    const f=fixture(provider,false,'private','system');
    f.c.crypto=require('node:crypto').webcrypto;
    for(const file of ['chat_scene.js','chat_scene_reply.js'])
        vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/modules',file),'utf8'),f.c);
    f.c.getContextMemoryJournals=()=>[];
    f.c.UvUScene.deliver=async()=>true;
    f.chat.sceneMode=f.c.UvUScene.defaultMode();f.chat.sceneMode.enabled=true;
    let tools=0;
    f.c.prepareMcpChatContext=async()=>{tools++;return 'MCP_SHOULD_NOT_RUN';};
    f.c.getStickerDescriptionContext=()=>{tools++;return 'STICKERS_SHOULD_NOT_RUN';};
    f.c.window={UvUMusicChat:{requestPlan:()=>{tools++;return {instructions:'MUSIC_SHOULD_NOT_RUN'};}}};
    const original=JSON.stringify(f.chat.history);
    await f.c.getAiReply(f.chat.id,'private');
    assert.deepEqual(f.errors,[]);assert.equal(f.requests.length,1);assert.equal(f.rolls(),0);assert.equal(tools,0);
    const body=JSON.stringify(f.requests[0]);
    for(const value of ['WORLD_HEAD','WORLD_MIDDLE','WORLD_TAIL'])assert.equal(body.split(value).length-1,1);
    assert.match(body,/WORLD_PREVIOUSLY_DISABLED/);assert.doesNotMatch(body,/SHOULD_NOT_RUN/);
    assert.equal(JSON.stringify(f.chat.history),original);
});

for (const provider of ['newapi', 'gemini']) {
    const firstSystem = body => provider === 'gemini' ? body.system_instruction.parts[0].text : body.messages[0].content;

    test(`T.T. copies literal history into the original placeholder for ${provider}`, async () => {
        const f = fixture(provider, true, 'private', 'system');
        f.chat.history[0].content = "开头 $& $' $` $$ 结尾";
        await f.c.getAiReply(f.chat.id, 'private');
        assert.deepEqual(f.errors, []);
        const system = firstSystem(f.requests[0]);
        assert.ok(system.includes(f.chat.history[0].content));
        assert.doesNotMatch(system, /【动态插入: 聊天记录】/);
        assert.ok(system.indexOf('</chat_history>') < system.indexOf('ORIGINAL_END'));
    });

    test(`extension order preserves the legacy prefix and message roles for ${provider}`, async () => {
        const base = fixture(provider, false, 'private', 'system');
        const f = fixture(provider, false, 'private', 'system');
        const {c, chat} = f;
        c.window = c;
        const block = name => '\n\n<' + name + '>';
        const append = name => (body) => {
            if (provider === 'gemini') body.system_instruction.parts[0].text += block(name);
            else body.messages[0].content += block(name);
            return body;
        };
        c.getStickerDescriptionContext = () => block('sticker');
        c.getStickerSemanticContext = async () => block('sticker-meaning');
        c.getEnvironmentContext = async () => block('environment');
        c.UvUCalendar = {context: () => block('calendar')};
        c.UvULifeBus = {chatContextEnabled: () => true, appendContext: append('life')};
        c.prepareMcpChatContext = async () => block('mcp');
        c.UvUVisualMemoryContext = {enabled: () => true, prepare: async () => ({results: [{}]}),
            readPermissions: async () => ({visualEnabled: true, albumEnabled: true, imagesApproved: true}),
            apply: async (body, _provider, _prepared, {appendText}) => ({
                requestBody: appendText === false ? body : append('visual')(body), block: '<visual>'
            })};
        c.UvUVisualReferenceAlbum = {enabled: () => true, prepare: async () => ({}),
            apply: async (body, _provider, _prepared, {appendSystemText}) => ({
                requestBody: appendSystemText === false ? body : append('album')(body), block: '<album>'
            })};
        c.UvUAutonomousMemos = {temporaryContext: () => block('autonomous'), schedule() {}};
        c.getCharacterMemoContext = () => block('memo');
        c.getVectorMemoryContext = async () => block('vector');
        c.buildPromptWithVectorMemory = (_chat, build, context) => build() + context + block('commitment');
        c.UvUMusicChat = {requestPlan: () => ({instructions: block('music')})};
        c.prepareDocumentContext = history => ({history, instructions: block('document'), sources: []});
        c.UvUPatPat = {normalizeSettings: () => ({characterEnabled: true}), rolePrompt: () => block('pat')};
        await base.c.getAiReply(base.chat.id, 'private');
        await c.getAiReply(chat.id, 'private', false, 'REVISION_GUIDANCE');
        assert.deepEqual(f.errors, []);
        const system = firstSystem(f.requests[0]);
        assert.ok(system.startsWith(firstSystem(base.requests[0]) + '\n\n【附加资料使用规则】'));
        const expected = ['sticker', 'sticker-meaning', 'pat', 'environment', 'calendar', 'life', 'mcp', 'album',
            'autonomous', 'memo', 'visual', 'vector', 'commitment', 'music', 'document'];
        assert.deepEqual([...system.matchAll(/\n\n<([a-z-]+)>/g)].map(match => match[1]), expected);
        assert.ok(system.endsWith('REVISION_GUIDANCE\n请仅针对本次回复遵循以上修改方向；保留原有角色设定和既有规则。'));
        const history = body => provider === 'gemini' ? body.contents : body.messages.slice(1);
        assert.deepEqual(history(f.requests[0]), history(base.requests[0]));
    });
}

test('a saved permission revoked during preparation drops both optional visuals without changing the base request', async () => {
    for (const provider of ['newapi', 'gemini']) {
        const base = fixture(provider, false, 'private', 'system');
        const f = fixture(provider, false, 'private', 'system');
        const c = f.c;
        let reads = 0;
        const apply = async body => {
            body = JSON.parse(JSON.stringify(body));
            if (provider === 'gemini') body.contents.at(-1).parts.push({ inline_data: { data: 'fixture', mime_type: 'image/png' } });
            else body.messages.at(-1).content = [{ type: 'image_url', image_url: { url: 'data:image/png;base64,YQ==' } }];
            return { requestBody: body, block: '<private-fixture>', attached: 1 };
        };
        c.UvUVisualMemoryContext = {
            enabled: () => true,
            readPermissions: async () => {
                const allowed = ++reads === 1;
                return { visualEnabled: allowed, albumEnabled: allowed, imagesApproved: allowed };
            },
            prepare: async () => ({ results: [{}] }),
            apply
        };
        c.UvUVisualReferenceAlbum = { enabled: () => true, prepare: async () => ({}), apply: async body => ({ ...await apply(body), attached: true }) };
        await base.c.getAiReply(base.chat.id, 'private');
        await c.getAiReply(f.chat.id, 'private');
        assert.equal(reads, 2);
        assert.deepEqual(f.errors, []);
        assert.equal(JSON.stringify(f.requests[0]), JSON.stringify(base.requests[0]));
    }
});

test('reply based on edited history is discarded after the real request returns', async () => {
    const f = fixture('newapi', false, 'private', 'system');
    const fetch = f.c.fetch;
    let release, entered;
    const started = new Promise(resolve => { entered = resolve; });
    f.c.fetch = async (...args) => {
        const response = await fetch(...args);
        await new Promise(resolve => { release = resolve; entered(); });
        return response;
    };
    let delivered = 0;
    f.c.handleAiReplyContent = async () => { delivered++; };
    const pending = f.c.getAiReply(f.chat.id, 'private');
    await started;
    f.chat.history.at(-1).content = 'EDITED_DURING_GENERATION';
    release();
    await pending;
    assert.deepEqual(f.errors, []);
    assert.equal(f.requests.length, 1);
    assert.equal(delivered, 0);
});

for (const stream of [false, true]) test('changing the relationship during reply pacing drops follow-up jobs (' + stream + ')', async () => {
    for (const blocked of [false, true]) {
        const f = fixture('newapi', false, 'private', 'system');
        const { c, chat } = f, effects = [], statuses = [];
        const raw = '[晴的消息：本轮回复]';
        let resume, reached;
        const waiting = new Promise(resolve => { reached = resolve; });
        Object.assign(c, {
            window: c, TextDecoder, TextEncoder,
            handleAiReplyContent: f.realDelivery,
            fetch: async () => stream
                ? new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: raw } }] }) + '\n\n')
                : new Response(JSON.stringify({ choices: [{ message: { content: raw } }] })),
            showIncomingMessageNotifications() {}, renderChatList() {}, renderMessages() {}, recalculateChatStatus() {},
            addMessageBubble() {}, escapeMessageRegex: text => text,
            getMixedContent: text => [{ type: 'text', content: text }],
            beginChatMutation: value => ({ before: [...value.history], fields: [], clone: structuredClone }),
            saveChatMutation: async () => true, saveData: async () => {},
            setTimeout: callback => { resume = callback; reached(); return 1; },
            scheduleAutoMemory: () => effects.push('memory'),
            scheduleCharacterMemos: () => effects.push('memo'),
            checkCharacterAvatar: async () => effects.push('avatar'),
            UvURequestDiagnostics: { isEnabled: () => true, begin: () => ({}), finish: (_, status) => statuses.push(status) }
        });
        vm.runInContext(fs.readFileSync(path.join(repoRoot, 'js/modules/chat_relationship.js'), 'utf8'), c);
        c.refreshRelationshipUI = () => {};
        c.checkCharacterBlacklist = async () => effects.push('relationship');
        c.db.apiSettings.streamEnabled = stream;
        const pending = c.getAiReply(chat.id, 'private');
        const paced = await Promise.race([waiting.then(() => true), pending.then(() => false)]);
        assert.equal(paced, true, f.errors.join(', '));
        if (blocked) await c.updateChatRelationship(chat, relationship => { relationship.self.blocked = true; });
        resume();
        await pending;
        assert.deepEqual(f.errors, []);
        assert.deepEqual(statuses, [blocked ? 'stale' : 'completed']);
        assert.equal(chat.history.some(message => message.content === raw), !blocked);
        assert.deepEqual(effects, blocked ? [] : ['memory', 'memo', 'avatar', 'relationship']);
    }
});

test('F-141 real-reply decisions strip role pat marks before the common delivery path', async () => {
    const f = fixture('newapi', false, 'private', 'system');
    const { c, chat } = f;
    c.window = c;
    vm.runInContext(fs.readFileSync(path.join(repoRoot, 'js/modules/chat_pat_pat.js'), 'utf8'), c);
    c.UvURealReply = { isExpectedLastMessage: () => true, isSilentDecision: () => false, isQuietNow: () => false };
    chat.realReply = { enabled: true };
    chat.patPatSettings = { characterEnabled: true };
    const plain = '本轮的文字回复';
    const raw = plain + '<uvu_pat_pat>{"action":"轻拍","suffix":"一下"}</uvu_pat_pat>';
    c.fetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: raw } }] }));
    const delivered = [];
    c.handleAiReplyContent = async (text, ...args) => {
        delivered.push(text);
        return args[8]?.() ?? true;
    };
    await c.getAiReply(chat.id, 'private', false, '', { realReply: true, realReplyPrompt: '本轮主动联系' });
    await c.getAiReply(chat.id, 'private');
    assert.deepEqual(f.errors, []);
    assert.deepEqual(delivered, [plain, raw]);
});

test('automatic summaries are scheduled only after delivery in the original reply scope', async () => {
    for (const mode of ['delivered', 'group', 'undelivered', 'cancelled', 'archive', 'history', 'deleted']) {
        const type = mode === 'group' ? 'group' : 'private';
        const { c, chat, errors } = fixture('newapi', false, type, 'system');
        const calls = [];
        chat.activeArchiveId = 'original';
        c.scheduleAutoMemory = (...args) => calls.push(args);
        c.handleAiReplyContent = async () => {
            if (mode === 'undelivered') return false;
            if (mode === 'cancelled') c.getChatGeneration().controller.abort();
            if (mode === 'archive') chat.activeArchiveId = 'new';
            if (mode === 'history') chat.history = [...chat.history];
            if (mode === 'deleted') c.db.characters = [];
            return true;
        };
        await c.getAiReply(chat.id, type);
        assert.deepEqual(errors, [], mode);
        assert.deepEqual(calls, ['delivered', 'group'].includes(mode) ? [[chat.id, type]] : [], mode);
    }
});
