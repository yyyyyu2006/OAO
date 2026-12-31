(() => {
    'use strict';
    const app = globalThis.OaoOffline;

    app.setupPreset = ui => {
        const { $, root, actions, panels, button, panel, field, options, sheet, state, save, guard } = ui;
        const { esc, icons } = app.view;
        const { preset, prompt, binding, world } = app;
        const { active, catalog } = preset;
        ui.beforeEnter = preset.refresh;

        function toggle(label, attrs, checked, disabled = false) {
            return `<label class="switch"><input type="checkbox" aria-label="${esc(label)}" ${attrs}
                ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}><span class="track"></span></label>`;
        }
        ui.toggle = toggle;
        const note = text => `<p class="hint">${esc(text)}</p>`;
        const input = (id, value, placeholder = '') => `<input type="text" id="${id}" inputmode="decimal"
            value="${esc(value)}" placeholder="${esc(placeholder)}">`;

        function numeric(id, min, max, integer = true) {
            const value = $('#' + id).value.trim();
            const n = Number(value);
            if (!value || !Number.isFinite(n) || n < min || n > max || integer && !Number.isInteger(n)) {
                throw new Error('请填写 ' + min + ' 至 ' + max + ' 之间的' + (integer ? '整数' : '数值'));
            }
            return n;
        }

        function importButtons(kind) {
            return `<div class="btn-row">
                ${button('chooseFile','选择 JSON 文件','primary small','data-kind="' + kind + '"')}
                ${button('paste','粘贴导入','ghost small','data-kind="' + kind + '"')}
                ${kind === 'preset' ? button('sample','用示例演示','ghost small') : ''}
                <input type="file" hidden id="file-${kind}" accept=".json,application/json" data-file="${kind}"></div>`;
        }

        actions.chooseFile = el => $('#file-' + el.dataset.kind).click();
        actions.paste = el => {
            const kind = el.dataset.kind;
            sheet('粘贴' + (kind === 'preset' ? '预设' : '世界书') + ' JSON',
                field('正文', '<textarea id="pasteJSON" rows="9"></textarea>'), '检查', () => inspect(kind, $('#pasteJSON').value));
        };

        root.addEventListener('change', guard(async ({ target }) => {
            if (target.matches('[data-file]')) {
                const file = target.files[0];
                if (!file) return;
                target.value = '';
                if (file.size > 8 * 1024 * 1024) throw new Error('文件超过 8 MiB');
                const source = await file.text();
                if (target.isConnected && state.active) inspect(target.dataset.file, source, file.name.replace(/\.json$/i, ''));
            } else if (target.matches('[data-entry]')) {
                const index = Number(target.dataset.entry);
                await edit(p => { p.entries[index].enabled = target.checked; });
            } else if (target.matches('[data-book]')) {
                const id = target.dataset.book;
                await save(s => { s.bookEnabled = { ...s.bookEnabled, [id]: target.checked }; }, { refresh:true });
            }
        }));

        function report(p) {
            const enabled = p.entries.filter(e => e.enabled);
            return note(enabled.length + ' / ' + p.entries.length + ' 条启用　' + (p.orderId ? '顺序 ' + p.orderId : '文件顺序')) +
                note(enabled.map(e => e.name + ' (' + e.role + ')').join(' → ')) +
                note('采样　' + JSON.stringify(p.params)) + p.report.map(note).join('');
        }

        function inspect(kind, source, name) {
            if (!source || source.length > 8 * 1024 * 1024) throw new Error('请提供 8 MiB 以内的 JSON');
            let value;
            try { value = JSON.parse(source.trim()); } catch { throw new Error('JSON 格式错误'); }
            if (kind === 'world') {
                const parsed = world.parse(value);
                const lines = parsed.books.map(b => note(b.name + ' · ' + b.position + (b.enabled ? '' : ' · 已停用')));
                const owners = state.story.members.map(m => [world.owner(m),'玩家 · ' + (m.player.name || '我') + ' / ' + binding.memberLabel(state.story,m)]);
                const scope = state.story.settings.tavern ? '<div class="field"><label for="bookScope">使用范围</label><select id="bookScope">' +
                    options([['','本剧情全员'],...owners],'') + '</select></div>' : '';
                sheet('本档世界书 · ' + lines.length, scope + parsed.report.map(note).join('') + lines.join(''), '添加到此档',
                    () => save(s => {
                        const owner = $('#bookScope')?.value;
                        s.books = [...(s.books || []), ...parsed.books.map(b => owner ? {...b,owner} : b)];
                    }, { refresh:true }));
                return;
            }
            if (value?.data?.prompts && !value.prompts) {
                const base = active(state.story);
                if (!base) throw new Error('请先选择本档预设');
                const {next,count,ignored,conflicts,warnings} = preset.mergeBundle(base,value);
                return sheet('合并酒馆条目包',note('合并 ' + count + ' 条，仅调整本档副本。内置位置和开关不变。启用新内容可能占用上下文预算，请核对拼装预览。') +
                    (ignored ? note('跳过内置或不支持的条目 ' + ignored + ' 条') : '') +
                    (conflicts.length ? note('覆盖同标识条目 · ' + conflicts.join('、')) : '') +
                    note('合并后顺序 · ' + next.entries.map(e=>e.name + (e.enabled ? '' : '（关）')).join(' → ')) +
                    warnings.map(note).join(''), '确认合并', () => save(row => {
                        if (row.pending || JSON.stringify(active(row)) !== JSON.stringify(base)) throw new Error('请结束生成或重新检查预设');
                        row.presetEdit = next;
                    },{refresh:true}));
            }
            const skipped = preset.dependencies(value);
            let prospective = preset.parse(value, name);
            const choices = prospective.orders.map(id => [id, id === '100001' ? '全局 · 100001' :
                id === '100000' ? '默认 · 100000' : '角色 · ' + id]);
            const picker = choices.length > 1 ?
                field('顺序来源', `<select id="presetOrder">${options(choices, prospective.orderId)}</select>`) : '';
            sheet(prospective.name + ' · 兼容报告', (skipped.length ? note('检测到可能的依赖，暂不执行 · ' + skipped.join('、')) : '') + picker + '<div id="presetReport" class="preview-scroll">' + report(prospective) + '</div>',
                '导入并应用', () => choose(prospective, true));
            if (picker) $('#presetOrder').onchange = guard(() => {
                prospective = preset.parse(value, name, $('#presetOrder').value);
                $('#presetReport').innerHTML = report(prospective);
            });
        }

        actions.sample = () => inspect('preset', JSON.stringify({
            name:'雨天 · 示例', temperature:0.8, openai_max_tokens:1000,
            prompts:[
                {identifier:'main', name:'主提示', content:'沿着{{char}}的视角写下这次见面，留给{{user}}回应的空间。'},
                ...preset.builtin.entries.slice(1).map(e => ({identifier:e.key, name:e.name, marker:true}))
            ],
            extensions:{regex_scripts:[{
                scriptName:'现场状态', placement:[2], findRegex:'/<status>([\\s\\S]*?)<\\/status>/gi',
                replaceString:'<div class="status-card"><b>现场</b><p>$1</p></div>'
            }]}
        }));

        function choose(p, importing = false) {
            return save(row => {
                row.presetId = p.id;
                delete row.presetEdit;
            }, { refresh:true, newPreset: importing ? p : null });
        }
        actions.choosePreset = el => {
            const p = catalog.get(el.dataset.id);
            if (!p || state.story.presetId === p.id && !state.story.presetEdit) return;
            if (state.story.presetEdit) {
                return sheet('替换当前档的预设调整？', note('重新应用「' + p.name + '」会覆盖本档的调序与参数。'), '应用', () => choose(p));
            }
            return choose(p);
        };
        function edit(change) {
            return save(row => {
                row.presetEdit ||= structuredClone(active(row));
                change(row.presetEdit);
            }, { refresh:true });
        }

        actions.moveEntry = el => edit(p => {
            const i = Number(el.dataset.i);
            const j = i + Number(el.dataset.delta);
            if (p.entries[j]) [p.entries[i], p.entries[j]] = [p.entries[j], p.entries[i]];
        });
        actions.exportPreset = () => {
            const p = active(state.story);
            sheet('导出当前预设',field('格式','<select id="presetExport">' +
                options([['preset','酒馆预设 · 当前顺序'],['bundle','提示词条目包 · 自定义条目']],'preset') + '</select>') +
                note('只导出支持的字段。预设包含预设自带正则，不含连接、密钥和聊天记录。请先检查条目正文中的个人信息。'),
                '下载 JSON', () => {
                    const bundle = $('#presetExport').value === 'bundle';
                    app.portable.downloadJson(p.name + (bundle ? '-条目' : '-预设'),preset.exportPreset(p,bundle));
                });
        };
        actions.newEntry = () => entryEditor(-1);
        actions.editEntry = el => entryEditor(Number(el.dataset.i));
        actions.copyEntry = el => entryEditor(-1,active(state.story).entries[Number(el.dataset.i)]);
        actions.deleteEntry = el => {
            const e = active(state.story).entries[Number(el.dataset.i)];
            if (!e || preset.pinned(e)) throw new Error('内置条目不可删除');
            sheet('删除本档条目？',note(e.name),'删除',()=>edit(p=>{
                p.entries = p.entries.filter(row=>row.key !== e.key);
            }));
        };
        function entryEditor(i,source) {
            const creating = i < 0;
            const e = creating ? {...source, key:app.store.id(), name:source ? source.name + ' · 副本' : '',
                role:source?.role || 'system',content:source?.content || '',enabled:false,marker:false} : active(state.story).entries[i];
            const roles = ['system','user','assistant'].map(role => [role,role]);
            if (creating) delete e.systemPrompt;
            const editable = !preset.pinned(e);
            const extra = creating ? note('保存后默认停用，可在条目列表中开启。') :
                '<div class="btn-row">' + button('copyEntry','复制为新条目','ghost','data-i="' + i + '"') +
                (editable ? button('deleteEntry','删除条目','ghost','data-i="' + i + '"') : '') + '</div>';
            sheet(creating ? '新建条目' : e.name,
                (editable ? field('名称','<input type="text" id="pName" maxlength="100" value="' + esc(e.name) + '">') : '') +
                field('角色', `<select id="pRole">${options(roles,e.role)}</select>`) +
                field('正文', `<textarea id="pText" rows="7">${esc(e.content)}</textarea>`) +
                (editable ? '<div class="entry"><div class="erow"><label class="em" for="pLocalMacros">本条扩展宏</label>' +
                    toggle('本条扩展宏','id="pLocalMacros"',!creating && e.localMacros) + '</div>' +
                    note('需开启本档酒馆兼容。支持 {{date}}、{{time}}、{{weekday}}、{{isodate}}、{{isotime}}、{{// 注释}}、{{random::晴::雨}}、{{pick::春::秋}}、{{roll::2d6+1}}。多行注释用 {{ // }} 与 {{ /// }} 包围。关闭扩展宏后，块内文字可能作为正文发送。') + '</div>' : '') +
                field('位置', `<select id="pAbsolute">${options([['0','按条目顺序'],['1','插入历史']], Number(!!e.absolute))}</select>`) +
                field('深度', input('pDepth',e.depth ?? 4)) + field('同深度顺序', input('pOrder',e.order ?? 100)) +
                '<fieldset class="trigger-options"><legend>触发动作 · 不选时全部启用</legend>' +
                triggers.map(([k,title]) => '<div class="erow"><label for="tr-' + k + '" class="em">' + title + '</label>' +
                    toggle(title,'id="tr-' + k + '"',e.triggers?.includes(k)) + '</div>').join('') + '</fieldset>' +
                (['main','jailbreak'].includes(e.key) ? '<div class="entry"><div class="erow"><label class="em" for="pForbid">禁止角色卡覆盖</label>' +
                    toggle('禁止角色卡覆盖','id="pForbid"',e.forbid) + '</div></div>' : '') + extra, '本档保存',
                () => edit(p => {
                    const name = editable ? $('#pName').value.trim() : e.name;
                    if (!name) throw new Error('请填写条目名称');
                    if (creating && p.entries.length >= 3000) throw new Error('条目已达上限');
                    const entry = { ...e, name, role:$('#pRole').value, content:$('#pText').value,
                        forbid:$('#pForbid')?.checked ?? !!e.forbid,
                        triggers:[...(e.triggers || []).filter(t=>!triggers.some(([key])=>key===t)),
                            ...triggers.filter(([key])=>$('#tr-'+key).checked).map(([key])=>key)],
                        absolute:$('#pAbsolute').value === '1', depth:numeric('pDepth',0,9999), order:numeric('pOrder',0,9999) };
                    if (editable && $('#pLocalMacros').checked) entry.localMacros = true;
                    else delete entry.localMacros;
                    if (creating) p.entries.push(entry);
                    else p.entries[i] = entry;
                }));
        }
        const sampling = [
            ['maxTokens','回复预留（token）',1,1000000,true], ['temperature','温度',0,2,false], ['topP','Top P',0,1,false],
            ['topK','Top K · Gemini',1,10000,true], ['frequency_penalty','频率惩罚 · 兼容接口',-2,2,false],
            ['presence_penalty','存在惩罚 · 兼容接口',-2,2,false]
        ];
        actions.sampling = () => {
            const params = active(state.story).params;
            sheet('本档采样参数', sampling.map(([key,title]) => field(title,input(key,params[key],'跟随接口'))).join(''), '保存',
                () => edit(p => {
                    for (const [key,,min,max,int] of sampling) {
                        if (key !== 'maxTokens' && !$('#' + key).value.trim()) delete p.params[key];
                        else p.params[key] = numeric(key,min,max,int);
                    }
                }));
        };

        actions.wordTarget = () => {
            const target = state.story.settings.wordTarget;
            sheet('本档正文字数', field('每次新增正文（约）',
                '<input type="text" inputmode="numeric" id="wordTarget" placeholder="跟随预设" value="' + esc(target) + '">') +
                note('留空保持预设要求。实际长度由模型决定。'), '保存', () => {
                const value = $('#wordTarget').value.trim() ? numeric('wordTarget',1,100000) : null;
                return save(row => {
                    if (value) row.settings.wordTarget = value;
                    else delete row.settings.wordTarget;
                }, { refresh:true });
            });
        };

        function entry(e,i) {
            const move = (delta, icon, title) => `<button aria-label="${title}" data-action="moveEntry" data-i="${i}" data-delta="${delta}">${icons[icon]}</button>`;
            return `<div class="entry${e.enabled ? '' : ' off'}"><div class="erow">
                <span class="ord">${i+1}</span><div class="em">
                <div class="en" title="${esc(e.name)}">${esc(e.name)}</div>
                <div class="ec">${e.unsupported ? '不支持' : e.enabled ? '启用' : '停用'} · ${e.marker ? '占位' : esc(e.role)}${e.absolute ? ' · 深度 ' + e.depth : ''}</div></div>
                ${e.marker || e.unsupported ? '' : '<button aria-label="编辑" data-action="editEntry" data-i="' + i + '">' + icons.edit + '</button>'}
                <div class="move">${move(-1,'chevU','上移') + move(1,'chevD','下移')}</div>
                ${toggle(e.name,'data-entry="' + i + '"',e.enabled,e.unsupported)}</div></div>`;
        }

        const triggers = [['normal','普通回复'],['continue','续写'],['impersonate','代写'],['swipe','右翻生成'],['regenerate','重新生成']];
        const compatibility = [
            ['tavern','酒馆兼容','按生成动作筛选条目，使用预设模板、分组示例、角色深度注释和酒馆插入顺序。关闭后恢复旧版拼装。'],
            ['cardMain','角色卡覆盖主提示','只替换已启用且允许覆盖的 main。'],
            ['cardPost','角色卡覆盖历史后指令','只替换已启用且允许覆盖的 jailbreak。两种覆盖均支持 {{original}}。'],
            ['promptRegex','请求正则','仅应用勾选的提示词规则，会改变送给模型的楼层和世界书扫描内容。先在拼装预览核对。'],
            ['keepTrace','保存每楼用量摘要','独立开关。只保存估算、触发和裁剪统计，不保存完整请求。']
        ];
        actions.tavern = () => {
            const s = state.story;
            const controls = compatibility.map(([key,title,hint]) =>
                '<div class="entry"><div class="erow"><label class="em" for="st-' + key + '">' + title +
                '</label>' + toggle(title,'id="st-' + key + '"',s.settings[key]) + '</div>' + note(hint) + '</div>');
            const templates = Object.entries(active(s)?.templates || {});
            sheet('酒馆兼容 · 仅本剧情',controls.join('') +
                (templates.length ? '<details><summary>导入的模板 · ' + templates.length + '</summary>' +
                    templates.map(([k,v]) => note(k) + '<pre class="raw-box">' + esc(v || '空白') + '</pre>').join('') + '</details>' :
                    note('此预设没有已保存的模板。旧版导入的预设可从原文件重新导入。')), '保存', () =>
                save(row => {
                    if (row.id !== s.id || row.pending) throw new Error('请先结束当前生成并重新打开设置');
                    for (const [key] of compatibility) row.settings[key] = $('#st-' + key).checked;
                },{refresh:true}));
            const sync = () => {
                for (const [key] of compatibility.slice(1,4)) $('#st-' + key).disabled = !$('#st-tavern').checked;
            };
            $('#st-tavern').onchange = sync;
            sync();
        };

        panels.preset = () => {
            const story = state.story;
            const p = active(story);
            const choices = [...catalog.values()].map(item =>
                `<button data-action="choosePreset" data-id="${esc(item.id)}" class="${item.id === story.presetId ? 'on' : ''}">
                <span class="pn">${esc(item.name)}</span><span class="ps">${item.entries.length} 条目${item.id === story.presetId ? ' · 当前使用' : ''}</span></button>`);
            return panel('导入酒馆预设', importButtons('preset')) +
                panel('我的预设', `<div class="preset-pick">${choices.join('')}</div>
                <div class="btn-row">${button('preview','拼装预览')}${p ? button('sampling','采样参数') : ''}
                ${button('tavern','酒馆兼容 · ' + (story.settings.tavern ? '开' : '关'))}
                ${button('wordTarget','正文字数 · ' + (story.settings.wordTarget || '跟随预设'))}
                ${p ? button('newEntry','新建条目') + button('exportPreset','导出预设') : ''}</div>`) +
                (p ? (ui.regexList?.() || '') + panel('兼容报告', `<details><summary>${esc(p.name)} · 查看详情</summary><div class="preview-scroll">${report(p)}</div></details>`) +
                panel('条目顺序 · 当前档',`<details class="preset-list" ${$('#presetEntries')?.parentElement.open ? 'open' : ''}>
                    <summary>已启用 ${p.entries.filter(e => e.enabled).length} / ${p.entries.length} 条</summary>
                    <div id="presetEntries">${p.entries.map(entry).join('')}</div></details>`) : note('预设丢失，请重新选择'));
        };

        panels.note = () => {
            const n = state.story.note;
            return panel('作者注释', field('本档内容', `<textarea id="noteText" rows="7">${esc(n.text)}</textarea>`) +
                field('新楼层的剧情时间',`<input type="text" id="timeAnchor" maxlength="32" value="${esc(state.story.timeAnchor)}" placeholder="留空跟随实际时间">`) +
                field('位置',`<select id="notePos">${options([['inchat','插入历史'],['scenario','场景之后']],n.position)}</select>`) +
                field('深度 · 0 在最新一楼之后',input('noteDepth',n.depth)) +
                field('每几轮出现 · 0 停用',input('noteFreq',n.freq)) + button('saveNote','保存','primary'));
        };
        actions.saveNote = async () => {
            await save(s => {
                s.timeAnchor = $('#timeAnchor').value.trim();
                if (s.timeAnchor && !app.continuity.safe(s.timeAnchor)) throw new Error('请填写简短的时间标记');
                s.note = { text:$('#noteText').value, position:$('#notePos').value,
                    depth:numeric('noteDepth',0,9999), freq:numeric('noteFreq',0,9999) };
            }, {refresh:true});
            ui.toast('已保存作者注释');
        };

        actions.expandCard = el => {
            const box = el.closest('.panel').querySelector('.card-copy');
            box.style.removeProperty('height');
            const expanded = box.classList.toggle('expanded');
            el.setAttribute('aria-expanded', String(expanded));
            el.textContent = expanded ? '收起' : '展开';
        };

        root.addEventListener('input', event => {
            if (!event.target.matches('[data-find-opening]')) return;
            const term = event.target.value.trim().toLowerCase();
            for (const row of event.target.closest('.card-openings').querySelectorAll('details')) {
                row.hidden = !row.querySelector('.opening-raw').textContent.toLowerCase().includes(term);
            }
        });
        function openingPanel(chat, m) {
            const rows = prompt.openings(chat);
            const i = state.story.members.indexOf(m);
            return `<details class="card-openings"><summary>开场白 · ${rows.length}${chat.offlineOpenings ? ' · 本档补读' : ''}</summary>
                ${rows.length > 1 ? '<div class="field"><input type="text" data-find-opening aria-label="搜索开场白" placeholder="搜索开场白"></div>' : ''}
                ${rows.map(r => `<details><summary>${r.type === 'main' ? '主开场' : (r.type === 'alt' ? '备选 ' : '群聊专用 ') + r.index} · ${Array.from(r.raw).length} 字</summary>
                <div class="opening-raw">${esc(r.raw)}</div>
                ${button('fromOpening','以此新建剧情','ghost small',`data-i="${i}" data-key="${r.key}"`)}</details>`).join('')}
                ${button('fromOpening','新建剧情或补读原卡','ghost small',`data-i="${i}"`)}</details>`;
        }
        actions.fromOpening = el => {
            const m = state.story.members[Number(el.dataset.i)];
            const chat = binding.findChat(m);
            const i = db.characters.findIndex(c => c.id === m.id);
            if (!chat || i < 0) throw new Error('存档已变更，请重新绑定');
            ui.openCreate(i, { archiveId:m.archiveId, target:binding.target(chat), key:el.dataset.key });
        };

        function compatCard(card,chat) {
            const deps = preset.dependencies(card);
            const rules = preset.scripts(card);
            const shown = rules.filter(r => (!r.promptOnly || r.markdownOnly) && r.placement.some(i=>i===1 || i===2));
            return '<details><summary>角色卡兼容性 · ' + (deps.length ? '部分支持' : '查看') + '</summary>' +
                note('可用 · 角色设定、开场白 ' + prompt.openings(chat).length + ' 条') +
                note('显示 · 静态排版，支持的显示正则 ' + shown.length + ' / ' + rules.length + ' 条') +
                note('本档可选 · 角色提示覆盖和请求正则需在酒馆兼容中开启') +
                note(deps.length ? '可能依赖未支持的功能 · ' + deps.join('、') : '未检测到常见脚本依赖。静态检查不保证所有交互可用。') + '</details>';
        }

        panels.card = () => state.story.members.map(m => {
            const chat = binding.findChat(m);
            if (!chat) return panel('待重绑', note(binding.reason(m,chat,false)));
            const card = prompt.card(chat);
            const fields = [['角色设定',chat.persona || card.description || '暂无设定'],['玩家',chat.myName],
                ['玩家设定',chat.myPersona],['性格',card.personality],['场景',card.scenario],
                ['主提示',card.system_prompt],['历史后指令',card.post_history_instructions],
                ['角色深度注释',card.extensions?.depth_prompt?.prompt],['示例',card.mes_example],['创作者备注',card.creator_notes]];
            const copy = fields.filter(([,value]) => value).map(([title,value]) => title + '\n' + value).join('\n\n');
            return panel(ui.label(chat), `<div class="field"><textarea class="card-copy" readonly aria-label="角色卡内容">${esc(copy)}</textarea></div>` +
                button('expandCard','展开','ghost small','aria-expanded="false"')) +
                openingPanel(chat,m) + compatCard(card,chat) + (ui.regexList?.(m.id) || '');
        }).join('');

        panels.world = () => {
            const story = state.story;
            const entries = story.members.flatMap(m => {
                const chat = binding.findChat(m);
                return chat ? world.sources(chat).map(world.normalize) : [];
            }).concat(story.books || []);
            const unique = [...new Map(entries.map(b => [b.id,b])).values()];
            function source(b) {
                if (!story.books?.includes(b)) return '角色书';
                if (!b.owner) return '剧情书';
                const member = story.members.find(m => world.owner(m) === b.owner);
                return '玩家书 · ' + (member ? binding.memberLabel(story,member) : '身份已变化') + (story.settings.tavern ? '' : ' · 暂停');
            }
            const rows = unique.map(b => `<div class="entry"><div class="erow"><div class="em">
                <div class="en">${esc(b.name)}</div><div class="ec">${esc(source(b) + ' · ' + b.position + ' · ' + (b.constant ? '常驻' : b.keys.join('、')))}</div></div>
                ${toggle(b.name,'data-book="' + esc(b.id) + '"',story.bookEnabled?.[b.id] ?? b.enabled)}</div>
                <details><summary>正文和位置</summary>${note(b.content)}${note(b.role + ' · 深度 ' + b.depth + ' · 顺序 ' + b.order)}
                ${story.books?.includes(b) ? button('removeBook','移除此条','ghost','data-id="' + esc(b.id) + '"') : ''}</details></div>`);
            return panel('线下世界书', importButtons('world') +
                '<div class="entry"><div class="erow"><label class="em" for="useBooks">扫描世界书</label>' +
                toggle('扫描世界书','id="useBooks"',story.settings.world !== false) + '</div></div>' +
                (story.settings.tavern ? '<div class="field"><label for="bookPriority">预算有限时优先</label><select id="bookPriority">' +
                    options([['','按条目顺序'],['player','玩家书'],['story','剧情书'],['character','角色书']],story.settings.bookPriority || '') + '</select></div>' : '') +
                field('预算 · 默认占可用输入的四分之一', input('worldBudget', story.settings.worldBudget,'自动')) +
                `<div class="btn-row">${button('saveWorld','保存','primary') + button('preview','查看命中')}</div>`) +
                panel('角色绑定与本档条目',rows.join('') || note('暂无条目'));
        };
        actions.removeBook = el => save(s => { s.books = s.books.filter(b => b.id !== el.dataset.id); }, {refresh:true});
        actions.saveWorld = () => save(s => {
            if ($('#bookPriority')) s.settings.bookPriority = $('#bookPriority').value || null;
            s.settings.world = $('#useBooks').checked;
            s.settings.worldBudget = $('#worldBudget').value.trim() ? numeric('worldBudget',0,2000000) : null;
        }, {refresh:true});

        ui.meta = () => {
            const s = state.story;
            if (!s) return '';
            const last = s.floors.findLast(f => prompt.selected(f).usage);
            const usage = last && prompt.selected(last).usage;
            const actual = usage?.total_tokens ?? usage?.totalTokenCount;
            return (active(s)?.name || '预设丢失') + ' · ' + s.floors.length + ' 楼' + (actual ? ' · 上次 ' + actual + ' tokens' : '');
        };

        const sourceLabels = {story:'剧情',character:'角色',player:'玩家'};
        ui.costSummary = counts => Object.entries(counts || {}).map(([k,v]) => k + ' ≈' + v).join(' · ');
        actions.preview = async () => {
            const source = state.story;
            const draftText = $('#composerInput').value.trim();
            const s = structuredClone(source);
            // The normal autosave can finish while the read-only preview is open.
            const comparable = ({draft,rev,stamp,updatedAt,...story}) => JSON.stringify(story);
            const current = () => state.active && state.story?.id === source.id && $('#composerInput').value.trim() === draftText &&
                (state.story.stamp === source.stamp || comparable(state.story) === comparable(source));
            if (!s.pending) {
                app.generation.begin(s,draftText);
            }
            if (!s.pending) return sheet('本轮无需请求',note('当前发言范围没有可发言角色。'));
            const previous = $('#sheet').firstChild;
            const prepared = await app.generation.preview(s);
            const { plan, connection, packet, who } = prepared;
            if ($('#sheet').firstChild !== previous) return;
            if (!current()) return;
            const actor = s.members.find(m=>m.id===who);
            const label = actor ? binding.memberLabel(s,actor) : '旁白';
            const samples = s.floors.flatMap(f=>f.versions).filter(v=>v.model === connection.model &&
                v.requestSummary?.provider === connection.provider && v.requestSummary?.cost > 0 &&
                (v.usage?.prompt_tokens || v.usage?.promptTokenCount) > 0).sort((a,b)=>b.time-a.time).slice(0,5);
            const measured = samples.reduce((n,v)=>n + Number(v.usage.prompt_tokens || v.usage.promptTokenCount),0);
            const estimated = samples.reduce((n,v)=>n + v.requestSummary.cost,0);
            const calibration = samples.length && Number.isFinite(measured) ? note('按同模型最近 ' + samples.length +
                ' 次实测比例推算 ≈' + Math.ceil(plan.cost*measured/estimated) + '，仅作参考，不参与裁剪。') : '';
            const usage = '估算输入 ' + plan.cost + ' / ' + plan.budget + ' · 回复预留 ' + plan.params.maxTokens;
            const macros = plan.trace.filter(row => row.macro).map(row =>
                note(row.name + ' · ' + row.reason) + (Number.isInteger(row.entry) ?
                    button('editEntry','编辑「' + active(s).entries[row.entry].name + '」','ghost','data-i="' + row.entry + '"') : ''));
            const blocks = plan.trace.filter(row => !row.macro).map(row => note(row.name + ' · ' + (row.reason || row.role + ' ≈' + row.cost)));
            const books = plan.books.map(b => note(sourceLabels[b.source] + '书 · ' + b.name + ' · ' + b.position + ' · ' + (b.reason || b.hit) + (b.opening ? ' · 开场命中' : '')));
            const disclosure = (title, content) => `<details class="preview-section"><summary>${esc(title)}</summary>
                <div class="preview-scroll">${content}</div></details>`;
            const detail = body => `<div class="prompt-block"><p>${esc(JSON.stringify(body,null,2))}</p></div>`;
            const explain = connection.provider === 'gemini' ? 'Gemini 合并系统段，跳过频率与存在惩罚。' : '兼容接口跳过 Top K。';
            const changes = plan.changes.map(c=>note(c.name + ' · 楼层 #' + c.floor) +
                '<pre class="raw-box">' + esc(c.before) + '</pre>' + note('替换后') + '<pre class="raw-box">' + esc(c.after) + '</pre>');
            sheet('拼装预览',note('下次请求 · ' + label + ' · ' + plan.trigger) + note(connection.provider + ' · ' + connection.model + ' · ' + usage) + note(ui.costSummary(plan.breakdown)) + calibration + note(explain) +
                (plan.macroWarning ? note(plan.macroWarning) : plan.macroSample ? note('扩展宏预览 · 随机取首项，骰子取最低值。发送时重新取时间和随机值。') : '') +
                (changes.length ? disclosure('请求正则对照 · ' + changes.length,changes.join('')) : '') +
                note('本轮第 ' + (s.pending.index + 1) + ' / ' + s.pending.speakers.length + ' 次生成') +
                (macros.length ? disclosure('宏来源与提示 · ' + macros.length,macros.join('')) : '') +
                disclosure('区块来源与去留 · ' + blocks.length, blocks.join('')) +
                disclosure('世界书命中 · ' + books.length, books.join('') || note('无')) +
                disclosure('完整请求', '<div id="requestPreview">' + detail(packet.requestBody) + '</div>') +
                '<details class="preview-section" id="requestExperiment"><summary>接口兼容对照 · 仅预览</summary>' +
                note('不保存、不发送。不同模型支持情况未实测。合并可能移动世界书或改变发言身份。') +
                field('模拟方式','<select id="trialMode">' + options([['none','原请求'],['merge','合并连续同角色'],
                    ['semi','半严格 · 仅保留开头系统段'],['strict','严格 · 玩家先发言'],['single','单条玩家消息'],
                    ['prefill','普通回复预填'],['continue','续写预填'],['sampling','采样参数']],'none') + '</select>') +
                '<div id="trialPrefixBox" hidden>' + field('回复开头','<textarea id="trialPrefix" maxlength="2000" rows="2"></textarea>') + '</div>' +
                '<div id="trialParams" hidden>' + note('留空不模拟。仅展示字段位置，不能确认接口会接受这些参数。') +
                field('停止词 · 一行一个','<textarea id="trialStop" rows="2" maxlength="803"></textarea>') +
                field('seed · 0 至 2147483647',input('trialSeed','')) +
                (connection.provider === 'gemini' ? note('此处不模拟 min_p 和 repetition_penalty。') :
                    field('min_p · 0 至 1',input('trialMin','')) + field('repetition_penalty · 大于 0 至 2',input('trialPenalty',''))) +
                '</div>' + button('trialCompare','对照请求','ghost small') + '<p id="trialError" class="hint" role="status"></p><div id="trialResult"></div></details>');
            const mode = $('#trialMode'), result = $('#trialResult');
            const experiment = $('#requestExperiment');
            for (const control of experiment.querySelectorAll('select,textarea,input')) {
                control.closest('.field').querySelector('label').htmlFor = control.id;
            }
            const errorBox = $('#trialError');
            function invalid(control,message) {
                errorBox.textContent = message;
                control.setAttribute('aria-invalid','true');
                control.setAttribute('aria-describedby','trialError');
                control.focus();
            }
            let comparison = 0;
            mode.onchange = () => {
                comparison++;
                result.textContent = '';
                $('#trialPrefixBox').hidden = mode.value !== 'prefill';
                $('#trialParams').hidden = mode.value !== 'sampling';
            };
            experiment.oninput = () => {
                comparison++;
                result.textContent = '';
                errorBox.textContent = '';
                for (const el of experiment.querySelectorAll('[aria-invalid]')) {
                    el.removeAttribute('aria-invalid');
                    el.removeAttribute('aria-describedby');
                }
            };
            $('#requestExperiment button').onclick = guard(async()=>{
                const token = ++comparison;
                let original = prepared;
                if (mode.value === 'continue' && !source.pending) {
                    const copy = structuredClone(source);
                    const floor = copy.floors.findLast(f=>!f.hidden);
                    const v = floor && prompt.selected(floor);
                    if (!v || v.role !== 'assistant') throw new Error('最后一楼需为角色回复');
                    app.generation.begin(copy,'',{mode:'continue',source:floor.id,speakers:[v.author],audience:v.private ? [...v.audience] : undefined});
                    original = await app.generation.preview(copy);
                }
                if (!result.isConnected || token !== comparison) return;
                if (!current()) throw new Error('剧情已更新，请重新打开预览');
                const speaker = s.members.find(m=>m.id===original.who);
                const name = speaker ? binding.memberLabel(s,speaker) : '旁白';
                const names = {user:speaker?.player.name || s.members[0].player.name || '我',assistant:name,char:name};
                let candidate;
                if (mode.value === 'sampling') {
                    const values = {};
                    const stop = $('#trialStop').value.split(/\r?\n/).filter(Boolean);
                    if (stop.length) values.stop = stop;
                    for (const [key,id] of [['seed','trialSeed'],['min_p','trialMin'],['repetition_penalty','trialPenalty']]) {
                        const raw = $('#'+id)?.value.trim();
                        if (raw && !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw)) return invalid($('#'+id),key + ' 请填写十进制数字');
                        if (raw) values[key] = Number(raw);
                    }
                    try { candidate = app.trials.sampling(original,values); }
                    catch (error) {
                        const id = {seed:'trialSeed',min_p:'trialMin',repetition_penalty:'trialPenalty'}[error.message.split(' ')[0]];
                        return invalid($('#'+(id || 'trialStop')),error.message);
                    }
                } else {
                    if (mode.value === 'prefill' && original.plan.trigger !== 'normal') throw new Error('请在普通回复中预览');
                    candidate = app.trials.compare(original,mode.value,names,$('#trialPrefix').value);
                }
                result.innerHTML = note(name + ' · ' + original.connection.provider + ' · ' + original.connection.model) +
                    note(JSON.stringify(candidate) === JSON.stringify(original.packet.requestBody) ?
                    '与原请求相同' : '仅模拟，实际请求不变') + disclosure('转换前',detail(original.packet.requestBody)) +
                    disclosure('转换后',detail(candidate));
            });
        };
    };
})();
