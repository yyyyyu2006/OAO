(() => {
    'use strict';
    const app = globalThis.OaoOffline;
    const selected = floor => floor.versions[floor.selected];
    const estimate = value => Math.ceil(Array.from(String(value)).length / 1.6);
    const card = chat => chat?.characterCardSource?.data || chat?.characterCardSource || {};

    function names(text, chat) {
        return text.replace(/\{\{(char|user)\}\}/gi, (_, key) => key.toLowerCase() === 'char' ? chat.realName : chat.myName || '我');
    }

    // Keep original indices even when the author left holes or repeated a line.
    function openingList(data) {
        const rows = [];
        function add(type, index, raw) {
            if (typeof raw === 'string' && raw.trim()) rows.push({ type, index, raw, key:type + index });
        }
        add('main', 0, data.first_mes);
        for (const [type,key] of [['alt','alternate_greetings'],['group','group_only_greetings']]) {
            if (Array.isArray(data[key])) data[key].forEach((raw,i) => add(type,i+1,raw));
        }
        return rows;
    }

    function openings(chat) {
        return openingList(chat?.offlineOpenings || card(chat));
    }

    function openingText(raw, chat, cast = [chat]) {
        const data = card(chat);
        const members = cast.map(c => c.realName).join('、');
        const vars = { char:chat.realName, user:chat.myName || '我', group:members, groupnotmuted:members,
            charifnotgroup:cast.length > 1 ? '' : chat.realName, scenario:data.scenario || '',
            personality:data.personality || '', newline:'\n', space:' ' };
        return raw.replace(/\{\{\s*(\w+)\s*\}\}/g, (token,key) =>
            Object.hasOwn(vars,key.toLowerCase()) ? vars[key.toLowerCase()] : token);
    }

    function greetings(chat, group = false) {
        const rows = openings(chat);
        const special = group && rows.some(r => r.type === 'group');
        return rows.filter(r => (r.type === 'group') === special)
            .map(r => openingText(r.raw,chat)).filter(text => text.trim());
    }

    function openingFloor(story, chat, items, choice, narrator = false) {
        if (choice === 'empty') return;
        const candidates = items.filter(item => item.text.trim());
        const index = candidates.findIndex(item => item.key === choice);
        if (index < 0) throw new Error('开场白为空，请填写内容或选择空白开场');
        const row = floor(...candidates.map(item => version(story, narrator ? 'narrator' : 'assistant',
            item.text, narrator ? 'narrator' : chat.id, { greeting:true, openingType:item.type, openingIndex:item.index })));
        row.selected = index;
        row.opening = true;
        story.floors.push(row);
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

    function input(story, who, options = {}) {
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
        return data;
    }

    function compile(story, who, options = {}) {
        return app.preset.compile(input(story,who,options));
    }

    app.prompt = { selected, estimate, card, names, greetings, openings, openingList, openingText, openingFloor, version, floor, visible, context, input, compile };
})();
