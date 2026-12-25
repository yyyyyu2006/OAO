(function (root) {
    'use strict';
    const C = () => root.UvUCalendar;
    const B = () => root.UvULifeBus;
    const L = () => root.UvULife;
    // All projections are local and run only when their destination is opened.
    function createPlugin(name, eventTypes) {
        const subscriptions = new Set();
        function dispose() {
            for (const stop of subscriptions) stop();
            subscriptions.clear();
        }
        return Object.freeze({
            name,
            eventTypes: Object.freeze(eventTypes),
            subscribe(owner, signal, listener = () => {}) {
                if (signal?.aborted) return () => {};
                const stop = B().watch(owner, listener, { types: eventTypes });
                subscriptions.add(stop);
                const unsubscribe = () => {
                    stop();
                    subscriptions.delete(stop);
                    signal?.removeEventListener('abort', unsubscribe);
                };
                signal?.addEventListener('abort', unsubscribe, { once: true });
                return unsubscribe;
            },
            dispose
        });
    }
    const plugins = Object.freeze({
        shop: createPlugin('shop', ['shop.order.placed', 'shop.delivery.updated', 'shop.wishlist.checked']),
        wallet: createPlugin('wallet', ['wallet.transaction.completed']),
        music: createPlugin('music', ['music.playback.started', 'music.playback.ended', 'music.together.started', 'music.together.completed']),
        pet: createPlugin('pet', ['battery.state.changed', 'pet.interaction.created']),
        call: createPlugin('call', ['call.scheduled', 'call.completed']),
        games: createPlugin('games', ['game.session.completed', 'game.gesture.sent', 'airdrop.accepted']),
        reader: createPlugin('reader', ['reading.highlight.saved']),
        couple: createPlugin('couple', ['couple.interaction.created', 'couple.tree.grown'])
    });
    async function orders(chat) {
        if (!(await B().settings()).internal) return [];
        const owner = C().owner(chat), events = await B().read(owner, { types: plugins.shop.eventTypes, limit: 500 });
        const result = new Map();
        for (const event of events) {
            const id = event.payload.orderId;
            if (!id) continue;
            const previous = result.get(id) || { orderId: id };
            result.set(id, { ...previous, ...event.payload, eventId: event.eventId });
        }
        return [...result.values()].slice(-30);
    }
    async function receive(chat, order) {
        if (C().resolve(C().owner(chat)) !== chat) throw new Error('角色或存档已变化');
        await B().publish({ owner: C().owner(chat), type: 'shop.delivery.updated', source: { app: 'shop', recordId: order.orderId },
            dedupeKey: `received:${order.orderId}`, payload: { orderId: order.orderId, itemLabel: order.itemLabel || '', status: 'received' } });
    }
    async function finishCall(chat, eventId, rev) {
        const owner = C().owner(chat), event = C().state().events.find(item => item.id === eventId && item.owner === owner);
        if (!event || event.rev !== rev || event.status !== 'planned') throw new Error('预约已变化');
        const day = C().today(C().timezone(chat)), calls = await B().read(owner, { types: ['call.completed'], limit: 100 });
        if (event.start !== day || !calls.some(call => {
            const parts = new Intl.DateTimeFormat('en', { timeZone: C().timezone(chat), year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(call.occurredAt));
            const part = name => parts.find(item => item.type === name)?.value;
            const date = ['year', 'month', 'day'].map(part).join('-');
            const at = Number(part('hour')) * 60 + Number(part('minute')), planned = event.time ? Number(event.time.slice(0, 2)) * 60 + Number(event.time.slice(3)) : at;
            return date === event.start && Math.abs(at - planned) <= 180;
        })) throw new Error('今天还没有已保存的通话记录');
        await C().saveEvent({ ...event, status: 'done' }, rev);
    }
    function suggestions(chat) {
        const mood = C().dailySnapshot(C().owner(chat), C().today(C().timezone(chat))).moods.at(-1)?.mood || '';
        const words = /sad|anxious|angry|tired/.test(mood) ? /轻|慢|静|雨|夜|calm|sleep|piano/i : /晴|爱|春|快乐|happy|love|sun/i;
        const library = root.UvUMusic?.library();
        const tracks = [...(library?.favorites || []), ...(library?.recent || [])];
        const unique = [...new Map(tracks.map(track => [root.UvUMusic.key(track), track])).values()];
        return unique.map((track, index) => ({ track, index, score: words.test(track.title) ? 1 : 0 }))
            .sort((a, b) => b.score - a.score || a.index - b.index).slice(0, 10).map(item => item.track);
    }
    async function shareMusic(chat, createDialog) {
        const track = root.UvUMusic?.player.snapshot().track;
        if (!track) throw new Error('请先播放一首歌');
        const view = root.UvULifeUI.dialog('听后动态', null, createDialog), n = root.UvULifeUI.element;
        const lyric = n('textarea'); lyric.maxLength = 200; lyric.rows = 3; lyric.setAttribute('aria-label', '想分享的歌词');
        view.body.append(n('p', `正在听《${track.title}》`), n('label', '想分享的歌词（选填）'), lyric,
            root.UvULifeUI.button('编辑朋友圈草稿', async () => {
                await root.UvULifeSocialUI.compose(chat, `听了《${track.title}》${lyric.value.trim() ? `\n${lyric.value.trim()}` : ''}`, createDialog);
            }, 'panel-primary'));
    }
    root.UvULifePlugins = { plugins, orders, receive, finishCall, suggestions, shareMusic };
})(window);
