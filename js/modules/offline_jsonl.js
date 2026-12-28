// SillyTavern chat interchange. Only message data crosses this boundary.
// The optional OAO roster uses file-local indices, never phone or archive IDs.
(() => {
    'use strict';
    const app = globalThis.OaoOffline;
    const iso = time => new Date(time).toISOString();
    const publicText = v => v && !v.private && v.audience.length ? app.continuity.observable(v) : '';
    const playerName = s => s.members[0].player.name || '玩家';
    const memberName = (s,m) => app.group.label(s,m).trim() || '未署名角色';
    const sameAudience = (a,b) => a.length === b.length && a.every(id => b.includes(id));

    function encode(story, transfer = false) {
        const group = story.members.length > 1;
        const metadata = {};
        if (transfer && group) metadata.oao_members = story.members.map(m => ({
            name:memberName(story,m), present:m.present, muted:m.muted
        }));
        const header = {user_name:'unused',character_name:'unused',chat_metadata:metadata};
        if (transfer && !group) header.character_name = memberName(story,story.members[0]);
        const lines = [JSON.stringify(header)];
        let alternatives = 0;
        for (const f of story.floors) {
            if (f.hidden) continue;
            const current = app.prompt.selected(f);
            const mes = publicText(current);
            if (!mes) continue;
            const user = current.role === 'user';
            const narrator = current.role === 'narrator';
            const index = story.members.findIndex(m => m.id === current.author);
            const name = user ? playerName(story) : narrator ? '旁白' : memberName(story,story.members[index]);
            const extra = narrator ? {type:'narrator'} : {};
            const row = {name,is_user:user,is_system:false,mes,send_date:iso(current.time),extra};
            if (transfer) {
                if (f.opening || current.greeting) extra.oao_opening = true;
                if (group) {
                    if (!user && !narrator) extra.oao_actor = index;
                    extra.oao_audience = story.members.flatMap((m,i) => current.audience.includes(m.id) ? [i] : []);
                }
                row.swipes = [];
                row.swipe_info = [];
                for (const v of f.versions) {
                    if (v.role !== current.role || v.author !== current.author || !sameAudience(v.audience,current.audience)) continue;
                    const text = publicText(v);
                    if (!text) continue;
                    if (v === current) row.swipe_id = row.swipes.length;
                    row.swipes.push(text);
                    row.swipe_info.push({send_date:iso(v.time),extra});
                }
                alternatives += row.swipes.length - 1;
            }
            lines.push(JSON.stringify(row));
        }
        return {text:lines.join('\n'),count:lines.length-1,alternatives};
    }

    function timestamp(value) {
        if (typeof value === 'number' && Number.isFinite(new Date(value).getTime())) return value;
        if (typeof value !== 'string') return NaN;
        const match = /^(\d{4})-(\d\d)-(\d\d) @(\d\d)h (\d\d)m (\d\d)s (\d{1,3})ms$/.exec(value);
        if (!match) return Date.parse(value);
        const [,y,m,d,h,min,s,ms] = match.map(Number);
        return new Date(y,m-1,d,h,min,s,ms).getTime();
    }

    const clean = value => typeof value === 'string' ? value.trim() : '';
    function masked(row) {
        if (!row) return false;
        return [row,row.extra].some(r=>r && (r.is_system || r.is_hidden || r.hidden || r.private ||
            r.is_private || r.is_whisper || r.type === 'whisper' || r.whisper || r.excluded));
    }

    function parse(source) {
        const actors = [], messages = [], players = new Set(), keys = new Map();
        let header, roster, skipped = 0, repaired = 0, alternatives = 0;
        function actor(name,avatar = '') {
            const key = JSON.stringify([name,avatar]);
            if (!keys.has(key)) {
                // Stock messages appended in Tavern have no OAO indices. Match only
                // one unclaimed file label and still require the user's local mapping.
                const matches = roster ? actors.slice(0,roster.length).filter(a=>a.name===name) : [];
                if (matches.length === 1 && matches[0].avatar == null) {
                    matches[0].avatar = avatar;
                    keys.set(key,actors.indexOf(matches[0]));
                } else {
                    keys.set(key,actors.length);
                    actors.push({name,avatar,present:true,muted:false});
                }
            }
            return keys.get(key);
        }
        for (const [i,line] of source.split(/\r?\n/).entries()) {
            if (!line.trim()) continue;
            const invalid = () => { throw new Error('第 ' + (i+1) + ' 行的酒馆 JSONL 格式或成员范围无效'); };
            let row;
            try { row = JSON.parse(line.trim()); } catch { invalid(); }
            if (!row || typeof row !== 'object' || Array.isArray(row)) invalid();
            if (!header && !messages.length && row.mes == null && ('chat_metadata' in row || 'user_name' in row)) {
                header = row;
                roster = header.chat_metadata?.oao_members;
                if (roster != null) {
                    if (!Array.isArray(roster) || !roster.length) invalid();
                    for (const m of roster) {
                        if (!clean(m?.name)) invalid();
                        actors.push({name:clean(m.name),present:m.present !== false,muted:m.muted === true});
                    }
                }
                continue;
            }
            if (masked(row)) { skipped++; continue; }
            if (typeof row.is_user !== 'boolean' || typeof row.mes !== 'string') invalid();
            if (!row.mes.trim()) { skipped++; continue; }
            const name = clean(row.name);
            const role = row.is_user ? 'user' : row.extra?.type === 'narrator' ? 'narrator' : 'assistant';
            let who, audience;
            if (row.extra?.oao_audience !== undefined || row.extra?.oao_actor !== undefined) {
                if (!roster) invalid();
                audience = row.extra.oao_audience;
                if (!Array.isArray(audience) || !audience.length || new Set(audience).size !== audience.length ||
                    audience.some(id => !Number.isInteger(id) || !roster[id])) invalid();
                if (role === 'assistant') {
                    who = row.extra?.oao_actor;
                    if (!Number.isInteger(who) || !roster[who] || actors[who].name !== name) invalid();
                }
            }
            const date = timestamp(row.send_date);
            if (!Number.isFinite(date)) repaired++;
            const fallback = Number.isFinite(date) ? date : Date.now();
            const swipes = Array.isArray(row.swipes) ? row.swipes : [];
            let selected = -1;
            const versions = [];
            // mes is the displayed text even when an external editor left stale swipe metadata.
            const chosen = swipes[row.swipe_id] === row.mes && Number.isInteger(row.swipe_id) ?
                row.swipe_id : swipes.indexOf(row.mes);
            const allowed = info => {
                const scope = info?.extra?.oao_audience;
                const actorIndex = info?.extra?.oao_actor;
                return !masked(info) && (actorIndex === undefined || actorIndex === who) &&
                    (scope === undefined || (audience && Array.isArray(scope) &&
                    new Set(scope).size === scope.length && sameAudience(scope,audience)));
            };
            // An edit can change mes without updating swipes. Respect both sources of scope.
            const indices = [row.swipe_id,chosen].filter(j => Number.isInteger(j) && j >= 0);
            if (indices.some(j => !allowed(row.swipe_info?.[j]))) { skipped++; continue; }
            const opening = row.extra?.oao_opening === true || indices.some(j => row.swipe_info?.[j]?.extra?.oao_opening === true);
            if (role === 'user' && name) players.add(name);
            if (role === 'assistant' && who == null) who = actor(name || '未署名角色',clean(row.original_avatar));
            swipes.forEach((text,j) => {
                const info = row.swipe_info?.[j];
                if (!clean(text) || !allowed(info)) { skipped++; return; }
                if (j === chosen) selected = versions.length;
                const time = timestamp(info?.send_date);
                versions.push({text,time:Number.isFinite(time) ? time : fallback});
            });
            if (selected < 0) {
                if (versions.length) repaired++;
                selected = versions.length;
                versions.push({text:row.mes,time:fallback});
            }
            alternatives += versions.length-1;
            messages.push({role,who,audience,versions,selected,name,opening});
        }
        if (!messages.length) throw new Error('没有可导入的酒馆正文');
        if (!actors.length) actor(clean(header?.character_name) && header.character_name !== 'unused' ? header.character_name : '待指定角色');
        return {actors,players:[...players],messages,alternatives,skipped,repaired};
    }

    async function create(data, mapping, title) {
        if (mapping.length !== data.actors.length || mapping.some(m => !m)) throw new Error('请逐一选择角色与存档，完成成员映射');
        if (new Set(mapping.map(m=>m.id)).size !== mapping.length) throw new Error('不同发言人不能重复映射到同一角色');
        const members = await Promise.all(mapping.map(async (m,i) => {
            const current = app.binding.findChat(m);
            const issue = app.binding.reason(m,current,false);
            if (issue) throw new Error(issue);
            const chat = await app.binding.savedChat(m);
            if (chat.realName !== current.realName) throw new Error('角色姓名已变化，请重新确认');
            const {present,muted} = data.actors[i];
            return {...app.binding.create(chat),present,muted};
        }));
        const story = app.store.create(title.trim() || '酒馆剧情',members);
        if (data.messages.some(row => row.opening)) for (const m of members) m.shareOpenings = false;
        for (const row of data.messages) {
            const author = row.role === 'assistant' ? members[row.who].id : row.role === 'user' ? '' : 'narrator';
            const audience = row.audience ? row.audience.map(i=>members[i].id) : members.map(m=>m.id);
            const versions = row.versions.map(({text,time})=>app.prompt.version(story,row.role,text,author,
                {time,audience:[...audience],source:'jsonl',originalName:row.name,...(row.opening ? {greeting:true} : {})}));
            story.floors.push({id:app.store.id(),selected:row.selected,versions,...(row.opening ? {opening:true} : {})});
        }
        return story;
    }

    app.jsonl = {encode,parse,create};
})();
