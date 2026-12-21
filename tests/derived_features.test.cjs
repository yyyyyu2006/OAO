const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const source = name => fs.readFileSync(path.join(__dirname, '../js/modules', name), 'utf8');
const shanghai = { name: '上海', latitude: 31.23, longitude: 121.47, countryCode: 'CN', timezone: 'Asia/Shanghai', subdivision: 'CN-SH' };
const ny = { name: '纽约', latitude: 40.71, longitude: -74, countryCode: 'US', timezone: 'America/New_York', subdivision: 'US-NY' };
const plain = value => JSON.parse(JSON.stringify(value));
function fixture() {
    const storage = new Map(), requests = [];
    const chat = { id: 'char', activeArchiveId: 'a', avatar: 'https://test.invalid/old.png', persona: '角色人设', history: [], archives: [{ id: 'a', data: {} }] };
    const c = vm.createContext({ db: { characters: [chat], groups: [], apiSettings: { secondary: { enabled: true, provider: 'newapi', url: 'https://test.invalid', key: 'fake', model: 'vision', routes: { imageRecognition: true } } } }, AbortController, DOMException, URL, Intl, Date, TextEncoder, TextDecoder,
        crypto: require('node:crypto').webcrypto, structuredClone, setTimeout, clearTimeout, setInterval, clearInterval, console: { log() {}, warn() {}, error() {} },
        localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
        navigator: {}, window: {}, currentChatId: 'char', currentChatType: 'private',
        saveData: async () => {}, resolveAuxiliaryApiConfig: () => ({ provider: 'newapi', url: 'https://test.invalid', model: 'vision', key: 'fake' }),
        recognizeStickerImage: async () => '白色的小猫照片', buildChatApiRequest: (config, messages) => ({ requestBody: { messages }, endpoint: config.url, headers: {} }),
        fetchAiResponse: async () => '{"action":"keep"}', compressImage: async () => 'data:image/png;base64,YQ==',
        fetch: async (url, init = {}) => { requests.push({ url, init }); throw Error('unexpected fetch'); } });
    vm.runInContext(source('character_avatar.js'), c); vm.runInContext(source('environment.js'), c);
    return { c, chat, requests, storage };
}

test('F-18 a successful low-battery reply displays one trimmed thought', async () => {
    const { c, chat } = fixture();
    vm.runInContext(source('battery_interaction.js'), c);
    const battery = c.window.BatteryInteraction;
    const bubbles = [];
    const requests = [];
    battery.batteryManager = { level: 0.11, charging: false };
    battery.showBatteryThoughtBubble = (text, avatar) => bubbles.push({ text, avatar });
    c.fetchAiResponse = async (config, body) => {
        requests.push(plain(body));
        return '  记得给手机充电。  ';
    };
    await battery.triggerIndependentCheck(chat);
    await battery.triggerIndependentCheck(chat);
    assert.deepEqual(bubbles, [{ text: '记得给手机充电。', avatar: chat.avatar }]);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].stream, false);
    assert.match(requests[0].messages[0].content, /11%/);
});

test('environment and avatar defaults are disabled and do not make network calls', async () => {
    const { c, chat, requests } = fixture();
    assert.equal(await c.getEnvironmentContext(chat), ''); assert.equal(await c.checkCharacterAvatar(chat), false);
    assert.equal(requests.length, 0); assert.equal(chat.environmentProfile, undefined);
});

test('environment result cannot outlive its archive history user identity or owning chat',async()=>{
    for(const change of [f=>f.chat.activeArchiveId='b',f=>f.chat.history=[],f=>f.chat.myPersona='另一个用户',f=>f.c.db.characters=[]]){
        const f=fixture();f.c.db.environmentSettings={enabled:true,userLocation:{...shanghai}};f.chat.environmentProfile={aiEnabled:true};
        let finish;f.c.getEnvironmentWeather=()=>new Promise(resolve=>finish=resolve);f.c.getEnvironmentHolidays=async()=>({days:[]});
        const pending=f.c.getEnvironmentContext(f.chat);change(f);finish({text:'old weather'});
        assert.equal(await pending,'');
    }
});

test('environment can explicitly use centrally managed read-only MCP tools without legacy initialization', async () => {
    const {c}=fixture();let called;
    c.window.MCPServices={stamp:()=> 'x',call:async(id,name,args,options)=>{called={id,name,args,options};return {text:'{"temperature":18,"text":"晴","observedAt":"2026-11-05T00:00:00Z"}'};}};
    const settings={service:'mcp',mcp:{centerServiceId:'central',tools:{weather:{name:'weather',args:'{"city":"{{name}}"}'}}}};
    assert.equal((await c.callEnvironmentMcp('weather',{name:'上海'},settings)).temperature,18);assert.equal(called.id,'central');assert.equal(called.options.readOnly,true);
});
test('environment coordinates, country, timezone and endpoints are validated', () => {
    const { c } = fixture();
    assert.equal(c.normalizeEnvironmentLocation({ ...shanghai, latitude: '31' }), null);
    assert.equal(c.normalizeEnvironmentLocation({ ...shanghai, longitude: 181 }), null);
    assert.equal(c.normalizeEnvironmentLocation({ ...shanghai, timezone: 'missing/zone' }), null);
    assert.equal(c.normalizeEnvironmentLocation({ ...shanghai, countryCode: 'fake' }), null);
    assert.equal(c.normalizeEnvironmentLocation(shanghai).timezone, 'Asia/Shanghai');
    assert.equal(c.normalizeEnvironmentLocation({ ...shanghai, latitude: 31.23456, longitude: 121.47654 }).latitude, 31.23, 'stored coordinates are rounded to an approximately 1 km grid');
    for (const value of ['javascript:alert(1)', 'http://remote.test/mcp', 'https://user:secret@test.invalid']) assert.throws(() => c.environmentEndpoint(value));
    assert.equal(c.environmentEndpoint('http://127.0.0.1:9000/mcp'), 'http://127.0.0.1:9000/mcp');
});
test('timezone offsets handle DST, fractional hours and different local dates', () => {
    const { c } = fixture();
    assert.equal(c.environmentTimezoneOffset(ny.timezone, new Date('2026-03-08T06:30:00Z')), -300);
    assert.equal(c.environmentTimezoneOffset(ny.timezone, new Date('2026-03-08T07:30:00Z')), -240);
    assert.equal(c.environmentTimezoneOffset('Asia/Kathmandu', new Date('2026-11-04T00:00:00Z')), 345);
    assert.equal(c.environmentDateKey(ny.timezone, new Date('2026-11-04T01:00:00Z')), '2026-11-03');
    assert.equal(c.environmentDateKey(shanghai.timezone, new Date('2026-11-04T01:00:00Z')), '2026-11-04');
});
test('timezone and temperature preferences format human-readable values without changing stored Celsius data', () => {
    const { c } = fixture();
    c.db.environmentSettings = { temperatureUnit: 'F', timeFormat: '12h' };
    assert.equal(c.environmentTemperature(0), '32°F');
    assert.equal(c.environmentTemperature(20), '68°F');
    assert.equal(c.environmentTimeDifferenceLabel(345, '角色'), '角色比你快5小时45分钟');
    assert.equal(c.environmentTimeDifferenceLabel(-30, '角色'), '角色比你慢30分钟');
    assert.equal(c.environmentTimeDifferenceLabel(0, '角色'), '角色与你时间相同');
    assert.equal(c.getEnvironmentSettings().timeFormat, '12h');
});
test('holiday scope excludes other states and preserves Chinese working-day adjustments', () => {
    const { c } = fixture();
    const days = c.normalizeEnvironmentHolidays([
        { date: '2026-01-01', name: 'national', global: true, types: ['Public'] },
        { date: '2026-02-01', name: 'CA', counties: ['US-CA'], global: false },
        { date: '2026-03-01', name: 'NY', counties: ['US-NY'], global: false },
        { date: '2026-04-01', name: 'unknown region', global: false },
        { date: '2025-01-01', name: 'wrong year', global: true }
    ], ny, 2026);
    assert.deepEqual(plain(days).map(day => day.name), ['national', 'NY']);
    const cn = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/holidays/cn-2026.json'), 'utf8'));
    const normalized = c.normalizeEnvironmentHolidays(cn, shanghai, 2026);
    assert.ok(normalized.some(day => day.date === '2026-01-04' && !day.isOffDay));
    assert.ok(normalized.some(day => day.name === '春节' && day.isOffDay));
    const observance = c.normalizeEnvironmentHolidays([{ date: '2026-04-02', name: '纪念日', global: true, types: ['Observance'] }], ny, 2026)[0];
    assert.equal(observance.isOffDay, false); assert.equal(observance.isWorkDay, false);
});
test('weather cache avoids repeated calls; failed weather is not cached as sunshine', async () => {
    const { c } = fixture(); let calls = 0;
    c.fetch = async () => { calls++; return { ok: true, json: async () => ({ current: { temperature_2m: 21.5, weather_code: 61, time: '2026-11-04T10:00' } }) }; };
    const settings = c.getEnvironmentSettings();
    assert.equal((await c.getEnvironmentWeather(shanghai, settings)).text, '雨');
    await c.getEnvironmentWeather(shanghai, settings); assert.equal(calls, 1);
    c.fetch = async () => ({ ok: false, status: 503 });
    await assert.rejects(c.getEnvironmentWeather(ny, settings), /503/);
    c.fetch = async () => ({ ok: true, json: async () => ({ current: { temperature_2m: 0, weather_code: 0 } }) });
    assert.equal((await c.getEnvironmentWeather(ny, settings)).temperature, 0);
});
test('weather uses feels-like values and returns bounded UTC hourly forecast summaries', async () => {
    const { c, requests } = fixture(), now = Math.floor(Date.now() / 1000);
    c.fetch = async (url) => {
        requests.push({ url });
        return { ok: true, json: async () => ({
            current: { time: now, temperature_2m: 12.5, apparent_temperature: 8, weather_code: 61, relative_humidity_2m: 82, wind_speed_10m: 14 },
            hourly: { time: [now, now + 3600, now + 13 * 3600], temperature_2m: [12, 9, -20], precipitation_probability: [15, 70, 99], weather_code: [61, 61, 75] }
        }) };
    };
    const result = await c.getEnvironmentWeather(shanghai);
    assert.equal(result.feelsLike, 8); assert.equal(result.humidity, 82); assert.equal(result.windSpeed, 14);
    assert.equal(result.next12Hours.temperatureMin, 9); assert.equal(result.next12Hours.precipitationProbabilityMax, 70);
    assert.match(requests[0].url, /timezone=UTC&timeformat=unixtime/);
});
test('weather accepts supported alternate feels-like field names without losing zero',async()=>{
    // Use an isolated cache for each provider field so a prior location result
    // cannot mask whether the next response shape is parsed correctly.
    for(const [field,value] of [['apparentTemperature',0],['feels_like',-2],['feelsLike',3]]){
        const {c}=fixture();
        c.fetch=async()=>({ok:true,json:async()=>({current:{time:Math.floor(Date.now()/1000),temperature_2m:5,[field]:value,weather_code:0}})});
        assert.equal((await c.getEnvironmentWeather(shanghai,c.getEnvironmentSettings())).feelsLike,value,field);
    }
});
test('unsupported holidays report unavailable instead of an empty supported calendar', async () => {
    const { c } = fixture(); c.fetch = async () => ({ ok: true, json: async () => [{ countryCode: 'US' }] });
    await assert.rejects(c.getEnvironmentHolidays({ ...shanghai, countryCode: 'ZZ' }, 2026), /不覆盖/);
});
test('geolocation denial leaves manual city search available', async () => {
    const { c } = fixture(); c.navigator.geolocation = { getCurrentPosition: (_, reject) => reject({ code: 1 }) };
    await assert.rejects(c.locateEnvironmentUser(), /浏览器或系统拒绝了定位权限/);
    c.fetch = async () => ({ ok: true, json: async () => ({ results: [{ ...shanghai, country_code: 'CN' }] }) });
    assert.equal((await c.searchEnvironmentCities('上海'))[0].name, '上海');
});
test('geolocation reports unavailable position and timeout separately', async () => {
    for (const [code, expected] of [[2, '设备暂时无法提供位置'], [3, '获取位置超时（12 秒）']]) {
        const { c } = fixture(); c.navigator.geolocation = { getCurrentPosition: (_, reject) => reject({ code }) };
        await assert.rejects(c.locateEnvironmentUser(), new RegExp(expected));
    }
});
test('city search language follows the saved language preference and keeps administrative-area labels', async () => {
    const { c, requests } = fixture(); c.db.environmentSettings = { locationLanguage: 'en' };
    c.fetch = async url => { requests.push(url); const { subdivision, ...location } = shanghai; return { ok: true, json: async () => ({ results: [{ ...location, country_code: 'CN', admin1: 'Shanghai Municipality' }] }) }; };
    const places = await c.searchEnvironmentCities('Shanghai');
    assert.match(requests[0], /language=en/); assert.equal(places[0].subdivision, 'Shanghai Municipality');
});
test('environment tool templates escape city strings and preserve numeric types', () => {
    const { c } = fixture();
    const args = c.environmentToolArguments('{"name":"{{name}}","latitude":{{latitude}}}', { name: 'x"},"evil":true,"x":"', latitude: 1.25 });
    assert.deepEqual(plain(args), { name: 'x"},"evil":true,"x":"', latitude: 1.25 });
    assert.throws(() => c.environmentToolArguments('{"year":{{year}}}', {}), /缺少/);
    assert.throws(() => c.environmentToolArguments('[]', {}), /对象/);
});
test('real MCP handshake, session header, version and tool result are supported', async () => {
    const { c, requests } = fixture();
    const config = c.getEnvironmentSettings(); config.service = 'mcp'; config.mcp.url = 'https://mcp.test/rpc'; config.mcp.token = 'test-secret';
    c.fetch = async (url, init) => {
        const body = JSON.parse(init.body); requests.push({ url, init, body });
        const result = body.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: { tools: {} } } : { structuredContent: { temperature: 8, text: '多云' } };
        return { ok: true, headers: new Headers({ 'Content-Type': 'application/json', 'Mcp-Session-Id': 'session-1' }), body: { cancel: async () => {} }, json: async () => ({ jsonrpc: '2.0', id: body.id, result }) };
    };
    assert.equal((await c.getEnvironmentWeather(ny, config)).temperature, 8);
    assert.deepEqual(requests.map(r => r.body.method), ['initialize', 'notifications/initialized', 'tools/call']);
    assert.equal(requests[2].init.headers['Mcp-Session-Id'], 'session-1');
    assert.equal(requests[2].init.headers['MCP-Protocol-Version'], '2025-06-18');
    assert.equal(requests[2].body.params.arguments.latitude, ny.latitude);
    assert.equal(requests[2].init.credentials, 'omit');
});
test('F-16 aborting either MCP waiter leaves initialization available to the other', async () => {
    for (const cancelling of [0, 1]) {
        const {c, requests} = fixture();
        const config = c.getEnvironmentSettings();
        config.mcp.url = 'https://mcp.test/rpc';
        const controllers = [new AbortController(), new AbortController()];
        let continueInit;
        const initReady = new Promise(resolve => { continueInit = resolve; });
        c.fetch = async (url, init) => {
            const body = JSON.parse(init.body);
            requests.push(body.method);
            if (body.method === 'initialize') {
                await initReady;
                assert.equal(init.signal.aborted, false);
            }
            const result = body.method === 'initialize'
                ? { protocolVersion: '2025-06-18', capabilities: { tools: {} } }
                : { structuredContent: { temperature: 8 } };
            return { ok: true, headers: new Headers({ 'Content-Type': 'application/json' }),
                body: { cancel: async () => {} }, json: async () => ({ id: body.id, result }) };
        };
        const waiting = controllers.map(controller => c.callEnvironmentMcp('weather', ny, config, controller.signal));
        controllers[cancelling].abort();
        await assert.rejects(waiting[cancelling], { name: 'AbortError' });
        continueInit();
        assert.equal((await waiting[1 - cancelling]).temperature, 8);
        assert.deepEqual(requests, ['initialize', 'notifications/initialized', 'tools/call']);
    }
});

test('MCP SSE parses split events, ignores notifications and cancels an open stream after its result', async () => {
    const { c } = fixture(); let cancelled = false;
    c.fetch = async (_, init) => {
        const id = JSON.parse(init.body).id;
        const text = 'event: message\ndata: {"method":"notifications/progress"}\n\ndata: ' + JSON.stringify({ id, result: { ok: true } }) + '\n\n';
        const bytes = new TextEncoder().encode(text); let i = 0;
        return { ok: true, headers: new Headers({ 'Content-Type': 'text/event-stream' }), body: { getReader: () => ({ read: async () => ({ value: bytes.slice(i, i += 7), done: i > bytes.length + 7 }), cancel: async () => { cancelled = true; }, releaseLock() {} }) } };
    };
    const result = await c.environmentMcpRpc({ url: 'https://mcp.test', token: '', version: '' }, 'tools/list', {});
    assert.equal(result.ok, true); assert.equal(cancelled, true);
});
test('MCP cache is isolated between credentials and is never persisted', async () => {
    const { c, storage } = fixture(); let calls = 0;
    c.callEnvironmentMcp = async () => ({ temperature: ++calls });
    const a = c.getEnvironmentSettings(); a.service = 'mcp'; a.mcp.url = 'https://mcp.test'; a.mcp.token = 'secret-a';
    const b = structuredClone(a); b.mcp.token = 'secret-b';
    assert.equal((await c.getEnvironmentWeather(ny, a)).temperature, 1);
    assert.equal((await c.getEnvironmentWeather(ny, b)).temperature, 2);
    const persisted = [...storage.values()].join('');
    assert.equal(persisted.includes('secret-a'), false); assert.equal(persisted.includes('mcp.test'), false);
});
test('AI environment awareness is separately gated, uses both locations and omits exact coordinates', async () => {
    const { c, chat } = fixture();
    c.db.environmentSettings = { enabled: true, userLocation: shanghai };
    assert.equal(await c.getEnvironmentContext(chat), '');
    chat.environmentProfile = { aiEnabled: true, remoteEnabled: true, charLocation: ny };
    c.getEnvironmentWeather = async () => ({ temperature: 21, text: '多云', fetchedAt: 123 });
    c.getEnvironmentHolidays = async () => ({ days: [] });
    const context = await c.getEnvironmentContext(chat);
    assert.match(context, /上海/); assert.match(context, /纽约/); assert.match(context, /时差/);
    assert.equal(context.includes('latitude'), false); assert.equal(context.includes('longitude'), false);
});
test('AI local-time and weather sharing have independent opt-ins; time-only mode makes no network requests', async () => {
    const { c, chat, requests } = fixture();
    c.db.environmentSettings = { enabled: true, userLocation: { ...shanghai } };
    chat.environmentProfile = { remoteEnabled: true, timeAiEnabled: true, weatherAiEnabled: false, charLocation: { ...ny } };
    const context = await c.getEnvironmentContext(chat);
    assert.match(context, /localTime/); assert.match(context, /时差/); assert.doesNotMatch(context, /weather|temperature|holidays/);
    assert.equal(requests.length, 0);
    const legacy = c.getChatEnvironmentProfile({ environmentProfile: { aiEnabled: true } });
    assert.equal(legacy.timeAiEnabled, true); assert.equal(legacy.weatherAiEnabled, true);
});
test('avatar user-change permissions default off and crop rectangles are bounded', () => {
    const { c, chat } = fixture();
    const settings = c.characterAvatarSettings(chat);
    assert.equal(settings.allowUserAvatarChange, false);
    assert.equal(settings.allowDirectUserAvatarChange, false);
    assert.equal(settings.allowCropUserAvatarForCharacter, false);
    assert.deepEqual(plain(c.normalizeAvatarCropRect({ x: 0.1, y: 0.2, width: 0.4, height: 0.4 })), { x: 0.1, y: 0.2, width: 0.4, height: 0.4 });
    for (const rect of [null, { x: -0.1, y: 0, width: 0.5, height: 0.5 }, { x: 0.8, y: 0.8, width: 0.3, height: 0.3 }, { x: 0, y: 0, width: 0, height: 0.5 }]) {
        assert.equal(c.normalizeAvatarCropRect(rect), null);
    }
});
test('avatar follow-up request recognizes a clear "快换上嘛" after an anchored image-choice request', () => {
    const { c } = fixture();
    const history = [
        { id: 'ask', role: 'user', content: '我发了几张照片，你挑一张做你的头像吧' },
        { id: 'reply', role: 'assistant', content: '第二张我最喜欢。' },
        { id: 'confirm', role: 'user', content: '快换上嘛' }
    ];
    assert.deepEqual(plain(c.characterAvatarRequest(history)), {
        key: JSON.stringify(['confirm', '快换上嘛']), text: '快换上嘛', intent: 'followup', previousRequest: '我发了几张照片，你挑一张做你的头像吧'
    });
    assert.equal(c.characterAvatarRequest([...history.slice(0, 2), { id: 'cancel', role: 'user', content: '算了，不要换' }]), null);
});
test('avatar candidates only include real delivered images from the current character archive', async () => {
    const { c, chat } = fixture();
    chat.history = [{ id: 'text', role: 'user', content: '[照片：小猫]' },
        { id: 'image', role: 'user', timestamp: 1, parts: [{ type: 'image', data: 'data:image/png;base64,YQ==' }] },
        { id: 'rejected', role: 'user', relationshipDelivery: 'blocked', parts: [{ type: 'image', data: 'data:image/png;base64,Yg==' }] },
        { id: 'gen', role: 'assistant', timestamp: 2 }];
    c.dexieDB = { characterPhotos: { where: () => ({ equals: id => { assert.equal(id, 'char'); return { reverse: () => ({ filter: predicate => ({ limit: count => ({ toArray: async () => [
        { id: 1, archiveId: 'a', messageId: 'gen', image: 'Yw==', timestamp: 3 },
        { id: 2, archiveId: 'b', messageId: 'gen', image: 'ZA==', timestamp: 4 }
    ].filter(predicate).slice(0,count) }) }) }) }; } }) } };
    chat.avatarAutonomy = { candidateSources: { user: true, generated: true } };
    assert.deepEqual(plain(await c.collectAvatarCandidates(chat)).map(item => item.id), ['message:image:0', 'photo:1']);
});
function enableAvatar(f) {
    f.chat.avatarAutonomy = { enabled: true, every: 1, allowImageAnalysis: true, sharePersona: true, shareRecentChat: true,
        candidateSources: { user: true, character: true, generated: true }, changePolicy: 'automatic' };
    f.chat.history.push({ id: 'u', role: 'user', timestamp: 1, content: 'data:image/png;base64,YQ==', parts: [{ type: 'image', data: 'data:image/png;base64,YQ==' }] });
}
test('avatar feature requires explicit image-analysis consent before calling recognition or decision APIs', async () => {
    const f = fixture(); enableAvatar(f); f.chat.avatarAutonomy.allowImageAnalysis = false;
    let recognition = 0, decision = 0;
    f.c.recognizeStickerImage = async () => { recognition++; return 'image'; };
    f.c.fetchAiResponse = async () => { decision++; return '{"action":"keep"}'; };
    assert.equal(await f.c.checkCharacterAvatar(f.chat, true), false);
    assert.equal(recognition, 0); assert.equal(decision, 0); assert.equal(f.requests.length, 0);
});
test('avatar image description and decision calls both use the configured secondary API only', async () => {
    const f = fixture(); enableAvatar(f);
    f.c.db.apiSettings = {
        provider: 'openai', url: 'https://primary.invalid/v1', key: 'primary-secret', model: 'primary-model',
        secondary: { enabled: true, provider: 'gemini', url: 'https://secondary.invalid/v1', key: 'secondary-secret', model: 'secondary-model', routes: { imageRecognition: true } }
    };
    let recognitionConfig, decisionConfig;
    f.c.recognizeStickerImage = async (_image, _signal, _purpose, config) => { recognitionConfig = config; return '图片描述'; };
    f.c.fetchAiResponse = async (config) => { decisionConfig = config; return '{"action":"keep"}'; };
    assert.equal(await f.c.checkCharacterAvatar(f.chat, true), false);
    for (const config of [recognitionConfig, decisionConfig]) {
        assert.equal(config.provider, 'gemini');
        assert.equal(config.url, 'https://secondary.invalid/v1');
        assert.equal(config.key, 'secondary-secret');
        assert.equal(config.model, 'secondary-model');
        assert.notEqual(config.url, 'https://primary.invalid/v1');
        assert.notEqual(config.key, 'primary-secret');
    }
});
test('avatar checking refuses to fall back to the primary API when secondary image recognition is unavailable', async () => {
    const f = fixture(); enableAvatar(f);
    f.c.db.apiSettings = { provider: 'openai', url: 'https://primary.invalid/v1', key: 'primary-secret', model: 'primary-model',
        secondary: { enabled: false, url: 'https://secondary.invalid/v1', key: 'secondary-secret', model: 'secondary-model', routes: { imageRecognition: true } } };
    let recognition = 0, decision = 0;
    f.c.recognizeStickerImage = async () => { recognition++; return '图片描述'; };
    f.c.fetchAiResponse = async () => { decision++; return '{"action":"keep"}'; };
    await assert.rejects(f.c.checkCharacterAvatar(f.chat, true), /请先配置支持图片的副 API/);
    assert.equal(recognition, 0);
    assert.equal(decision, 0);
});
test('avatar candidate sources are independently opt-in', async () => {
    const f = fixture(); enableAvatar(f);
    f.chat.avatarAutonomy.candidateSources = { user: true };
    f.chat.history.push({ id: 'char-image', role: 'assistant', timestamp: 2, parts: [{ type: 'image', data: 'data:image/png;base64,Yg==' }] });
    f.c.dexieDB = { characterPhotos: { where: () => ({ equals: () => ({ reverse: () => ({ filter: predicate => ({ limit: n => ({ toArray: async () => [
        { id: 1, archiveId: 'a', messageId: 'u', image: 'Yw==', timestamp: 3 }
    ].filter(predicate).slice(0, n) }) }) }) }) }) } };
    let candidates = await f.c.collectAvatarCandidates(f.chat);
    assert.deepEqual(plain(candidates).map(item => item.id), ['message:u:0']);
    f.chat.avatarAutonomy.candidateSources = { character: true };
    candidates = await f.c.collectAvatarCandidates(f.chat);
    assert.deepEqual(plain(candidates).map(item => item.id), ['message:char-image:0']);
    f.chat.avatarAutonomy.candidateSources = { generated: true };
    candidates = await f.c.collectAvatarCandidates(f.chat);
    assert.deepEqual(plain(candidates).map(item => item.id), ['photo:1']);
});
test('avatar decision request omits persona and chat text without their separate permissions', async () => {
    const f = fixture(); enableAvatar(f); f.chat.avatarAutonomy.sharePersona = false; f.chat.avatarAutonomy.shareRecentChat = false;
    f.chat.history.push({ id: 'ask', role: 'user', content: '请把这张照片换成你的头像' });
    let payload;
    f.c.recognizeStickerImage = async () => '照片描述';
    f.c.fetchAiResponse = async (_, body) => { payload = JSON.parse(body.messages[1].content); return '{"action":"keep"}'; };
    await f.c.checkCharacterAvatar(f.chat, true);
    assert.equal(Object.hasOwn(payload, 'persona'), false); assert.equal(Object.hasOwn(payload, 'recentChat'), false);
    assert.equal(payload.explicitRequest.intent, 'direct'); assert.equal(Object.hasOwn(payload.explicitRequest, 'text'), false);
    assert.equal(JSON.stringify(payload).includes('请把这张照片'), false); assert.equal(JSON.stringify(payload).includes('角色人设'), false);
});
test('char crop suggestion uses bounded vision coordinates and applies only after confirmation', async () => {
    const f = fixture(); enableAvatar(f); f.chat.avatarAutonomy.allowCropUserAvatarForCharacter = true; f.chat.avatarAutonomy.changePolicy = 'automatic';
    f.c.recognizeStickerImage = async (_src, _signal, purpose) => purpose === 'avatar_crop' ? '{"cropRect":{"x":0.2,"y":0.1,"width":0.5,"height":0.5}}' : '照片主体';
    f.c.fetchAiResponse = async () => '{"action":"crop_avatar","imageId":"message:u:0","reason":"这张头像能裁出清晰主体"}';
    let cropped = null;
    f.c.cropAvatarBlob = async (blob, rect) => { cropped = rect; return blob; }; f.c.refreshCharacterAvatar = () => {};
    f.c.fetch = async () => ({ ok: true, blob: async () => new Blob(['avatar'], { type: 'image/png' }) });
    f.c.compressImage = async () => 'data:image/png;base64,Yg==';
    assert.equal(await f.c.checkCharacterAvatar(f.chat, true), false);
    assert.deepEqual(plain(f.chat.avatarAutonomy.pendingSuggestion.cropRect), { x: 0.2, y: 0.1, width: 0.5, height: 0.5 });
    assert.equal(f.chat.avatar, 'https://test.invalid/old.png');
    assert.equal(await f.c.applyCharacterAvatarSuggestion(f.chat), true);
    assert.deepEqual(plain(cropped), { x: 0.2, y: 0.1, width: 0.5, height: 0.5 });
    assert.equal(f.chat.avatar, 'data:image/png;base64,Yg==');
});
test('char may only suggest a user avatar when separately enabled and never applies automatically', async () => {
    const f = fixture(); enableAvatar(f); f.chat.avatarAutonomy.allowUserAvatarChange = true; f.chat.avatarAutonomy.changePolicy = 'automatic';
    f.chat.myAvatar = 'https://test.invalid/user-old.png';
    f.c.recognizeStickerImage = async () => '用户头像候选';
    f.c.fetchAiResponse = async () => '{"action":"suggest_user_avatar","imageId":"message:u:0","reason":"更适合做用户头像"}';
    f.c.fetch = async () => ({ ok: true, blob: async () => new Blob(['avatar'], { type: 'image/png' }) });
    f.c.compressImage = async () => 'data:image/png;base64,Yg==';
    assert.equal(await f.c.checkCharacterAvatar(f.chat, true), false);
    assert.equal(f.chat.myAvatar, 'https://test.invalid/user-old.png');
    assert.equal(f.chat.avatarAutonomy.pendingSuggestion.target, 'user');
    assert.equal(await f.c.applyCharacterAvatarSuggestion(f.chat), true);
    assert.equal(f.chat.myAvatar, 'data:image/png;base64,Yg==');
    assert.equal(f.chat.avatar, 'https://test.invalid/old.png');
});
test('char can directly change the user avatar only after a separately enabled, explicit request', async () => {
    const f = fixture(); enableAvatar(f);
    f.chat.myAvatar = 'https://test.invalid/user-old.png';
    f.chat.avatarAutonomy.allowDirectUserAvatarChange = true;
    f.chat.history.push({ id: 'request', role: 'user', content: '把这张换成我的头像' });
    f.c.recognizeStickerImage = async () => '用户发送的清晰人像';
    f.c.fetchAiResponse = async (_, body) => {
        const payload = JSON.parse(body.messages[1].content);
        assert.equal(payload.explicitRequest.intent, 'direct');
        assert.equal(payload.allowDirectUserAvatarChange, true);
        return '{"action":"set_user_avatar","imageId":"message:u:0","reason":"这张照片适合作为你的头像"}';
    };
    f.c.fetch = async () => ({ ok: true, blob: async () => new Blob(['avatar'], { type: 'image/png' }) });
    f.c.compressImage = async () => 'data:image/png;base64,Yg==';
    f.c.refreshUserAvatar = () => {};
    assert.equal(await f.c.checkCharacterAvatar(f.chat), true);
    assert.equal(f.chat.myAvatar, 'data:image/png;base64,Yg==');
    assert.equal(f.chat.avatar, 'https://test.invalid/old.png');
    assert.equal(f.chat.myAvatarPrevious, 'https://test.invalid/user-old.png');
    assert.equal(f.chat.avatarAutonomy.lastChangedAt, 0, 'user avatar changes do not reset character avatar cooldown');
    assert.equal(f.chat.avatarAutonomy.currentImageId, '', 'user avatar images are not recorded as the character avatar source');
    assert.equal(await f.c.undoUserAvatarChange(f.chat), true);
    assert.equal(f.chat.myAvatar, 'https://test.invalid/user-old.png');
    assert.equal(f.chat.myAvatarPrevious, '');
});
test('char cannot directly change the user avatar when the permission is off or the request is absent', async () => {
    for (const { permitted, request } of [{ permitted: false, request: true }, { permitted: true, request: false }]) {
        const f = fixture(); enableAvatar(f); f.chat.myAvatar = 'https://test.invalid/user-old.png';
        f.chat.avatarAutonomy.allowDirectUserAvatarChange = permitted;
        if (request) f.chat.history.push({ id: 'request', role: 'user', content: '把这张换成我的头像' });
        f.c.recognizeStickerImage = async () => '用户照片';
        f.c.fetchAiResponse = async () => '{"action":"set_user_avatar","imageId":"message:u:0"}';
        await assert.rejects(f.c.checkCharacterAvatar(f.chat), /头像判断返回格式不正确/);
        assert.equal(f.chat.myAvatar, 'https://test.invalid/user-old.png');
    }
});
test('user-avatar undo refuses to overwrite a later manual avatar change', async () => {
    const { c, chat } = fixture();
    chat.myAvatar = 'data:image/png;base64,Yg==';
    chat.myAvatarPrevious = 'https://test.invalid/user-before.png';
    chat.myAvatarUndoFingerprint = await c.avatarImageFingerprint(chat.myAvatar);
    chat.myAvatar = 'data:image/png;base64,Yw==';
    assert.equal(await c.undoUserAvatarChange(chat), false);
    assert.equal(chat.myAvatar, 'data:image/png;base64,Yw==');
    assert.equal(chat.myAvatarPrevious, 'https://test.invalid/user-before.png');
});
test('direct user-avatar action cannot select a character image', async () => {
    const f = fixture(); enableAvatar(f); f.chat.avatarAutonomy.allowDirectUserAvatarChange = true;
    f.chat.history.push({ id: 'request', role: 'user', content: '把这张换成我的头像' },
        { id: 'char-image', role: 'assistant', parts: [{ type: 'image', data: 'data:image/png;base64,Yw==' }] });
    f.c.recognizeStickerImage = async () => '照片';
    f.c.fetchAiResponse = async () => '{"action":"set_user_avatar","imageId":"message:char-image:0"}';
    await assert.rejects(f.c.checkCharacterAvatar(f.chat), /只能把用户发送的图片设为用户头像/);
    assert.equal(f.chat.myAvatar, undefined);
});
test('confirm policy stores an avatar suggestion and applies it only after a fresh user action', async () => {
    const f = fixture(); enableAvatar(f); f.chat.avatarAutonomy.changePolicy = 'confirm';
    f.c.recognizeStickerImage = async () => '用户发送的照片';
    f.c.fetchAiResponse = async () => '{"action":"set_avatar","imageId":"message:u:0","reason":"这张照片适合作为头像"}';
    f.c.fetch = async () => ({ ok: true, blob: async () => new Blob(['image'], { type: 'image/png' }) });
    f.c.compressImage = async () => 'data:image/png;base64,Yg=='; f.c.refreshCharacterAvatar = () => {};
    assert.equal(await f.c.checkCharacterAvatar(f.chat, true), false);
    assert.equal(f.chat.avatar, 'https://test.invalid/old.png');
    assert.equal(f.chat.avatarAutonomy.pendingSuggestion.candidateId, 'message:u:0');
    assert.equal(await f.c.applyCharacterAvatarSuggestion(f.chat), true);
    assert.equal(f.chat.avatar, 'data:image/png;base64,Yg==');
    assert.equal(f.chat.avatarPrevious, 'https://test.invalid/old.png');
    assert.equal(f.chat.avatarAutonomy.pendingSuggestion, null);
    assert.equal(f.chat.avatarChangeHistory[0].action, 'confirmed');
});
test('confirm policy drops a suggestion when the user has changed the current avatar', async () => {
    const f = fixture(); enableAvatar(f); f.chat.avatarAutonomy.changePolicy = 'confirm';
    f.c.recognizeStickerImage = async () => '用户发送的照片';
    f.c.fetchAiResponse = async () => '{"action":"set_avatar","imageId":"message:u:0"}';
    await f.c.checkCharacterAvatar(f.chat, true);
    f.chat.avatar = 'data:image/png;base64,Yw==';
    assert.equal(await f.c.applyCharacterAvatarSuggestion(f.chat), false);
    assert.equal(f.chat.avatar, 'data:image/png;base64,Yw==');
});
test('confirm policy drops a pending avatar suggestion when the character persona changes',async()=>{
    const f=fixture();enableAvatar(f);f.chat.avatarAutonomy.changePolicy='confirm';
    f.c.recognizeStickerImage=async()=>'用户发送的照片';f.c.fetchAiResponse=async()=>'{"action":"set_avatar","imageId":"message:u:0"}';
    await f.c.checkCharacterAvatar(f.chat,true);assert.ok(f.chat.avatarAutonomy.pendingSuggestion);
    f.chat.persona='新的人设';
    assert.equal(await f.c.applyCharacterAvatarSuggestion(f.chat),false);
    assert.equal(f.chat.avatar,'https://test.invalid/old.png');
});
test('avatar action uses validated image ID, compresses a Blob and can preserve the previous avatar', async () => {
    const f = fixture(); enableAvatar(f); let descriptions = 0, decisions = 0;
    f.c.recognizeStickerImage = async () => { descriptions++; return '猫'; };
    f.c.fetchAiResponse = async (_, body) => { decisions++; assert.equal(JSON.stringify(body).includes('data:image'), false); return '{"action":"set_avatar","imageId":"message:u:0"}'; };
    f.c.fetch = async () => ({ ok: true, blob: async () => new Blob(['x'], { type: 'image/png' }) });
    f.c.compressImage = async blob => { assert.ok(blob instanceof Blob); return 'data:image/png;base64,Yg=='; };
    f.c.refreshCharacterAvatar = () => {};
    assert.equal(await f.c.checkCharacterAvatar(f.chat, true), true);
    assert.equal(f.chat.avatarPrevious, 'https://test.invalid/old.png'); assert.equal(f.chat.avatar, 'data:image/png;base64,Yg==');
    assert.equal(f.chat.avatarChangeHistory[0].action, 'automatic');
    f.c.fetchAiResponse = async () => '{"action":"keep"}';
    assert.equal(await f.c.checkCharacterAvatar(f.chat, true), false); assert.equal(descriptions, 1); assert.equal(decisions, 1);
    f.c.db.apiSettings.secondary.model = 'different';
    await f.c.checkCharacterAvatar(f.chat, true); assert.equal(descriptions, 2);
});
test('invalid avatar IDs and stale archive decisions cannot change the avatar', async () => {
    for (const stale of [false, true]) {
        const f = fixture(); enableAvatar(f);
        f.c.fetchAiResponse = async () => { if (stale) { f.chat.activeArchiveId = 'b'; f.chat.history = []; } return '{"action":"set_avatar","imageId":"made-up"}'; };
        if (stale) assert.equal(await f.c.checkCharacterAvatar(f.chat, true), false);
        else await assert.rejects(f.c.checkCharacterAvatar(f.chat, true), /不存在/);
        assert.equal(f.chat.avatar, 'https://test.invalid/old.png');
    }
});

test('avatar history crosses archives without duplication, is capped, and undoes one change at a time', async () => {
    const { c, chat, requests } = fixture();
    c.refreshCharacterAvatar = () => {};
    vm.runInContext(source('chat_archives.js'), c);
    for (let i = 1; i <= 7; i++) {
        const previous = chat.avatar, next = 'https://test.invalid/avatar-' + i + '.png';
        const fields = c.avatarChangeFields(chat, previous, await c.avatarImageFingerprint(previous), next,
            await c.avatarImageFingerprint(next), Date.now(), 'automatic');
        await c.saveDerivedChatFields(chat, fields);
    }
    assert.equal(chat.avatarChangeHistory.length, 5);
    assert.equal(c.captureArchiveData(chat).avatarChangeHistory, undefined);
    chat.activeArchiveId = 'different';
    chat.avatarAutonomy = { pendingSuggestion: { candidateId: 'stale' } };
    for (let i = 6; i >= 2; i--) {
        const undo = await c.inspectAvatarUndo(chat);
        assert.equal(await c.undoCharacterAvatarChange(chat, undo.entries[0].resultFingerprint), true);
        assert.equal(chat.avatar, 'https://test.invalid/avatar-' + i + '.png');
        assert.equal(chat.avatarAutonomy.pendingSuggestion, null);
    }
    assert.equal(await c.inspectAvatarUndo(chat), null);
    assert.equal(requests.length, 0);
});

test('old single-step undo is consumed once, and a failed write or a stale current image cannot replace the avatar', async () => {
    const { c, chat } = fixture();
    c.refreshCharacterAvatar = () => {};
    const avatar = chat.avatar;
    chat.avatarPrevious = 'https://test.invalid/older.png';
    const fingerprint = await c.avatarImageFingerprint(avatar);
    chat.avatarAutonomy = { currentAvatarFingerprint: fingerprint };
    assert.equal((await c.inspectAvatarUndo(chat)).entries[0].action, 'legacy');
    c.saveData = async () => { throw Error('disk full'); };
    await assert.rejects(c.undoCharacterAvatarChange(chat, fingerprint), /保存失败/);
    assert.equal(chat.avatar, avatar);
    assert.equal(chat.avatarChangeHistory, undefined);
    assert.equal(chat.avatarPrevious, 'https://test.invalid/older.png');
    c.saveData = async () => {};
    chat.avatar = 'https://test.invalid/manual.png';
    assert.equal(await c.undoCharacterAvatarChange(chat, fingerprint), false);
    assert.equal(chat.avatar, 'https://test.invalid/manual.png');
    chat.avatar = avatar;
    assert.equal(await c.undoCharacterAvatarChange(chat, fingerprint, () => false), false);
    assert.equal(await c.undoCharacterAvatarChange(chat, fingerprint), true);
    assert.equal(await c.inspectAvatarUndo(chat), null);
});

test('contact backup preserves only character-level avatar undo history and rejects malformed history', async () => {
    const { c, chat } = fixture(); vm.runInContext(source('storage.js'), c);
    const first = { previous: 'https://test.invalid/previous.png', resultFingerprint: await c.avatarImageFingerprint(chat.avatar),
        changedAt: Date.now(), action: 'confirmed' };
    chat.avatarChangeHistory = [first];
    chat.archives[0].data.avatarChangeHistory = [first];
    const backup = c.storageExportChat(chat, true, true);
    c.storageValidateModules({ characters: [backup] });
    assert.equal(backup.archives[0].data.avatarChangeHistory, undefined);
    assert.equal(c.storageExportChat(chat, false, true).avatarChangeHistory, undefined);
    const target = [{ id: chat.id, avatar: 'https://test.invalid/other.png' }];
    c.storageMergeChats(target, [backup], true, true);
    assert.deepEqual(plain(target[0].avatarChangeHistory), [first]);
    c.storageMergeChats(target, [{ id: chat.id, avatar: 'https://test.invalid/imported.png' }], true, false);
    assert.equal(target[0].avatarChangeHistory, undefined);
    for (const entries of [Array(6).fill(first), [{ ...first, previous: 'javascript:void(0)' }], [{ ...first, resultFingerprint: 'not-a-hash' }]]) {
        assert.throws(() => c.storageValidateModules({ characters: [{ id: chat.id, avatarChangeHistory: entries }] }), /avatarChangeHistory/);
    }
});
test('failed derived save restores only its fields and preserves a newly switched archive', async () => {
    for (const switched of [false, true]) {
        const f = fixture(); f.chat.avatarAutonomy = { enabled: false }; f.chat.archives[0].data.avatarAutonomy = { enabled: false };
        const original = f.chat.avatarAutonomy, changes = { avatar: 'https://test.invalid/new.png', avatarAutonomy: { enabled: true } };
        f.c.saveData = async () => {
            f.chat.archives[0].data.avatarAutonomy = structuredClone(changes.avatarAutonomy);
            if (switched) { f.chat.activeArchiveId = 'b'; f.chat.avatarAutonomy = { enabled: false, condition: 'new branch' }; }
            throw Error('quota');
        };
        await assert.rejects(f.c.saveDerivedChatFields(f.chat, changes), /保存失败/);
        assert.equal(f.chat.avatar, 'https://test.invalid/old.png');
        if (switched) assert.equal(f.chat.avatarAutonomy.condition, 'new branch'); else assert.equal(f.chat.avatarAutonomy, original);
        assert.equal(f.chat.archives[0].data.avatarAutonomy.enabled, false);
    }
});
test('new environment settings and archive extensions survive the existing backup format', () => {
    const { c, chat } = fixture(); vm.runInContext(source('storage.js'), c);
    c.db.environmentSettings = { enabled: true, userLocation: shanghai };
    chat.environmentProfile = { aiEnabled: false, remoteEnabled: true, charLocation: ny };
    chat.avatarAutonomy = { enabled: true, every: 5, initiative: 'active', cooldownHours: 48, lastChangedAt: 1700000000000,
        cache: { image: { hash: 'a'.repeat(64), vision: 'model', description: '临时图片描述', cachedAt: Date.now() } } };
    chat.archives[0].data.avatarAutonomy = structuredClone(chat.avatarAutonomy);
    const backup = c.storageExportChat(chat, true, true);
    assert.deepEqual(plain(backup.environmentProfile), chat.environmentProfile);
    assert.equal(backup.avatarAutonomy.enabled, true);
    assert.equal(backup.avatarAutonomy.initiative, 'active');
    assert.equal(backup.avatarAutonomy.cache, undefined);
    assert.equal(backup.archives[0].data.avatarAutonomy.cache, undefined);
    const contact = c.storageExportChat(chat, true, false); assert.equal(contact.avatarAutonomy, undefined);
    c.storageValidateModules({ characters: [backup], environmentSettings: c.db.environmentSettings });
});

test('deep validation rejects corrupt new fields before import without rejecting legacy backups', () => {
    const { c } = fixture(); vm.runInContext(source('storage.js'), c);
    c.storageValidateModules({ characters: [{ id: 'old', history: [] }] });
    for (const payload of [
        { environmentSettings: { enabled: 'yes' } },
        { environmentSettings: { temperatureUnit: 'K' } },
        { environmentSettings: { userLocation: { latitude: 91 } } },
        { environmentSettings: { mcp: { tools: { weather: 'not an object' } } } },
        { characters: [{ id: 'a', avatarAutonomy: { cache: { img: { description: [] } } } }] },
        { characters: [{ id: 'a', avatarAutonomy: { initiative: 'unbounded' } }] },
        { characters: [{ id: 'a', avatarAutonomy: { cooldownHours: 'soon' } }] },
        { characters: [{ id: 'a', archives: [{ id: 'b', data: { environmentProfile: { aiEnabled: 'yes' } } }] }] },
        { characters: [{ id: 'a', archives: [{ id: 'b', data: { environmentProfile: { weatherAiEnabled: 'yes' } } }] }] }
    ]) assert.throws(() => c.storageValidateModules(payload));
});
test('cancelled environment request and changed settings never inject stale location data', async () => {
    for (const cancelled of [true, false]) {
        const { c, chat } = fixture();
        c.db.environmentSettings = { enabled: true, userLocation: shanghai }; chat.environmentProfile = { aiEnabled: true };
        const controller = new AbortController();
        c.getEnvironmentWeather = async () => { if (cancelled) controller.abort(); else c.db.environmentSettings = { enabled: false }; return { temperature: 10 }; };
        c.getEnvironmentHolidays = async () => ({ days: [] });
        if (cancelled) await assert.rejects(c.getEnvironmentContext(chat, controller.signal), error => error.name === 'AbortError');
        else assert.equal(await c.getEnvironmentContext(chat, controller.signal), '');
    }
});
test('a selected compressed avatar is not recompressed or replaced on a later identical decision', async () => {
    const f = fixture(); enableAvatar(f); let compressed = 0;
    f.c.fetchAiResponse = async () => '{"action":"set_avatar","imageId":"message:u:0"}';
    f.c.fetch = async () => ({ ok: true, blob: async () => new Blob(['x'], { type: 'image/png' }) });
    f.c.compressImage = async () => { compressed++; return 'data:image/png;base64,Yg=='; }; f.c.refreshCharacterAvatar = () => {};
    await f.c.checkCharacterAvatar(f.chat, true); const previous = f.chat.avatarPrevious;
    await f.c.checkCharacterAvatar(f.chat, true);
    assert.equal(compressed, 1); assert.equal(f.chat.avatarPrevious, previous);
});
function mainFixture(provider) {
    const f = fixture(), c = f.c;
    f.chat.realName = '角色'; f.chat.myName = '用户'; f.chat.maxMemory = 20;
    f.chat.history = [{ id: 'u', role: 'user', content: '[用户的消息：你好]', timestamp: 1700000000000 }];
    c.db.apiSettings = { provider, url: 'https://test.invalid', key: 'fake', model: 'model', streamEnabled: false };
    Object.assign(c, { document: { addEventListener() {}, getElementById: () => null }, window: {}, isGenerating: false,
        AudioManager: { unlock() {} }, getReplyBtn: {}, regenerateBtn: {}, typingIndicator: { style: {} }, messageArea: {},
        generatePrivateSystemPrompt: () => '原始提示词', getRandomValue: value => value, showApiError: error => { throw error; } });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/utils.js'), 'utf8'), c);
    vm.runInContext(source('chat_ai.js'), c);
    c.handleAiReplyContent = async () => {};
    c.fetch = async (url, init) => {
        f.requests.push({ url, body: JSON.parse(init.body) });
        return { ok: true, json: async () => provider === 'gemini' ? { candidates: [{ content: { parts: [{ text: '回复' }] } }] } : { choices: [{ message: { content: '回复' } }] } };
    };
    return f;
}
test('loading optional modules with defaults preserves exact main request bodies for both providers', async () => {
    for (const provider of ['newapi', 'gemini']) {
        const f = mainFixture(provider);
        await f.c.getAiReply('char', 'private'); const withModules = JSON.stringify(f.requests[0].body);
        f.c.getEnvironmentContext = undefined; f.c.checkCharacterAvatar = undefined;
        await f.c.getAiReply('char', 'private');
        assert.equal(JSON.stringify(f.requests[1].body), withModules);
    }
});
test('enabled environment appends data without changing original messages or persona/worldbook builders', async () => {
    for (const provider of ['newapi', 'gemini']) {
        const f = mainFixture(provider); const before = JSON.stringify(f.chat.history);
        f.c.getEnvironmentContext = async () => '\n【可选真实环境资料】\n上海多云';
        await f.c.getAiReply('char', 'private');
        const body = f.requests[0].body;
        const system = provider === 'gemini' ? body.system_instruction.parts[0].text : body.messages.find(m => m.role === 'system').content;
        assert.ok(system.startsWith('原始提示词')); assert.match(system, /上海多云/);
        assert.equal(JSON.stringify(f.chat.history), before);
    }
});
test('environment token classification reads the final body without double-counting it as base prompts', () => {
    const { c, chat } = fixture();
    c.getAutoMemoryContextHistory = () => []; c.buildWorldBookPlan = () => []; c.getContextMemoryJournals = () => [];
    vm.runInContext(source('chat_ai_prompt.js'), c);
    const env = '\n【可选真实环境资料】\n上海多云', body = { messages: [{ role: 'system', content: '基础' + env }] }, before = JSON.stringify(body);
    const result = c.estimateChatTokenUsage(chat, 'private', body.messages[0].content, [], '', body, env);
    assert.ok(result.environment > 0); assert.ok(result.baseSystem > 0);
    assert.equal(result.total, result.environment + result.baseSystem); assert.equal(JSON.stringify(body), before);
});
test('deleting an older candidate outside the recent context still invalidates its avatar decision', async () => {
    const f = fixture(); enableAvatar(f);
    for (let i = 0; i < 30; i++) f.chat.history.push({ id: 'later-' + i, role: 'user', content: '继续聊天', timestamp: 10 + i });
    f.c.fetchAiResponse = async () => { f.chat.history.splice(0, 1); return '{"action":"set_avatar","imageId":"message:u:0"}'; };
    assert.equal(await f.c.checkCharacterAvatar(f.chat, true), false);
    assert.equal(f.chat.avatar, 'https://test.invalid/old.png');
});
test('archive switch during asynchronous avatar compression cannot save the new branch', async () => {
    const f = fixture(); enableAvatar(f); let saves = 0;
    f.c.fetchAiResponse = async () => '{"action":"set_avatar","imageId":"message:u:0"}';
    f.c.fetch = async () => ({ ok: true, blob: async () => new Blob(['x'], { type: 'image/png' }) });
    f.c.compressImage = async () => { f.chat.activeArchiveId = 'b'; return 'data:image/png;base64,Yg=='; };
    f.c.saveData = async () => { saves++; };
    assert.equal(await f.c.checkCharacterAvatar(f.chat, true), false);
    assert.equal(saves, 0); assert.equal(f.chat.avatar, 'https://test.invalid/old.png');
});

test('explicit avatar requests bypass interval 100 once, with the exact selection sent independently', async () => {
    const f = fixture(); enableAvatar(f); f.chat.avatarAutonomy.every = 100;
    let decisions = 0;
    f.c.fetch = async () => ({ ok: true, blob: async () => new Blob(['x'], { type: 'image/png' }) });
    f.c.compressImage = async () => 'data:image/png;base64,Yg=='; f.c.refreshCharacterAvatar = () => {};
    f.chat.history.push({ id: 'ask', role: 'user', content: '[用户的消息：我们换这对情头吧]' });
    const original = JSON.stringify(f.chat.history);
    f.c.fetchAiResponse = async (_, body) => {
        decisions++;
        const data = JSON.parse(body.messages[1].content);
        assert.equal(data.explicitRequest.text, '我们换这对情头吧');
        return '{"action":"set_avatar","imageId":"message:u:0"}';
    };
    assert.equal(await f.c.checkCharacterAvatar(f.chat), true);
    await f.c.checkCharacterAvatar(f.chat);
    assert.equal(decisions, 1); assert.equal(JSON.stringify(f.chat.history), original);
    assert.equal(f.chat.avatar, 'data:image/png;base64,Yg==');
    assert.equal(f.chat.avatarAutonomy.lastRequestKey, await f.c.avatarImageFingerprint(f.c.characterAvatarRequest(f.chat.history).key));
    f.chat.history.push({ id: 'pick', role: 'user', content: '[用户的消息：你用男生]' });
    f.c.fetchAiResponse = async (_, body) => {
        decisions++;
        const data = JSON.parse(body.messages[1].content);
        assert.equal(data.explicitRequest.text, '你用男生');
        assert.equal(data.explicitRequest.previousRequest, '我们换这对情头吧');
        return '{"action":"keep"}';
    };
    await f.c.checkCharacterAvatar(f.chat);
    assert.equal(decisions, 2);
});

test('routine, revoked, rejected and forwarded text cannot become an explicit avatar request', () => {
    const { c } = fixture();
    for (const content of ['今天好累', '不要换头像', '别用这张头像', '你用男生']) {
        assert.equal(c.characterAvatarRequest([{ id: 'a', role: 'user', content }]), null);
    }
    for (const extra of [{ role: 'assistant' }, { role: 'user', isWithdrawn: true }, { role: 'user', isContextDisabled: true }, { role: 'user', relationshipDelivery: 'blocked' }, { role: 'user', type: 'forwarded-chat' }]) {
        assert.equal(c.characterAvatarRequest([{ id: 'x', content: '我们换这对情头吧', ...extra }]), null);
    }
    const history = [{ id: 'a', role: 'user', content: '换头像吧' }, { id: 'b', role: 'user', content: '不要换头像' }, { id: 'c', role: 'user', content: '你用男生' }];
    assert.equal(c.characterAvatarRequest(history), null);
    assert.equal(c.characterAvatarRequest([{ id: 'a', role: 'user', content: '换头像吧' }, { id: 'b', role: 'user', content: '你好' }]), null);
});

test('avatar request recognition accepts indirect photo assignments and image selection follow-ups', () => {
    const { c } = fixture();
    const indirect = c.characterAvatarRequest([{ id: 'photo', role: 'user', content: '这张挺适合你，就归你啦' }]);
    assert.equal(indirect.intent, 'indirect');
    assert.equal(indirect.text, '这张挺适合你，就归你啦');
    for (const content of ['这个给你吧', '刚才那张就是你的', '我觉得你会喜欢这张']) {
        assert.equal(c.characterAvatarRequest([{ id: 'photo-' + content, role: 'user', content }]).intent, 'indirect');
    }
    const followup = c.characterAvatarRequest([
        { id: 'ask', role: 'user', content: '我们换头像吧' },
        { id: 'select', role: 'user', content: '你用戴眼镜的那张' }
    ]);
    assert.equal(followup.intent, 'followup');
    assert.equal(followup.previousRequest, '我们换头像吧');
    assert.equal(c.characterAvatarRequest([
        { id: 'image', role: 'user', parts: [{ type: 'image', data: 'data:image/png;base64,YQ==' }] },
        { id: 'choice', role: 'user', content: '你喜欢哪张？' }
    ]).intent, 'image_selection');
});

test('avatar request recognition follows a character proposal such as matching avatars with "那你换"', () => {
    const { c } = fixture();
    const request = c.characterAvatarRequest([
        { id: 'offer-1', role: 'assistant', content: '那我也换一模一样的' },
        { id: 'offer-2', role: 'assistant', content: '我们用双胞胎头像' },
        { id: 'photo', role: 'user', parts: [{ type: 'image', data: 'data:image/png;base64,YQ==' }] },
        { id: 'accept', role: 'user', content: '那你换' }
    ]);
    assert.equal(request.intent, 'role_offer_followup');
    assert.equal(request.previousRequest, '我们用双胞胎头像');
    assert.equal(request.text, '那你换');
    assert.equal(c.characterAvatarRequest([
        { id: 'offer', role: 'assistant', content: '我们用双胞胎头像' },
        { id: 'other', role: 'user', content: '那你换工作吧' }
    ]), null, 'unrelated short phrasing must not start an avatar action');
    assert.equal(c.characterAvatarRequest([
        { id: 'offer', role: 'assistant', content: '我们用双胞胎头像' },
        { id: 'cancel', role: 'user', content: '还是不要换了' },
        { id: 'later', role: 'user', content: '那你换' }
    ]), null, 'a rejection closes the earlier proposal');
});

test('role avatar proposal follow-up reaches only the auxiliary decision API and can save the selected avatar', async () => {
    const f = fixture(); enableAvatar(f);
    f.chat.avatarAutonomy.every = 100;
    f.chat.avatarAutonomy.changePolicy = 'automatic';
    f.chat.avatarAutonomy.shareRecentChat = false;
    f.chat.history = [
        { id: 'offer', role: 'assistant', content: '我们用双胞胎头像' },
        { id: 'photo', role: 'user', parts: [{ type: 'image', data: 'data:image/png;base64,YQ==' }] },
        { id: 'accept', role: 'user', content: '那你换' }
    ];
    f.c.recognizeStickerImage = async () => '一张适合作为头像的图片';
    f.c.fetch = async () => ({ ok: true, blob: async () => new Blob(['image'], { type: 'image/png' }) });
    f.c.refreshCharacterAvatar = () => {};
    f.c.fetchAiResponse = async (_config, body) => {
        const payload = JSON.parse(body.messages[1].content);
        assert.deepEqual(JSON.parse(JSON.stringify(payload.explicitRequest)), {
            intent: 'role_offer_followup', proposalType: 'character_proposed_matching_avatar'
        });
        assert.equal(Object.hasOwn(payload, 'recentChat'), false, 'recent chat text remains excluded without its separate permission');
        assert.equal(payload.triggerReason, 'user_request');
        return '{"action":"set_avatar","imageId":"message:photo:0","reason":"按刚才的提议选择"}';
    };
    assert.equal(await f.c.checkCharacterAvatar(f.chat), true);
    assert.match(f.chat.avatar, /^data:image\/png;base64,/);
    assert.match(f.chat.avatarAutonomy.lastResult, /^角色已自主更换头像：/);
});

test('explicit avatar request reports a missing candidate without calling the secondary API', async () => {
    const f = fixture(); enableAvatar(f);
    f.chat.avatarAutonomy.candidateSources = { user: false, character: false, generated: false };
    f.chat.history.push({ id: 'request', role: 'user', content: '请换头像' });
    let calls = 0;
    f.c.fetchAiResponse = async () => { calls++; return '{"action":"keep"}'; };
    assert.equal(await f.c.checkCharacterAvatar(f.chat), false);
    assert.equal(calls, 0);
    assert.match(f.chat.avatarAutonomy.lastResult, /没有符合已授权来源的图片候选/);
});

test('a newly received image can trigger one proactive avatar decision before the routine interval', async () => {
    const f = fixture(); enableAvatar(f); f.chat.avatarAutonomy.every = 100;
    let decisions = 0, descriptions = 0;
    f.c.recognizeStickerImage = async () => { descriptions++; return '照片里的人戴着眼镜'; };
    f.c.fetchAiResponse = async (_, body) => {
        decisions++;
        const request = JSON.parse(body.messages[1].content);
        assert.equal(request.triggerReason, 'new_image');
        assert.equal(request.explicitRequest, null);
        assert.equal(request.initiative, 'balanced');
        return '{"action":"keep"}';
    };
    assert.equal(await f.c.checkCharacterAvatar(f.chat), false);
    assert.equal(await f.c.checkCharacterAvatar(f.chat), false);
    assert.equal(decisions, 1); assert.equal(descriptions, 1);
});

test('routine avatar checks throttle repeated new images while explicit requests bypass the cooldown', async () => {
    const f = fixture(); enableAvatar(f); f.chat.avatarAutonomy.every = 100;
    let decisions = 0, descriptions = 0;
    f.c.recognizeStickerImage = async () => { descriptions++; return '照片'; };
    f.c.fetchAiResponse = async () => { decisions++; return '{"action":"keep"}'; };
    await f.c.checkCharacterAvatar(f.chat);
    f.chat.history.push({ id: 'new-photo', role: 'user', parts: [{ type: 'image', data: 'data:image/png;base64,Yg==' }] });
    assert.equal(await f.c.checkCharacterAvatar(f.chat), false);
    assert.equal(decisions, 1); assert.equal(descriptions, 1);
    f.chat.history.push({ id: 'request', role: 'user', content: '请换头像' });
    assert.equal(await f.c.checkCharacterAvatar(f.chat), false);
    assert.equal(decisions, 2);
});

test('avatar recognition cache expires, rejects untimestamped entries, and prunes entries for removed candidates', async () => {
    const f = fixture(); enableAvatar(f); f.chat.avatarAutonomy.every = 100;
    f.chat.avatarAutonomy.cache = {
        'message:u:0': { hash: 'stale', vision: 'newapi||vision', description: '旧结果 without timestamp' },
        'message:removed:0': { hash: 'a'.repeat(64), vision: 'newapi||vision', description: '已移除候选', cachedAt: Date.now() }
    };
    let descriptions = 0;
    f.c.recognizeStickerImage = async () => { descriptions++; return '新识图结果'; };
    f.c.fetchAiResponse = async () => '{"action":"keep"}';
    await f.c.checkCharacterAvatar(f.chat, true);
    assert.equal(descriptions, 1);
    assert.deepEqual(Object.keys(f.chat.avatarAutonomy.cache), ['message:u:0']);
    assert.equal(f.chat.avatarAutonomy.cache['message:u:0'].description, '新识图结果');
    assert.equal(Number.isFinite(f.chat.avatarAutonomy.cache['message:u:0'].cachedAt), true);
});

test('avatar recognition cache normalization enforces age and entry bounds', () => {
    const { c, chat } = fixture();
    const now = Date.now();
    chat.avatarAutonomy = { cache: Object.fromEntries(Array.from({ length: 30 }, (_, index) =>
        ['image-' + index, { hash: 'a'.repeat(64), vision: 'model', description: 'description',
            cachedAt: now - index * 1000 }]).concat([['expired', { hash: 'b'.repeat(64), vision: 'model', description: 'expired',
                cachedAt: now - 31 * 24 * 60 * 60 * 1000 }]])) };
    const cache = c.characterAvatarSettings(chat).cache;
    assert.equal(Object.keys(cache).length, 24);
    assert.equal(Object.hasOwn(cache, 'expired'), false);
    assert.equal(Object.hasOwn(cache, 'image-0'), true);
    assert.equal(Object.hasOwn(cache, 'image-23'), true);
    assert.equal(Object.hasOwn(cache, 'image-24'), false);
});

test('in-flight avatar decisions coalesce a newer request and discard the stale result', async () => {
    const f = fixture(); enableAvatar(f); f.chat.avatarAutonomy.every = 100;
    f.chat.history.push({ id: 'ask', role: 'user', content: '换这对情头吧' });
    let release, entered, decisions = 0;
    const started = new Promise(resolve => { entered = resolve; });
    f.c.fetchAiResponse = async (_, body) => {
        decisions++;
        if (decisions === 1) { entered(); await new Promise(resolve => { release = resolve; }); }
        else assert.equal(JSON.parse(body.messages[1].content).explicitRequest.text, '你用男生');
        return '{"action":"keep"}';
    };
    const first = f.c.checkCharacterAvatar(f.chat); await started;
    f.chat.history.push({ id: 'pick', role: 'user', content: '你用男生' });
    await f.c.checkCharacterAvatar(f.chat); release(); await first;
    assert.equal(decisions, 2);
    assert.equal(f.chat.avatarAutonomy.lastRequestKey, await f.c.avatarImageFingerprint(f.c.characterAvatarRequest(f.chat.history).key));
});

test('queued avatar work never replays across an archive switch', async () => {
    const f = fixture(); enableAvatar(f);
    let release, entered, calls = 0;
    const started = new Promise(resolve => { entered = resolve; });
    f.c.fetchAiResponse = async () => { calls++; entered(); await new Promise(resolve => { release = resolve; }); return '{"action":"keep"}'; };
    const first = f.c.checkCharacterAvatar(f.chat, true); await started;
    await f.c.checkCharacterAvatar(f.chat, true);
    f.chat.activeArchiveId = 'b'; f.chat.history = []; release(); await first;
    assert.equal(calls, 1); assert.equal(f.chat.avatarAutonomy.lastCheck, undefined);
});

test('failed explicit avatar calls cool down but a new selection request can retry immediately', async () => {
    const f = fixture(); enableAvatar(f); f.chat.avatarAutonomy.every = 100;
    f.chat.history.push({ id: 'ask', role: 'user', content: '换这对情头吧' });
    let calls = 0;
    f.c.fetchAiResponse = async () => { calls++; throw Error('API unavailable'); };
    await assert.rejects(f.c.checkCharacterAvatar(f.chat), /头像辅助请求失败/);
    assert.match(f.chat.avatarAutonomy.lastResult, /^头像检查失败：/);
    await f.c.checkCharacterAvatar(f.chat); assert.equal(calls, 1);
    f.chat.history.push({ id: 'pick', role: 'user', content: '你用男生' });
    await assert.rejects(f.c.checkCharacterAvatar(f.chat), /头像辅助请求失败/);
    assert.equal(calls, 2); assert.equal(f.chat.avatarAutonomy.lastRequestKey, undefined);
});

test('explicit requests remain unconsumed if avatar persistence rolls back', async () => {
    const f = fixture(); enableAvatar(f); f.chat.avatarAutonomy.every = 100;
    f.chat.history.push({ id: 'ask', role: 'user', content: '换这张头像吧' });
    const before = JSON.stringify(f.chat.avatarAutonomy);
    f.c.saveData = async () => { throw Error('quota exceeded'); };
    await assert.rejects(f.c.checkCharacterAvatar(f.chat), /保存失败/);
    assert.equal(JSON.stringify(f.chat.avatarAutonomy), before);
});

test('avatar archive filtering precedes limit and excludes unowned legacy photos',async()=>{const {c,chat}=fixture();chat.avatarAutonomy={candidateSources:{generated:true}};chat.history=[{id:'gen',role:'assistant'}];const rows=[...Array.from({length:21},(_,i)=>({id:i+10,archiveId:'b',messageId:'gen',image:'ZA=='})),{id:1,archiveId:'a',messageId:'gen',image:'Yw=='}, {id:2,messageId:'gen',image:'Yg=='}];let stage=rows;c.dexieDB={characterPhotos:{where:()=>({equals:()=>({reverse:()=>({filter:predicate=>{stage=stage.filter(predicate);return {limit:n=>({toArray:async()=>stage.slice(0,n)})};}})})})}};assert.deepEqual(plain(await c.collectAvatarCandidates(chat)).map(x=>x.id),['photo:1']);});
test('environment context discards in-place city timezone or enable edits while weather waits',async()=>{for(const edit of [f=>f.c.db.environmentSettings.userLocation.name='Changed',f=>f.chat.environmentProfile.aiEnabled=false,f=>f.chat.environmentProfile.charLocation.timezone='UTC']){const f=fixture();f.c.db.environmentSettings={enabled:true,userLocation:{...shanghai}};f.chat.environmentProfile={aiEnabled:true,remoteEnabled:true,charLocation:{...ny}};const pending=[];f.c.getEnvironmentWeather=()=>new Promise(resolve=>pending.push(resolve));f.c.getEnvironmentHolidays=async()=>({days:[]});const task=f.c.getEnvironmentContext(f.chat);edit(f);pending.forEach(resolve=>resolve({text:'fixture'}));assert.equal(await task,'');}});
