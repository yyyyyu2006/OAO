(() => {
    'use strict';
    const app = globalThis.OaoOffline;

    function usable(m) {
        return m.present && !m.muted && !app.binding.reason(m,app.binding.findChat(m),false);
    }

    // Read public turns only. A whisper must never choose the next public speaker.
    function conversational(story,members,input,seed) {
        const spoken = new Set();
        let last;
        if (!input) {
            for (let i = story.floors.length-1; i >= 0; i--) {
                const f = story.floors[i];
                const v = app.prompt.selected(f);
                if (f.hidden || v.private || !v.audience.length) continue;
                last ||= v;
                if (v.role === 'user') break;
                spoken.add(v.author);
            }
        }
        const draw = salt => parseInt(characterMemoHash(salt + ':' + seed),36);
        const pick = list => list.length ? [list[draw('pick') % list.length].id] : [];
        if (story.groupMode === 'pool') {
            const remaining = members.filter(m=>!spoken.has(m.id));
            return pick(remaining.length ? remaining : members.filter(m=>members.length === 1 || m.id !== last?.author));
        }
        const active = members.filter(m=>m.id !== last?.author);
        const text = (input || (last && app.continuity.observable(last)) || '').toLowerCase();
        const names = story.members.map(m=>label(story,m).trim().toLowerCase());
        const matches = [];
        // A shared name fragment cannot identify a member. Keep numbered labels intact.
        const terms = new Map(names.map((name,i) => [name,i]));
        for (const [i,name] of names.entries()) {
            if (name.includes('·')) continue;
            for (const word of new Set(name.split(/\s+/))) {
                if (!/^[a-z][a-z0-9_]*$/.test(word) || names.includes(word)) continue;
                terms.set(word,terms.has(word) ? -1 : i);
            }
        }
        for (const [name,i] of terms) {
            if (!name || i < 0) continue;
            const member = story.members[i];
            for (let pos = text.indexOf(name); pos >= 0; pos = text.indexOf(name,pos+name.length)) {
                const end = pos+name.length;
                if (/^[a-z0-9_]/.test(name) && /[a-z0-9_]/.test(text[pos-1] || '')) continue;
                if (/[a-z0-9_]$/.test(name) && /[a-z0-9_]/.test(text[end] || '')) continue;
                matches.push({pos,end,member});
            }
        }
        matches.sort((a,b)=>a.pos-b.pos || b.end-a.end);
        let end = 0;
        const chosen = new Set();
        for (const hit of matches) {
            if (hit.pos < end) continue;
            end = hit.end;
            if (active.includes(hit.member) && (!last || last.audience.includes(hit.member.id))) chosen.add(hit.member.id);
        }
        const chatty = active.filter(m=>m.weight > 0);
        const candidates = chatty.map(m=>({m,order:draw('order:' + m.id)})).sort((a,b)=>a.order-b.order);
        for (const {m} of candidates) {
            if (draw(m.id) % 100 < m.weight) chosen.add(m.id);
        }
        return chosen.size ? [...chosen] : pick(chatty.length ? chatty : active);
    }

    function schedule(story, options = {}) {
        const members = story.members.filter(usable);
        const valid = id => members.some(m => m.id === id);
        if (options.mode === 'impersonate') return {speakers:['narrator']};
        if (options.source || options.speakers) {
            const speakers = options.speakers || [];
            if (speakers.some(id => id !== 'narrator' && !valid(id))) throw new Error('原发言人已退场、静音或需要重新绑定');
            return {speakers,audience:options.audience};
        }
        const whisper = story.whisper;
        const forced = story.nextSpeaker;
        delete story.whisper;
        delete story.nextSpeaker;
        if (whisper === 'aside') return {audience:[],speakers:[]};
        if (whisper) {
            if (!story.members.some(m => m.id === whisper && m.present)) throw new Error('私语对象已离场，请重新选择');
            return {audience:[whisper],speakers:valid(whisper) ? [whisper] : []};
        }
        if (forced === 'narrator') return {speakers:['narrator']};
        if (forced && valid(forced)) return {speakers:[forced]};
        if (story.groupMode === 'round') return {speakers:members.map(m => m.id)};
        if (story.groupMode === 'wait') return {speakers:[]};
        // Derive the draw from the saved turn. Preview, send and retry select the same actor.
        if (story.groupMode === 'natural' || story.groupMode === 'pool') {
            const visible = story.floors.filter(f => {
                const v = app.prompt.selected(f);
                return !f.hidden && !v.private && v.audience.length;
            });
            const seed = [story.id,visible.length,visible.at(-1)?.id || ''].join(':');
            return {speakers:conversational(story,members,options.input,seed)};
        }
        const seed = [story.id,story.floors.length,story.floors.at(-1)?.id || ''].join(':');
        const total = members.reduce((n,m) => n + m.weight,0);
        if (!total) return {speakers:[]};
        let ticket = parseInt(characterMemoHash(seed),36) % total;
        for (const member of members) {
            ticket -= member.weight;
            if (ticket < 0) return {speakers:[member.id]};
        }
        return {speakers:[]};
    }

    const label = app.binding.memberLabel;

    function context(story,who) {
        if (who === 'narrator') {
            const chat = { realName:'旁白',myName:story.members[0].player.name,persona:'记录在场人物可见的环境与动作。',worldBookIds:[] };
            return {chat,card:{},member:null};
        }
        const current = app.prompt.context(story,who);
        if (!usable(current.member)) throw new Error('发言人已离场或静音');
        return current;
    }

    function scene(story,who,options) {
        const actor = story.members.find(m => m.id === who);
        const names = story.members.filter(m => m.present).map(m => label(story,m)).join('、');
        const instruction = options.mode === 'impersonate' ? '为玩家拟稿。' : who === 'narrator'
            ? '本轮由旁白描写在场者可见的情境，人物的发言留给本人。'
            : '本轮只写' + label(story,actor) + '的言行。' + (options.private ? '这是与玩家的私语。' : '');
        const floors = [], history = [];
        for (const f of story.floors) {
            if (f.hidden) continue;
            const v = app.prompt.selected(f);
            if (who === 'narrator' ? v.private || !v.audience.length : !v.audience.includes(who)) continue;
            const author = story.members.find(m => m.id === v.author);
            const name = v.role === 'user' ? actor?.player.name || '玩家' : author ? label(story,author) : '旁白';
            // Another participant's internal monologue and status markup stay with its author.
            const text = v.author === who && actor ? v.text : app.continuity.observable(v);
            if (!text) continue;
            floors.push(f);
            history.push({role:v.role === 'user' ? 'user' : 'assistant',content:name + (v.private ? '（私语）' : '') + '：' + text});
        }
        return {floors,history,groupInstruction:'在场：' + names + '。' + instruction};
    }

    app.group = { schedule, scene, usable, context, label };
    app.setupGroup = ui => {
        const { $, actions, state, button, sheet, field, options, save } = ui;
        const { esc } = app.view;
        const modes = [['draw','按发言欲 · 一人'],['natural','自然发言'],['pool','未发言池'],['round','依次发言'],['wait','等待点名']];
        const check = () => {
            if (state.story.pending || state.busy) throw new Error('请先完成或结束上一轮');
        };

        function turnCount(s) {
            return schedule({...s},{input:$('#composerInput').value.trim()}).speakers.length;
        }
        ui.updateTurnCount = () => {
            const counter = $('#turnCount');
            if (counter && ['natural','pool'].includes(state.story?.groupMode)) counter.textContent = turnCount(state.story);
        };
        ui.members = () => {
            const bar = $('#memberBar');
            const s = state.story;
            const group = s?.members.length > 1;
            bar.classList.toggle('on',group);
            if (!group) { bar.replaceChildren(); return; }
            const people = s.members.map((m,i) => {
                const chat = app.binding.findChat(m);
                const mark = s.whisper === m.id ? '私语' : s.nextSpeaker === m.id ? '点名' :
                    !m.present ? '退场' : m.muted ? '静音' : m.weight;
                return `<button class="member${usable(m) ? '' : ' muted'}${s.nextSpeaker === m.id || s.whisper === m.id ? ' forced' : ''}"
                    data-action="member" data-i="${i}">${ui.avatar(ui.label(chat),chat?.avatar)}
                    <span>${esc(label(s,m))}</span><span class="st">${esc(mark)}</span></button>`;
            });
            const mode = s.nextSpeaker === 'narrator' ? '旁白' : s.whisper === 'aside' ? '仅自己' :
                modes.find(([v]) => v === s.groupMode)?.[1] || '群像';
            bar.innerHTML = `<button class="member" data-action="groupMode">${mode} · <span id="turnCount">${turnCount(s)}</span> 次</button>${people.join('')}`;
        };

        actions.member = el => {
            check();
            const i = Number(el.dataset.i);
            const s = state.story;
            const m = s.members[i];
            const attrs = 'data-i="' + i + '"';
            sheet(label(s,m), field('在场 · 知道公开发生的事',ui.toggle('在场','id="present"',m.present)) +
                field('静音 · 能听见',ui.toggle('静音','id="muted"',m.muted)) +
                field('发言欲',`<span id="weightLabel">${m.weight}</span>
                    <input type="range" min="0" max="100" value="${m.weight}" id="weight" aria-label="发言欲">`) +
                `<div class="btn-row">${usable(m) ? button('nameSpeaker','下轮点名','ghost',attrs) : ''}
                ${m.present ? button('whisper','下轮私语','ghost',attrs) : ''}${button('clearSpeaker','取消指定')}</div>`,
                '保存', () => save(row => {
                    const member = row.members[i];
                    member.present = $('#present').checked;
                    member.muted = $('#muted').checked;
                    member.weight = Number($('#weight').value);
                    if (!usable(member) && row.nextSpeaker === member.id) delete row.nextSpeaker;
                    if (!member.present) {
                        if (row.whisper === member.id) {
                            if ($('#composerInput').value.trim()) throw new Error('请先发送草稿或取消私语，再让该成员退场');
                            delete row.whisper;
                        }
                        if (member.contact === 'together') {
                            member.contact = 'apart';
                            member.contactAt = Date.now();
                        }
                    }
                }));
            $('#weight').oninput = () => { $('#weightLabel').textContent = $('#weight').value; };
        };

        function direct(next, whisper) {
            check();
            ui.closeSheet();
            return save(row => {
                if (next && row.whisper && $('#composerInput').value.trim()) {
                    throw new Error('请先发送草稿或取消私语、仅自己指定，再点名');
                }
                row.nextSpeaker = next;
                row.whisper = whisper;
            });
        }
        actions.nameSpeaker = el => direct(state.story.members[Number(el.dataset.i)].id);
        actions.whisper = el => direct(undefined,state.story.members[Number(el.dataset.i)].id);
        actions.clearSpeaker = () => direct();
        actions.aside = () => direct(undefined,'aside');
        actions.narrator = () => direct('narrator');
        actions.nextTurn = () => {
            check();
            ui.closePlus();
            return ui.generate({mode:'reply'});
        };
        actions.groupMode = () => {
            check();
            const s = state.story;
            const count = s.members.filter(usable).length;
            sheet('群像发言', field('发言顺序',`<select id="groupMode">${options(modes,s.groupMode || 'draw')}</select>`) +
                `<p class="hint">自然发言先看点名，同名请带编号，再按每人的发言欲独立判断，不连续自答。无人响应时随机选一位。未发言池优先选择本轮尚未发言的人。</p>
                <p class="hint">依次发言预计 ${count} 次请求。点名、私语、旁白与仅自己均只生效一轮。</p>` +
                `<div class="btn-row">${button('narrator','下轮旁白') + button('aside','仅自己可见') + button('clearSpeaker','取消指定')}</div>`,
                '保存', () => save(row => {
                    row.groupMode = $('#groupMode').value;
                    delete row.nextSpeaker;
                }));
        };
    };
})();
