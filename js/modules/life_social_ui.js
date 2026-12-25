(function (root) {
    'use strict';
    async function compose(chat, initial = '', createDialog) {
        const owner = root.UvUCalendar.owner(chat), controller = new AbortController();
        const view = root.UvULifeUI.dialog('朋友圈草稿', () => controller.abort(), createDialog);
        const n = root.UvULifeUI.element, b = root.UvULifeUI.button;
        const content = n('textarea'); content.rows = 6; content.maxLength = 10000; content.defaultValue = initial; content.setAttribute('aria-label', '朋友圈正文');
        view.body.append(content);
        const state = await root.UvULife.collect(chat), selection = [];
        if (!view.panel.isConnected) return;
        const sources = n('details', undefined, 'panel-disclosure'); sources.append(n('summary', '选择允许分享的记录'));
        for (const entry of (state?.observations || []).filter(item => !/wallet\.|couple\.|environment.location/.test(item.type)).slice(-20)) {
            const row = n('label', undefined, 'panel-switch-row'), control = n('input', undefined, 'panel-switch'); control.type = 'checkbox'; row.append(n('span', entry.text), control); sources.append(row); selection.push({ entry, control });
        }
        view.body.append(sources);
        const audience = n('section', undefined, 'panel-card'), people = [];
        audience.append(n('h3', '可见范围', 'panel-section-title'));
        for (const actor of root.UvUMoments.actors(chat).filter(item => item.enabled)) {
            const label = n('label', undefined, 'panel-switch-row'), control = n('input', undefined, 'panel-switch'); control.type = 'checkbox'; control.defaultChecked = true;
            label.append(n('span', actor.name), control); audience.append(label); people.push({ actor, control });
        }
        view.body.append(audience, b('生成草稿', async () => {
            const draft = await root.UvUCommunity.draft(chat, { mode: 'fandom', circle: '朋友圈日常', eventIds: selection.filter(item => item.control.checked).map(item => item.entry.eventId) }, controller.signal);
            if (view.panel.isConnected && root.UvUCalendar.resolve(owner) === chat) content.value = draft.content;
        }), b('确认发布', async () => {
            if (root.UvUCalendar.resolve(owner) !== chat) throw new Error('角色或存档已变化');
            await view.commit(() => root.UvUMoments.publish(chat, { content: content.value, audience: people.filter(item => item.control.checked).map(item => item.actor.ref) }));
            root.showToast?.('已发布朋友圈');
            if (typeof renderMomentsScreen === 'function') renderMomentsScreen();
        }, 'panel-primary'));
    }
    root.UvULifeSocialUI = { compose };
})(window);
