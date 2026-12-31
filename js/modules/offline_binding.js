// Local stories are scoped to a particular private archive and its actual speaker.
(() => {
    'use strict';
    const app = globalThis.OaoOffline ||= {};

    function archiveId(chat) {
        return String(chat.activeArchiveId || 'default');
    }

    function target(chat) {
        return JSON.stringify([String(chat.id), archiveId(chat)]);
    }

    function player(chat) {
        return { name: String(chat.myName || ''), persona: String(chat.myPersona || '') };
    }

    function version(chat) {
        const local = chat.exclusivePromptVersion;
        return local || 'global/' + (db.cotSettings?.promptVersion || 'uwu');
    }

    function findChat(member, chat = db.characters.find(item => item.id === member.id)) {
        if (!chat || archiveId(chat) === member.archiveId) return chat;
        const archive = chat.archives?.find(item => String(item.id) === member.archiveId);
        if (!archive?.data) return null;
        return { ...archive.data, id: chat.id, realName: chat.realName, avatar: chat.avatar,
            remarkName: chat.remarkName, activeArchiveId: archive.id };
    }

    // Also needed for phone requests before the offline UI has been loaded.
    function memberLabel(story, member, viewer) {
        const name = findChat(member)?.realName || '在场人物';
        if (story.members.length === 1) return name;
        const same = story.members.filter(row => findChat(row)?.realName === name);
        if (same.length < 2) return name;
        const index = same.findIndex(row => row.id === member.id) + 1;
        return name + '·' + index + (viewer?.id === member.id ? '（自己）' : '');
    }

    function conflict(chat) {
        const entries = [chat.persona, chat.myPersona, ...(chat.worldBookIds || []).map(id =>
            db.worldBooks?.find(book => book.id === id)?.content)];
        return entries.some(entry => /从未见(过)?面|没有任何线下关系|仅限线上|严禁线下|禁止线下|纯线上互动/.test(entry || ''));
    }

    function reason(member, chat = findChat(member), requireLink = true) {
        if (!chat || member.id !== chat.id || member.archiveId !== archiveId(chat)) return '角色或存档已变更，请重新绑定';
        const current = player(chat);
        if (member.player.name !== current.name || member.player.persona !== current.persona) return '玩家身份已变更，请重新确认';
        if (!requireLink) return '';
        if (!member.linked) return '独立剧情';
        const selected = version(chat);
        if (selected.endsWith('uwu') && selected !== member.versionAtLink) return '已切换到 UwU，互通暂停，请重新确认 T.T';
        if (conflict(chat) && !member.acceptConflict) return '人设或世界书含线上限定，请确认后继续';
        return '';
    }

    // Another tab can remove the character or replace the player without
    // touching the story. Missing rows must not fall back to this tab's copy.
    async function savedChat(member) {
        const owner = await dexieDB.characters.get(member.id);
        const saved = owner ? findChat(member, owner) : null;
        const issue = reason(member, saved, false);
        if (issue) throw new Error(issue);
        return saved;
    }

    // A local edit can already be stricter than the stored copy. Only new
    // restrictions missing from this window require a refresh.
    function privacyOutdated(chat, saved) {
        const local = characterMemoSettings(chat).excludedTopics;
        return characterMemoSettings(saved).excludedTopics.some(topic => !local.includes(topic));
    }

    function create(chat) {
        return { id: chat.id, archiveId: archiveId(chat), player: player(chat), linked: false,
            contact: 'unknown', present: true, muted: false, weight: 50, calls: false };
    }

    function link(member, chat, enabled, acceptConflict = false) {
        const issue = reason(member, chat, false);
        if (enabled && issue) throw new Error(issue);
        if (enabled && conflict(chat) && !acceptConflict) throw new Error('请先确认人设或世界书中的线上限定');
        member.linked = enabled;
        member.versionAtLink = enabled ? version(chat) : '';
        member.acceptConflict = enabled && acceptConflict;
        member.calls = false;
        member.contact = 'unknown';
        if (!enabled) delete member.phoneJournals;
        if (enabled && member.phoneCutoff) member.phoneResume = Date.now();
    }

    function dependencies(card) {
        const flags = [];
        const text = JSON.stringify(card || {});
        if (/UpdateVariable|stat_data|\[initvar\]|get_message_variable/i.test(text)) flags.push('MVU 变量更新');
        if (/<%[=-]?/.test(text)) flags.push('EJS 模板');
        if (/tavern[_-]?helper|js-slash-runner|<script\b/i.test(text)) flags.push('酒馆助手或脚本');
        if (card?.character_book?.entries?.some?.(e => [e,e?.extensions].some(o =>
            o && (o.sticky || o.cooldown || o.delay || o.group || o.outlet || o.use_regex || o.delayUntilRecursion)))) {
            flags.push('高阶世界书规则');
        }
        return flags;
    }

    app.binding = { dependencies, archiveId, target, player, version, findChat, savedChat, privacyOutdated, memberLabel, conflict, reason, create, link };
})();
