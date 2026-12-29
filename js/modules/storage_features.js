// Additive backup UX. The existing transaction owns all persistent changes.
function storagePortableMusicSettings(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('音乐设置格式无效');
    const endpoint = typeof raw.endpoint === 'string' ? raw.endpoint : '';
    if (endpoint) { const value = new URL(endpoint); if ((value.protocol !== 'https:' && !(value.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(value.hostname))) || value.username || value.password || value.search || value.hash) throw new Error('音乐服务地址无效'); }
    const publicSources = Array.isArray(raw.publicSources) && raw.publicSources.includes('gd-netease') ? ['gd-netease'] : [];
    return { endpoint, providers: ['netease', 'qq'].filter(p => !Array.isArray(raw.providers) || raw.providers.includes(p)), publicSources, remember: false,
        ...(publicSources.length && raw.playbackSource === 'public' ? {playbackSource:'public'} : {}) };
}
function storageApplyExportOptions(modules, options = {}) {
    const result = { ...modules };
    if (result.musicSettings !== undefined) result.musicSettings = storagePortableMusicSettings(result.musicSettings);
    if (result.musicLibrary !== undefined) result.musicLibrary = window.UvUMusic.normalizeLibrary(result.musicLibrary);
    if (window.UvUMusicChat) {
        const cleanMessages = history => {
            if (!Array.isArray(history)) return history;
            let changed = false;
            const clean = history.map(message => {
                if (message.type === 'music') { changed = true; return { ...message, music: window.UvUMusicChat.portablePayload(message.music) }; }
                if (message.forwardedChat) { const records = cleanMessages(message.forwardedChat.records); if (records !== message.forwardedChat.records) { changed = true; return { ...message, forwardedChat: { ...message.forwardedChat, records } }; } }
                return message;
            });
            return changed ? clean : history;
        };
        for (const key of ['characters', 'groups']) if (Array.isArray(result[key])) result[key] = result[key].map(chat => {
            const history = cleanMessages(chat.history);
            const archives = chat.archives?.map(archive => { const history = cleanMessages(archive.data?.history); return history !== archive.data?.history ? { ...archive, data: { ...archive.data, history } } : archive; });
            if (history === chat.history && (!archives || archives.every((item, i) => item === chat.archives[i]))) return chat;
            return { ...chat, history, ...(archives ? { archives } : {}) };
        });
    }
    if (options.includeCredentials === false) {
        result._uvuBackup = { version: 1, credentialsOmitted: true };
        const redact = value => {
            if (!value || typeof value !== 'object') return value;
            if (Array.isArray(value)) return value.map(redact);
            return Object.fromEntries(Object.entries(value).map(([key, field]) =>
                [key, /^(key|apiKey|api_key|token|accessToken|refreshToken|password|authorization|gptApiKey|novelaiApiKey|rerankKey|rewriteKey)$/i.test(key) ? '' : redact(field)]));
        };
        for (const key of ['apiSettings', 'memoryApiSettings', 'vectorMemoryApiSettings', 'apiPresets', 'minimaxTtsSettings', 'environmentSettings', 'workshopSettings', 'workshopLlmPresets']) {
            if (result[key] !== undefined) result[key] = redact(result[key]);
        }
    }
    if (options.includeVectorIndex === false) {
        const omit = item => { const { memoryVectorIndex, ...rest } = item; return rest; };
        for (const key of ['characters', 'groups']) if (Array.isArray(result[key])) result[key] = result[key].map(chat => ({
            ...omit(chat), ...(chat.archives ? { archives: chat.archives.map(archive => ({ ...archive, data: omit(archive.data || {}) })) } : {})
        }));
    }
    return result;
}

function storageResolveImportOptions(modules, options = {}) {
    if (!modules?._uvuBackup?.credentialsOmitted || options.credentialMode === 'clear') return modules;
    const sensitive = /^(key|apiKey|api_key|token|accessToken|refreshToken|password|authorization|gptApiKey|novelaiApiKey|rerankKey|rewriteKey)$/i;
    const merge = (value, local) => {
        if (!value || typeof value !== 'object') return value;
        if (Array.isArray(value)) return value.map(item => {
            // Credentials in presets may only follow a stable identity, never an array position.
            const match = item?.id ? (Array.isArray(local) ? local.find(old => old?.id === item.id) : null) : null;
            return merge(item, match);
        });
        const endpointKeys = ['url', 'apiUrl', 'baseUrl', 'endpoint', 'provider'];
        const same = local && endpointKeys.every(key => value[key] === local[key]);
        const credentialDestinationMatches = key => {
            if (!same) return false;
            if (/^(gpt|novelai)ApiKey$/.test(key)) {
                const endpoint = key.replace('Key', 'Url');
                return typeof value[endpoint] === 'string' && Boolean(value[endpoint]) && value[endpoint] === local[endpoint];
            }
            if (key === 'rerankKey' || key === 'rewriteKey') {
                const field = key === 'rewriteKey' ? 'rewriteUrl' : 'rerankUrl';
                const endpoint = value[field] || (key === 'rerankKey' ? value.url : ''), previous = local[field] || (key === 'rerankKey' ? local.url : '');
                return typeof endpoint === 'string' && Boolean(endpoint) && endpoint === previous;
            }
            return true;
        };
        return Object.fromEntries(Object.entries(value).map(([key, field]) => [key,
            sensitive.test(key) && field === '' ? (credentialDestinationMatches(key) && typeof local[key] === 'string' ? local[key] : '')
                : merge(field, same ? local[key] : undefined)]));
    };
    const result = { ...modules };
    for (const key of ['apiSettings', 'memoryApiSettings', 'vectorMemoryApiSettings', 'apiPresets', 'minimaxTtsSettings', 'environmentSettings', 'workshopSettings', 'workshopLlmPresets']) {
        if (result[key] !== undefined) result[key] = merge(result[key], db[key]);
    }
    return result;
}

function storageDescribeImport(selection, modules, metadata) {
    const lines = ['仅处理本次勾选的分类；未勾选的聊天、人设、提示词和设置保留。'];
    const labels = { contacts: '角色资料', chats: '聊天与存档', worldbooks: '世界书', personas: '用户设定', wallpapers: '外观与表情', fonts: '字体', settings: '基础设置', other: '相册／工坊／阅读／影院数据', otome: '文游作品与存档', offline: '线下剧情与预设' };
    if (metadata) {
        const date = metadata.timestamp ? new Date(metadata.timestamp) : null;
        const validDate = date && Number.isFinite(date.getTime());
        const size = Number.isFinite(metadata.fileSize) ? `${(metadata.fileSize / 1024 / 1024).toFixed(2)} MB` : '未知';
        lines.push(`备份文件：${metadata.fileName || '未命名'}，${size}${validDate ? `，生成于 ${date.toLocaleString()}` : ''}${metadata.appVersion ? `，应用版本 ${metadata.appVersion}` : ''}。`);
        const categories = metadata.backupManifest?.categories;
        if (Array.isArray(categories)) {
            const available = new Set(categories);
            const present = Object.keys(labels).filter(key => available.has(key)).map(key => labels[key]);
            const selected = Object.keys(labels).filter(key => selection[key]);
            const missing = selected.filter(key => !available.has(key)).map(key => labels[key]);
            const ignored = Object.keys(labels).filter(key => available.has(key) && !selection[key]).map(key => labels[key]);
            lines.push(`文件包含：${present.length ? present.join('、') : '未记录分类'}。`);
            if (missing.length) lines.push(`文件未包含所勾选分类：${missing.join('、')}。`);
            if (ignored.length) lines.push(`文件中这些分类本次不会导入：${ignored.join('、')}。`);
        } else lines.push('此备份没有分类清单，无法预先确认文件包含哪些分类。');
        if (metadata.integrity?.status === 'verified') lines.push(`完整性校验通过，覆盖本次读取的 ${metadata.integrity.verified} 个数据模块。`);
        else lines.push('此备份没有完整性校验清单，仍会进行数据格式检查。');
        if (metadata.backupManifest?.includeCredentials === false || modules._uvuBackup?.credentialsOmitted)
            lines.push('备份已移除 API 凭据。');
        else if (metadata.backupManifest?.includeCredentials === true)
            lines.push('备份可能包含 API 凭据，请勿公开分享。');
    }
    if (modules._uvuBackup?.credentialsOmitted) lines.push('这是脱敏备份。空白凭据将按下方导入选项保留本机相同接口的密钥，或明确清空；不同地址不会沿用旧密钥。');
    if (selection.contacts || selection.chats) {
        for (const [key, name] of [['characters', '角色'], ['groups', '群聊']]) {
            const source = modules[key]; if (!Array.isArray(source)) continue;
            const ids = new Set((db[key] || []).map(item => item.id));
            if (selection.chats && !selection.replaceAll && typeof storageLegacyConflict === 'function') {
                const separate = source.filter(chat => storageNeedsStoryArchive(db[key]?.find(item => item.id === chat.id), chat));
                if (separate.length) lines.push(name + '：' + separate.length + ' 项旧版纯聊天与本机记录不一致。' +
                    (selection.continueLegacyStory ? '覆盖当前聊天并沿用原有日记和状态栏。' : '在新存档中打开，原聊天、日记和状态栏保留在原档。'));
                const conflicts = source.filter(item => storageLegacyConflict(item, selection));
                if (conflicts.length) {
                    const count = conflicts.reduce((n, item) => n + storageLegacyConflict(item, selection), 0);
                    lines.push(name + '：' + conflicts.length + ' 项旧备份顶层为空，活动档含聊天或通话共 ' + count +
                        ' 条。' + (selection.useLegacyEmpty ? '按顶层空列表清空活动档聊天与通话。' :
                            selection.useLegacyArchive ? '用备份存档恢复同 ID 聊天。' : '保留已有联系人的本机聊天，新联系人采用档内记录。'));
                }
            }
            const added = selection.contacts ? source.filter(item => !ids.has(item.id)).length : 0;
            const existing = source.filter(item => ids.has(item.id)).length;
            const skipped = selection.contacts ? 0 : source.length - existing;
            lines.push(`${name}：新增 ${added}，更新 ${existing}${skipped ? `，忽略未创建联系人 ${skipped}` : ''}；` +
                `${selection.contacts ? '角色设定' : '保留本地角色设定'}；${selection.chats ? '合并同ID聊天与存档' : '保留本地聊天与存档'}。`);
        }
    }
    for (const [key, name] of [['worldbooks', '世界书'], ['wallpapers', '壁纸与外观'], ['personas', '用户设定'], ['fonts', '字体'], ['settings', '基础设置'], ['other', '相册／工坊／阅读／影院数据']]) {
        if (!selection[key]) continue;
        lines.push(name + (key === 'worldbooks' ? `：整表替换 ${modules.worldBooks?.length || 0} 项（文件缺少此表则保留）。`
            : key === 'wallpapers' ? `：恢复文件中提供的外观；表情整表替换 ${modules.myStickers?.length || 0} 项。`
            : key === 'other' ? '：恢复提供的缓存快照；未选择的类别保留。' : '：恢复文件中提供的字段；缺少的字段保留。'));
    }
    if (selection.worldbooks && Array.isArray(modules.worldBookBindingPresets)) {
        lines.push('世界书预设：替换为备份中的 ' + modules.worldBookBindingPresets.length + ' 个预设。');
    }
    const otomeTables = modules.mediaCache?.tables;
    if (otomeTables?.offlineStories && (selection.offline ?? selection.replaceAll)) {
        lines.push('替换本地线下剧情与预设，导入 ' + otomeTables.offlineStories.length + ' 个剧情存档。');
    }
    if (otomeTables && (selection.otome ?? selection.other)) {
        const labels = { otomeProjects: '作品', otomeSaves: '存档', otomePlayerData: '图鉴等游玩数据', otomeAssets: '素材' };
        const replacements = STORAGE_OTOME_TABLES.filter(key => Object.hasOwn(otomeTables, key))
            .map(key => labels[key] + ' ' + otomeTables[key].length + ' 条');
        if (replacements.length) lines.push('文游：整表替换为备份中的' + replacements.join('、') + '。仅本机存在的对应记录会从这些表移除。');
    } else if (otomeTables && STORAGE_OTOME_TABLES.some(key => Object.hasOwn(otomeTables, key))) {
        lines.push('文件含文游数据。勾选「文游作品与存档」才会恢复。');
    }
    if ((selection.other || selection.replaceAll) && modules.cinema) lines.push('影院片单、进度和票根按记录合并。影院备份不会自动同步到日记或情侣空间。');
    const available = new Set((selection.worldbooks && Array.isArray(modules.worldBooks) ? modules.worldBooks : db.worldBooks || []).map(book => book.id));
    let missing = 0;
    for (const key of ['characters', 'groups']) for (const chat of modules[key] || []) missing += (chat.worldBookIds || []).filter(id => !available.has(id)).length;
    if (missing) lines.push(`注意：发现 ${missing} 个世界书绑定在目标库中不存在，请核对世界书分类。不会自动删除这些绑定。`);
    lines.push('外链图片、字体及小组件内容仍依赖原地址；备份不会自动下载外部资源。API凭据是否存在由源备份决定，请勿向他人分享含密钥备份。');
    return lines.join('\n\n');
}

async function storageConfirmImport(selection, modules, metadata) {
    // Browser UI only. Tests and non-DOM consumers call storageCommitImport directly.
    if (typeof window.confirm !== 'function') return true;
    if (selection.chats && !selection.replaceAll && typeof storageLegacyConflict === 'function' &&
        ['characters', 'groups'].some(key => modules[key]?.some(chat =>
            storageLegacyConflict(chat, selection) && db[key]?.some(item => item.id === chat.id)))) {
        const choice = window.prompt('旧备份顶层聊天和通话为空，但活动档有记录。输入“保留”保留同 ID 的本机聊天，输入“恢复”使用档内记录，输入“清空”采用顶层空列表。取消将停止导入。', '保留');
        if (!['保留', '恢复', '清空'].includes(choice)) return false;
        selection.useLegacyArchive = choice === '恢复';
        selection.useLegacyEmpty = choice === '清空';
    }
    if (selection.chats && !selection.replaceAll && typeof storageNeedsStoryArchive === 'function' &&
        ['characters', 'groups'].some(key => modules[key]?.some(chat =>
            storageNeedsStoryArchive(db[key]?.find(item => item.id === chat.id), chat)))) {
        const choice = window.prompt('旧版纯聊天与本机记录不同。输入“新档”单独保存并保留原档，输入“续接”覆盖当前聊天并沿用原收藏日记和状态栏。取消将停止导入。', '新档');
        if (!['新档', '续接'].includes(choice)) return false;
        selection.continueLegacyStory = choice === '续接';
    }
    let capacity = '';
    try {
        if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
            const estimate = await navigator.storage.estimate();
            if (Number.isFinite(estimate.quota) && Number.isFinite(estimate.usage))
                capacity = `\n\n浏览器报告剩余约 ${Math.max(0, Math.floor((estimate.quota - estimate.usage) / 1024 / 1024))} MB（估算，不保证本次写入成功）。`;
        }
    } catch (_) {}
    const sizes = metadata?.envelopeSize ? '副本 ' + metadata.envelopeSize + ' B，解压后 ' + metadata.originalSize + ' B。\n' : '';
    return window.confirm(sizes + storageDescribeImport(selection, modules, metadata) + capacity + '\n\n确认导入？取消不会写入数据。');
}

function storageBackupControls() {
    const status = document.getElementById('storage-backup-progress'), cancel = document.getElementById('storage-backup-cancel');
    const controller = new AbortController();
    if (cancel) { cancel.hidden = false; cancel.disabled = false; cancel.onclick = () => controller.abort(); }
    const progress = message => { if (status) status.textContent = message; };
    progress('正在解析备份；提交前可以取消。');
    return { signal: controller.signal, progress, onProgress: value => {
        if (value.phase === 'integrity' || value.phase === 'create') {
            const module = value.module || '数据模块';
            const bytes = Number.isFinite(value.moduleBytes) ? `，当前模块 ${(value.moduleBytes / 1024 / 1024).toFixed(1)} MB` : '';
            const chunks = value.totalChunks ? `，分块 ${value.completedChunks}/${value.totalChunks}` : '';
            progress(`${value.phase === 'create' ? '正在生成' : '正在校验'} ${module} 校验${chunks}${bytes}；已完成 ${value.completedModules}/${value.totalModules} 个模块。`);
            return;
        }
        progress(`已解析约 ${(value.decodedBytes / 1024 / 1024).toFixed(1)} MB 解压数据；正在读取所选分类…`);
    },
        committing() { if (cancel) cancel.hidden = true; progress('确认完成，正在事务提交；请保持页面打开。'); },
        finish(message, detail) {
            if (cancel) { cancel.hidden = true; cancel.onclick = null; }
            progress(message);
            if (status && detail) {
                const summary = document.createElement('span'), reason = document.createElement('span');
                summary.textContent = message; reason.textContent = detail;
                status.replaceChildren(summary, document.createElement('br'), reason);
            }
        } };
}
