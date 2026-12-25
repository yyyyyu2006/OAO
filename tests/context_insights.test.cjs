const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { evidenceFixture } = require('./helpers/memory_evidence.cjs');

function modules(globals, ...names) {
    const c = vm.createContext({ setTimeout, clearTimeout, ...globals });
    for (const name of names) vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/modules', name + '.js'), 'utf8'), c);
    return c;
}

test('binding preview matches static slots and depth, including group omissions, without activation or writes', () => {
    const books = [
        { id:'free', name:'破限', content:'仅限私聊', position:'limit_break' },
        { id:'before', name:'甲', content:'人设之前', position:'before', depth:0, rules:{ advancedEnabled:true, probability:0 } },
        { id:'first', name:'乙', content:'更早的背景', position:'before', depth:20 },
        { id:'after', name:'丙', content:'人设之后', position:'after' },
        { id:'rule', name:'规则', content:'聊天规则', position:'guidelines' },
        { id:'empty', name:'空', content:'  ', position:'before' },
        { id:'bad', name:'无效', content:'未支持', position:'unsupported' }
    ];
    const chat = { worldBookIds:[...books.map(b => b.id), 'deleted'] };
    const saved = JSON.stringify({ books, chat });
    const { OAOContextInsights: ui } = modules({ db: { worldBooks: books }, buildWorldBookPlan:assert.fail },
        'chat_ai_prompt', 'worldbook_rules', 'context_insights');
    const p = ui.bookPreview(chat, 'private'), g = ui.bookPreview(chat, 'group');
    assert.equal(p.groups.map(group => group.name).join('、'), '破限、人设前、人设后、聊天规范');
    assert.equal(p.groups[1].items.map(item => item.name + item.depth).join('/'), '乙20/甲100');
    assert.equal(p.count, 5);
    assert.equal(g.count, 4);
    assert.ok(g.total > 0 && g.total < p.total);
    assert.equal(g.omitted.map(row => row.reason).join('|'), '群聊没有破限位置|正文为空|位置不受支持|绑定已失效');
    assert.equal(ui.bookPreview({}, 'private').count, 0);
    assert.equal(JSON.stringify({ books, chat }), saved);
});

test('input composition excludes output, cache, API totals and unmatched worldbooks', () => {
    const c = modules({ db: { worldBooks: ['甲', '乙'].map(id => ({id, content: id + '正文', position:'after'})) },
        getContextMemoryJournals: () => [], getAutoMemoryContextHistory: chat => chat.history },
        'chat_ai_prompt', 'context_insights');
    const chat = { id:'chat', activeArchiveId:'main', worldBookIds: ['甲','乙'], history:[{role:'user',content:'正常'},
        {isThinking:true,content:'思考'}, {relationshipDelivery:true,content:'转发'}, {isContextDisabled:true,content:'不读'}] };
    c.generatePrivateSystemPrompt = () => '甲正文 乙正文';
    const preview = c.OAOContextInsights.usageSnapshot(chat,'private');
    assert.equal(preview.floorCount, 1);
    assert.equal(preview.history, c.countTextTokens('正常'));
    for (const body of [
        { messages:[{role:'system',content:'甲正文 父母周末来访'},{role:'user',content:'乙正文'}] },
        { system_instruction:{parts:[{text:'甲正文 父母周末来访'}]},contents:[{role:'user',parts:[{text:'乙正文'}]}] }
    ]) {
        const data = c.estimateChatTokenUsage(chat, 'private', '甲正文 乙正文', [], '', body);
        // The original details list represents bindings, not confirmed matches.
        assert.equal(data.worldBook, c.countTextTokens('甲正文'));
        assert.equal(data.history, c.countTextTokens('乙正文'));
        c.recordChatTokenUsage(chat,'private',{prompt_tokens:2000},data,'newapi');
        const snapshot = c.OAOContextInsights.usageSnapshot(chat,'private');
        assert.equal(snapshot.preview,false);
        assert.equal(snapshot.worldBook,data.worldBook);
        assert.equal(c.OAOContextInsights.usageSnapshot({...chat,activeArchiveId:'other'},'private').preview,true);
        const result = c.OAOContextInsights.composition({ ...data, cachedPromptTokens:400, promptTokens:2000, completionTokens:125, reasoningTokens:25 });
        assert.equal(result.total, data.total);
        assert.ok(Math.abs(result.parts.reduce((s,p) => s + p.percent, 0) - 100) < 1e-6);
    }
    assert.equal(c.OAOContextInsights.composition({history:-1, cot:NaN}).parts.length, 0);
});

test('storage health isolates denied APIs, stale results and actual local export records from reminder time', async () => {
    const fields = new Map(), saved = new Map();
    const byId = id => {
        if (!fields.has(id)) fields.set(id, {isConnected:true, classList:{toggle(){}, contains(){return false;}}});
        return fields.get(id);
    };
    const storage = { estimate: async () => ({usage:91, quota:100}), persisted: async () => false, persist:async()=>true };
    const c = modules({ navigator:{ storage }, document:{getElementById:byId}, formatBytes:x=>x+' B',
        db:{backupReminderSettings:{enabled:true,lastReminderTime:Date.now(),interval:3}},
        localStorage:{getItem:key => saved.get(key),setItem:(key,value)=>saved.set(key,value)} }, 'storage_health');
    const health = c.OAOStorageHealth, status = key => byId('storage-health-' + key).textContent;
    await health.refresh();
    assert.equal(status('last'), '暂无本机记录');
    assert.match(status('alert'), /接近上限/);
    let finish;
    storage.estimate = () => new Promise(resolve => { finish = resolve; });
    const pending = health.refresh();
    storage.estimate = () => { throw Error(); };
    storage.persisted = async () => true;
    await health.refresh();
    finish({usage:60, quota:100});
    await pending;
    assert.equal(status('space'), '读取失败');
    assert.equal(status('persistence'), '已开启');
    Object.defineProperty(c.navigator, 'storage', {get(){throw Error();}});
    health.recordExport('partial');
    await health.refresh();
    assert.equal(status('persistence'), '读取失败');
    assert.match(status('alert'), /未含聊天/);
    assert.deepEqual(Object.keys(JSON.parse(saved.get('oao.local-export.v1'))).sort(), ['kind','time']);
    health.recordExport('chats');
    assert.match(status('last'), /^含聊天/);
    assert.ok(byId('manual-persist-btn').hidden);
});

async function evidence(mode, type = 'private') {
    const { c, chat, say, request, requests, embeddings } = evidenceFixture({ eventRecallMode:mode }, type);
    chat.maxMemory = 2;
    c.localStorage = {setItem(){}};
    const recorder = c.UvURequestDiagnostics;
    recorder.setEnabled(true);
    say('user', '我们约好周六一起去海洋馆看白鲸。');
    say('user', '海洋馆临时取消了，没有去成。');
    say('user', '今晚吃面。');
    const wire = await request('白鲸那次后来怎么样了？');
    const report = recorder.get(chat, type);
    const stored = structuredClone(chat);
    c.dexieDB = { [type === 'group' ? 'groups' : 'characters']:{get:async()=>stored} };
    return { c, chat, stored, report, wire, recorder, requests, embeddings,
        read:() => recorder.readEventEvidence(chat,type,report.id,0) };
}

test('event evidence is on demand, scoped and absent from reports; preview adds nothing to a request', async () => {
    for (const [mode, type] of [['on','private'],['preview','private'],['on','group']]) {
        const { c, chat, stored, report, wire, read, recorder, requests, embeddings } = await evidence(mode, type);
        assert.equal(wire.includes('海洋馆临时取消'), mode === 'on');
        assert.equal(c.UvUMemoryEventRecall.explanation(report).selected[0].reason, '关联到后续');
        const rows = await read();
        assert.equal(rows?.length, 2);
        assert.match(rows[1].quote, /取消/);
        assert.doesNotMatch(JSON.stringify(recorder.get(chat,type)), /海洋馆|白鲸|"(?:stamp|offset|quote)":/);
        assert.equal(requests.length, 1);
        assert.equal(embeddings.length, 0);
        stored.history[1].isWithdrawn = true;
        assert.equal(await read(), null);
        delete stored.history[1].isWithdrawn;
        const archive = chat.activeArchiveId;
        chat.activeArchiveId = 'another';
        assert.equal(await read(), null);
        chat.activeArchiveId = archive;
        chat.history[0].id = 'same-floor-new-message';
        assert.equal(await read(), null);
    }
});

test('a report replaced, cleared or disabled during local evidence lookup never returns the previous excerpt', async () => {
    for (const action of ['replace','disable','clear']) {
        const { c, chat, stored, recorder, read } = await evidence('on');
        let finish;
        c.dexieDB.characters.get = () => new Promise(resolve => { finish = resolve; });
        const pending = read();
        if (action === 'disable') recorder.setEnabled(false);
        else if (action === 'replace') recorder.begin(chat,'private',{messages:[]});
        else recorder.clear(chat);
        finish(stored);
        assert.equal(await pending, null);
    }
});

test('a pinned journal needs a matching system fragment, current permission and identical stored and live copies', async () => {
    const chat = { id:'a', activeArchiveId:'main', history:[{id:'m'}], memoryJournals:[
        {id:'one', title:'路线', content:'还书要走北门。', isFavorited:true, sourceMessageIds:['m']},
        {id:'two', title:'归还', content:'晚上已经还书。', isFavorited:true}
    ] };
    const saved = structuredClone(chat);
    const c = modules({ localStorage:{setItem(){}}, getContextMemoryJournals:c => c.memoryJournals.filter(j => j.isFavorited),
        UvUMemoryEventRecall:{ readSaved:async()=>saved } }, 'request_memory_diagnostics');
    const recorder = c.UvURequestDiagnostics;
    recorder.setEnabled(true);
    const journals = chat.memoryJournals.map(j => ({id:j.id, title:j.title, fragment:'标题：'+j.title+'\n内容：'+j.content}));
    const {id} = recorder.begin(chat,'private',{messages:[{role:'system',content:journals[0].fragment},
        {role:'user',content:journals[1].fragment}]},{journals});
    const read = (n=0) => recorder.readJournalEvidence(chat,'private',id,n);
    assert.doesNotMatch(JSON.stringify(recorder.get(chat)), /走北门|已经还书|"stamp":/);
    assert.equal((await read())[0].quote,'还书要走北门。');
    assert.equal(await read(1),null);
    for (const owner of [saved, chat]) {
        const j = owner.memoryJournals[0];
        for (const [object, key, value] of [[j,'isFavorited',false],[j,'localOnly',true],[j,'content','后来更正为南门。'],
            [j,'useContext',false],[owner.history[0],'isWithdrawn',true],[owner,'activeArchiveId','another']]) {
            const old = object[key]; object[key]=value;
            assert.equal(await read(),null,key);
            object[key]=old;
        }
    }
    recorder.clear(chat);
    assert.equal(await read(),null);
});
