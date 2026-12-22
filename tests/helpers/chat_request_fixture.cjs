const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const current = path.join(__dirname, '../..');

function fixture(root, provider, version, type) {
    const requests = [], errors = [];
    const chat = { id: 'c', activeArchiveId: 'a', realName: '晴', remarkName: '晴', myName: '我', name: '测试群', status: '在线',
        persona: '人物设定', myPersona: '用户设定', maxMemory: 20, me: { nickname: '我', persona: '用户设定' }, members: [{ id: 'm', realName: '晴', groupNickname: '晴', persona: '人物设定' }],
        worldBookIds: ['before2', 'before1', 'after', 'limit', 'guidelines'], memoryJournals: [{ id: 'j', title: '约定', content: '周六见', isFavorited: true }],
        history: [{ id: 'm1', role: 'assistant', content: '历史消息', timestamp: 1700000000000 }, { id: 'm2', role: 'user', content: '最新消息', timestamp: 1700000001000 }] };
    class FixedDate extends Date { constructor(...args) { super(...(args.length ? args : [1793808000000])); } static now() { return 1793808000000; } }
    const c = vm.createContext({ window: {}, Date: FixedDate, console: { log(){}, warn(){}, error(){} }, AbortController, URLSearchParams, setTimeout, clearTimeout,
        document: { addEventListener(){}, getElementById(){ return null; } },
        db: { characters: [chat], groups: [chat], worldBooks: [
            { id:'before1', position:'before', depth:2, content:'BEFORE_2' }, { id:'before2', position:'before', depth:1, content:'BEFORE_1' },
            { id:'after', position:'after', content:'AFTER' }, { id:'limit', position:'limit_break', content:'LIMIT' }, { id:'guidelines', position:'guidelines', content:'GUIDELINES' }
        ], myStickers: [], cotSettings: { promptVersion: version }, apiSettings: { provider, url:'https://test.invalid', key:'test', model:'model', streamEnabled:false } },
        currentChatId:'c', currentChatType:type, isGenerating:false, AudioManager:{ unlock(){} }, getReplyBtn:{}, regenerateBtn:{}, typingIndicator:{style:{}}, messageArea:{},
        filterHistoryForAI:(_chat, history)=>structuredClone(history), pad:n=>String(n).padStart(2,'0'), getRandomValue:v=>v,
        getContextMemoryJournals: chat => (chat.memoryJournals || []).filter(journal => journal?.isFavorited === true),
        fetch:async (_url, init)=> { requests.push(JSON.parse(init.body)); return { ok:true, json:async()=>provider==='gemini'?{ candidates:[{content:{parts:[{text:'回复'}]}}] }:{choices:[{message:{content:'回复'}}]} }; },
        showApiError:error=>errors.push(error.message) });
    if (root === current) for (const file of ['modules/chat_documents.js', 'modules/vector_index_store.js', 'modules/vector_memory_tools.js', 'modules/auto_memory.js', 'modules/character_memos.js', 'modules/worldbook_rules.js', 'modules/minimax_speech.js', 'modules/voice_director.js', 'modules/mcp_transport.js', 'modules/mcp_oauth.js', 'modules/mcp_forms.js', 'modules/mcp_services.js', 'modules/mcp_chat.js']) vm.runInContext(fs.readFileSync(path.join(root,'js',file),'utf8'),c);
    if (root === current) {
        for (const file of ['music_chat.js', 'chat_scene.js', 'chat_scene_reply.js'])
            vm.runInContext(fs.readFileSync(path.join(root, 'js/modules', file), 'utf8'), c);
    }
    for (const file of ['modules/chat_ai_prompt.js','group_chat.js','modules/chat_ai.js']) vm.runInContext(fs.readFileSync(path.join(root,'js',file),'utf8'),c);
    vm.runInContext(fs.readFileSync(path.join(root, 'js/utils.js'), 'utf8'), c);
    c.showApiError = error => errors.push(error.message);
    c.console.error = (label, error) => { if (label === 'Background Auto-Reply Error:') errors.push(error.message); };
    if (root === current) for (const file of ['sticker_assist.js', 'environment.js', 'calendar_core.js'])
        vm.runInContext(fs.readFileSync(path.join(root, 'js/modules', file), 'utf8'), c);
    c.handleAiReplyContent=async()=>{};
    return { c,chat,requests,errors };
}

module.exports = { fixture, current };
