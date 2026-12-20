(function (global) {
    'use strict';

    const engine = global.UvUOtomeEngine;
    const writeQueues = new Map();

    function table(name) {
        const result = global.dexieDB?.[name];
        if (!result) throw new Error('文游本地存储尚未初始化');
        return result;
    }

    function keyFor(projectId, runId, slotId) {
        return `${projectId}:${runId}:${slotId}`;
    }

    function legacySlot(slotId) {
        if (slotId === 'auto') return 'auto';
        const match = /^manual-([1-6])$/.exec(slotId);
        return match ? Number(match[1]) : null;
    }

    async function assertProjectGeneration(projectId, generation) {
        if (projectId === 'demo-rain') return;
        const project = await table('otomeProjects').get(projectId);
        if (!project || (generation !== undefined && generation !== (project.installGeneration || ''))) {
            throw new Error('作品已删除或重新导入，请从书架重新打开。');
        }
    }

    async function saveState(projectId, runId, slotId, state, details = {}) {
        const id = keyFor(projectId, runId, slotId);
        const previous = writeQueues.get(id) || Promise.resolve();
        const operation = previous.catch(() => {}).then(async () => {
            let row;
            await global.dexieDB.transaction('rw', table('otomeSaves'), table('otomeProjects'), async () => {
                await assertProjectGeneration(projectId, details.installGeneration);
                const existing = await table('otomeSaves').get(id);
                row = {
                    id, projectId, runId, slotId,
                    slot: legacySlot(slotId) ?? slotId,
                    schemaVersion: 1,
                    revision: (existing?.revision || 0) + 1,
                    chapterId: details.chapterId || null,
                    locationId: details.locationId || null,
                    summary: details.summary || {},
                    thumbnailRef: details.thumbnailRef || null,
                    state: structuredClone(state),
                    savedAt: Date.now()
                };
                await table('otomeSaves').put(row);
            });
            return row;
        });
        writeQueues.set(id, operation);
        try { return await operation; }
        finally { if (writeQueues.get(id) === operation) writeQueues.delete(id); }
    }

    async function readState(projectId, runId, slotId) {
        const id = keyFor(projectId, runId, slotId);
        const current = await table('otomeSaves').get(id);
        if (current?.state?.schemaVersion === 1 && current.state.projectId === projectId) return current;

        if (projectId === 'demo-rain') {
            const oldSlot = legacySlot(slotId);
            if (oldSlot !== null) {
                const legacy = await table('otomeSaves').get(`${projectId}:${oldSlot}`);
                if (legacy) return engine.migrateLegacySave(legacy, runId) || legacy;
            }
        }
        return null;
    }

    async function latestAutoSave(projectId) {
        const rows = await table('otomeSaves').where('projectId').equals(projectId).toArray();
        return rows.filter(row => row.slotId === 'auto' || row.slot === 'auto')
            .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))[0] || null;
    }

    async function latestSave(projectId) {
        const rows = await table('otomeSaves').where('projectId').equals(projectId).toArray();
        return rows.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))[0] || null;
    }

    async function listSaveRuns(projectId) {
        const rows = await table('otomeSaves').where('projectId').equals(projectId).toArray();
        const runs = new Map();
        for (const row of rows) {
            if (!row.runId && projectId !== 'demo-rain') continue;
            const runId = row.runId || '';
            runs.set(runId, Math.max(runs.get(runId) || 0, Number(row.savedAt) || 0));
        }
        return [...runs].map(([runId, savedAt]) => ({ runId, savedAt })).sort((a, b) => b.savedAt - a.savedAt);
    }

    async function listSaves(projectId, runId) {
        const rows = await table('otomeSaves').where('projectId').equals(projectId).toArray();
        const current = rows.filter(row => row.runId && row.runId === runId);
        if (projectId === 'demo-rain' && !runId) {
            for (const row of rows.filter(item => !item.runId && ['auto', 1, 2, 3, 4, 5, 6].includes(item.slot))) {
                const migrated = engine.migrateLegacySave(row, runId);
                if (migrated && !current.some(item => item.slotId === migrated.slotId)) current.push(migrated);
            }
        }
        return current.sort((a, b) => String(a.slotId).localeCompare(String(b.slotId)));
    }

    async function saveProject(project, options = {}) {
        const validation = engine.validateProject(project);
        if (!validation.valid) throw new Error(validation.errors.join('；'));
        const id = options.id || project.metadata.id;
        return global.dexieDB.transaction('rw', table('otomeProjects'), async () => {
            const existing = await table('otomeProjects').get(id);
            const installGeneration = existing ? existing.installGeneration || '' : global.crypto.randomUUID();
            const row = { ...structuredClone(project), id, projectId: id, installGeneration,
                updatedAt: Date.now(), installed: options.installed !== false };
            await table('otomeProjects').put(row);
            return row;
        });
    }

    async function getProject(projectId) {
        return table('otomeProjects').get(projectId);
    }

    async function listProjects() {
        return table('otomeProjects').toArray();
    }

    async function setInstalled(projectId, installed) {
        const current = await getProject(projectId);
        if (!current) throw new Error('找不到这部作品');
        const next = { ...current, installed: Boolean(installed), updatedAt: Date.now() };
        await table('otomeProjects').put(next);
        return next;
    }

    async function playerData(projectId) {
        return await table('otomePlayerData').get(projectId) || { id: projectId, projectId, cgs: [], endings: [], createdAt: Date.now() };
    }

    async function unlock(projectId, type, id, installGeneration) {
        if (!['cgs', 'endings'].includes(type) || typeof id !== 'string') throw new Error('图鉴解锁信息无效');
        const db = global.dexieDB;
        let next;
        await db.transaction('rw', table('otomePlayerData'), table('otomeProjects'), async () => {
            await assertProjectGeneration(projectId, installGeneration);
            const current = await table('otomePlayerData').get(projectId) || { id: projectId, projectId, cgs: [], endings: [] };
            next = { ...current, [type]: [...new Set([...(current[type] || []), id])], updatedAt: Date.now() };
            await table('otomePlayerData').put(next);
        });
        return next;
    }

    async function removeProject(projectId) {
        await global.dexieDB.transaction('rw', table('otomeProjects'), table('otomeSaves'), table('otomePlayerData'), table('otomeAssets'), async () => {
            const saves = await table('otomeSaves').where('projectId').equals(projectId).primaryKeys();
            await table('otomeSaves').bulkDelete(saves);
            const assets = await table('otomeAssets').where('projectId').equals(projectId).primaryKeys();
            await table('otomeAssets').bulkDelete(assets);
            await table('otomePlayerData').delete(projectId);
            await table('otomeProjects').delete(projectId);
        });
    }

    async function importProject(project) {
        const validated = engine.validateProject(project);
        if (!validated.valid) throw new Error(validated.errors.join('；'));
        const existing = await getProject(project.metadata.id);
        const imported = structuredClone(project);
        if (existing || project.metadata.id === 'demo-rain') {
            imported.metadata.id = `${project.metadata.id}-copy-${Date.now().toString(36)}`;
        }
        return saveProject(imported, { id: imported.metadata.id });
    }

    async function exportProject(projectId) {
        const row = await getProject(projectId);
        if (!row) throw new Error('找不到这部作品');
        const { id, projectId: ignored, updatedAt, installed, installGeneration, ...project } = row;
        return JSON.stringify(project, null, 2);
    }

    const api = { keyFor, saveState, readState, latestAutoSave, latestSave, listSaves, listSaveRuns,
        saveProject, getProject, listProjects, setInstalled, playerData, unlock, removeProject, importProject, exportProject };
    global.UvUOtomeStorage = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
