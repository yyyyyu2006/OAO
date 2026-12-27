// Single-story handoff is separate from OAO's full backup. A file cannot opt into
// phone access or modify the recipient's preset catalog.
(() => {
    'use strict';
    const app = globalThis.OaoOffline;
    const format = 'oao-offline-story';

    function transcript(story) {
        const lines = [];
        for (const floor of story.floors) {
            const v = app.prompt.selected(floor);
            if (floor.hidden || v.private || !v.audience.length) continue;
            const body = app.continuity.observable(v);
            if (!body) continue;
            const person = story.members.find(m => m.id === v.author);
            const name = v.role === 'user' ? story.members[0].player.name || '玩家' :
                person ? app.group.label(story,person) : '旁白';
            lines.push(name + '：' + body);
        }
        if (!lines.length) throw new Error('当前没有可导出的公开正文');
        return lines.join('\n\n');
    }

    function detach(story) {
        const row = structuredClone(story);
        for (const m of row.members) {
            app.binding.link(m,null,false);
            delete m.contactAt;
            delete m.remoteConfirmed;
        }
        row.targets = [];
        for (const review of row.reviews) review.allowed = false;
        const { context, phoneLimit, world, worldBudget } = row.settings;
        row.settings = { context, phoneLimit, world, worldBudget, wordTarget: row.settings.wordTarget, thoughtView: row.settings.thoughtView };
        delete row.importId;
        return row;
    }

    async function snapshot(story) {
        const row = detach(story);
        if (!row.presetEdit && row.presetId !== 'builtin') {
            row.presetEdit = await dexieDB.offlinePresets.get(row.presetId);
        }
        app.store.validateTables({ offlineStories:[row], offlinePresets:[] });
        const integrity = await UvUBackupIntegrity.create({story:row});
        return {format,version:1,story:row,integrity};
    }

    async function read(source) {
        let data;
        try { data = JSON.parse(source.trim()); }
        catch { throw new Error('无法读取剧情 JSON，请重新选择文件'); }
        if (data?.format !== format || data.version !== 1 || !data.integrity || !data.story) {
            throw new Error('请选择 OAO 单档剧情 JSON，整机备份请在存储管理里导入');
        }
        await UvUBackupIntegrity.verify({story:data.story},data.integrity);
        app.store.validateTables({ offlineStories:[data.story], offlinePresets:[] });
        return detach(data.story);
    }

    async function restore(row) {
        const existing = await app.store.load(row.id);
        if (existing) {
            if (existing.stamp === row.stamp || existing.importId === row.stamp) {
                return { story:existing, duplicate:true };
            }
            throw new Error('已存在同一剧情的另一版本，已保留本地存档');
        }
        const copy = detach(row);
        copy.importId = row.stamp;
        copy.rev = 0;
        delete copy.stamp;
        return {story:await app.store.save(copy),duplicate:false};
    }

    function download(story, text, extension) {
        const type = extension === 'json' ? 'application/json' : 'text/plain;charset=utf-8';
        const url = URL.createObjectURL(new Blob([text],{type}));
        const a = document.createElement('a');
        a.href = url;
        a.download = 'OAO-' + story.title.replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').slice(0,60) + '.' + extension;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url),60000);
    }

    app.portable = { transcript, snapshot, read, restore };

    app.setupPortable = ui => {
        const { $, actions, sheet, state, field, options, guard, select, toast } = ui;
        const { esc } = app.view;

        actions.export = async () => {
            if (ui.busyHere()) throw new Error('请先完成或停止当前生成');
            const id = state.story.id;
            await ui.flushDraft();
            const row = await app.store.load(id);
            if (!row || state.story?.id !== id) throw new Error('请重新选择存档');
            const ranges = [['json','本档备份 · JSON'],['txt','公开正文 · TXT']];
            sheet('导出「' + row.title + '」',
                field('范围','<select id="storyRange">' + options(ranges,'json') + '</select>') +
                '<p class="hint" id="rangeSummary"></p>', '下载', async () => {
                    const type = $('#storyRange').value;
                    const text = type === 'txt' ? transcript(row) : JSON.stringify(await snapshot(row));
                    download(row,text,type);
                });
            const range = $('#storyRange');
            range.onchange = () => {
                $('#rangeSummary').textContent = range.value === 'txt'
                    ? '仅含选中版本的公开发言与动作。隐藏楼、私语、状态卡和草稿已排除。'
                    : '含本档全部版本、隐藏楼、私语、草稿、玩家身份、小结、预设与样式。角色与线上记录需另行备份。导入后默认独立。';
            };
            range.onchange();
        };

        const input = document.createElement('input');
        input.type = 'file';
        input.id = 'storyFile';
        input.accept = '.json,application/json';
        input.hidden = true;
        ui.root.append(input);
        actions.importStory = () => input.click();
        input.onchange = guard(async () => {
            const file = input.files[0];
            if (!file) return;
            input.value = '';
            const row = await read(await file.text());
            if (!state.active) return;
            const missing = row.members.filter(m => app.binding.reason(m,app.binding.findChat(m),false));
            const details = `<p class="sub">${esc(row.title)} · ${row.floors.length} 楼 · ${row.members.length} 人</p>
                <p class="hint">作为独立剧情打开。互通、通话和小结引用需重新开启。</p>` +
                (missing.length ? `<p class="note">${missing.length} 人待重绑，可先阅读原文。</p>` : '');
            sheet('导入剧情',details,'确认导入', async () => {
                await ui.flushDraft();
                const imported = await restore(row);
                await select(imported.story.id);
                toast(imported.duplicate ? '已打开已有的剧情' : '已导入独立剧情');
            });
        });
    };
})();
