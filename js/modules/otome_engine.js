(function (global) {
    'use strict';

    const MAX_PACKAGE_BYTES = 10 * 1024 * 1024;
    const MAX_NODES = 5000;
    const MAX_TEXT_LENGTH = 20 * 1024;
    const PROJECT_KEYS = new Set([
        'schema', 'metadata', 'assets', 'characters', 'variables', 'flags', 'items',
        'clock', 'routeRules', 'chapters', 'nodes', 'entryNode', 'media', 'settings'
    ]);
    const NODE_KEYS = {
        dialogue: new Set(['id', 'type', 'text', 'speakerId', 'portraitId', 'backgroundId', 'bgmId', 'sfxId', 'voiceId', 'next', 'chapterId', 'effects']),
        choice: new Set(['id', 'type', 'text', 'bgmId', 'sfxId', 'choices', 'chapterId']),
        map: new Set(['id', 'type', 'text', 'bgmId', 'sfxId', 'chapterId', 'locations']),
        route: new Set(['id', 'type', 'text', 'bgmId', 'sfxId', 'chapterId', 'routes']),
        ending: new Set(['id', 'type', 'endingId', 'title', 'text', 'endingType', 'chapterId', 'cgId', 'bgmId', 'sfxId']),
        cg: new Set(['id', 'type', 'cgId', 'text', 'bgmId', 'sfxId', 'voiceId', 'next', 'chapterId']),
        ai: new Set(['id', 'type', 'goal', 'text', 'bgmId', 'sfxId', 'next', 'chapterId', 'maxTurns'])
    };

    function isRecord(value) {
        return value !== null && typeof value === 'object' && !Array.isArray(value);
    }

    function isSafeId(value, max = 64) {
        return typeof value === 'string' && value.length <= max && /^[a-zA-Z0-9_-]+$/.test(value)
            && !['__proto__', 'prototype', 'constructor'].includes(value);
    }

    function checkUnknownKeys(value, allowed, path, errors) {
        for (const key of Object.keys(value)) {
            if (key === '__proto__' || key === 'prototype' || key === 'constructor' || !allowed.has(key)) {
                errors.push(`${path}.${key} 含不支持的字段`);
            }
        }
    }

    function validateCondition(condition, project, errors, path, depth = 0) {
        if (!isRecord(condition) || depth > 16) { errors.push(`${path} 条件格式无效或嵌套过深`); return; }
        const keys = Object.keys(condition);
        if (keys.length !== 1) { errors.push(`${path} 条件只能有一种判断`); return; }
        const [key] = keys;
        if (key === 'all' || key === 'any') {
            const children = condition[key];
            if (!Array.isArray(children) || children.length < 1 || children.length > 32) { errors.push(`${path}.${key} 条件数量无效`); return; }
            children.forEach((child, index) => validateCondition(child, project, errors, `${path}.${key}[${index}]`, depth + 1));
        } else if (key === 'not') {
            validateCondition(condition.not, project, errors, `${path}.not`, depth + 1);
        } else if (key === 'hasFlag') {
            if (!project.flags?.some(flag => flag.id === condition.hasFlag)) errors.push(`${path} 引用了未定义剧情标记`);
        } else if (key === 'hasItem') {
            if (!project.items?.some(item => item.id === condition.hasItem)) errors.push(`${path} 引用了未定义物品`);
        } else if (key === 'compare') {
            const compare = condition.compare;
            if (!isRecord(compare)) { errors.push(`${path}.compare 格式无效`); return; }
            checkUnknownKeys(compare, new Set(['path', 'op', 'value']), `${path}.compare`, errors);
            const variablePath = typeof compare.path === 'string' && /^vars\.[a-zA-Z0-9_-]{1,64}$/.test(compare.path);
            const clockPath = ['clock.day', 'clock.actionPoints', 'clock.period'].includes(compare.path);
            if ((!variablePath || !project.variables?.[compare.path.slice(5)]) && !clockPath) errors.push(`${path}.compare.path 无效`);
            if (!['===', '!==', '>', '>=', '<', '<='].includes(compare.op)) errors.push(`${path}.compare.op 无效`);
            if (!['string', 'number', 'boolean'].includes(typeof compare.value) || (typeof compare.value === 'number' && !Number.isFinite(compare.value))) errors.push(`${path}.compare.value 无效`);
        } else errors.push(`${path} 条件类型不受支持`);
    }

    function validateEffects(effects, project, errors, path) {
        if (!isRecord(effects)) { errors.push(`${path} 状态变化格式无效`); return; }
        checkUnknownKeys(effects, new Set(['variables', 'flagsAdd', 'flagsRemove', 'itemsAdd', 'itemsRemove']), path, errors);
        if (effects.variables !== undefined) {
            if (!isRecord(effects.variables)) errors.push(`${path}.variables 格式无效`);
            else for (const [id, delta] of Object.entries(effects.variables)) {
                if (!project.variables?.[id] || project.variables[id].type !== 'number' || !Number.isFinite(delta)) errors.push(`${path}.variables.${id} 无效`);
            }
        }
        for (const field of ['flagsAdd', 'flagsRemove']) if (effects[field] !== undefined) {
            if (!Array.isArray(effects[field]) || effects[field].length > 100 || effects[field].some(id => !project.flags?.some(flag => flag.id === id))) errors.push(`${path}.${field} 含未定义剧情标记`);
        }
        for (const field of ['itemsAdd', 'itemsRemove']) if (effects[field] !== undefined) {
            if (!Array.isArray(effects[field]) || effects[field].length > 100) { errors.push(`${path}.${field} 格式无效`); continue; }
            effects[field].forEach((entry, index) => {
                if (!isRecord(entry) || Object.keys(entry).some(key => !['id', 'count'].includes(key))
                    || !project.items?.some(item => item.id === entry.id) || !Number.isInteger(entry.count) || entry.count < 1) errors.push(`${path}.${field}[${index}] 无效`);
            });
        }
    }

    function validateProject(project) {
        const errors = [];
        if (!isRecord(project)) return { valid: false, errors: ['剧本包必须是 JSON 对象'] };
        checkUnknownKeys(project, PROJECT_KEYS, '剧本', errors);
        if (project.schema !== 'uvuvn-1') errors.push('剧本版本必须是 uvuvn-1');
        if (!isRecord(project.metadata)) errors.push('缺少作品信息');
        else {
            checkUnknownKeys(project.metadata, new Set(['id', 'version', 'title', 'author', 'tags', 'coverId', 'description']), 'metadata', errors);
            if (!isSafeId(project.metadata.id)) errors.push('作品 ID 格式无效');
            if (typeof project.metadata.title !== 'string' || !project.metadata.title.trim() || project.metadata.title.length > 120) errors.push('作品标题无效');
            if (!Number.isInteger(project.metadata.version) || project.metadata.version < 1) errors.push('作品版本无效');
            if (project.metadata.author !== undefined && (typeof project.metadata.author !== 'string' || project.metadata.author.length > 120)) errors.push('作品作者无效');
            if (project.metadata.description !== undefined && (typeof project.metadata.description !== 'string' || project.metadata.description.length > 4000)) errors.push('作品简介无效');
            if (project.metadata.tags !== undefined && (!Array.isArray(project.metadata.tags) || project.metadata.tags.length > 8 || project.metadata.tags.some(tag => typeof tag !== 'string' || tag.length > 40))) errors.push('作品标签无效');
        }
        if (!Array.isArray(project.nodes) || project.nodes.length === 0 || project.nodes.length > MAX_NODES) {
            errors.push(`节点数量必须在 1 到 ${MAX_NODES} 之间`);
            return { valid: false, errors };
        }
        if (!Array.isArray(project.flags || []) || !isRecord(project.variables || {})) errors.push('变量或剧情标记格式无效');
        if (!Array.isArray(project.items || []) || !Array.isArray(project.routeRules || [])) errors.push('物品或结局规则格式无效');
        if ((project.characters || []).length > 100 || (project.flags || []).length > 500 || (project.items || []).length > 500
            || Object.keys(project.variables || {}).length > 100 || (project.routeRules || []).length > 500) errors.push('作品定义条目超过上限');
        const checkDefinitions = (values, name, allowed) => {
            if (!Array.isArray(values || [])) return;
            values ||= [];
            const seen = new Set();
            values.forEach((item, index) => {
                if (!isRecord(item)) { errors.push(`${name}[${index}] 格式无效`); return; }
                checkUnknownKeys(item, allowed, `${name}[${index}]`, errors);
                if (!isSafeId(item.id) || seen.has(item.id)) errors.push(`${name}[${index}].id 无效或重复`);
                seen.add(item.id);
                if (typeof item.label === 'string' && item.label.length > 120) errors.push(`${name}[${index}] 名称过长`);
            });
        };
        if (isRecord(project.variables || {})) for (const [id, variable] of Object.entries(project.variables || {})) {
                if (!isSafeId(id) || !isRecord(variable)) { errors.push(`变量 ${id} 格式无效`); continue; }
            checkUnknownKeys(variable, new Set(['type', 'initial', 'min', 'max', 'label']), `variables.${id}`, errors);
            if (variable.type !== 'number' || !Number.isFinite(variable.initial) || !Number.isFinite(variable.min) || !Number.isFinite(variable.max)
                || variable.min > variable.max || variable.initial < variable.min || variable.initial > variable.max) errors.push(`变量 ${id} 的初始值或上下限无效`);
        }
        checkDefinitions(project.flags, 'flags', new Set(['id', 'label']));
        checkDefinitions(project.items, 'items', new Set(['id', 'label', 'description', 'maxCount']));
        if (Array.isArray(project.items) && project.items.some(item => !Number.isInteger(item?.maxCount ?? 999) || (item?.maxCount ?? 999) < 1 || (item?.maxCount ?? 999) > 9999)) errors.push('物品数量上限无效');
        checkDefinitions(project.characters, 'characters', new Set(['id', 'name', 'portraitId', 'description']));
        if (Array.isArray(project.characters) && project.characters.some(item => !item || typeof item.name !== 'string' || item.name.length > 120)) errors.push('角色名称无效');
        if (Array.isArray(project.media)) {
            if (project.media.length > 200) errors.push('媒体资源数量超过 200');
            const mediaIds = new Set();
            let embeddedBytes = 0;
            let embeddedAudioBytes = 0;
            const mediaById = new Map();
            project.media.forEach((item, index) => {
                const path = `media[${index}]`;
                if (!isRecord(item)) { errors.push(`${path} 格式无效`); return; }
                checkUnknownKeys(item, new Set(['id', 'kind', 'src', 'dataUrl', 'title']), path, errors);
                if (!isSafeId(item.id) || mediaIds.has(item.id)) errors.push(`${path}.id 无效或重复`);
                mediaIds.add(item.id);
                mediaById.set(item.id, item);
                if (!['image', 'cg', 'portrait', 'background', 'audio', 'bgm', 'sfx', 'voice'].includes(item.kind)) errors.push(`${path}.kind 不受支持`);
                if (item.src !== undefined && (typeof item.src !== 'string' || (!/^assets\/(?!.*\.\.\/)[a-zA-Z0-9_./-]+$/.test(item.src) && !/^https:\/\//i.test(item.src)))) errors.push(`${path}.src 仅支持本地资源或 HTTPS 地址`);
                if (item.dataUrl !== undefined) {
                    if (typeof item.dataUrl !== 'string') errors.push(`${path}.dataUrl 格式无效`);
                    else if (/^data:image\/(?:png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/.test(item.dataUrl)) {
                        embeddedBytes += Math.floor((item.dataUrl.length - item.dataUrl.indexOf(',') - 1) * 3 / 4);
                        if (item.dataUrl.length > 3 * 1024 * 1024) errors.push(`${path}.dataUrl 图片超过 2 MiB`);
                    } else if (/^data:audio\/(?:mpeg|ogg|wav|webm|mp4|aac);base64,[a-zA-Z0-9+/=]+$/.test(item.dataUrl)) {
                        embeddedAudioBytes += Math.floor((item.dataUrl.length - item.dataUrl.indexOf(',') - 1) * 3 / 4);
                        if (item.dataUrl.length > 6 * 1024 * 1024) errors.push(`${path}.dataUrl 音频超过 4 MiB`);
                        if (!['audio', 'bgm', 'sfx', 'voice'].includes(item.kind)) errors.push(`${path}.dataUrl 音频不能标记为图片资源`);
                    } else errors.push(`${path}.dataUrl 媒体格式无效`);
                }
            });
            if (embeddedBytes > 6 * 1024 * 1024) errors.push('作品内嵌图片总量超过 6 MiB');
            if (embeddedAudioBytes > 4 * 1024 * 1024) errors.push('作品内嵌音频总量超过 4 MiB');
            for (const node of project.nodes || []) {
                for (const [field, kinds] of [['bgmId', ['audio', 'bgm']], ['sfxId', ['audio', 'sfx']], ['voiceId', ['audio', 'voice']]]) {
                    if (node?.[field]) {
                        const item = mediaById.get(node[field]);
                        if (!item || !kinds.includes(item.kind)) errors.push(`节点 ${node.id} 的 ${field} 媒体类型不匹配`);
                    }
                }
            }
        } else if (project.media !== undefined) errors.push('media 必须是数组');
        const mediaIds = new Set((Array.isArray(project.media) ? project.media : []).map(item => item?.id).filter(id => typeof id === 'string'));
        if (project.metadata?.coverId && mediaIds.size && !mediaIds.has(project.metadata.coverId)) errors.push('作品封面引用了不存在的媒体资源');
        for (const character of project.characters || []) if (character?.portraitId && mediaIds.size && !mediaIds.has(character.portraitId)) errors.push(`角色 ${character.id} 引用了不存在的立绘资源`);
        for (const node of project.nodes || []) for (const mediaRef of [node?.portraitId, node?.backgroundId, node?.cgId]) {
            if (mediaRef && mediaIds.size && !mediaIds.has(mediaRef)) errors.push(`节点 ${node.id} 引用了不存在的媒体资源`);
        }
        const chapterIds = new Set();
        if (project.chapters !== undefined) {
            if (!Array.isArray(project.chapters) || project.chapters.length > 1000) errors.push('chapters 必须是 1000 项以内的数组');
            else project.chapters.forEach((chapter, index) => {
                if (!isRecord(chapter)) { errors.push(`chapters[${index}] 格式无效`); return; }
                checkUnknownKeys(chapter, new Set(['id', 'title']), `chapters[${index}]`, errors);
                if (!isSafeId(chapter.id) || chapterIds.has(chapter.id) || typeof chapter.title !== 'string' || chapter.title.length > 120) {
                    errors.push(`chapters[${index}] ID 或标题无效`);
                }
                chapterIds.add(chapter.id);
            });
            for (const node of project.nodes || []) if (node?.chapterId && !chapterIds.has(node.chapterId)) errors.push(`节点 ${node.id} 引用了不存在的章节`);
        }
        if (project.clock !== undefined) {
            if (!isRecord(project.clock)) errors.push('clock 格式无效');
            else {
                checkUnknownKeys(project.clock, new Set(['initialDay', 'periods', 'initialActionPoints', 'maxActionPoints']), 'clock', errors);
                if (!Number.isInteger(project.clock.initialDay || 1) || (project.clock.initialDay || 1) < 1
                    || !Array.isArray(project.clock.periods || []) || (project.clock.periods || []).length > 12
                    || !Number.isInteger(project.clock.initialActionPoints ?? 0) || (project.clock.initialActionPoints ?? 0) < 0
                    || !Number.isInteger(project.clock.maxActionPoints ?? 0) || (project.clock.maxActionPoints ?? 0) < 0) errors.push('clock 日期、时段或行动点配置无效');
                if ((project.clock.periods || []).some(period => typeof period !== 'string' || !period.trim() || period.length > 40)) errors.push('clock.periods 含无效时段');
            }
        }
        if (project.settings !== undefined) {
            if (!isRecord(project.settings)) errors.push('settings 格式无效');
            else {
                checkUnknownKeys(project.settings, new Set(['outline', 'aiEnabled', 'aiMode', 'apiPresetId', 'prompts']), 'settings', errors);
                if (typeof project.settings.outline === 'string' && project.settings.outline.length > 12000) errors.push('故事大纲超过 12,000 字符');
                if (project.settings.aiEnabled !== undefined && typeof project.settings.aiEnabled !== 'boolean') errors.push('AI 开关格式无效');
                if (project.settings.aiMode !== undefined && !['offline', 'live'].includes(project.settings.aiMode)) errors.push('AI 模式无效');
                if (project.settings.prompts !== undefined && (!isRecord(project.settings.prompts) || Object.values(project.settings.prompts).some(value => typeof value !== 'string' || value.length > 24000))) errors.push('Prompt 模板格式无效或过长');
            }
        }

        const ids = new Set();
        const nodes = new Map();
        for (const [index, node] of project.nodes.entries()) {
            const path = `nodes[${index}]`;
            if (!isRecord(node)) {
                errors.push(`${path} 必须是对象`);
                continue;
            }
            if (!NODE_KEYS[node.type]) {
                errors.push(`${path}.type 不受支持`);
                continue;
            }
            checkUnknownKeys(node, NODE_KEYS[node.type], path, errors);
            if (!isSafeId(node.id, 80)) errors.push(`${path}.id 格式无效`);
            else if (ids.has(node.id)) errors.push(`节点 ID 重复：${node.id}`);
            else {
                ids.add(node.id);
                nodes.set(node.id, node);
            }
            if (typeof node.text === 'string' && node.text.length > MAX_TEXT_LENGTH) errors.push(`${path}.text 超过 20 KiB`);
            if (node.type === 'dialogue' && typeof node.text !== 'string') errors.push(`${path} 缺少对白文本`);
            if (node.text !== undefined && typeof node.text !== 'string') errors.push(`${path}.text 必须是纯文本`);
            if (node.type === 'dialogue' && node.speakerId && !['旁白', 'narrator'].includes(node.speakerId) && !project.characters?.some(character => character.id === node.speakerId)) errors.push(`${path}.speakerId 引用了未定义角色`);
            if (node.effects) validateEffects(node.effects, project, errors, `${path}.effects`);
            if (node.type === 'choice') {
                if (!Array.isArray(node.choices) || node.choices.length === 0) errors.push(`${path} 至少需要一个选项`);
                else node.choices.forEach((choice, choiceIndex) => {
                    if (!isRecord(choice) || typeof choice.id !== 'string' || typeof choice.text !== 'string' || typeof choice.next !== 'string') {
                        errors.push(`${path}.choices[${choiceIndex}] 字段无效`);
                    } else {
                        checkUnknownKeys(choice, new Set(['id', 'text', 'next', 'condition', 'visibility', 'effects']), `${path}.choices[${choiceIndex}]`, errors);
                        if (!isSafeId(choice.id, 80) || choice.text.length > MAX_TEXT_LENGTH) errors.push(`${path}.choices[${choiceIndex}] ID 或文本无效`);
                        if (choice.visibility !== undefined && !['hidden', 'disabled'].includes(choice.visibility)) errors.push(`${path}.choices[${choiceIndex}].visibility 无效`);
                        if (choice.condition) validateCondition(choice.condition, project, errors, `${path}.choices[${choiceIndex}].condition`);
                        if (choice.effects) validateEffects(choice.effects, project, errors, `${path}.choices[${choiceIndex}].effects`);
                    }
                    if (isRecord(choice) && ('script' in choice || 'html' in choice || 'javascript' in choice)) errors.push(`${path}.choices[${choiceIndex}] 含可执行内容`);
                });
            }
            if (node.type === 'map' && (!Array.isArray(node.locations) || !node.locations.length)) errors.push(`${path} 至少需要一个地点`);
            if (node.type === 'route' && (!Array.isArray(node.routes) || !node.routes.length)) errors.push(`${path} 至少需要一条路线`);
            if (node.type === 'map' && Array.isArray(node.locations)) node.locations.forEach((location, locationIndex) => {
                const locationPath = `${path}.locations[${locationIndex}]`;
                if (!isRecord(location)) { errors.push(`${locationPath} 格式无效`); return; }
                checkUnknownKeys(location, new Set(['id', 'title', 'description', 'next', 'apCost', 'once', 'condition', 'effects']), locationPath, errors);
                if (typeof location.id !== 'string' || typeof location.title !== 'string' || typeof location.next !== 'string'
                    || !Number.isInteger(location.apCost ?? 1) || (location.apCost ?? 1) < 0 || (location.apCost ?? 1) > 12
                    || (location.once !== undefined && typeof location.once !== 'boolean')) errors.push(`${locationPath} 字段无效`);
                if (location.condition) validateCondition(location.condition, project, errors, `${locationPath}.condition`);
                if (location.effects) validateEffects(location.effects, project, errors, `${locationPath}.effects`);
            });
            if (node.type === 'route' && Array.isArray(node.routes)) node.routes.forEach((route, routeIndex) => {
                const routePath = `${path}.routes[${routeIndex}]`;
                if (!isRecord(route)) { errors.push(`${routePath} 格式无效`); return; }
                checkUnknownKeys(route, new Set(['id', 'next', 'condition']), routePath, errors);
                if (typeof route.id !== 'string' || typeof route.next !== 'string') errors.push(`${routePath} 字段无效`);
                if (route.condition) validateCondition(route.condition, project, errors, `${routePath}.condition`);
            });
            if (node.type === 'ai' && (typeof node.goal !== 'string' || node.goal.length > 4000 || !Number.isInteger(node.maxTurns ?? 3) || (node.maxTurns ?? 3) < 1 || (node.maxTurns ?? 3) > 20)) errors.push(`${path} AI 节点设置无效`);
        }
        if (typeof project.entryNode !== 'string' || !ids.has(project.entryNode)) errors.push('入口节点不存在');

        const edges = new Map();
        for (const [id, node] of nodes) {
            const targets = [];
            if (node.next) targets.push(node.next);
            if (node.type === 'choice') (node.choices || []).forEach(choice => choice?.next && targets.push(choice.next));
            if (node.type === 'map') (node.locations || []).forEach(location => location?.next && targets.push(location.next));
            if (node.type === 'route') (node.routes || []).forEach(route => route?.next && targets.push(route.next));
            for (const target of targets) if (!ids.has(target)) errors.push(`节点 ${id} 的跳转目标 ${target} 不存在`);
            edges.set(id, targets.filter(target => ids.has(target)));
        }
        const routeIds = new Set();
        const priorities = new Set();
        for (const rule of project.routeRules || []) {
            if (!isRecord(rule)) { errors.push('结局规则格式无效'); continue; }
            checkUnknownKeys(rule, new Set(['id', 'priority', 'when', 'target']), 'routeRules[]', errors);
            if (typeof rule.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(rule.id) || !Number.isFinite(rule.priority) || !nodes.has(rule.target) || !rule.when) errors.push('结局规则字段或目标无效');
            if (routeIds.has(rule.id) || priorities.has(rule.priority)) errors.push('结局规则 ID 或优先级重复');
            routeIds.add(rule.id);
            priorities.add(rule.priority);
            if (rule.when) validateCondition(rule.when, project, errors, `routeRules.${rule.id}.when`);
        }
        if (nodes.has(project.entryNode)) {
            const reachable = new Set([project.entryNode]);
            const queue = [project.entryNode];
            for (const rule of project.routeRules || []) {
                if (nodes.has(rule?.target) && !reachable.has(rule.target)) edges.get(rule.target);
            }
            while (queue.length) {
                const current = queue.shift();
                const outgoing = [...(edges.get(current) || []), ...(project.routeRules || []).filter(rule => rule?.target).map(rule => rule.target)];
                for (const target of outgoing) if (!reachable.has(target)) {
                    reachable.add(target);
                    queue.push(target);
                }
            }
            for (const id of ids) if (!reachable.has(id)) errors.push(`节点 ${id} 无法从入口到达`);
            for (const [id, node] of nodes) if (node.type !== 'ending' && !(edges.get(id) || []).length && node.type !== 'route') errors.push(`节点 ${id} 没有后续出口`);
        }
        try {
            const serialized = JSON.stringify(project);
            const serializedBytes = typeof Buffer !== 'undefined'
                ? Buffer.byteLength(serialized, 'utf8')
                : new TextEncoder().encode(serialized).length;
            if (serializedBytes > MAX_PACKAGE_BYTES) errors.push('作品 JSON 包超过 10 MiB，请压缩或移除部分媒体资源');
        } catch (_) { errors.push('作品内容无法转换为有效 JSON'); }
        return { valid: errors.length === 0, errors };
    }

    function parsePackage(text, options = {}) {
        if (typeof text !== 'string') throw new TypeError('剧本包内容必须是文本');
        const maxBytes = Math.min(Number(options.maxBytes) || MAX_PACKAGE_BYTES, MAX_PACKAGE_BYTES);
        const bytes = typeof Buffer !== 'undefined' ? Buffer.byteLength(text, 'utf8') : new TextEncoder().encode(text).length;
        if (bytes > maxBytes) throw new Error(`剧本包超过 ${maxBytes} 字节限制`);
        let value;
        try { value = JSON.parse(text); } catch (_) { throw new Error('剧本包 JSON 格式无效'); }
        const result = validateProject(value);
        if (!result.valid) throw new Error(result.errors.join('；'));
        return value;
    }

    function applyWorkshopProposal(project, stage, data) {
        if (!isRecord(data)) throw new Error('AI 提案必须是 JSON 对象');
        const fields = {
            setting: ['characters', 'variables', 'flags', 'routeRules'],
            skeleton: ['entryNode', 'chapters', 'nodes'],
            expansion: ['anchorNodeId', 'nodes'],
            endings: ['routeRules', 'endings']
        }[stage];
        if (!fields || Object.keys(data).some(key => !fields.includes(key))) throw new Error('AI 提案包含当前步骤不支持的字段');
        const candidate = structuredClone(project);
        delete candidate._proposal;
        if (stage === 'setting') {
            for (const key of fields) if (data[key] !== undefined) candidate[key] = structuredClone(data[key]);
        } else if (stage === 'skeleton') {
            if (!Array.isArray(data.nodes) || !data.nodes.length || typeof data.entryNode !== 'string') throw new Error('分线骨架缺少入口或节点');
            candidate.entryNode = data.entryNode;
            candidate.chapters = data.chapters || [];
            candidate.nodes = structuredClone(data.nodes);
        } else if (stage === 'expansion') {
            if (!Array.isArray(data.nodes) || data.nodes.length < 5 || data.nodes.length > 8) throw new Error('分章扩写提案应包含 5 到 8 个节点');
            const anchor = candidate.nodes.find(node => node.id === data.anchorNodeId);
            if (!anchor || !['dialogue', 'cg', 'ai'].includes(anchor.type) || typeof anchor.next !== 'string') throw new Error('扩写接入点必须是已有且含后续节点的对白、CG 或 AI 节点');
            const ids = new Set(candidate.nodes.map(node => node.id));
            for (const node of data.nodes) {
                if (!isRecord(node) || !isSafeId(node.id, 80) || ids.has(node.id)) throw new Error('扩写节点 ID 无效或与已有节点重复');
                ids.add(node.id);
            }
            for (let index = 0; index < data.nodes.length - 1; index++) {
                if (data.nodes[index].next !== data.nodes[index + 1].id) throw new Error('扩写节点必须按顺序连接，避免剧情断路');
            }
            if (data.nodes[data.nodes.length - 1].next !== anchor.next) throw new Error('扩写最后一个节点必须连接回原剧情出口');
            anchor.next = data.nodes[0].id;
            candidate.nodes.push(...structuredClone(data.nodes));
        } else if (stage === 'endings') {
            if (data.endings !== undefined) {
                if (!Array.isArray(data.endings) || data.endings.length > 100) throw new Error('结局节点列表格式无效');
                candidate.nodes.push(...structuredClone(data.endings));
            }
            if (data.routeRules !== undefined) {
                if (!Array.isArray(data.routeRules)) throw new Error('结局规则列表格式无效');
                const updatedIds = new Set(data.routeRules.map(rule => rule?.id).filter(id => typeof id === 'string'));
                candidate.routeRules = [
                    ...candidate.routeRules.filter(rule => !updatedIds.has(rule.id)),
                    ...structuredClone(data.routeRules)
                ];
            }
        }
        const validation = validateProject(candidate);
        if (!validation.valid) throw new Error(`候选未通过剧本校验：${validation.errors[0] || '结构无效'}`);
        return candidate;
    }

    function createState(project, runId = `run-${Date.now()}`) {
        const vars = {};
        for (const [key, definition] of Object.entries(project.variables || {})) vars[key] = definition.initial ?? 0;
        return {
            schemaVersion: 1,
            projectId: project.metadata.id,
            projectVersion: project.metadata.version,
            runId,
            nodeId: project.entryNode,
            vars,
            flags: [],
            inventory: [],
            clock: {
                day: project.clock?.initialDay || 1,
                period: project.clock?.periods?.[0] || 'morning',
                actionPoints: project.clock?.initialActionPoints ?? 0
            },
            routeId: 'common',
            readNodeIds: [],
            visitedLocations: [],
            mapReturnNode: null,
            runtimeNodes: [],
            history: [],
            undoStack: [],
            redoStack: []
        };
    }

    function validateState(state, project) {
        const errors = [];
        if (!isRecord(state) || state.schemaVersion !== 1 || state.projectId !== project?.metadata?.id
            || state.projectVersion !== project?.metadata?.version || typeof state.runId !== 'string' || state.runId.length > 80
            || !/^[a-zA-Z0-9_-]+$/.test(state.runId)) return { valid: false, errors: ['存档版本或作品身份不匹配'] };
        const nodeIds = new Set([...(project.nodes || []).map(node => node.id), ...(Array.isArray(state.runtimeNodes) ? state.runtimeNodes.map(node => node?.id) : [])]);
        if (typeof state.nodeId !== 'string' || !nodeIds.has(state.nodeId)) errors.push('存档当前剧情节点不存在');
        if (!isRecord(state.vars)) errors.push('存档变量格式无效');
        else {
            for (const [id, value] of Object.entries(state.vars)) {
                const definition = project.variables?.[id];
                if (!definition || !Number.isFinite(value) || value < definition.min || value > definition.max) errors.push(`存档变量 ${id} 超出作品定义`);
            }
            for (const id of Object.keys(project.variables || {})) if (!Number.isFinite(state.vars[id])) errors.push(`存档缺少变量 ${id}`);
        }
        const flagIds = new Set((project.flags || []).map(flag => flag.id));
        if (!Array.isArray(state.flags) || state.flags.length > 500 || new Set(state.flags).size !== state.flags.length
            || state.flags.some(id => !flagIds.has(id))) errors.push('存档剧情标记无效');
        const itemDefinitions = new Map((project.items || []).map(item => [item.id, item]));
        if (!Array.isArray(state.inventory) || state.inventory.length > 500) errors.push('存档背包格式无效');
        else {
            const inventoryIds = new Set();
            for (const item of state.inventory) {
                const definition = itemDefinitions.get(item?.itemId);
                if (!definition || inventoryIds.has(item.itemId) || !Number.isInteger(item.count) || item.count < 1
                    || item.count > (definition.maxCount || 999)) errors.push('存档背包物品无效');
                inventoryIds.add(item?.itemId);
            }
        }
        if (!isRecord(state.clock) || !Number.isInteger(state.clock.day) || state.clock.day < 1
            || typeof state.clock.period !== 'string' || state.clock.period.length > 40
            || !Number.isInteger(state.clock.actionPoints) || state.clock.actionPoints < 0
            || state.clock.actionPoints > (project.clock?.maxActionPoints ?? 100)) errors.push('存档日期、时段或行动点无效');
        if (!Array.isArray(state.readNodeIds) || state.readNodeIds.length > MAX_NODES
            || state.readNodeIds.some(id => !nodeIds.has(id))) errors.push('存档已读节点记录无效');
        if (!Array.isArray(state.history) || state.history.length > 1000 || state.history.some(item => !isRecord(item)
            || typeof item.nodeId !== 'string' || !nodeIds.has(item.nodeId) || typeof item.text !== 'string' || item.text.length > MAX_TEXT_LENGTH)) {
            errors.push('存档剧情历史无效');
        }
        if (!Array.isArray(state.visitedLocations || []) || state.visitedLocations.length > 500
            || (state.visitedLocations || []).some(id => typeof id !== 'string' || id.length > 80)) errors.push('存档地图记录无效');
        if (!Array.isArray(state.runtimeNodes || []) || (state.runtimeNodes || []).length > 200
            || (state.runtimeNodes || []).some(node => !isRecord(node) || !isSafeId(node.id, 80)
                || !['dialogue', 'choice', 'ai'].includes(node.type)
                || (node.type === 'ai'
                    ? typeof node.goal !== 'string' || node.goal.length > 4000 || typeof node.next !== 'string' || !nodeIds.has(node.next)
                        || !Number.isInteger(node.turn) || node.turn < 1 || node.turn > 20
                        || !Number.isInteger(node.maxTurns) || node.maxTurns < node.turn || node.maxTurns > 20
                    : typeof node.text !== 'string' || node.text.length > MAX_TEXT_LENGTH))) {
            errors.push('存档动态剧情节点无效');
        }
        for (const stackName of ['undoStack', 'redoStack']) {
            const stack = state[stackName] || [];
            if (!Array.isArray(stack) || stack.length > 200 || stack.some(snapshot => !isRecord(snapshot)
                || snapshot.projectId !== state.projectId || !nodeIds.has(snapshot.nodeId) || !isRecord(snapshot.vars)
                || !Array.isArray(snapshot.flags) || !Array.isArray(snapshot.inventory) || !Array.isArray(snapshot.history))) {
                errors.push(`存档${stackName === 'undoStack' ? '回退' : '重做'}快照无效`);
            }
        }
        return { valid: errors.length === 0, errors };
    }

    function snapshot(state) {
        const copy = structuredClone(state);
        delete copy.undoStack;
        delete copy.redoStack;
        delete copy.runtimeNodes;
        return copy;
    }

    function applyEffects(state, effects = {}, project) {
        const next = snapshot(state);
        next.runtimeNodes = structuredClone(state.runtimeNodes || []);
        const variableDefinitions = project.variables || {};
        for (const [key, delta] of Object.entries(effects.variables || {})) {
            const definition = variableDefinitions[key];
            if (!definition || definition.type !== 'number' || !Number.isFinite(delta)) throw new Error(`变量补丁无效：${key}`);
            const value = (next.vars[key] ?? definition.initial ?? 0) + delta;
            if (value < definition.min || value > definition.max) throw new Error(`变量 ${key} 超出范围`);
            next.vars[key] = value;
        }
        const flagIds = new Set((project.flags || []).map(flag => flag.id));
        for (const id of effects.flagsAdd || []) {
            if (!flagIds.has(id)) throw new Error(`剧情标记未定义：${id}`);
            if (!next.flags.includes(id)) next.flags.push(id);
        }
        for (const id of effects.flagsRemove || []) {
            if (!flagIds.has(id)) throw new Error(`剧情标记未定义：${id}`);
            next.flags = next.flags.filter(item => item !== id);
        }
        const itemDefinitions = new Map((project.items || []).map(item => [item.id, item]));
        for (const entry of effects.itemsAdd || []) {
            const definition = itemDefinitions.get(entry?.id);
            const count = Number(entry?.count);
            if (!definition || !Number.isInteger(count) || count < 1) throw new Error(`物品补丁无效：${entry?.id}`);
            const existing = next.inventory.find(item => item.itemId === entry.id);
            const updatedCount = (existing?.count || 0) + count;
            if (updatedCount > (definition.maxCount || 999)) throw new Error(`物品 ${entry.id} 数量超出上限`);
            if (existing) existing.count = updatedCount;
            else next.inventory.push({ itemId: entry.id, count });
        }
        for (const entry of effects.itemsRemove || []) {
            const existing = next.inventory.find(item => item.itemId === entry?.id);
            const count = Number(entry?.count);
            if (!itemDefinitions.has(entry?.id) || !Number.isInteger(count) || count < 1 || !existing || existing.count < count) throw new Error(`背包物品不足：${entry?.id}`);
            existing.count -= count;
            if (!existing.count) next.inventory = next.inventory.filter(item => item.itemId !== entry.id);
        }
        return next;
    }

    function conditionMatches(condition, state) {
        if (!condition || typeof condition !== 'object') return false;
        if (Array.isArray(condition.all)) return condition.all.every(item => conditionMatches(item, state));
        if (Array.isArray(condition.any)) return condition.any.some(item => conditionMatches(item, state));
        if (condition.not) return !conditionMatches(condition.not, state);
        if (typeof condition.hasFlag === 'string') return state.flags.includes(condition.hasFlag);
        if (typeof condition.hasItem === 'string') return state.inventory.some(item => item.itemId === condition.hasItem && item.count > 0);
        if (isRecord(condition.compare)) {
            const { path, op, value } = condition.compare;
            const [root, key] = String(path || '').split('.');
            const current = root === 'vars' ? state.vars?.[key] : root === 'clock' ? state.clock?.[key] : undefined;
            if (current === undefined || !['===', '!==', '>', '>=', '<', '<='].includes(op)) return false;
            return ({ '===': current === value, '!==': current !== value, '>': current > value,
                '>=': current >= value, '<': current < value, '<=': current <= value })[op];
        }
        return false;
    }

    function evaluateRouteRules(state, project) {
        const matches = (project.routeRules || []).filter(rule => conditionMatches(rule.when, state));
        if (!matches.length) return null;
        matches.sort((a, b) => b.priority - a.priority);
        if (matches.length > 1 && matches[0].priority === matches[1].priority) throw new Error('多个结局规则以相同优先级命中');
        return matches[0];
    }

    function commitAction(state, action, project) {
        if (![...project.nodes, ...(state.runtimeNodes || [])].some(node => node.id === action.nextNodeId)) throw new Error('剧情跳转目标不存在');
        const next = applyEffects(state, action.effects, project);
        next.undoStack = [...(state.undoStack || []), snapshot(state)].slice(-200);
        next.redoStack = [];
        next.readNodeIds = [...new Set([...state.readNodeIds, state.nodeId])];
        next.nodeId = action.nextNodeId;
        next.history.push({
            nodeId: action.nextNodeId,
            fromNodeId: state.nodeId,
            choiceId: action.choiceId || null,
            text: String(action.text || '').slice(0, MAX_TEXT_LENGTH),
            effects: structuredClone(action.effects || {}),
            readAt: Number(action.readAt) || Date.now()
        });
        const route = evaluateRouteRules(next, project);
        if (route) {
            next.routeId = route.id;
            next.nodeId = route.target;
        }
        return next;
    }

    function visitLocation(state, mapNodeId, locationId, project) {
        const mapNode = project.nodes.find(node => node.id === mapNodeId && node.type === 'map');
        const location = mapNode?.locations?.find(item => item.id === locationId);
        if (!location || !project.nodes.some(node => node.id === location.next)) throw new Error('地图地点或剧情出口无效');
        if (location.condition && !conditionMatches(location.condition, state)) throw new Error('当前条件还不能前往这个地点');
        const cost = Number(location.apCost ?? 1);
        if (!Number.isInteger(cost) || cost < 0 || state.clock.actionPoints < cost) throw new Error('行动点不足');
        if (location.once && state.visitedLocations?.includes(location.id)) throw new Error('这个地点本日已经探索过');

        const next = applyEffects(state, location.effects || {}, project);
        next.undoStack = [...(state.undoStack || []), snapshot(state)].slice(-200);
        next.redoStack = [];
        next.readNodeIds = [...new Set([...state.readNodeIds, state.nodeId])];
        next.visitedLocations = [...new Set([...(state.visitedLocations || []), location.id])];
        next.clock.actionPoints -= cost;
        const periods = project.clock?.periods || [];
        if (periods.length) {
            const periodIndex = periods.indexOf(next.clock.period);
            if (periodIndex >= 0 && periodIndex < periods.length - 1) next.clock.period = periods[periodIndex + 1];
            else {
                next.clock.day += 1;
                next.clock.period = periods[0];
                next.clock.actionPoints = project.clock.initialActionPoints ?? next.clock.actionPoints;
                next.visitedLocations = [];
            }
        }
        next.nodeId = location.next;
        next.history.push({ nodeId: location.next, fromNodeId: state.nodeId, choiceId: null,
            text: String(location.title || location.id), effects: structuredClone(location.effects || {}), readAt: Date.now(), locationId });
        const route = evaluateRouteRules(next, project);
        if (route) { next.routeId = route.id; next.nodeId = route.target; }
        return next;
    }

    function rollback(state) {
        if (!state.undoStack?.length) return state;
        const undoStack = state.undoStack.slice(0, -1);
        const prior = state.undoStack[state.undoStack.length - 1];
        const restored = { ...structuredClone(prior), runtimeNodes: structuredClone(state.runtimeNodes || []), undoStack,
            redoStack: [...(state.redoStack || []), snapshot(state)].slice(-200) };
        restored.readNodeIds = [...new Set([...(restored.readNodeIds || []), ...(state.readNodeIds || [])])];
        return restored;
    }

    function canUndo(state) { return Boolean(state.undoStack?.length); }
    function canRedo(state) { return Boolean(state.redoStack?.length); }

    function redo(state) {
        if (!canRedo(state)) return state;
        const redoStack = state.redoStack.slice(0, -1);
        const future = state.redoStack[state.redoStack.length - 1];
        return { ...structuredClone(future), runtimeNodes: structuredClone(state.runtimeNodes || []), undoStack: [...(state.undoStack || []), snapshot(state)].slice(-200), redoStack };
    }

    function migrateLegacySave(row, runId) {
        const nodeMap = { start: 'start', meet: 'meet', choice: 'choice', book: 'book', station: 'station', good: 'good', end: 'end' };
        if (!row || row.projectId !== 'demo-rain' || !row.state || !nodeMap[row.state.node] || !Array.isArray(row.state.history)) return null;
        const migratedRunId = runId || `legacy-${Date.now()}`;
        const state = {
            schemaVersion: 1, projectId: 'demo-rain', projectVersion: 1, runId: migratedRunId,
            nodeId: nodeMap[row.state.node], vars: { affection_shenyan: Number(row.state.affection) || 0, trust: 0 },
            flags: [], inventory: [], clock: { day: 1, period: 'evening', actionPoints: 2 }, routeId: 'common',
            visitedLocations: [], mapReturnNode: null, runtimeNodes: [],
            readNodeIds: [...new Set(row.state.history.map(entry => nodeMap[entry?.node]).filter(Boolean))],
            history: row.state.history.map(entry => ({ nodeId: nodeMap[entry.node], fromNodeId: null, choiceId: null, text: '', effects: {}, readAt: row.savedAt || 0 })),
            undoStack: [], redoStack: []
        };
        return { projectId: row.projectId, runId: migratedRunId, slotId: row.slot === 'auto' ? 'auto' : `manual-${row.slot}`, state, savedAt: row.savedAt, migratedFrom: row.id };
    }

    const api = { MAX_PACKAGE_BYTES, validateProject, validateState, parsePackage, applyWorkshopProposal, createState, applyEffects,
        conditionMatches, evaluateRouteRules, commitAction, visitLocation, rollback, redo, canUndo, canRedo, migrateLegacySave };
    global.UvUOtomeEngine = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
