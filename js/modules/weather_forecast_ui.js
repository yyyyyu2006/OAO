(() => {
    const artwork = {
        sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
        cloud: '<path d="M6.5 18h11a4 4 0 0 0 0-8c-.35 0-.69.04-1.02.13a5.8 5.8 0 0 0-10.87 2.05A3 3 0 0 0 6.5 18Z"/>',
        mixed: '<path d="M4.2 10a4.2 4.2 0 0 1 6.98-3.13M7 3v1M2 7l1.4.8M12 4l.78-.78M6.5 19h11a4 4 0 0 0 0-8c-.35 0-.69.04-1.02.13a5.8 5.8 0 0 0-10.87 2.05A3 3 0 0 0 6.5 19Z"/>',
        rain: '<path d="M5.8 15h12a3.5 3.5 0 0 0 0-7c-.32 0-.6.04-.9.12A5.4 5.4 0 0 0 6.7 9.1 3 3 0 1 0 5.8 15ZM8 18l-1 2m6-2-1 2m6-2-1 2"/>',
        moon: '<path d="M20.5 14A8.6 8.6 0 0 1 10 3.5 8.7 8.7 0 1 0 20.5 14Z"/>',
        snow: '<path d="M12 2v20M3.34 7l17.32 10M3.34 17 20.66 7M9 4l3 3 3-3M9 20l3-3 3 3"/>',
        fog: '<path d="M4 8h16M2 12h20M5 16h14"/>',
        thunder: '<path d="M5.8 14h12a3.5 3.5 0 0 0 0-7c-.32 0-.6.04-.9.12A5.4 5.4 0 0 0 6.7 8.1 3 3 0 1 0 5.8 14ZM13 15l-3 4h4l-2 3"/>'
    };
    const kinds = {
        0: ['sun', '晴'], 1: ['mixed', '少云'], 2: ['mixed', '多云'], 3: ['cloud', '阴'],
        45: ['fog', '雾'], 48: ['fog', '雾'], 51: ['rain', '毛毛雨'], 53: ['rain', '毛毛雨'], 55: ['rain', '毛毛雨'],
        56: ['rain', '冻毛毛雨'], 57: ['rain', '冻毛毛雨'], 61: ['rain', '小雨'], 63: ['rain', '中雨'], 65: ['rain', '大雨'],
        66: ['rain', '冻雨'], 67: ['rain', '冻雨'], 71: ['snow', '小雪'], 73: ['snow', '中雪'], 75: ['snow', '大雪'],
        77: ['snow', '雪粒'], 80: ['rain', '阵雨'], 81: ['rain', '阵雨'], 82: ['rain', '强阵雨'],
        85: ['snow', '阵雪'], 86: ['snow', '阵雪'], 95: ['thunder', '雷暴'], 96: ['thunder', '雷暴伴冰雹'], 99: ['thunder', '雷暴伴冰雹']
    };

    function node(tag, className = '', text) {
        const element = document.createElement(tag);
        if (className) element.className = className;
        if (text !== undefined) element.textContent = text;
        return element;
    }

    function icon(name, label = '', className = 'icon') {
        const box = node('span', className);
        const shape = artwork[name];
        const path = shape ? '<g stroke="currentColor">' + shape + '</g>' : window.UvUReiconPaths?.[name];
        if (path) {
            box.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" focusable="false">' + path + '</svg>';
            const svg = box.firstElementChild;
            if (label) {
                svg.setAttribute('role', 'img');
                svg.setAttribute('aria-label', label);
            } else svg.setAttribute('aria-hidden', 'true');
        } else if (label) {
            box.setAttribute('role', 'img');
            box.setAttribute('aria-label', label);
            box.textContent = '—';
        }
        return box;
    }

    function weatherKind(code, isDay) {
        return (code === 0 && isDay === 0) ? ['moon', '晴'] : kinds[code] || ['', '未知天气'];
    }

    function button(className, label, iconName) {
        const element = node('button', className, iconName ? undefined : label);
        element.type = 'button';
        if (iconName) {
            element.setAttribute('aria-label', label);
            element.append(icon(iconName));
        }
        return element;
    }

    function temperature(value, unit) {
        if (!Number.isFinite(value)) return '—';
        const shown = unit === 'F' ? value * 9 / 5 + 32 : value;
        return Math.round(shown) + '°';
    }

    function probability(className, chance, label) {
        const span = node('span', className, chance === null ? '—' : chance + '%');
        span.setAttribute('aria-label', label + (chance === null ? '未知' : chance + '%'));
        return span;
    }

    function open({ opener, chat, archiveId, signal }) {
        if (document.getElementById('uvu-weather-forecast') || signal.aborted) return;
        const dialog = node('dialog');
        dialog.id = 'uvu-weather-forecast';
        dialog.setAttribute('aria-labelledby', 'weather-forecast-title');
        const header = node('header', 'head');
        const back = button('round', '返回日历', 'ArrowLeft');
        back.autofocus = true;
        const title = node('h1', '', '天气预报');
        title.id = 'weather-forecast-title';
        const guide = button('round', '使用说明', 'HelpCircle');
        header.append(back, title, guide);
        const forecast = node('div', 'scroll');
        const segment = node('div', 'segment');
        segment.setAttribute('role', 'group');
        segment.setAttribute('aria-label', '预报地点');
        const places = { mine: button('', '我的位置'), role: button('', '角色位置') };
        segment.append(places.mine, places.role);
        const current = node('div', 'current');
        current.setAttribute('role', 'status');
        const hourlySection = node('section'), hourlyHead = node('div', 'section-head'), arrows = node('div', 'arrows');
        const earlier = button('round', '查看较早时段', 'ChevronLeft');
        const later = button('round', '查看较晚时段', 'ChevronRight');
        arrows.append(earlier, later);
        hourlyHead.append(node('h2', '', '逐小时'), arrows);
        const hourly = node('div', 'hourly');
        hourly.tabIndex = 0;
        hourly.setAttribute('role', 'region');
        hourly.setAttribute('aria-label', '未来 24 小时预报');
        hourlySection.append(hourlyHead, hourly);
        const daysSection = node('section'), daily = node('ul', 'daily');
        daysSection.append(node('h2', '', '7 天预报'), daily);
        const source = node('p', 'source meta');
        forecast.append(segment, current, hourlySection, daysSection, source);
        const help = node('div', 'scroll');
        help.hidden = true;
        const helpText = node('div', 'help');
        helpText.append(
            node('p', '', '切换「我的位置」或「角色位置」，查看对应城市当地时间的天气。逐小时预报可以横向滑动。地点在「环境信息」里设置。查看角色天气前，请在日历的「日历与位置」选择角色。'),
            node('p', '', '逐小时的百分比表示对应时段的降水概率。7 天列表显示每天最高的逐小时降水概率。'),
            node('p', '', '公共数据来自 Open-Meteo。使用 MCP 时，面板展示服务提供的数据。角色是否感知天气由现有聊天设置单独控制。')
        );
        help.append(helpText);
        dialog.append(header, forecast, help);

        const lifetime = new AbortController();
        const listeners = { signal: lifetime.signal };
        let place = chat ? 'role' : 'mine', request, clock, scrollBeforeHelp = 0;
        const roleIsCurrent = () => chat && db.characters.includes(chat) && (chat.activeArchiveId || '') === archiveId;

        function updateArrows() {
            earlier.disabled = hourly.scrollLeft < 2;
            later.disabled = hourly.scrollLeft + hourly.clientWidth >= hourly.scrollWidth - 2;
        }

        function status(text, retry = false) {
            current.replaceChildren(node('p', 'meta', text));
            if (retry) {
                const again = button('retry', '重试');
                again.onclick = load;
                current.append(again);
            }
            delete current.dataset.loaded;
            hourlySection.hidden = daysSection.hidden = source.hidden = true;
        }

        function render(model, location, settings) {
            const zone = location.timezone, unit = settings.temperatureUnit;
            const localTime = new Intl.DateTimeFormat('zh-CN', { timeZone: zone, hour: '2-digit', minute: '2-digit',
                ...(settings.timeFormat === '12h' ? { hour12: true } : { hourCycle: 'h23' }) });
            const time = at => localTime.format(at);
            const type = weatherKind(model.code, model.isDay);
            const info = node('div');
            clock = node('p', 'local-time', '当地 ' + time(Date.now()));
            clock.refresh = () => { clock.textContent = '当地 ' + time(Date.now()); };
            const summary = node('p', 'summary', model.text || type[1]);
            if (model.feels !== null) summary.append(node('span', 'meta', ' · 体感 ' + temperature(model.feels, unit)));
            info.append(node('p', 'city', location.name || '已设位置'), clock, node('strong', 'temp', temperature(model.temperature, unit)), summary);
            current.replaceChildren(info, icon(type[0], '', 'weather-big'));
            current.dataset.loaded = 'true';

            const today = environmentDateKey(zone);
            const firstDate = model.hours.length ? environmentDateKey(zone, new Date(model.hours[0].at)) : today;
            const nextDate = new Date(Date.parse(firstDate + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
            const localHour = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', hourCycle: 'h23' });
            hourly.replaceChildren(...model.hours.map((item, i) => {
                const date = environmentDateKey(zone, new Date(item.at));
                const midnight = date === nextDate && localHour.format(item.at) === '00' && (i === 0 || environmentDateKey(zone, new Date(model.hours[i - 1].at)) !== date);
                const label = !i && !model.stale ? '现在' : midnight ? '次日 0时' : time(item.at);
                const row = node('div', 'hour');
                const [kind, text] = weatherKind(item.code, item.isDay);
                row.append(node('span', 'hour-time', label), icon(kind, text), node('strong', '', temperature(item.temperature, unit)),
                    probability('rain', item.chance, '降水概率 '));
                return row;
            }));
            hourlySection.hidden = !model.hours.length;
            hourly.scrollLeft = 0;

            const validRanges = model.days.filter(day => Number.isFinite(day.low) && Number.isFinite(day.high) && day.low <= day.high);
            const min = Math.min(...validRanges.map(day => day.low)), max = Math.max(...validRanges.map(day => day.high));
            const weekday = new Intl.DateTimeFormat('zh-CN', { weekday: 'short', timeZone: 'UTC' });
            daily.replaceChildren(...model.days.map(day => {
                const row = node('li'), track = node('span', 'track');
                const [kind, text] = weatherKind(day.code);
                track.setAttribute('aria-hidden', 'true');
                if (Number.isFinite(day.low) && Number.isFinite(day.high) && day.low <= day.high) {
                    const bar = node('span');
                    bar.style.left = (max === min ? 50 : (day.low - min) / (max - min) * 100) + '%';
                    bar.style.width = (max === min ? 0 : (day.high - day.low) / (max - min) * 100) + '%';
                    track.append(bar);
                }
                const label = day.date === today ? '今天' : weekday.format(new Date(day.date + 'T00:00:00Z'));
                const labelNode = node('span', 'day', label);
                if (day.date === today) labelNode.dataset.today = '';
                const low = node('span', 'low', temperature(day.low, unit));
                const high = node('span', 'high', temperature(day.high, unit));
                low.setAttribute('aria-label', '最低温度 ' + low.textContent);
                high.setAttribute('aria-label', '最高温度 ' + high.textContent);
                row.append(labelNode, icon(kind, text), probability('chance', day.chance, '最高降水概率 '), low, track, high);
                if (Math.max(low.textContent.length, high.textContent.length) > 3) row.classList.add('wide-temperature');
                return row;
            }));
            daysSection.hidden = !model.days.length;

            const updated = new Date(model.updatedAt);
            const timestamp = environmentDateKey(zone, updated) === today ? time(updated) : environmentDateKey(zone, updated).slice(5) + ' ' + time(updated);
            const provider = node(model.source === 'Open-Meteo' ? 'a' : 'span', '', model.source);
            if (provider.tagName === 'A') {
                provider.href = 'https://open-meteo.com/';
                provider.target = '_blank';
                provider.rel = 'noopener noreferrer';
            }
            source.replaceChildren(node('span', '', '更新于 ' + timestamp + (model.stale ? ' · 已过期' : '')), provider);
            source.hidden = false;
            requestAnimationFrame(updateArrows);
        }

        async function load() {
            request?.abort();
            const controller = request = new AbortController();
            clock = null;
            const settings = getEnvironmentSettings();
            const profile = roleIsCurrent() ? getChatEnvironmentProfile(chat) : null;
            const location = !settings.enabled ? null : place === 'mine' ? settings.userLocation : profile?.remoteEnabled ? profile.charLocation : null;
            for (const [key, control] of Object.entries(places)) control.setAttribute('aria-pressed', String(key === place));
            forecast.scrollTop = 0;
            if (!location) {
                const text = !settings.enabled ? '请先开启环境信息' : place === 'mine' ? '尚未设置我的位置'
                    : roleIsCurrent() ? '尚未设置角色位置' : '请先在日历选择角色';
                status(text);
                return;
            }
            status('正在获取天气…');
            try {
                const model = await window.UvUWeatherForecast.get(location, settings, controller.signal);
                if (controller.signal.aborted || !dialog.open) return;
                if (place === 'role' && !roleIsCurrent()) return status('请重新选择角色');
                render(model, location, settings);
                if (!model.stale && place === 'role' && roleIsCurrent()) {
                    window.UvULifeBus?.record(window.UvUCalendar?.owner(chat), 'environment.weather.observed', {
                        label: model.text || weatherKind(model.code, model.isDay)[1], weatherCode: model.code, observedAt: model.updatedAt
                    }, 'weather', String(model.updatedAt));
                }
            } catch (_) {
                if (!controller.signal.aborted && dialog.open) status('天气暂不可用', true);
            }
        }

        function showHelp(visible) {
            if (visible) scrollBeforeHelp = forecast.scrollTop;
            forecast.hidden = visible;
            help.hidden = !visible;
            title.textContent = visible ? '使用说明' : '天气预报';
            guide.style.visibility = visible ? 'hidden' : '';
            back.setAttribute('aria-label', visible ? '返回天气预报' : '返回日历');
            if (visible) back.focus();
            else {
                forecast.scrollTop = scrollBeforeHelp;
                guide.focus({ preventScroll: true });
                updateArrows();
            }
        }

        function close() {
            if (lifetime.signal.aborted) return;
            lifetime.abort();
            request?.abort();
            clearInterval(timer);
            if (dialog.open) dialog.close();
            dialog.remove();
            if (!signal.aborted && opener.isConnected) opener.focus({ preventScroll: true });
        }

        const scroll = direction => hourly.scrollBy({ left: direction * 180, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
        earlier.onclick = () => scroll(-1);
        later.onclick = () => scroll(1);
        guide.onclick = () => showHelp(true);
        back.onclick = () => help.hidden ? close() : showHelp(false);
        for (const [key, control] of Object.entries(places)) control.onclick = () => { if (place !== key) { place = key; load(); } };
        hourly.addEventListener('scroll', updateArrows, { ...listeners, passive: true });
        window.addEventListener('resize', updateArrows, listeners);
        signal.addEventListener('abort', close, listeners);
        document.addEventListener('uvu-environment-settings-changed', load, listeners);
        // Keep the calendar's document-level Escape handler from dismissing its overlay underneath.
        document.addEventListener('keydown', event => {
            if (dialog.open && event.key === 'Escape') event.stopImmediatePropagation();
        }, { ...listeners, capture: true });
        dialog.addEventListener('cancel', event => { event.preventDefault(); back.click(); });
        dialog.addEventListener('close', close);
        const timer = setInterval(() => clock?.refresh(), 30000);
        document.body.append(dialog);
        dialog.showModal();
        load();
    }

    window.UvUWeatherForecastUI = { open, entryIcon: () => icon('mixed'), arrowIcon: () => icon('ChevronRight') };
})();
