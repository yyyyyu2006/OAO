(() => {
    'use strict';
    const app = globalThis.OaoOffline;
    const titles = { main:'主开场', alt:'备选', group:'群聊专用', manual:'手写' };
    const label = row => titles[row.type] + (row.index ? ' ' + row.index : '');
    const random = list => list[Math.floor(Math.random() * list.length)];
    const fields = ['first_mes','alternate_greetings','group_only_greetings'];
    const pick = data => Object.fromEntries(fields.map(k => [k, data[k] ?? (k === 'first_mes' ? '' : [])]));
    const counts = rows => ['main','alt','group'].map(type =>
        titles[type] + ' ' + rows.filter(row => row.type === type).length).join(' · ');

    // Only the explicitly selected archive gets an overlay. Never re-import a contact.
    async function saveLibrary(member, before, value) {
        const table = dexieDB.characters;
        function update(owner, validate = true) {
            const chat = app.binding.findChat(member,owner);
            if (!owner || !chat || validate && (app.binding.reason(member,chat,false) || JSON.stringify(chat.offlineOpenings) !== before)) {
                throw new Error('存档已变更，请重新选择');
            }
            const archive = owner.archives?.find(a => String(a.id) === member.archiveId);
            const targets = app.binding.archiveId(owner) === member.archiveId ? [owner] : [];
            if (archive?.data) targets.push(archive.data);
            for (const target of targets) {
                if (value) target.offlineOpenings = structuredClone(value);
                else delete target.offlineOpenings;
            }
        }
        await runDataPersistence(() => dexieDB.transaction('rw', table, async () => {
            await assertPersistedRecordsCurrent(table,[member]);
            const row = await table.get(member.id);
            update(row);
            await table.put(row);
            stagePersistedRecords(table,[row]);
            afterDataPersistenceCommit(() => {
                const live = db.characters.find(c => c.id === member.id);
                if (live && app.binding.findChat(member,live)) update(live,false);
            });
        }));
    }

    async function readLibrary(file) {
        if (!/\.(png|json)$/i.test(file.name)) throw new Error('请选择角色卡 PNG 或 JSON');
        const png = /\.png$/i.test(file.name);
        if (file.size > (png ? UvUCardPng.maxFileBytes : 8*1024*1024)) throw new Error('角色卡文件过大');
        const card = png ? UvUCardPng.read(new Uint8Array(await file.arrayBuffer())) : JSON.parse(await file.text());
        const data = card?.data || card;
        if (!data?.name) throw new Error('未读到角色名，请核对原卡');
        const content = pick(data);
        for (const key of fields.slice(1)) {
            if (typeof content[key] === 'string') content[key] = [content[key]];
        }
        const result = UvUCharacterCard.retain({ name:data.name, ...content }).data;
        if (!app.prompt.openingList(result).length) throw new Error('卡内没有有效开场白');
        return result;
    }

    function library(ui, box, chat, changed, busy) {
        const { esc } = app.view;
        const { prompt, binding } = app;
        const member = binding.create(chat);
        const before = JSON.stringify(chat.offlineOpenings);
        const current = prompt.openings(chat);
        const status = box.querySelector('[role="status"]');
        const file = box.querySelector('input');
        const area = box.querySelector('.opening-import');
        let loading = false;
        file.onchange = ui.guard(async () => {
            if (!file.files[0] || loading) return;
            area.oninput = area.onclick = null;
            area.replaceChildren();
            file.disabled = loading = true;
            busy(1);
            status.textContent = '正在读取…';
            try {
                const data = await readLibrary(file.files[0]);
                if (!box.isConnected) return;
                const rows = prompt.openingList(data);
                const archive = db.characters.find(c => c.id === chat.id)?.archives?.find(a => String(a.id) === member.archiveId);
                status.textContent = (data.name === chat.realName ? '' : '角色名不同，请核对。') +
                    data.name + ' → ' + chat.realName + ' · ' + (archive?.name || '主存档');
                area.innerHTML = `<p class="hint">现有 ${counts(current)}<br>读到 ${counts(rows)}</p>
                    ${fields.map((key,i) => `<label><input type="checkbox" value="${key}" ${data[key]?.length ? 'checked' : ''}>
                    ${titles[['main','alt','group'][i]]}</label>`).join('')}
                    <div class="opening-raw">${rows.map(r => `<strong>${label(r)}</strong>\n${esc(r.raw)}`).join('\n\n')}</div>
                    <button type="button" class="btn primary">确认覆盖所选类别</button>`;
                area.querySelector('button').onclick = () => {
                    const checks = [...area.querySelectorAll('input:checked')];
                    if (!checks.length) return ui.toast('请选择需要补读的类别');
                    const value = pick(chat.offlineOpenings || prompt.card(chat));
                    for (const item of checks) value[item.value] = data[item.value];
                    store(value);
                };
            } catch (e) {
                status.textContent = e instanceof SyntaxError ? '无法解析角色卡 JSON' : e.message;
            } finally {
                file.value = '';
                file.disabled = loading = false;
                busy(-1);
            }
        });
        const store = ui.guard(async value => {
            if (loading || !box.isConnected) return;
            loading = true;
            busy(1);
            box.disabled = true;
            try {
                await saveLibrary(member,before,value);
                if (box.isConnected) changed();
                if (ui.state.drawer === 'card') ui.drawer('card',false);
                ui.toast(value ? '已保存到所选存档，原卡未修改' : '已恢复原卡开场');
            } finally {
                box.disabled = loading = false;
                busy(-1);
            }
        });
        // Edits are local to this draft until the user confirms the archive write.
        box.querySelector('[data-library]').onclick = () => {
            if (loading) return;
            status.textContent = '编辑当前存档的开场库，保存后用于新剧情。';
            const value = structuredClone(pick(chat.offlineOpenings || prompt.card(chat)));
            function draw() {
                const inputs = fields.map((key,kind) => {
                    const list = kind ? value[key] : [value[key]];
                    const title = titles[['main','alt','group'][kind]];
                    return list.map((raw,i) => `<div data-field="${key}" data-index="${i}">
                        <label>${title}${kind ? ' ' + (i+1) : ''}<textarea rows="3">${esc(raw)}</textarea></label>
                        ${kind ? `<button type="button" class="btn small ghost" data-move="-1" ${i ? '' : 'disabled'}>上移</button>
                            <button type="button" class="btn small ghost" data-move="1" ${i+1 < list.length ? '' : 'disabled'}>下移</button>
                            <button type="button" class="btn small ghost" data-remove>移除</button>` : ''}
                        </div>`).join('') + (kind ? `<button type="button" class="btn ghost small" data-add="${key}">新增${title}</button>` : '');
                });
                area.innerHTML = inputs.join('') + '<button type="button" class="btn primary" data-save>保存到本档</button>';
            }
            area.oninput = e => {
                const row = e.target.closest('[data-field]');
                if (!row) return;
                const { field,index } = row.dataset;
                if (field === 'first_mes') value[field] = e.target.value;
                else value[field][index] = e.target.value;
            };
            area.onclick = ui.guard(e => {
                const el = e.target.closest('button');
                if (!el) return;
                if (el.hasAttribute('data-save')) {
                    const valid = UvUCharacterCard.retain({ name:chat.realName,...value }).data;
                    if (!prompt.openingList(valid).length) throw new Error('请至少保留一条开场白');
                    return store(pick(valid));
                }
                const key = el.dataset.add;
                if (key) value[key].push('');
                else {
                    const {field,index} = el.closest('[data-field]').dataset;
                    const list = value[field], i = Number(index);
                    if (el.hasAttribute('data-remove')) {
                        if (!el.dataset.sure) {
                            el.dataset.sure = '1';
                            el.textContent = '确认移除';
                            return;
                        }
                        list.splice(i,1);
                    } else {
                        const j = i + Number(el.dataset.move);
                        [list[i],list[j]] = [list[j],list[i]];
                    }
                }
                draw();
                if (key) area.querySelectorAll('[data-field="' + key + '"] textarea')[value[key].length-1].focus();
            });
            draw();
        };
        const restore = box.querySelector('[data-restore]');
        if (restore) restore.onclick = () => {
            if (!restore.dataset.confirm) {
                restore.textContent = '确认移除本档补读内容';
                restore.dataset.confirm = '1';
            } else store(null);
        };
    }

    app.createOpenings = (ui, initial) => {
        const { $, options } = ui;
        const { prompt, binding } = app;
        const { esc } = app.view;
        const drafts = new Map();
        let mode = 'each', speaker, custom = '', pending = 0, active = [], members = [];
        const busy = delta => { pending += delta; };
        const button = (key,title) => `<button type="button" class="btn ghost small" data-open="${key}">${title}</button>`;

        function render(chats, group) {
            const host = $('#greetings');
            active = [];
            members = [];
            host.replaceChildren();
            if (!chats.length || chats.some(c => !c)) return;
            members = chats.map(binding.create);
            const cast = chats.map(c => binding.target(c));
            const names = members.map(m => binding.memberLabel({members},m));
            if (!cast.includes(speaker)) speaker = cast[0];
            if (custom && !cast.includes(custom)) custom = '';
            if (mode === 'custom' && custom) speaker = custom;
            const refresh = () => render(members.map(m => binding.findChat(m)),group);
            if (group) {
                host.innerHTML = `<div class="field"><label for="openingMode">群像开场</label>
                    <select id="openingMode">${options([['each','酒馆 · 逐人随机'],['prefer','群聊专用优先'],['one','指定一人'],['custom','手写或空白']],mode)}</select>
                    ${mode === 'one' || mode === 'custom' ? `<label for="openingSpeaker">署名</label>
                    <select id="openingSpeaker">${options([...(mode === 'custom' ? [['narrator','旁白']] : []),...names.map((n,i) => [String(i),n])],
                        mode === 'custom' && !custom ? 'narrator' : String(cast.indexOf(speaker)))}</select>` : ''}
                    ${new Set(chats.map(c => c.myName)).size > 1 ? '<p class="hint">成员的玩家名不同，请逐条核对。</p>' : ''}</div>`;
                $('#openingMode').onchange = e => { mode = e.target.value; refresh(); $('#openingMode').focus(); };
                const who = $('#openingSpeaker');
                if (who) who.onchange = () => {
                    if (who.value !== 'narrator') speaker = cast[Number(who.value)];
                    if (mode === 'custom') custom = who.value === 'narrator' ? '' : speaker;
                    refresh();
                    $('#openingSpeaker').focus();
                };
            }
            const kind = group ? mode : 'solo';
            const narrator = kind === 'custom' && !custom;
            const previews = [];
            function updateDepths() {
                let depth = 0;
                for (let i = previews.length-1; i >= 0; i--) {
                    if (previews[i](depth)) depth++;
                }
            }
            chats.forEach((chat,i) => {
                if (['one','custom'].includes(kind) && cast[i] !== speaker) return;
                const all = prompt.openings(chat);
                const special = all.filter(r => r.type === 'group');
                const regular = all.filter(r => r.type !== 'group');
                const usable = rows => rows.filter(r => prompt.openingText(r.raw,chat,chats).trim());
                const pool = kind === 'custom' ? [] : kind === 'each' ? usable(regular) :
                    kind === 'prefer' ? (usable(special).length ? usable(special) : usable(regular)) : all;
                const key = JSON.stringify([kind,narrator ? 'narrator' : cast[i],narrator]);
                if (!drafts.get(key)?.choice) {
                    const first = kind === 'each' || kind === 'prefer' ? random(pool) :
                        kind === 'solo' ? usable(regular)[0] : usable(pool)[0];
                    drafts.set(key,{ choice:kind === 'solo' && initial?.key && initial.target === cast[i] ? initial.key :
                        first?.key || 'empty', manual:drafts.get(key)?.manual || '', edits:new Map() });
                }
                const draft = drafts.get(key);
                if (!['manual','empty'].includes(draft.choice) && !pool.some(r => r.key === draft.choice)) draft.choice = 'empty';
                const candidates = pool.map(row => ({ ...row, text:prompt.openingText(row.raw,chat,chats) }));
                const items = () => candidates.map(row => draft.edits.has(row.key) ? { ...row,text:draft.edits.get(row.key) } : row);
                const id = 'opening-' + i;
                const box = document.createElement('fieldset');
                box.className = 'opening-box field';
                box.innerHTML = `<legend>${group ? esc(narrator ? '旁白' : names[i]) : '开场白'}</legend>
                    ${kind === 'custom' ? '' : `<div class="hint">${chat.offlineOpenings ? '本档补读' : chat.characterCardSource ? '角色卡' : '本档没有原卡'} · ${counts(all)}</div>`}
                    ${group && !narrator ? `<div class="hint">玩家 · ${esc(chat.myName || '我')}</div>` : ''}
                    <div class="opening-select">${button('prev','‹')}<select aria-label="选择开场白" id="${id}">${options([
                        ...pool.map(r => [r.key,label(r)]),
                        ['manual','手写开场'],['empty',group && kind !== 'custom' ? '跳过此人' : '空白开场']],draft.choice)}</select>${button('next','›')}</div>
                    <div class="hint opening-info"></div>
                    <div class="opening-preview" tabindex="0"></div>
                    <label for="${id}-edit" hidden></label><textarea id="${id}-edit" rows="5" hidden></textarea>
                    <div class="hint opening-status" role="status"></div>
                    <div class="opening-tools">${button('raw','原文')}${button('edit','只改本次')}${button('random','随机')}</div>
                    ${kind === 'custom' ? '' : `<details><summary>编辑开场库 · 从原卡补读${chat.offlineOpenings ? '或恢复' : ''}</summary>
                        <fieldset class="opening-library"><legend>仅覆盖本档的开场白，原卡和历史不变</legend>
                        <button type="button" class="btn ghost small" data-library>编辑本档开场库</button>
                        <input type="file" accept=".json,.png" aria-label="选择 PNG 或 JSON 角色卡">
                        <div class="hint" role="status"></div><div class="opening-import"></div>
                        ${chat.offlineOpenings ? '<button class="btn ghost" type="button" data-restore>恢复原卡开场</button>' : ''}
                        </fieldset></details>`}`;
                host.append(box);
                const q = selector => box.querySelector(selector);
                const control = name => q('[data-open="' + name + '"]');
                const select = q('select'), preview = q('.opening-preview'), editor = q('textarea');
                const hint = q('.opening-status'), caption = q('label');
                let raw = false, edit = false, depth;
                function paint(text) {
                    ui.cancelPreview?.(preview);
                    preview.innerHTML = ui.format(text);
                    const story = {members,presetId:'builtin'};
                    const v = {text,role:'assistant',author:chat.id,audience:members.map(m=>m.id)};
                    ui.previewOpening?.(preview,story,v,depth);
                }
                previews.push(next => {
                    const row = candidates.find(item => item.key === draft.choice);
                    const text = row ? draft.edits.get(row.key) ?? row.text : draft.choice === 'manual' ? draft.manual : '';
                    if (depth !== next) {
                        depth = next;
                        if (!raw && !preview.hidden) paint(text);
                    }
                    return !!text.trim();
                });
                function show() {
                    const row = candidates.find(item => item.key === draft.choice);
                    const manual = draft.choice === 'manual';
                    const text = row ? draft.edits.get(row.key) ?? row.text : '';
                    select.value = draft.choice;
                    q('.opening-info').textContent = row ? (candidates.indexOf(row)+1) + ' / ' + pool.length +
                        '　·　' + Array.from(raw ? row.raw : text).length + ' 字' +
                        (draft.edits.has(row.key) && !raw ? '　·　仅本次修改' : '') : '';
                    caption.hidden = editor.hidden = !edit && !manual;
                    caption.textContent = manual ? '手写开场' : '只改本次剧情';
                    editor.value = manual ? draft.manual : text;
                    preview.hidden = !row || !editor.hidden;
                    ui.cancelPreview?.(preview);
                    if (raw) preview.textContent = row?.raw || '';
                    else if (!preview.hidden && depth != null) paint(text);
                    else preview.replaceChildren();
                    preview.scrollTop = 0;
                    hint.textContent = !row && !manual && kind !== 'custom' ?
                        !all.length ? '没有可用开场，可手写或补读原卡。' :
                        !regular.length && kind === 'each' ? '仅有群聊专用句，可切换为群聊专用优先。' :
                        !regular.length && kind === 'solo' ? '仅有群聊专用句，可手动选择。' : '' :
                        /\{\{[^{}]+\}\}/.test(text) ? '含未支持的宏，将保留原文。' : '';
                    control('raw').hidden = !row || edit;
                    control('raw').textContent = raw ? '预览' : '原文';
                    control('edit').hidden = !row;
                    control('edit').textContent = edit ? '完成编辑' : '只改本次';
                    control('random').hidden = pool.length < 2;
                    for (const name of ['prev','next']) {
                        const el = control(name);
                        el.disabled = pool.length < 2;
                        el.setAttribute('aria-label',name === 'prev' ? '上一条开场白' : '下一条开场白');
                    }
                }
                function choose(value) {
                    raw = edit = false;
                    draft.choice = value;
                    show();
                    updateDepths();
                }
                function move(delta) {
                    const pos = pool.findIndex(r => r.key === draft.choice);
                    if (pool.length) choose(pool[((pos < 0 ? (delta > 0 ? -1 : 0) : pos) + delta + pool.length) % pool.length].key);
                }
                select.onchange = () => choose(select.value);
                control('prev').onclick = () => move(-1);
                control('next').onclick = () => move(1);
                control('raw').onclick = () => { raw = !raw; show(); };
                control('edit').onclick = () => { edit = !edit; raw = false; show(); if (edit) editor.focus(); };
                control('random').onclick = () => choose(random(pool.filter(r => r.key !== draft.choice)).key);
                editor.oninput = () => {
                    if (draft.choice === 'manual') draft.manual = editor.value;
                    else draft.edits.set(draft.choice,editor.value);
                    updateDepths();
                };
                const area = q('.opening-library');
                if (area) library(ui,area,chat,() => {
                    for (const [id,entry] of drafts) {
                        if (JSON.parse(id)[1] !== cast[i]) continue;
                        if (entry.choice !== 'manual') entry.choice = '';
                        entry.edits.clear();
                    }
                    if (initial?.target === cast[i]) initial = null;
                    refresh();
                },busy);
                show();
                active.push(story => {
                    const manual = draft.choice === 'manual';
                    const rows = manual ? [{ key:'manual',type:'manual',index:0,text:draft.manual.trim() }] :
                        items().filter(r => kind !== 'solo' || draft.choice.startsWith('group') === (r.type === 'group'));
                    if (draft.choice !== 'empty' && !rows.find(row => row.key === draft.choice)?.text.trim()) {
                        (editor.hidden ? select : editor).focus();
                        throw new Error('请填写开场白或选择空白开场');
                    }
                    prompt.openingFloor(story,chat,rows,draft.choice,narrator);
                });
            });
            updateDepths();
        }
        return { render, apply(story,chats) {
            if (pending) throw new Error('正在读取或保存开场白，请稍候');
            if (members.length !== chats.length || members.some((m,i) => binding.reason(m,chats[i],false))) {
                throw new Error('角色或存档已变更，请重新选择');
            }
            active.forEach(insert => insert(story));
            if (story.floors.length) for (const member of story.members) member.shareOpenings = false;
        } };
    };
})();
