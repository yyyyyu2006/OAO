// 真人回复：按角色设置节制地检查主动联系；关闭时不介入现有聊天。
(function (root) {
    const defaults = Object.freeze({
        enabled: false,
        dailyFrequency: 3,
        initiative: 3,
        quietEnabled: true,
        quietStart: '23:00',
        quietEnd: '08:00',
        romanceRatio: 50,
        lastDecisionAt: 0,
        sentDate: '',
        sentCount: 0
    });
    const clamp = (value, min, max, fallback) => {
        const number = Number(value);
        return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
    };
    function normalize(settings = {}) {
        return {
            ...defaults,
            ...settings,
            enabled: settings.enabled === true,
            dailyFrequency: clamp(settings.dailyFrequency, 1, 8, defaults.dailyFrequency),
            initiative: clamp(settings.initiative, 1, 5, defaults.initiative),
            quietEnabled: settings.quietEnabled !== false,
            quietStart: /^([01]\d|2[0-3]):[0-5]\d$/.test(settings.quietStart || '') ? settings.quietStart : defaults.quietStart,
            quietEnd: /^([01]\d|2[0-3]):[0-5]\d$/.test(settings.quietEnd || '') ? settings.quietEnd : defaults.quietEnd,
            romanceRatio: clamp(settings.romanceRatio, 0, 100, defaults.romanceRatio),
            lastDecisionAt: Math.max(0, Number(settings.lastDecisionAt) || 0),
            sentDate: typeof settings.sentDate === 'string' ? settings.sentDate : '',
            sentCount: clamp(settings.sentCount, 0, 8, 0)
        };
    }
    function minutesOfDay(value) {
        const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value || ''));
        return match ? Number(match[1]) * 60 + Number(match[2]) : null;
    }
    function isQuietNow(settings, now = new Date()) {
        const config = normalize(settings);
        if (!config.quietEnabled) return false;
        const start = minutesOfDay(config.quietStart), end = minutesOfDay(config.quietEnd);
        if (start === null || end === null || start === end) return false;
        const current = now.getHours() * 60 + now.getMinutes();
        return start < end ? current >= start && current < end : current >= start || current < end;
    }
    function dateKey(date = new Date()) {
        return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    }
    function isExpectedLastMessage(history, expectedMessage) {
        return Array.isArray(history) && history[history.length - 1] === expectedMessage;
    }
    function hasBeenIdle(lastMessage, now, intervalMs) {
        const rawTimestamp = lastMessage?.timestamp;
        const timestamp = typeof rawTimestamp === 'number' ? rawTimestamp : Date.parse(rawTimestamp);
        return Number.isFinite(timestamp) && timestamp > 0 && now >= timestamp && now - timestamp >= intervalMs;
    }
    function decisionPrompt(settings) {
        const config = normalize(settings);
        const initiative = ['非常克制', '偏克制', '适中', '偏主动', '较主动'][config.initiative - 1];
        return [
            '【真人主动联系】这是一条由角色自主决定是否主动联系的请求，不是对用户新消息的回复。先结合角色原有人设、关系、近期聊天和时间间隔判断此刻是否自然合适。',
            `主动倾向：${initiative}。每日主动联系上限为 ${config.dailyFrequency} 次；这是上限，不是发送目标。`,
            `内容倾向：恋爱互动约 ${config.romanceRatio}%，日常分享约 ${100 - config.romanceRatio}%；只作为选题倾向，不能覆盖角色人设。`,
            '若现在不想联系、缺少自然话题、刚聊过、情绪或关系不合适，必须只输出 [[UVU_REAL_REPLY_SILENT]]。',
            '若决定联系，只输出一条自然、简短、像角色本人发出的聊天消息。不要解释判断过程，不要输出思维链、工具指令、链接解析请求、音乐控制标记、日程操作或其他结构化指令。'
        ].join('\n');
    }
    function isSilentDecision(text) {
        const cleaned = String(text || '')
            .replace(/<thinking>[\s\S]*?<\/thinking>/gi, '')
            .replace(/```[^\n]*\n?|```/g, '')
            .trim();
        return /^\[\[UVU_REAL_REPLY_SILENT\]\]$/i.test(cleaned);
    }
    async function check() {
        if (typeof db === 'undefined' || !Array.isArray(db.characters) || typeof getAiReply !== 'function') return;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
        const now = Date.now();
        for (const chat of db.characters) {
            const config = normalize(chat.realReply);
            if (!config.enabled || chat.autoReply?.enabled === true || !Array.isArray(chat.history) || !chat.history.length) continue;
            if (getChatGeneration(chat.id, 'private')) continue;
            if (root.UvUScene?.enabled?.(chat, 'private')) continue;
            if (typeof relationshipCanChat === 'function' && !relationshipCanChat(chat, 'private')) continue;
            if (isQuietNow(config, new Date(now))) continue;
            const lastMessage = chat.history[chat.history.length - 1];
            if (!lastMessage || lastMessage.role !== 'assistant') continue;

            const today = dateKey(new Date(now));
            const sentCount = config.sentDate === today ? config.sentCount : 0;
            if (sentCount >= config.dailyFrequency) continue;
            const intervalMs = 24 * 60 * 60 * 1000 / config.dailyFrequency;
            if (!config.lastDecisionAt) {
                chat.realReply = { ...config, lastDecisionAt: now, sentDate: today, sentCount };
                await saveData();
                continue;
            }
            if (now - config.lastDecisionAt < intervalMs) continue;
            if (!hasBeenIdle(lastMessage, now, intervalMs)) continue;

            const archiveId = chat.activeArchiveId, history = chat.history, beforeLength = history.length;
            const reservedAt = now;
            chat.realReply = { ...config, lastDecisionAt: reservedAt, sentDate: today, sentCount };
            await saveData();
            if (!db.characters.includes(chat) || chat.activeArchiveId !== archiveId || chat.history !== history ||
                !chat.realReply?.enabled || chat.realReply.lastDecisionAt !== reservedAt || isQuietNow(chat.realReply, new Date())) continue;
            try {
                await getAiReply(chat.id, 'private', true, '', {
                    realReply: true,
                    realReplySettings: normalize(chat.realReply),
                    realReplyPrompt: decisionPrompt(chat.realReply),
                    realReplyExpectedLastMessage: lastMessage
                });
            } catch (error) {
                console.warn('[真人回复] 本次判断未完成:', error?.message || '请求失败');
            }
            if (!db.characters.includes(chat) || chat.activeArchiveId !== archiveId || chat.history !== history ||
                !chat.realReply?.enabled || chat.realReply.lastDecisionAt !== reservedAt) continue;
            if (isQuietNow(chat.realReply, new Date())) continue;
            const sent = history.slice(beforeLength).some(message => message?.role === 'assistant' && !message.isThinking);
            if (sent) {
                const current = normalize(chat.realReply);
                chat.realReply = { ...current, sentDate: today, sentCount: (current.sentDate === today ? current.sentCount : 0) + 1 };
                await saveData();
            }
        }
    }
    root.UvURealReply = Object.freeze({ defaults, normalize, minutesOfDay, isQuietNow, dateKey, decisionPrompt, isSilentDecision, isExpectedLastMessage, check });
})(typeof window !== 'undefined' ? window : globalThis);
