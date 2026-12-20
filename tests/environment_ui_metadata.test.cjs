'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const c=vm.createContext({Date});vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/modules/environment_ui.js'),'utf8'),c);
test('environment UI metadata names source year region timezone and cache freshness without fetching',()=>{const result=c.environmentDataStatus({source:'local fixture',fetchedAt:1000},{kind:'holidays',year:2026,location:{countryCode:'CN',subdivision:'CN-SH',timezone:'Asia/Shanghai'},now:61000});assert.equal(result.ageMinutes,1);assert.equal(result.status,'fresh');assert.match(result.text,/2026|CN-SH|Asia\/Shanghai|local fixture/);});
test('environment UI distinguishes stale weather unknown timestamps and clock skew',()=>{assert.equal(c.environmentDataStatus({source:'test',fetchedAt:1000},{kind:'weather',now:20*60000}).status,'stale');assert.equal(c.environmentDataStatus({source:'test'},{kind:'weather',now:1000}).status,'unknown');assert.equal(c.environmentDataStatus({source:'test',fetchedAt:100000},{kind:'weather',now:1000}).status,'clock-skew');});

test('map distance is omitted when its consent expires while weather is pending', async () => {
    let now = Date.UTC(2026, 11, 14);
    class FixtureDate extends Date {
        constructor(...args) { super(...(args.length ? args : [now])); }
        static now() { return now; }
    }
    const place = { name: '测试城市甲', countryCode: 'CN', latitude: 30, longitude: 120, timezone: 'Asia/Shanghai' };
    const remote = {...place, name:'测试城市乙', latitude: 35};
    const chat = { id:'c', activeArchiveId:'archive', history:[],
        environmentProfile:{timeAiEnabled:true, weatherAiEnabled:true, charLocation:remote,
            mapShareEnabled:true, mapShareInChat:true, mapShareUntil:now + 1000} };
    const context = vm.createContext({Date:FixtureDate, AbortController, setTimeout, clearTimeout,
        db:{characters:[chat],groups:[],environmentSettings:{enabled:true,userLocation:place}} });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/modules/environment.js'), 'utf8'), context);
    chat.environmentProfile.mapShareLocationKey = context.environmentLocationShareKey(place);
    const weather = {text:'晴',temperature:20,source:'fixture'};
    context.getEnvironmentWeather = async () => weather;
    context.getEnvironmentHolidays = async () => ({days:[]});
    assert.match(await context.getEnvironmentContext(chat), /shared_city_map/);
    let release;
    context.getEnvironmentWeather = () => new Promise(resolve => { release = resolve; });
    const pending = context.getEnvironmentContext(chat);
    now += 1000;
    release(weather);
    const result = await pending;
    assert.match(result, /测试城市甲.*fixture/);
    assert.doesNotMatch(result, /shared_city_map|测试城市乙|approximateDistance/);
});
