// --- 主程序入口 (js/main.js) ---

// 注册 Service Worker
if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js')
            .then(registration => {
                console.log('ServiceWorker registration successful with scope: ', registration.scope);
                watchAppRelease(registration);
            })
            .catch(err => {
                console.log('ServiceWorker registration failed: ', err);
            });
    });
}

// Never reload a draft or interrupt another tab on an automatic update.
function watchAppRelease(registration) {
    if (!registration?.addEventListener || typeof MessageChannel !== 'function') return;
    let offered;
    function offer(worker) {
        if (!worker || !registration.active || offered === worker || worker.state !== 'installed') return;
        offered = worker;
        document.querySelector('.oao-release-update')?.remove();
        const banner = document.createElement('div');
        banner.className = 'oao-release-update';
        const status = document.createElement('span');
        status.setAttribute('role', 'status');
        status.textContent = '新版已就绪，请先保存再刷新';
        const apply = document.createElement('button'), later = document.createElement('button');
        apply.type = later.type = 'button';
        apply.textContent = '刷新';
        later.textContent = '稍后';
        later.onclick = () => banner.remove();
        apply.onclick = () => {
            if (registration.waiting !== worker) return banner.remove();
            apply.disabled = later.disabled = true;
            status.textContent = '正在更新…';
            const channel = new MessageChannel();
            function finish(message) {
                channel.port1.close();
                clearTimeout(timer);
                navigator.serviceWorker.removeEventListener('controllerchange', changed);
                apply.disabled = later.disabled = false;
                status.textContent = message;
            }
            function changed() {
                if (navigator.serviceWorker.controller !== worker) return;
                finish('正在刷新…');
                location.reload();
            }
            const retry = () => finish('更新未完成，请稍后重试');
            const timer = setTimeout(retry, 12000);
            navigator.serviceWorker.addEventListener('controllerchange', changed);
            channel.port1.onmessage = event => {
                if (event.data === 'other-tabs') finish('请先关闭其他 OAO 页面，再点刷新');
            };
            try { worker.postMessage({ type: 'oao-apply-release' }, [channel.port2]); }
            catch { retry(); }
        };
        worker.addEventListener('statechange', () => {
            if (worker.state === 'redundant' || worker.state === 'activated') banner.remove();
        });
        banner.append(status, apply, later);
        document.body.append(banner);
    }
    function observe() {
        const installing = registration.installing;
        installing?.addEventListener('statechange', () => offer(installing));
        offer(registration.waiting);
    }
    registration.addEventListener('updatefound', observe);
    observe();
}

const gameModules = {
    'uvu-minesweeper-screen': [
        'js/modules/minesweeper_logic.js?v=oao-review-b1',
        'js/modules/minesweeper_ui.js?v=oao-review-b1'
    ],
    'uvu-gomoku-screen': [
        'js/modules/gomoku_logic.js?v=20261124-gomoku-v1',
        'js/modules/gomoku_character.js?v=oao-audit-compat',
        'js/modules/gomoku_ui.js?v=oao-audit-compat'
    ]
};
const localScriptLoads = new Map();
const appStyleLoads = new Map();
let otomeAppLoadPromise = null;
let offlineAppLoadPromise = null;

window.loadOfflineApp = function () {
    if (offlineAppLoadPromise) return offlineAppLoadPromise;
    // Literal URLs also let the Pages worker pin this lazy screen to the running release.
    const modules = [
        'js/modules/offline_view.js?v=migration-1',
        'js/modules/offline_prompt.js?v=acceptance-1',
        'js/modules/offline_world.js?v=acceptance-1',
        'js/modules/offline_preset.js?v=acceptance-1',
        'js/modules/offline_request.js?v=offline-2',
        'js/modules/offline_generation.js?v=acceptance-1',
        'js/modules/offline_openings.js?v=acceptance-1',
        'js/modules/offline_play.js?v=migration-1',
        'js/modules/offline_contact.js?v=opening-1',
        'js/modules/offline_preset_ui.js?v=acceptance-1',
        'js/modules/offline_floors.js?v=acceptance-1',
        'js/modules/offline_regex.js?v=tavern-1',
        'js/modules/offline_group.js?v=acceptance-1',
        'js/modules/offline_theme.js?v=migration-1',
        'js/modules/offline_review_ui.js?v=offline-1',
        'js/modules/offline_jsonl.js?v=acceptance-1',
        'js/modules/offline_portable.js?v=acceptance-1',
        'js/modules/offline_app.js?v=migration-1'
    ];
    offlineAppLoadPromise = Promise.all(modules.map(src => loadLocalScript(src)))
        .then(() => globalThis.OaoOffline.mount()).finally(() => { offlineAppLoadPromise = null; });
    return offlineAppLoadPromise;
};

function loadAppStyles(screenId) {
    const existingLoad = appStyleLoads.get(screenId);
    if (existingLoad) return existingLoad;

    const template = document.getElementById(screenId + '-styles');
    if (!template) return Promise.resolve(); // Cached older pages already link the stylesheet.
    const link = template.content.firstElementChild.cloneNode(true);
    const load = new Promise((resolve, reject) => {
        link.addEventListener('load', resolve, { once: true });
        link.addEventListener('error', () => {
            link.remove();
            appStyleLoads.delete(screenId);
            reject(new Error('样式加载失败：' + link.getAttribute('href')));
        }, { once: true });
    });
    appStyleLoads.set(screenId, load);
    template.before(link);
    return load;
}

window.loadOtomeApp = function () {
    if (window.UvUOtomeAppLoaded) return Promise.resolve();
    if (otomeAppLoadPromise) return otomeAppLoadPromise;

    otomeAppLoadPromise = Promise.all([
        loadAppStyles('uvu-otome-screen'),
        loadLocalScript('js/modules/otome_app.js?v=oao-review-b1')
    ]).then(() => {
        window.UvUOtomeAppLoaded = true;
    }).finally(() => {
        otomeAppLoadPromise = null;
    });

    return otomeAppLoadPromise;
};

async function loadLocalScript(src, ready) {
    const existingLoad = localScriptLoads.get(src);
    if (existingLoad) return existingLoad;

    const script = document.createElement('script');
    script.src = src;
    const load = new Promise((resolve, reject) => {
        script.addEventListener('load', () => {
            if (!ready || ready()) resolve();
            else {
                script.remove();
                reject(new Error('脚本缺少初始化入口：' + src));
            }
        }, { once: true });
        script.addEventListener('error', () => {
            script.remove();
            reject(new Error('脚本加载失败：' + src));
        }, { once: true });
    });
    localScriptLoads.set(src, load);

    try {
        document.head.appendChild(script);
        await load;
    } catch (error) {
        if (localScriptLoads.get(src) === load) localScriptLoads.delete(src);
        throw error;
    }
}

async function loadGameModules(gameId) {
    for (const src of gameModules[gameId] || []) {
        await loadLocalScript(src);
    }
}

const readerScripts = [
    ['js/modules/reader_parser.js?v=20261115-line-chapters', () => typeof window.readerParser?.processTxtFile === 'function'],
    ['js/modules/reader_html.js?v=20261223-oao-ui-system', () => typeof injectReaderHtml === 'function'],
    ['js/modules/reader_bookshelf.js?v=20261223-oao-ui-system', () => typeof setupReaderBookshelf === 'function'],
    ['js/modules/reader_view.js?v=20261223-oao-ui-system', () => typeof setupReaderView === 'function']
];
let readerAppLoad;

function loadReaderApp() {
    if (window.readerView?.loadBook) return Promise.resolve();
    if (readerAppLoad) return readerAppLoad;
    readerAppLoad = Promise.all([loadAppStyles('reader-bookshelf-screen'), ...readerScripts.map(([src, ready]) => loadLocalScript(src, ready))])
        .then(() => {
            injectReaderHtml();
            setupReaderBookshelf();
            setupReaderView();
            window.UvUMountCinemaShelf?.();
        })
        .finally(() => { readerAppLoad = null; });
    return readerAppLoad;
}

const drawingWorkshopScripts = [
    'js/workshop_html.js?v=20261223-oao-ui-system',
    'js/modules/image-workshop/settings.js?v=20261217-workshop-lazy',
    'js/modules/image-workshop/prompts.js?v=20261223-oao-ui-system',
    'js/modules/image-workshop/identity_ui.js?v=20261210-identity-full-frame',
    'js/modules/image-workshop/vibe.js?v=20261223-oao-ui-system',
    'js/modules/image-workshop/char.js?v=20261223-oao-ui-system',
    'js/workshop.js?v=20261223-oao-ui-system'
];
let workshopUiLoad;
let workshopUiReady = false;

function loadDrawingWorkshop() {
    if (workshopUiReady) return Promise.resolve();
    if (workshopUiLoad) return workshopUiLoad;
    workshopUiLoad = (async () => {
        if (!document.getElementById('drawing-workshop-screen')) {
            await Promise.all(drawingWorkshopScripts.map(src => loadLocalScript(src)));
            injectWorkshopHTML();
        }
        if (!await initDrawingWorkshop()) throw new Error('绘图工坊设置未就绪');
        workshopUiReady = true;
    })().finally(() => {
        workshopUiLoad = null;
    });
    return workshopUiLoad;
}

const init = async startup => {
    const initPhase = window.UvUStartupDiagnostics?.start('startup.init');
    await measureStartupPhase('startup.load-data', () => loadData());
    // Zero means "no previous reminder", not a backup in January 1970.
    // Anchor the interval before the normal startup saves, including short visits.
    if (db.backupReminderSettings?.enabled && !(db.backupReminderSettings.lastReminderTime > 0)) {
        db.backupReminderSettings.lastReminderTime = Date.now();
    }
    if (typeof ensureAllChatArchives === 'function') {
        const archivesMigrated = ensureAllChatArchives();
        if (archivesMigrated) await saveData();
    }
    if (!db.homeWidgetSettings || !db.homeWidgetSettings.topLeft) {
        db.homeWidgetSettings = JSON.parse(JSON.stringify(defaultWidgetSettings));
    }

    // 全局点击事件委托
    document.body.addEventListener('click', (e) => {
        // 全局点击触感反馈
        // if (e.target.closest('button, .btn, .action-btn, .nav-item, .icon-btn, .list-item, input[type="checkbox"], input[type="radio"], .back-btn')) {
        //     triggerHapticFeedback('light');
        // }

        if (e.target.closest('.context-menu')) {
            e.stopPropagation();
            return;
        }
        removeContextMenu();

        const backBtn = e.target.closest('.back-btn');
        if (backBtn) {
            const target = backBtn.getAttribute('data-target');
            if (target) {
                e.preventDefault();
                switchScreen(target);
                if (target === 'uvu-game-hub-screen') {
                    const gameId = backBtn.closest('.screen')?.id;
                    const hub = document.getElementById(target);
                    const card = [...hub.querySelectorAll('[data-game-target]')].find(button => button.dataset.gameTarget === gameId);
                    (card || hub.querySelector('h1')).focus({ preventScroll: true });
                } else if (backBtn.closest('#uvu-game-hub-screen')) {
                    document.querySelector('#home-screen .app-icon[data-target="uvu-game-hub-screen"]')?.focus({ preventScroll: true });
                }
            }
        }

        const openOverlay = document.querySelector('.modal-overlay.visible, .action-sheet-overlay.visible');
        if (openOverlay && e.target === openOverlay) {
            openOverlay.classList.remove('visible');
        }
    });

    // 导航栏跳转
    document.body.addEventListener('click', async e => {
        const gameButton = e.target.closest('#uvu-game-hub-screen button[data-game-target]');
        if (gameButton) {
            const gameId = gameButton.dataset.gameTarget;
            const game = document.getElementById(gameId);
            if (!game?.classList.contains('screen')) return;

            const gameRequestId = ++screenRequestId;
            if (gameModules[gameId]) {
                gameButton.setAttribute('aria-busy', 'true');
                try {
                    await Promise.all([loadAppStyles(gameId), loadGameModules(gameId)]);
                    if (gameRequestId !== screenRequestId || !gameButton.isConnected || !document.getElementById('uvu-game-hub-screen')?.classList.contains('active')) return;
                } catch (error) {
                    if (gameRequestId !== screenRequestId) return;
                    console.error('游戏模块载入失败:', error);
                    showToast('游戏暂时无法载入，请检查网络后重试');
                    return;
                } finally {
                    gameButton.removeAttribute('aria-busy');
                }
            }

            switchScreen(gameId);
            game.querySelector('header h1')?.focus({ preventScroll: true });
            return;
        }
        const navLink = e.target.closest('.app-icon[data-target]');
        if (navLink) {
            e.preventDefault();
            const target = navLink.getAttribute('data-target');
            if (target === 'music-screen' || target === 'diary-screen' || target === 'piggy-bank-screen') {
                showToast('该应用正在开发中，敬请期待！');
                return;
            }
            // One delegated route survives home layout rebuilds. World books
            // already render inside switchScreen, including non-home entries.
            if (navLink.closest('#home-screen')) {
                if (isHomeEditMode) return;
                if (target === 'customize-screen') renderCustomizeForm();
                else if (target === 'tutorial-screen') renderTutorialContent();
                else if (target === 'widget-market-screen' && typeof renderWidgetMarket === 'function') renderWidgetMarket();
            }
            switchScreen(target);
            if (target === 'uvu-game-hub-screen') {
                document.getElementById('uvu-game-hub-title')?.focus({ preventScroll: true });
            }
        }
    });

    // 定时任务
    updateClock();
    setInterval(updateClock, 30000);
    const runScheduled = (name, fn) => {
        if (!window.KeepAliveManager?.isEnabled()) return fn();
        return window.KeepAliveManager.scheduled(name, fn);
    };
    setInterval(() => runScheduled('autoReply', checkAutoReply), 60000);
    
    // 检查备份提醒
    setInterval(() => runScheduled('backup', checkBackupReminder), 3600000); // 每小时检查一次

    // 应用全局设置
    await measureStartupPhase('startup.load-fonts', () => loadAllCustomFonts());
    
    if (db.fontUrl && db.fontUrl.startsWith('CustomFont_')) {
        applyGlobalFont(db.fontUrl, true);
    } else {
        applyGlobalFont(db.fontUrl, false);
    }
    
    applyGlobalCss(db.globalCss);
    applyFontSize(db.fontSizeScale || 1.0);
    if (typeof applyThemeSettings === 'function') applyThemeSettings();

    if (startup) {
        const finishHome = measureStartupPhase('module.setupHomeScreen', () => setupHomeScreen({ preview: true }));
        updateClock();
        injectChatRoomHtml();
        cacheChatRoomElements();
        const composer = chatRoomScreen.querySelector('.chat-input-wrapper');
        composer.inert = true;
        renderChatList();
        await startup.ready;
        finishHome();
    }

    // 初始化各个模块
    measureStartupPhase('module.setupGlobalRescueGesture', () => setupGlobalRescueGesture()); // 全局救援手势
    if (!startup) measureStartupPhase('module.setupHomeScreen', () => setupHomeScreen());
    if (typeof renderConsoleLogs === 'function') measureStartupPhase('module.renderConsoleLogs', () => renderConsoleLogs());
    measureStartupPhase('module.setupChatListScreen', () => setupChatListScreen());
    measureStartupPhase('module.setupContactsScreen', () => setupContactsScreen());
    measureStartupPhase('module.setupBottomNavigation', () => setupBottomNavigation());
    measureStartupPhase('module.setupAddCharModal', () => setupAddCharModal());
    if (typeof setupStUnlock === 'function') measureStartupPhase('module.setupStUnlock', () => setupStUnlock());
    if (!startup && typeof injectChatRoomHtml === 'function') measureStartupPhase('module.injectChatRoomHtml', () => injectChatRoomHtml());
    measureStartupPhase('module.setupChatRoom', () => setupChatRoom());
    if (typeof initKeyboardDetection === 'function') measureStartupPhase('module.initKeyboardDetection', () => initKeyboardDetection());
    if (typeof setupAirDropPanelBtn === 'function') measureStartupPhase('module.setupAirDropPanelBtn', () => setupAirDropPanelBtn());
    if (typeof injectChatSettingsHtml === 'function') measureStartupPhase('module.injectChatSettingsHtml', () => injectChatSettingsHtml());
    if (typeof injectGroupSettingsHtml === 'function') measureStartupPhase('module.injectGroupSettingsHtml', () => injectGroupSettingsHtml());
    measureStartupPhase('module.setupChatSettings', () => setupChatSettings());
    if (typeof setupChatArchiveSystem === 'function') measureStartupPhase('module.setupChatArchiveSystem', () => setupChatArchiveSystem());
    measureStartupPhase('module.setupApiSettingsApp', () => setupApiSettingsApp());
    measureStartupPhase('module.setupDesktopPet', () => setupDesktopPet());
    if (typeof setupUvUStoryBridge === 'function') { try { measureStartupPhase('module.setupUvUStoryBridge', () => setupUvUStoryBridge()); } catch (error) { console.error('UvU Story Bridge failed:', error); } }
    measureStartupPhase('module.setupMessageNotifications', () => setupMessageNotifications());
    measureStartupPhase('module.setupWallpaperApp', () => setupWallpaperApp());
    await measureStartupPhase('module.setupStickerSystem', () => setupStickerSystem());
    measureStartupPhase('module.setupPresetFeatures', () => setupPresetFeatures());
    measureStartupPhase('module.setupVoiceMessageSystem', () => setupVoiceMessageSystem());
    measureStartupPhase('module.setupPhotoVideoSystem', () => setupPhotoVideoSystem());
    measureStartupPhase('module.setupImageRecognition', () => setupImageRecognition());
    if (typeof setupSharedDocuments === 'function') measureStartupPhase('module.setupSharedDocuments', () => setupSharedDocuments());
    if (typeof setupSharedLinks === 'function') measureStartupPhase('module.setupSharedLinks', () => setupSharedLinks());
    measureStartupPhase('module.setupWalletSystem', () => setupWalletSystem());
    measureStartupPhase('module.setupGiftSystem', () => setupGiftSystem());
    measureStartupPhase('module.setupTimeSkipSystem', () => setupTimeSkipSystem());
    measureStartupPhase('module.setupGalleryManagement', () => setupGalleryManagement());
    try { measureStartupPhase('module.setupCommunityModule', () => setupCommunityModule()); } catch(e) { console.error("setupCommunityModule failed:", e); }
    
    // 错误处理包裹的模块初始化
    try { await measureStartupPhase('module.setupWorldBookApp', () => setupWorldBookApp()); } catch(e) { console.error("setupWorldBookApp failed:", e); }
    try { measureStartupPhase('module.setupGroupChatSystem', () => setupGroupChatSystem()); } catch(e) { console.error("setupGroupChatSystem failed:", e); }
    try { measureStartupPhase('module.setupCustomizeApp', () => setupCustomizeApp()); } catch(e) { console.error("setupCustomizeApp failed:", e); }
    if (typeof setupHomePresets === 'function') { try { measureStartupPhase('module.setupHomePresets', () => setupHomePresets()); } catch(e) { console.error("setupHomePresets failed:", e); } }
    try { measureStartupPhase('module.setupTutorialApp', () => setupTutorialApp()); } catch(e) { console.error("setupTutorialApp failed:", e); }
    
    try { measureStartupPhase('module.setupPeekFeature', () => setupPeekFeature()); } catch(e) { console.error("setupPeekFeature failed:", e); }
    try { measureStartupPhase('module.setupMemoryJournalScreen', () => setupMemoryJournalScreen()); } catch(e) { console.error("setupMemoryJournalScreen failed:", e); }
    try { measureStartupPhase('module.setupAutoMemory', () => setupAutoMemory()); } catch(e) { console.error("setupAutoMemory failed:", e); }
    try { measureStartupPhase('module.setupMemoryLibrary', () => setupMemoryLibrary()); } catch(e) { console.error("setupMemoryLibrary failed:", e); }
    try { measureStartupPhase('module.setupDeleteHistoryChunk', () => setupDeleteHistoryChunk()); } catch(e) { console.error("setupDeleteHistoryChunk failed:", e); }
    try { measureStartupPhase('module.setupStorageAnalysisScreen', () => setupStorageAnalysisScreen()); } catch(e) { console.error("setupStorageAnalysisScreen failed:", e); }
    try { measureStartupPhase('module.setupCleanImageCache', () => setupCleanImageCache()); } catch(e) { console.error("setupCleanImageCache failed:", e); }
    try { measureStartupPhase('module.setupInsWidgetAvatarModal', () => setupInsWidgetAvatarModal()); } catch(e) { console.error("setupInsWidgetAvatarModal failed:", e); }
    try { measureStartupPhase('module.setupHeartPhotoModal', () => setupHeartPhotoModal()); } catch(e) { console.error("setupHeartPhotoModal failed:", e); }
    try { measureStartupPhase('module.setupMoreCardBgModal', () => setupMoreCardBgModal()); } catch(e) { console.error("setupMoreCardBgModal failed:", e); }
    if (typeof setupShopSystem === 'function') { try { measureStartupPhase('module.setupShopSystem', () => setupShopSystem()); } catch(e) { console.error("setupShopSystem failed:", e); } }
    if (window.BatteryInteraction) { try { measureStartupPhase('module.BatteryInteraction.init', () => window.BatteryInteraction.init()); } catch(e) { console.error("BatteryInteraction failed:", e); } }
    if (typeof initMoreMenu === 'function') { try { measureStartupPhase('module.initMoreMenu', () => initMoreMenu()); } catch(e) { console.error("initMoreMenu failed:", e); } }
    if (typeof setupPhoneScreen === 'function') { try { measureStartupPhase('module.setupPhoneScreen', () => setupPhoneScreen()); } catch(e) { console.error("setupPhoneScreen failed:", e); } }
    if (typeof initCotSettings === 'function') { try { measureStartupPhase('module.initCotSettings', () => initCotSettings()); } catch(e) { console.error("initCotSettings failed:", e); } }
    if (window.VideoCallModule) { try { measureStartupPhase('module.VideoCallModule.init', () => window.VideoCallModule.init()); } catch(e) { console.error("VideoCallModule failed:", e); } }
    try {
        if (document.getElementById('drawing-workshop-screen')) {
            await measureStartupPhase('module.initDrawingWorkshop', loadDrawingWorkshop);
        } else if (typeof prepareWorkshopSettings === 'function') {
            // Settings are applied immediately. Keep the disk write off the startup completion path.
            void measureStartupPhase('data.workshop-settings', prepareWorkshopSettings).catch(error => {
                console.error('绘图工坊设置初始化失败:', error);
            });
        }
    } catch (error) {
        console.error('绘图工坊初始化失败:', error);
    }

    // 全局事件绑定
    const delWBBtn = document.getElementById('delete-selected-world-books-btn');
    if(delWBBtn) delWBBtn.addEventListener('click', deleteSelectedWorldBooks);
    
    const cancelWBBtn = document.getElementById('cancel-wb-multi-select-btn');
    if(cancelWBBtn) cancelWBBtn.addEventListener('click', exitWorldBookMultiSelectMode);
    
    if(window.GitHubMgr) {
        window.GitHubMgr.init();
    }

    // 自动尝试拉取模型列表
    if (window.fetchAndPopulateModels && db.apiSettings && db.apiSettings.url && db.apiSettings.key) {
        // 稍微延迟一点，确保 API 设置 DOM 已加载
        setTimeout(() => {
            window.fetchAndPopulateModels(false);
        }, 1000);
    }

    // Preserve the original minimum delays, but never stack startup prompts.
    void runStartupPrompts(runScheduled).catch(error => console.warn('启动提醒未完成:', error));
    window.UvUStartupDiagnostics?.end(initPhase);
    window.UvUStartupDiagnostics?.report('init-complete');
    if (window.UvUStartupDiagnostics?.enabled) setTimeout(() => window.UvUStartupDiagnostics.report('post-load'), 2000);
};

function measureStartupPhase(name, task) {
    if (window.UvUStartupDiagnostics) return window.UvUStartupDiagnostics.measure(name, task);
    return task();
}

let startupPromptsPending = true;
let startupQueue;
const startupBlockers = '.modal-overlay.visible, .action-sheet-overlay.visible, .guide-overlay.visible, dialog[open], :is(body, .phone-screen) > .feature-dialog:not([hidden]), body.cs-open';

// Observe only the current blocker and its parents. A second sheet can take
// its place during dismissal, so re-check on every turn (also after tab resume).
async function waitForStartupTurn() {
    while (true) {
        if (document.hidden) {
            await new Promise(resolve => document.addEventListener('visibilitychange', resolve, { once: true }));
            continue;
        }
        const modal = document.querySelector(startupBlockers);
        if (!modal) return;
        await new Promise(resolve => {
            const observer = new MutationObserver(() => {
                if (modal.isConnected && modal.matches(startupBlockers)) return;
                observer.disconnect();
                resolve();
            });
            observer.observe(modal, { attributes: true, attributeFilter: ['class', 'open', 'hidden'] });
            for (let parent = modal.parentElement; parent; parent = parent.parentElement) {
                observer.observe(parent, { childList: true });
            }
        });
    }
}

function runStartupPrompts(runScheduled) {
    if (startupQueue) return startupQueue;
    const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
    // Delays run from startup, not from the user's previous dismissal.
    const queue = [
        [delay(500), () => measureStartupPhase('module.checkForUpdates', () => checkForUpdates())],
        [delay(2000), () => window.checkAndRequestPersistence?.()],
        [delay(5000), () => {
            startupPromptsPending = false;
            return runScheduled('backup', checkBackupReminder);
        }]
    ];
    startupQueue = (async () => {
        for (const [ready, show] of queue) {
            await ready;
            await waitForStartupTurn();
            try { await show(); }
            catch (error) { console.warn('跳过不可用的启动提醒:', error); }
        }
    })();
    return startupQueue;
}

async function checkBackupReminder() {
    if (!db.backupReminderSettings || !db.backupReminderSettings.enabled) return;
    if (startupPromptsPending || document.hidden || document.querySelector(startupBlockers)) return;

    const now = Date.now();
    const lastTime = db.backupReminderSettings.lastReminderTime || 0;
    const intervalDays = db.backupReminderSettings.interval || 3;
    const intervalMs = intervalDays * 24 * 60 * 60 * 1000;

    if (!(lastTime > 0)) {
        db.backupReminderSettings.lastReminderTime = now;
        await saveData();
        return;
    }
    if (now - lastTime >= intervalMs) {
        // 延迟一点弹出，避免刚进应用太突兀
        if (confirm(`【备份提醒】\n已到您设置的 ${intervalDays} 天提醒周期，是否立即下载备份文件以防数据丢失？`)) {
            if (window.triggerManualBackup) {
                await window.triggerManualBackup();
            }
        } else {
            // 用户点否，也更新时间，进入下一个周期
            db.backupReminderSettings.lastReminderTime = now;
            await saveData();
        }
    }
}

async function checkAutoReply() {
    return checkScheduledReplies();
}

async function checkScheduledReplies(scope) {
    const now = Date.now();
    for (const char of scope ? [scope.chat] : db.characters) {
        if (char.autoReply && char.autoReply.enabled && !char.realReply?.enabled) {
            const intervalMs = (char.autoReply.interval || 60) * 60 * 1000;
            const lastTriggerTime = char.autoReply.lastTriggerTime || 0;
            
            // 检查上次触发时间
            if (now - lastTriggerTime < intervalMs) continue;
            const local = globalThis.OaoOffline;

            let lastMsgTime = 0;
            if (char.history && char.history.length > 0) {
                lastMsgTime = char.history[char.history.length - 1].timestamp;
            } else {
                // 如果没有历史记录，暂不触发，或者可以设置为创建时间
                continue;
            }

            // 检查无操作时间 (最后一条消息到现在的时间)
            if (now - lastMsgTime > intervalMs) {
                if (local?.continuity && local.store.maybe(char)) {
                    if (local.continuity.resumedRecently(char, intervalMs, now)) continue;
                    const config = char.autoReply, previous = config.lastTriggerTime;
                    if (await local.continuity.pause(char) || char.autoReply !== config || !config.enabled ||
                        config.lastTriggerTime !== previous || char.realReply?.enabled || char.history.at(-1)?.timestamp !== lastMsgTime) continue;
                }
                if (scope && (!await scope.reserve() || !scope.valid())) continue;
                console.log(`Auto-reply triggered for ${char.remarkName}`);
                char.autoReply.lastTriggerTime = now;
                scope?.marked();
                await saveData(); // 先保存触发时间，防止重复触发
                if (!scope) await getAiReply(char.id, 'private', true);
                else if (await scope.verify() && scope.valid()) {
                    await getAiReply(char.id, 'private', true, '', { companion: scope });
                }
            }
        }
    }
    // Keep legacy automatic replies unchanged; the new branch is isolated and opt-in.
    if (scope && scope.kind !== 'real') return;
    try { await window.UvURealReply?.check?.(scope); }
    catch (error) { console.warn('[真人回复] 定时检查失败:', error?.message || '未知错误'); }
}

// === 主入口 ===
async function startOao(startup) {
    initDatabase();
    // Start alongside loadData. Once the characters are visible, chat controls
    // must be bound in the same turn as before the offline feature.
    globalThis.OaoOffline?.store?.refresh().catch(error => console.warn('线下索引暂不可用', error.message));
    await init(startup);
    window.UvULifeBus?.settings().catch(error => console.warn('跨 App 设置暂未载入:', error.message));
    setupWorldBookDocumentTools();
    setupStickerAssist();
    setupExpandedEditors();
    if (window.KeepAliveManager) {
        window.KeepAliveManager.init(Boolean(db.apiSettings && db.apiSettings.keepAliveEnabled), db.apiSettings?.keepAliveOptions || {})
            .catch(error => console.warn('[KeepAlive] 初始化失败:', error?.name || 'Error'));
    }
    if (startup && chatRoomScreen.classList.contains('active')) {
        const scrollTop = messageArea.scrollTop;
        openChatRoom(currentChatId, currentChatType);
        messageArea.scrollTop = scrollTop;
    }
    if (startup) chatRoomScreen.querySelector('.chat-input-wrapper').inert = false;
}

if (!window.UvUStartupLoader) {
    document.addEventListener('DOMContentLoaded', () => startOao());
}

// === 在同一片空白处快速点击五次，打开全局 CSS 救援确认框 ===
// 将变量提升到顶层，防止混淆器错误处理闭包作用域
let globalRescueClickCount = 0;
let globalRescueLastClickTime = 0;

function setupGlobalRescueGesture() {
    const CLICK_TIMEOUT = 400; // 400ms 间隔
    const controls = [
        'button, input, select, textarea, summary, a, label, [contenteditable], [onclick]',
        'header, h1, h2, h3, h4, h5, h6, [role="heading"], .title-container, [data-oao-key], [tabindex="0"]',
        '[role="button"], [role="switch"], [role="tab"], [role="menuitem"], .kkt-item, .nav-item, .tab-item, .app-icon',
        '.modal-overlay, .action-sheet-overlay, .feature-dialog, .relationship-dialog, .message-forward-overlay, .uvu-sheet-v2',
        '.wallet-screen, .wallet-backdrop, .wallet-sheet, #global-rescue-panel, #uvu-pet-feature, #uvu-pet-settings-entry',
        '#scene-mode-modal, #scene-mode-bar, .identity-lock-panel, .identity-lock-details, .identity-lock-crop-modal',
        '.identity-lock-test-picker, .identity-lock-strategy-card, #uvu-minesweeper-screen, #uvu-gomoku-screen',
        '#uvu-game-hub-screen, #uvu-otome-screen, #oao-offline-screen, #uvu-cinema-root, .uvu-cinema-tabs, #private-bound-worldbooks-toggle'
    ].join(', ');
    let startX, startY, surface;

    document.addEventListener('click', (e) => {
        // Count physical taps in one small background area, never label-forwarded
        // clicks, keyboard activations, or a sequence across unrelated controls.
        const target = e.target;
        if (!e.isTrusted || !e.detail || !target.matches?.('html, body, main, section, article, aside, div, ul, ol') ||
            target.closest(controls) || [...target.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim())) {
            globalRescueClickCount = 0;
            globalRescueLastClickTime = 0;
            surface = null;
            return;
        }
        const now = performance.now();
        const gap = now - globalRescueLastClickTime;
        if (globalRescueClickCount && surface?.has(target) && gap >= 0 && gap < CLICK_TIMEOUT &&
            Math.hypot(e.clientX - startX, e.clientY - startY) <= 32) {
            globalRescueClickCount++;
        } else {
            surface = new WeakSet([target]); // Do not retain a removed screen after the last tap.
            startX = e.clientX;
            startY = e.clientY;
            globalRescueClickCount = 1;
        }
        globalRescueLastClickTime = now;

        if (globalRescueClickCount === 5) {
            console.log('[GlobalGesture] Triggering rescue panel!');
            showGlobalRescuePanel();
            globalRescueClickCount = 0;
            surface = null;
        }
    }, true); // 使用捕获阶段，确保尽早触发
}

function showGlobalRescuePanel() {
    // 防止重复创建
    if (document.getElementById('global-rescue-panel')) return;

    const panel = document.createElement('div');
    panel.id = 'global-rescue-panel';
    panel.style.cssText = `
        position: fixed; top: 0; left: 0; width: 100%; height: 100%;
        background: rgba(18,22,28,0.42); z-index: 999999;
        display: flex; flex-direction: column;
        justify-content: center; align-items: center;
        backdrop-filter: blur(5px);
    `;

    panel.innerHTML = `
        <div role="alertdialog" aria-modal="true" aria-labelledby="rescue-title" style="box-sizing:border-box; background:#fff; width:calc(100% - 32px); max-width:360px; max-height:calc(100% - 32px); overflow-y:auto; border-radius:24px; padding:24px 20px 20px; text-align:center;">
            <div style="width: 52px; height: 52px; background: #fcecec; border-radius: 50%; display: flex; align-items: center; justify-content: center; margin: 0 auto 15px;">
                <svg style="width: 24px; height: 24px; color: #b83b3b;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>
            </div>
            <h3 id="rescue-title" style="margin: 0 0 8px; color: #333; font-size: 18px;">全局样式救援</h3>
            <p style="margin: 0 0 20px; color: #666; font-size: 14px; line-height: 1.5;">
                仅在全局 CSS 导致界面错乱时使用。清空后无法撤销。
            </p>
            <div style="display: flex; flex-direction: column; gap: 8px;">
                <button id="rescue-clear-btn" style="background: #fcecec; color: #b83b3b; border: none; padding:8px 12px; min-height:44px; border-radius:12px; font-size:16px; font-weight: 600; cursor: pointer;">清空全局 CSS</button>
                <button id="rescue-cancel-btn" style="background: #f3f5f7; color: #181818; border: none; padding:8px 12px; min-height:44px; border-radius:12px; font-size:16px; font-weight: 600; cursor: pointer;">取消</button>
            </div>
        </div>
    `;

    document.body.appendChild(panel);

    document.getElementById('rescue-clear-btn').onclick = async () => {
        if (confirm('确定要清空全局 CSS 吗？此操作不可撤销。')) {
            db.globalCss = '';
            await saveData();
            applyGlobalCss('');
            // 更新设置页面的文本框（如果存在）
            const textarea = document.getElementById('global-beautification-css');
            if (textarea) textarea.value = '';
            
            showToast('全局 CSS 已清空，界面应已恢复正常。');
            panel.remove();
        }
    };

    document.getElementById('rescue-cancel-btn').onclick = () => {
        panel.remove();
    };
}
