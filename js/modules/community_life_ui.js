(function (root) {
    'use strict';
    const mounts = new WeakMap();
    const U = () => root.UvULifeUI;
    const S = () => root.UvUCommunity;
    const M = () => root.UvUMoments;
    const n = (...args) => U().element(...args);
    const b = (...args) => U().button(...args);
    function alias(post, ref) {
        if (post.mode !== 'anonymous') return ref.kind === 'user' ? '我' : ref.kind === 'character' ? '角色' : '圈友';
        const seed = `${post.id}:${M().refKey(ref)}`;
        let hash = 0; for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
        return `匿名${String(hash % 10000).padStart(4, '0')}`;
    }
    function input(parent, label, type = 'text') {
        const row = n('label', label), field = n(type === 'textarea' ? 'textarea' : 'input');
        if (type !== 'textarea') field.type = type;
        field.setAttribute('aria-label', label); row.append(field); parent.append(row); return field;
    }
    async function compose(chat, options = {}) {
        const owner = root.UvUCalendar.owner(chat), day = root.UvUCalendar.today(root.UvUCalendar.timezone(chat));
        const controller = new AbortController();
        const state = await root.UvULife.collect(chat, day), view = U().dialog('社区草稿', () => controller.abort());
        const modeRow = n('label', '发布到'), mode = n('select'); mode.setAttribute('aria-label', '发布到');
        mode.append(new Option('匿名树洞', 'anonymous'), new Option('同人墙', 'fandom')); mode.value = options.mode || 'anonymous'; modeRow.append(mode); view.body.append(modeRow);
        const circle = input(view.body, '圈子或作品'), authorLabel = n('label', '发帖身份'), author = n('select');
        author.setAttribute('aria-label', '发帖身份');
        const availableActors = S().actors(chat, (await S().read(chat)).participants).filter(actor => actor.enabled);
        availableActors.forEach(actor => author.append(new Option(actor.name, JSON.stringify(actor.ref)))); authorLabel.append(author); view.body.append(authorLabel);
        const audienceCard = n('section', undefined, 'panel-card'), readers = [];
        audienceCard.append(n('h3', '可见参与角色', 'panel-section-title'));
        for (const actor of availableActors.filter(item => item.ref.kind !== 'user')) {
            const row = n('label', undefined, 'panel-switch-row'), check = n('input', undefined, 'panel-switch'); check.type = 'checkbox'; check.checked = true;
            row.append(n('span', actor.name), check); audienceCard.append(row); readers.push({ actor, check });
        }
        if (!readers.length) audienceCard.append(n('p', '当前没有已启用的社区参与角色'));
        view.body.append(audienceCard);
        const content = input(view.body, '正文', 'textarea'); content.rows = 6; content.maxLength = 4000; content.value = options.content || '';
        const ids = options.sourceEventIds || [], choices = [];
        const sources = n('details', undefined, 'panel-disclosure'); sources.append(n('summary', '选择草稿可用记录'));
        for (const observation of (state?.observations || []).filter(item => !/wallet\.|couple\.|environment.location/.test(item.type)).slice(-20)) {
            const row = n('label', undefined, 'panel-switch-row'), check = n('input', undefined, 'panel-switch'); check.type = 'checkbox'; check.checked = ids.includes(observation.eventId);
            row.append(n('span', observation.text), check); sources.append(row); choices.push({ observation, check });
        }
        view.body.append(sources);
        const invite = n('details', undefined, 'panel-disclosure'); invite.append(n('summary', '附带邀约'));
        const date = input(invite, '邀约日期', 'date'), time = input(invite, '邀约时间', 'time'); view.body.append(invite);
        const status = n('p', '', 'panel-operation-status'); status.setAttribute('aria-live', 'polite');
        let generatedContent = '';
        const adopt = b('采用生成草稿', () => {
            if (!generatedContent) return;
            content.value = generatedContent;
            generatedContent = '';
            adopt.hidden = true;
            status.textContent = '已采用生成草稿，请继续审阅后发布';
        }, 'panel-secondary');
        adopt.hidden = true;
        view.body.append(status, adopt);
        view.body.append(b('生成草稿', async () => {
            const before = content.value;
            status.textContent = '正在生成…';
            try {
                const draft = await S().draft(chat, { mode: mode.value, circle: circle.value, eventIds: choices.filter(item => item.check.checked).map(item => item.observation.eventId) }, controller.signal);
                if (!view.panel.isConnected || root.UvUCalendar.resolve(owner) !== chat) return;
                if (content.value === before) {
                    content.value = draft.content;
                    generatedContent = '';
                    adopt.hidden = true;
                    status.textContent = '草稿已生成，请审阅后发布';
                } else {
                    generatedContent = draft.content;
                    adopt.hidden = false;
                    status.textContent = '已保留你的手写内容，可选择采用生成草稿';
                }
            } catch (error) { if (view.panel.isConnected) status.textContent = error.message; }
        }), b('确认发布', async () => {
            if (!view.panel.isConnected || root.UvUCalendar.resolve(owner) !== chat) throw new Error('角色或存档已变化');
            await S().publish(chat, { content: content.value, mode: mode.value, circle: circle.value, actorRef: JSON.parse(author.value),
                audience: readers.filter(item => item.check.checked).map(item => item.actor.ref),
                sourceEventIds: choices.filter(item => item.check.checked).map(item => item.observation.eventId), invitation: date.value ? { date: date.value, time: time.value, title: content.value } : null });
            view.dismiss(); options.refresh?.();
        }, 'panel-primary'));
    }
    async function detail(chat, postId, refresh) {
        const state = await S().read(chat), post = state.posts.find(item => item.id === postId);
        if (!post) throw new Error('帖子已删除');
        const controller = new AbortController(), view = U().dialog(post.mode === 'anonymous' ? '匿名树洞' : '同人墙', () => controller.abort());
        view.body.append(n('strong', alias(post, post.actorRef)), n('p', post.content));
        for (const comment of post.comments) view.body.append(n('p', `${alias(post, comment.authorRef)}　${comment.content}`));
        const reply = input(view.body, '评论', 'textarea'); reply.maxLength = 1000; reply.rows = 3;
        const rerender = async () => { view.dismiss(); await detail(chat, post.id, refresh); refresh(); };
        view.body.append(b('发表评论', async () => { await S().comment(chat, post.id, reply.value, post.revision); await rerender(); }, 'panel-primary'),
            b('让角色围观', async () => { await S().react(chat, post.id, controller.signal); if (view.panel.isConnected) await rerender(); }));
        if (post.invitation) {
            view.body.append(n('p', `${post.invitation.date} ${post.invitation.time}　${post.invitation.title}`));
            if (!post.invited) view.body.append(b('确认加入日历', async () => { await S().acceptInvitation(chat, post.id, post.revision); await rerender(); }));
            else view.body.append(n('p', '已加入日历'));
        }
        view.body.append(b('转朋友圈草稿', async () => { await root.UvULifeSocialUI.compose(chat, post.content); }),
            b('删除帖子', async () => { if (!confirm('删除这条帖子？')) return; await S().remove(chat, post.id, post.revision); controller.abort(); view.dismiss(); refresh(); }, 'panel-danger'));
    }
    async function participants(chat, refresh) {
        const state = await S().read(chat), view = U().dialog('社区参与角色'), choices = [];
        view.body.append(n('p', '勾选允许在此社区互动的其他角色。参与者只读取帖子、评论和自身人设。'));
        for (const candidate of db.characters.filter(item => item !== chat)) {
            const owner = root.UvUCalendar.owner(candidate), label = n('label', undefined, 'panel-switch-row'), check = n('input', undefined, 'panel-switch');
            check.type = 'checkbox'; check.checked = state.participants?.some(item => item.owner === owner);
            label.append(n('span', candidate.remarkName || candidate.realName || '角色'), check); view.body.append(label); choices.push({ owner, check });
        }
        view.body.append(b('保存', async () => { await S().saveParticipants(chat, choices.filter(item => item.check.checked).map(item => item.owner)); view.dismiss(); refresh(); }, 'panel-primary'));
    }
    async function mount(container) {
        mounts.get(container)?.();
        const main = container.querySelector('main'); if (!main) return;
        main.replaceChildren(); main.removeAttribute('style'); main.classList.remove('community-unavailable'); main.classList.add('uvu-panel-layout', 'life-community');
        const selector = n('select'); selector.setAttribute('aria-label', '社区所属角色');
        const chats = db.characters || [];
        for (const chat of chats) selector.append(new Option(chat.remarkName || chat.realName || chat.name || '角色', String(chat.id)));
        if (chats.some(chat => chat.id === currentChatId)) selector.value = String(currentChatId);
        const top = n('div', undefined, 'life-actions'), feed = n('div'), segment = n('div', undefined, 'panel-segment');
        const chat = () => chats.find(item => String(item.id) === selector.value);
        let mode = 'anonymous', version = 0, disposed = false;
        async function paint() {
            if (disposed) return;
            const ticket = ++version, selected = chat(); feed.replaceChildren();
            if (!selected) { feed.append(n('p', '先创建一个角色，再来逛社区')); return; }
            try {
                const state = await S().read(selected); if (ticket !== version || !container.isConnected) return;
                for (const post of state.posts.filter(item => item.mode === mode).slice().reverse()) {
                    const card = n('article', undefined, 'panel-card');
                    card.append(n('strong', alias(post, post.actorRef)), n('p', post.content), b(`评论 ${post.comments.length}`, () => detail(selected, post.id, paint))); feed.append(card);
                }
                if (!feed.children.length) feed.append(n('p', '还没有帖子'));
            } catch (error) {
                if (!disposed && ticket === version) feed.append(n('p', error.message));
            }
        }
        for (const [value, label] of [['anonymous', '匿名树洞'], ['fandom', '同人墙']]) segment.append(b(label, async () => { mode = value; segment.querySelectorAll('button').forEach(node => node.setAttribute('aria-pressed', String(node.textContent === label))); await paint(); }));
        segment.firstElementChild.setAttribute('aria-pressed', 'true');
        segment.lastElementChild.setAttribute('aria-pressed', 'false');
        top.append(selector, b('设置', () => U().settings()), b('参与角色', () => chat() && participants(chat(), paint)), b('发帖', () => chat() ? compose(chat(), { mode, refresh: paint }) : null));
        main.append(top, segment, feed); selector.onchange = paint;
        const unsubscribe = root.UvULifeBus.subscribe('settings', () => { if (container.isConnected) paint(); });
        const cleanup = () => {
            disposed = true;
            version++;
            unsubscribe();
            observer.disconnect();
            mounts.delete(container);
        };
        const observer = new MutationObserver(() => { if (!container.isConnected) cleanup(); });
        mounts.set(container, cleanup);
        observer.observe(document.body, { childList: true, subtree: true });
        const publish = container.querySelector('header .action-btn'); if (publish) publish.onclick = () => chat() && compose(chat(), { mode, refresh: paint });
        await paint();
    }
    root.UvUCommunityUI = { mount, compose, detail, alias };
})(window);
