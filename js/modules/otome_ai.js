(function (global) {
    'use strict';

    function apiConfig(project) {
        const settings = global.db?.apiSettings;
        if (!settings) throw new Error('请先在 API 设置中配置模型');
        const presetId = project?.settings?.apiPresetId;
        const preset = presetId ? (global.db.apiPresets || []).find(item => item.id === presetId || item.name === presetId) : null;
        const data = preset?.data;
        const config = data ? {
            ...settings,
            url: data.apiUrl || settings.url,
            key: typeof global.resolveDestinationKey === 'function'
                ? global.resolveDestinationKey(data.apiUrl, data.apiKey, settings.url, settings.key, data.provider || settings.provider, settings.provider)
                : (data.apiKey || settings.key),
            model: data.model || settings.model,
            provider: data.provider || settings.provider,
            temperatureEnabled: data.temperatureEnabled ?? settings.temperatureEnabled,
            temperature: data.temperature ?? settings.temperature
        } : settings;
        if (!config.url || !config.key || !config.model) throw new Error('当前模型配置缺少地址、密钥或模型名');
        return config;
    }

    function responseText(payload, provider) {
        if (provider === 'gemini') {
            const parts = payload?.candidates?.[0]?.content?.parts;
            if (!Array.isArray(parts)) throw new Error('模型没有返回可用文本');
            return parts.map(part => part?.text || '').join('').trim();
        }
        const content = payload?.choices?.[0]?.message?.content;
        if (typeof content === 'string') return content.trim();
        if (Array.isArray(content)) return content.map(item => item?.text || '').join('').trim();
        throw new Error('模型没有返回可用文本');
    }

    async function generateText(project, prompt, options = {}) {
        if (!project?.settings?.aiEnabled) throw new Error('请先在本作品中开启 AI 功能');
        if (typeof prompt !== 'string' || prompt.length > 24000) throw new Error('文游模型输入超过 24,000 字符上限，请缩短大纲或分批生成');
        if (typeof global.buildChatApiRequest !== 'function') throw new Error('UvU API 请求适配工具未就绪');
        const config = apiConfig(project);
        const request = global.buildChatApiRequest(config, [
            { role: 'system', content: String(options.system || '你是文游编剧，只返回用户要求的 JSON 数据。不要输出 Markdown 或解释文字。') },
            { role: 'user', content: String(prompt) }
        ], { temperature: Number.isFinite(options.temperature) ? options.temperature : 0.7 });
        request.requestBody.stream = false;
        const maxTokens = Math.max(256, Math.min(4096, Number(options.maxTokens) || 1800));
        if (config.provider === 'gemini') {
            request.requestBody.generationConfig ||= {};
            request.requestBody.generationConfig.maxOutputTokens = maxTokens;
        } else request.requestBody.max_tokens = maxTokens;

        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        const timeout = global.setTimeout(() => controller?.abort(), 60000);
        try {
            const response = await global.fetch(request.endpoint, {
                method: 'POST',
                headers: request.headers,
                body: JSON.stringify(request.requestBody),
                ...(controller ? { signal: controller.signal } : {})
            });
            if (!response.ok) throw new Error(`模型请求失败（HTTP ${response.status}）`);
            const responseBytes = Number(response.headers?.get?.('content-length') || 0);
            if (responseBytes > 512 * 1024) throw new Error('模型返回内容超过 512 KiB 上限');
            const payload = await response.json();
            const text = responseText(payload, config.provider);
            if (text.length > 120000) throw new Error('模型输出超过 120,000 字符上限');
            return text;
        } catch (error) {
            if (error?.name === 'AbortError') throw new Error('模型请求超时，尚未写入剧情状态');
            throw error;
        } finally {
            global.clearTimeout(timeout);
        }
    }

    function parseJson(text) {
        const source = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
        try { return JSON.parse(source); }
        catch (_) { throw new Error('模型结果不是有效 JSON，请重试或手动编辑'); }
    }

    function stageTemplate(stage) {
        const templates = {
            setting: '设计本作角色、数值变量、剧情标记与多结局条件，输出 {"characters":[],"variables":{},"flags":[],"routeRules":[]}。',
            skeleton: '生成章节与剧情节点拓扑，输出 {"entryNode":"id","chapters":[],"nodes":[仅包含 id、type、next/choices 的骨架]}。保证所有路径有出口。',
            expansion: '从 anchorNodeId 指定的已有对白、CG 或 AI 节点扩写一段 5 到 8 个节点的连续剧情。输出 {"anchorNodeId":"指定值","nodes":[完整节点对象]}。首节点由引擎接到接入点，节点间按顺序用 next 连接，最后一个节点的 next 必须返回 originalNext。只使用已有角色、变量、Flag、物品、媒体和章节 ID。',
            endings: '检查并完善各结局收束与可达条件。输出 {"routeRules":[],"endings":[]}，其中 endings 是合法的 ending 节点对象数组，只使用现有变量、物品及节点 ID。',
            realtime: '续写当前文游回合。根据输入中的 turn、maxTurns 和 lastChoice 承接玩家刚才的选择。未到最后一回合时继续推进当前互动，不提前结束主线；到达最后一回合时自然收束并回到既定主线。仅返回 {"scene":{"speakerId":"...","text":"...","choices":[{"id":"...","text":"...","effects":{}}]},"mvu_patch":{"variables":{},"flagsAdd":[],"flagsRemove":[],"itemsAdd":[],"itemsRemove":[]}}。不得自行决定结局目标或改变跳转目标。'
        };
        return templates[stage] || templates.expansion;
    }

    function stagePrompt(stage, project, input = {}) {
        const fixed = [
            '只根据以下文游作品设定工作。不要读取或提及 UvU 普通聊天记录、角色记忆或日记。',
            '不得输出 HTML、JavaScript、脚本、Markdown。只返回一个 JSON 对象。',
            `作品设定：${JSON.stringify({ metadata: project.metadata, outline: project.settings?.outline || '', characters: project.characters || [], variables: project.variables, flags: project.flags, items: project.items, routeRules: project.routeRules })}`
        ].join('\n');
        const customInstruction = typeof input.customInstruction === 'string' ? input.customInstruction.slice(0, 12000).trim() : '';
        const contextualInput = { ...input };
        delete contextualInput.customInstruction;
        return `${fixed}\n\n任务：${stageTemplate(stage)}${customInstruction ? `\n创作者补充要求：${customInstruction}` : ''}\n\n当前输入：${JSON.stringify(contextualInput)}`;
    }

    function validateRealtimeResult(result, project) {
        if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('实时演绎结果必须是 JSON 对象');
        if (Object.keys(result).some(key => !['scene', 'mvu_patch'].includes(key))) throw new Error('实时演绎结果含不支持字段');
        const scene = result.scene;
        const patch = result.mvu_patch;
        if (Object.keys(scene || {}).some(key => !['speakerId', 'text', 'choices'].includes(key))) throw new Error('实时演绎正文含不支持字段');
        if (!scene || typeof scene !== 'object' || Array.isArray(scene) || typeof scene.text !== 'string' || !scene.text.trim() || scene.text.length > 12000) {
            throw new Error('实时演绎正文无效或过长');
        }
        if (scene.speakerId && !project.characters?.some(character => character.id === scene.speakerId)) throw new Error('实时演绎引用了未定义角色');
        if (!Array.isArray(scene.choices) || scene.choices.length < 2 || scene.choices.length > 4) throw new Error('实时演绎必须提供 2 到 4 个选项');
        const choiceIds = new Set();
        for (const choice of scene.choices) {
            if (!choice || typeof choice.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(choice.id) || choiceIds.has(choice.id)
                || typeof choice.text !== 'string' || !choice.text.trim() || choice.text.length > 500) throw new Error('实时演绎选项无效');
            choiceIds.add(choice.id);
            if (Object.keys(choice).some(key => !['id', 'text', 'effects'].includes(key))) throw new Error('实时演绎选项含不支持字段');
        }
        if (!patch || typeof patch !== 'object' || Array.isArray(patch)
            || Object.keys(patch).some(key => !['variables', 'flagsAdd', 'flagsRemove', 'itemsAdd', 'itemsRemove'].includes(key))) {
            throw new Error('实时演绎状态补丁无效');
        }
        const variables = patch.variables || {};
        if (!variables || typeof variables !== 'object' || Array.isArray(variables)
            || Object.entries(variables).some(([id, value]) => !project.variables?.[id] || project.variables[id].type !== 'number' || !Number.isFinite(value))) {
            throw new Error('实时演绎包含未授权变量');
        }
        const flagIds = new Set((project.flags || []).map(flag => flag.id));
        for (const id of [...(patch.flagsAdd || []), ...(patch.flagsRemove || [])]) if (typeof id !== 'string' || !flagIds.has(id)) throw new Error('实时演绎包含未定义剧情标记');
        const itemIds = new Set((project.items || []).map(item => item.id));
        for (const item of [...(patch.itemsAdd || []), ...(patch.itemsRemove || [])]) {
            if (!item || !itemIds.has(item.id) || !Number.isInteger(item.count) || item.count < 1) throw new Error('实时演绎包含无效物品变化');
        }
        for (const choice of scene.choices) {
            const effects = choice.effects || {};
            if (Object.keys(effects).some(key => !['variables', 'flagsAdd', 'flagsRemove', 'itemsAdd', 'itemsRemove'].includes(key))) throw new Error('选项状态变化含不支持字段');
            for (const [id, delta] of Object.entries(effects.variables || {})) if (!project.variables?.[id] || !Number.isFinite(delta)) throw new Error('选项包含未授权变量变化');
            for (const id of [...(effects.flagsAdd || []), ...(effects.flagsRemove || [])]) if (!flagIds.has(id)) throw new Error('选项包含未定义剧情标记');
            for (const item of [...(effects.itemsAdd || []), ...(effects.itemsRemove || [])]) if (!itemIds.has(item?.id) || !Number.isInteger(item.count) || item.count < 1) throw new Error('选项包含无效物品变化');
        }
        return {
            scene: { speakerId: scene.speakerId || '', text: scene.text.trim(), choices: scene.choices.map(choice => ({ ...choice, effects: choice.effects || {} })) },
            effects: { variables, flagsAdd: patch.flagsAdd || [], flagsRemove: patch.flagsRemove || [], itemsAdd: patch.itemsAdd || [], itemsRemove: patch.itemsRemove || [] }
        };
    }

    const api = { generateText, parseJson, stageTemplate, stagePrompt, validateRealtimeResult };
    global.UvUOtomeAI = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
