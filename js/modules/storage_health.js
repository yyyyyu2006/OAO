// Browser quota covers the entire origin; the category chart below measures
// the app's JSON only. A download request is not proof that a file was saved.
(function (root) {
    'use strict';
    const key = 'oao.local-export.v1';
    const labels = { manual: '常规', chats: '含聊天', partial: '不含聊天' };
    const byId = id => document.getElementById(id);
    let generation = 0;
    let sessionExport;

    // A stalled browser estimate must not block either the other result or
    // the next startup prompt. Only time-limit reads, never an OS permission UI.
    async function probe(method) {
        let timeout;
        try {
            const storage = navigator.storage;
            if (!storage || !['estimate', 'persisted'].includes(method) || typeof storage[method] !== 'function') return;
            return await Promise.race([storage[method](), new Promise((_, reject) => {
                timeout = setTimeout(() => reject(new Error('浏览器存储响应超时')), 4000);
            })]);
        } finally { clearTimeout(timeout); }
    }

    function latest() {
        try {
            const log = JSON.parse(localStorage.getItem(key));
            if (log && Object.hasOwn(labels, log.kind) && Number.isSafeInteger(log.time) && log.time > 0 &&
                log.time <= Date.now() && (!sessionExport || log.time > sessionExport.time)) return log;
        } catch (_) { /* Browser storage may be unavailable. */ }
        return sessionExport;
    }

    function showExport() {
        const field = byId('storage-health-last');
        if (!field) return;
        const entry = latest();
        if (!entry) { field.textContent = '暂无本机记录'; return; }
        const date = new Date(entry.time);
        const time = date.toLocaleString('zh-CN', {year:'numeric', month:'2-digit', day:'2-digit',
            hour:'2-digit', minute:'2-digit', hour12:false});
        field.textContent = labels[entry.kind] + ' · ' + time;
    }

    function recordExport(kind) {
        if (!Object.hasOwn(labels, kind)) return;
        sessionExport = { time: Date.now(), kind };
        try { localStorage.setItem(key, JSON.stringify(sessionExport)); } catch (_) { /* Session only. */ }
        showExport();
        if (byId('storage-analysis-screen')?.classList.contains('active')) void refresh();
    }

    async function refresh() {
        const panel = byId('storage-persistence-container');
        if (!panel) return;
        const turn = ++generation;
        showExport();
        const [estimate, protection] = await Promise.allSettled([probe('estimate'), probe('persisted')]);
        if (generation !== turn || !panel.isConnected) return;
        const { usage, quota } = estimate.value || {};
        const known = Number.isFinite(usage) && usage >= 0 && Number.isFinite(quota) && quota > 0;
        const persisted = protection.value;
        const space = byId('storage-health-space');
        space.textContent = known ? formatBytes(usage, 1) + ' / ' + formatBytes(quota, 1)
            : estimate.status === 'rejected' ? '读取失败' : '浏览器未提供';
        const state = byId('storage-health-persistence');
        state.textContent = persisted === true ? '已开启' : persisted === false ? '未开启' :
            protection.status === 'rejected' ? '读取失败' : '浏览器未提供';
        state.classList.toggle('storage-safe', persisted === true);
        const enable = byId('manual-persist-btn');
        try { enable.hidden = persisted !== false || typeof navigator.storage?.persist !== 'function'; }
        catch (_) { enable.hidden = true; }
        const notices = [];
        if (persisted === false && enable.hidden) notices.push('浏览器未开启持久化保护，请定期备份。');
        if (known && usage >= quota * 0.9) notices.push('本站空间接近上限，建议先备份。');
        const entry = latest();
        const reminder = db.backupReminderSettings;
        if (reminder?.enabled && entry && entry.kind !== 'partial' &&
            Date.now() - entry.time >= (Number(reminder.interval) || 3) * 86400000) notices.push('已到备份周期。');
        if (entry?.kind === 'partial') notices.push('上次导出未含聊天记录。');
        if (navigator.standalone === false && persisted !== true) notices.push('可将本站添加到主屏幕，仍需定期备份。');
        byId('storage-health-alert').textContent = notices.join('');
    }

    function setup(screen) {
        const enable = screen.querySelector('#manual-persist-btn');
        if (!enable) return;
        byId('storage-health-refresh').onclick = refresh;
        enable.onclick = async () => {
            enable.disabled = true;
            try {
                if (await requestStorageProtection()) {
                    try { localStorage.setItem('storage_persist_prompted', 'true'); } catch (_) {}
                }
                await refresh();
                if (enable.hidden) byId('storage-health-refresh').focus({preventScroll:true});
            } finally { enable.disabled = false; }
        };
        // Reuse the existing selection, format, credential controls and busy guard.
        const shortcut = byId('storage-health-export');
        const credentials = byId('storage-export-credentials');
        const purpose = byId('storage-export-purpose');
        const label = () => {
            shortcut.textContent = purpose.value !== 'share' && credentials.checked
                ? '按选项导出（可能含密钥）' : '按选项导出（不含密钥）';
        };
        credentials.addEventListener('change', label);
        purpose.addEventListener('change', label);
        label();
        shortcut.onclick = () => {
            // A partial/offline load must not offer an unfiltered download.
            if (typeof storageApplyExportOptions !== 'function') {
                showToast('导出组件未加载，请刷新后重试');
                return;
            }
            byId('storage-export-btn').click();
        };
    }
    root.OAOStorageHealth = root.UvUStorageHealth = root.OwOStorageHealth = { setup, refresh, recordExport, probe };
})(globalThis);
