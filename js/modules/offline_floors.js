(() => {
    'use strict';
    const app = globalThis.OaoOffline;

    function fork(story, index, change, changeIndex = index, kind = 'branch') {
        const restart = kind === 'rewrite' && index === -1;
        const point = story.floors[restart ? 0 : index];
        if (!point) throw new Error('分支起点已变更');
        const at = app.prompt.selected(point);
        const cutoff = restart ? Math.min(story.createdAt ?? at.time, at.eventAt ?? at.time) : at.eventAt ?? at.time;
        const branch = structuredClone(story);
        branch.floors = branch.floors.slice(0, index + 1);
        // Resolve the player's chosen alternate before removing later versions.
        change?.(branch.floors[changeIndex]);
        branch.timeAnchor = restart ? '' : at.anchor || '';
        for (const f of branch.floors) {
            const current = app.prompt.selected(f);
            f.versions = f.versions.filter(v => v === current || v.time <= cutoff || (f.opening && v.greeting && !v.edited));
            f.selected = f.versions.indexOf(current);
        }
        const keep = new Set(branch.floors.flatMap(f => f.versions.map(v => v.id)));
        for (const member of branch.members) {
            app.binding.link(member, null, false);
            if (member.shareOpenings != null) member.shareOpenings = false;
            member.phoneCutoff = Math.min(member.phoneCutoff || cutoff, cutoff);
            delete member.phoneResume;
            delete member.contactAt;
            delete member.remoteConfirmed;
            member.omitVersions = (member.omitVersions || []).filter(id => keep.has(id));
            member.excerpts = Object.fromEntries(Object.entries(member.excerpts || {}).filter(([id]) => keep.has(id)));
        }
        for (const key of ['pending','used','stamp','beforeImpersonate','nextSpeaker','whisper','importId']) delete branch[key];
        branch.branchFrom = { kind, storyId:story.id, floorId:point.id, versionId:restart ? at.id : app.prompt.selected(point).id, cutoff };
        branch.id = app.store.id();
        branch.title = story.title + (kind === 'checkpoint' ? ' · 检查点 #' + index :
            kind === 'rewrite' ? ' · 重写 #' + (index + 1) : ' · 分支 #' + index);
        branch.rev = 0;
        branch.createdAt = Date.now();
        branch.draft = '';
        branch.targets = [];
        branch.reviews = [];
        branch.note.text = '';
        return branch;
    }

    function revise(floor, text) {
        const v = app.prompt.selected(floor);
        if (!text.trim()) throw new Error('正文不能为空');
        if (v.text === text) return;
        const edited = { ...v, id:app.store.id(), text, eventAt:v.eventAt ?? v.time, time:Date.now(), edited:true, source:'edit', from:v.id };
        for (const key of ['reasoning','usage','shared','model','requestSummary']) delete edited[key];
        floor.versions.push(edited);
        floor.selected = floor.versions.length - 1;
    }

    function cited(story, versionId) {
        return story.used?.includes(versionId) || story.reviews.some(r => !r.revoked && r.sources?.includes(versionId));
    }

    app.floors = { fork, revise, cited };
    app.setupFloors = ui => {
        const { $, state, actions, save, sheet, field, button, generate } = ui;
        const { icons, esc } = app.view;
        const { selected } = app.prompt;
        const indexOf = el => Number(el.closest('[data-mes]').dataset.mes);
        const get = el => state.story.floors[indexOf(el)];
        const latest = () => state.story.floors.findLast(f => !f.hidden);

        const isOpening = f => f.opening === true || f.versions.some(v => v.greeting);
        const generated = f => f.versions.some(v => v.model || ['regen','swipe','continue'].includes(v.source));
        const soloNarrator = f => state.story.members.length === 1 && selected(f).role === 'narrator';
        ui.floorButtons = (floor,i) => {
            const count = floor.versions.length;
            const at = floor.selected;
            const opening = isOpening(floor);
            const canGenerate = !opening && !soloNarrator(floor) && !floor.hidden && i === state.story.floors.length - 1 && selected(floor).role !== 'user';
            const icon = (key, title, name, disabled = false) =>
                `<button data-action="${key}" data-act="${key}" title="${title}" aria-label="${title}" ${disabled ? 'disabled' : ''}>${icons[name]}</button>`;
            const swipe = count > 1 || canGenerate || opening ? `<span class="swipe">
                ${icon('swipeL','上一版本','chevL',opening ? count === 1 : !at)}<span class="cnt">${at+1} / ${count}</span>
                ${icon('swipeR',at === count-1 && canGenerate ? '生成新版本' : '下一版本','chevR',opening ? count === 1 : at === count-1 && !canGenerate)}</span>` : '';
            return `<span class="mes-acts">${icon('edit','编辑本楼','edit') + icon('copy','复制原文','copy') +
                icon('raw','查看原文','code') + icon('branch','从此处分支','branch') +
                icon('hide',floor.hidden ? '恢复本楼' : '隐藏本楼',floor.hidden ? 'eye' : 'eyeOff') +
                icon('del','删除本楼','trash')}</span>${swipe}`;
        };

        function check() {
            if (state.busy || state.story.pending) throw new Error('请先完成或结束当前生成');
        }

        async function branch(index, change, changeIndex, kind, title) {
            check();
            const id = state.story.id;
            await ui.flushDraft();
            const base = await app.store.load(id);
            if (!base || state.story?.id !== id || base.stamp !== state.story.stamp) throw new Error('剧情已更新，请重新打开');
            const row = fork(base,index,change,changeIndex,kind);
            if (title) row.title = title;
            const saved = await app.store.save(row);
            if (state.story?.id === id && state.active) {
                if (kind === 'checkpoint') {
                    state.list = [saved,...state.list];
                    ui.renderSidebar();
                    ui.closeSheet();
                    ui.toast('已保存检查点，可从聊天记录打开');
                } else await ui.select(saved.id);
            }
            return saved;
        }

        // Re-read usage markers. A phone reply can reference a version while its editor is open.
        async function alter(index, change, applyHere) {
            check();
            const base = state.story;
            const latestRow = await app.store.load(base.id);
            if (!latestRow || state.story?.id !== base.id || latestRow.stamp !== state.story.stamp) throw new Error('剧情已更新，请重新打开');
            const f = base.floors[index];
            const used = selected(f).id;
            const proceed = () => applyHere ? applyHere() : save(s => {
                const row = s.floors[index];
                if (!row || selected(row).id !== used) throw new Error('版本已更新，请重试');
                change(row);
            });
            const opening = isOpening(f);
            let end = index;
            if (opening) {
                while (end + 1 < base.floors.length && isOpening(base.floors[end+1])) end++;
            }
            let start = index;
            if (opening) while (start && isOpening(base.floors[start-1])) start--;
            const changedOpening = opening && change && base.floors.slice(start,end+1).some(generated);
            const hasLater = end < base.floors.length - 1;
            const referenced = cited(latestRow,used);
            if (!referenced && !changedOpening && !(opening && hasLater)) return proceed();
            const count = base.floors.length - end - 1;
            const title = referenced ? '这个版本已被引用' : changedOpening ? '开场已有生成版本，另开分支？' : '从开场另开分支？';
            sheet(title, `<p class="sub">第 #${index} 楼${referenced ? '已有线上回复或小结引用，' : '的开场将改变，'}后面还有 ${count} 楼。
                新分支保留${opening ? '整组开场' : '到当前楼为止的内容'}，原剧情不动，互通、小结和作者注释不会带入。直接改写会保留后文并让旧引用退出后续请求。</p>` +
                button('applyHere','直接改写当前主线','ghost','id="applyHere"'), '创建分支并改写', async () => {
                    const saved = await branch(end,change,index);
                    if (applyHere && state.story?.id === saved.id) await applyHere();
                });
            $('#applyHere').onclick = ui.guard(async () => { ui.closeSheet(); await proceed(); });
        }

        actions.copy = el => ui.copy(selected(get(el)).text);
        actions.raw = el => {
            const f = get(el);
            const v = selected(f);
            const report = ui.regexReport?.(v.id) || '';
            const summary = v.requestSummary;
            const actual = v.usage?.prompt_tokens ?? v.usage?.promptTokenCount;
            const measured = Number.isFinite(actual) ? ' · 接口实测输入 ' + actual : '';
            const stats = summary ? '<details class="preview-section"><summary>当次请求 · ' + esc(summary.trigger) +
                '</summary><p class="hint actual-usage">' + esc('估算输入 ' + summary.cost + ' / ' + summary.budget + ' · 回复预留 ' +
                summary.reserve + measured + '\n' + ui.costSummary(summary.breakdown) + '\n命中世界书 ' + summary.hits +
                ' · 预算裁剪 ' + summary.skipped + ' · 触发不符 ' + summary.filtered + ' · 请求替换 ' + summary.replacements) + '</p></details>' :
                (measured ? '<p class="hint">' + esc(measured.slice(3)) + '</p>' : '');
            const shown = el.closest('[data-mes]').querySelector('.mes-text')?.innerText;
            const comparison = report && shown !== v.text ? '<details><summary>显示结果 · 原文保留</summary><pre class="display-copy">' +
                esc(shown) + '</pre></details>' : '';
            sheet('原文 · ' + (f.selected + 1) + ' / ' + f.versions.length,
                `<pre class="raw-box">${esc(v.text)}</pre><p class="hint">${esc([v.originalName && '原署名 · ' + v.originalName,v.model,report].filter(Boolean).join(' · '))}</p>` + comparison + stats,
                '复制原文', () => ui.copy(v.text));
        };
        actions.edit = el => {
            check();
            const index = indexOf(el);
            const text = selected(get(el)).text;
            sheet('编辑第 #' + index + ' 楼',field('另存为选中版本',`<textarea rows="9" id="editFloor">${esc(text)}</textarea>`),
                '保存', () => {
                    const next = $('#editFloor').value;
                    if (text === next) return;
                    if (!next.trim()) throw new Error('正文不能为空');
                    return alter(index,f => revise(f,next));
                });
        };
        actions.branch = el => {
            check();
            const i = indexOf(el);
            let start = i;
            if (isOpening(get(el))) while (start && isOpening(state.story.floors[start - 1])) start--;
            const count = state.story.floors.length - start;
            sheet('从第 #' + i + ' 楼另存', '<p class="sub">创建分支会保留到本楼。新档不继承互通、小结和作者注释，原档不变。</p>' +
                field('新档名称（可选）','<input type="text" id="forkTitle" aria-label="新档名称" maxlength="80" placeholder="默认使用原标题和楼层">') +
                '<div class="btn-row">' + button('checkpoint','保存检查点','ghost','data-index="' + i + '"') +
                button('rewrite',isOpening(get(el)) ? '从整组开场重写' : '从本楼重写','ghost','data-index="' + start + '"') +
                '</div><p class="hint">重写保留前 ' + start + ' 楼，之后的 ' + count + ' 楼仍可在原档查看。保存检查点会留在原档。</p>', '创建分支并打开',
                () => branch(i,null,undefined,'branch',$('#forkTitle').value.trim()));
        };
        actions.rewrite = el => {
            const start = Number(el.dataset.index);
            const title = $('#forkTitle').value.trim();
            const id = state.story.id;
            sheet('从第 #' + start + ' 楼重新演绎？',
                '<p class="sub">' + (start ? '新分支保留前 ' + start + ' 楼。' : '新分支将从空白剧情开始。') +
                '原剧情完整保留，不自动生成。</p>', '打开新分支', () => {
                    if (state.story?.id !== id) throw new Error('剧情已切换');
                    return branch(start - 1,null,undefined,'rewrite',title);
                });
        };
        actions.checkpoint = async el => {
            el.disabled = true;
            try { await branch(Number(el.dataset.index),null,undefined,'checkpoint',$('#forkTitle').value.trim()); }
            finally { el.disabled = false; }
        };
        actions.parent = async () => {
            const origin = state.story.branchFrom;
            await ui.select(origin.storyId,true);
            if (state.story?.id !== origin.storyId) return;
            const i = state.story.floors.findIndex(f => f.id === origin.floorId);
            if (i < 0) return ui.toast('已返回父剧情，起点楼层已删除');
            ui.locateFloor(i);
            if (selected(state.story.floors[i]).id !== origin.versionId) ui.toast('起点已切换版本，保留父剧情当前选择');
        };
        actions.hide = el => {
            check();
            const index = indexOf(el);
            const hidden = !get(el).hidden;
            const apply = () => save(s => {
                if (s.floors[index].hidden === hidden) return;
                s.floors[index].hidden = hidden;
            });
            if (!hidden) return apply();
            sheet('隐藏本楼？','<p class="sub">原文仍可查看。此楼将退出历史、世界书扫描、前情和相关小结。</p>', '隐藏', apply);
        };
        actions.del = el => {
            check();
            const index = indexOf(el);
            sheet('删除第 #' + index + ' 楼？', '<p class="sub">此楼的全部版本和关联引用会失效。已发送的消息仍在原聊天中。</p>',
                '确认删除', () => save(s => { s.floors.splice(index,1); }));
        };
        function swipe(el, delta) {
            const f = get(el);
            if (isOpening(f)) {
                const count = f.versions.length;
                if (count < 2) return;
                const at = (f.selected + delta + count) % count;
                return alter(indexOf(el),row => { row.selected = at; });
            }
            const next = f.selected + delta;
            if (next >= f.versions.length && f === latest()) return repeat(state.story.settings.tavern ? 'swipe' : 'regen');
            if (!f.versions[next]) return;
            return alter(indexOf(el),row => { row.selected = next; });
        }
        actions.swipeR = el => swipe(el,1);
        actions.swipeL = el => swipe(el,-1);
        // The first batch is entirely local. Keep horizontal gestures off the composer and menus.
        const fresh = () => state.story?.floors.length && state.story.floors.every(f =>
            isOpening(f) && !generated(f) && !cited(state.story,selected(f).id));
        let touch;
        const body = $('#chatBody');
        body.addEventListener('touchstart', e => {
            touch = null;
            if (!fresh() || e.touches.length !== 1 || !e.target.closest('.mes-text')) return;
            const el = e.target.closest('[data-mes]');
            if (el) touch = { el, x:e.touches[0].clientX, y:e.touches[0].clientY };
        },{passive:true});
        body.addEventListener('touchend',ui.guard(e => {
            const start = touch;
            touch = null;
            if (!start?.el.isConnected || !fresh() || !e.changedTouches.length || window.getSelection()?.toString()) return;
            const dx = e.changedTouches[0].clientX - start.x;
            const dy = e.changedTouches[0].clientY - start.y;
            if (Math.abs(dx) > 60 && Math.abs(dx) > 2*Math.abs(dy)) return swipe(start.el,dx < 0 ? 1 : -1);
        }),{passive:true});
        ui.root.addEventListener('keydown',ui.guard(e => {
            if (!fresh() || e.isComposing || e.keyCode === 229 || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey ||
                !['ArrowLeft','ArrowRight'].includes(e.key) || state.drawer || $('#overlay').classList.contains('on') ||
                $('#optMenu').classList.contains('on') || $('#sidebar').classList.contains('on')) return;
            const target = e.target.closest('[data-mes]');
            if (!target && (e.target !== $('#composerInput') || e.target.value)) return;
            e.preventDefault();
            return swipe(target || body.querySelector('[data-mes]:last-of-type'),e.key === 'ArrowLeft' ? -1 : 1);
        }));
        actions.impersonate = () => {
            check();
            return generate({ mode:'impersonate' });
        };
        function repeat(mode) {
            check();
            const f = latest();
            if (!f || selected(f).role === 'user') {
                if (mode === 'continue') throw new Error('请先选择可续写的角色回复');
                return generate({mode:'reply'});
            }
            const v = selected(f);
            if (soloNarrator(f)) throw new Error('单人剧情的旁白不能续写或重新生成，请直接输入下一句');
            const params = { mode, source:f.id, speakers:[v.author], audience:v.private ? [...v.audience] : undefined };
            return alter(state.story.floors.indexOf(f), null, () => generate(params));
        }
        actions.regen = () => repeat('regen');
        actions.continue = () => repeat('continue');
    };
})();
