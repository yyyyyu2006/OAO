// Keep src intact: settings read it back on save. Custom home images still
// use the normal retry UI. Never substitute a stock photo for user content.
(function installDefaultImages() {
    'use strict';
    if (typeof defaultIcons === 'undefined' || typeof peekScreenApps === 'undefined') return;
    const host = 'https://i.postimg.cc/';
    const avatar = 'assets/home/default-avatar.jpg', friend = 'assets/home/default-friend.jpg';
    const photo = 'assets/home/default-photo.jpg';
    const files = new Map([
        ['GtbTnxhP/o-o-1.jpg', avatar], ['Y96LPskq/o-o-2.jpg', friend],
        ['mD83gR29/avatar-1.jpg', avatar], ['fTLCngk1/image.jpg', friend],
        ['SNwL1XwR/chan-11.png', friend], ['1tH6ds9g/1752301200490.jpg', photo],
        ['XvFDdTKY/Smart-Select-20251013-023208.jpg', photo], ['W4Z9R9x4/ins-1.jpg', photo],
        ['1zsGZ85M/Camera_1040g3k831o3b7f1bkq105oaltnigkev8gp3kia8.jpg', friend],
        ['3wCK3KpF/Camera_1040g3k031ltndl58ku105pq1g7e7dme715cc1go.jpg', avatar]
    ].map(([path, file]) => [host + path, file]));
    // Compact local line icons work even before optional icon libraries load.
    const symbols = {
        'chat-list-screen': 'M4 11a8 7 0 1 1 4 6l-4 2 1-5Q4 13 4 11ZM9 11h.2m2.8 0h.2m2.8 0h.2',
        'api-settings-screen': 'M8 6v5m0 4v3m8-12v3m0 4v5M6 13a2 2 0 1 0 4 0 2 2 0 1 0-4 0m8-2a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
        'wallpaper-screen': 'M5 7q0-2 2-2h10q2 0 2 2v10q0 2-2 2H7q-2 0-2-2ZM5 16l5-5 4 4 2-2 3 3M15 9h.3',
        'world-book-screen': 'M5 12a7 7 0 1 0 14 0 7 7 0 1 0-14 0m0 0h14M12 5q-6 7 0 14 6-7 0-14Z',
        'customize-screen': 'M6 16 16 6q2-2 3 1 1 1-1 3L9 19H5Zm8-8 3 3',
        'font-settings-screen': 'M5 9V6h14v3m-7-3v12m-3 0h6',
        'tutorial-screen': 'M5 12a7 7 0 1 0 14 0 7 7 0 1 0-14 0m5-2q0-3 3-2 3 1 0 4l-1 1v.5m0 2.5h.1',
        'day-mode-btn': 'M8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0M12 4v1m0 14v1M4 12h1m14 0h1M6 6l1 1m10 10 1 1M6 18l1-1M17 7l1-1',
        'night-mode-btn': 'M19 14A7 7 0 0 1 10 5a7.2 7.2 0 1 0 9 9Z',
        'music-screen': 'M10 16V7l8-2v9M6 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0m8-2a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
        'console-screen': 'm6 7 5 5-5 5m7 0h5',
        'storage-analysis-screen': 'M5 9q0-3 7-3t7 3-7 3-7-3Zm0 0v6q0 3 7 3t7-3V9',
        'widget-market-screen': 'M5 5h5v5H5zm9 0h5v5h-5zM5 14h5v5H5zm9 2.5h5M16.5 14v5',
        'reader-bookshelf-screen': 'M5 6q4-1 7 1 3-2 7-1v12q-4-1-7 1-3-2-7-1Zm7 1v12',
        'placeholder-app': 'M6 6h12q0 8-6 8T6 6Zm6 8v4m-3 0h6M7 10h10',
        messages: 'M5 6h14v12H5zM5 7l7 6 7-6',
        memos: 'M6 5h12v14H6zM9 9h6m-6 3h6m-6 3h3',
        cart: 'M4 5h2l2 10h9l2-7H7m2 10h.2m6.8 0h.2',
        transfer: 'M5 9h14l-4-4M19 15H5l4 4',
        browser: 'M5 11a6 6 0 1 0 12 0 6 6 0 1 0-12 0m11 5 3 3',
        steps: 'M8 6q-4 1-2 7h4Q11 5 8 6Zm-1 10h2m7-7q4 1 2 7h-4q-1-8 2-7Zm-1 10h2',
        unlock: 'M5 10h14v9H5zm3 0V8a4 4 0 0 1 8-1m-4 7v1',
        bag: 'M6 9h12l1 10H5zm3 1V8a3 3 0 0 1 6 0v2',
        smile: 'M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0m5-2h.1m5.8 0h.1m-6 4q3 4 6 0',
        gift: 'M6 12h12v7H6zm-1-3h14v3H5zm7 0v10m0-10q-1-6-4-4T12 9q1-6 4-4t-4 4'
    };
    const glyph = name => 'data:image/svg+xml,' + encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="5.5" fill="#edf5fa"/>' +
        '<path d="' + symbols[name] + '" fill="none" stroke="#35627f" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/></svg>');
    const icons = new Map([[host+'prRC31Gk/retouch-2025110902080890.png', 'smile'],
        [host+'rp0Yg31K/chan-75.png', 'gift'], [host+'wMbSMvR9/export202509181930036600.png', 'cart']]);
    for (const [id, data] of Object.entries(defaultIcons)) {
        if (data.url.startsWith(host)) icons.set(data.url, id);
    }
    const peekIcons = new Map(Object.entries(peekScreenApps).map(([id, data]) => [data.url, id]));
    const placeholder = (width, height, body) => 'data:image/svg+xml,' + encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" viewBox="0 0 ' +
        width + ' ' + height + '"><path fill="#eef2f5" d="M0 0H' + width + 'V' + height + 'H0Z"/>' + body + '</svg>');
    const person = placeholder(64, 64, '<g fill="#a8b7c3"><circle cx="32" cy="24" r="11"/><path d="M11 60a21 21 0 0 1 42 0v4H11z"/></g>');
    const unavailable = placeholder(240, 180,
        '<g transform="translate(99 54)" fill="none" stroke="#738594" stroke-width="2.5" stroke-linejoin="round">' +
        '<rect width="42" height="34" rx="6"/><path d="m1 27 12-12 10 10 6-6 12 12"/><circle cx="30" cy="10" r="3"/></g>' +
        '<text x="120" y="119" text-anchor="middle" font-family="sans-serif" font-size="17" fill="#516675">图片暂不可用</text>');
    const avatarSelector = [
        '#chat-list-screen .chat-avatar', '#message-area .message-avatar', '.moment-avatar', '#moments-user-avatar',
        '#contacts-my-avatar', '#pc-avatar', '.profile-avatar', '.mp-tag-avatar', '.mp-select-avatar',
        '#mp-panel-char-avatar', '.mp-avatar-card',
        '#setting-char-avatar-preview', '#setting-my-avatar-preview', '#setting-group-avatar-preview', '#setting-group-my-avatar-preview'
    ].join(',');
    const photoSelector = '#moments-cover-img, #moments-feed-container .moment-img, .ms-post-images img, .ms-full-image';
    function fallback(image) {
        if (image.tagName !== 'IMG' || !image.complete || image.naturalWidth || image.hasAttribute('srcset') || image.closest('picture')) return;
        const src = image.getAttribute('src');
        if (src == null || image.closest('#home-screen') && !src.startsWith(host)) return;
        // The bag and tavern share a remote URL, but not a function.
        const peek = image.closest('#peek-screen, #peek-wallpaper-modal');
        const key = (peek && peekIcons.get(src)) || icons.get(src);
        const symbol = ({ album: 'wallpaper-screen', drafts: 'customize-screen' })[key] || key;
        const momentPhoto = (image.id === 'moments-cover-img' || image.closest('.moment-image-curtain')) &&
            typeof MOMENT_PLACEHOLDER_IMAGES !== 'undefined' && MOMENT_PLACEHOLDER_IMAGES.includes(src);
        const local = files.get(src) || (momentPhoto && photo) || (symbols[symbol] && glyph(symbol)) ||
            (image.matches(avatarSelector) && person) || (image.matches(photoSelector) && unavailable);
        if (!local) return;
        image.srcset = local;
        // Reused avatar and icon nodes must immediately pick up later user edits.
        // Watch only this failed image, not the document or the chat list.
        const observer = new MutationObserver(() => {
            if (image.getAttribute('src') === src && image.srcset === local) return;
            observer.disconnect();
            if (image.srcset === local) image.removeAttribute('srcset');
        });
        observer.observe(image, { attributes: true, attributeFilter: ['src','srcset'] });
    }
    document.addEventListener('error', event => fallback(event.target), true);
    document.querySelectorAll('img[src^="https://i.postimg.cc/"],' + avatarSelector + ',' + photoSelector).forEach(fallback);
}());

(function () {
    'use strict';

    const home = document.getElementById('home-screen');
    const phone = home && home.parentElement;
    if (!phone || document.getElementById('home-image-retry')) return;

    const failures = new Map();
    let dismissed = false;
    let updateTimer = null;
    const notice = document.createElement('div');
    notice.id = 'home-image-retry';
    notice.hidden = true;
    const status = document.createElement('span');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = '\u91cd\u8bd5';
    retry.title = '\u91cd\u65b0\u52a0\u8f7d\u5931\u8d25\u7684\u4e3b\u9875\u56fe\u7247';
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'home-image-retry-close';
    close.textContent = '\u00d7';
    close.title = '\u5173\u95ed\u56fe\u7247\u52a0\u8f7d\u63d0\u793a';
    close.setAttribute('aria-label', close.title);
    notice.append(status, retry, close);
    phone.appendChild(notice);

    function source(image) {
        return JSON.stringify(['src', 'srcset', 'sizes'].map(name => image.getAttribute(name)));
    }

    function eligible(image) {
        if (!image || image.tagName !== 'IMG' || !home.contains(image)) return false;
        if (!image.getAttribute('src') && !image.getAttribute('srcset')) return false;
        try {
            return /^https?:$/.test(new URL(image.currentSrc || image.src, document.baseURI).protocol);
        } catch (_) {
            return false;
        }
    }

    function forget(image) {
        const entry = failures.get(image);
        if (entry) clearTimeout(entry.timer);
        failures.delete(image);
    }

    function update() {
        clearTimeout(updateTimer);
        updateTimer = null;
        for (const [image, entry] of failures) {
            if (!eligible(image) || source(image) !== entry.source || (image.complete && image.naturalWidth > 0)) {
                forget(image);
            }
        }
        if (!failures.size) dismissed = false;
        const pending = [...failures.values()].filter(entry => entry.pending).length;
        notice.hidden = !failures.size || dismissed || !home.classList.contains('active');
        status.textContent = pending
            ? '\u6b63\u5728\u91cd\u8bd5 ' + pending + ' \u5f20\u56fe\u7247'
            : failures.size + ' \u5f20\u56fe\u7247\u672a\u52a0\u8f7d';
        retry.disabled = pending > 0;
        retry.textContent = pending ? '\u91cd\u8bd5\u4e2d' : '\u91cd\u8bd5';
    }

    function scheduleUpdate() {
        if (updateTimer === null) updateTimer = setTimeout(update, 0);
    }

    function failed(image) {
        if (!eligible(image) || !image.complete || image.naturalWidth > 0) return;
        forget(image);
        failures.set(image, { source: source(image), pending: false, timer: null });
        scheduleUpdate();
    }

    home.addEventListener('error', event => failed(event.target), true);
    home.addEventListener('load', event => {
        if (event.target.tagName === 'IMG' && event.target.naturalWidth > 0) {
            forget(event.target);
            scheduleUpdate();
        }
    }, true);

    function inspect(node) {
        if (node.nodeType !== 1) return;
        if (node.tagName === 'IMG') failed(node);
        node.querySelectorAll('img').forEach(failed);
    }

    // Observe only the home: widget scripts and persisted template contents stay untouched.
    new MutationObserver(records => {
        for (const record of records) {
            if (record.type === 'childList') record.addedNodes.forEach(inspect);
        }
        if (failures.size) scheduleUpdate();
    }).observe(home, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'srcset', 'sizes'] });
    new MutationObserver(() => {
        if (home.classList.contains('active')) dismissed = false;
        scheduleUpdate();
    }).observe(home, { attributes: true, attributeFilter: ['class'] });

    retry.addEventListener('click', event => {
        event.stopPropagation();
        update();
        if (retry.disabled) return;
        for (const [image, entry] of failures) {
            entry.pending = true;
            entry.timer = setTimeout(() => {
                if (failures.get(image) !== entry) return;
                entry.pending = false;
                entry.timer = null;
                scheduleUpdate();
            }, 12000);
            // Reassign the exact existing attribute; do not change signed URLs or rerender widgets.
            const attribute = image.getAttribute('src') ? 'src' : 'srcset';
            image.setAttribute(attribute, image.getAttribute(attribute));
        }
        update();
    });
    close.addEventListener('click', event => {
        event.stopPropagation();
        dismissed = true;
        notice.hidden = true;
    });

    inspect(home);
    scheduleUpdate();
}());
