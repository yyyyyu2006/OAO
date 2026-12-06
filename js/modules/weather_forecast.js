(() => {
    const hour = 3600000;
    const ttl = 15 * 60000;
    const number = value => Number.isFinite(value) ? value : null;
    const percent = value => Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
    const epoch = value => Number.isSafeInteger(value) && Math.abs(value) <= 8640000000000 ? value * 1000 : null;
    const fields = (block, count, read) => Array.isArray(block?.time)
        ? block.time.slice(0, count).flatMap((value, index) => {
            const at = epoch(value);
            return at === null ? [] : [read(block, index, at)];
        }) : [];

    function parse(raw, location, source) {
        const current = raw?.current ?? raw;
        const temperature = number(current?.temperature_2m ?? current?.temperature);
        if (temperature === null) throw new Error('天气结果缺少有效温度');

        const hours = fields(raw.hourly, 24, (data, i, at) => ({
            at, temperature: number(data.temperature_2m?.[i]),
            chance: percent(data.precipitation_probability?.[i]),
            code: number(data.weather_code?.[i]), isDay: number(data.is_day?.[i])
        }));
        // Open-Meteo encodes daily dates with a single offset for the whole response.
        const dateKey = source === 'Open-Meteo' && Number.isFinite(raw.utc_offset_seconds)
            ? at => environmentDateKey('UTC', new Date(at + raw.utc_offset_seconds * 1000))
            : at => environmentDateKey(location.timezone, new Date(at));
        const days = fields(raw.daily, 7, (data, i, at) => ({
            date: dateKey(at),
            low: number(data.temperature_2m_min?.[i]), high: number(data.temperature_2m_max?.[i]),
            code: number(data.weather_code?.[i]), chance: percent(data.precipitation_probability_max?.[i])
        }));
        const code = number(current.weather_code ?? current.weatherCode);
        const fetchedAt = Date.now();
        const observedAt = epoch(current.time) ?? Date.parse(current.observedAt ?? current.time ?? '');
        return {
            temperature, code, isDay: number(current.is_day ?? current.isDay),
            feels: number(current.apparent_temperature ?? current.apparentTemperature ?? current.feels_like ?? current.feelsLike),
            text: typeof current.text === 'string' ? current.text.trim().slice(0, 80) : '',
            hours, days, source, fetchedAt, updatedAt: Number.isFinite(observedAt) ? observedAt : fetchedAt
        };
    }

    async function get(rawLocation, settings, signal) {
        const location = normalizeEnvironmentLocation(rawLocation);
        signal?.throwIfAborted();
        if (!location) return null;
        // Local dates and slices change at the hour even if the 15-minute cache is still warm.
        const slot = Math.floor((Date.now() + environmentTimezoneOffset(location.timezone) * 60000) / hour);
        const key = environmentCacheKey('weather-forecast.v1', location, settings);
        const fetchForecast = async () => {
            try {
                const params = new URLSearchParams({
                    latitude: location.latitude, longitude: location.longitude, timezone: location.timezone,
                    forecast_hours: '24', forecast_days: '7', timeformat: 'unixtime',
                    current: 'temperature_2m,apparent_temperature,weather_code,is_day',
                    hourly: 'temperature_2m,precipitation_probability,weather_code,is_day',
                    daily: 'temperature_2m_min,temperature_2m_max,weather_code,precipitation_probability_max'
                });
                const isMcp = settings.service === 'mcp';
                const raw = isMcp ? await callEnvironmentMcp('weather', location, settings, signal)
                    : await environmentFetch('https://api.open-meteo.com/v1/forecast?' + params, { signal });
                return { ...parse(raw, location, isMcp ? 'MCP' : 'Open-Meteo'), slot };
            } catch (error) {
                // An internal service timeout can use the last forecast. Closing or switching cannot.
                if (error.name === 'AbortError' && !signal?.aborted) throw new Error('天气请求超时');
                throw error;
            }
        };
        const cached = environmentCache.get(key);
        const fresh = cached?.value?.slot === slot || !cached;
        const model = await environmentCached(key, fresh ? ttl : 0, fetchForecast, signal, { allowStale: true });
        if (model.slot === slot || model.stale) return model;
        // Persisted cache entries can also straddle an hour boundary on cold start.
        return environmentCached(key, 0, fetchForecast, signal, { allowStale: true });
    }

    window.UvUWeatherForecast = { get };
})();
