(() => {
    'use strict';
    const app = globalThis.OaoOffline;
    app.setupReviews = ui => {
        const { $, state, actions, save, sheet, field, options, button, panel, guard } = ui;
        const { review, continuity, binding } = app;
        const { esc } = app.view;
        const phases = [['past','已发生的经历'],['open','约定或待办'],['done','已确认结果']];
        let controller;
        ui.cancelSummary = () => { controller?.abort(); controller = null; };
        const attrs = i => 'data-i="' + i + '"';

        function list() {
            const s = state.story;
            return panel('场景小结',s.members.map((m,i) => {
                const chat = binding.findChat(m);
                const available = continuity.storyItems(s,m);
                const name = s.members.length > 1 ? app.group.label(s,m) : ui.label(chat);
                const entries = s.reviews.map((r,index) => {
                    if (r.member !== m.id) return '';
                    const status = review.status(s,m,r,available);
                    const sources = available.filter(row=>r.sources.includes(row.id));
                    const details = sources.map(row=>`<p class="hint">#${row.index} · 版本 ${row.version}　${esc(row.line)}</p>`);
                    const edit = r.revoked ? '' : button('editReview','核对与纠错');
                    const controls = r.revoked || r.invalidated ? '' :
                        button('starReview',r.favorite ? '取消收藏' : '重新收藏') +
                        button('allowReview',r.allowed ? '停止引用' : '允许引用');
                    return `<details class="entry" data-review="${index}"><summary>${esc(r.title)} · ${esc(status || (m.linked ? '可双向引用' : '仅本档可用'))}</summary>
                        <p class="note">${esc(r.text)}</p>${details.join('')}<div class="btn-row">
                        ${edit}${controls}${r.revoked ? '' : button('revokeReview','撤销小结')}</div></details>`;
                });
                const issue = binding.reason(m,chat,false);
                return `<div class="entry"><div class="erow"><b class="em">${esc(name)}</b>
                    ${issue ? esc(issue) : button('newReview','整理小结','ghost',attrs(i))}</div>${entries.join('')}</div>`;
            }).join(''));
        }
        ui.extraSettings = list;

        function editor(memberIndex,existing) {
            const s = state.story;
            const m = s.members[memberIndex];
            const rows = continuity.storyItems(s,m);
            if (!rows.length) return sheet('整理小结','<p class="hint">暂无可见原句。可先在前情里选择可见片段。</p>');
            const sources = rows.map((row,i)=>`<p class="hint"><label>
                <input type="checkbox" data-source="${i}" ${existing?.sources.includes(row.id) ? 'checked' : ''}>
                #${row.index} · 版本 ${row.version}　${esc(row.line)}</label></p>`);
            const selection = () => rows.filter((row,i)=>$('[data-source="' + i + '"]').checked);
            const ids = () => selection().map(row=>row.id);
            const title = ui.label(binding.findChat(m)) + ' · ' + (existing ? '核对小结' : '整理小结');
            const name = existing?.title || '';
            sheet(title,panel('选择原句',sources.join('')) +
                `<div class="btn-row"><button class="btn ghost" id="useLines">采用原句</button>
                <button class="btn ghost" id="summarize">模型小结 · 1 次</button></div>
                <p class="hint" id="summaryStatus" role="status"></p>` +
                field('事件名称 · 同一约定沿用同名',`<input type="text" id="reviewTitle" maxlength="48" value="${esc(name)}" placeholder="例如，蓝伞">`) +
                field('进展',`<select id="reviewPhase">${options(phases,existing?.phase || 'past')}</select>`) +
                field('核对人物、事实与时间',`<textarea rows="5" maxlength="300" id="reviewText">${esc(existing?.text)}</textarea>`) +
                `<p class="hint">确认后收藏。开启引用时，本档与已授权的互通请求可按话题读取。</p>` +
                field('允许引用',ui.toggle('允许引用','id="reviewAllow"',existing?.allowed !== false)), '确认收藏',async () => {
                    if (controller) throw new Error('小结还在生成中');
                    const data = { id:existing?.id, title:$('#reviewTitle').value, text:$('#reviewText').value,
                        phase:$('#reviewPhase').value, allowed:$('#reviewAllow').checked, sources:ids() };
                    await save(next => {
                        if (next.id !== s.id) throw new Error('请在原剧情中核对');
                        review.confirm(next,next.members[memberIndex],data);
                    },{refresh:true});
                });
            const box = $('#reviewText');
            const notice = $('#summaryStatus');
            $('#useLines').onclick = guard(()=>{
                const chosen = review.evidence(s,m,ids());
                const text = chosen.map(r=>r.line).join('\n');
                if (text.length > 300) throw new Error('超过 300 字，请减少原句或自行整理');
                box.value = text;
                notice.textContent = '请核对原句后确认收藏。';
            });
            $('#summarize').onclick = guard(async () => {
                const selected = ids();
                review.evidence(s,m,selected);
                const cost = app.request.config(binding.findChat(m),s.settings);
                const job = controller = new AbortController();
                const trigger = $('#summarize');
                const original = box.value;
                trigger.disabled = true;
                notice.textContent = '正在使用 ' + cost.model + ' 整理所选原句…';
                try {
                    const text = await review.summarize(s,m,selected,job.signal);
                    if (job !== controller || !box.isConnected) return;
                    if (JSON.stringify(selected) !== JSON.stringify(ids()) || box.value !== original) {
                        notice.textContent = '原句或编辑内容已变化，保留手动修改。';
                        return;
                    }
                    box.value = text;
                    notice.textContent = review.conflict(text,selection()) || '请对照上方原句核实内容。';
                } catch (error) {
                    if (controller === job) notice.textContent = error.message + '，可手动选择原句或重试。';
                } finally {
                    if (controller === job) controller = null;
                    trigger.disabled = false;
                }
            });
        }

        function rowFor(el) {
            return state.story.reviews[Number(el.closest('[data-review]').dataset.review)];
        }
        actions.newReview = el => editor(Number(el.dataset.i));
        actions.editReview = el => {
            const r = rowFor(el);
            editor(state.story.members.findIndex(m=>m.id===r.member),r);
        };
        function switchStatus(el,key) {
            const review = rowFor(el);
            const update = () => save(s => {
                const current = s.reviews.find(r=>r.id===review.id);
                current[key] = !review[key];
                current.updatedAt = Date.now();
            },{refresh:true});
            if (key !== 'revoked' && !review[key]) return update();
            sheet('停止引用「' + review.title + '」？',
                '<p class="hint">此小结将退出后续引用。原楼层仍可作为近期前情，单独关闭可在“选择原句”中调整。</p>', '确认',update);
        }
        actions.starReview = el => switchStatus(el,'favorite');
        actions.allowReview = el => switchStatus(el,'allowed');
        actions.revokeReview = el => switchStatus(el,'revoked');
    };
})();
