// Single-story handoff is separate from OωO's full backup. A file cannot opt into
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
        const hasOpening = row.floors.some(f => f.opening || f.versions.some(v => v.greeting));
        for (const m of row.members) {
            app.binding.link(m,null,false);
            if (m.shareOpenings != null || hasOpening) m.shareOpenings = false;
            delete m.contactAt;
            delete m.remoteConfirmed;
        }
        row.targets = [];
        for (const review of row.reviews) review.allowed = false;
        const local = ['context','phoneLimit','world','worldBudget','wordTarget','thoughtView','inlineStream','richFloors',
            'tavern','cardMain','cardPost','promptRegex','keepTrace','bookPriority'];
        row.settings = Object.fromEntries(local.filter(k => Object.hasOwn(row.settings,k)).map(k => [k,row.settings[k]]));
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

    async function read(source, warnings = []) {
        let data;
        try { data = JSON.parse(source.trim()); }
        catch { throw new Error('无法读取剧情 JSON，请重新选择文件'); }
        if (data?.format !== format || data.version !== 1 || !data.integrity || !data.story) {
            throw new Error('请选择 OωO 单档剧情 JSON，整机备份请在存储管理里导入');
        }
        await UvUBackupIntegrity.verify({story:data.story},data.integrity);
        app.store.validateTables({ offlineStories:[data.story], offlinePresets:[] });
        const row = detach(data.story);
        let cleared = 0, paused = 0;
        for (const entry of row.presetEdit?.entries || []) {
            if (entry.localMacros) {
                cleared++;
                if (entry.enabled && app.preset.hasBlockComment(entry.content)) {
                    entry.enabled = false;
                    paused++;
                }
            }
            delete entry.localMacros;
        }
        if (cleared) warnings.push('导入后关闭 ' + cleared + ' 个条目的扩展宏。');
        if (paused) warnings.push('含多行注释的 ' + paused + ' 个条目将停用，原文保留。请在预设中检查后再启用。');
        // Portable story files may be shared. Imported buttons are inert text until configured locally.
        if (row.quickActions) row.quickActions = row.quickActions.map(item=>({
            label:item.label, mode:'draft', content:item.content || item.label
        }));
        return row;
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
        a.download = 'OωO-' + story.title.replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').slice(0,60) + '.' + extension;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url),60000);
    }

    app.portable = { transcript, snapshot, read, restore,
        downloadJson: (title,value) => download({title},JSON.stringify(value,null,2),'json') };

    app.setupPortable = ui => {
        const { $, actions, sheet, state, field, options, guard, select, toast } = ui;
        const { esc } = app.view;

        actions.export = async () => {
            if (ui.busyHere()) throw new Error('请先完成或停止当前生成');
            const id = state.story.id;
            await ui.flushDraft();
            const row = await app.store.load(id);
            if (!row || state.story?.id !== id) throw new Error('请重新选择存档');
            const ranges = [['json','本档备份 · JSON'],['txt','公开正文 · TXT'],
                ['public','酒馆 JSONL · 公开正文'],['transfer','酒馆 JSONL · 迁移含备选']];
            sheet('导出「' + row.title + '」',
                field('范围','<select id="storyRange">' + options(ranges,'json') + '</select>') +
                '<p class="hint" id="rangeSummary"></p>', '下载', async () => {
                    const type = $('#storyRange').value;
                    if (type === 'public' || type === 'transfer') {
                        const result = app.jsonl.encode(row,type === 'transfer');
                        if (!result.count) throw new Error('当前没有可导出的公开正文');
                        return download(row,result.text,'jsonl');
                    }
                    const text = type === 'txt' ? transcript(row) : JSON.stringify(await snapshot(row));
                    download(row,text,type);
                });
            const range = $('#storyRange');
            range.onchange = () => {
                const summary = $('#rangeSummary');
                if (range.value === 'json') {
                    const count = row.floors.reduce((n,f)=>n+f.versions.length,0);
                    summary.textContent = row.floors.length + ' 楼 · ' + count + ' 个版本。含隐藏楼、私语、草稿、快捷短语、玩家身份、小结、预设与样式。角色与线上记录需另行备份。导入后默认独立。';
                    return;
                }
                const transfer = range.value === 'transfer';
                const result = app.jsonl.encode(row,transfer);
                summary.textContent = result.count + ' 楼 · 略过 ' + (row.floors.length-result.count) + ' 楼。' +
                    (transfer ? '含 ' + result.alternatives + ' 个同署名、同受众的公开备选。' +
                        (row.members.length > 1 ? '含群像成员与受众，酒馆可能忽略这些限制，请勿公开分享。' : '') :
                        '仅含当前选中的公开正文与署名。') +
                    '排除隐藏楼、私语、状态卡和草稿。' + (range.value === 'txt' ? '' : '保留时间，不含角色卡、预设、附件和线上记录。');
            };
            range.onchange();
        };

        function importChat(data,fileName) {
            const choices = [];
            for (const [i,chat] of db.characters.entries()) {
                const ids = new Set([app.binding.archiveId(chat),...(chat.archives || []).map(a=>String(a.id))]);
                for (const archiveId of ids) {
                    const source = app.binding.findChat({id:chat.id,archiveId});
                    if (!source) continue;
                    const archive = chat.archives?.find(a=>String(a.id) === archiveId)?.name || '主存档';
                    const label = [ui.label(chat),chat.remarkName].filter(Boolean).join(' / ');
                    choices.push({member:app.binding.create(source),label:'#' + (i+1) + ' ' + label + ' · ' + archive + ' · ' + (source.myName || '玩家')});
                }
            }
            if (!choices.length) throw new Error('请先在聊天中添加角色，再导入酒馆剧情');
            const list = options([['','请选择角色 · 存档 · 玩家'],...choices.map((c,i)=>[i,c.label])],'');
            const fields = data.actors.map((actor,i) => {
                const name = [actor.name,actor.avatar,!actor.present && '退场',actor.muted && '静音'].filter(Boolean).join(' · ');
                return field(name,'<select aria-label="' + esc(name) + '" data-map="' + i + '">' + list +
                    '</select><p class="hint" id="player-' + i + '"></p>');
            }).join('');
            const summary = data.messages.length + ' 楼 · ' + data.alternatives + ' 个备选 · 跳过 ' + data.skipped +
                ' 项 · 修正时间或版本 ' + data.repaired + ' 处';
            sheet('导入酒馆剧情','<p class="sub">' + summary + '</p>' +
                field('新剧情标题','<input type="text" id="chatTitle" maxlength="80" aria-label="新剧情标题" value="' +
                    esc(fileName.replace(/\.jsonl$/i,'').slice(0,80)) + '">') +
                '<p class="hint">文件玩家 · ' + esc(data.players.join('、') || '未署名') + '。请确认每位发言人对应的本地身份。</p>' + fields +
                '<p class="hint">新建独立剧情，不开启互通。仅导入正文和版本，忽略系统消息、附件、扩展设置与脚本。未标记受众的正文全员可见。</p>',
                '确认身份并导入', async () => {
                    const mapping = data.actors.map((_,i)=>choices[$('[data-map="' + i + '"]').value]?.member);
                    const title = $('#chatTitle');
                    await ui.flushDraft();
                    const story = await app.jsonl.create(data,mapping,title.value);
                    if (!state.active || !title.isConnected) return;
                    const saved = await app.store.save(story);
                    if (state.active && title.isConnected) await select(saved.id);
                });
            for (const el of ui.root.querySelectorAll('#sheet [data-map]')) {
                el.onchange = () => {
                    const player = choices[el.value]?.member.player;
                    $('#player-' + el.dataset.map).textContent = player ? [player.name,player.persona].filter(Boolean).join(' · ') : '';
                };
            }
        }

        const input = document.createElement('input');
        input.type = 'file';
        input.id = 'storyFile';
        input.accept = '.json,.jsonl,application/json,application/x-ndjson';
        input.hidden = true;
        ui.root.append(input);
        actions.importStory = () => input.click();
        input.onchange = guard(async () => {
            const file = input.files[0];
            if (!file) return;
            input.value = '';
            const source = await file.text();
            if (!state.active) return;
            if (/\.jsonl$/i.test(file.name)) return importChat(app.jsonl.parse(source),file.name);
            const warnings = [];
            const row = await read(source,warnings);
            if (!state.active) return;
            const missing = row.members.filter(m => app.binding.reason(m,app.binding.findChat(m),false));
            const controls = [['tavern','酒馆兼容'],['cardMain','角色卡主提示'],['cardPost','历史后指令'],
                ['promptRegex','请求正则'],['keepTrace','请求摘要']].filter(([key]) => row.settings[key]).map(([,name]) => name);
            const details = `<p class="sub">${esc(row.title)} · ${row.floors.length} 楼 · ${row.members.length} 人</p>
                <p class="hint">作为独立剧情打开。互通、通话和小结引用需重新开启。</p>` +
                warnings.map(message => '<p class="note">' + esc(message) + '</p>').join('') +
                (controls.length ? '<p class="hint">本档将保留已勾选项 · ' + controls.join('、') + '</p>' : '') +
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
