const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fullApp, stableUI } = require('./helpers/full_app_browser.cjs');

const user = { name: '武汉市', countryCode: 'CN', timezone: 'Asia/Shanghai', latitude: 30.59, longitude: 114.3 };
const role = { name: '首尔', countryCode: 'KR', timezone: 'Asia/Seoul', latitude: 37.57, longitude: 126.98 };
const now = new Date('2026-12-06T06:20:00Z');
function reply(isRole, hourlyCount) {
    const offset = isRole ? 9 : 8;
    const start = Date.parse('2026-12-06T06:00:00Z') / 1000;
    const midnight = Date.parse('2026-12-06T00:00:00Z') / 1000 - offset * 3600;
    return {
        utc_offset_seconds: offset * 3600,
        current: { temperature_2m: isRole ? 4 : 12, apparent_temperature: isRole ? 1 : 10, weather_code: isRole ? 0 : 2, time: start + 900 },
        hourly: {
            time: Array.from({ length: hourlyCount }, (_, i) => start + 3600 * i),
            temperature_2m: (isRole ? [4,4,3,2,1,0,null,-1,-2,-2,-3,-3,-3,-3,-2,-1,0,1,2,3,4,5,5,4] : [12,12,11,10,9,8,7,7,6,6,5,5,4,4,5,6,7,8,9,10,11,12,13,13]),
            weather_code: [2,2,3,3,61,61,3,3,0,0,0,0,0,0,0,0,0,2,2,2,2,2,2,2],
            is_day: [1,1,1,1,1,1,0,0,0,0,0,0,0,0,1,1,1,1,1,1,1,1,1,1],
            precipitation_probability: isRole ? [0,0,5,5,10,10,null,5] : [10,15,25,35,65,55,30,20,15,10,5,5,5,5,5,5,5,10,10,10,10,10,15,15]
        },
        daily: {
            time: Array.from({ length: 7 }, (_, i) => midnight + i * 86400),
            temperature_2m_min: [4,4,6,7,5,4,5], temperature_2m_max: [13,14,15,12,11,13,14],
            weather_code: [2,0,2,61,3,0,2], precipitation_probability_max: [65,15,30,75,25,10,20]
        }
    };
}

(async () => {
    const app = await fullApp();
    try {
        const { page, context, errors } = await app.page({ reducedMotion: 'reduce' });
        page.setDefaultTimeout(7000);
        await page.clock.setFixedTime(now);
        let offline = false, detailedCalls = 0, mcpCalls = 0, deferRole, reachedRole;
        await context.route('https://api.open-meteo.com/v1/forecast?*', async route => {
            const url = new URL(route.request().url()), count = +url.searchParams.get('forecast_hours');
            if (count === 24) detailedCalls++;
            if (offline) return route.abort();
            const isRole = +url.searchParams.get('latitude') === role.latitude;
            if (count === 24 && isRole && deferRole) {
                reachedRole();
                await deferRole;
            }
            await route.fulfill({ json: reply(isRole, count) }).catch(() => {});
        });
        await context.route('https://date.nager.at/**', route => route.fulfill({ json: [] }));
        await page.evaluate(({ user, role }) => {
            db.environmentSettings = { enabled: true, userLocation: user };
            db.characters = [{ id:'weather-fixture', realName:'测试角色', activeArchiveId:'a', environmentProfile: { remoteEnabled: true, charLocation: role } }];
            openEnvironmentCalendar();
        }, { user, role });
        const cal = page.locator('#environment-calendar');
        const open = cal.getByRole('button', { name: '天气预报', exact: true });
        const forecast = page.locator('#uvu-weather-forecast');
        const hour = forecast.locator('.hour');
        const city = forecast.locator('.city');
        const mine = forecast.getByRole('button', { name: '我的位置', exact: true });
        const their = forecast.getByRole('button', { name: '角色位置', exact: true });
        const roleSelect = cal.getByLabel('日历所属位置');
        await open.focus();
        await page.keyboard.press('Enter');
        await city.waitFor();
        assert.equal(await city.textContent(), '武汉市');
        assert.equal(await hour.count(), 24);
        assert.equal(await forecast.locator('.daily li').count(), 7);
        assert.equal(await forecast.locator('.local-time').textContent(), '当地 14:20');
        assert.equal(await forecast.locator('.source').textContent(), '更新于 14:15Open-Meteo');
        assert.equal(await forecast.locator('.day').first().textContent(), '今天');
        const artifacts = process.env.UVU_BROWSER_OUTPUT_DIR || 'outputs/weather-verification';
        fs.mkdirSync(artifacts, { recursive: true });
        for (const width of [390, 320]) {
            await page.setViewportSize({ width, height: 844 });
            await forecast.locator('.head button').first().blur();
            await stableUI(page, '#uvu-weather-forecast');
            const panel = await forecast.boundingBox();
            assert.equal(panel.width, width === 390 ? 340 : 296);
            assert.equal(panel.height, 668);
            assert.equal(await forecast.locator('.scroll').first().evaluate(e => e.scrollWidth <= e.clientWidth), true);
            await page.screenshot({ path: path.join(artifacts, 'weather-' + width + '.png'), scale: 'css' });
        }
        const later = forecast.getByRole('button', { name: '查看较晚时段' });
        await later.click();
        assert.ok(await forecast.locator('.hourly').evaluate(e => e.scrollLeft) > 0);
        assert.equal(await hour.nth(10).locator('.hour-time').textContent(), '次日 0时');
        await forecast.locator('.daily li').last().scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(artifacts, 'weather-week-320.png'), scale: 'css' });
        await forecast.getByRole('button', { name: '使用说明' }).click();
        assert.equal(await forecast.locator('h1').textContent(), '使用说明');
        await page.keyboard.press('Escape');
        assert.equal(await forecast.locator('h1').textContent(), '天气预报');
        await page.keyboard.press('Escape');
        await forecast.waitFor({ state: 'detached' });
        assert.equal(await cal.isVisible(), true);
        assert.equal(await open.evaluate(e => document.activeElement === e), true);

        await cal.locator('.draft-calendar-location > summary').click();
        await roleSelect.selectOption('character:weather-fixture');
        await cal.getByRole('button', { name: '上月' }).click();
        await cal.getByRole('tab', { name: '记录' }).click();
        await cal.locator('.calendar-forecast-entry').waitFor({ state: 'hidden' });
        await cal.getByRole('tab', { name: '日历', exact: true }).click();
        await open.scrollIntoViewIfNeeded();
        const previousView = () => cal.locator('.calendar-body').evaluate(e => ({
            month:e.querySelector('.calendar-month-nav h2').textContent,
            tab:e.closest('#environment-calendar').dataset.calendarView, scroll:e.scrollTop
        }));
        const previous = await previousView();
        let release;
        const waiting = new Promise(resolve => { reachedRole = resolve; });
        deferRole = new Promise(resolve => { release = resolve; });
        await open.click();
        await waiting;
        await mine.click();
        await city.waitFor();
        assert.equal(await city.textContent(), '武汉市');
        release();
        deferRole = null;
        await their.click();
        await hour.nth(23).waitFor();
        assert.equal(await city.textContent(), '首尔');
        assert.equal(await forecast.locator('.local-time').textContent(), '当地 15:20');
        assert.equal(await hour.nth(9).locator('.hour-time').textContent(), '次日 0时');
        assert.equal(await hour.nth(5).locator('strong').textContent(), '0°');
        assert.equal(await hour.nth(6).locator('strong').textContent(), '—');
        assert.equal(await hour.nth(0).locator('.rain').textContent(), '0%');
        assert.equal(await hour.nth(6).locator('.rain').textContent(), '—');
        await page.keyboard.press('Escape');
        assert.deepEqual(await previousView(), previous);

        offline = true;
        await page.clock.setFixedTime(new Date(+now + 16 * 60000));
        await open.click();
        await city.waitFor();
        assert.match(await forecast.locator('.source').textContent(), /已过期/);
        await page.keyboard.press('Escape');
        offline = false;

        await page.route('https://test.example/mcp', async route => {
            const packet = route.request().postDataJSON();
            if (packet.method === 'notifications/initialized') return route.fulfill({ status: 202 });
            if (packet.method === 'tools/call') mcpCalls++;
            const result = packet.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: { tools: {} } }
                : { structuredContent: { temperature: 8, feelsLike: 6, text: 'MCP 实况' } };
            return route.fulfill({ json: { jsonrpc: '2.0', id: packet.id, result } });
        });
        await page.evaluate(() => {
            db.environmentSettings.service = 'mcp';
            db.environmentSettings.mcp = { url: 'https://test.example/mcp' };
        });
        const beforeMcp = detailedCalls;
        await open.click();
        await city.waitFor();
        assert.match(await forecast.locator('.summary').textContent(), /MCP 实况/);
        assert.match(await forecast.locator('.source').textContent(), /MCP/);
        assert.equal(await forecast.getByRole('heading', { name: '逐小时' }).count(), 0);
        assert.equal(await forecast.getByRole('heading', { name: '7 天预报' }).count(), 0);
        assert.equal(detailedCalls, beforeMcp);
        assert.equal(mcpCalls, 1);
        await page.keyboard.press('Escape');
        await cal.getByRole('tab', { name: '日历', exact: true }).click();
        if (!(await roleSelect.isVisible())) await cal.locator('.draft-calendar-location > summary').click();
        await roleSelect.selectOption('user');
        await page.evaluate(() => { db.environmentSettings.service = 'public'; db.environmentSettings.userLocation = null; });
        const beforeEmpty = detailedCalls;
        await open.click();
        assert.equal(await forecast.locator('.current').textContent(), '尚未设置我的位置');
        await their.click();
        assert.equal(await forecast.locator('.current').textContent(), '请先在日历选择角色');
        assert.equal(detailedCalls, beforeEmpty);
        assert.deepEqual(errors, []);
        console.log('Weather forecast rendered at 320/390px and passed navigation, local dates, race, cache, missing data and MCP checks.');
    } finally {
        await app.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
