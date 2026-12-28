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
                sheet('本档世界书 · ' + lines.length, parsed.report.map(note).join('') + lines.join(''), '添加到此档',
                    () => save(s => { s.books = [...(s.books || []), ...parsed.books]; }, { refresh:true }));
                return;
            }
            let prospective = preset.parse(value, name);
            const choices = prospective.orders.map(id => [id, id === '100001' ? '全局 · 100001' :
                id === '100000' ? '默认 · 100000' : '角色 · ' + id]);
            const picker = choices.length > 1 ?
                field('顺序来源', `<select id="presetOrder">${options(choices, prospective.orderId)}</select>`) : '';
            sheet(prospective.name + ' · 兼容报告', picker + '<div id="presetReport" class="preview-scroll">' + report(prospective) + '</div>',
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
        actions.editEntry = el => {
            const i = Number(el.dataset.i);
            const e = active(state.story).entries[i];
            const roles = ['system','user','assistant'].map(role => [role,role]);
            sheet(e.name, field('角色', `<select id="pRole">${options(roles,e.role)}</select>`) +
                field('正文', `<textarea id="pText" rows="7">${esc(e.content)}</textarea>`) +
                field('位置', `<select id="pAbsolute">${options([['0','按条目顺序'],['1','插入历史']], Number(!!e.absolute))}</select>`) +
                field('深度', input('pDepth',e.depth ?? 4)) + field('同深度顺序', input('pOrder',e.order ?? 100)), '本档保存',
                () => edit(p => Object.assign(p.entries[i], { role:$('#pRole').value, content:$('#pText').value,
                    absolute:$('#pAbsolute').value === '1', depth:numeric('pDepth',0,9999), order:numeric('pOrder',0,9999) })));
        };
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

        panels.preset = () => {
            const story = state.story;
            const p = active(story);
            const choices = [...catalog.values()].map(item =>
                `<button data-action="choosePreset" data-id="${esc(item.id)}" class="${item.id === story.presetId ? 'on' : ''}">
                <span class="pn">${esc(item.name)}</span><span class="ps">${item.entries.length} 条目${item.id === story.presetId ? ' · 当前使用' : ''}</span></button>`);
            return panel('导入酒馆预设', importButtons('preset')) +
                panel('我的预设', `<div class="preset-pick">${choices.join('')}</div>
                <div class="btn-row">${button('preview','拼装预览')}${p ? button('sampling','采样参数') : ''}
                ${button('wordTarget','正文字数 · ' + (story.settings.wordTarget || '跟随预设'))}</div>`) +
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

        panels.card = () => state.story.members.map(m => {
            const chat = binding.findChat(m);
            if (!chat) return panel('待重绑', note(binding.reason(m,chat,false)));
            const card = prompt.card(chat);
            const fields = [['角色设定',chat.persona || card.description || '暂无设定'],['玩家',chat.myName],
                ['玩家设定',chat.myPersona],['性格',card.personality],['场景',card.scenario],
                ['示例',card.mes_example],['创作者备注',card.creator_notes]];
            const copy = fields.filter(([,value]) => value).map(([title,value]) => title + '\n' + value).join('\n\n');
            return panel(ui.label(chat), `<div class="field"><textarea class="card-copy" readonly aria-label="角色卡内容">${esc(copy)}</textarea></div>` +
                button('expandCard','展开','ghost small','aria-expanded="false"')) +
                openingPanel(chat,m) + (ui.regexList?.(m.id) || '');
        }).join('');

        panels.world = () => {
            const story = state.story;
            const entries = story.members.flatMap(m => {
                const chat = binding.findChat(m);
                return chat ? world.sources(chat).map(world.normalize) : [];
            }).concat(story.books || []);
            const unique = [...new Map(entries.map(b => [b.id,b])).values()];
            const rows = unique.map(b => `<div class="entry"><div class="erow"><div class="em">
                <div class="en">${esc(b.name)}</div><div class="ec">${esc(b.position + ' · ' + (b.constant ? '常驻' : b.keys.join('、')))}</div></div>
                ${toggle(b.name,'data-book="' + esc(b.id) + '"',story.bookEnabled?.[b.id] ?? b.enabled)}</div>
                <details><summary>正文和位置</summary>${note(b.content)}${note(b.role + ' · 深度 ' + b.depth + ' · 顺序 ' + b.order)}
                ${story.books?.includes(b) ? button('removeBook','移除此条','ghost','data-id="' + esc(b.id) + '"') : ''}</details></div>`);
            return panel('线下世界书', importButtons('world') +
                field('扫描世界书',toggle('扫描世界书','id="useBooks"',story.settings.world !== false)) +
                field('预算 · 默认占可用输入的四分之一', input('worldBudget', story.settings.worldBudget,'自动')) +
                `<div class="btn-row">${button('saveWorld','保存','primary') + button('preview','查看命中')}</div>`) +
                panel('角色绑定与本档条目',rows.join('') || note('暂无条目'));
        };
        actions.removeBook = el => save(s => { s.books = s.books.filter(b => b.id !== el.dataset.id); }, {refresh:true});
        actions.saveWorld = () => save(s => {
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

        actions.preview = () => {
            const s = structuredClone(state.story);
            if (!s.pending) {
                app.generation.begin(s,$('#composerInput').value.trim());
            }
            if (!s.pending) return sheet('本轮无需请求',note('当前发言范围没有可发言角色。'));
            const { plan, connection, packet } = app.generation.build(s);
            const usage = '估算输入 ' + plan.cost + ' / ' + plan.budget + ' · 回复预留 ' + plan.params.maxTokens;
            const blocks = plan.trace.map(row => note(row.name + ' · ' + (row.reason || row.role + ' ≈' + row.cost)));
            const books = plan.books.map(b => note(b.name + ' · ' + b.position + ' · ' + (b.reason || b.hit)));
            const disclosure = (title, content) => `<details class="preview-section"><summary>${esc(title)}</summary>
                <div class="preview-scroll">${content}</div></details>`;
            const detail = body => `<div class="prompt-block"><p>${esc(JSON.stringify(body,null,2))}</p></div>`;
            const explain = connection.provider === 'gemini' ? 'Gemini 合并系统段，跳过频率与存在惩罚。' : '兼容接口跳过 Top K。';
            sheet('拼装预览',note(connection.provider + ' · ' + connection.model + ' · ' + usage) + note(explain) +
                note('本轮第 ' + (s.pending.index + 1) + ' / ' + s.pending.speakers.length + ' 次生成') +
                disclosure('区块来源与去留 · ' + blocks.length, blocks.join('')) +
                disclosure('世界书命中 · ' + books.length, books.join('') || note('无')) +
                disclosure('完整请求', '<div id="requestPreview">' + detail(packet.requestBody) + '</div>'));
        };
    };
})();
