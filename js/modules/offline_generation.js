(() => {
    'use strict';
    const app = globalThis.OaoOffline;

    function begin(story, input, options = {}) {
        const { prompt, store } = app;
        if (options.retry) {
            if (!story.pending) throw new Error('没有待重试的请求');
            story.pending.id = store.id();
            story.pending.prefix = options.resume ? story.pending.fragment || '' : '';
            delete story.pending.error;
            return;
        }
        const mode = options.mode || 'reply';
        if (mode === 'reply' && !input && story.whisper && story.draft.trim() && !options.source && !options.speakers) {
            throw new Error('请先发送草稿或取消私语、仅自己指定，再让下一位发言');
        }
        if (story.members.length > 1) options = { ...options, ...app.group.schedule(story,{...options,input}) };
        const speakers = options.speakers || [story.members[0].id];
        if (options.source) {
            const floor = story.floors.findLast(f => !f.hidden);
            if (floor?.id !== options.source || prompt.selected(floor).role === 'user') throw new Error('请从需要接续的楼层另开分支');
        }
        const ids = speakers.filter(id => id !== 'narrator');
        for (const id of ids) prompt.context(story, id);
        if (input) {
            const player = prompt.version(story, 'user', input);
            if (options.audience) {
                player.audience = [...options.audience];
                player.private = true;
            }
            story.floors.push(prompt.floor(player));
            story.draft = '';
        }
        if (!speakers.length) {
            delete story.pending;
            return;
        }
        story.pending = { id: store.id(), mode, speakers, index: 0, source: options.source || '', audience:options.audience };
    }

    // A swipe replaces the old floor. Exclude it before evaluating any derived
    // context, including reviews, world book triggers and phone acknowledgements.
    function turnView(story) {
        const job = story.pending;
        if (!job.source) return story;
        const source = story.floors.find(f => f.id === job.source);
        if (!source || source.hidden) throw new Error('原楼层已变更');
        const view = { ...story, timeAnchor: app.prompt.selected(source).anchor || '' };
        if (job.mode === 'regen' || job.mode === 'swipe') view.floors = story.floors.filter(f => f !== source);
        return view;
    }

    function build(story, savedChat, resolveRules = false, sample) {
        const job = story.pending;
        const who = job.speakers[job.index];
        const { chat, member } = story.members.length > 1 ? app.group.context(story,who) : app.prompt.context(story,who);
        const connection = app.request.config(chat, story.settings);
        const view = turnView(story);
        if (savedChat && (member.linked || story.reviews.length) && app.binding.privacyOutdated(chat, savedChat)) {
            throw new Error('隐私设置已更新，请刷新后重试');
        }
        const input = app.prompt.input(view, who, {
            mode:job.mode, narrator:who === 'narrator', prefix:job.prefix, private:!!job.audience
        });
        function prepare(changes = []) {
            const plan = app.trials?.active(story) ? app.trials.compile(input,sample || app.trials.scope(true)) : app.preset.compile(input);
            plan.changes = changes;
            if (savedChat && plan.recent && app.continuity.fromPhone(view,member,savedChat).text !== plan.recent.text) {
                throw new Error('私聊或前情来源已变化，请刷新后重试');
            }
            return { plan, connection, who, packet:app.request.prepare(connection,plan) };
        }
        if (story.settings.tavern && story.settings.promptRegex) {
            if (!resolveRules || !app.regex?.transform) throw new Error('请等待请求正则处理完成');
            return app.regex.transform(input).then(prepare);
        }
        return prepare();
    }

    async function prepareCurrent(story, member, sample) {
        // The in-memory chat may still contain a message withdrawn in another
        // tab. Check the saved private archive both before sending and on return.
        const [persisted, saved] = await Promise.all([
            app.store.load(story.id),
            member ? app.binding.savedChat(member) : null
        ]);
        if (persisted?.stamp !== story.stamp) throw new Error('剧情已更新');
        const prepared = await build(story, saved, true, sample);
        // A rule can run in a worker while another tab edits the archive.
        if (story.settings.tavern && story.settings.promptRegex) {
            const [latest, current] = await Promise.all([app.store.load(story.id),member && app.binding.savedChat(member)]);
            if (latest?.stamp !== story.stamp) throw new Error('剧情已更新');
            if (member && (app.binding.reason(member,current,false) ||
                (member.linked || story.reviews.length) && app.binding.privacyOutdated(saved,current))) {
                throw new Error('角色或隐私设置已变化，请重新确认');
            }
        }
        return prepared;
    }

    function finish(story, prepared, result) {
        const { prompt } = app;
        const job = story.pending;
        const who = prepared.who;
        const role = who === 'narrator' ? 'narrator' : 'assistant';
        const next = prompt.version(story, role, (job.prefix || '') + result.text, who, {
            reasoning: result.reasoning, usage: result.usage, model: prepared.connection.model, source:job.mode
        });
        if (story.settings.keepTrace) {
            const {trigger,cost,budget,params,breakdown,books,trace} = prepared.plan;
            next.requestSummary = {provider:prepared.connection.provider,trigger,cost,budget,reserve:params.maxTokens,breakdown,
                hits:books.filter(b => !b.reason).length,
                skipped:trace.filter(row => row.reason?.includes('预算')).length,
                filtered:trace.filter(row => row.reason === '本次类型不匹配').length,
                replacements:prepared.plan.changes?.length || 0};
        }
        if (job.audience) {
            next.audience = [...job.audience];
            next.private = true;
        }
        if (job.mode === 'impersonate') {
            story.beforeImpersonate = story.draft;
            story.draft = next.text;
        }
        else if (job.source) {
            const floor = story.floors.find(f => f.id === job.source);
            if (!floor || floor.hidden) throw new Error('原楼层已变更');
            const current = prompt.selected(floor);
            next.audience = [...current.audience];
            next.private = !!current.private;
            next.from = current.id;
            next.eventAt = current.eventAt ?? current.time;
            next.anchor = current.anchor || '';
            if (job.mode === 'continue') next.text = current.text + next.text;
            floor.versions.push(next);
            floor.selected = floor.versions.length - 1;
        } else story.floors.push(prompt.floor(next));
        job.index++;
        delete job.prefix;
        delete job.fragment;
        delete job.error;
        if (job.index === job.speakers.length) delete story.pending;
    }

    async function run(source, { signal, onText, onSaved, onNotice }) {
        let story = source;
        while (story.pending) {
            let fragment = story.pending.fragment || '';
            let prepared;
            let ticket;
            let status = 'failed';
            try {
                const speaker = story.pending.speakers[story.pending.index];
                const member = story.members.find(m => m.id === speaker);
                const reason = await app.continuity?.checkBridge(member, signal);
                if (reason) throw new Error(reason);
                const sample = app.trials?.active(story) ? app.trials.scope() : null;
                prepared = await prepareCurrent(story,member,sample);
                if (prepared.plan.macroWarning) onNotice?.(prepared.plan.macroWarning);
                if (signal?.aborted) throw new Error('已停止生成');
                const result = await app.request.send(prepared.connection, prepared.packet, {
                    signal,
                    onSend() {
                        const recorder = globalThis.UvURequestDiagnostics;
                        if (!member?.linked || !recorder?.isEnabled()) return;
                        const { plan, packet } = prepared;
                        const offline = { storyId: story.id, fragment: plan.recent?.text, rows: [], reason: plan.recentReason };
                        ticket = recorder.begin(app.binding.findChat(member), 'offline', packet.requestBody, { offline });
                    },
                    onText(text) { fragment = (story.pending.prefix || '') + text; onText?.(fragment, story); }
                });
                if (signal?.aborted) throw new Error('已停止生成');
                const occupied = await app.continuity?.checkBridge(member, signal);
                if (occupied) throw new Error(occupied);
                const fresh = await prepareCurrent(story,member,sample);
                if (signal?.aborted) throw new Error('已停止生成');
                if (JSON.stringify(fresh.packet.requestBody) !== JSON.stringify(prepared.packet.requestBody) ||
                    JSON.stringify(fresh.connection) !== JSON.stringify(prepared.connection)) {
                    throw new Error('角色、来源或连接已变化，请确认后重试');
                }
                const next = structuredClone(story);
                finish(next, prepared, result);
                story = await app.store.save(next);
                status = 'completed';
            } catch (error) {
                const failed = structuredClone(story);
                failed.pending.fragment = fragment;
                failed.pending.error = error.message;
                failed.pending.model = prepared?.connection.model || '';
                try {
                    story = await app.store.save(failed);
                } catch (writeError) {
                    writeError.recovery = { storyId: story.id, text: fragment, error: error.message };
                    throw writeError;
                }
                onSaved?.(story);
                return story;
            } finally {
                if (ticket) {
                    try { globalThis.UvURequestDiagnostics?.finish(ticket, signal?.aborted ? 'cancelled' : status); }
                    catch { /* Reporting must not change a saved turn. */ }
                }
            }
            onSaved?.(story);
        }
        return story;
    }

    app.generation = { begin, build, preview:story => build(story,null,true), run };
})();
