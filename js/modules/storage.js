// --- 存储分析与数据管理 (js/modules/storage.js) ---

const STORAGE_CATEGORIES = [
    { key: 'chats', name: '聊天记录', desc: '所有对话历史' },
    { key: 'contacts', name: '角色设定', desc: '联系人及角色卡片' },
    { key: 'worldbooks', name: '世界书', desc: '世界书条目与绑定预设' },
    { key: 'personas', name: '用户设定', desc: '用户人设数据' },
    { key: 'wallpapers', name: '壁纸与外观', desc: '自定义壁纸、主题、表情包' },
    { key: 'fonts', name: '字体', desc: '自定义字体文件' },
    { key: 'visualMemory', name: '视觉记忆', desc: '图片文字描述、OCR 与分享语境' },
    { key: 'settings', name: '基础设置', desc: 'API配置、UI偏好等' },
    { key: 'other', name: '相册／工坊／阅读／影院数据', desc: '可选大数据迁移；导入会按备份快照替换工坊和阅读数据' },
    { key: 'otome', name: '文游作品与存档', desc: '含作品、游玩存档、图鉴与素材；导入会替换备份中提供的数据表' },
    { key: 'offline', name: '线下剧情与预设', desc: '含各分支、玩家身份与互通设置，导入会替换本地线下存档和预设' }
];

const STORAGE_IMPORT_SETTING_KEYS = [
    'apiSettings', 'memoryApiSettings', 'vectorMemoryApiSettings', 'memoryCommitmentRuntime', 'environmentSettings', 'calendarData', 'minimaxTtsSettings', 'mcpSettings', 'musicSettings', 'musicLibrary', 'musicStats', 'apiPresets', 'cotSettings', 'cotPresets', 'homeScreenMode',
    'customIcons', 'insWidgetSettings', 'homeWidgetSettings', 'chatFolders', 'fontSizeScale', 'savedKeyboardHeight',
    'statusBarPresets', 'globalSendSound', 'globalReceiveSound', 'multiMsgSoundEnabled', 'soundPresets', 'galleryPresets',
    'hasSeenVideoCallDisclaimer', 'hasSeenVideoCallAvatarHint', 'workshopSettings', 'workshopLlmPresets',
    'workshopPromptPresets', 'homeLayoutOrder', 'homeLayoutPages', 'homeLayoutSlots', 'widgetTemplates', 'addedWidgets',
    'backupReminderSettings', 'stUnlocked', 'uvuWallet', 'desktopPetSettings', 'desktopPetPlay'
];
const STORAGE_IMPORT_CATEGORY_KEYS = {
    worldbooks: ['worldBookBindingPresets'],
    personas: ['myPersonaPresets', 'homeSignature', 'activePersonaId'],
    wallpapers: ['wallpaper', 'bubbleCssPresets', 'globalCss', 'globalCssPresets', 'moreProfileCardBg', 'themeSettings', 'themePresets'],
    fonts: ['fontUrl', 'fontPresets'],
    settings: STORAGE_IMPORT_SETTING_KEYS
};

let currentStorageSizes = {};
let selectedModules = {
    chats: true,
    contacts: true,
    worldbooks: true,
    personas: true,
    wallpapers: true,
    fonts: true,
    visualMemory: true,
    settings: true,
    other: false,
    otome: false,
    offline: false
};
const selectedImportModules = { ...selectedModules };
let storageBackupMode = 'export';
let storageBackupBusy = false;
function storageCurrentSelection() {
    return storageBackupMode === 'import' ? selectedImportModules : selectedModules;
}

function formatBytes(bytes, decimals = 2) {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const dm = decimals < 0 ? 0 : decimals;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

function stringifySize(obj) {
    try {
        const text = JSON.stringify(obj);
        return text === undefined ? 0 : new Blob([text]).size;
    } catch (e) {
        return 0;
    }
}

// Stream JSON in bounded chunks so large exports do not create one extra giant
// UTF-16 string before compression. The payload schema and key order remain the
// same as JSON.stringify for ordinary data.
function* storageJsonPieces(value, key = '', ancestors = new Set()) {
    if (value && typeof value.toJSON === 'function') value = value.toJSON(key);
    if (value === undefined || typeof value === 'function' || typeof value === 'symbol') return;
    if (typeof value === 'string') {
        yield '"';
        for (let start = 0; start < value.length; start += 16384) yield JSON.stringify(value.slice(start, start + 16384)).slice(1, -1);
        yield '"'; return;
    }
    if (!value || typeof value !== 'object') { yield JSON.stringify(value); return; }
    if (ancestors.has(value)) throw new Error('备份数据包含循环引用');
    ancestors.add(value);
    if (Array.isArray(value)) {
        yield '[';
        for (let i = 0; i < value.length; i++) {
            if (i) yield ',';
            const pieces = storageJsonPieces(value[i], String(i), ancestors);
            let emitted = false;
            for (const piece of pieces) { yield piece; emitted = true; }
            if (!emitted) yield 'null';
        }
        yield ']';
    } else {
        yield '{';
        let first = true;
        for (const name of Object.keys(value)) {
            const pieces = storageJsonPieces(value[name], name, ancestors);
            const next = pieces.next();
            if (next.done) continue;
            if (!first) yield ',';
            first = false;
            yield JSON.stringify(name); yield ':';
            yield next.value;
            yield* pieces;
        }
        yield '}';
    }
    ancestors.delete(value);
}

function storageJsonStream(value) {
    if (typeof ReadableStream !== 'function' || typeof TextEncoder !== 'function') return null;
    const iterator = storageJsonPieces(value);
    const encoder = new TextEncoder();
    let chunks = 0;
    return new ReadableStream({
        async pull(controller) {
            try {
                if (++chunks % 8 === 0) await new Promise(resolve => setTimeout(resolve, 0));
                let text = '';
                while (text.length < 65536) {
                    const next = iterator.next();
                    if (next.done) {
                        if (text) controller.enqueue(encoder.encode(text));
                        controller.close();
                        return;
                    }
                    text += next.value;
                }
                controller.enqueue(encoder.encode(text));
            } catch (error) { controller.error(error); }
        },
        cancel() { iterator.return(); }
    });
}

async function calculateStorageSize() {
    let sizes = {
        chats: 0,
        contacts: 0,
        worldbooks: 0,
        personas: 0,
        wallpapers: 0,
        fonts: 0,
        settings: 0,
        other: 0,
        otome: 0,
        offline: 0,
        visualMemory: 0,
        total: 0
    };

    if (!db || !db.characters) await loadData();

    // Serialized UTF-8 payload includes actual saved archive snapshots.
    const classifyChat = (chat, nested = false) => {
        Object.entries(chat).forEach(([key, value]) => {
            if (key === 'archives') return;
            if (key === 'gallery') sizes.other += stringifySize(value);
            else if (key === 'statusPanel' && value) {
                const settings = {}, runtime = {};
                Object.entries(value).forEach(([name, item]) => { (STORAGE_STATUS_KEYS.includes(name) ? runtime : settings)[name] = item; });
                sizes.contacts += stringifySize(settings); sizes.chats += stringifySize(runtime);
            } else if (STORAGE_CHAT_KEYS.includes(key) || key === 'activeArchiveId' || key === 'memoryVectorIndex') sizes.chats += stringifySize(value);
            else sizes.contacts += stringifySize(value);
        });
        if (!nested) (chat.archives || []).forEach(({ data, ...metadata }) => {
            sizes.chats += stringifySize(metadata);
            classifyChat(data || {}, true);
        });
    };
    [...(db.characters || []), ...(db.groups || [])].forEach(chat => classifyChat(chat));

    // 2. worldbooks
    sizes.worldbooks += stringifySize(db.worldBooks) + stringifySize(db.worldBookBindingPresets);

    // 3. personas
    sizes.personas += stringifySize(db.myPersonaPresets);
    sizes.personas += stringifySize(db.homeSignature);
    sizes.personas += stringifySize(db.activePersonaId);

    // 4. wallpapers
    sizes.wallpapers += stringifySize(db.wallpaper);
    sizes.wallpapers += stringifySize(db.bubbleCssPresets);
    sizes.wallpapers += stringifySize(db.globalCss);
    sizes.wallpapers += stringifySize(db.globalCssPresets);
    sizes.wallpapers += stringifySize(db.myStickers);
    sizes.wallpapers += stringifySize(db.moreProfileCardBg);
    sizes.wallpapers += stringifySize(db.themeSettings);
    sizes.wallpapers += stringifySize(db.themePresets);

    // 5. fonts
    sizes.fonts += stringifySize(db.fontUrl);
    sizes.fonts += stringifySize(db.fontPresets);

    // 6. settings
    const settingsKeys = STORAGE_IMPORT_SETTING_KEYS;
    settingsKeys.forEach(key => {
        sizes.settings += stringifySize(db[key]);
    });

    // 7. other (Dexie)
    try {
        if (dexieDB) {
            const workshopItems = await dexieDB.workshopHistory.toArray();
            workshopItems.forEach(item => sizes.other += stringifySize(item));

            if (dexieDB.workshopIdentityProfiles) {
                const profiles = await dexieDB.workshopIdentityProfiles.toArray();
                profiles.forEach(profile => sizes.other += stringifySize(profile));
            }
            if (dexieDB.workshopIdentityAssets) {
                const assets = await dexieDB.workshopIdentityAssets.toArray();
                assets.forEach(asset => sizes.other += Number(asset.bytes) || asset.blob?.size || 0);
            }
            
            const vibeItems = await dexieDB.workshopVibeGroups.toArray();
            vibeItems.forEach(item => sizes.other += stringifySize(item));
            
            const photoItems = await dexieDB.characterPhotos.toArray();
            photoItems.forEach(item => sizes.other += stringifySize(item));
            
            if (dexieDB.reader_comments) {
                const comments = await dexieDB.reader_comments.toArray();
                comments.forEach(item => sizes.other += stringifySize(item));
            }
            for (const name of ['reader_books', 'reader_chapters']) {
                if (dexieDB[name]) (await dexieDB[name].toArray()).forEach(item => sizes.other += stringifySize(item));
            }
            for (const name of STORAGE_OTOME_TABLES) {
                if (dexieDB[name]) await dexieDB[name].each(item => { sizes.otome += stringifySize(item); });
            }
            for (const name of STORAGE_OFFLINE_TABLES) {
                if (dexieDB[name]) await dexieDB[name].each(item => { sizes.offline += stringifySize(item); });
            }

            for (const name of ['visualMedia', 'visualShares', 'visualReferenceAlbum']) {
                if (!dexieDB[name]) continue;
                await dexieDB[name].each(({ originalBlob, thumbnail, ...metadata }) => {
                    sizes.visualMemory += (originalBlob?.size || 0) +
                        (thumbnail instanceof Blob ? thumbnail.size : stringifySize(thumbnail)) + stringifySize(metadata);
                });
            }
            
            if (dexieDB.customFonts) {
                const fonts = await dexieDB.customFonts.toArray();
                fonts.forEach(font => {
                    if (font.file && font.file.size) {
                        sizes.fonts += font.file.size;
                    }
                });
            }
        }
    } catch (e) {
        console.warn("Could not calculate dexie data size:", e);
    }

    sizes.total = Object.keys(sizes).reduce((sum, key) => key !== 'total' ? sum + sizes[key] : sum, 0);
    return sizes;
}

let storageVisualEstimateVersion = 0;
async function updateStorageVisualEstimate() {
    const version = ++storageVisualEstimateVersion;
    const output = document.getElementById('storage-visual-export-estimate');
    if (!output) return;
    const visual = globalThis.UvUVisualMemory;
    output.hidden = storageBackupMode !== 'export' || !storageCurrentSelection().visualMemory ||
        !document.getElementById('storage-export-visual-originals')?.checked || !visual?.estimateBackupWithOriginals;
    output.textContent = '';
    if (output.hidden) return;
    output.textContent = '正在估算视觉记忆和参考相册…';
    try {
        const bytes = await visual.estimateBackupWithOriginals();
        if (version !== storageVisualEstimateVersion) return;
        const mb = (bytes / 1_000_000).toFixed(2);
        output.textContent = '视觉记忆与参考相册约 ' + mb + ' MB（含打包开销估算，.ee 压缩前，不含其他分类）';
    } catch (_) {
        if (version === storageVisualEstimateVersion) output.textContent = '暂时无法估算视觉记忆备份体积';
    }
}

function renderStorageUI() {
    const totalEl = document.getElementById('storage-total-size');
    const barChart = document.getElementById('storage-bar-chart');
    const legendContainer = document.getElementById('storage-legend-container');
    const backupOptions = document.getElementById('storage-backup-options');

    if (!totalEl || !barChart || !legendContainer || !backupOptions) return;

    totalEl.textContent = formatBytes(currentStorageSizes.total);

    // Render Bar Chart
    barChart.innerHTML = '';
    STORAGE_CATEGORIES.forEach(cat => {
        const size = currentStorageSizes[cat.key] || 0;
        if (size > 0 && currentStorageSizes.total > 0) {
            const percentage = (size / currentStorageSizes.total) * 100;
            const segment = document.createElement('div');
            segment.className = `storage-segment ${cat.key}`;
            segment.style.width = `${percentage}%`;
            barChart.appendChild(segment);
        }
    });

    // Render Legend
    legendContainer.innerHTML = '';
    STORAGE_CATEGORIES.forEach(cat => {
        const size = currentStorageSizes[cat.key] || 0;
        legendContainer.innerHTML += `
            <div class="storage-legend-item">
                <div class="storage-legend-color ${cat.key}"></div>
                <div class="storage-legend-info">
                    <span class="storage-legend-name">${cat.name}</span>
                    <span class="storage-legend-size">${formatBytes(size)}</span>
                </div>
            </div>
        `;
    });

    // Render Backup Options
    const currentSelection = storageCurrentSelection();
    document.querySelectorAll('[data-backup-mode]').forEach(button => {
        button.setAttribute('aria-pressed', String(button.dataset.backupMode === storageBackupMode));
    });
    // Keep both entry points visible even when the category selector is off-screen.
    document.getElementById('storage-export-btn').hidden = false;
    const shortcut = document.getElementById('storage-health-export');
    if (shortcut) shortcut.hidden = storageBackupMode !== 'export';
    document.getElementById('storage-export-format-row').hidden = storageBackupMode !== 'export';
    document.getElementById('storage-import-control').hidden = false;
    backupOptions.innerHTML = '';
    STORAGE_CATEGORIES.forEach(cat => {
        const size = currentStorageSizes[cat.key] || 0;
        const isChecked = currentSelection[cat.key] ? 'checked' : '';
        backupOptions.innerHTML += `
            <div class="storage-setting-item">
                <div class="storage-setting-info">
                    <span class="storage-setting-name">${cat.name}</span>
                    <span class="storage-setting-desc">${cat.desc} (${formatBytes(size)})</span>
                </div>
                <label class="kkt-switch">
                    <input type="checkbox" class="backup-module-checkbox" aria-label="${cat.name}" data-key="${cat.key}" ${isChecked}>
                    <span class="kkt-slider"></span>
                </label>
            </div>
        `;
    });
    
    backupOptions.innerHTML += `
        <p class="oao-caption">相册只恢复到已有角色与存档。导入会替换包内的工坊、阅读与文游数据表，合并影院片单、进度和票根。旧版可能忽略新增分类。</p>
    `;

    // Bind Checkbox Events
    document.querySelectorAll('.backup-module-checkbox').forEach(cb => {
        cb.addEventListener('change', (e) => {
            storageCurrentSelection()[e.target.dataset.key] = e.target.checked;
            updateSelectAllBtn();
            if (e.target.dataset.key === 'visualMemory') void updateStorageVisualEstimate();
        });
    });
    updateSelectAllBtn();
    void updateStorageVisualEstimate();
}

function updateSelectAllBtn() {
    const btn = document.getElementById('storage-select-all-btn');
    if (!btn) return;
    const allSelected = Object.values(storageCurrentSelection()).every(v => v);
    btn.textContent = allSelected ? '全不选' : '全选';
}

function setupStorageAnalysisScreen() {
    const screen = document.getElementById('storage-analysis-screen');
    if (!screen) return;

    globalThis.OAOStorageHealth?.setup(screen);
    const observer = new MutationObserver(async () => {
        if (screen.classList.contains('active')) {
            globalThis.OAOStorageHealth?.refresh();
            showToast('正在分析存储空间...');
            currentStorageSizes = await calculateStorageSize();
            renderStorageUI();
        }
    });

    observer.observe(screen, { attributes: true, attributeFilter: ['class'] });

    // Select All Button
    document.querySelectorAll('[data-backup-mode]').forEach(button => {
        button.addEventListener('click', () => {
            if (storageBackupBusy) return;
            storageBackupMode = button.dataset.backupMode;
            renderStorageUI();
        });
    });
    const selectAllBtn = document.getElementById('storage-select-all-btn');
    if (selectAllBtn) {
        selectAllBtn.addEventListener('click', () => {
            if (storageBackupBusy) return;
            const selection = storageCurrentSelection();
            const allSelected = Object.values(selection).every(v => v);
            const newValue = !allSelected;
            Object.keys(selection).forEach(k => selection[k] = newValue);
            renderStorageUI();
        });
    }

    document.getElementById('storage-export-visual-originals')?.addEventListener('change', updateStorageVisualEstimate);

    // Export Button
    const exportBtn = document.getElementById('storage-export-btn');
    if (exportBtn) {
        exportBtn.addEventListener('click', () => {
            if (storageBackupBusy) return;
            storageBackupMode = 'export';
            renderStorageUI();
            handleExport();
        });
    }

    // Import Input
    const importInput = document.getElementById('storage-import-file');
    if (importInput) {
        importInput.addEventListener('change', handleImport);
        document.getElementById('storage-import-label')?.addEventListener('click', () => {
            if (storageBackupBusy) return;
            storageBackupMode = 'import';
            renderStorageUI();
            importInput.click();
        });
    }

}

// 将设定和运行数据分开；存档也遵循同一勾选范围。
const STORAGE_CHAT_KEYS = ['history', 'callHistory', 'memoryJournals', 'characterMemos', 'memoryCommitments', 'memoryContinuity', 'autonomousMemos', 'autonomousMemoContext', 'memoryVectorIndex', 'lastUserMessageTimestamp', 'realReply',
    'status', 'peekData', 'privateSessions', 'gossipSessions', 'friendRelationship', 'avatarAutonomy', 'environmentProfile', 'sceneMode', 'sceneDraft',
    'momentChatCardsEnabled', 'momentChatCards'];
const STORAGE_STATUS_KEYS = ['currentStatusRaw', 'currentStatusHtml', 'history'];
const STORAGE_OTOME_TABLES = ['otomeSaves', 'otomeProjects', 'otomePlayerData', 'otomeAssets'];
const STORAGE_OFFLINE_TABLES = ['offlineStories', 'offlinePresets'];
const STORAGE_CACHE_TABLES = ['workshopHistory', 'workshopVibeGroups', 'characterPhotos', 'reader_books', 'reader_chapters', 'reader_comments', ...STORAGE_OTOME_TABLES, ...STORAGE_OFFLINE_TABLES, 'workshopIdentityProfiles', 'workshopIdentityAssets'];
function storageSelectedCacheTables(selection, names = STORAGE_CACHE_TABLES) {
    return names.filter(name => {
        if (STORAGE_OFFLINE_TABLES.includes(name)) return selection.offline ?? selection.replaceAll;
        if (STORAGE_OTOME_TABLES.includes(name)) return selection.otome ?? selection.other;
        return selection.other;
    });
}
const storageClone = value => value === undefined ? undefined : (typeof structuredClone === 'function' ? structuredClone(value) : JSON.parse(JSON.stringify(value)));
function storageRuntimeData(chat, options = {}) {
    const result = {};
    STORAGE_CHAT_KEYS.forEach(key => { if (chat[key] !== undefined && !(key === 'memoryVectorIndex' && options.includeVectorIndex === false)) result[key] = storageClone(chat[key]); });
    // Keep the existing contact export, and carry each archive's pat settings with its chat history too.
    if (chat.patPatSettings !== undefined) result.patPatSettings = storageClone(chat.patPatSettings);
    if (options.includeMomentCards !== true || result.momentChatCardsEnabled !== true) delete result.momentChatCardsEnabled;
    if (result.momentChatCards !== undefined) {
        const cards = options.includeMomentCards === true && globalThis.UvUMomentChatCards?.validEntries(result.momentChatCards, options.archiveId);
        if (cards?.length) result.momentChatCards = cards;
        else delete result.momentChatCards;
    }
    if (chat.statusPanel) {
        result.statusPanel = {};
        STORAGE_STATUS_KEYS.forEach(key => { if (chat.statusPanel[key] !== undefined) result.statusPanel[key] = storageClone(chat.statusPanel[key]); });
    }
    return result;
}
function storageSocialError(error, path) {
    if (error?.code !== 'UVU_MOMENTS_DATA') return new Error(path + '.momentsSocial 动态校验模块不可用，请刷新后重试', { cause: error });
    return new Error(path + '.' + error.dataPath + '：' + error.message, { cause: error });
}
function storageContactData(chat, options = {}) {
    const excluded = new Set([...STORAGE_CHAT_KEYS, 'archives', 'activeArchiveId', 'gallery']);
    if (options.archive) excluded.add('avatarChangeHistory');
    const result = {};
    Object.keys(chat).forEach(key => { if (!excluded.has(key)) result[key] = storageClone(chat[key]); });
    if (result.musicProfile !== undefined) result.musicProfile = window.UvUMusicCharacter.validateProfile(result.musicProfile);
    if (result.momentsSocial !== undefined) {
        try { window.UvUMoments.validateData(chat); }
        catch (error) {
            const detail = storageSocialError(error, options.path || '角色');
            // 导出必须能保全有问题的原数据；导入仍由写入前的完整校验拦截。
            if (!options.socialWarnings || error?.code !== 'UVU_MOMENTS_DATA') throw detail;
            options.socialWarnings.push(detail.message);
        }
    }
    if (result.statusPanel) STORAGE_STATUS_KEYS.forEach(key => delete result.statusPanel[key]);
    return result;
}
function storageExportChat(chat, contacts, chats, options = {}) {
    const chatOptions = { ...options, includeMomentCards: contacts && chats, archiveId: chat.activeArchiveId };
    const result = contacts ? storageContactData(chat, options) : { id: chat.id, name: chat.name };
    if (chats) {
        Object.assign(result, storageRuntimeData(chat, chatOptions));
        if (contacts && chat.statusPanel) result.statusPanel = storageClone(chat.statusPanel);
        result.activeArchiveId = chat.activeArchiveId;
        result.archives = (chat.archives || []).map((archive, index) => {
            const metadata = {};
            Object.keys(archive).forEach(key => { if (key !== 'data') metadata[key] = storageClone(archive[key]); });
            const runtime = storageRuntimeData(archive.data || {}, { ...chatOptions, archiveId: archive.id });
            return { ...metadata, data: contacts ? { ...storageContactData(archive.data || {}, { ...options, archive: true, path: `${options.path || '角色'}.archives[${index}].data` }), ...runtime } : runtime };
        });
        result.archives.forEach(archive => {
            if (contacts && archive.data.statusPanel && chat.archives.find(item => item.id === archive.id)?.data?.statusPanel) {
                archive.data.statusPanel = storageClone(chat.archives.find(item => item.id === archive.id).data.statusPanel);
            }
            if (archive.id === chat.activeArchiveId) archive.data = { ...archive.data, ...storageRuntimeData(chat, chatOptions),
                ...(contacts && chat.statusPanel ? { statusPanel: storageClone(chat.statusPanel) } : {}) };
        });
    }
    const omitAvatarRecognitionCache = data => {
        if (data?.avatarAutonomy && typeof data.avatarAutonomy === 'object') delete data.avatarAutonomy.cache;
    };
    omitAvatarRecognitionCache(result);
    (result.archives || []).forEach(archive => omitAvatarRecognitionCache(archive.data));
    return result;
}

function storagePrepareImport(selection, modules) {
    const pending = {};
    if (selection.chats || selection.contacts) {
        for (const key of ['characters', 'groups']) {
            if (!Array.isArray(modules[key])) continue;
            const ids = new Set(modules[key].map(chat => chat.id));
            // 合并只替换顶层字段及新建的存档对象；保留未修改的大历史数组，避免整份回滚副本。
            if (selection.replaceAll) pending[key] = storageClone(modules[key]);
            else {
                pending[key] = db[key].map(chat => ids.has(chat.id) ? { ...chat } : chat);
                storageMergeChats(pending[key], modules[key], selection.contacts, selection.chats, selection);
            }
        }
    }
    if (selection.worldbooks && modules.worldBooks !== undefined) pending.worldBooks = modules.worldBooks;
    if (selection.wallpapers && modules.myStickers !== undefined) pending.myStickers = modules.myStickers;
    Object.entries(STORAGE_IMPORT_CATEGORY_KEYS).forEach(([category, keys]) => {
        if (selection[category]) keys.forEach(key => { if (modules[key] !== undefined) pending[key] = modules[key]; });
    });
    if (Object.hasOwn(pending, 'homeLayoutPages') && !Object.hasOwn(pending, 'homeLayoutSlots')) pending.homeLayoutSlots = null;
    if (pending.mcpSettings !== undefined) {
        if (!window.MCPServices) throw new Error('MCP 模块尚未加载，请刷新页面后导入');
        pending.mcpSettings = window.MCPServices.normalize(pending.mcpSettings, true);
    }
    if (pending.musicLibrary !== undefined) pending.musicLibrary = window.UvUMusic.normalizeLibrary(pending.musicLibrary);
    if (pending.musicSettings !== undefined) pending.musicSettings = storagePortableMusicSettings(pending.musicSettings);
    if (pending.musicStats !== undefined) pending.musicStats = window.UvUMusicStats.normalize(pending.musicStats);
    if (selection.other && modules.mediaCache) {
        for (const key of ['characters', 'groups']) {
            const galleries = modules.mediaCache[key];
            if (!galleries) continue;
            pending[key] = (pending[key] || db[key]).map(chat => {
                const incoming = galleries.find(item => item.id === chat.id);
                if (!incoming) return chat;
                const result = { ...chat };
                // The top-level gallery comes from the archive active when the file was exported.
                const activeGallery = incoming.archives && chat.activeArchiveId
                    ? incoming.archives.find(item => item.id === chat.activeArchiveId)?.gallery
                    : incoming.gallery;
                if (activeGallery !== undefined) result.gallery = storageClone(activeGallery);
                if (chat.archives) result.archives = chat.archives.map(archive => {
                    const source = incoming.archives?.find(item => item.id === archive.id);
                    return source ? { ...archive, data: { ...archive.data, gallery: storageClone(source.gallery) } } : archive;
                });
                return result;
            });
        }
    }
    return pending;
}

function storageValidateModules(modules) {
    const fail = (path, expected) => { throw new Error(path + ' 必须是' + expected); };
    const object = (value, path) => {
        if (!value || typeof value !== 'object' || Array.isArray(value)) fail(path, '对象');
    };
    const optional = (value, path, type) => {
        if (value !== undefined && (typeof value !== type || (type === 'number' && !Number.isFinite(value)))) fail(path, type === 'string' ? '文本' : type === 'number' ? '有效数字' : '布尔值');
    };
    const timestamp = (value, path) => {
        if (value === undefined || value === null) return;
        if (typeof value !== 'number' || !Number.isFinite(new Date(value).getTime())) fail(path, '有效时间戳');
    };
    const environmentLocation = (value, path) => {
        if (value === undefined || value === null) return;
        object(value, path);
        for (const key of ['name', 'countryCode', 'subdivision', 'timezone']) optional(value[key], path + '.' + key, 'string');
        for (const key of ['latitude', 'longitude']) optional(value[key], path + '.' + key, 'number');
        if (value.latitude !== undefined && Math.abs(value.latitude) > 90) fail(path + '.latitude', '有效纬度');
        if (value.longitude !== undefined && Math.abs(value.longitude) > 180) fail(path + '.longitude', '有效经度');
    };
    const derivedProfile = (item, path) => {
        if (item.environmentProfile) {
            optional(item.environmentProfile.remoteEnabled, path + '.environmentProfile.remoteEnabled', 'boolean');
            optional(item.environmentProfile.aiEnabled, path + '.environmentProfile.aiEnabled', 'boolean');
            optional(item.environmentProfile.timeAiEnabled, path + '.environmentProfile.timeAiEnabled', 'boolean');
            optional(item.environmentProfile.weatherAiEnabled, path + '.environmentProfile.weatherAiEnabled', 'boolean');
            environmentLocation(item.environmentProfile.charLocation, path + '.environmentProfile.charLocation');
        }
        if (item.avatarAutonomy) {
            const a = item.avatarAutonomy, prefix = path + '.avatarAutonomy';
            optional(a.enabled, prefix + '.enabled', 'boolean'); optional(a.every, prefix + '.every', 'number');
            optional(a.initiative, prefix + '.initiative', 'string'); optional(a.cooldownHours, prefix + '.cooldownHours', 'number');
            for (const key of ['allowImageAnalysis', 'allowDirectUserAvatarChange', 'sharePersona', 'shareRecentChat']) optional(a[key], prefix + '.' + key, 'boolean');
            if (a.candidateSources !== undefined) {
                object(a.candidateSources, prefix + '.candidateSources');
                for (const key of ['user', 'character', 'generated']) optional(a.candidateSources[key], prefix + '.candidateSources.' + key, 'boolean');
            }
            if (a.changePolicy !== undefined && !['suggest', 'confirm', 'automatic'].includes(a.changePolicy)) fail(prefix + '.changePolicy', '有效的头像处理方式');
            if (a.pendingSuggestion !== undefined && a.pendingSuggestion !== null) {
                object(a.pendingSuggestion, prefix + '.pendingSuggestion');
                for (const key of ['candidateId', 'candidateFingerprint', 'archiveId', 'avatarFingerprint', 'historyFingerprint', 'reason']) optional(a.pendingSuggestion[key], prefix + '.pendingSuggestion.' + key, 'string');
                optional(a.pendingSuggestion.createdAt, prefix + '.pendingSuggestion.createdAt', 'number');
            }
            optional(a.lastChangedAt, prefix + '.lastChangedAt', 'number');
            if (a.initiative !== undefined && !['conservative', 'balanced', 'active'].includes(a.initiative)) fail(prefix + '.initiative', '有效的自主判断档位');
            optional(a.condition, prefix + '.condition', 'string');
            optional(a.lastRequestKey, prefix + '.lastRequestKey', 'string');
            for (const key of ['lastCheck', 'lastUserCount']) optional(a[key], prefix + '.' + key, 'number');
            if (a.cache !== undefined) {
                object(a.cache, prefix + '.cache');
                Object.entries(a.cache).forEach(([id, entry]) => {
                    object(entry, prefix + '.cache.' + id);
                    for (const key of ['hash', 'vision', 'description']) optional(entry[key], prefix + '.cache.' + id + '.' + key, 'string');
                    optional(entry.cachedAt, prefix + '.cache.' + id + '.cachedAt', 'number');
                });
            }
        }
    };
    const list = (value, path, validate, uniqueIds = false) => {
        if (value === undefined) return;
        if (!Array.isArray(value)) fail(path, '列表');
        const ids = new Set();
        value.forEach((item, index) => {
            const location = `${path}[${index}]`;
            object(item, location);
            if (uniqueIds && (typeof item.id !== 'string' || !item.id || ids.has(item.id))) throw new Error(location + ' 包含无效或重复的 ID');
            if (uniqueIds) ids.add(item.id);
            validate(item, location);
        });
    };
    const gallery = (value, path) => list(value, path, (photo, location) => {
        for (const key of ['id', 'name', 'url']) optional(photo[key], location + '.' + key, 'string');
    });
    // Factual memos are optional; absent fields and v1 records keep their existing defaults.
    const memoState = (state, path) => {
        object(state, path);
        if (state.version !== undefined && ![1, 2].includes(state.version)) fail(path + '.version', '支持的备忘录版本');
        const bounded = (value, location, max, validate, ids = false) => {
            if (value !== undefined && (!Array.isArray(value) || value.length > max)) fail(location, `最多 ${max} 项的列表`);
            list(value, location, validate, ids);
        };
        const strings = (value, location, max) => {
            if (value !== undefined && (!Array.isArray(value) || value.length > max || value.some(x => typeof x !== 'string'))) fail(location, '有界文本列表');
        };
        const revision = (value, location) => {
            for (const key of ['fact', 'content', 'status']) optional(value[key], location + '.' + key, 'string');
            for (const key of ['useContext', 'localOnly']) optional(value[key], location + '.' + key, 'boolean');
            for (const key of ['at', 'expiresAt', 'validFrom', 'validTo']) timestamp(value[key], location + '.' + key);
        };
        const source = (value, location) => {
            for (const key of ['id', 'fingerprint', 'quote']) optional(value[key], location + '.' + key, 'string');
            timestamp(value.timestamp, location + '.timestamp');
        };
        const note = (value, location) => {
            object(value, location);
            for (const key of ['id', 'owner', 'fact']) if (typeof value[key] !== 'string' || !value[key].trim()) fail(location + '.' + key, '非空文本');
            for (const key of ['content', 'subject', 'category', 'status', 'entityId', 'attribute', 'value', 'polarity', 'assertionType', 'reviewReason']) optional(value[key], location + '.' + key, 'string');
            if (value.replacesId !== null) optional(value.replacesId, location + '.replacesId', 'string');
            if (value.subject !== undefined && !['user', 'char'].includes(value.subject)) fail(location + '.subject', 'user 或 char');
            if (value.status !== undefined && !['pending', 'approved', 'done', 'superseded'].includes(value.status)) fail(location + '.status', '有效备忘录状态');
            for (const key of ['manual', 'userEdited', 'locked', 'useContext', 'pinned', 'localOnly']) optional(value[key], location + '.' + key, 'boolean');
            for (const key of ['createdAt', 'updatedAt', 'recordedAt', 'expiresAt', 'validFrom', 'validTo']) timestamp(value[key], location + '.' + key);
            if (value.validFrom != null && value.validTo != null && value.validTo <= value.validFrom) fail(location + '.validTo', '晚于生效时间的时间戳');
            if (value.shortNote !== undefined) {
                const short = value.shortNote, path = location + '.shortNote';
                object(short, path);
                if (value.manual !== true || value.external || value.sources?.length || [...value.fact].length > 50 ||
                    typeof short.archiveKey !== 'string' || typeof short.enabled !== 'boolean' || typeof short.allowPrimary !== 'boolean' ||
                    !Array.isArray(short.keywords) || !short.keywords.length || short.keywords.length > 10 ||
                    short.keywords.some(term => typeof term !== 'string' || !term.trim() || [...term].length > 30)) fail(path, '有效手写短便签');
            }
            bounded(value.sources, location + '.sources', 30, source, true);
            bounded(value.revisions, location + '.revisions', 10, revision);
            for (const key of ['topics', 'relatedPeople']) strings(value[key], location + '.' + key, 12);
            if (value.external !== undefined) {
                object(value.external, location + '.external');
                for (const key of ['serviceId', 'toolName']) optional(value.external[key], location + '.external.' + key, 'string');
                timestamp(value.external.at, location + '.external.at');
            }
            if (value.conflictReview !== undefined) { object(value.conflictReview, location + '.conflictReview'); revision(value.conflictReview, location + '.conflictReview'); }
        };
        if (state.settings !== undefined) {
            object(state.settings, path + '.settings');
            for (const key of ['enabled', 'automatic', 'useContext', 'semanticHints', 'semanticRecall', 'diversity']) optional(state.settings[key], path + '.settings.' + key, 'boolean');
            for (const key of ['threshold', 'budget']) optional(state.settings[key], path + '.settings.' + key, 'number');
            for (const key of ['mode', 'apiSource', 'ranking']) optional(state.settings[key], path + '.settings.' + key, 'string');
            strings(state.settings.excludedTopics, path + '.settings.excludedTopics', 30);
        }
        bounded(state.notes, path + '.notes', 500, note, true);
        const block = (value, location) => {
            for (const key of ['id', 'owner', 'fact', 'factHash', 'evidence']) optional(value[key], location + '.' + key, 'string');
            strings(value.sourceIds, location + '.sourceIds', 30);
        };
        list(state.blocked, path + '.blocked', block);
        bounded(state.trash, path + '.trash', 50, (entry, location) => {
            note(entry.note, location + '.note'); timestamp(entry.deletedAt, location + '.deletedAt');
            if (entry.block != null) { object(entry.block, location + '.block'); block(entry.block, location + '.block'); }
        });
        bounded(state.feedback, path + '.feedback', 100, (entry, location) => {
            for (const key of ['id', 'owner', 'value', 'reason']) optional(entry[key], location + '.' + key, 'string');
            timestamp(entry.at, location + '.at'); strings(entry.selected, location + '.selected', 6);
        });
        if (state.processed !== undefined) {
            object(state.processed, path + '.processed');
            for (const [owner, records] of Object.entries(state.processed)) {
                object(records, path + '.processed.' + owner);
                for (const [id, hash] of Object.entries(records)) optional(hash, path + '.processed.' + owner + '.' + id, 'string');
            }
        }
        if (state.task != null) {
            object(state.task, path + '.task');
            for (const key of ['id', 'owner', 'status']) optional(state.task[key], path + '.task.' + key, 'string');
            for (const key of ['startedAt', 'completedAt']) timestamp(state.task[key], path + '.task.' + key);
            bounded(state.task.inputs, path + '.task.inputs', 30, source, true);
        }
        timestamp(state.lastRun, path + '.lastRun'); optional(state.lastError, path + '.lastError', 'string');
    };
    const message = (item, path) => {
        // Legacy records may omit metadata, but renderers and group sessions
        // always consume content as text, including 1900 image messages.
        if (typeof item.content !== 'string') fail(path + '.content', '文本');
        for (const key of ['id', 'role', 'senderId', 'originalContent']) optional(item[key], path + '.' + key, 'string');
        optional(item.timestamp, path + '.timestamp', 'number');
        for (const key of ['isWithdrawn', 'isThinking', 'isStatusUpdate', 'isContextDisabled']) optional(item[key], path + '.' + key, 'boolean');
        list(item.parts, path + '.parts', (part, location) => {
            optional(part.type, location + '.type', 'string');
            optional(part.text, location + '.text', 'string');
            optional(part.data, location + '.data', 'string');
        });
        if (item.quote !== undefined && item.quote !== null) {
            object(item.quote, path + '.quote');
            for (const key of ['messageId', 'senderId', 'senderName', 'content', 'segmentId']) optional(item.quote[key], path + '.quote.' + key, 'string');
        }
        if (item.scene !== undefined) {
            if (!globalThis.UvUScene) throw new Error(path + '.scene：旁白模块未加载，请刷新后导入');
            try { globalThis.UvUScene.validateMessage(item); } catch (error) { throw new Error(path + '.scene：' + error.message); }
        }
        if (item.type === 'document') {
            if (typeof validateSharedDocument !== 'function') throw new Error('文件消息模块未加载，请刷新后导入');
            validateSharedDocument(item.document);
        }
        if (item.type === 'link-share') {
            if (typeof validateSharedLink !== 'function') throw new Error('链接分享模块未加载，请刷新后导入');
            validateSharedLink(item.linkShare);
        }
        if (item.type === 'calendar') {
            if (!window.UvUCalendarChat) throw new Error('日历卡片模块未加载，请刷新后导入');
            window.UvUCalendarChat.validate(item.calendar);
        }
        if (item.type === 'music') {
            if (!window.UvUMusicChat) throw new Error('音乐消息模块未加载，请刷新后导入');
            window.UvUMusicChat.validatePayload(item.music);
        }
        if (item.forwardedChat !== undefined) {
            object(item.forwardedChat, path + '.forwardedChat');
            list(item.forwardedChat.records, path + '.forwardedChat.records', message);
        }
    };
    const runtime = (item, path) => {
        for (const key of ['myAvatar', 'myAvatarPrevious', 'myAvatarUndoFingerprint']) optional(item[key], path + '.' + key, 'string');
        if (item.myAvatarUndoFingerprint !== undefined && !/^[a-f0-9]{64}$/.test(item.myAvatarUndoFingerprint)) fail(path + '.myAvatarUndoFingerprint', '有效的头像指纹');
        if (item.sceneMode !== undefined) {
            if (!globalThis.UvUScene) throw new Error(path + '.sceneMode：旁白模块未加载，请刷新后导入');
            try { globalThis.UvUScene.validateMode(item.sceneMode); } catch (error) { throw new Error(path + '.sceneMode：' + error.message); }
        }
        if (item.sceneDraft !== undefined) {
            const draft = item.sceneDraft;
            object(draft, path + '.sceneDraft');
            if (draft.version !== 1 || typeof draft.raw !== 'string' || draft.raw.length > 16 * 1024 * 1024) fail(path + '.sceneDraft', '有效的旁白回复草稿');
            for (const key of ['id', 'reason', 'sessionId']) optional(draft[key], path + '.sceneDraft.' + key, 'string');
            timestamp(draft.createdAt, path + '.sceneDraft.createdAt');
        }
        if (item.characterMemos !== undefined) memoState(item.characterMemos, path + '.characterMemos');
        if (item.memoryContinuity !== undefined) {
            try { globalThis.UvUMemoryContinuity.validate(item.memoryContinuity); }
            catch (error) { throw new Error(path + '.memoryContinuity：' + error.message); }
        }
        if (item.memoryCommitments !== undefined) {
            const state = item.memoryCommitments, prefix = path + '.memoryCommitments';
            object(state, prefix);
            if (state.version !== 1 || !Number.isInteger(state.revision) || state.revision < 0) fail(prefix, '有效的版本与修订号');
            if (!Array.isArray(state.items) || state.items.length > 5000) fail(prefix + '.items', '最多 5000 项的列表');
            const ids = new Set();
            list(state.items, prefix + '.items', (entry, entryPath) => {
                object(entry, entryPath);
                for (const key of ['id', 'characterId', 'archiveId', 'title', 'note']) {
                    if (typeof entry[key] !== 'string' || !entry[key].trim() || entry[key].length > (key === 'note' ? 280 : 200)) fail(entryPath + '.' + key, '有界文本');
                }
                if (ids.has(entry.id)) fail(entryPath + '.id', '不重复的标识');
                ids.add(entry.id);
                if (!['prep', 'dated', 'casual', 'milestone'].includes(entry.kind) || !['A', 'B', 'C'].includes(entry.category) ||
                    !['pending', 'ready', 'mentioned', 'closed'].includes(entry.state) || entry.version !== 1) fail(entryPath, '有效的约定类型、等级、状态与版本');
                object(entry.agreement, entryPath + '.agreement');
                if (entry.sourceJournalId != null) optional(entry.sourceJournalId, entryPath + '.sourceJournalId', 'string');
                if (entry.resolutionEvidence !== undefined) {
                    object(entry.resolutionEvidence, entryPath + '.resolutionEvidence');
                    const evidence = entry.resolutionEvidence;
                    if (!Array.isArray(evidence.sourceMessageIds) || evidence.sourceMessageIds.length !== 2 ||
                        new Set(evidence.sourceMessageIds).size !== 2 || evidence.sourceMessageIds.some(value => typeof value !== 'string' || !value) ||
                        !Array.isArray(evidence.sourceFingerprints) || evidence.sourceFingerprints.length !== 2 ||
                        evidence.sourceFingerprints.some(value => typeof value !== 'string' || !value)) {
                        fail(entryPath + '.resolutionEvidence', '有界且成对的兑现来源与指纹');
                    }
                }
                if (entry.agreement.status !== 'mutual' || !Array.isArray(entry.agreement.sourceMessageIds) || entry.agreement.sourceMessageIds.length < 2 ||
                    entry.agreement.sourceMessageIds.length > 20 || new Set(entry.agreement.sourceMessageIds).size !== entry.agreement.sourceMessageIds.length ||
                    entry.agreement.sourceMessageIds.some(value => typeof value !== 'string' || !value) ||
                    !Array.isArray(entry.agreement.sourceFingerprints) || entry.agreement.sourceFingerprints.length !== entry.agreement.sourceMessageIds.length ||
                    entry.agreement.sourceFingerprints.some(value => typeof value !== 'string' || !value)) fail(entryPath + '.agreement', '双方确认且有来源指纹的证据');
                object(entry.time, entryPath + '.time');
                if (!['date', 'window', 'relative', 'recurring'].includes(entry.time.type) || typeof entry.time.timezone !== 'string' || !entry.time.timezone || entry.time.timezone.length > 80) fail(entryPath + '.time', '有效时间类型与时区');
                timestamp(entry.time.startAt, entryPath + '.time.startAt');
                timestamp(entry.time.endAt, entryPath + '.time.endAt');
                if (entry.time.startAt != null && entry.time.endAt != null && entry.time.endAt < entry.time.startAt) fail(entryPath + '.time', '有序时间范围');
                if (entry.time.recurrence != null) optional(entry.time.recurrence, entryPath + '.time.recurrence', 'string');
                if (entry.time.leapDayPolicy != null && !['feb28', 'mar1', 'skip'].includes(entry.time.leapDayPolicy)) fail(entryPath + '.time.leapDayPolicy', '有效闰日规则');
                for (const key of ['createdAt', 'updatedAt', 'mentionedAt', 'closedAt']) timestamp(entry[key], entryPath + '.' + key);
                if (entry.state === 'closed' && (!entry.closedAt || !['fulfilled', 'cancelled', 'superseded', 'expired', 'swipe_invalidated', 'rejected'].includes(entry.closeReason))) fail(entryPath, '有效的结案时间和原因');
                if (entry.state !== 'closed' && (entry.closedAt != null || entry.closeReason != null)) fail(entryPath, '未结案记录不得含结案信息');
                for (const key of ['lastTriggeredCycle', 'lastTriggeredPhase', 'stickyAfterMessageId']) if (entry[key] != null) optional(entry[key], entryPath + '.' + key, 'string');
                if (entry.stickyRemaining !== 0 && entry.stickyRemaining !== 1) fail(entryPath + '.stickyRemaining', '0 或 1');
                if (!Array.isArray(entry.phaseHistory) || entry.phaseHistory.length > 20) fail(entryPath + '.phaseHistory', '有界阶段列表');
                list(entry.phaseHistory, entryPath + '.phaseHistory', (phase, phasePath) => {
                    object(phase, phasePath);
                    if (typeof phase.phase !== 'string' || typeof phase.at !== 'number') fail(phasePath, '有效阶段记录');
                    if (phase.cycle != null) optional(phase.cycle, phasePath + '.cycle', 'string');
                    if (phase.messageId != null) optional(phase.messageId, phasePath + '.messageId', 'string');
                    if (phase.triggerKey != null) optional(phase.triggerKey, phasePath + '.triggerKey', 'string');
                    if (phase.previousRuntime != null) {
                        object(phase.previousRuntime, phasePath + '.previousRuntime');
                        if (phase.previousRuntime.version !== 1) fail(phasePath + '.previousRuntime', '有效的先前全局冷却状态');
                        timestamp(phase.previousRuntime.lastTriggeredAt, phasePath + '.previousRuntime.lastTriggeredAt');
                        optional(phase.previousRuntime.lastTriggeredKey, phasePath + '.previousRuntime.lastTriggeredKey', 'string');
                    }
                    timestamp(phase.at, phasePath + '.at');
                });
                if (entry.stateHistory !== undefined) {
                    if (!Array.isArray(entry.stateHistory) || entry.stateHistory.length > 40) fail(entryPath + '.stateHistory', '有界状态历史');
                    let previousState = null, previousAt = 0;
                    list(entry.stateHistory, entryPath + '.stateHistory', (event, eventPath) => {
                        object(event, eventPath);
                        if (!['pending', 'ready', 'mentioned', 'closed'].includes(event.state)) fail(eventPath + '.state', '有效状态');
                        timestamp(event.at, eventPath + '.at');
                        if (event.at < previousAt) fail(eventPath + '.at', '按时间递增的状态记录');
                        const allowed = previousState === null ? ['pending'] : previousState === 'pending' ? ['ready', 'closed'] : previousState === 'ready' ? ['mentioned', 'closed'] : previousState === 'mentioned' ? ['closed'] : [];
                        if (!allowed.includes(event.state)) fail(eventPath + '.state', '按单向状态机流转');
                        const closeReasons = ['fulfilled', 'cancelled', 'superseded', 'expired', 'swipe_invalidated', 'rejected'];
                        if (event.state === 'closed' && !closeReasons.includes(event.closeReason)) fail(eventPath + '.closeReason', '有效结案原因');
                        if (event.state !== 'closed' && event.closeReason != null) fail(eventPath + '.closeReason', '仅结案状态可有结案原因');
                        if (event.phase != null) optional(event.phase, eventPath + '.phase', 'string');
                        if (event.cycle != null) optional(event.cycle, eventPath + '.cycle', 'string');
                        if (event.messageId != null) optional(event.messageId, eventPath + '.messageId', 'string');
                        if (event.stickyAfterMessageId != null) optional(event.stickyAfterMessageId, eventPath + '.stickyAfterMessageId', 'string');
                        if (event.triggerKey != null) optional(event.triggerKey, eventPath + '.triggerKey', 'string');
                        if (event.previousRuntime != null) {
                            object(event.previousRuntime, eventPath + '.previousRuntime');
                            if (event.previousRuntime.version !== 1) fail(eventPath + '.previousRuntime', '有效的先前全局冷却状态');
                            timestamp(event.previousRuntime.lastTriggeredAt, eventPath + '.previousRuntime.lastTriggeredAt');
                            optional(event.previousRuntime.lastTriggeredKey, eventPath + '.previousRuntime.lastTriggeredKey', 'string');
                        }
                        if (event.stickyRemaining != null && ![0, 1].includes(event.stickyRemaining)) fail(eventPath + '.stickyRemaining', '0 或 1');
                        previousState = event.state; previousAt = event.at;
                    });
                    if (entry.stateHistory.length && entry.stateHistory.at(-1).state !== entry.state) fail(entryPath + '.stateHistory', '末尾状态与当前状态一致');
                }
            });
        }
        if (item.autonomousMemos !== undefined) {
            const state = item.autonomousMemos, prefix = path + '.autonomousMemos';
            object(state, prefix);
            if (state.version !== undefined && state.version !== 1) fail(prefix + '.version', '受支持的版本');
            if (state.entries !== undefined && (!Array.isArray(state.entries) || state.entries.length > 500)) fail(prefix + '.entries', '最多 500 项的列表');
            list(state.entries, prefix + '.entries', (entry, entryPath) => {
                for (const key of ['id', 'title', 'content', 'theme']) optional(entry[key], entryPath + '.' + key, 'string');
                if (typeof entry.id !== 'string' || typeof entry.title !== 'string' || typeof entry.content !== 'string' || entry.content.length > 2400) fail(entryPath, '有效的自主手记');
                if (!['public', 'hidden'].includes(entry.visibility) || typeof entry.revealed !== 'boolean' || typeof entry.favorite !== 'boolean') fail(entryPath, '有效的手记状态');
                timestamp(entry.createdAt, entryPath + '.createdAt');
            });
            if (state.settings !== undefined) {
                object(state.settings, prefix + '.settings');
                optional(state.settings.enabled, prefix + '.settings.enabled', 'boolean');
                optional(state.settings.automatic, prefix + '.settings.automatic', 'boolean');
                optional(state.settings.apiSource, prefix + '.settings.apiSource', 'string');
                optional(state.settings.cadence, prefix + '.settings.cadence', 'number');
                optional(state.settings.maxPerDay, prefix + '.settings.maxPerDay', 'number');
                optional(state.settings.contextBudget, prefix + '.settings.contextBudget', 'string');
                optional(state.settings.contextTurns, prefix + '.settings.contextTurns', 'number');
                optional(state.settings.contextTtlMinutes, prefix + '.settings.contextTtlMinutes', 'number');
                if (state.settings.contextBudget !== undefined && !['compact', 'standard', 'expanded'].includes(state.settings.contextBudget)) fail(prefix + '.settings.contextBudget', '支持的上下文长度选项');
                if (state.settings.contextTurns !== undefined && (!Number.isInteger(state.settings.contextTurns) || state.settings.contextTurns < 1 || state.settings.contextTurns > 8)) fail(prefix + '.settings.contextTurns', '1 到 8 轮');
                if (state.settings.contextTtlMinutes !== undefined && ![15, 45, 120].includes(state.settings.contextTtlMinutes)) fail(prefix + '.settings.contextTtlMinutes', '15、45 或 120 分钟');
                if (state.settings.apiSource !== undefined && !['journal', 'memory', 'primary', 'secondary'].includes(state.settings.apiSource)) fail(prefix + '.settings.apiSource', '支持的整理 API');
                if (state.settings.cadence !== undefined && (!Number.isInteger(state.settings.cadence) || state.settings.cadence < 2 || state.settings.cadence > 60)) fail(prefix + '.settings.cadence', '2 到 60 条新消息');
                if (state.settings.maxPerDay !== undefined && (!Number.isInteger(state.settings.maxPerDay) || state.settings.maxPerDay < 1 || state.settings.maxPerDay > 5)) fail(prefix + '.settings.maxPerDay', '每天 1 到 5 页');
            }
            if (state.triggers !== undefined && (!Array.isArray(state.triggers) || state.triggers.length > 100 || state.triggers.some(trigger => typeof trigger !== 'string'))) fail(prefix + '.triggers', '有界文本列表');
            timestamp(state.lastRun, prefix + '.lastRun');
        }
        if (item.autonomousMemoContext !== undefined) {
            object(item.autonomousMemoContext, path + '.autonomousMemoContext');
            for (const key of ['entryId', 'archive']) if (typeof item.autonomousMemoContext[key] !== 'string') fail(path + '.autonomousMemoContext.' + key, '文本标识');
            timestamp(item.autonomousMemoContext.expiresAt, path + '.autonomousMemoContext.expiresAt');
            if (!Number.isInteger(item.autonomousMemoContext.remainingTurns) || item.autonomousMemoContext.remainingTurns < 1 || item.autonomousMemoContext.remainingTurns > 8) fail(path + '.autonomousMemoContext.remainingTurns', '1 到 8 轮');
        }
        list(item.history, path + '.history', message);
        list(item.callHistory, path + '.callHistory', (call, location) => {
            optional(call.summary, location + '.summary', 'string');
            list(call.context, location + '.context', message);
        });
        list(item.memoryJournals, path + '.memoryJournals', (journal, location) => {
            for (const key of ['id', 'title', 'content', 'timeline', 'category', 'vectorSupersededBy']) optional(journal[key], location + '.' + key, 'string');
            for (const key of ['sourceCommitmentId', 'sourceJournalId']) optional(journal[key], location + '.' + key, 'string');
            if (journal.resolutionEvidence !== undefined) {
                object(journal.resolutionEvidence, location + '.resolutionEvidence');
                const evidence = journal.resolutionEvidence;
                if (!Array.isArray(evidence.sourceMessageIds) || evidence.sourceMessageIds.length !== 2 ||
                    new Set(evidence.sourceMessageIds).size !== 2 || evidence.sourceMessageIds.some(value => typeof value !== 'string' || !value) ||
                    !Array.isArray(evidence.sourceFingerprints) || evidence.sourceFingerprints.length !== 2 ||
                    evidence.sourceFingerprints.some(value => typeof value !== 'string' || !value)) {
                    fail(location + '.resolutionEvidence', '有界且成对的兑现来源与指纹');
                }
            }
            timestamp(journal.createdAt, location + '.createdAt');
            optional(journal.isFavorited, location + '.isFavorited', 'boolean');
            optional(journal.isPermanent, location + '.isPermanent', 'boolean');
            timestamp(journal.lastRecalledAt, location + '.lastRecalledAt');
            if (journal.recallCount !== undefined && (!Number.isInteger(journal.recallCount) || journal.recallCount < 0 || journal.recallCount > 1000000)) fail(location + '.recallCount', '0 到 1000000 的整数');
            for (const [key, maximum] of [['memoryFacts', 20], ['memoryFactRelations', 60]]) {
                if (journal[key] === undefined) continue;
                if (!Array.isArray(journal[key]) || journal[key].length > maximum) fail(location + '.' + key, '有界事实核对列表');
                list(journal[key], location + '.' + key, (entry, entryPath) => {
                    const fields = key === 'memoryFacts' ? ['id', 'fact', 'subject', 'entityId', 'attribute', 'value', 'polarity', 'period', 'from', 'to', 'owner', 'sourceStamp'] : ['key', 'stamp', 'decision', 'owner'];
                    for (const field of fields) {
                        if (typeof entry[field] !== 'string' || entry[field].length > (['sourceStamp', 'stamp'].includes(field) ? 10000 : field === 'key' || field === 'owner' || field === 'entityId' ? 2000 : 600)) fail(entryPath + '.' + field, '有界文本');
                    }
                    for (const field of ['recordedAt', 'sourceRecordedAt', 'at']) timestamp(entry[field], entryPath + '.' + field);
                    if (key === 'memoryFacts') {
                        if (entry.confirmed !== true || !['user', 'char', 'unknown'].includes(entry.subject) || !['positive', 'negative', 'unknown'].includes(entry.polarity) || !['current', 'range', 'unknown'].includes(entry.period)) fail(entryPath, '有效的人工事实标签');
                    } else if (!['coexist', 'changed', 'unresolved'].includes(entry.decision)) fail(entryPath + '.decision', '有效的人工关系');
                });
            }
            if (journal.range !== undefined) {
                object(journal.range, location + '.range');
                if (!Number.isInteger(journal.range.start) || journal.range.start < 0 || !Number.isInteger(journal.range.end) || journal.range.end < journal.range.start) fail(location + '.range', '非负且有序的整数范围');
            }
            if (journal.qualityReview !== undefined) {
                const review = journal.qualityReview, prefix = location + '.qualityReview';
                object(review, prefix);
                optional(review.status, prefix + '.status', 'string');
                if (review.status !== undefined && !['pending', 'approved'].includes(review.status)) fail(prefix + '.status', '有效审核状态');
                optional(review.archiveId, prefix + '.archiveId', 'string');
                for (const key of ['createdAt', 'updatedAt', 'reviewedAt']) optional(review[key], prefix + '.' + key, 'number');
                if (review.warnings !== undefined && (!Array.isArray(review.warnings) || review.warnings.some(value => typeof value !== 'string'))) fail(prefix + '.warnings', '文本列表');
            }
            if (journal.bridgeReview !== undefined) {
                const reviewPath = location + '.bridgeReview', review = journal.bridgeReview;
                object(review, reviewPath);
                for (const key of ['status', 'channel', 'archiveId', 'sourceText', 'memoryMode']) optional(review[key], reviewPath + '.' + key, 'string');
                optional(review.version, reviewPath + '.version', 'number');
                const reviewItem = (entry, entryPath) => {
                    for (const key of ['id', 'text', 'speaker', 'date', 'sourceMessageId']) optional(entry[key], entryPath + '.' + key, 'string');
                    optional(entry.selected, entryPath + '.selected', 'boolean');
                    if (typeof entry.text !== 'string') fail(entryPath + '.text', '文本');
                };
                list(review.items, reviewPath + '.items', reviewItem);
                if (review.summaryDraft !== undefined) {
                    object(review.summaryDraft, reviewPath + '.summaryDraft');
                    for (const key of ['title', 'content', 'sourceRevision']) optional(review.summaryDraft[key], reviewPath + '.summaryDraft.' + key, 'string');
                    list(review.summaryDraft.reviewItems, reviewPath + '.summaryDraft.reviewItems', reviewItem);
                }
            }
            if (journal.autoMemory !== undefined) {
                object(journal.autoMemory, location + '.autoMemory');
                optional(journal.autoMemory.version, location + '.autoMemory.version', 'number');
                optional(journal.autoMemory.kind, location + '.autoMemory.kind', 'string');
                optional(journal.autoMemory.committed, location + '.autoMemory.committed', 'boolean');
                list(journal.autoMemory.sources, location + '.autoMemory.sources', (source, sourcePath) => {
                    optional(source.id, sourcePath + '.id', 'string');
                    optional(source.hash, sourcePath + '.hash', 'string');
                }, true);
                list(journal.autoMemory.children, location + '.autoMemory.children', (child, childPath) => {
                    optional(child.id, childPath + '.id', 'string');
                    optional(child.hash, childPath + '.hash', 'string');
                }, true);
                if (journal.autoMemory.version === 1 && journal.autoMemory.committed) {
                    if (!journal.range || !Number.isInteger(journal.range.start) || journal.range.start < 1 || !Number.isInteger(journal.range.end) || journal.range.end < journal.range.start) fail(location + '.range', '有效楼层范围');
                    const sources = journal.autoMemory.kind === 'summary' ? journal.autoMemory.sources : journal.autoMemory.children;
                    if (!['summary', 'merged'].includes(journal.autoMemory.kind) || !Array.isArray(sources) || !sources.length || sources.some(source => typeof source.hash !== 'string' || !source.hash)) fail(location + '.autoMemory', '有效来源记录');
                }
            }
        });
        if (item.memoryVectorIndex !== undefined) {
            object(item.memoryVectorIndex, path + '.memoryVectorIndex');
            Object.entries(item.memoryVectorIndex).forEach(([indexId, entry]) => {
                const entryPath = `${path}.memoryVectorIndex.${indexId}`;
                object(entry, entryPath);
                optional(entry.version, entryPath + '.version', 'number');
                // Version 1 indexes are accepted for backward compatibility and are rebuilt lazily.
                if (entry.version !== 2) {
                    if (entry.vector !== undefined) {
                        if (!Array.isArray(entry.vector) || !entry.vector.length || entry.vector.some(value => typeof value !== 'number' || !Number.isFinite(value))) fail(entryPath + '.vector', '有效数字列表');
                    }
                    return;
                }
                if (!Array.isArray(entry.chunks)) fail(entryPath + '.chunks', '列表');
                let dimension = null;
                entry.chunks.forEach((chunk, chunkIndex) => {
                    const chunkPath = `${entryPath}.chunks[${chunkIndex}]`;
                    object(chunk, chunkPath);
                    if (typeof chunk.key !== 'string' || !chunk.key) fail(chunkPath + '.key', '文本');
                    if (!Number.isInteger(chunk.start) || chunk.start < 0) fail(chunkPath + '.start', '非负整数');
                    if (!Number.isInteger(chunk.end) || chunk.end <= chunk.start) fail(chunkPath + '.end', '大于 start 的整数');
                    if (!Array.isArray(chunk.vector) || !chunk.vector.length || chunk.vector.some(value => typeof value !== 'number' || !Number.isFinite(value))) fail(chunkPath + '.vector', '有效数字列表');
                    if (dimension === null) dimension = chunk.vector.length;
                    if (chunk.vector.length !== dimension) fail(chunkPath + '.vector', '维度一致的数字列表');
                });
            });
        }
        if (item.worldBookIds !== undefined && (!Array.isArray(item.worldBookIds) || item.worldBookIds.some(id => typeof id !== 'string'))) fail(path + '.worldBookIds', '文本列表');
        list(item.members, path + '.members', (member, location) => {
            for (const key of ['id', 'realName', 'groupNickname', 'persona', 'avatar']) optional(member[key], location + '.' + key, 'string');
            if (member.originalCharId !== null) optional(member.originalCharId, location + '.originalCharId', 'string');
        });
        if (item.me !== undefined) {
            object(item.me, path + '.me');
            for (const key of ['nickname', 'persona', 'avatar']) optional(item.me[key], path + '.me.' + key, 'string');
        }
        gallery(item.gallery, path + '.gallery');
        for (const key of ['statusPanel', 'autoMemorySettings', 'vectorMemorySettings', 'friendRelationship', 'avatarAutonomy', 'environmentProfile', 'privateSessions', 'gossipSessions', 'peekData']) {
            if (item[key] !== undefined && item[key] !== null) object(item[key], path + '.' + key);
        }
        if (item.autoMemorySettings) {
            const value = item.autoMemorySettings, prefix = path + '.autoMemorySettings.';
            for (const key of ['memoryDecayEnabled', 'memoryRecallRefreshEnabled']) optional(value[key], prefix + key, 'boolean');
            optional(value.memoryDecayPreset, prefix + 'memoryDecayPreset', 'string');
            if (value.memoryDecayPreset !== undefined && !['fast', 'standard', 'slow'].includes(value.memoryDecayPreset)) fail(prefix + 'memoryDecayPreset', 'fast、standard 或 slow');
            for (const [key, low, high] of [['memoryDecayGraceDays', 0, 3650], ['memoryDecayHalfLifeDays', 1, 3650], ['memoryDecayFloor', 0, 0.95]]) {
                if (value[key] !== undefined && (!Number.isFinite(value[key]) || value[key] < low || value[key] > high)) fail(prefix + key, `${low} 到 ${high} 的有效数字`);
            }
            for (const key of ['vectorStableSources', 'vectorRetrievalOnly', 'vectorQueryCache', 'vectorHybridEnabled', 'vectorDeduplicateSources', 'vectorRewriteEnabled', 'vectorRerankThresholdEnabled', 'vectorTokenBudgetEnabled', 'vectorExternalIndex', 'vectorChunkTokenBudgetEnabled',
                'vectorEvidenceRefinementEnabled', 'vectorFeedbackOrderEnabled', 'vectorReuseRegeneration']) optional(value[key], prefix + key, 'boolean');
            for (const key of ['vectorBodyTags', 'vectorExcludeTags']) optional(value[key], prefix + key, 'string');
            for (const key of ['vectorChunkSize', 'vectorChunkOverlap', 'vectorChunkMaxTokens', 'vectorBatchMaxTokens', 'vectorContextMaxTokens', 'vectorRerankThreshold']) optional(value[key], prefix + key, 'number');
        }
        if (item.friendRelationship) {
            const relationship = item.friendRelationship, prefix = path + '.friendRelationship';
            optional(relationship.revision, prefix + '.revision', 'number');
            for (const key of ['self', 'peer']) if (relationship[key] !== undefined && relationship[key] !== null) {
                object(relationship[key], prefix + '.' + key);
                for (const flag of ['blocked', 'deleted']) optional(relationship[key][flag], prefix + '.' + key + '.' + flag, 'boolean');
            }
            for (const key of ['recovery', 'autonomy']) if (relationship[key] !== undefined && relationship[key] !== null) {
                const settings = relationship[key], location = prefix + '.' + key;
                object(settings, location);
                optional(settings.condition, location + '.condition', 'string');
                if (key === 'recovery') {
                    optional(settings.mode, location + '.mode', 'string');
                    for (const name of ['minutes', 'restoreAt', 'lastCheck']) optional(settings[name], location + '.' + name, 'number');
                } else {
                    optional(settings.enabled, location + '.enabled', 'boolean');
                    for (const name of ['everyUserMessages', 'lastCheckUserCount']) optional(settings[name], location + '.' + name, 'number');
                }
            }
        }
        if (item.stickerDescriptionSettings !== undefined) {
            const value = item.stickerDescriptionSettings, prefix = path + '.stickerDescriptionSettings';
            object(value, prefix);
            for (const key of ['enabled', 'relevantOnly']) optional(value[key], prefix + '.' + key, 'boolean');
            for (const key of ['semanticPick', 'semanticRead']) optional(value[key], prefix + '.' + key, 'boolean');
            for (const [key, low, high] of [['maxItems', 1, 100], ['maxChars', 200, 30000]]) {
                if (value[key] !== undefined && (!Number.isInteger(value[key]) || value[key] < low || value[key] > high)) fail(prefix + '.' + key, `整数 ${low}–${high}`);
            }
        }
        derivedProfile(item, path);
        if (item.musicProfile !== undefined) {
            try { window.UvUMusicCharacter.validateProfile(item.musicProfile); }
            catch (_) { fail(path + '.musicProfile', '有效的角色歌单'); }
        }
        if (item.momentsSocial !== undefined) {
            try { window.UvUMoments.validateData(item); }
            catch (error) { throw storageSocialError(error, path); }
        }
        for (const key of ['persona', 'myPersona', 'realName', 'remarkName', 'myName', 'name', 'avatar', 'myAvatar', 'myAvatarPrevious', 'myAvatarUndoFingerprint']) optional(item[key], path + '.' + key, 'string');
        for (const key of ['privateSessions', 'gossipSessions']) {
            if (item[key]) Object.entries(item[key]).forEach(([id, session]) => {
                object(session, path + '.' + key + '.' + id);
                list(session.history, path + '.' + key + '.' + id + '.history', message);
            });
        }
    };
    object(modules, '备份内容');
    for (const key of ['characters', 'groups', 'worldBooks', 'myStickers', 'customFonts']) {
        list(modules[key], key, (item, path) => {
            if (key === 'myStickers') {
                if (item.semanticProfile !== undefined && (typeof isValidStickerSemanticRecord !== 'function' || !isValidStickerSemanticRecord(item.semanticProfile))) fail(path + '.semanticProfile', '有效的表情语义档案');
                if (item.semanticFailure !== undefined && (typeof isValidStickerSemanticRecord !== 'function' || !isValidStickerSemanticRecord(item.semanticFailure, true))) fail(path + '.semanticFailure', '有效的识图失败记录');
            }
            if (key === 'characters' || key === 'groups') {
                runtime(item, path);
                if (key === 'characters' && item.avatarChangeHistory !== undefined) {
                    const entries = item.avatarChangeHistory, location = path + '.avatarChangeHistory';
                    if (!Array.isArray(entries) || entries.length > 5) fail(location, '最多 5 条的头像记录');
                    let size = 0;
                    list(entries, location, (entry, entryPath) => {
                        if (typeof entry.previous !== 'string' || (size += entry.previous.length) > 8 * 1024 * 1024 ||
                            (entry.previous !== '' && !avatarImageSource(entry.previous))) fail(entryPath + '.previous', '有效的头像图片');
                        if (typeof entry.resultFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(entry.resultFingerprint)) fail(entryPath + '.resultFingerprint', '有效的头像指纹');
                        if (typeof entry.changedAt !== 'number') fail(entryPath + '.changedAt', '有效时间戳');
                        timestamp(entry.changedAt, entryPath + '.changedAt');
                        if (!['automatic', 'confirmed', 'legacy'].includes(entry.action)) fail(entryPath + '.action', '有效的头像更换来源');
                    });
                }
                optional(item.activeArchiveId, path + '.activeArchiveId', 'string');
                list(item.archives, path + '.archives', (archive, location) => {
                    if (archive.data !== undefined) { object(archive.data, location + '.data'); runtime(archive.data, location + '.data'); }
                }, true);
            }
            if (key === 'worldBooks') {
                optional(item.content, path + '.content', 'string');
                if (item.keys !== undefined && (!Array.isArray(item.keys) || item.keys.some(key => typeof key !== 'string'))) fail(path + '.keys', '文本列表');
            }
            if (key === 'customFonts' && (typeof item.dataUrl !== 'string' || !/^data:[^,]*;base64,/.test(item.dataUrl))) throw new Error(path + '.dataUrl 字体数据无效');
        }, true);
    }
    if (modules.worldBookBindingPresets !== undefined) {
        const presets = modules.worldBookBindingPresets;
        if (!Array.isArray(presets)) fail('worldBookBindingPresets', '预设列表');
        const ids = new Set();
        presets.forEach((preset, index) => {
            const path = 'worldBookBindingPresets[' + index + ']';
            object(preset, path);
            if (typeof preset.id !== 'string' || !preset.id || ids.has(preset.id)) fail(path + '.id', '不重复的文本 ID');
            ids.add(preset.id);
            if (typeof preset.name !== 'string' || !preset.name.trim() || preset.name.length > 60) fail(path + '.name', '60 字以内的名称');
            if (!Array.isArray(preset.worldBookIds) || !preset.worldBookIds.length ||
                preset.worldBookIds.some(id => typeof id !== 'string' || !id)) fail(path + '.worldBookIds', '非空文本 ID 列表');
        });
    }
    if (modules.visualMemory !== undefined) {
        const visual = modules.visualMemory;
        object(visual, 'visualMemory');
        if (visual.version !== 1 || !Array.isArray(visual.media) || !Array.isArray(visual.shares)) throw new Error('视觉记忆备份格式无效');
        const mediaIds = new Set();
        list(visual.media, 'visualMemory.media', (item, path) => {
            if (typeof item.mediaId !== 'string' || typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.sha256) || item.mediaId !== `sha256:${item.sha256}` || mediaIds.has(item.mediaId)) fail(path, '有效且不重复的原图 SHA-256 身份');
            mediaIds.add(item.mediaId);
            if (item.hashScope !== 'original-bytes' || item.hashAlgorithm !== 'SHA-256') fail(path, '原图字节 SHA-256 哈希口径');
            if (!['pending', 'analyzing', 'ready', 'failed'].includes(item.analysisStatus)) fail(path + '.analysisStatus', '有效的分析状态');
            if (item.originalData !== undefined && (typeof item.originalData !== 'string' || !/^data:image\//i.test(item.originalData))) fail(path + '.originalData', '图片数据');
            if (item.thumbnailData !== undefined && item.thumbnailData !== null && (typeof item.thumbnailData !== 'string' || !/^data:image\//i.test(item.thumbnailData))) fail(path + '.thumbnailData', '缩略图数据');
        });
        const shareIds = new Set();
        list(visual.shares, 'visualMemory.shares', (item, path) => {
            if (typeof item.shareId !== 'string' || !item.shareId || shareIds.has(item.shareId) || !mediaIds.has(item.mediaId)) fail(path, '有效分享 ID 和对应图片记录');
            shareIds.add(item.shareId);
            for (const key of ['chatId', 'archiveId', 'messageId']) if (typeof item[key] !== 'string') fail(path + '.' + key, '文本 ID');
            if (!Array.isArray(item.followUpMessageIds) || item.followUpMessageIds.some(id => typeof id !== 'string')) fail(path + '.followUpMessageIds', '文本消息 ID 列表');
        });
        if (visual.referenceAlbum !== undefined) {
            object(visual.referenceAlbum, 'visualMemory.referenceAlbum');
            if (visual.referenceAlbum.version !== 1 || !Array.isArray(visual.referenceAlbum.items)) throw new Error('用户参考相册备份格式无效');
            const referenceIds = new Set();
            list(visual.referenceAlbum.items, 'visualMemory.referenceAlbum.items', (item, path) => {
                if (typeof item.refId !== 'string' || !item.refId || referenceIds.has(item.refId)) fail(path + '.refId', '有效且不重复的参考图片 ID');
                referenceIds.add(item.refId);
                if (typeof item.ownerKey !== 'string' || !item.ownerKey) fail(path + '.ownerKey', '有效的人设归属键');
                if (typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.sha256)) fail(path + '.sha256', '有效的原图 SHA-256');
                if (typeof item.mime !== 'string' || !/^image\//i.test(item.mime)) fail(path + '.mime', '图片 MIME 类型');
                if (!Array.isArray(item.tags) || item.tags.length < 1 || item.tags.some(tag => typeof tag !== 'string' || !tag.trim() || tag.length > 12)) fail(path + '.tags', '非空短标签列表');
                if (typeof item.note !== 'string' || item.note.length > 240) fail(path + '.note', '240 字以内的备注');
                if (typeof item.enabled !== 'boolean') fail(path + '.enabled', '启用状态');
                timestamp(item.createdAt, path + '.createdAt');
                if (item.originalData !== undefined && (typeof item.originalData !== 'string' || !/^data:image\//i.test(item.originalData))) fail(path + '.originalData', '图片数据');
                if (item.thumbnailData !== undefined && item.thumbnailData !== null && (typeof item.thumbnailData !== 'string' || !/^data:image\//i.test(item.thumbnailData))) fail(path + '.thumbnailData', '缩略图数据');
            });
        }
    }
    if (modules.mediaCache !== undefined) {
        object(modules.mediaCache, 'mediaCache');
        if (modules.mediaCache.version !== 1) throw new Error('相册与缓存迁移格式版本不支持');
        for (const key of ['characters', 'groups']) list(modules.mediaCache[key], 'mediaCache.' + key, (item, path) => {
            gallery(item.gallery, path + '.gallery');
            list(item.archives, path + '.archives', (archive, location) => {
                if (!Array.isArray(archive.gallery)) fail(location + '.gallery', '列表');
                gallery(archive.gallery, location + '.gallery');
            }, true);
        }, true);
        if (modules.mediaCache.life !== undefined) {
            if (!globalThis.UvULifeBus) throw new Error('当前版本无法校验生活联动备份');
            globalThis.UvULifeBus.validateBackup(modules.mediaCache.life);
        }
        object(modules.mediaCache.tables, 'mediaCache.tables');
        for (const key of Object.keys(modules.mediaCache.tables)) {
            if (!STORAGE_CACHE_TABLES.includes(key)) throw new Error('缓存包包含不支持的数据表');
            const ids = new Set();
            list(modules.mediaCache.tables[key], 'mediaCache.tables.' + key, (item, path) => {
                if (!['string', 'number'].includes(typeof item.id) || (typeof item.id === 'number' && !Number.isFinite(item.id)) || ids.has(item.id)) throw new Error(path + ' 包含无效或重复 ID');
                ids.add(item.id);
                if (key === 'characterPhotos' && typeof item.charId !== 'string') fail(path + '.charId', '文本');
                if (key === 'workshopHistory' && typeof item.image !== 'string') fail(path + '.image', '文本');
                if (key.startsWith('reader_') && key !== 'reader_books' && typeof item.bookId !== 'string') fail(path + '.bookId', '文本');
                if (key === 'reader_books' && typeof item.title !== 'string') fail(path + '.title', '文本');
                if (key === 'reader_chapters' && typeof item.content !== 'string') fail(path + '.content', '文本');
                if (key === 'workshopIdentityProfiles') {
                    if (!['char', 'user'].includes(item.subjectType) || typeof item.subjectId !== 'string' || item.id !== `${item.subjectType}:${item.subjectId}`) fail(path, '有效的人物锁脸档案身份');
                    if (typeof item.enabled !== 'boolean' || !Number.isInteger(item.revision) || item.revision < 1) fail(path, '有效的锁脸开关与版本');
                    if (!Array.isArray(item.referenceAssetIds) || item.referenceAssetIds.length > 3 || item.referenceAssetIds.some(id => typeof id !== 'string')) fail(path + '.referenceAssetIds', '最多 3 项的图片引用');
                    if (item.primaryAssetId !== null && !item.referenceAssetIds.includes(item.primaryAssetId)) fail(path + '.primaryAssetId', '档案内的主参考图');
                    if (typeof item.anchorTraits !== 'string' || item.anchorTraits.length > 500) fail(path + '.anchorTraits', '最多 500 字的外貌锚点');
                    if (!item.preference || !Number.isFinite(item.preference.strength) || item.preference.strength < 0 || item.preference.strength > 0.88) fail(path + '.preference.strength', '0 到 0.88 的强度');
                }
                if (key === 'workshopIdentityAssets') {
                    if (typeof item.profileId !== 'string' || typeof item.imageData !== 'string' || item.imageData.length > 3 * 1024 * 1024 ||
                        !/^data:image\/(?:webp|png|jpeg);base64,[A-Za-z0-9+/=]+$/i.test(item.imageData)) fail(path, '有效的小型锁脸参考图');
                    const validEdge = edge => Number.isInteger(edge) && edge >= 1 && edge <= 1024;
                    if (!validEdge(item.width) || !validEdge(item.height) || !Number.isInteger(item.bytes) || item.bytes < 1 || item.bytes > 2 * 1024 * 1024) fail(path, '最长边不超过 1024 像素、大小不超过 2 MB 的参考图');
                    if (item.originalPreserved !== undefined && typeof item.originalPreserved !== 'boolean') fail(path + '.originalPreserved', '布尔值');
                    if (item.crop != null) {
                        const { zoom, x, y } = item.crop;
                        const shortEdge = Math.min(item.width, item.height);
                        if (!Number.isFinite(zoom) || zoom < 1 || zoom > 1.8 ||
                            !Number.isFinite(x) || Math.abs(x) > (item.width / shortEdge * zoom - 1) / 2 ||
                            !Number.isFinite(y) || Math.abs(y) > (item.height / shortEdge * zoom - 1) / 2) fail(path + '.crop', '参考图内的有效裁切选区');
                    }
                }
                if (key === 'otomeSaves') {
                    const oldNodes = ['start', 'meet', 'choice', 'book', 'station', 'good', 'end'];
                    const legacySave = item.projectId === 'demo-rain' && ['auto', 1, 2, 3, 4, 5, 6].includes(item.slot) && item.id === item.projectId + ':' + item.slot && item.state && oldNodes.includes(item.state.node) && Number.isFinite(item.state.affection) && Array.isArray(item.state.history) && item.state.history.length <= 1000 && item.state.history.every(entry => entry && oldNodes.includes(entry.node) && Number.isFinite(entry.affection)) && Number.isFinite(item.savedAt);
                    const modernSave = typeof item.projectId === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(item.projectId) && typeof item.runId === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(item.runId) && ['auto', 'quick', 'manual-1', 'manual-2', 'manual-3', 'manual-4', 'manual-5', 'manual-6'].includes(item.slotId) && item.id === `${item.projectId}:${item.runId}:${item.slotId}` && item.schemaVersion === 1 && item.state && item.state.schemaVersion === 1 && item.state.projectId === item.projectId && typeof item.state.nodeId === 'string' && item.state.vars && typeof item.state.vars === 'object' && Array.isArray(item.state.flags) && Array.isArray(item.state.inventory) && item.state.clock && typeof item.state.clock === 'object' && Array.isArray(item.state.history) && item.state.history.length <= 1000 && Number.isFinite(item.savedAt) && Number.isInteger(item.revision) && item.revision > 0;
                    if (!legacySave && !modernSave) fail(path, '有效的文游存档');
                }
                if (key === 'otomeProjects') {
                    const project = Object.fromEntries(['schema', 'metadata', 'assets', 'characters', 'variables', 'flags', 'items', 'routeRules', 'chapters', 'nodes', 'entryNode', 'media', 'settings'].filter(field => Object.hasOwn(item, field)).map(field => [field, item[field]]));
                    if (typeof item.id !== 'string' || item.id !== item.metadata?.id || !globalThis.UvUOtomeEngine?.validateProject(project).valid) fail(path, '有效的 uvuvn-1 文游作品');
                }
                if (key === 'otomePlayerData' && (typeof item.projectId !== 'string' || item.id !== item.projectId || !Array.isArray(item.cgs) || !Array.isArray(item.endings) || item.cgs.some(id => typeof id !== 'string') || item.endings.some(id => typeof id !== 'string'))) fail(path, '有效的文游图鉴记录');
            });
        }
        if (STORAGE_OFFLINE_TABLES.some(name => Object.hasOwn(modules.mediaCache.tables, name))) {
            if (!globalThis.OaoOffline?.store) throw new Error('线下存档验证模块未载入');
            globalThis.OaoOffline.store.validateTables(modules.mediaCache.tables);
        }
        const identityProfiles = modules.mediaCache.tables.workshopIdentityProfiles;
        const identityAssets = modules.mediaCache.tables.workshopIdentityAssets;
        if (identityProfiles || identityAssets) {
            const profiles = new Map((identityProfiles || []).map(profile => [profile.id, profile]));
            const assets = new Map((identityAssets || []).map(asset => [asset.id, asset]));
            for (const profile of identityProfiles || []) {
                if (profile.referenceAssetIds.some(id => !assets.has(id) || assets.get(id).profileId !== profile.id)) throw new Error('锁脸备份存在缺失或归属不匹配的参考图');
            }
            for (const asset of identityAssets || []) if (!profiles.has(asset.profileId)) throw new Error('锁脸备份包含没有对应人物档案的参考图');
        }
    }
    for (const key of ['apiSettings', 'memoryApiSettings', 'vectorMemoryApiSettings', 'memoryCommitmentRuntime', 'environmentSettings', 'minimaxTtsSettings', 'cotSettings', 'customIcons', 'insWidgetSettings', 'homeWidgetSettings', 'themeSettings', 'backupReminderSettings', 'workshopSettings']) {
        if (modules[key] !== undefined) object(modules[key], key);
    }
    if (modules.memoryCommitmentRuntime !== undefined) {
        const runtime = modules.memoryCommitmentRuntime;
        if (runtime.version !== 1) fail('memoryCommitmentRuntime.version', '版本 1');
        timestamp(runtime.lastTriggeredAt, 'memoryCommitmentRuntime.lastTriggeredAt');
        if (runtime.lastTriggeredKey != null) optional(runtime.lastTriggeredKey, 'memoryCommitmentRuntime.lastTriggeredKey', 'string');
        if (runtime.lastTriggeredKey?.length > 400) fail('memoryCommitmentRuntime.lastTriggeredKey', '有界文本');
    }
    if (modules.uvuWallet !== undefined && !globalThis.UvUWalletLedger?.validate(modules.uvuWallet)) fail('uvuWallet', '有效的钱包记录');
    if (modules.vectorMemoryApiSettings) for (const key of ['rewriteUrl', 'rewriteKey', 'rewriteModel']) optional(modules.vectorMemoryApiSettings[key], 'vectorMemoryApiSettings.' + key, 'string');
    if (modules.minimaxTtsSettings !== undefined) {
        const settings = modules.minimaxTtsSettings;
        for (const key of ['endpoint', 'apiKey', 'groupId', 'model', 'voiceId']) optional(settings[key], 'minimaxTtsSettings.' + key, 'string');
        for (const key of ['speed', 'pitch']) optional(settings[key], 'minimaxTtsSettings.' + key, 'number');
        if (settings.director !== undefined) {
            object(settings.director, 'minimaxTtsSettings.director');
            optional(settings.director.enabled, 'minimaxTtsSettings.director.enabled', 'boolean');
            for (const key of ['provider', 'endpoint', 'apiKey', 'model', 'prompt']) optional(settings.director[key], 'minimaxTtsSettings.director.' + key, 'string');
            for (const key of ['contextMessages', 'timeoutSec']) optional(settings.director[key], 'minimaxTtsSettings.director.' + key, 'number');
        }
        const stringList = (value, path, count, length, dictionary = false) => {
            if (value === undefined) return;
            if (!Array.isArray(value) || value.length > count || value.some(x => typeof x !== 'string' || x.length > length || dictionary && !/^[^<>\r\n/]{1,60}\/[^<>\r\n]{1,100}$/.test(x))) fail(path, '有效文本列表');
        };
        stringList(settings.pronunciation, 'minimaxTtsSettings.pronunciation', 100, 160, true);
        if (settings.speech !== undefined) {
            const value = settings.speech, prefix = 'minimaxTtsSettings.speech.'; object(value, 'minimaxTtsSettings.speech');
            for (const key of ['stream', 'autoStream', 'segmented', 'persistentCache', 'latexRead', 'subtitles']) optional(value[key], prefix + key, 'boolean');
            optional(value.language, prefix + 'language', 'string');
            optional(value.normalization, prefix + 'normalization', 'string');
            optional(value.subtitleType, prefix + 'subtitleType', 'string');
            if (value.normalization !== undefined && !['', 'basic', 'quality'].includes(value.normalization)) fail(prefix + 'normalization', '有效语音规范化模式');
            if (value.subtitleType !== undefined && !['sentence', 'word', 'word_streaming'].includes(value.subtitleType)) fail(prefix + 'subtitleType', '有效字幕时间轴类型');
            for (const [key, min, max] of [['cacheMiB', 8, 128], ['cacheDays', 1, 30], ['segmentChars', 300, 2500], ['volume', 0, 10]]) {
                optional(value[key], prefix + key, 'number');
                if (value[key] !== undefined && (value[key] < min || value[key] > max)) fail(prefix + key, `${min}–${max} 范围内数字`);
            }
            stringList(value.favoriteVoices, prefix + 'favoriteVoices', 200, 200);
        }
        if (settings.profiles !== undefined) {
            object(settings.profiles, 'minimaxTtsSettings.profiles');
            for (const [id, value] of Object.entries(settings.profiles)) {
                const prefix = 'minimaxTtsSettings.profiles.' + id; object(value, prefix);
                for (const key of ['voiceId', 'directorMode', 'style']) optional(value[key], prefix + '.' + key, 'string');
                if (value.directorMode !== undefined && !['inherit', 'off'].includes(value.directorMode)) fail(prefix + '.directorMode', '有效导演模式');
                if (value.style !== undefined && !['', 'natural', 'restrained', 'expressive'].includes(value.style)) fail(prefix + '.style', '有效表达风格');
                stringList(value.dictionary, prefix + '.dictionary', 100, 160, true);
            }
        }
    }
    if (modules.mcpSettings !== undefined) {
        if (!window.MCPServices) throw new Error('MCP 模块尚未加载，请刷新页面后导入');
        window.MCPServices.normalize(modules.mcpSettings, true);
    }
    if (modules.musicSettings !== undefined) storagePortableMusicSettings(modules.musicSettings);
    if (modules.musicStats !== undefined && !window.UvUMusicStats) throw new Error('音乐统计模块尚未加载，请刷新后导入');
    if (modules.musicLibrary !== undefined) {
        object(modules.musicLibrary, 'musicLibrary');
        if (!window.UvUMusic) throw new Error('音乐模块未加载，请刷新后导入');
        for (const key of ['favorites', 'recent', 'queue']) list(modules.musicLibrary[key], 'musicLibrary.' + key, track => window.UvUMusic.normalizeTrack(track));
        list(modules.musicLibrary.playlists, 'musicLibrary.playlists', (item, path) => { optional(item.id, path + '.id', 'string'); optional(item.name, path + '.name', 'string'); list(item.tracks, path + '.tracks', track => window.UvUMusic.normalizeTrack(track)); });
    }
    if (modules.calendarData !== undefined) {
        if (!window.UvUCalendar) throw new Error('日历模块未就绪，请刷新后重试');
        window.UvUCalendar.validate(modules.calendarData);
    }
    if (modules.environmentSettings !== undefined) {
        const e = modules.environmentSettings;
        optional(e.enabled, 'environmentSettings.enabled', 'boolean'); optional(e.service, 'environmentSettings.service', 'string');
        optional(e.temperatureUnit, 'environmentSettings.temperatureUnit', 'string'); optional(e.timeFormat, 'environmentSettings.timeFormat', 'string'); optional(e.locationLanguage, 'environmentSettings.locationLanguage', 'string');
        if (e.temperatureUnit !== undefined && !['C', 'F'].includes(e.temperatureUnit)) fail('environmentSettings.temperatureUnit', 'C 或 F');
        if (e.timeFormat !== undefined && !['12h', '24h'].includes(e.timeFormat)) fail('environmentSettings.timeFormat', '12h 或 24h');
        if (e.locationLanguage !== undefined && !['zh', 'en'].includes(e.locationLanguage)) fail('environmentSettings.locationLanguage', 'zh 或 en');
        environmentLocation(e.userLocation, 'environmentSettings.userLocation');
        if (e.mcp !== undefined) {
            object(e.mcp, 'environmentSettings.mcp');
            optional(e.mcp.url, 'environmentSettings.mcp.url', 'string'); optional(e.mcp.token, 'environmentSettings.mcp.token', 'string');
            if (e.mcp.tools !== undefined) {
                object(e.mcp.tools, 'environmentSettings.mcp.tools');
                Object.entries(e.mcp.tools).forEach(([name, tool]) => {
                    object(tool, 'environmentSettings.mcp.tools.' + name);
                    optional(tool.name, 'environmentSettings.mcp.tools.' + name + '.name', 'string');
                    optional(tool.args, 'environmentSettings.mcp.tools.' + name + '.args', 'string');
                });
            }
        }
    }
    for (const key of ['apiPresets', 'cotPresets', 'myPersonaPresets', 'bubbleCssPresets', 'globalCssPresets', 'fontPresets', 'statusBarPresets', 'themePresets', 'soundPresets', 'galleryPresets', 'chatFolders', 'workshopLlmPresets', 'workshopPromptPresets', 'widgetTemplates', 'addedWidgets']) list(modules[key], key, () => {});
    list(modules.cotPresets, 'cotPresets', (preset, location) => {
        list(preset.items, location + '.items', (item, itemPath) => {
            for (const key of ['id', 'name', 'content', 'role']) optional(item[key], itemPath + '.' + key, 'string');
            for (const key of ['enabled', 'locked']) optional(item[key], itemPath + '.' + key, 'boolean');
        });
    });
    for (const key of ['wallpaper', 'globalCss', 'fontUrl', 'homeSignature', 'moreProfileCardBg', 'homeScreenMode']) optional(modules[key], key, 'string');
    if (modules.homeLayoutOrder !== undefined && (!Array.isArray(modules.homeLayoutOrder) || modules.homeLayoutOrder.some(id => typeof id !== 'string'))) fail('homeLayoutOrder', '文本列表');
    if (modules.homeLayoutPages !== undefined && modules.homeLayoutPages !== null && (!Array.isArray(modules.homeLayoutPages) || modules.homeLayoutPages.some(page => !Array.isArray(page) || page.some(id => typeof id !== 'string')))) fail('homeLayoutPages', '页面列表');
    if (modules.homeLayoutSlots !== undefined && modules.homeLayoutSlots !== null) {
        object(modules.homeLayoutSlots, 'homeLayoutSlots');
        const visible = new Set(modules.homeLayoutPages?.flat() || []);
        if (Object.entries(modules.homeLayoutSlots).some(([id, slot]) => !visible.has(id) || !Number.isInteger(slot) || slot < 0 || slot >= 24)) fail('homeLayoutSlots', '主页格位');
    }
}

// 1900 contact-only exports emptied the mirrors but left the active archive intact.
function storageLegacyConflict(chat, options) {
    if (options.hasCategories || chat.history?.length !== 0 || chat.callHistory?.length !== 0) return 0;
    const data = chat.archives?.find(item => item.id === chat.activeArchiveId)?.data;
    return (data?.history?.length || 0) + (data?.callHistory?.length || 0);
}

function storageNeedsStoryArchive(local, incoming) {
    if (!local || incoming.activeArchiveId || incoming.archives?.length || incoming.memoryJournals ||
        !Array.isArray(incoming.history) || (!Array.isArray(incoming.callHistory) && !Array.isArray(incoming.gallery) &&
            !Object.hasOwn(incoming, 'name')) ||
        Object.keys(incoming).some(key => !['id', 'name', 'history', 'callHistory', 'gallery'].includes(key))) return false;
    // A complete matching prefix is a continuation. Shorter or divergent stories need their own context.
    if (local.history?.length) return !local.history.every((message, index) => {
        const next = incoming.history[index];
        return message.id && message.id === next?.id && message.role === next.role &&
            message.content === next.content && message.timestamp === next.timestamp;
    });
    return Boolean(local.memoryJournals?.length || local.statusPanel?.history?.length ||
        local.statusPanel?.currentStatusRaw || local.statusPanel?.currentStatusHtml || local.callHistory?.length);
}

function storageStartStoryArchive(chat) {
    chat.archives = (chat.archives || []).map(archive => ({ ...archive }));
    syncChatActiveArchive(chat);
    const now = Date.now();
    chat.activeArchiveId = createArchiveId();
    chat.archives.push({ id: chat.activeArchiveId, name: '旧版聊天导入', createdAt: now, updatedAt: now, origin: null, data: {} });
    // Staging is shallow. Isolate the nested settings modified by the normal new-archive reset.
    for (const key of ['statusPanel', 'autoReply', 'avatarAutonomy', 'friendRelationship']) {
        if (chat[key]) chat[key] = storageClone(chat[key]);
    }
    resetArchiveRuntime(chat);
}

function storageMergeChats(targets, incoming, contacts, chats, options = {}) {
    if (!Array.isArray(incoming)) return;
    incoming.forEach(imported => {
        if (!imported || typeof imported.id !== 'string') throw new Error('角色或群聊数据无效');
        let target = targets.find(item => item.id === imported.id);
        if (chats && !options.continueLegacyStory && storageNeedsStoryArchive(target, imported)) storageStartStoryArchive(target);
        const conflict = chats && storageLegacyConflict(imported, options);
        const preserveLocal = conflict && target && !options.useLegacyArchive && !options.useLegacyEmpty;
        if (!target && !contacts) return;
        if (!target) { target = { id: imported.id, history: [], callHistory: [], memoryJournals: [] }; targets.push(target); }
        if (contacts) {
            const contact = storageContactData(imported);
            if (contact.avatar !== undefined && contact.avatar !== target.avatar && contact.avatarChangeHistory === undefined) {
                delete target.avatarChangeHistory;
                delete target.avatarPrevious;
            }
            if (contact.statusPanel) contact.statusPanel = { ...target.statusPanel, ...contact.statusPanel };
            Object.assign(target, contact);
        }
        if (!chats || preserveLocal) return;
        const applyRuntime = (destination, source, archiveId) => {
            const data = storageRuntimeData(source, { includeMomentCards: contacts && chats && !!archiveId, archiveId });
            // An old restored history must not inherit the previous local scene.
            if (source.history !== undefined) {
                if (source.sceneMode === undefined) delete destination.sceneMode;
                if (source.sceneDraft === undefined) delete destination.sceneDraft;
                if (source.memoryContinuity === undefined) delete destination.memoryContinuity;
                if (data.momentChatCards === undefined) delete destination.momentChatCards;
                if (data.momentChatCardsEnabled === undefined) delete destination.momentChatCardsEnabled;
            }
            if (Array.isArray(data.memoryJournals)) data.memoryJournals = data.memoryJournals.map(journal =>
                journal.range ? journal : { ...journal, range: { start: 0, end: 0 } });
            // Old backups have no index. Never pair newly restored history with
            // vectors from a different local story; the derived cache rebuilds lazily.
            if (source.history !== undefined && source.memoryVectorIndex === undefined) data.memoryVectorIndex = {};
            if (data.statusPanel) data.statusPanel = { ...destination.statusPanel, ...data.statusPanel };
            Object.assign(destination, data);
        };
        if (Array.isArray(imported.archives) && imported.archives.length) {
            const previous = target.archives || [];
            const localActiveId = target.activeArchiveId;
            const archives = imported.archives.map(archive => {
                const existing = previous.find(item => item.id === archive.id);
                const local = archive.id === localActiveId ? target : existing?.data;
                const data = contacts ? storageContactData(archive.data || {}, { archive: true }) :
                    local === target
                        ? { ...storageContactData(target, { archive: true }), ...storageRuntimeData(target) }
                        : local ? { ...local } : storageContactData(target, { archive: true });
                applyRuntime(data, archive.data || {}, archive.id);
                if (contacts && archive.data?.statusPanel) data.statusPanel = storageClone(archive.data.statusPanel);
                if (local?.gallery !== undefined) data.gallery = local.gallery;
                return { ...storageClone(archive), data };
            });
            previous.forEach(archive => { if (!archives.some(item => item.id === archive.id)) archives.push(archive); });
            target.archives = archives;
            const requested = contacts ? imported.activeArchiveId : localActiveId;
            target.activeArchiveId = [requested, imported.activeArchiveId].find(id => archives.some(item => item.id === id)) ?? archives[0].id;
            if (contacts || imported.archives.some(archive => archive.id === target.activeArchiveId)) {
                const active = archives.find(item => item.id === target.activeArchiveId).data;
                applyRuntime(target, active, target.activeArchiveId);
                // syncChatActiveArchive will persist this mirror, even when media was not selected.
                target.gallery = active.gallery ?? [];
            }
            if (!contacts && localActiveId && target.activeArchiveId !== imported.activeArchiveId) return;
        }
        if (conflict && !options.useLegacyEmpty) return;
        applyRuntime(target, imported, target.activeArchiveId === imported.activeArchiveId ? imported.activeArchiveId : undefined);
    });
}
async function storageExportFonts(fontRows) {
    if (!dexieDB?.customFonts) return [];
    const fonts = fontRows || await dexieDB.customFonts.toArray();
    return Promise.all(fonts.filter(font => font.file).map(async font => ({ id: font.id, timestamp: font.timestamp,
        name: font.file.name || font.id, type: font.file.type || 'application/octet-stream',
        dataUrl: await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(font.file); }) })));
}

function storageCaptureMediaGalleries(snapshot = db) {
    const galleries = chat => ({ id: chat.id, gallery: storageClone(chat.gallery || []),
        archives: (chat.archives || []).map(archive => ({ id: archive.id,
            gallery: storageClone((archive.id === chat.activeArchiveId ? chat : archive.data)?.gallery || []) })) });
    return { characters: snapshot.characters.map(galleries), groups: snapshot.groups.map(galleries) };
}

async function storageCapturePortableTables(selection = {}) {
    const names = [
        ...storageSelectedCacheTables(selection).filter(key => dexieDB?.[key]),
        ...(selection.fonts && dexieDB?.customFonts ? ['customFonts'] : [])
    ];
    const result = {};
    if (!names.length) return result;
    const tables = names.map(name => dexieDB[name]);
    await dexieDB.transaction('r', tables, async () => {
        for (const name of names) result[name] = await dexieDB[name].toArray();
    });
    return result;
}

async function storageBlobToDataUrl(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    return `data:${blob.type || 'image/webp'};base64,${btoa(binary)}`;
}

function storageDataUrlToBlob(dataUrl) {
    const match = String(dataUrl || '').match(/^data:(image\/(?:webp|png|jpeg));base64,([A-Za-z0-9+/=]+)$/i);
    if (!match) throw new Error('锁脸参考图备份格式无效');
    const binary = atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return new Blob([bytes], { type: match[1].toLowerCase() });
}

async function storageExportMediaCache(snapshot = db, tableSnapshot, gallerySnapshot, selection = { other: true }) {
    const tables = {};
    const galleries = selection.other ? (gallerySnapshot || storageCaptureMediaGalleries(snapshot)) : { characters: [], groups: [] };
    const result = { version: 1, ...galleries, tables };
    if (selection.other && globalThis.UvULifeBus && dexieDB?.lifeEvents) result.life = await globalThis.UvULifeBus.exportData();
    const names = storageSelectedCacheTables(selection).filter(key => dexieDB?.[key]);
    // Current cache tables store JSON and data URLs; never silently drop a future Blob field.
    const assertPortable = value => {
        if ((typeof Blob !== 'undefined' && value instanceof Blob) || value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
            throw new Error('缓存中包含暂不支持的二进制字段，请保留原设备数据');
        }
        if (value && typeof value === 'object') Object.values(value).forEach(assertPortable);
    };
    if (tableSnapshot) {
        for (const key of names) {
            let rows = tableSnapshot[key] || [];
            if (key === 'workshopIdentityAssets') {
                rows = await Promise.all(rows.map(async asset => {
                    const { blob, ...metadata } = asset;
                    if (!(blob instanceof Blob)) throw new Error('锁脸参考图资产缺少有效图片，请保留原设备数据');
                    return { ...metadata, imageData: await storageBlobToDataUrl(blob) };
                }));
            }
            rows.forEach(assertPortable);
            tables[key] = rows;
        }
    } else if (names.length) {
        const rowsByName = await dexieDB.transaction('r', names.map(key => dexieDB[key]), async () =>
            Promise.all(names.map(key => dexieDB[key].toArray())));
        for (const [index, key] of names.entries()) {
            let rows = rowsByName[index];
            if (key === 'workshopIdentityAssets') {
                rows = await Promise.all(rows.map(async asset => {
                    const { blob, ...metadata } = asset;
                    if (!(blob instanceof Blob)) throw new Error('锁脸参考图资产缺少有效图片，请保留原设备数据');
                    return { ...metadata, imageData: await storageBlobToDataUrl(blob) };
                }));
            }
            rows.forEach(assertPortable); tables[key] = rows;
        }
    }
    return result;
}

function storageCinemaModule() {
    return globalThis.UvUCinemaBackup?.();
}

async function storageExportCinemaModule(modules) {
    const cinema = await storageCinemaModule();
    const snapshot = await cinema?.exportCinema({ existingOnly: true });
    if (snapshot) modules.cinema = snapshot;
}

async function storageBuildRecoveryBackup(selection) {
    const modules = {};
    const options = { includeCredentials: true, includeVectorIndex: true, socialWarnings: [] };
    const capturedAt = new Date().toISOString();

    if (selection.chats || selection.contacts) {
        modules.characters = db.characters.map((chat, index) => storageExportChat(chat, selection.contacts, selection.chats,
            { ...options, path: `characters[${index}]` }));
        modules.groups = db.groups.map((chat, index) => storageExportChat(chat, selection.contacts, selection.chats,
            { ...options, path: `groups[${index}]` }));
    }
    if (selection.worldbooks) {
        modules.worldBooks = storageClone(db.worldBooks);
        modules.worldBookBindingPresets = storageClone(db.worldBookBindingPresets || []);
    }
    if (selection.personas) for (const key of STORAGE_IMPORT_CATEGORY_KEYS.personas) modules[key] = storageClone(db[key]);
    if (selection.wallpapers) {
        for (const key of ['wallpaper', 'bubbleCssPresets', 'globalCss', 'globalCssPresets', 'myStickers', 'moreProfileCardBg', 'themeSettings', 'themePresets'])
            if (db[key] !== undefined) modules[key] = storageClone(db[key]);
    }
    if (selection.fonts) for (const key of STORAGE_IMPORT_CATEGORY_KEYS.fonts) if (db[key] !== undefined) modules[key] = storageClone(db[key]);
    if (selection.settings) for (const key of STORAGE_IMPORT_SETTING_KEYS) if (db[key] !== undefined) modules[key] = storageClone(db[key]);
    if (selection.visualMemory && globalThis.UvUVisualMemory) modules.visualMemory = await globalThis.UvUVisualMemory.exportBackup(true);

    const mediaSelection = selection.replaceAll ? { ...selection, other: true, otome: true } : selection;
    const gallerySnapshot = mediaSelection.other ? storageCaptureMediaGalleries(db) : null;
    const portableRows = await storageCapturePortableTables(mediaSelection);
    if (mediaSelection.other || mediaSelection.otome || mediaSelection.offline) modules.mediaCache = await storageExportMediaCache(db, portableRows, gallerySnapshot, mediaSelection);
    if ((selection.other || selection.replaceAll) && typeof document !== 'undefined') await storageExportCinemaModule(modules);
    if (selection.fonts) modules.customFonts = await storageExportFonts(portableRows.customFonts || []);
    if (selection.chats && typeof VectorMemoryTools !== 'undefined') await VectorMemoryTools.portableExport(modules);
    if (typeof storageApplyExportOptions === 'function') Object.assign(modules, storageApplyExportOptions(modules, options));

    return {
        version: appVersion,
        timestamp: capturedAt,
        modules,
        backupManifest: {
            version: 1,
            categories: Object.keys(selection).filter(key => selection[key]),
            includeCredentials: true,
            includeVectorIndex: true,
            resources: 'external-links-preserved',
            recoveryCopy: true,
            capturedAt
        }
    };
}

async function storageDownloadRecoveryCopy(selection, controls) {
    if (typeof URL?.createObjectURL !== 'function' || typeof document?.createElement !== 'function' || !document.body?.appendChild)
        throw new Error('无法创建本机恢复副本，已停止导入');

    controls?.progress('正在读取当前数据并生成导入前恢复副本…');
    const recovery = await storageBuildRecoveryBackup(selection);
    const jsonStream = storageJsonStream(recovery);
    const blob = jsonStream ? await new Response(jsonStream).blob() : new Blob([JSON.stringify(recovery)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    try {
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `UwU_PreImport_Recovery_${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
    } catch (error) {
        URL.revokeObjectURL(url);
        throw new Error('恢复副本下载未能启动，已停止导入：' + error.message);
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);

    if (typeof window.confirm !== 'function' || !window.confirm('已发起导入前恢复副本下载。请确认文件已保存到本机，再继续覆盖所选数据。此文件可能包含聊天内容和 API 密钥，请妥善保管。\n\n确认已保存并继续导入？'))
        throw Object.assign(new Error('未确认恢复副本已保存，导入已取消且未写入数据。'), { name: 'AbortError' });
}

function storageBackupImportKeys(selection) {
    return ['_uvuBackup', ...(selection.replaceAll ? ['_exportVersion', '__chunks__'] : []),
        ...(selection.contacts || selection.chats ? ['characters', 'groups'] : []),
        ...(selection.worldbooks ? ['worldBooks'] : []), ...(selection.wallpapers ? ['myStickers'] : []),
        ...(selection.fonts ? ['customFonts'] : []), ...(selection.visualMemory ? ['visualMemory'] : []), ...(selection.other || selection.replaceAll ? ['mediaCache', 'cinema'] : selection.otome || selection.offline ? ['mediaCache'] : []),
        ...Object.entries(STORAGE_IMPORT_CATEGORY_KEYS).flatMap(([category, items]) => selection[category] ? items : [])];
}
async function storageReadBackup(file, selection, { signal, onProgress, onMetadata } = {}) {
    const cancelled = () => Object.assign(new Error('备份导入已取消'), { name: 'AbortError' });
    if (signal?.aborted) throw cancelled();
    if (/\.ee$/i.test(file.name) && typeof DecompressionStream !== 'function') {
        throw new Error('当前浏览器不支持解压 .ee 备份，请升级浏览器，或使用原设备导出 .json 备份后导入');
    }
    if (typeof Worker === 'function') {
        const keys = storageBackupImportKeys(selection);
        return new Promise((resolve, reject) => {
            let worker;
            try { worker = new Worker('js/modules/storage_backup_worker.js?v=202612-audit-metadata'); }
            catch (_) { reject(new Error('备份后台解析无法启动，请检查浏览器或网站脚本策略')); return; }
            let settled = false;
            const finish = () => { settled = true; worker.terminate(); clearTimeout(timer); signal?.removeEventListener('abort', abort); };
            const abort = () => { if (!settled) { finish(); reject(cancelled()); } };
            const timer = setTimeout(() => { finish(); reject(new Error('备份解析超时，请按类别拆分后重试')); }, 180000);
            worker.onmessage = event => {
                if (settled) return;
                if (event.data.progress) { onProgress?.(event.data.progress); return; }
                finish();
                if (event.data.error) reject(new Error(event.data.error)); else {
                    onMetadata?.(event.data.metadata);
                    resolve(event.data.modules);
                }
            };
            worker.onerror = () => { finish(); reject(new Error('备份后台解析失败，请检查文件或按类别拆分')); };
            signal?.addEventListener('abort', abort, { once: true });
            if (signal?.aborted) { abort(); return; }
            try { worker.postMessage({ file, keys, progress: !!onProgress, fullRestore: selection.replaceAll === true }); }
            catch (_) { finish(); reject(new Error('无法将备份文件交给后台解析')); }
        });
    }
    if (file.size > 8 * 1024 * 1024) throw new Error('当前浏览器不支持后台解析，请升级浏览器或导入小于 8 MB 的分类备份');
    const signature = new Uint8Array(await file.slice(0, 2).arrayBuffer());
    const compressed = signature[0] === 0x1f && signature[1] === 0x8b || /\.ee$/i.test(file.name);
    if (compressed && typeof DecompressionStream !== 'function') throw new Error('当前浏览器不支持解压 .ee 备份，请使用 .json 备份');
    let text;
    if (compressed) {
        const reader = file.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
        const parts = []; let bytes = 0;
        try {
            while (true) {
                const { value, done } = await reader.read(); if (done) break;
                bytes += value.byteLength;
                if (bytes > 8 * 1024 * 1024) { await reader.cancel(); throw new Error('当前浏览器不支持大备份后台解析，请升级浏览器或拆分备份'); }
                parts.push(value);
            }
            text = await new Blob(parts).text();
        } finally { reader.releaseLock(); }
    } else text = await file.text();
    if (signal?.aborted) throw cancelled();
    const imported = JSON.parse(text);
    const modules = imported?.modules ?? imported;
    let integrityResult = { status: 'absent', verified: 0 };
    if (imported?.backupManifest && Object.hasOwn(imported.backupManifest, 'integrity')) {
        if (!globalThis.UvUBackupIntegrity) throw new Error('完整性校验模块未加载，请刷新后重试');
        const keys = storageBackupImportKeys(selection), selected = Object.fromEntries(Object.entries(modules).filter(([key]) => keys.includes(key)));
        const result = await globalThis.UvUBackupIntegrity.verify(selected, imported.backupManifest.integrity, { signal, keys, onProgress });
        integrityResult = { status: 'verified', verified: result.verified };
    }
    if (selection.replaceAll && imported?.modules && typeof imported.modules === 'object') modules._exportVersion = '3.0';
    const availableModuleKeys = Object.keys(imported?.modules ?? imported ?? {}).filter(key => !['_exportVersion', '__chunks__'].includes(key));
    onMetadata?.({ appVersion: imported?.version, timestamp: imported?.timestamp, backupManifest: imported?.backupManifest,
        availableModuleKeys, integrity: integrityResult, fileName: file.name, fileSize: file.size, decodedBytes: file.size });
    return modules;
}
async function storageImportFonts(fonts) {
    if (!Array.isArray(fonts) || !fonts.length) return;
    if (!dexieDB?.customFonts) throw new Error('字体数据库尚未就绪');
    for (const font of fonts) {
        if (typeof font.id !== 'string' || typeof font.dataUrl !== 'string' || !/^data:[^,]*;base64,/.test(font.dataUrl)) throw new Error('备份字体数据无效');
        const bytes = Uint8Array.from(atob(font.dataUrl.slice(font.dataUrl.indexOf(',') + 1)), char => char.charCodeAt(0));
        await dexieDB.customFonts.put({ id: font.id, timestamp: font.timestamp, file: new File([bytes], font.name || font.id, { type: font.type || 'application/octet-stream' }) });
    }
}

async function storagePersistImportedSelection(selection, modules, pending) {
    const includeChats = selection.chats || selection.contacts || selection.other && !!modules.mediaCache;
    const hasChatData = Array.isArray(pending.characters) || Array.isArray(pending.groups);
    const hasWorldBooks = selection.worldbooks && Array.isArray(modules.worldBooks);
    const hasStickers = selection.wallpapers && Array.isArray(modules.myStickers);
    const hasFonts = selection.fonts && Array.isArray(modules.customFonts) && (selection.replaceAll || modules.customFonts.length > 0);
    const hasVisualMemory = selection.visualMemory && modules.visualMemory;
    const hasReferenceAlbum = hasVisualMemory && modules.visualMemory.referenceAlbum;
    if (hasVisualMemory && (!dexieDB.visualMedia || !dexieDB.visualShares || (hasReferenceAlbum && !dexieDB.visualReferenceAlbum))) {
        throw new Error('当前版本缺少视觉记忆或参考相册数据表，未导入任何数据');
    }
    const selectedSettingKeys = Object.entries(STORAGE_IMPORT_CATEGORY_KEYS)
        .flatMap(([category, keys]) => selection[category] ? keys : [])
        .filter(key => modules[key] !== undefined);

    const lifeBackup = selection.other || selection.replaceAll ? modules.mediaCache?.life : null;
    if (lifeBackup && (!dexieDB.lifeEvents || !dexieDB.lifeReceipts || !dexieDB.lifeDedupe)) {
        throw new Error('当前版本缺少生活联动数据表，未导入任何数据');
    }
    const tables = [];
    if (lifeBackup) tables.push(dexieDB.lifeEvents, dexieDB.lifeReceipts, dexieDB.lifeDedupe, dexieDB.globalSettings);
    if (includeChats && hasChatData) tables.push(dexieDB.characters, dexieDB.groups);
    if (hasWorldBooks) tables.push(dexieDB.worldBooks);
    if (hasStickers) tables.push(dexieDB.myStickers);
    if (hasFonts) tables.push(dexieDB.customFonts);
    if (hasVisualMemory) tables.push(dexieDB.visualMedia, dexieDB.visualShares, ...(hasReferenceAlbum ? [dexieDB.visualReferenceAlbum] : []));
    if (selectedSettingKeys.length) tables.push(dexieDB.globalSettings);
    const cacheTables = modules.mediaCache ? storageSelectedCacheTables(selection, Object.keys(modules.mediaCache.tables)) : [];
    if (selection.replaceAll && modules.mediaCache && dexieDB.workshopIdentityProfiles && dexieDB.workshopIdentityAssets) {
        for (const name of ['workshopIdentityProfiles', 'workshopIdentityAssets']) if (!cacheTables.includes(name)) cacheTables.push(name);
    }
    for (const name of cacheTables) {
        if (!dexieDB[name]) throw new Error('当前版本缺少缓存数据表：' + name);
        tables.push(dexieDB[name]);
    }
    if (!tables.length) return;

    const putBatches = async (table, records, size = 16) => {
        for (let offset = 0; offset < records.length; offset += size) await table.bulkPut(records.slice(offset, offset + size));
    };

    await dexieDB.transaction('rw', tables, async () => {
        // Validate against this page's last loaded/saved version inside the same write transaction.
        if (typeof assertPersistedRecordsCurrent === 'function') {
            if (includeChats && hasChatData) for (const key of ['characters', 'groups']) {
                if (!pending[key]) continue;
                const ids = new Set([...(selection.contacts || selection.chats ? modules[key] || [] : []), ...(selection.other ? modules.mediaCache?.[key] || [] : [])].map(chat => chat.id));
                await assertPersistedRecordsCurrent(dexieDB[key], pending[key].filter(chat => ids.has(chat.id)), 'id', selection.replaceAll === true);
            }
            if (hasWorldBooks) await assertPersistedRecordsCurrent(dexieDB.worldBooks, pending.worldBooks, 'id', true);
            if (hasStickers) await assertPersistedRecordsCurrent(dexieDB.myStickers, pending.myStickers, 'id', true);
            if (selectedSettingKeys.length) await assertPersistedRecordsCurrent(dexieDB.globalSettings, selectedSettingKeys.map(key => ({ key, value: pending[key] })), 'key');
        }
        if (includeChats && hasChatData) {
            for (const key of ['characters', 'groups']) {
                if (!pending[key]) continue;
                const ids = new Set([...(selection.contacts || selection.chats ? modules[key] || [] : []),
                    ...(selection.other ? modules.mediaCache?.[key] || [] : [])].map(chat => chat.id));
                const changed = pending[key].filter(chat => ids.has(chat.id));
                if (typeof syncChatActiveArchive === 'function') changed.forEach(chat => {
                    // 当前存档同步会替换 archive.data，先隔离存档外壳，失败时不触及原对象。
                    if (chat.archives) chat.archives = chat.archives.map(archive => ({ ...archive }));
                    syncChatActiveArchive(chat);
                });
                if (selection.replaceAll) await dexieDB[key].clear();
                if (changed.length) await putBatches(dexieDB[key], changed, 1);
                if (typeof stagePersistedRecords === 'function') {
                    if (selection.replaceAll && typeof stagePersistedReplacement === 'function') stagePersistedReplacement(dexieDB[key], changed);
                    else stagePersistedRecords(dexieDB[key], changed);
                }
            }
        }
        if (hasWorldBooks) {
            await dexieDB.worldBooks.clear();
            await putBatches(dexieDB.worldBooks, pending.worldBooks);
            if (typeof stagePersistedReplacement === 'function') stagePersistedReplacement(dexieDB.worldBooks, pending.worldBooks);
        }
        if (hasStickers) {
            await dexieDB.myStickers.clear();
            await putBatches(dexieDB.myStickers, pending.myStickers);
            if (typeof stagePersistedReplacement === 'function') stagePersistedReplacement(dexieDB.myStickers, pending.myStickers);
        }
        if (hasFonts) {
            if (selection.replaceAll) await dexieDB.customFonts.clear();
            await storageImportFonts(modules.customFonts);
        }
        if (hasVisualMemory) {
            const payload = modules.visualMemory;
            if (!globalThis.UvUVisualMemory?.replaceBackup) throw new Error('视觉记忆导入模块尚未初始化');
            await globalThis.UvUVisualMemory.replaceBackup(payload);
        }
        for (const name of cacheTables) {
            // Cache IDs and reader relationships form a snapshot; replace selected tables atomically.
            await dexieDB[name].clear();
            let rows = modules.mediaCache.tables[name] || [];
            // Replacing a snapshot must invalidate even windows opened on that exact version.
            if (name === 'offlineStories') {
                rows = rows.map(row => ({ ...row, stamp: globalThis.OaoOffline.store.id() }));
            }
            if (name === 'workshopIdentityAssets') {
                rows = rows.map(({ imageData, ...metadata }) => ({
                    ...metadata,
                    blob: storageDataUrlToBlob(imageData),
                    mime: imageData.slice(5, imageData.indexOf(';'))
                }));
            }
            if (rows.length) await putBatches(dexieDB[name], rows);
        }
        if (lifeBackup) {
            await dexieDB.lifeEvents.clear(); await dexieDB.lifeReceipts.clear(); await dexieDB.lifeDedupe.clear();
            await dexieDB.globalSettings.filter(row => row.key === 'lifeBusSettings' || row.key.startsWith('life-day:') || row.key.startsWith('life-community:')).delete();
            if (lifeBackup.events.length) await dexieDB.lifeEvents.bulkPut(lifeBackup.events);
            if (lifeBackup.receipts.length) await dexieDB.lifeReceipts.bulkPut(lifeBackup.receipts);
            if (lifeBackup.dedupe.length) await dexieDB.lifeDedupe.bulkPut(lifeBackup.dedupe);
            if (lifeBackup.states.length) await dexieDB.globalSettings.bulkPut(lifeBackup.states);
        }
        await Promise.all(selectedSettingKeys.map(key => dexieDB.globalSettings.put({ key, value: pending[key] })));
        if (typeof stagePersistedRecords === 'function') stagePersistedRecords(dexieDB.globalSettings, selectedSettingKeys.map(key => ({ key, value: pending[key] })), 'key');
    });
}

async function storageCommitImport(selection, modules) {
    storageValidateModules(modules);
    const commit = async () => {
        const pending = storagePrepareImport(selection, modules);
        await storagePersistImportedSelection(selection, modules, pending);
        // Nested transactions resolve before the outer transaction commits; expose restored data only on commit.
        const apply = () => {
            Object.assign(db, pending);
            if ((selection.offline ?? selection.replaceAll) && modules.mediaCache?.tables?.offlineStories) {
                globalThis.OaoOffline?.continuity?.restored();
                globalThis.OaoOffline?.store.refresh(true).catch(error => console.warn('线下索引更新失败', error.message));
            }
            if (selection.replaceAll && modules.mediaCache?.life) {
                globalThis.UvULifeBus?.reloadSettings().catch(error => console.warn('跨 App 联动设置未刷新:', error.message));
            }
        };
        if (typeof afterDataPersistenceCommit === 'function') afterDataPersistenceCommit(apply);
        else apply();
    };
    return runDataPersistence(commit);
}

// --- 导出逻辑 ---
async function handleExport() {
    if (storageBackupBusy) return;
    const exportSelection = { ...selectedModules };
    if (!Object.values(exportSelection).some(v => v)) {
        showToast('请至少选择一项要导出的数据');
        return;
    }

    const exportBtn = document.getElementById('storage-export-btn');
    const exportText = document.getElementById('storage-export-text');
    const format = document.getElementById('storage-export-format')?.value || 'ee';
    const exportOptions = { includeCredentials: document.getElementById('storage-export-purpose')?.value !== 'share' && document.getElementById('storage-export-credentials')?.checked !== false,
        includeVectorIndex: document.getElementById('storage-export-vector-index')?.checked !== false, socialWarnings: [] };
    const includeIntegrity = document.getElementById('storage-export-integrity')?.checked === true;
    storageBackupBusy = true;
    exportBtn.disabled = true;
    exportText.textContent = '处理中...';

    try {
        let exportData = {
            version: appVersion,
            timestamp: new Date().toISOString(),
            modules: {}
        };

        // 1. Chats & Contacts
        if (exportSelection.chats || exportSelection.contacts) {
            exportData.modules.characters = [];
            exportData.modules.groups = [];

            exportData.modules.characters = db.characters.map((chat, index) => storageExportChat(chat, exportSelection.contacts, exportSelection.chats, { ...exportOptions, path: `characters[${index}]` }));
            exportData.modules.groups = db.groups.map((chat, index) => storageExportChat(chat, exportSelection.contacts, exportSelection.chats, { ...exportOptions, path: `groups[${index}]` }));
        }

        // 2. Worldbooks
        if (exportSelection.worldbooks) {
            exportData.modules.worldBooks = db.worldBooks;
            exportData.modules.worldBookBindingPresets = db.worldBookBindingPresets || [];
        }

        // 3. Personas
        if (exportSelection.personas) {
            exportData.modules.myPersonaPresets = db.myPersonaPresets;
            exportData.modules.homeSignature = db.homeSignature;
            exportData.modules.activePersonaId = db.activePersonaId;
        }

        // 4. Wallpapers
        if (exportSelection.wallpapers) {
            exportData.modules.wallpaper = db.wallpaper;
            exportData.modules.bubbleCssPresets = db.bubbleCssPresets;
            exportData.modules.globalCss = db.globalCss;
            exportData.modules.globalCssPresets = db.globalCssPresets;
            exportData.modules.myStickers = db.myStickers;
            exportData.modules.moreProfileCardBg = db.moreProfileCardBg;
            exportData.modules.themeSettings = db.themeSettings;
            exportData.modules.themePresets = db.themePresets;
        }

        // 5. Fonts
        if (exportSelection.fonts) {
            exportData.modules.fontUrl = db.fontUrl;
            exportData.modules.fontPresets = db.fontPresets;
        }

        // 6. Settings
        if (exportSelection.settings) {
            STORAGE_IMPORT_SETTING_KEYS.forEach(key => {
                exportData.modules[key] = db[key];
            });
        }
        if (exportSelection.visualMemory && globalThis.UvUVisualMemory) {
            exportData.modules.visualMemory = await globalThis.UvUVisualMemory.exportBackup(
                document.getElementById('storage-export-visual-originals')?.checked === true);
        }

        // Freeze selected ordinary data before any asynchronous cache/font reads.
        // Chats are already projected and cloned; avoid duplicating their large histories.
        for (const key of Object.keys(exportData.modules)) {
            if (key !== 'characters' && key !== 'groups') exportData.modules[key] = storageClone(exportData.modules[key]);
        }
        const gallerySnapshot = exportSelection.other ? storageCaptureMediaGalleries(db) : null;
        const portableRows = await storageCapturePortableTables(exportSelection);
        await Promise.all([
            // Media captures live galleries synchronously before any external
            // index hydration can yield or switch the active archive.
            exportSelection.other || exportSelection.otome || exportSelection.offline ? storageExportMediaCache(db, portableRows, gallerySnapshot, exportSelection).then(cache => { exportData.modules.mediaCache = cache; }) : undefined,
            exportSelection.fonts ? storageExportFonts(portableRows.customFonts || []).then(fonts => { exportData.modules.customFonts = fonts; }) : undefined,
            exportSelection.chats && exportOptions.includeVectorIndex && typeof VectorMemoryTools !== 'undefined' ? VectorMemoryTools.portableExport(exportData.modules) : undefined
        ]);
        if (exportSelection.other) await storageExportCinemaModule(exportData.modules);
        if (typeof storageApplyExportOptions === 'function') exportData.modules = storageApplyExportOptions(exportData.modules, exportOptions);
        exportData.backupManifest = { version: 1, categories: Object.keys(exportSelection).filter(key => exportSelection[key]),
            ...exportOptions, resources: 'external-links-preserved',
            consistency: { indexedDbTables: 'single-readonly-transaction',
                externalVectorIndexes: exportSelection.chats && exportOptions.includeVectorIndex ? 'source-fingerprint-checked' : 'not-exported' } };
        if (exportOptions.socialWarnings.length) exportData.backupManifest.warnings = exportOptions.socialWarnings;
        if (includeIntegrity) {
            if (!globalThis.UvUBackupIntegrity) throw new Error('完整性校验模块未加载，请刷新后重试');
            const progress = document.getElementById('storage-backup-progress');
            exportText.textContent = '正在生成校验…';
            exportData.backupManifest.integrity = await globalThis.UvUBackupIntegrity.create(exportData.modules, {
                onProgress: value => {
                    if (!progress) return;
                    const size = (value.moduleBytes / 1024 / 1024).toFixed(1);
                    progress.textContent = `正在生成 ${value.module} 完整性校验，当前模块 ${size} MB；已完成 ${value.completedModules}/${value.totalModules} 个模块。`;
                }
            });
        }
        let outputBlob;
        let extension = 'json';
        if (format === 'wrapped' || format === 'encrypted') {
            const wrapper = globalThis.OAOBackupEnvelope;
            const stream = storageJsonStream(exportData) || new Blob([JSON.stringify(exportData)]).stream();
            outputBlob = await wrapper.pack(stream, format === 'encrypted', wrapper.password);
            extension = 'oao';
        } else if (format !== 'json') {
            try {
                const stream = storageJsonStream(exportData) || new Blob([JSON.stringify(exportData)]).stream();
                const compressedStream = stream.pipeThrough(new CompressionStream('gzip'));
                outputBlob = await new Response(compressedStream).blob();
                extension = 'ee';
            } catch (compressError) {
                console.warn('压缩导出失败，改为兼容的 JSON 备份:', compressError);
            }
        }
        if (!outputBlob) {
            const stream = storageJsonStream(exportData);
            outputBlob = stream ? await new Response(stream).blob() : new Blob([JSON.stringify(exportData)]);
        }
        // Android download managers may append .txt to an untyped Blob. Keep EE binary.
        outputBlob = outputBlob.slice(0, outputBlob.size, extension !== 'json' ? 'application/octet-stream' : 'application/json');
        const url = URL.createObjectURL(outputBlob);
        const downloadAnchorNode = document.createElement('a');
        downloadAnchorNode.href = url;
        downloadAnchorNode.download = `UwU_Backup_${new Date().toISOString().slice(0,10)}.${extension}`;
        document.body.appendChild(downloadAnchorNode);
        downloadAnchorNode.click();
        downloadAnchorNode.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        globalThis.OAOStorageHealth?.recordExport(exportSelection.chats ? 'chats' : 'partial');
        const exportNotice = exportOptions.socialWarnings.length ? '导出成功；原动态数据已保留，导入前仍需处理：' + exportOptions.socialWarnings[0] : extension !== 'json' ? '导出成功' : '导出成功 (未压缩 JSON)';
        const progress = document.getElementById('storage-backup-progress');
        if (progress) progress.textContent = exportNotice;
        showToast(exportNotice);
    } catch (error) {
        console.error('导出失败:', error);
        showToast(error.name === 'AbortError' ? '导出已取消' : includeIntegrity || format === 'wrapped' || format === 'encrypted' ? '导出失败：' + error.message : '导出失败，请重试');
    } finally {
        storageBackupBusy = false;
        exportBtn.disabled = false;
        exportText.textContent = '导出备份';
    }
}

// --- 导入逻辑 ---
async function handleImport(event) {
    const input = event.target;
    if (!input.files || input.files.length === 0) return;

    if (storageBackupBusy) { input.value = ''; return; }
    const importSelection = { ...selectedImportModules };
    if (!Object.values(importSelection).some(v => v)) {
        showToast('请至少选择一项要导入的数据类型');
        input.value = '';
        return;
    }

    const file = input.files[0];

    const importLabel = document.getElementById('storage-import-label');
    const importText = document.getElementById('storage-import-text');
    storageBackupBusy = true;
    importLabel.classList.add('disabled');
    importText.textContent = '处理中...';
    const controls = typeof storageBackupControls === 'function' ? storageBackupControls() : null;

    try {
        if (file.size > 32 * 1024 * 1024) showToast('大备份正在后台解析，请保持页面打开；内存不足时可按类别拆分备份');
        let importMetadata;
        const wrapper = globalThis.OAOBackupEnvelope;
        const original = wrapper && file.slice ? await wrapper.unpack(file, wrapper.password, controls?.signal) : file;
        let mods = await storageReadBackup(original, importSelection, { ...controls, onMetadata: value => { importMetadata = value; } });
        if (typeof storageResolveImportOptions === 'function') mods = storageResolveImportOptions(mods, {
            credentialMode: document.getElementById('storage-import-credentials')?.value || 'preserve' });
        storageValidateModules(mods);
        if (original !== file) {
            let estimate;
            try { estimate = await navigator.storage?.estimate?.(); } catch {}
            if (estimate && estimate.quota - estimate.usage < original.size)
                throw new Error('剩余空间可能不足，请先释放空间或改用较小的备份');
            importMetadata = { ...importMetadata, envelopeSize: file.size, originalSize: original.size };
        }
        const choices = { ...importSelection, hasCategories: Array.isArray(importMetadata?.backupManifest?.categories) };
        const cinema = (importSelection.other || importSelection.replaceAll) && mods.cinema !== undefined
            ? await storageCinemaModule() : null;
        const cinemaData = cinema?.validateCinemaBackup(mods.cinema);
        if (controls?.signal.aborted || (typeof storageConfirmImport === 'function' && !await storageConfirmImport(choices, mods, importMetadata)))
            throw Object.assign(new Error('备份导入已取消'), { name: 'AbortError' });
        if (controls?.signal.aborted) throw Object.assign(new Error('备份导入已取消'), { name: 'AbortError' });
        if (typeof storageDownloadRecoveryCopy !== 'function') throw new Error('恢复副本模块未加载，已停止导入');
        await storageDownloadRecoveryCopy(importSelection, controls);
        if (controls?.signal.aborted) throw Object.assign(new Error('备份导入已取消'), { name: 'AbortError' });
        controls?.committing();
        await storageCommitImport(choices, mods);
        if (cinemaData) {
            try { await cinema.importCinema(cinemaData); }
            catch {
                controls?.finish('其他资料已导入，影院资料仍保留原样。', '可从影院备份入口再次导入。');
                showToast('其他资料已导入，影院资料未更新。请保存备份后单独重试。');
                storageBackupBusy = false;
                importLabel.classList.remove('disabled');
                importText.textContent = '导入备份';
                input.value = '';
                return;
            }
        }
        controls?.finish('导入已成功提交。');
        showToast('导入成功，即将刷新页面');
        setTimeout(() => { window.location.reload(); }, 1500);
    } catch (error) {
        if (error.name !== 'AbortError') console.error('导入出错:', error);
        controls?.finish(error.name === 'AbortError' ? '已取消，未写入数据。' : '导入失败，原数据保留。', error.name === 'AbortError' ? '' : error.message);
        showToast(error.name === 'AbortError' ? '已取消导入，未写入数据' : '导入失败：' + error.message);
        storageBackupBusy = false;
        importLabel.classList.remove('disabled');
        importText.textContent = '导入备份';
        input.value = '';
    }
}

// --- 持久化存储逻辑 ---
async function checkAndRequestPersistence() {
    if (!navigator.storage?.persist || !navigator.storage.persisted || localStorage.getItem('storage_persist_prompted')) return;
    const protectedStorage = globalThis.OAOStorageHealth
        ? await OAOStorageHealth.probe('persisted') : await navigator.storage.persisted();
    if (protectedStorage !== false) return;
    // The user may have opened a guide, switched tabs or granted permission
    // manually while the browser was checking the storage policy.
    if (typeof waitForStartupTurn === 'function') await waitForStartupTurn();
    if (!localStorage.getItem('storage_persist_prompted') && !document.querySelector('#storage-analysis-screen.active')) showPersistencePrompt();
}

async function requestStorageProtection() {
    try {
        const granted = await navigator.storage.persist();
        showToast(granted ? '已开启持久化保护，仍需定期备份' : '浏览器未授予保护，请定期备份');
        return granted === true;
    } catch (_) {
        showToast('无法申请保护，请在数据管理中重试');
        return false;
    }
}

function showPersistencePrompt() {
    if (document.getElementById('persistence-modal')) return;

    const modal = document.createElement('div');
    modal.id = 'persistence-modal';
    modal.className = 'modal-overlay visible';
    modal.style.zIndex = '10000';
    modal.innerHTML = `
        <div class="modal-window" role="dialog" aria-modal="true" aria-labelledby="storage-protect-label">
            <h3 id="storage-protect-label">防止数据丢失</h3>
            <p class="storage-confirm-note">减少浏览器在空间不足时清理本站数据的风险。保护不能替代备份。</p>
            <div class="oao-actions">
                <button id="persist-allow-btn" class="btn btn-primary">开启保护</button>
                <button id="persist-later-btn" class="btn btn-neutral">稍后</button>
            </div>
        </div>
    `;
    const previous = document.activeElement;
    document.body.appendChild(modal);
    const allow = modal.querySelector('#persist-allow-btn');
    const later = modal.querySelector('#persist-later-btn');
    const dismiss = () => {
        if (!modal.isConnected) return;
        try { localStorage.setItem('storage_persist_prompted', 'true'); } catch (_) { /* Storage can be restricted. */ }
        modal.remove();
        if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
    allow.onclick = async () => {
        allow.disabled = true;
        try { await requestStorageProtection(); }
        finally { dismiss(); }
    };
    later.onclick = dismiss;
    modal.addEventListener('click', e => { if (e.target === modal) dismiss(); });
    modal.addEventListener('keydown', e => {
        if (e.key === 'Escape') dismiss();
        if (e.key === 'Tab') {
            e.preventDefault();
            (document.activeElement === later && !allow.disabled ? allow : later).focus();
        }
    });
    later.focus({ preventScroll: true });
}

// --- 清理图片缓存逻辑 ---
function setupCleanImageCache() {
    const openBtn = document.getElementById('open-clean-cache-btn');
    const modal = document.getElementById('clean-image-cache-modal');
    const form = document.getElementById('clean-image-cache-form');
    const cancelBtn = document.getElementById('cancel-clean-btn');
    const confirmBtn = document.getElementById('confirm-clean-btn');
    const loadingDiv = document.getElementById('clean-cache-loading');
    
    // The modal might not be in DOM immediately if it's injected, but it's in index.html currently.
    if (!modal || !form) return;
    
    const checkboxes = form.querySelectorAll('input[type="checkbox"]');

    let cacheSizes = {
        generated: 0,
        chat: 0,
        gallery: 0,
        stickers: 0
    };

    function isBase64Image(str, imageField = true) {
        if (typeof str !== 'string') return false;
        if (str.startsWith('data:image/')) return true;
        if (imageField && str.length > 1000 && str.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(str)) return true;
        return false;
    }

    function getStringSize(str) {
        return typeof str === 'string' ? str.length : 0;
    }

    async function calculateCacheSizes() {
        cacheSizes = { generated: 0, chat: 0, gallery: 0, stickers: 0 };

        if (dexieDB) {
            try {
                const workshopItems = await dexieDB.workshopHistory.toArray();
                workshopItems.forEach(item => {
                    if (isBase64Image(item.image)) cacheSizes.generated += getStringSize(item.image);
                });
                const photoItems = await dexieDB.characterPhotos.toArray();
                photoItems.forEach(item => {
                    if (isBase64Image(item.image)) cacheSizes.generated += getStringSize(item.image);
                });
                if (dexieDB.reader_comments) {
                    const comments = await dexieDB.reader_comments.toArray();
                    comments.forEach(item => {
                        if (item.content && item.content.startsWith('[ILLUSTRATION]')) {
                            cacheSizes.generated += getStringSize(item.content);
                        }
                    });
                }
            } catch (e) {
                console.error("Error calculating generated images size:", e);
            }
        }

        const processHistory = (history) => {
            if (!history) return;
            history.forEach(msg => {
                if (msg.content) {
                    if (isBase64Image(msg.content, false)) {
                        cacheSizes.chat += getStringSize(msg.content);
                    } else {
                        const imgRegex = /!\[.*?\]\((data:image\/[^)]+)\)/g;
                        let match;
                        while ((match = imgRegex.exec(msg.content)) !== null) {
                            cacheSizes.chat += getStringSize(match[1]);
                        }
                        const htmlImgRegex = /<img[^>]+src=["'](data:image\/[^"']+)["']/g;
                        while ((match = htmlImgRegex.exec(msg.content)) !== null) {
                            cacheSizes.chat += getStringSize(match[1]);
                        }
                    }
                }
                if (msg.parts) {
                    msg.parts.forEach(part => {
                        if (part.type === 'image' && (isBase64Image(part.data) || isBase64Image(part.url))) {
                            cacheSizes.chat += getStringSize(part.data || part.url);
                        }
                    });
                }
                for (const record of msg.forwardedChat?.records || []) {
                    for (const image of record.images || []) {
                        if (isBase64Image(image)) cacheSizes.chat += getStringSize(image);
                    }
                }
            });
        };
        storageChatHistories({ includeActiveCopies: false }).forEach(processHistory);

        (db.characters || []).forEach(char => {
            const galleries = [char.gallery, ...(char.archives || [])
                .filter(archive => archive.id !== char.activeArchiveId).map(archive => archive.data?.gallery)];
            galleries.forEach(gallery => {
                if (Array.isArray(gallery)) gallery.forEach(item => {
                    if (isBase64Image(item?.url)) cacheSizes.gallery += getStringSize(item.url);
                });
            });
        });

        (db.myStickers || []).forEach(sticker => {
            if (isBase64Image(sticker.data)) cacheSizes.stickers += getStringSize(sticker.data);
        });

        document.getElementById('size-generated-images').textContent = `(${formatBytes(cacheSizes.generated)})`;
        document.getElementById('size-chat-images').textContent = `(${formatBytes(cacheSizes.chat)})`;
        document.getElementById('size-gallery-images').textContent = `(${formatBytes(cacheSizes.gallery)})`;
        document.getElementById('size-sticker-images').textContent = `(${formatBytes(cacheSizes.stickers)})`;
    }

    // Use event delegation for the open button since it's injected dynamically
    document.addEventListener('click', async (e) => {
        if (e.target && (e.target.id === 'open-clean-cache-btn' || e.target.closest('#open-clean-cache-btn'))) {
            modal.classList.add('visible');
            form.style.display = 'none';
            loadingDiv.style.display = 'block';
            confirmBtn.disabled = true;
            checkboxes.forEach(cb => cb.checked = false);

            await calculateCacheSizes();

            loadingDiv.style.display = 'none';
            form.style.display = 'block';
        }
    });

    if (cancelBtn) {
        cancelBtn.onclick = () => {
            modal.classList.remove('visible');
        };
    }

    checkboxes.forEach(cb => {
        cb.addEventListener('change', () => {
            const anyChecked = Array.from(checkboxes).some(c => c.checked);
            confirmBtn.disabled = !anyChecked;
        });
    });

    form.onsubmit = async (e) => {
        e.preventDefault();
        const selectedCategories = Array.from(checkboxes).filter(cb => cb.checked).map(cb => cb.value);
        
        if (selectedCategories.length === 0) return;

        confirmBtn.disabled = true;
        confirmBtn.textContent = '清理中...';

        let stickerCleanup = null;
        const changedObjects = [], galleryChanges = [], generatedDeletes = [];
        const archiveTargets = [...(db.characters || []), ...(db.groups || [])].map(chat => ({ chat, history: chat.history, archiveId: chat.activeArchiveId }));
        const remember = (object, history) => { const before = JSON.parse(JSON.stringify(object)); const record = { object, history, before }; changedObjects.push(record); return record; };
        try {
            let dataChanged = false;
            let removedStickerIds = [];

            if (selectedCategories.includes('generated') && dexieDB) {
                const workshopItems = await dexieDB.workshopHistory.toArray();
                const workshopIdsToDelete = workshopItems.filter(item => isBase64Image(item.image)).map(item => item.id);
                if (workshopIdsToDelete.length > 0) {
                    generatedDeletes.push([dexieDB.workshopHistory, workshopIdsToDelete]);
                }

                const photoItems = await dexieDB.characterPhotos.toArray();
                const photoIdsToDelete = photoItems.filter(item => isBase64Image(item.image)).map(item => item.id);
                if (photoIdsToDelete.length > 0) {
                    generatedDeletes.push([dexieDB.characterPhotos, photoIdsToDelete]);
                }

                if (dexieDB.reader_comments) {
                    const comments = await dexieDB.reader_comments.toArray();
                    const commentIdsToDelete = comments.filter(item => item.content && item.content.startsWith('[ILLUSTRATION]')).map(item => item.id);
                    if (commentIdsToDelete.length > 0) {
                        generatedDeletes.push([dexieDB.reader_comments, commentIdsToDelete]);
                    }
                }
            }

            if (selectedCategories.includes('chat')) {
                const cleanHistory = (history) => {
                    if (!history) return;
                    history.forEach(msg => {
                        remember(msg, history);
                        if (msg.content) {
                            if (isBase64Image(msg.content, false)) {
                                msg.content = '[图片已清理]';
                                dataChanged = true;
                            } else {
                                let originalContent = msg.content;
                                msg.content = msg.content.replace(/!\[.*?\]\((data:image\/[^)]+)\)/g, '[图片已清理]');
                                msg.content = msg.content.replace(/<img[^>]+src=["'](data:image\/[^"']+)["'][^>]*>/g, '[图片已清理]');
                                if (originalContent !== msg.content) dataChanged = true;
                            }
                        }
                        if (msg.parts) {
                            msg.parts.forEach(part => {
                                if (part.type === 'image' && (isBase64Image(part.data) || isBase64Image(part.url))) {
                                    part.data = '';
                                    delete part.url;
                                    part.type = 'text';
                                    part.text = '[图片已清理]';
                                    dataChanged = true;
                                }
                            });
                        }
                        for (const record of msg.forwardedChat?.records || []) {
                            if (!Array.isArray(record.images)) continue;
                            const retained = record.images.filter(image => !isBase64Image(image));
                            if (retained.length === record.images.length) continue;
                            record.images = retained;
                            dataChanged = true;
                        }
                    });
                };
                storageChatHistories().forEach(cleanHistory);
                changedObjects.forEach(record => record.applied = JSON.parse(JSON.stringify(record.object)));
            }

            if (selectedCategories.includes('gallery')) {
                (db.characters || []).forEach(char => {
                    const galleries = [{ owner: char, key: 'gallery' }, ...(Array.isArray(char.archives) ? char.archives.map(archive => ({ owner: archive?.data, key: 'gallery' })) : [])];
                    galleries.forEach(({ owner, key }) => {
                        const before = owner?.[key];
                        if (!Array.isArray(before)) return;
                        const after = before.filter(item => !isBase64Image(item?.url));
                        if (after.length === before.length) return;
                        owner[key] = after;
                        galleryChanges.push({ owner, key, before, after });
                        dataChanged = true;
                    });
                });
            }

            if (selectedCategories.includes('stickers')) {
                const removed = new Set(db.myStickers.filter(sticker => isBase64Image(sticker.data)));
                removedStickerIds = [...removed].map(sticker => sticker.id);
                if (removed.size) {
                    const before = db.myStickers, after = before.filter(sticker => !removed.has(sticker));
                    stickerCleanup = { before, after, removed };
                    db.myStickers = after;
                    dataChanged = true;
                }
            }

            if (dataChanged || generatedDeletes.length) {
                await runDataPersistence(() => dexieDB.transaction('rw', dexieDB.tables, async () => {
                    for (const [table, ids] of generatedDeletes) await table.bulkDelete(ids);
                    if (removedStickerIds.length) await deleteGuardedRecords(dexieDB.myStickers, removedStickerIds);
                    await saveData();
                }));
            }

            showToast('清理完成！');
            modal.classList.remove('visible');
            
            const screen = document.getElementById('storage-analysis-screen');
            if (screen && screen.classList.contains('active')) {
                currentStorageSizes = await calculateStorageSize();
                renderStorageUI();
            }

        } catch (error) {
            // Restore only unchanged results from this cleanup, preserving later user edits.
            changedObjects.forEach(({ object, history, before, applied }) => {
                if (!applied) return;
                const copies = new Set([object]);
                if (object.id != null) for (const target of archiveTargets) {
                    if (target.history !== history) continue;
                    const archive = target.chat.archives?.find(item => item.id === target.archiveId);
                    const copy = archive?.data?.history?.find(item => item.id === object.id);
                    if (copy) copies.add(copy);
                    if (target.chat.activeArchiveId === target.archiveId) {
                        const current = target.chat.history?.find(item => item.id === object.id);
                        if (current) copies.add(current);
                    }
                }
                for (const copy of copies) for (const key of ['content', 'parts', 'forwardedChat']) {
                    if (JSON.stringify(copy[key]) !== JSON.stringify(applied[key])) continue;
                    if (key in before) copy[key] = before[key]; else delete copy[key];
                }
            });
            galleryChanges.forEach(({ owner, key, before, after }) => {
                if (owner[key] !== after) return;
                before.forEach((item, index) => {
                    if (!after.some(current => current === item || (item.id != null && current.id === item.id))) after.splice(Math.min(index, after.length), 0, item);
                });
            });
            // Restore this deletion only; keep newer lists, edits and additions intact.
            if (stickerCleanup && db.myStickers === stickerCleanup.after) {
                const { before, removed } = stickerCleanup;
                const present = new Set(db.myStickers.map(item => item.id));
                before.forEach((sticker, index) => {
                    if (removed.has(sticker) && !present.has(sticker.id)) {
                        db.myStickers.splice(Math.min(index, db.myStickers.length), 0, sticker);
                        present.add(sticker.id);
                    }
                });
            }
            console.error("Error cleaning cache:", error);
            showToast(error.name === 'DataConflictError' ? error.message : '清理过程中发生错误');
        } finally {
            confirmBtn.disabled = false;
            confirmBtn.textContent = '确认清理';
        }
    };
}

window.checkAndRequestPersistence = checkAndRequestPersistence;
window.setupStorageAnalysisScreen = setupStorageAnalysisScreen;
window.setupCleanImageCache = setupCleanImageCache;

// 当前存档与所有非当前分支均需清理，避免切换分支后图片重新出现。
function storageChatHistories({ includeActiveCopies = true } = {}) {
    const histories = new Set();
    for (const chat of [...(db.characters || []), ...(db.groups || [])]) {
        if (Array.isArray(chat.history)) histories.add(chat.history);
        for (const archive of chat.archives || []) {
            if (!includeActiveCopies && archive.id === chat.activeArchiveId) continue;
            if (Array.isArray(archive.data?.history)) histories.add(archive.data.history);
        }
    }
    return [...histories];
}
