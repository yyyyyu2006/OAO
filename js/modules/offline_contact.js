(() => {
    'use strict';
    const app = globalThis.OaoOffline;
    const { binding, continuity } = app;
    app.setupContact = ui => {
        const { $, field, options, button, state, actions, sheet, save, panel } = ui;
        const { esc } = app.view;
        const contacts = [['unknown','尚未确认'],['together','正在同场'],['apart','已经分别'],['remote','异地联系'],['past','回忆 / 倒叙']];

        ui.contactSettings = (member, index, chat) => {
            if (binding.reason(member, chat)) return '';
            const attrs = 'data-i="' + index + '"';
            const here = continuity.together(member, chat);
            const conflict = chat.environmentProfile?.remoteEnabled && member.contact === 'together' && !here;
            const message = here ? '同场期间暂停此档的定时与真人主动消息' : conflict ? '与异地设置冲突，请重新确认' : '按原设置主动联系';
            return field('现场状态', `<select data-contact="${index}" aria-label="现场状态">${options(contacts, member.contact)}</select>
                <p class="hint">${message}</p>`) + `<div class="btn-row">
                ${member.shareOpenings != null ? button('toggleOpenings',member.shareOpenings ? '停止引用开场' : '允许引用已选开场','ghost',attrs) : ''}
                ${button('contactPreview','查看前情','ghost',attrs)}
                ${button('contactCorrect','选择原句','ghost',attrs)}
                ${button('phoneLimit','私聊预算')}
                ${button('toggleCalls',member.calls ? '停止通话引用' : '允许通话引用','ghost',attrs)}</div>`;
        };

        actions.toggleOpenings = el => {
            const index = Number(el.dataset.i);
            return save(row => {
                const member = row.members[index];
                const issue = binding.reason(member);
                if (issue) throw new Error(issue);
                member.shareOpenings = !member.shareOpenings;
            },{refresh:true});
        };

        actions.toggleCalls = el => {
            const index = Number(el.dataset.i);
            const allowed = !state.story.members[index].calls;
            const update = () => save(row => {
                const m = row.members[index];
                const issue = binding.reason(m);
                if (allowed && issue) throw new Error(issue);
                m.calls = allowed;
            },{refresh:true});
            if (!allowed) return update();
            sheet('允许语音和视频通话引用？','<p class="sub">此角色在本档的通话回复会使用 T.T，按私聊权限读取可见前情和已确认小结。</p>',
                '允许',update);
        };

        ui.root.addEventListener('change', ui.guard(async event => {
            if (!event.target.matches('[data-contact]')) return;
            const index = Number(event.target.dataset.contact);
            const member = state.story.members[index];
            const chat = binding.findChat(member);
            const contact = event.target.value;
            const remote = contact === 'together' && chat.environmentProfile?.remoteEnabled;
            const update = () => save(s => {
                s.members[index].contact = contact;
                s.members[index].remoteConfirmed = !!remote;
                s.members[index].contactAt = Date.now();
            }, { refresh: true });
            if (!remote) return update();
            event.target.value = member.contact;
            sheet('确认本次见面', '<p class="hint">该角色已设置异地。这次剧情中两人确实在一起吗？确认后会暂停此档的主动消息，异地设置仍单独管理。</p>', '确认同场', update);
        }));

        actions.phoneLimit = () => {
            sheet('互通私聊预算',field('线上上下文上限（估算 token）',
                `<input id="phoneLimit" type="text" inputmode="numeric" value="${esc(state.story.settings.phoneLimit)}" placeholder="留空只限制前情字数">`) +
                '<p class="hint">本档前情最多 400 字。填写后优先给线上正文和回复留空间，容量不足时省略前情。</p>', '保存',() => save(s=>{
                    const text = $('#phoneLimit').value.trim();
                    if (!text) delete s.settings.phoneLimit;
                    else {
                        const value = Number(text);
                        if (!Number.isInteger(value) || value < 1024 || value > 2000000) throw new Error('请填写 1024 至 2000000 的整数');
                        s.settings.phoneLimit = value;
                    }
                }));
        };

        function reference(result) {
            const lines = result.rows.map(row => `<p class="hint">${row.reviewId ? '已确认小结 · ' : ''}${row.floorId ? '#' + row.index + ' · 版本 ' + row.version + '　' : ''}${esc(row.line)}</p>`).join('');
            return `<div class="hint">可读取 ${result.chars || 0} 字符 · ${result.rows.length} 条</div>${lines}
                ${result.reason ? '<p class="note">' + esc(result.reason) + '</p>' : ''}`;
        }

        actions.contactPreview = el => {
            const m = state.story.members[Number(el.dataset.i)];
            const chat = binding.findChat(m);
            const phone = continuity.fromPhone(state.story, m, chat);
            const story = continuity.fromStory(state.story, m, chat, getContextMemoryJournals(chat).map(j => j.content).join('\n'));
            const last = type => globalThis.UvURequestDiagnostics?.get(chat,type,state.story.id)?.blocks.find(block => block.kind === 'offline');
            const received = last('offline');
            const sent = last('private');
            const call = last('call');
            const receivedLabel = received && (received.matched ? '已附加 ' + received.chars + ' 字符' : received.reason || '未附加');
            const callLabel = call && (call.matched ? '已附加 ' + call.chars + ' 字符' : call.reason || '未附加');
            const hint = globalThis.UvURequestDiagnostics?.isEnabled() ? '本档暂无私聊发送记录' : '开启私聊请求诊断后可核对实际发送内容';
            const sentLabel = sent?.matched ? '上次私聊已发出 ' + sent.chars + ' 字符 · ' +
                sent.sources.map(row => '#' + row.index + ' 版本 ' + row.version).join('、') :
                sent?.reason || hint;
            sheet(binding.memberLabel(state.story,m) + ' · 前情', panel('线上 → 线下', reference(phone) +
                (receivedLabel ? '<p class="hint" data-delivery>上次线下请求 · ' + esc(receivedLabel) + '</p>' : '')) +
                panel('线下 → 线上', reference(story) + '<p class="hint" data-delivery>' + esc(sentLabel) + '</p>' +
                    (callLabel ? '<p class="hint" data-delivery>上次通话 · ' + esc(callLabel) + '</p>' : '')) +
                `<p class="hint">已保存 ${state.story.floors.length} 楼。引用会随可见范围和请求余量调整。</p>`);
        };

        globalThis.addEventListener('uvu:request-diagnostics-changed', () => {
            ui.root.querySelectorAll('[data-delivery]').forEach(row => row.remove());
        });

        actions.contactCorrect = el => {
            const index = Number(el.dataset.i);
            const story = state.story;
            const member = story.members[index];
            const chat = binding.findChat(member);
            const phone = continuity.phoneItems(story, { ...member, omitMessages: [] }, chat);
            const favorites = continuity.favorites(member,chat);
            const versions = story.floors.flatMap((floor, i) => {
                const v = app.prompt.selected(floor);
                if (floor.hidden || !v.audience.includes(member.id)) return [];
                return [{ v, i }];
            });
            const lines = phone.map((row, i) => `<p class="hint"><label><input type="checkbox" data-msg="${i}"
                ${member.omitMessages?.includes(row.id) ? '' : 'checked'}> ${esc(row.line)}</label></p>`);
            const choices = versions.map(({ v, i }, k) => `<details class="field"><summary>#${i} · ${esc(v.text.slice(0, 38))}</summary>
                <p class="hint">${esc(v.text)}</p>
                <label><input data-allow="${k}" type="checkbox" ${member.omitVersions?.includes(v.id) ? '' : 'checked'}> 允许带入私聊</label>
                <textarea data-excerpt="${k}" placeholder="粘贴本楼中的可见原句，留空自动筛选">${esc(member.excerpts?.[v.id] || '')}</textarea></details>`);
            const memoryChoices = favorites.map((row,i) => `<p class="hint"><label><input type="checkbox" data-favorite="${i}"
                ${member.phoneJournals?.includes(row.id) ? 'checked' : ''}> ${esc(row.line)}</label></p>`);
            const memoryPanel = favorites.length ? panel('选入线下的收藏',
                '<p class="hint">仅带入勾选且仍可引用的内容。与近期私聊共用 400 字，优先保留私聊，超出时整条略过。</p>' + memoryChoices.join('')) : '';
            sheet('选择可见原句', panel('近期私聊', lines.join('')) + memoryPanel + panel('线下楼层', choices.join('')), '保存', () => save(next => {
                const target = next.members[index];
                if (next.id !== story.id || binding.reason(target)) throw new Error('当前存档已变化，请重新选择原句');
                // Only edit entries shown in this sheet. Old swipes, hidden floors and
                // messages outside the history window retain their sharing decisions.
                const omittedMessages = new Set(target.omitMessages);
                const omittedVersions = new Set(target.omitVersions);
                const excerpts = new Map(Object.entries(target.excerpts || {}));
                phone.forEach(({ id }, i) => {
                    if ($('[data-msg="' + i + '"]').checked) omittedMessages.delete(id);
                    else omittedMessages.add(id);
                });
                versions.forEach(({ v }, i) => {
                    if ($('[data-allow="' + i + '"]').checked) omittedVersions.delete(v.id);
                    else omittedVersions.add(v.id);
                    const text = $('[data-excerpt="' + i + '"]').value.trim();
                    if (!text) return excerpts.delete(v.id);
                    if (!continuity.excerpt({ ...v, shared: text })) throw new Error('请选择楼层中可见的连续原句');
                    excerpts.set(v.id, text);
                });
                target.omitMessages = [...omittedMessages];
                target.phoneJournals = favorites.filter((row, i) => $('[data-favorite="' + i + '"]').checked).map(row => row.id);
                target.omitVersions = [...omittedVersions];
                target.excerpts = Object.fromEntries(excerpts);
            }, { refresh: true }));
        };
    };
})();
