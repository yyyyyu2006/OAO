(() => {
    const readyCallbacks = new EventTarget();
    const guardedEvents = ['click', 'keydown', 'contextmenu'];
    let pending = true;
    const recovery = document.getElementById('uvu-startup-recovery');
    const recover = error => {
        console.error('启动资源加载失败:', error);
        recovery.hidden = false;
    };
    recovery.querySelector('a').href += location.search + location.hash;
    window.UvUStartupLoader = {
        onReady(callback, options) {
            readyCallbacks.addEventListener('ready', callback, options);
        },
        pending() { return pending; },
        async start() {
            if (!recovery.hidden) return;
            if (typeof startOao !== 'function') {
                recover(new Error('缺少启动脚本'));
                return;
            }
            const ready = new Promise(resolve => {
                document.addEventListener('DOMContentLoaded', resolve, { once: true });
            }).then(loadRemaining);
            ready.catch(recover);
            for (const eventName of guardedEvents) {
                document.addEventListener(eventName, guard, true);
            }
            try {
                await startOao({ ready });
                for (const eventName of guardedEvents) {
                    document.removeEventListener(eventName, guard, true);
                }
            } catch (error) {
                if (recovery.hidden) recover(error);
            }
        }
    };
    window.addEventListener('error', event => {
        if (event.target?.hasAttribute?.('data-uvu-core')) recover(event.target.src || event.target.href);
    }, true);

    function guard(event) {
        const target = event.target;
        if (event.type === 'keydown' && !['Enter', ' '].includes(event.key)) return;
        if (!target.closest || target.closest('#uvu-startup-recovery')) return;
        const listEntry = target.closest('#chat-list-screen.active #chat-list-container .chat-item');
        const nav = target.closest(
            '#home-screen.active [data-target="chat-list-screen"], ' +
            '#chat-list-screen.active .back-btn[data-target="home-screen"], ' +
            '#chat-room-screen.active .back-btn[data-target="chat-list-screen"]'
        );
        if (nav || listEntry) {
            if (event.type !== 'click') return;
            event.preventDefault();
            event.stopImmediatePropagation();
            if (nav) switchScreen(nav.dataset.target);
            else if (chatRoomScreen) openChatRoom(listEntry.dataset.id, listEntry.dataset.type, { preview: true });
            return;
        }
        if (target.closest('button, a, input, select, textarea, [role="button"], [contenteditable], .chat-item, .home-grid-layout')) {
            event.preventDefault();
            event.stopImmediatePropagation();
            if (event.type === 'click') showToast('功能正在加载，请稍后重试');
        }
    }

    async function loadRemaining() {
        const resources = [...document.querySelectorAll('template[data-uvu-startup-resource]')];
        await Promise.all(resources.map(template => new Promise((resolve, reject) => {
            const source = template.content.firstElementChild;
            let resource;
            if (source.localName === 'script') {
                resource = document.createElement('script');
                resource.async = false;
                resource.src = source.getAttribute('src');
                resource.fetchPriority = 'low';
            } else {
                resource = source.cloneNode(true);
            }
            resource.addEventListener('load', resolve, { once: true });
            resource.addEventListener('error', () => reject(new Error(source.src || source.href)), { once: true });
            template.replaceWith(resource);
        })));
        pending = false;
        readyCallbacks.dispatchEvent(new Event('ready'));
    }
})();
