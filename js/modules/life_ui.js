(function (root) {
    'use strict';
    const element = (tag, text, cls = '') => { const node = document.createElement(tag); node.className = cls; if (text !== undefined) node.textContent = text; return node; };
    function button(label, action, cls = '') {
        const node = element('button', label, cls); node.type = 'button';
        node.onclick = async () => { node.disabled = true; try { await action(); } catch (error) { root.showToast?.(error.message); } finally { node.disabled = false; } };
        return node;
    }
    // Only callers from the memo stack pass its dialog factory. A standalone
    // calendar, peek or community editor must never be adopted by that stack.
    function dialog(title, onClose, createDialog = root.createMessageForwardDialog) {
        const view = createDialog(title, `life-panel-${root.crypto.randomUUID()}`, onClose);
        view.panel.classList.add('uvu-panel-layout', 'uvu-life-panel');
        const body = element('div', undefined, 'life-body'); view.panel.append(body);
        view.body = body;
        view.draftLabel = title;
        view.hasDraft = () => [...body.querySelectorAll('input, textarea')].some(field =>
            field.type === 'checkbox' ? field.checked !== field.defaultChecked : field.value !== field.defaultValue);
        view.commit = async (save, after) => {
            if (view.busy || !view.panel.isConnected) return;
            view.setBusy(true);
            body.inert = true;
            try { await save(); }
            finally { body.inert = false; view.setBusy(false); }
            if (!view.panel.isConnected) return;
            view.dismiss();
            return after?.();
        };
        return view; // Preserve the live busy getter used during navigation.
    }
    async function settings(createDialog) {
        const view = dialog('联动设置', null, createDialog), loading = element('p', '正在读取设置…', 'panel-operation-status');
        loading.setAttribute('role', 'status');
        view.body.append(loading);
        let saved;
        try { saved = await root.UvULifeBus.settings(); }
        catch (error) { if (view.panel.isConnected) loading.textContent = `读取设置失败：${error.message}`; return; }
        if (!view.panel.isConnected) return;
        loading.remove();
        const card = element('section', undefined, 'panel-card'); view.body.append(card);
        const fields = {};
        for (const [key, label] of [['internal', 'App 内部联动'], ['chatContext', '聊天室背景参考']]) {
            const row = element('label', undefined, 'panel-switch-row'), input = element('input', undefined, 'panel-switch');
            input.type = 'checkbox'; input.defaultChecked = saved[key]; input.setAttribute('aria-label', label);
            row.append(element('span', label), input); card.append(row); fields[key] = input;
        }
        const help = element('details', undefined, 'panel-disclosure');
        help.append(element('summary', '使用说明'), element('p', 'App 联动只记录本机动作。聊天室背景参考独立控制，仅引用此角色已授权的日程与心情。日终小结经确认后加入日记。生成社区内容会使用已配置的 API，点击生成时才请求。'));
        card.append(help);
        view.body.append(button('保存', () => view.commit(() =>
            root.UvULifeBus.saveSettings({ internal: fields.internal.checked, chatContext: fields.chatContext.checked })), 'panel-primary'));
    }
    async function open(chat, createDialog) {
        if (!chat) throw new Error('请先选择角色');
        const owner = root.UvUCalendar.owner(chat), day = root.UvUCalendar.today(root.UvUCalendar.timezone(chat));
        const current = () => root.UvUCalendar.resolve(owner) === chat;
        const view = dialog('今日动态', null, createDialog); view.panel.dataset.lifeOwner = owner;
        const refresh = () => { if (current()) return open(chat, createDialog); };
        const loading = element('p', '正在读取今日动态…', 'panel-operation-status');
        loading.setAttribute('role', 'status');
        view.body.append(loading);
        let state;
        try {
            await root.UvUCalendar.refresh();
            if (!view.panel.isConnected) return;
            if (!current()) { view.dismiss(); return; }
            state = await root.UvULife.collect(chat, day) || await root.UvULife.dayState(owner, day);
        } catch (error) {
            if (view.panel.isConnected) loading.textContent = `读取今日动态失败：${error.message}`;
            return;
        }
        if (!view.panel.isConnected || !current()) { if (view.panel.isConnected) view.dismiss(); return; }
        loading.remove();
        const head = element('div', undefined, 'life-actions');
        head.append(element('strong', day), button('设置', () => settings(createDialog)), button('日终小结', () => {
            if (!current()) throw new Error('角色或存档已变化');
            return review(chat, day, createDialog);
        }));
        view.body.append(head);
        const snapshot = root.UvUCalendar.dailySnapshot(owner, day), schedule = element('section', undefined, 'panel-card');
        schedule.append(element('h3', '今日安排', 'panel-section-title'));
        for (const event of snapshot.events) {
            const row = element('p', `${event.time || '全天'}　${event.title}`); if (event.status === 'cancelled') row.style.textDecoration = 'line-through'; schedule.append(row);
            if (event.status === 'planned' && /通话|电话/.test(event.title)) row.append(button('核对通话并标记完成', () =>
                view.commit(() => root.UvULifePlugins.finishCall(chat, event.id, event.rev), refresh)));
        }
        if (!snapshot.events.length) schedule.append(element('p', '今天还没有安排'));
        view.body.append(schedule);
        const proposals = element('section', undefined, 'panel-card'); proposals.append(element('h3', '待确认安排', 'panel-section-title'));
        for (const plan of state.proposals.filter(item => item.status === 'pending')) {
            const row = element('article'); row.append(element('p', `${plan.date} ${plan.time}　${plan.title}`));
            const overlap = root.UvULife.conflicts(owner, plan), detail = element('details', undefined, 'panel-disclosure');
            detail.append(element('summary', overlap.length ? `查看冲突 ${overlap.length} 项` : '查看来源'));
            detail.append(element('p', '来自已完成的聊天回合'));
            overlap.forEach(event => detail.append(element('p', `${event.time || '全天'} ${event.title} · ${event.locked || event.source === 'manual' ? '需手动调整' : '确认后划掉旧时间并安排新空档'}`)));
            if (overlap.length) {
                try { root.UvULife.reschedule(chat, plan).forEach(move => detail.append(element('p', `建议改为 ${move.date} ${move.time}–${move.endTime} ${move.previous.title}`))); }
                catch (error) { detail.append(element('p', error.message)); }
            }
            const actions = element('div', undefined, 'life-actions');
            actions.append(button('编辑时间与内容', () => editPlan(chat, day, plan, state.revision, () => {
                if (!view.panel.isConnected) return;
                view.dismiss();
                return refresh();
            }, createDialog)));
            actions.append(button('确认安排', () => {
                if (!current()) throw new Error('角色或存档已变化');
                return view.commit(() => root.UvULife.confirmPlan(chat, day, plan.id, state.revision), refresh);
            }), button('忽略', () => view.commit(() => root.UvULife.dismissPlan(owner, day, plan.id, state.revision), refresh)));
            row.append(detail, actions); proposals.append(row);
        }
        if (!state.proposals.some(item => item.status === 'pending')) proposals.append(element('p', '暂无待确认安排'));
        view.body.append(proposals);
        const timeline = element('section', undefined, 'panel-card'); timeline.append(element('h3', '发生的事', 'panel-section-title'));
        state.observations.slice(-30).forEach(item => {
            const row = element('article'); row.append(element('p', item.text));
            if (/reading\.|music\.|shop.delivery/.test(item.type)) row.append(button(/reading\./.test(item.type) ? '写书评草稿' : '分享草稿', () => root.UvULifeSocialUI.compose(chat, item.text, createDialog)));
            timeline.append(row);
        });
        if (!state.observations.length) timeline.append(element('p', '开启 App 内部联动后，在这里查看当天动作'));
        view.body.append(timeline);
        if ((await root.UvULifeBus.settings()).internal && root.UvULifePlugins) {
            const extensions = element('section', undefined, 'panel-card'); extensions.append(element('h3', '日常联动', 'panel-section-title'));
            for (const order of await root.UvULifePlugins.orders(chat)) {
                const row = element('article'); row.append(element('p', `${order.itemLabel || '订单'} · ${order.status === 'received' ? '已收货' : '待收货'}${order.estimatedAt ? ` · 预计 ${new Date(order.estimatedAt).toLocaleString()}` : ''}`));
                if (order.status !== 'received') row.append(button('确认已收货', () => {
                    if (!current()) throw new Error('角色或存档已变化');
                    return view.commit(() => root.UvULifePlugins.receive(chat, order), refresh);
                }));
                else row.append(button('晒单草稿', () => root.UvULifeSocialUI.compose(chat, `收到了 ${order.itemLabel || '心仪的东西'}`, createDialog)));
                extensions.append(row);
            }
            const battery = state.observations.filter(item => item.type === 'battery.state.changed').at(-1);
            if (battery && /偏低/.test(battery.text)) extensions.append(element('p', '电量偏低，先接上充电器再继续吧。'));
            const busy = snapshot.events.find(item => item.status === 'planned' && item.time && item.endTime && item.time <= new Date().toLocaleTimeString('en-GB', { timeZone: root.UvUCalendar.timezone(chat), hour: '2-digit', minute: '2-digit' }) && item.endTime > new Date().toLocaleTimeString('en-GB', { timeZone: root.UvUCalendar.timezone(chat), hour: '2-digit', minute: '2-digit' }));
            if (busy && state.observations.some(item => item.type === 'game.gesture.sent')) extensions.append(element('p', `拍一拍已记下，对方此刻安排了「${busy.title}」。`));
            extensions.append(button('听后歌词动态', () => root.UvULifePlugins.shareMusic(chat, createDialog)));
            const songs = root.UvULifePlugins.suggestions(chat);
            if (songs.length) {
                const details = element('details', undefined, 'panel-disclosure'); details.append(element('summary', '按今日心情挑歌'));
                songs.forEach(track => details.append(button(track.title, () => root.UvUMusic.player.play(track, songs)))); extensions.append(details);
            }
            view.body.append(extensions);
        }
    }
    async function editPlan(chat, day, plan, revision, refreshed, createDialog) {
        const owner = root.UvUCalendar.owner(chat), view = dialog('调整安排', null, createDialog), controls = {};
        for (const [key, name, type] of [['title', '安排内容', 'text'], ['date', '日期', 'date'], ['time', '开始时间', 'time'], ['endTime', '结束时间', 'time']]) {
            const row = element('label', name), input = element('input'); input.type = type; input.defaultValue = plan[key] || ''; input.setAttribute('aria-label', name);
            row.append(input); view.body.append(row); controls[key] = input;
        }
        view.body.append(button('保存候选', () => view.commit(() => root.UvULife.editPlan(owner, day, plan.id,
            Object.fromEntries(Object.entries(controls).map(([key, input]) => [key, input.value])), revision), refreshed), 'panel-primary'));
    }
    async function review(chat, day, createDialog) {
        const owner = root.UvUCalendar.owner(chat), view = dialog('日终小结', null, createDialog);
        const status = element('p', '正在读取日终小结…', 'panel-operation-status');
        status.setAttribute('aria-live', 'polite'); view.body.append(status);
        let state;
        try { state = await root.UvULife.dayState(owner, day); }
        catch (error) { status.textContent = `读取日终小结失败：${error.message}`; return; }
        if (!view.panel.isConnected) return;
        if (root.UvUCalendar.resolve(owner) !== chat) { view.dismiss(); return; }
        const label = element('label', '审阅并编辑小结'), text = element('textarea'); text.rows = 10; text.maxLength = 12000; text.setAttribute('aria-label', '日终小结内容');
        text.defaultValue = state.observations.map(item => item.text).join('\n'); label.append(text); view.body.append(label);
        status.textContent = state.journalId ? '这一天的小结已加入日记' : '';
        const save = button('确认并加入日记', () => view.commit(() => root.UvULife.confirmReview(chat, day, text.value, state.revision)), 'panel-primary');
        save.disabled = Boolean(state.journalId); view.body.append(status, save);
    }
    root.UvULifeUI = { open, settings, review, element, button, dialog };
})(window);
