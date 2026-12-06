(function (root) {
    'use strict';

    const pending = new WeakMap();
    const timelines = new WeakMap();
    const chunkSize = 20;
    const isId = value => typeof value === 'string' && value.length > 0 && value.length <= 180;
    const enabled = chat => chat?.momentChatCardsEnabled === true && isId(chat.activeArchiveId);
    const node = (tag, className, text = '') => {
        const element = document.createElement(tag);
        element.className = className;
        element.textContent = text;
        return element;
    };

    function validEntries(value, archiveId) {
        if (!Array.isArray(value)) return [];
        const entries = [];
        const seen = new Set();
        for (const item of value) {
            if (!item || !isId(item.postId) || !isId(item.originArchiveId) ||
                (archiveId !== undefined && item.originArchiveId !== archiveId) ||
                !Number.isSafeInteger(item.timestamp) || item.timestamp <= 0 || item.timestamp > 8640000000000000) continue;
            const fields = { postId: item.postId, originArchiveId: item.originArchiveId, timestamp: item.timestamp };
            let entry;
            if (isId(item.noticeMessageId) && item.afterMessageId === undefined && item.submissionId === undefined) {
                entry = { ...fields, noticeMessageId: item.noticeMessageId };
            } else if (item.noticeMessageId === undefined && (item.afterMessageId === null || isId(item.afterMessageId))) {
                if (item.submissionId !== undefined && !isId(item.submissionId)) continue;
                entry = { ...fields, afterMessageId: item.afterMessageId };
                if (item.submissionId) entry.submissionId = item.submissionId;
            }
            const key = JSON.stringify([item.originArchiveId, item.postId]);
            if (entry && !seen.has(key)) {
                seen.add(key);
                entries.push(entry);
            }
        }
        return entries;
    }

    function entriesFor(chat) {
        const saving = pending.get(chat);
        return validEntries(chat.momentChatCards, chat.activeArchiveId)
            .filter(entry => !saving?.some(item => item.originArchiveId === entry.originArchiveId && item.postId === entry.postId));
    }

    function authorRef(chat, post) {
        return post.authorRef || root.UvUMoments.resolveName(chat, post.author);
    }

    function manualEntry(chat, post, submissionId) {
        const afterMessageId = chat.history.at(-1)?.id;
        return {
            postId: post.id, originArchiveId: chat.activeArchiveId, timestamp: post.timestamp,
            afterMessageId: isId(afterMessageId) ? afterMessageId : null,
            ...(isId(submissionId) ? { submissionId } : {})
        };
    }

    function roleEntry(chat, post, notice) {
        const ref = authorRef(chat, post);
        if (ref?.kind !== 'character' || ref.id !== chat.id) return null;
        if (chat.moments.filter(item => item.id === post.id).length !== 1) return null;
        return {
            postId: post.id, originArchiveId: chat.activeArchiveId, timestamp: post.timestamp,
            noticeMessageId: notice.id
        };
    }

    function stage(chat, batch, removedPostId) {
        const archiveId = chat.activeArchiveId;
        const previous = validEntries(chat.momentChatCards, archiveId);
        const existing = new Set(previous.map(item => item.postId));
        const added = validEntries(batch, archiveId).filter(item => !existing.has(item.postId));
        const removed = previous.find(item => item.postId === removedPostId && !item.noticeMessageId);
        if (!added.length && !removed) return null;
        const saving = pending.get(chat) || [];
        saving.push(...added);
        pending.set(chat, saving);
        chat.momentChatCards = [...previous.filter(item => item !== removed), ...added];

        return saved => {
            const destinations = [
                chat.activeArchiveId === archiveId ? chat : null,
                chat.archives?.find(archive => archive.id === archiveId)?.data
            ];
            if (!saved) {
                const ids = new Set(added.map(item => item.postId));
                for (const data of destinations) {
                    if (!Array.isArray(data?.momentChatCards)) continue;
                    const remaining = data.momentChatCards.filter(item => item?.originArchiveId !== archiveId || !ids.has(item.postId));
                    if (removed && !remaining.some(item => item?.postId === removed.postId)) remaining.push(removed);
                    if (remaining.length) data.momentChatCards = remaining;
                    else delete data.momentChatCards;
                }
            }
            const waiting = pending.get(chat).filter(item => !added.includes(item));
            if (waiting.length) pending.set(chat, waiting);
            else pending.delete(chat);
            refreshCurrent(chat, archiveId);
        };
    }

    function indexPosts(posts) {
        const index = new Map();
        for (const post of posts || []) {
            if (isId(post?.id)) index.set(post.id, index.has(post.id) ? null : post);
        }
        return index;
    }

    function visiblePost(chat, entry, raw) {
        if (!raw || raw.timestamp !== entry.timestamp) return null;
        const ref = authorRef(chat, raw);
        if (ref?.id !== chat.id || !['user', 'character'].includes(ref.kind) ||
            (entry.noticeMessageId && ref.kind !== 'character')) return null;
        const post = { ...raw, authorRef: ref };
        return root.UvUMoments.canSee(chat, post, { kind: 'user', id: chat.id }) ? post : null;
    }

    function cardContent(chat, post) {
        const author = root.UvUMoments.actor(chat, post.authorRef);
        const authorName = author?.name || post.author || '动态发布者';
        const summary = post.content?.trim() || (post.images?.length ? '发布了 ' + post.images.length + ' 张图片' : '查看动态');
        const cover = root.UvUMomentsUI.safeImage(Array.isArray(post.images) ? post.images[0] : '');
        return [authorName, root.UvUMomentsUI.safeImage(author?.avatar), summary, cover];
    }

    function hasLightCover(image, card) {
        const canvas = document.createElement('canvas');
        canvas.width = 16;
        canvas.height = 8;
        const context = canvas.getContext('2d');
        if (!context) return false;
        const ratio = card.clientWidth / Math.max(1, card.clientHeight) || 2.8;
        const width = Math.min(image.naturalWidth, image.naturalHeight * ratio);
        const height = Math.min(image.naturalHeight, image.naturalWidth / ratio);
        try {
            context.fillStyle = '#fff';
            context.fillRect(0, 0, canvas.width, canvas.height);
            context.drawImage(image, (image.naturalWidth - width) / 2, (image.naturalHeight - height) / 2,
                width, height, 0, 0, canvas.width, canvas.height);
            const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
            const linear = value => value <= 10 ? value / 3294.6 : ((value / 255 + 0.055) / 1.055) ** 2.4;
            let luminance = 0;
            for (let i = 0; i < pixels.length; i += 4) {
                luminance += 0.2126 * linear(pixels[i]) + 0.7152 * linear(pixels[i + 1]) + 0.0722 * linear(pixels[i + 2]);
            }
            return luminance / (pixels.length / 4) >= 0.179;
        } catch (_) { return false; }
    }

    function makeCard([authorName, avatarSrc, summary, cover], onOpen) {
        const button = node('button', 'uvu-moment-card');
        button.type = 'button';
        button.setAttribute('aria-label', authorName + '发布了动态，查看原帖');
        const head = node('span', 'uvu-moment-card-head');
        const avatar = node('span', 'uvu-moment-card-avatar', [...authorName][0] || '');
        if (avatarSrc) {
            const image = node('img', '');
            image.alt = '';
            image.referrerPolicy = 'no-referrer';
            image.onerror = () => image.remove();
            image.src = avatarSrc;
            avatar.append(image);
        }
        const mark = node('span', 'uvu-moment-card-mark', '✦');
        mark.setAttribute('aria-hidden', 'true');
        head.append(avatar, node('span', '', '发布了动态'), mark);
        button.append(head, node('span', 'uvu-moment-card-summary', summary));
        if (cover) {
            const image = node('img', 'uvu-moment-card-cover');
            image.alt = '';
            image.loading = 'lazy';
            image.referrerPolicy = 'no-referrer';
            let canSample = true;
            if (/^https?:/i.test(cover)) image.crossOrigin = 'anonymous';
            image.onload = () => {
                button.classList.toggle('uvu-moment-card-light-cover', canSample && hasLightCover(image, button));
                button.classList.add('uvu-moment-card-has-cover');
            };
            image.onerror = () => {
                if (image.hasAttribute('crossorigin')) {
                    // Some hosts allow the image to display but withhold permission to read its pixels.
                    canSample = false;
                    image.removeAttribute('crossorigin');
                    return;
                }
                image.remove();
                button.classList.remove('uvu-moment-card-has-cover', 'uvu-moment-card-light-cover');
            };
            button.prepend(image);
            image.src = cover;
        }
        button.addEventListener('click', event => {
            event.stopPropagation();
            if (!isInMultiSelectMode) onOpen(button);
        });
        button.addEventListener('contextmenu', event => {
            event.preventDefault();
            event.stopPropagation();
        });
        return button;
    }

    function clearDecoration(row) {
        row.querySelector(':scope > .uvu-moment-card, :scope > .uvu-moment-card-unavailable')?.remove();
        row.classList.remove('uvu-moment-card-notice');
    }

    function refresh(chat, area, renderStart) {
        const prior = timelines.get(area);
        const sameScope = prior?.chat === chat && prior.archiveId === chat.activeArchiveId && prior.history === chat.history;
        const start = renderStart ?? (sameScope ? prior.start : 0);
        const entries = enabled(chat) ? entriesFor(chat) : [];
        if (!entries.length && !prior) return;

        const previousTop = area.scrollTop;
        const atBottom = area.scrollHeight - area.clientHeight - previousTop < 4;
        const rows = [...area.children].filter(row => row.matches('.message-wrapper[data-id]'));
        const areaTop = area.getBoundingClientRect().top;
        const firstVisible = rows.find(row => row.getBoundingClientRect().bottom > areaTop);
        const firstVisibleTop = firstVisible?.getBoundingClientRect().top;
        const posts = indexPosts(chat.moments);
        const positions = new Map();
        const rendered = new Map();
        const notices = new Map();
        chat.history.forEach((message, i) => positions.set(String(message.id), i));
        rows.forEach(row => {
            const index = positions.get(row.dataset.id);
            if (index !== undefined) rendered.set(index, row);
        });
        const orderedRows = [...rendered].sort((a, b) => a[0] - b[0]);
        const inserted = [];

        function cardFor(entry, post, previous) {
            const signature = post ? cardContent(chat, post) : [];
            if (previous?.signature.length === signature.length &&
                signature.every((part, i) => part === previous.signature[i])) return previous;
            const button = post ? makeCard(signature, button => {
                if (currentChatType !== 'private' || currentChatId !== chat.id ||
                    chat.activeArchiveId !== entry.originArchiveId || !enabled(chat)) return;
                const latest = visiblePost(chat, entry, indexPosts(chat.moments).get(entry.postId));
                if (latest) root.UvUMomentsUI.detail(chat, latest, null, { trigger: button, area });
                else refresh(chat, area);
            }) : node('span', 'uvu-moment-card-unavailable', '这条动态已无法查看');
            return { button, signature };
        }

        for (const entry of entries) {
            const raw = posts.get(entry.postId);
            const post = visiblePost(chat, entry, raw);
            if (entry.noticeMessageId) {
                const index = positions.get(entry.noticeMessageId);
                const row = rendered.get(index);
                const source = chat.history[index];
                if (raw === null || (raw && raw.timestamp !== entry.timestamp)) continue;
                if (raw) {
                    const ref = authorRef(chat, raw);
                    if (ref?.kind !== 'character' || ref.id !== chat.id) continue;
                }
                if (source?.role !== 'system' || typeof source.content !== 'string' ||
                    !source.content.startsWith('[system-display:您关注的 ') ||
                    !source.content.endsWith(' 发布了新动态]') || source.isWithdrawn || index < start) continue;
                if (!row) inserted.push({ index, entry, post });
                else if (row.classList.contains('system-notification')) {
                    if (notices.has(row)) notices.set(row, null);
                    else notices.set(row, { entry, post });
                }
            } else if (post) {
                let index = entry.afterMessageId === null ? -1 : positions.get(entry.afterMessageId);
                if (index === undefined) {
                    index = -1;
                    chat.history.forEach((message, i) => { if (message.timestamp <= entry.timestamp) index = i; });
                }
                if (start > 0 && index < start) continue;
                inserted.push({ index, entry, post });
            }
        }

        const state = {
            chat, archiveId: chat.activeArchiveId, history: chat.history, start,
            limit: sameScope ? prior.limit : chunkSize,
            nodes: new Map()
        };
        timelines.set(area, state);
        for (const row of rows) {
            const notice = notices.get(row);
            if (!notice) {
                if (row.classList.contains('uvu-moment-card-notice')) clearDecoration(row);
                continue;
            }
            const { entry, post } = notice;
            const key = 'role:' + entry.postId;
            const old = sameScope ? prior.nodes.get(key) : undefined;
            const card = cardFor(entry, post, old?.button.parentElement === row ? old : null);
            if (card !== old) {
                clearDecoration(row);
                row.append(card.button);
            }
            state.nodes.set(key, card);
            row.classList.add('uvu-moment-card-notice');
        }

        inserted.sort((a, b) => a.index - b.index || a.entry.timestamp - b.entry.timestamp || a.entry.postId.localeCompare(b.entry.postId));
        const keep = new Set();
        const first = Math.max(0, inserted.length - state.limit);
        let nextRowIndex = 0;
        const placements = [];
        for (let i = first; i < inserted.length; i++) {
            const { index, entry, post } = inserted[i];
            while (nextRowIndex < orderedRows.length && orderedRows[nextRowIndex][0] <= index) nextRowIndex++;
            let reference = orderedRows[nextRowIndex]?.[1] || null;
            let divider = reference?.previousElementSibling;
            while (divider?.matches('.uvu-moment-card-row, .uvu-moment-card-more')) divider = divider.previousElementSibling;
            if (divider?.classList.contains('time-divider')) reference = divider;
            const key = 'inserted:' + entry.postId;
            const old = sameScope ? prior.nodes.get(key) : undefined;
            const card = cardFor(entry, post, old);
            const row = old?.row || node('div', 'uvu-moment-card-row');
            if (card !== old) {
                const time = node('span', 'uvu-moment-card-time', formatTimeDivider(entry.timestamp));
                row.replaceChildren(time, card.button);
            }
            state.nodes.set(key, { ...card, row });
            keep.add(row);
            placements.push({ row, reference });
        }
        for (const row of area.querySelectorAll(':scope > .uvu-moment-card-row, :scope > .uvu-moment-card-more')) {
            if (!keep.has(row)) row.remove();
        }
        let followingRow;
        let followingReference;
        for (const { row, reference } of placements.reverse()) {
            const before = reference === followingReference ? followingRow : reference;
            if (row.parentElement !== area || row.nextSibling !== before) area.insertBefore(row, before);
            followingRow = row;
            followingReference = reference;
        }
        for (const { row } of placements) {
            const time = row.firstElementChild;
            const divider = row.previousElementSibling;
            time.hidden = divider?.classList.contains('time-divider') && divider.textContent.trim() === time.textContent;
        }
        if (first > 0) {
            const more = node('button', 'uvu-moment-card-more', '显示更早的动态提醒');
            more.type = 'button';
            more.onclick = () => {
                state.limit += chunkSize;
                refresh(chat, area);
                area.querySelector('.uvu-moment-card-more, .uvu-moment-card-row .uvu-moment-card')?.focus({ preventScroll: true });
            };
            const earliest = followingRow;
            area.insertBefore(more, earliest);
        }

        if (renderStart === undefined) {
            if (atBottom) area.scrollTop = area.scrollHeight;
            else if (firstVisible?.isConnected) area.scrollTop = previousTop + firstVisible.getBoundingClientRect().top - firstVisibleTop;
        }
        if (!entries.length) timelines.delete(area);
    }

    function refreshCurrent(chat, archiveId) {
        if (typeof currentChatType === 'undefined' || currentChatType !== 'private' ||
            currentChatId !== chat.id || chat.activeArchiveId !== archiveId ||
            !document.getElementById('chat-room-screen')?.classList.contains('active')) return;
        refresh(chat, messageArea);
    }

    document.addEventListener('uvu-moments-change', event => {
        const { chatId, archiveId } = event.detail;
        if (typeof currentChatId === 'undefined' || currentChatId !== chatId) return;
        const chat = db.characters.find(character => character.id === chatId);
        if (chat) refreshCurrent(chat, archiveId);
    });

    const screen = document.getElementById('chat-room-screen');
    if (screen) {
        new MutationObserver(() => {
            if (!screen.classList.contains('active') || typeof currentChatType === 'undefined' || currentChatType !== 'private') return;
            const chat = db.characters.find(character => character.id === currentChatId);
            if (chat) refreshCurrent(chat, chat.activeArchiveId);
        }).observe(screen, { attributes: true, attributeFilter: ['class'] });
    }

    root.UvUMomentChatCards = {
        enabled, validEntries, stage, manualEntry, roleEntry, refresh,
        findSubmission: (chat, id) => isId(id) ? entriesFor(chat).find(entry => entry.submissionId === id) : undefined
    };
})(window);
