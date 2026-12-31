(() => {
    'use strict';
    const app = globalThis.OaoOffline ||= {};
    const binding = app.binding;
    const id = () => globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
    const text = value => typeof value === 'string';
    const hasId = value => text(value) && value.length > 0;
    const record = value => value && typeof value === 'object' && !Array.isArray(value);
    const distinct = values => new Set(values).size === values.length;
    const strings = values => Array.isArray(values) && values.every(text);
    const optionalText = value => value == null || text(value);
    const flags = map => map == null || record(map) && Object.values(map).every(v => typeof v === 'boolean');
    const participantIds = (values, members) => Array.isArray(values) && distinct(values) &&
        values.every(key => members.has(key));

    function create(title, members, scene = '') {
        return {
            id: id(), rev: 0, title: title.trim(), scene, members, floors: [], reviews: [], targets: [],
            createdAt: Date.now(), updatedAt: Date.now(), presetId: 'builtin', settings: {},
            note: { text: '', depth: 4, freq: 1, position: 'inchat' }, theme: {}, draft: ''
        };
    }

    function targets(story) {
        return story.members.filter(m => m.linked).map(m => JSON.stringify([String(m.id), m.archiveId]));
    }

    function validMember(m) {
        return record(m) && hasId(m.id) && hasId(m.archiveId) && record(m.player) &&
            text(m.player.name) && text(m.player.persona) && typeof m.linked === 'boolean' &&
            typeof m.present === 'boolean' && typeof m.muted === 'boolean' && typeof m.calls === 'boolean' &&
            (m.shareOpenings == null || typeof m.shareOpenings === 'boolean') &&
            Number.isFinite(m.weight) && m.weight >= 0 && m.weight <= 100 &&
            ['unknown', 'together', 'apart', 'remote', 'past'].includes(m.contact) &&
            (!m.calls || m.linked) && (m.omitVersions == null || strings(m.omitVersions)) &&
            (m.phoneJournals == null || m.linked && strings(m.phoneJournals)) &&
            (m.omitMessages == null || Array.isArray(m.omitMessages) && m.omitMessages.every(id => text(id) || Number.isFinite(id))) &&
            (m.excerpts == null || record(m.excerpts) && Object.values(m.excerpts).every(text)) &&
            [m.phoneCutoff,m.phoneResume,m.contactAt].every(value => value == null || Number.isFinite(value)) &&
            [m.acceptConflict,m.remoteConfirmed].every(value => value == null || typeof value === 'boolean') &&
            (!m.linked || hasId(m.versionAtLink));
    }

    function validFloor(f, members) {
        return record(f) && hasId(f.id) && Array.isArray(f.versions) && f.versions.length &&
            Number.isInteger(f.selected) && f.selected >= 0 && f.selected < f.versions.length &&
            f.versions.every(v => record(v) && hasId(v.id) && hasId(v.text) && Number.isFinite(v.time) &&
                ['user', 'assistant', 'narrator'].includes(v.role) &&
                (v.role !== 'assistant' || members.has(v.author)) &&
                optionalText(v.anchor) && (v.eventAt == null || Number.isFinite(v.eventAt)) &&
                optionalText(v.reasoning) && (v.private == null || typeof v.private === 'boolean') &&
                participantIds(v.audience,members)) &&
            distinct(f.versions.map(v => v.id));
    }

    function validJob(job, story, members) {
        if (job == null) return true;
        if (!record(job) || !hasId(job.id) || !Array.isArray(job.speakers) || !distinct(job.speakers) ||
            !job.speakers.every(id => members.has(id) || id === 'narrator' && members.size > 1) ||
            !Number.isInteger(job.index) || job.index < 0 || job.index >= job.speakers.length ||
            !['reply','impersonate','continue','regen','swipe'].includes(job.mode) ||
            ![job.fragment,job.prefix,job.error,job.model].every(optionalText) ||
            job.audience != null && !participantIds(job.audience,members)) return false;
        if (job.mode === 'reply' || job.mode === 'impersonate') return !job.source;
        const last = story.floors.findLast(f => !f.hidden);
        return !!last && last.id === job.source && job.speakers.length === 1 &&
            last.versions[last.selected].author === job.speakers[0];
    }

    function validSettings(settings) {
        return record(settings) &&
            ['tavern','cardMain','cardPost','keepTrace','promptRegex','inlineStream','richFloors'].every(k => settings[k] == null || typeof settings[k] === 'boolean') &&
            (settings.bookPriority == null || ['story','player','character'].includes(settings.bookPriority)) &&
            optionalText(settings.model) && optionalText(settings.route) &&
            (settings.wordTarget == null || Number.isInteger(settings.wordTarget) && settings.wordTarget >= 1 && settings.wordTarget <= 100000) &&
            (settings.thoughtView == null || ['fold','hide','show'].includes(settings.thoughtView)) &&
            (settings.streaming == null || typeof settings.streaming === 'boolean') &&
            [settings.context,settings.phoneLimit].every(n => n == null || Number.isInteger(n) && n >= 1024 && n <= 2000000) &&
            (settings.worldBudget == null || Number.isInteger(settings.worldBudget) && settings.worldBudget >= 0);
    }

    function validPreset(preset) {
        if (!record(preset) || !hasId(preset.id) || !hasId(preset.name) ||
            !Array.isArray(preset.entries) || !preset.entries.length || preset.entries.length > 3001 ||
            preset.templates != null && (!record(preset.templates) || !Object.values(preset.templates).every(text)) ||
            !Array.isArray(preset.scripts) || !Array.isArray(preset.report) || !record(preset.params) ||
            !Number.isInteger(preset.params.maxTokens) || preset.params.maxTokens < 1) return false;
        return preset.entries.every(e => record(e) && hasId(e.key) && text(e.content) && text(e.name) &&
            (e.localMacros == null || typeof e.localMacros === 'boolean') &&
            typeof e.enabled === 'boolean' && ['system','assistant','user'].includes(e.role) &&
            (!e.absolute || Number.isInteger(e.depth) && e.depth >= 0 && Number.isFinite(e.order)) &&
            (!e.triggers || Array.isArray(e.triggers) && e.triggers.every(text))) &&
            distinct(preset.entries.map(e => e.key)) && preset.report.every(text) &&
            preset.scripts.every(s => record(s) && text(s.name) && text(s.find) && text(s.replace) &&
                Array.isArray(s.placement) && Array.isArray(s.trim) && s.trim.every(text));
    }

    function validQuickActions(rows) {
        return Array.isArray(rows) && rows.length <= 24 && rows.every(row=>record(row) &&
            text(row.label) && row.label.trim() && row.label.length <= 30 && text(row.content) && row.content.length <= 240 &&
            (['draft','send'].includes(row.mode) ? !!row.content.trim() :
                ['preview','note','reading','export','continue','regen','impersonate'].includes(row.mode) && !row.content));
    }

    function validRules(list) {
        return Array.isArray(list) && list.length <= 100 && list.every(r =>
            record(r) && hasId(r.id) && hasId(r.name) && hasId(r.find) && r.find.length <= 12000 &&
            text(r.replace) && strings(r.trim) && Array.isArray(r.placement) && r.placement.length &&
            r.placement.every(p=>p===1 || p===2) && r.markdownOnly === true && r.promptOnly === false &&
            typeof r.disabled === 'boolean' && typeof r.runOnEdit === 'boolean' &&
            [r.minDepth,r.maxDepth].every(d=>d==null || Number.isFinite(d) && d>=0)) &&
            distinct(list.map(r=>r.id));
    }

    function validReview(r, members) {
        return record(r) && hasId(r.id) && members.has(r.member) && hasId(r.archive) &&
            hasId(r.title) && hasId(r.text) && r.text.length <= 300 && r.title.length <= 48 &&
            hasId(r.signature) && Number.isFinite(r.time) && Number.isFinite(r.updatedAt) &&
            ['open','done','past'].includes(r.phase) && typeof r.allowed === 'boolean' &&
            typeof r.favorite === 'boolean' && typeof r.approved === 'boolean' &&
            Array.isArray(r.sources) && r.sources.length > 0 && r.sources.length <= 32 &&
            r.sources.every(hasId) && distinct(r.sources);
    }

    function validateStory(story) {
        const invalid = () => { throw new Error('线下剧情的版本、归属或楼层无效'); };
        if (!record(story) || !hasId(story.id) || !hasId(story.title) || !text(story.scene) ||
            !Number.isInteger(story.rev) || story.rev < 1 || !hasId(story.stamp) || !Number.isFinite(story.updatedAt) ||
            !Array.isArray(story.members) || !story.members.length || !story.members.every(validMember) ||
            !validSettings(story.settings) || !record(story.theme) || !record(story.note) || !text(story.note.text) ||
            !optionalText(story.timeAnchor) || !optionalText(story.beforeImpersonate) ||
            story.displayRules != null && !validRules(story.displayRules) ||
            !flags(story.bookEnabled) || !flags(story.regexEnabled) ||
            story.used != null && !strings(story.used) ||
            story.quickActions != null && !validQuickActions(story.quickActions) ||
            story.quickReplies != null && (!strings(story.quickReplies) || story.quickReplies.length > 24 ||
                story.quickReplies.some(s => !s.trim() || s.length > 240 || /[\r\n]/.test(s))) ||
            !text(story.draft) || !hasId(story.presetId) || !Array.isArray(story.reviews) ||
            !Array.isArray(story.floors) || JSON.stringify(story.targets) !== JSON.stringify(targets(story))) invalid();
        if (story.presetEdit && (!validPreset(story.presetEdit) || story.presetId !== story.presetEdit.id)) invalid();
        if (story.books && (!Array.isArray(story.books) || !story.books.every(b => record(b) &&
            hasId(b.id) && (b.owner == null || hasId(b.owner)) && text(b.content) && strings(b.keys) && strings(b.secondary)))) invalid();
        const members = new Set(story.members.map(m => m.id));
        if (members.size !== story.members.length || !story.floors.every(f => validFloor(f, members)) ||
            !distinct(story.floors.map(f => f.id)) || !distinct(story.floors.flatMap(f => f.versions.map(v => v.id))) ||
            !story.reviews.every(r => validReview(r,members)) || !distinct(story.reviews.map(r => r.id)) ||
            !validJob(story.pending,story,members) ||
            story.whisper && story.whisper !== 'aside' && !members.has(story.whisper) ||
            story.nextSpeaker && story.nextSpeaker !== 'narrator' && !members.has(story.nextSpeaker)) invalid();
    }

    function validateTables(tables) {
        if (!Object.hasOwn(tables, 'offlineStories') && !Object.hasOwn(tables, 'offlinePresets')) return;
        if (!Array.isArray(tables.offlineStories) || !Array.isArray(tables.offlinePresets)) throw new Error('线下备份缺少存档或预设表');
        tables.offlineStories.forEach(validateStory);
        if (!distinct(tables.offlineStories.flatMap(row => row.targets))) throw new Error('一个私聊存档存在多条互通主线');
        if (tables.offlinePresets.some(p => !validPreset(p) || p.id === 'builtin')) throw new Error('线下预设格式无效');
        const ids = tables.offlinePresets.map(p => p.id);
        if (!distinct(ids) || !distinct(tables.offlineStories.map(s => s.id)) ||
            tables.offlineStories.some(s => !s.presetEdit && s.presetId !== 'builtin' && !ids.includes(s.presetId))) {
            throw new Error('线下备份包含重复记录或缺失预设');
        }
    }

    // Cache only indexed keys. Every actual read still checks the authoritative row.
    let active = new Set();
    const changeKey = 'oao-offline-changed';
    let seen;
    function generation() {
        try { return localStorage.getItem(changeKey); } catch { return null; }
    }

    async function refresh(changed = false) {
        if (!dexieDB?.offlineStories) return;
        if (changed) {
            try { localStorage.setItem(changeKey, id()); } catch { /* private windows may limit storage */ }
        }
        const atStart = generation();
        const keys = await dexieDB.offlineStories.orderBy('targets').uniqueKeys();
        if (generation() === atStart) {
            seen = atStart;
            active = new Set(keys);
        }
    }

    function maybe(chat) {
        return typeof dexieDB !== 'undefined' && !!dexieDB?.offlineStories &&
            (active.has(binding.target(chat)) || seen !== generation());
    }

    async function linked(chat) {
        if (seen !== generation()) await refresh();
        if (!active.has(binding.target(chat))) return null;
        return dexieDB.offlineStories.where('targets').equals(binding.target(chat)).first();
    }

    function prepare(data) {
        const row = structuredClone(data);
        row.rev++;
        row.stamp = id();
        row.updatedAt = Date.now();
        row.targets = targets(row);
        validateStory(row);
        app.review?.invalidate(row);
        return row;
    }

    function assertCurrent(current, original) {
        if (current ? current.stamp !== original.stamp : original.rev !== 0) {
            throw new Error('剧情已在其他窗口更新或删除，请重新打开存档');
        }
    }

    async function save(data, transfer, newPreset) {
        const table = dexieDB.offlineStories;
        const row = prepare(data);
        const transitions = [];
        const tables = newPreset ? [table, dexieDB.offlinePresets] : [table];
        const changed = await dexieDB.transaction('rw', tables, async () => {
            const old = await table.get(row.id);
            assertCurrent(old, data);
            if (newPreset) {
                if (!validPreset(newPreset) || newPreset.id === 'builtin' || newPreset.id !== row.presetId) {
                    throw new Error('线下预设格式无效');
                }
                await dexieDB.offlinePresets.add(newPreset);
            }
            for (const key of row.targets) {
                const other = await table.where('targets').equals(key).first();
                if (!other || other.id === row.id) continue;
                if (other.id !== transfer?.id || other.stamp !== transfer.stamp) {
                    throw new Error('此存档已有互通主线「' + other.title + '」，请先确认切换');
                }
                const member = other.members.find(m => JSON.stringify([m.id, m.archiveId]) === key);
                binding.link(member, null, false);
                const replacement = prepare(other);
                transitions.push([await table.get(other.id), replacement]);
                await table.put(replacement);
            }
            if (old?.used) row.used = old.used;
            if (old?.targets?.length || row.targets.length) {
                const facts = s => JSON.stringify([s?.members, s?.floors, s?.reviews]);
                if (facts(old) !== facts(row)) transitions.push([old, row]);
            }
            await table.put(row);
            return JSON.stringify(old?.targets || []) !== JSON.stringify(row.targets);
        });
        if (newPreset) app.preset?.catalog.set(newPreset.id, newPreset);
        for (const [before, after] of transitions) app.continuity?.changed(before, after);
        if (changed) await refresh(true);
        return row;
    }

    async function remove(story) {
        const table = dexieDB.offlineStories;
        await dexieDB.transaction('rw', table, async () => {
            assertCurrent(await table.get(story.id), story);
            await table.delete(story.id);
        });
        if (story.targets.length) {
            app.continuity?.changed(story, null);
            await refresh(true);
        }
    }

    app.store = {
        create, id, validateStory, validateTables, refresh, maybe, linked, save, remove,
        load: key => dexieDB.offlineStories.get(key),
        list: () => dexieDB.offlineStories.orderBy('updatedAt').reverse().toArray()
    };
})();
