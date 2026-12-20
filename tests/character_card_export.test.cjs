const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
function fixture(){const chat={id:'a',realName:'谢濯',remarkName:'昵称',persona:'中文🙂\n{{user}}与{{char}}',avatar:'',activeArchiveId:'one',history:[],myPersona:'PRIVATE USER',memoryJournals:[{content:'PRIVATE MEMORY'}],worldBookIds:['static','advanced','missing']};const books=[{id:'folder',type:'folder',name:'校园'},{id:'static',type:'entry',parentId:'folder',name:'校区',content:'STATIC',position:'before',depth:10,rules:{advancedEnabled:false,enabled:false,keys:['disabled-rule']}},{id:'advanced',type:'entry',name:'配角',content:'ADVANCED',position:'after',depth:20,rules:{advancedEnabled:true,enabled:true,constant:false,keys:['陈硕'],secondaryKeys:['学校'],probability:70,order:42,role:'user',chatDepth:3}},{id:'foreign',type:'entry',name:'其他角色',content:'FOREIGN'}];const c=vm.createContext({console,structuredClone,TextEncoder,TextDecoder,DOMException,crypto:require('node:crypto').webcrypto,db:{characters:[chat],worldBooks:books}});c.window=c;for(const file of ['worldbook_rules.js','character_card_export.js']){const p=path.join(__dirname,'../js/modules/',file);if(fs.existsSync(p))vm.runInContext(fs.readFileSync(p,'utf8'),c);}assert.ok(c.UvUCharacterCard,'card export module exists');return {chat,books,c,api:c.UvUCharacterCard};}
test('export uses current saved persona and only selected bound books without changing live data',()=>{const {api,chat,books}=fixture(),before=JSON.stringify([chat,books]),scope=api.capture(chat,books),card=api.build(scope,['static'],{creator:'作者',version:'1.2'});assert.equal(card.data.name,'谢濯');assert.equal(card.data.description,'中文🙂\n{{user}}与{{char}}');assert.equal(card.data.creator,'作者');assert.equal(card.data.character_version,'1.2');assert.equal(card.data.character_book.entries.length,1);assert.equal(card.data.character_book.entries[0].content,'STATIC');assert.equal(card.data.character_book.entries[0].constant,true);assert.equal(card.data.character_book.entries[0].enabled,true);assert.ok(!JSON.stringify(card).includes('PRIVATE'));assert.ok(!JSON.stringify(card).includes('ADVANCED'));assert.ok(!JSON.stringify(card).includes('FOREIGN'));assert.equal(JSON.stringify([chat,books]),before);assert.deepEqual(Array.from(scope.missingIds),['missing']);assert.throws(()=>api.build(scope,['foreign']),/世界书|选择/);});
test('exports represent static behavior while original advanced metadata survives for backup',()=>{const {api,chat,books,c}=fixture(),card=api.build(api.capture(chat,books),['advanced']),entry=card.data.character_book.entries[0];assert.equal(entry.constant,true);assert.deepEqual(Array.from(entry.keys),[]);assert.equal(entry.insertion_order,20);assert.equal(entry.position,'after_char');assert.equal(entry.extensions.probability,100);const imported=c.importWorldBookJson(card.data.character_book,'new').books[0];assert.equal(imported.rules.advancedEnabled,false);assert.equal(imported.rules.order,42);assert.equal(imported.rules.role,'user');assert.equal(imported.rules.probability,70);assert.equal(imported.rules.keys[0],'陈硕');});
test('source standard fields and unknown safe extensions survive while secrets and original unselected books do not',()=>{const {api,chat,books}=fixture();chat.characterCardSource={spec:'chara_card_v3',data:{name:'old',description:'old',personality:'谨慎',scenario:'校园',first_mes:'你好',extensions:{vendor:{custom:42,apiKey:'SECRET',history:['PRIVATE']},uvu:{bridgeToken:'SECRET'}},character_book:{entries:[{content:'UNSELECTED_SOURCE'}]}}};const card=api.build(api.capture(chat,books),[]);assert.equal(card.data.personality,'谨慎');assert.equal(card.data.scenario,'校园');assert.equal(card.data.first_mes,'你好');assert.equal(card.data.extensions.vendor.custom,42);assert.ok(!JSON.stringify(card).includes('SECRET'));assert.ok(!JSON.stringify(card).includes('PRIVATE'));assert.ok(!JSON.stringify(card).includes('UNSELECTED_SOURCE'));assert.equal(card.data.character_book,undefined);assert.equal(card.spec,'chara_card_v3');});
test('snapshot invalidates on archive changes, persona edits and selected book changes',()=>{const {api,chat,books}=fixture();let scope=api.capture(chat,books);assert.equal(api.isCurrent(scope),true);chat.activeArchiveId='two';assert.equal(api.isCurrent(scope),false);chat.activeArchiveId='one';scope=api.capture(chat,books);chat.persona+='changed';assert.equal(api.isCurrent(scope),false);scope=api.capture(chat,books);books[0].name='renamed';assert.equal(api.isCurrent(scope),false);});
test('retained import data is independent, bounded, preserves placeholders and rejects unknown card versions',()=>{const {api}=fixture(),source={spec:'chara_card_v2',spec_version:'2.0',data:{name:'A',description:'{{char}}',extensions:{vendor:{known:1}}}};const retained=api.retain(source);source.data.extensions.vendor.known=2;assert.equal(retained.data.extensions.vendor.known,1);assert.equal(retained.data.description,'{{char}}');assert.throws(()=>api.retain({spec:'future_format',data:{name:'A'}}),/版本|格式/);assert.throws(()=>api.retain({name:'A',description:'x'.repeat(9*1024*1024)}),/过大|上限/);});
module.exports={fixture};
test('actual character import keeps safe original fields, separates IDs and restores portable worldbook configuration',async()=>{const {api,chat,books,c}=fixture();chat.characterCardSource={data:{name:'谢濯',personality:'口吻',extensions:{vendor:{hello:'world'}}}};const card=api.build(api.capture(chat,books),['static']);c.saveData=async()=>{};c.renderChatList=()=>{};c.showToast=()=>{};c.setTimeout=()=>0;vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/modules/character_import.js'),'utf8'),c);await c.createCharacterFromData(card,'data:image/png;base64,cover');const imported=c.db.characters.at(-1);assert.notEqual(imported.id,chat.id);assert.equal(imported.characterCardSource.data.personality,'口吻');assert.equal(imported.history.length,0);const book=c.db.worldBooks.find(b=>b.id===imported.worldBookIds[0]);assert.equal(book.depth,10);assert.equal(book.rules.advancedEnabled,false);assert.equal(book.rules.keys[0],'disabled-rule');assert.equal(book.rules.enabled,false);});
test('invalid imported source is rejected before new character or worldbook records are created',async()=>{const {c}=fixture();c.saveData=async()=>{};c.renderChatList=()=>{};c.showToast=()=>{};vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/modules/character_import.js'),'utf8'),c);const before=JSON.stringify(c.db);await assert.rejects(c.createCharacterFromData({spec:'unknown',data:{name:'X',character_book:{entries:[{content:'bad'}]}}},''),/格式|版本/);assert.equal(JSON.stringify(c.db),before);});

function importer(c){c.saveData=async()=>{};c.renderChatList=()=>{};c.showToast=()=>{};c.setTimeout=()=>0;vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/modules/character_import.js'),'utf8'),c);}
test('legacy JSON world_info and wi still reach the real character importer',async()=>{
 for(const key of ['world_info','wi']){const {c}=fixture();importer(c);c.FileReader=class {readAsText(file){queueMicrotask(()=>this.onload({target:{result:file.text}}));}};const parsed=await c.parseCharJson({size:100,text:JSON.stringify({name:'旧角色',description:'人设',[key]:'地点\n旧世界书正文'})});await c.createCharacterFromData(parsed.data,'');const char=c.db.characters.at(-1);assert.equal(char.worldBookIds.length,1);assert.equal(c.db.worldBooks.find(b=>b.id===char.worldBookIds[0]).content,'旧世界书正文');}
});
test('portable groups round-trip without accumulating character-name folders or reparenting reused books',async()=>{
 const {api,chat,books,c}=fixture();books.splice(1,0,{id:'nested',type:'folder',name:'地点',parentId:'folder'});books.find(b=>b.id==='static').parentId='nested';const card=api.build(api.capture(chat,books),['static']);importer(c);c.db.worldBooks=[];await c.createCharacterFromData(card,'');const imported=c.db.characters.at(-1),book=c.db.worldBooks.find(b=>b.id===imported.worldBookIds[0]);const names=[];let parent=book.parentId;while(parent){const f=c.db.worldBooks.find(b=>b.id===parent);names.unshift(f.name);parent=f.parentId;}assert.deepEqual(names,['谢濯','校园','地点']);const again=api.build(api.capture(imported,c.db.worldBooks),imported.worldBookIds);assert.deepEqual(Array.from(again.data.character_book.entries[0].extensions.uvu.groupPath),['校园','地点']);const oldParent=book.parentId;await c.createCharacterFromData(again,'');assert.equal(book.parentId,oldParent);assert.equal(c.db.characters.at(-1).worldBookIds[0],book.id);
});
test('failed import rolls back only its own records and leaves concurrent additions intact',async()=>{
 const {api,chat,books,c}=fixture(),card=api.build(api.capture(chat,books),['static']);importer(c);const originalBooks=[...books],originalChars=[...c.db.characters];let rejectSave;c.saveData=()=>new Promise((_,reject)=>{rejectSave=reject;});const pending=c.createCharacterFromData(card,'');const otherBook={id:'concurrent',type:'entry',name:'并发书',content:'preserve'},otherChar={id:'concurrent-char',realName:'并发角色'};c.db.worldBooks.push(otherBook);c.db.characters.push(otherChar);rejectSave(new Error('DISK FULL'));await assert.rejects(pending,/DISK FULL/);assert.deepEqual([...c.db.worldBooks],[...originalBooks,otherBook]);assert.deepEqual([...c.db.characters],[...originalChars,otherChar]);
});
test('private extension aliases are removed recursively without dropping safe vendor values',()=>{
 const {api,chat,books}=fixture();chat.characterCardSource={data:{name:'A',extensions:{vendor:{userPersona:'PRIVATE',chatHistory:['PRIVATE'],pairing:{code:'PRIVATE'},api_settings:{key:'PRIVATE'},nested:{minimaxApiKey:'PRIVATE',user_profile:{name:'PRIVATE'},safe:'KEEP'}}}}};const card=api.build(api.capture(chat,books),[]);assert.ok(!JSON.stringify(card).includes('PRIVATE'));assert.equal(card.data.extensions.vendor.nested.safe,'KEEP');
});
test('unsupported imported worldbook positions stay quarantined even with advanced activation off',()=>{
 const {api,chat,books,c}=fixture(),quarantined=c.importWorldBookJson({entries:[{content:'暂不支持的位置',enabled:true,extensions:{position:2}}]},null).books[0];quarantined.id='static';books.splice(1,1,quarantined);const card=api.build(api.capture(chat,books),['static']);assert.equal(card.data.character_book.entries[0].enabled,false);const imported=c.importWorldBookJson(card.data.character_book,'root').books[0];assert.equal(imported.rules.unsupportedPosition,true);assert.equal(imported.rules.advancedEnabled,false);
});
test('portable entries with identical text in distinct groups retain separate identities',async()=>{
 const {api,chat,books,c}=fixture();books.push({id:'g2',type:'folder',name:'另一分组'},{...books.find(b=>b.id==='static'),id:'twin',parentId:'g2'});chat.worldBookIds.push('twin');const card=api.build(api.capture(chat,books),['static','twin']);importer(c);c.db.worldBooks=[];await c.createCharacterFromData(card,'');const ids=c.db.characters.at(-1).worldBookIds;assert.equal(new Set(ids).size,2);assert.deepEqual(Array.from(ids,id=>c.db.worldBooks.find(f=>f.id===c.db.worldBooks.find(b=>b.id===id).parentId).name),['校园','另一分组']);
});
test('standard book container settings and safe vendor extensions survive a selected-entry export',()=>{
 const {api,chat,books}=fixture();chat.characterCardSource={data:{name:'A',character_book:{name:'原书',description:'书说明',scan_depth:17,token_budget:1900,recursive_scanning:true,extensions:{vendor:{custom:42,api_settings:{key:'PRIVATE'}}},entries:[{content:'UNSELECTED'}]}}};const book=api.build(api.capture(chat,books),['static']).data.character_book;assert.equal(book.description,'书说明');assert.equal(book.scan_depth,17);assert.equal(book.token_budget,1900);assert.equal(book.recursive_scanning,true);assert.equal(book.extensions.vendor.custom,42);assert.ok(!JSON.stringify(book).includes('PRIVATE'));assert.ok(!JSON.stringify(book).includes('UNSELECTED'));
});

test('V3 group greetings survive editing and export while new cards remain V2',()=>{const {api,chat,books}=fixture();chat.characterCardSource={spec:'chara_card_v3',data:{name:'old',group_only_greetings:['群聊开场'],alternate_greetings:['备用开场']}};const card=api.build(api.capture(chat,books),['static']);assert.equal(card.spec,'chara_card_v3');assert.deepEqual(Array.from(card.data.group_only_greetings),['群聊开场']);assert.deepEqual(Array.from(card.data.alternate_greetings),['备用开场']);assert.equal(card.data.character_book.entries.length,1);});

test('a failed import cannot remove a worldbook reused by a concurrent successful import',async()=>{
 const {api,chat,books,c}=fixture(),card=api.build(api.capture(chat,books),['static']);importer(c);c.db.worldBooks=[];
 let rejectFirst,calls=0;c.saveData=()=>++calls===1?new Promise((_,reject)=>{rejectFirst=reject;}):Promise.resolve();
 const first=c.createCharacterFromData(card,''),failed=assert.rejects(first,/quota/);
 const second=c.createCharacterFromData(card,'');rejectFirst(Error('quota'));await failed;const imported=await second;
 assert.equal(c.db.characters.filter(x=>x.id===imported.id).length,1);
 assert.equal(imported.worldBookIds.length,1);
 assert.ok(imported.worldBookIds.every(id=>c.db.worldBooks.some(book=>book.id===id)),'successful import retains every referenced worldbook after the failed import rolls back');
 assert.equal(c.db.worldBooks.filter(book=>book.type==='entry').length,1);
});

test('self-import accepts previously exported deep groups and preserves every level', async () => {
    const { api, chat, books, c } = fixture();
    let parentId = 'folder';
    for (let i = 2; i <= 25; i++) {
        const id = 'deep-' + i;
        books.push({ id, parentId, name: id, type: 'folder' });
        parentId = id;
    }
    books.find(book => book.id === 'static').parentId = parentId;
    const card = api.build(api.capture(chat, books), ['static']);
    importer(c);
    c.db.worldBooks = [];
    await c.createCharacterFromData(card, '');
    const imported = c.db.characters.at(-1);
    const roundtrip = api.build(api.capture(imported, c.db.worldBooks), imported.worldBookIds);
    assert.equal(roundtrip.data.character_book.entries[0].extensions.uvu.groupPath.length, 25);
});

test('an entry moved after import is not reused for the old folder path', async () => {
    const { api, chat, books, c } = fixture(), card = api.build(api.capture(chat, books), ['static']);
    importer(c);
    c.db.worldBooks = [];
    await c.createCharacterFromData(card, '');
    const original = c.db.worldBooks.find(book => book.id === c.db.characters.at(-1).worldBookIds[0]);
    c.db.worldBooks.push({ id: 'moved-to', type: 'folder', name: '新位置' });
    original.parentId = 'moved-to';
    await c.createCharacterFromData(card, '');
    const imported = c.db.characters.at(-1), record = c.db.worldBooks.find(book => book.id === imported.worldBookIds[0]);
    assert.notEqual(record.id, original.id);
    assert.equal(original.parentId, 'moved-to');
    assert.equal(c.db.worldBooks.find(folder => folder.id === record.parentId).name, '校园');
});

test('two roots with the same name remain distinct after export and import', async () => {
    const { api, chat, books, c } = fixture();
    books.push({ id: 'other-campus', type: 'folder', name: '校园' });
    books.find(book => book.id === 'advanced').parentId = 'other-campus';
    const card = api.build(api.capture(chat, books), ['static', 'advanced']);
    importer(c);
    c.db.worldBooks = [];
    await c.createCharacterFromData(card, '');
    const groups = Array.from(c.db.characters.at(-1).worldBookIds, id => c.db.worldBooks.find(book => book.id === id).parentId);
    assert.equal(new Set(groups).size, 2);
    assert.deepEqual(groups.map(id => c.db.worldBooks.find(book => book.id === id).name), ['校园', '校园']);
});

test('F-113 imports a character with an empty standard worldbook', async () => {
    const { c } = fixture();
    importer(c);
    const before = c.db.worldBooks.length;
    const character = await c.createCharacterFromData({
        spec: 'chara_card_v2',
        spec_version: '2.0',
        data: { name: 'Empty book fixture', description: 'Keep this text', character_book: { entries: [] } }
    }, '');
    assert.equal(character.persona, 'Keep this text');
    assert.equal(character.worldBookIds.length, 0);
    assert.equal(c.db.worldBooks.length, before);
});
