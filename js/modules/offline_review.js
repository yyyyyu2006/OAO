// Long-term references are derived from selected, visible versions. A story is their
// sole owner, so removing the story also removes its index and all future references.
(() => {
    'use strict';
    const app = globalThis.OaoOffline;
    const key = s => String(s || '').toLowerCase().replace(/[\p{P}\p{Z}\s*]/gu,'');
    const signature = (story,member,rows) => characterMemoHash(JSON.stringify([
        story.id,member.id,member.archiveId,member.player,rows.map(row => [row.floorId,row.id,row.time,row.text])
    ]));

    function evidence(story,member,ids) {
        const requested = new Set(ids);
        if (!requested.size || requested.size > 32) throw new Error('请选择 1 至 32 条可见原句');
        const rows = app.continuity.storyItems(story,member).filter(r=>requested.has(r.id));
        if (rows.length !== requested.size) throw new Error('来源已隐藏、改选或取消授权，请重新选择');
        return rows;
    }

    function conflict(text,rows) {
        const original = rows.map(row=>row.text).join('\n');
        const premature = /快到了|快到家|还没到|尚未到|在路上|等我到|将要到/;
        const arrived = /已经?到(?:了|家)|已(?:经)?抵达|到家了|顺利到家|平安到家|到啦/;
        const withoutPlans = s => s.replace(/(?:还没|尚未|未|快要?|即将|打算|准备|将要|等我|如果)[^。！？，\n]*/g,'');
        if (premature.test(original) && !arrived.test(withoutPlans(original)) && arrived.test(withoutPlans(text))) {
            return '原句只确认还在途中，请核对到达状态';
        }
        for (const [negative,positive] of [
            [/未和好|没和好|没有和好|没有原谅/,/已经和好|和好了|已经原谅/],
            [/尚未归还|没还|还没还|未还/,/已经归还|已还清|还给了/],
            [/约好|打算|计划|明天|取消|没去/,/已经见面|见到了|见过面|已赴约/]
        ]) {
            if (negative.test(original) && !positive.test(withoutPlans(original)) && positive.test(withoutPlans(text))) {
                return '原句与小结的进展可能相反，请按原句纠正';
            }
        }
        return '';
    }

    function canShare(chat,title,text) {
        const content = title + '\n' + text;
        return app.continuity.safe(content) && characterMemoPrivacyAllowed(chat,content);
    }

    function status(story,member,review,visible) {
        if (review.member !== member.id || review.archive !== member.archiveId) return '其他存档';
        if (review.revoked) return '已撤销';
        if (review.invalidated) return '原句已失效';
        if (!review.approved) return '待审核';
        const chat = app.binding.findChat(member);
        const reason = app.binding.reason(member,chat,false);
        if (reason) return reason;
        if (!canShare(chat,review.title,review.text)) return '当前隐私设置限制引用';
        const entries = visible || app.continuity.storyItems(story,member);
        const ids = new Set(review.sources);
        const rows = entries.filter(r => ids.has(r.id));
        if (!rows.length || rows.length !== ids.size || signature(story,member,rows) !== review.signature ||
            conflict(review.text,rows)) return '原句已失效';
        if (!review.favorite) return '已取消收藏';
        if (!review.allowed) return '仅存档';
        return '';
    }

    function confirm(story,member,info) {
        const chat = app.binding.findChat(member);
        const issue = app.binding.reason(member,chat,false);
        if (issue) throw new Error(issue);
        const rows = evidence(story,member,info.sources);
        const title = info.title?.trim() || '见面记录';
        const text = info.text.trim();
        if (!text || text.length > 300 || title.length > 48) throw new Error('请将标题控制在 48 字、正文控制在 300 字以内');
        if (!canShare(chat,title,text)) {
            throw new Error('请仅保留可分享的原句和进展');
        }
        const contradiction = conflict(text,rows);
        if (contradiction) throw new Error(contradiction);
        const sig = signature(story,member,rows);
        const previous = story.reviews.find(r=>r.id === info.id && r.member === member.id);
        const duplicate = story.reviews.find(r=>!r.revoked && r.signature === sig && r.member === member.id);
        if (duplicate && duplicate !== previous) {
            if (duplicate.text === text) return duplicate;
            throw new Error('这些原句已有小结，请在原记录上纠错');
        }
        const row = {
            id:previous?.id || app.store.id(), member:member.id, archive:member.archiveId, signature:sig,
            sources:rows.map(r=>r.id), time:rows.at(-1).time, updatedAt:Date.now(), title, text,
            phase:['open','done','past'].includes(info.phase) ? info.phase : 'past',
            favorite:true, allowed:info.allowed !== false, approved:true
        };
        if (previous) story.reviews[story.reviews.indexOf(previous)] = row;
        else story.reviews.push(row);
        return row;
    }

    function relevant(query,text) {
        const topic = Array.from(key(query).slice(-120));
        const content = key(text);
        return topic.some((ch,i) => i && content.includes(topic[i-1] + ch));
    }

    function supplement(story,member,recent,query,visible,occupied='') {
        if (!story.reviews.length) return recent;
        const rows = visible || app.continuity.storyItems(story,member);
        const valid = story.reviews.filter(r=>!status(story,member,r,rows)).sort((a,b)=>a.time-b.time);
        const covered = new Set(recent.map(item=>item.id));
        const included = [];
        const historical = /当时|曾经|那天|那次|以前|上次|过去|后来|还记得/.test(query);
        const known = key(occupied);
        for (const r of valid.slice().reverse()) {
            if (r.sources.some(id=>covered.has(id))) continue;
            const refs = rows.filter(row=>r.sources.includes(row.id));
            const title = key(r.title);
            const settled = r.phase === 'open' && valid.some(other => other.time >= r.time && other.phase === 'done' && key(other.title) === title);
            if (settled && !historical) continue;
            const hit = relevant(query,r.title + ' ' + r.text) || query && key(query).includes(title);
            if (!hit && !(r.phase === 'open' && !settled && !query)) continue;
            if (known.includes(key(r.text)) || refs.every(ref=>known.includes(key(ref.text)))) continue;
            const source = refs.at(-1);
            const phase = r.phase === 'done' ? '已确认结果' : r.phase === 'open' ? '当时的约定' : '当时';
            const when = new Date(r.time).toLocaleDateString('zh-CN');
            included.unshift({...source,id:r.id,reviewId:r.id,sourceIds:r.sources,text:r.text,
                line:when + ' ' + phase + ' · ' + r.title + '：' + r.text});
            for (const id of r.sources) covered.add(id);
            if (included.length >= 3) break;
        }
        return [...included,...recent];
    }

    function invalidate(story) {
        if (!story.reviews?.length) return;
        for (const member of story.members) {
            const rows = app.continuity.storyItems(story,member);
            for (const r of story.reviews.filter(r=>r.member===member.id && !r.revoked)) {
                const selected = rows.filter(row=>r.sources.includes(row.id));
                if (signature(story,member,selected) !== r.signature) r.invalidated = true;
            }
        }
    }

    async function checkSummarySource(story,member) {
        const [saved, owner] = await Promise.all([app.store.load(story.id), app.binding.savedChat(member)]);
        if (!saved || saved.stamp !== story.stamp) throw new Error('档案已更新，请重新核对原句');
        const chat = app.binding.findChat(member);
        const issue = app.binding.reason(member,chat,false);
        if (issue) throw new Error(issue);
        if (app.binding.privacyOutdated(chat, owner)) throw new Error('隐私设置已更新，请刷新后重试');
        return chat;
    }

    async function summarize(story,member,ids,signal) {
        const chat = await checkSummarySource(story,member);
        const rows = evidence(story,member,ids);
        const connection = app.request.config(chat,story.settings);
        const messages = [
            {role:'system',content:'按时间整理这段见面的可见原句，保留人物、物件去向、否定与约定的进展。只写原句能确认的事实，限 180 字。'},
            {role:'user',content:rows.map(row=>row.line).join('\n')}
        ];
        const budget = story.settings.context || app.preset.active(story)?.context || 16000;
        if (app.prompt.estimate(JSON.stringify(messages)) + 500 > budget) throw new Error('超过本次摘要预算，请减少所选楼层');
        const packet = app.request.prepare(connection,{messages,params:{maxTokens:500,temperature:0.2}});
        const result = await app.request.send(connection,packet,{signal});
        await checkSummarySource(story,member);
        return result.text;
    }

    app.review = { confirm, status, supplement, conflict, evidence, summarize, invalidate };
})();
