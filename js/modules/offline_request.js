// Isolated literary replies. Use OAO's endpoint and message adapters, never its phone action parser.
(() => {
    'use strict';
    const app = globalThis.OaoOffline;

    function config(chat, settings = {}) {
        const base = db.apiSettings || {};
        const choice = settings.route || 'inherit';
        const name = choice === 'inherit' ? (chat?.exclusiveApiEnabled && chat.exclusiveApiPreset)
            : choice === 'main' ? '' : choice.slice(7);
        const preset = name && db.apiPresets?.find(p => p.name === name)?.data;
        if (name && !preset) throw new Error('所选 API 预设已移除，请重新选择');
        const connection = preset ? {
            url: preset.apiUrl || base.url, provider: preset.provider || base.provider,
            model: preset.model || base.model,
            key: resolveDestinationKey(preset.apiUrl, preset.apiKey, base.url, base.key, preset.provider || base.provider, base.provider),
            temperature: preset.temperature ?? base.temperature,
            temperatureEnabled: preset.temperatureEnabled ?? base.temperatureEnabled
        } : base;
        return {
            url: connection.url, key: connection.key, model: settings.model?.trim() || connection.model,
            provider: connection.provider || 'newapi', streamEnabled: settings.streaming ?? !!base.streamEnabled,
            temperature: connection.temperatureEnabled ? connection.temperature : 1
        };
    }

    function prepare(connection, plan) {
        const { model, key, url, provider, streamEnabled } = connection;
        const { temperature = connection.temperature, topP, maxTokens = 1200, ...sampling } = plan.params || {};
        const result = buildChatApiRequest(connection, plan.messages, { temperature, topP });
        const body = result.requestBody;
        if (provider === 'gemini') {
            body.generationConfig ||= {};
            body.generationConfig.maxOutputTokens = maxTokens;
            if (sampling.topK != null) body.generationConfig.topK = sampling.topK;
            if (streamEnabled) {
                result.endpoint = resolveApiEndpoint(url, provider, 'chat', { stream: true, model, key: getRandomValue(key) });
                result.endpoint += (result.endpoint.includes('?') ? '&' : '?') + 'alt=sse';
            }
        } else {
            body.stream = streamEnabled;
            body.max_tokens = maxTokens;
            for (const field of ['frequency_penalty', 'presence_penalty']) {
                if (sampling[field] != null) body[field] = sampling[field];
            }
        }
        return result;
    }

    // A partial stream must never become a canonical version. Track protocol end
    // and length stops in addition to extracting the provider's display text.
    async function read(response, provider, onText, progress) {
        const gemini = provider === 'gemini';
        let text = '', usage = null, complete = false, cut = false, reasoning = '';
        function collect(value, stream) {
            for (const part of Array.isArray(value) ? value : [value]) {
                if (part?.error) throw new Error('模型未能完成请求，请检查连接与模型设置');
                const candidate = gemini ? part.candidates?.[0] : part.choices?.[0];
                const reason = gemini ? candidate?.finishReason : candidate?.finish_reason;
                if (reason) {
                    complete = true;
                    if (!['stop', 'STOP', 'end_turn'].includes(reason)) cut = true;
                }
                if (gemini && candidate?.content?.parts) {
                    candidate.content.parts = candidate.content.parts.filter(p => !p.thought);
                }
                const prior = text.length;
                const exposed = candidate?.delta?.reasoning_content ?? candidate?.message?.reasoning_content;
                if (!gemini && typeof exposed === 'string') reasoning += exposed;
                text += extractAiResponseText(part, provider, true);
                usage = part.usageMetadata || part.usage || usage;
                if (text.length + reasoning.length > 500000) throw new Error('正文过长，已中止');
                if (text.length > prior) {
                    progress('已收到部分正文');
                    onText?.(text);
                } else if (exposed || gemini && part.candidates?.[0] && !reason) {
                    progress('正在等待正文');
                }
                if (!stream) complete = true;
            }
        }

        const reader = response.body?.getReader();
        if (!reader) throw new Error('未收到正文');
        const decoder = new TextDecoder();
        let buffer = '', mode, ended = false, bytes = 0;
        function event(raw) {
            const data = raw.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
            if (!data) return;
            if (data.trim() === '[DONE]') { complete = ended = true; return; }
            collect(parseAiResponseJson(data), true);
        }
        try {
            while (!ended) {
                const { value, done } = await reader.read();
                bytes += value?.byteLength || 0;
                if (bytes > 16 * 1024 * 1024) throw new Error('响应过大');
                buffer += decoder.decode(value, { stream: !done });
                if (!mode && buffer.trim()) mode = /^[{[]/.test(buffer.trimStart()) ? 'json' : 'sse';
                if (mode === 'json' && value?.length) progress('正在接收完整响应');
                if (mode === 'sse' && /(?:^|\r?\n)data:/.test(buffer)) progress('正在接收流式响应');
                if (mode === 'sse') {
                    const chunks = buffer.split(/\r?\n\r?\n/);
                    buffer = chunks.pop();
                    for (const chunk of chunks) {
                        event(chunk);
                        if (ended) break;
                    }
                }
                if (done) break;
            }
            if (mode === 'json') collect(parseAiResponseJson(buffer), false);
            else if (!ended && buffer.trim()) event(buffer);
        } finally {
            reader.cancel().catch(() => {});
            reader.releaseLock();
        }
        if (!text.trim()) throw new Error('模型没有返回正文');
        if (cut || !complete) throw new Error('输出截断，已保留片段');
        return { text, usage, reasoning };
    }

    async function send(connection, request, options = {}) {
        if (!connection.model || !connection.url || !connection.key) throw new Error('请先在 API 中配置连接与模型');
        if (typeof BLOCKED_API_DOMAINS !== 'undefined' && BLOCKED_API_DOMAINS.some(domain => connection.url.includes(domain))) {
            throw new Error('当前接口不可用');
        }
        const controller = new AbortController();
        const abort = () => controller.abort();
        if (options.signal?.aborted) abort();
        options.signal?.addEventListener('abort', abort, { once: true });
        // Keep explicit connection-test deadlines absolute. A long generation can
        // continue while model data arrives. SSE heartbeat comments don't count.
        const idle = options.idleTimeout ?? 300000;
        let stage = '尚未收到接口响应';
        let timer = setTimeout(abort, options.timeout ?? idle);
        function progress(next) {
            stage = next;
            if (options.timeout != null || controller.signal.aborted) return;
            clearTimeout(timer);
            timer = setTimeout(abort, idle);
        }
        try {
            if (controller.signal.aborted) throw new Error('已停止生成');
            const pending = fetch(request.endpoint, {
                method: 'POST', headers: request.headers, signal: controller.signal,
                body: JSON.stringify(request.requestBody)
            });
            try { options.onSend?.(); } catch { /* A diagnostic cannot cancel a sent request. */ }
            const response = await pending;
            if (!response.ok) throw new Error('模型请求失败（HTTP ' + response.status + '）');
            progress('接口已连接，等待输出');
            const reply = await read(response, connection.provider, options.onText, progress);
            if (controller.signal.aborted) throw new Error();
            return reply;
        } catch (error) {
            if (controller.signal.aborted) {
                if (options.signal?.aborted) throw new Error('已停止生成');
                const reason = options.timeout != null ? '连接测试超时' : '等待模型超时，连续 ' + idle / 1000 + ' 秒无进展';
                throw new Error(reason + '（' + stage + '）');
            }
            if (error.name === 'TypeError') throw new Error('连接中断，请检查网络和接口地址');
            throw error;
        } finally {
            clearTimeout(timer);
            options.signal?.removeEventListener('abort', abort);
        }
    }

    async function models({ url, key, provider }, signal) {
        if (!url || !key) throw new Error('请先为所选连接配置地址和密钥');
        if (typeof BLOCKED_API_DOMAINS !== 'undefined' && BLOCKED_API_DOMAINS.some(domain => url.includes(domain))) {
            throw new Error('当前接口不可用');
        }
        const gemini = provider === 'gemini';
        const endpoint = resolveApiEndpoint(url, provider, 'models', { key: gemini ? getRandomValue(key) : undefined });
        try {
            const response = await fetch(endpoint, {
                signal, redirect: 'error', headers: gemini ? {} : { Authorization: 'Bearer ' + key }
            });
            if (!response.ok) throw new Error('模型列表请求失败（HTTP ' + response.status + '）');
            return await response.json();
        } catch (error) {
            if (signal.aborted) throw new Error('拉取模型超时，可手动填写模型');
            if (error.name === 'TypeError' || error.name === 'SyntaxError') throw new Error('无法读取模型列表，可手动填写模型');
            throw error;
        }
    }

    app.request = { config, prepare, send, models };
})();
