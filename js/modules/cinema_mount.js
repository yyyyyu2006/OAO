(() => {
    'use strict';
    globalThis.UvUCinemaBackup = () => import(new URL('js/modules/cinema/storage.js', document.baseURI).href);
    let mountedShelf;

    function mount() {
        const shelf = document.getElementById('reader-bookshelf-screen');
        if (!shelf || mountedShelf === shelf) return;
        mountedShelf = shelf;
        const scriptUrl = new URL('js/modules/cinema/ui.js?v=20261212-cinema-auto-vision', document.baseURI).href;
        let tabs, host, app, pending = false, generation = 0;
        function select(cinema) {
            shelf.dataset.cinemaShell = cinema ? 'cinema' : 'bookshelf';
            host.hidden = !cinema;
            for (const button of tabs.querySelectorAll('button')) {
                const selected = (button.dataset.tab === 'cinema') === cinema;
                button.setAttribute('aria-pressed', String(selected));
            }
        }
        function reset() {
            generation++;
            app?.close();
            app = null;
            host.replaceChildren();
            if (host.shadowRoot) host.shadowRoot.replaceChildren();
            tabs.hidden = false;
            select(false);
        }
        function initialize() {
            const style = document.createElement('link');
            style.rel = 'stylesheet';
            style.href = new URL('css/modules/cinema_shell.css?v=20261212-cinema-tabs', document.baseURI);
            document.head.append(style);
            host = document.createElement('div');
            host.id = 'uvu-cinema-root';
            host.attachShadow({ mode: 'open' });
            tabs = document.createElement('nav');
            tabs.className = 'uvu-cinema-tabs';
            tabs.setAttribute('aria-label', '切换阅读与观影');
            // Lucide BookOpen and Clapperboard, ISC license; see cinema/view.html.
            tabs.innerHTML = '<button type="button" data-tab="bookshelf"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 7v14M3 18V5a1 1 0 0 1 1-1h4a4 4 0 0 1 4 4 4 4 0 0 1 4-4h4a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-4a4 4 0 0 0-4 3 4 4 0 0 0-4-3H4a1 1 0 0 1-1-1Z"/></svg>书架</button>' +
                '<button type="button" data-tab="cinema"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11h16a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-8l-1-4a1 1 0 0 1 .8-1.2l15.3-3.7a1 1 0 0 1 1.2.7l1 4L3 12m4-6 3 4m3-6 3 4"/></svg>影院</button>';
            shelf.append(host, tabs);
            select(false);
            tabs.addEventListener('click', async event => {
                const button = event.target.closest('button');
                if (!button) return;
                if (button.dataset.tab === 'bookshelf') { reset(); return; }
                if (pending || app || !shelf.classList.contains('active')) return;
                const current = ++generation;
                const live = () => current === generation && shelf.classList.contains('active');
                pending = true;
                button.setAttribute('aria-busy', 'true');
                try {
                    const { createCinema } = await import(scriptUrl);
                    if (!live()) return;
                    const instance = await createCinema(host.shadowRoot, {
                        isActive: live,
                        setRoom: room => { tabs.hidden = room; },
                        goHome: () => switchScreen('home-screen')
                    });
                    if (!live()) { instance?.close(); return; }
                    app = instance;
                    select(true);
                } catch {
                    if (live()) {
                        reset();
                        showToast('影院暂时无法载入，请检查网络或本机存储后重试');
                    }
                } finally {
                    pending = false;
                    button.removeAttribute('aria-busy');
                }
            });
        }
        function refresh() {
            if (shelf.classList.contains('active')) {
                if (!tabs) initialize();
            } else if (tabs && (app || pending)) reset();
        }
        new MutationObserver(refresh).observe(shelf, { attributes: true, attributeFilter: ['class'] });
        refresh();
    }
    globalThis.UvUMountCinemaShelf = mount;
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
    else mount();
})();
