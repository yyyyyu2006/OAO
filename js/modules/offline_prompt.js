(() => {
    'use strict';
    const app = globalThis.OaoOffline;
    const selected = floor => floor.versions[floor.selected];
    const estimate = value => Math.ceil(Array.from(String(value)).length / 1.6);
    const card = chat => chat?.characterCardSource?.data || chat?.characterCardSource || {};

    function names(text, chat) {
        return text.replace(/\{\{(char|user)\}\}/gi, (_, key) => key.toLowerCase() === 'char' ? chat.realName : chat.myName || '我');
    }

    function greetings(chat, group = false) {
        const data = card(chat);
        const items = group ? data.group_only_greetings || [] : [data.first_mes, ...(data.alternate_greetings || [])];
        return [...new Set(items.filter(x => typeof x === 'string' && x.trim()).map(x => names(x, chat)))];
    }

    function version(story, role, text, author = '', extra = {}) {
        const audience = story.members.filter(m => m.present).map(m => m.id);
        return { id: app.store.id(), role, text, author, audience, time: Date.now(), anchor:story.timeAnchor || '', ...extra };
    }

    function floor(...versions) {
        return { id: app.store.id(), selected: 0, versions };
    }

    function visible(story, who) {
        return story.floors.filter(f => !f.hidden && selected(f).audience.includes(who));
    }

    function context(story, who) {
        const member = story.members.find(m => m.id === who);
        if (!member) throw new Error('请先选择发言角色');
        const chat = app.binding.findChat(member);
        const issue = app.binding.reason(member, chat, false);
        if (issue) throw new Error(issue);
        return { member, chat, card: card(chat) };
    }

    function compile(story, who, options = {}) {
        const group = story.members.length > 1;
        const { chat, card, member } = group ? app.group.context(story,who) : context(story, who);
        const floors = visible(story, who);
        const recent = member && app.continuity?.fromPhone(story, member, chat, options) || { text: '' };
        const data = {
            chat, member, card, floors, recent, story, options,
            description: chat.persona || card.description || '',
            scenario: [card.scenario, story.scene, story.timeAnchor].filter(Boolean).join('\n'),
            player: [chat.myName, chat.myPersona].filter(Boolean).join(' · '),
            history: floors.map(f => {
                const v = selected(f);
                return { role: v.role === 'user' ? 'user' : 'assistant', content: v.text };
            })
        };
        if (group) Object.assign(data, app.group.scene(story,who,options));
        return app.preset.compile(data);
    }

    app.prompt = { selected, estimate, card, names, greetings, version, floor, visible, context, compile };
})();
