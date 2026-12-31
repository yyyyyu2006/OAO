// Presentation only. Neither previews nor usage charts create activation plans
// or write to a chat. The current binding list and a past request are distinct.
(function (root) {
    'use strict';
    const node = (tag, text, cls) => {
        const el = document.createElement(tag);
        if (cls) el.className = cls;
        if (text != null) el.textContent = text;
        return el;
    };
    const slots = { limit_break: '破限', before: '人设前', after: '人设后', guidelines: '聊天规范' };
    function boundItems(chat, type) {
        // The original helper sorts the four private slots. Groups have no
        // limit_break slot. This is a presentation filter, not an activation plan.
        return getStaticWorldBooks(chat)
            .filter(book => (type !== 'group' || book.position !== 'limit_break') && String(book.content || '').trim())
            .map(book => ({ id: book.id, name: book.name || '未命名世界书', preview: true,
                position: book.position, depth: book.depth || 100, tokenEstimate: countTextTokens(book.content) }));
    }
    function bookPreview(chat, type) {
        const items = boundItems(chat, type);
        const included = new Set(items.map(item => item.id));
        const omitted = [];
        const { entries, missingIds } = getWorldBookBindingStats(chat.worldBookIds);
        for (const book of entries) {
            if (included.has(book.id)) continue;
            const reason = !Object.hasOwn(slots, book.position) ? '位置不受支持'
                : type === 'group' && book.position === 'limit_break' ? '群聊没有破限位置' : '正文为空';
            omitted.push({ name: book.name || '未命名世界书', reason });
        }
        for (let i = 0; i < missingIds.length; i++) omitted.push({ name: '已移除的条目 ' + (i + 1), reason: '绑定已失效' });
        // Order within each slot is the same stable depth sort used by 1900.
        const groups = Object.entries(slots).map(([slot, name]) =>
            ({ name, items: items.filter(item => item.position === slot) })).filter(group => group.items.length);
        return { groups, omitted, count: items.length, total: items.reduce((n, item) => n + item.tokenEstimate, 0) };
    }
    function usageSnapshot(chat, type) {
        // Read the archive-specific snapshot as captured. Never reconstruct an
        // earlier request from today's bindings or write a preview to the cache.
        if (typeof chatTokenUsageSnapshots === 'undefined') return getChatTokenUsageSnapshot(chat.id, type);
        const last = chatTokenUsageSnapshots.get(chatTokenUsageKey(chat.id, type, chat.activeArchiveId));
        if (last) return last;
        let history = getAutoMemoryContextHistory(chat);
        if (typeof filterHistoryForAI === 'function') history = filterHistoryForAI(chat, history);
        history = history.filter(m => m && !m.isThinking && !m.isContextDisabled && !m.relationshipDelivery);
        const preview = estimateChatTokenUsage(chat, type, '', history);
        if (type === 'group') preview.worldBookDetails = boundItems(chat, type);
        return preview;
    }
    function renderBooks(body, result) {
        const { groups, omitted, total, count } = result;
        body.replaceChildren();
        if (!count && !omitted.length) {
            body.append(node('p', '当前会话未绑定世界书。'));
            return;
        }
        body.append(node('strong', '预计带入 ' + count + ' 条 · 约 ' + total.toLocaleString() + ' Token'));
        const addRow = (name, info) => {
            const row = node('div', null, 'oao-book-row');
            row.append(node('span', name), node('span', info));
            body.append(row);
        };
        for (const group of groups) {
            body.append(node('h4', group.name));
            for (const item of group.items) addRow(item.name, '深度 ' + item.depth + ' · 约 ' + item.tokenEstimate);
        }
        if (omitted.length) {
            body.append(node('h4', '不带入'));
            for (const item of omitted) addRow(item.name, item.reason);
        }
        body.append(node('p', '按绑定位置与深度排列，不按关键词或概率筛选。'));
    }
    function mountPreviews(wrapper, type) {
        const bookId = type + '-worldbook-preview';
        const usageId = type + '-context-preview';
        document.getElementById(bookId)?.remove();
        document.getElementById(usageId)?.remove();
        const current = () => (type === 'private' ? db.characters : db.groups).find(item => item.id === currentChatId);
        const chat = current();
        if (!chat) return;
        const archive = chat.activeArchiveId;
        const disclosure = (id, title, render) => {
            const panel = node('details', null, 'oao-context-preview');
            panel.id = id;
            if (id === usageId) panel.classList.add('oao-usage-preview');
            const body = node('div', null, 'oao-preview-body');
            panel.append(node('summary', title), body);
            panel.addEventListener('toggle', () => {
                body.replaceChildren();
                if (!panel.open) return;
                if (currentChatType !== type || current() !== chat || chat.activeArchiveId !== archive) {
                    body.textContent = '会话已切换，请重新打开设置。';
                    return;
                }
                try { render(body); }
                catch (_) { body.textContent = '暂时无法估算，请检查当前会话设置。'; }
            });
            return panel;
        };
        wrapper.before(disclosure(bookId, '世界书命中预览', body => renderBooks(body, bookPreview(chat, type))));
        // Not everyone has a status panel. Groups also need a way to see
        // their last input, without enabling anything or preparing a request.
        const limit = document.getElementById(type === 'group' ? 'setting-group-max-memory' : 'setting-max-memory');
        limit?.closest('.kkt-item')?.after(disclosure(usageId, '上下文用量', body => {
            const data = usageSnapshot(chat, type);
            if (!data) { body.textContent = '暂无统计。'; return; }
            appendUsage(body, data);
            const note = data.preview ? '发送前估算' : '最近请求' +
                (data.promptActual ? ' · API 输入 ' + data.promptTokens.toLocaleString() + ' Token' : ' · 本地估算');
            body.append(node('p', note + ' · 上下文 ' + data.floorCount + ' 层'));
        }));
    }

    // Only additive input categories. API totals, cache hits, reasoning and
    // output are separate counters, not extra slices of the input.
    function composition(data) {
        const sum = (...keys) => keys.reduce((n, key) =>
            n + (Number.isFinite(data[key]) && data[key] > 0 ? data[key] : 0), 0);
        const parts = [
            ['system', '系统', sum('baseSystem', 'cot')],
            ['persona', '人设', sum('charPersona', 'userPersona')],
            ['book', '世界书', sum('worldBook')],
            ['memory', '记忆', sum('memory', 'vectorMemory')],
            ['chat', '聊天', sum('history')],
            ['external', '外部资料', sum('environment', 'mcp')]
        ].filter(([, , n]) => n);
        const total = parts.reduce((n, part) => n + part[2], 0);
        return { total, parts: parts.map(([key, name, value]) => ({ key, name, value, percent: value * 100 / total })) };
    }
    function appendUsage(container, data) {
        const { total, parts } = composition(data);
        if (!total) return;
        const section = node('section', null, 'oao-context-usage');
        const header = node('div', null, 'oao-usage-title');
        header.append(node('strong', '输入构成'), node('span', '约 ' + total.toLocaleString() + ' Token'));
        const track = node('div', null, 'oao-usage-track');
        track.setAttribute('aria-hidden', 'true');
        const legend = node('div', null, 'oao-usage-legend');
        for (const part of parts) {
            const slice = node('span');
            slice.dataset.part = part.key;
            slice.style.flexGrow = String(part.value);
            track.append(slice);
            const share = part.percent < 1 ? '<1%' : part.percent > 99 && part.percent < 100 ? '>99%' : Math.round(part.percent) + '%';
            const label = node('span', part.name + ' ' + share);
            label.dataset.part = part.key;
            label.title = part.name + ' · 约 ' + part.value.toLocaleString() + ' Token';
            legend.append(label);
        }
        section.append(header, track, legend);
        container.append(section);
    }
    // One disclosure per source. Never put excerpts in the diagnostics object,
    // clipboard, page storage or the DOM of a collapsed panel.
    function mountEvidence({ chat, type, panel, cacheDetails, cacheToggle, assertCurrent, readSource }) {
        const recorder = root.UvURequestDiagnostics;
        if (!recorder) return;
        const details = node('details', null, 'oao-memory-evidence');
        const body = node('div', null, 'oao-evidence-body');
        details.append(node('summary', '记忆证据'), body);
        cacheDetails.before(details);
        let watchers, expiry, shown;
        const reset = () => {
            watchers?.abort();
            clearTimeout(expiry);
            shown = null;
            body.replaceChildren();
        };
        const close = () => { details.open = false; reset(); };
        const addSource = (title, reportId, read, host = body) => {
            const record = node('details', null, 'oao-evidence-source');
            const output = node('div');
            output.setAttribute('role', 'status');
            record.append(node('summary', title), output);
            host.append(record);
            let revision = 0;
            record.addEventListener('toggle', async () => {
                const turn = ++revision;
                output.replaceChildren();
                if (!record.open) return;
                const active = () => turn === revision && record.isConnected && details.open && record.open;
                const guard = () => {
                    assertCurrent();
                    const report = recorder.get(chat, type);
                    if (!active() || report?.id !== reportId || ['stale', 'cancelled'].includes(report.status)) throw Error();
                };
                output.textContent = '正在核对来源…';
                try {
                    guard();
                    const rows = await read(guard);
                    guard();
                    if (!rows?.length) throw Error();
                    output.replaceChildren();
                    for (const row of rows) {
                        const info = [row.label, row.speaker, row.status, row.present && '已在上下文'];
                        const dates = [row.eventDay && '所指 ' + row.eventDay, row.recordedDay && '记录于 ' + row.recordedDay];
                        const meta = node('small', null, 'oao-evidence-meta');
                        meta.append(node('span', info.filter(Boolean).join(' · ')));
                        for (const date of dates.filter(Boolean)) meta.append(node('span', date));
                        output.append(meta, node('blockquote', row.quote));
                    }
                } catch (_) {
                    if (active()) output.textContent = '来源、权限或请求已变化，无法核对原文。';
                }
            });
        };
        const render = () => {
            clearTimeout(expiry);
            shown = null;
            body.replaceChildren();
            if (!details.open) return;
            try { assertCurrent(); } catch (error) { body.textContent = error.message; return; }
            if (!recorder.isEnabled()) {
                const go = node('button', '前往诊断开关');
                go.type = 'button';
                go.onclick = () => { cacheDetails.open = true; cacheToggle.focus(); };
                body.append(node('span', '开启记录后，查看下一次请求的取舍。'), go);
                return;
            }
            const report = recorder.get(chat, type);
            if (!report) { body.textContent = '本页尚无此存档的请求记录。'; return; }
            shown = { id: report.id, status: report.status };
            expiry = setTimeout(close, Math.max(0, report.timestamp + recorder.reportLifetime + 1 - Date.now()));
            const delivery = { dispatched: '等待回复', completed: '已处理', failed: '请求失败', cancelled: '已取消', stale: '已失效' };
            body.append(node('strong', '最近请求 · ' + delivery[report.status]));
            if (['stale', 'cancelled'].includes(report.status)) return;
            const matched = kind => report.blocks.some(row => row.kind === kind && row.matched === true);
            const events = root.UvUMemoryEventRecall?.explanation(report);
            if (events) {
                const mode = events.mode === 'preview' ? '仅预览，未附加' : !events.tokens ? '零召回' :
                    matched('eventMemory') ? '请求文本已匹配' : '未确认附加';
                body.append(node('span', events.intent + ' · ' + mode + ' · 约 ' + events.tokens + '/' + events.budget + ' Token'));
                events.selected.forEach((item, i) => {
                    const floor = item.floor ? ' #' + item.floor + (item.end > item.floor ? ' → #' + item.end : '') : '';
                    addSource(item.source + floor + ' · ' + item.state + ' · ' + item.reason, report.id,
                        () => recorder.readEventEvidence(chat, type, report.id, i));
                });
                if (events.excluded.length) body.append(node('small', '排除：' + events.excluded.join('、')));
            }
            const recall = matched('vector') && recorder.getRecalls(chat, type)
                .find(row => row.attemptId === report.attemptId && row.phase === 'applied');
            for (const [index, ref] of (recall?.sources || []).entries()) {
                addSource('向量来源 ' + (index + 1) + (ref.derivedHistory ? ' · 历史聊天' : ' · 日记'), report.id, async guard => {
                    const source = await readSource(chat, type, ref, guard);
                    if (!source) return null;
                    const text = source.derivedHistory ? source.content : cleanVectorStoryText(chat, source.content);
                    return text ? [{ label: '来源摘录，非逐字请求', quote: text.length > 320 ? text.slice(0, 320) + '…' : text }] : null;
                });
            }
            const journals = report.journals.filter(item => item.matched === true).length;
            if (journals) {
                const host = journals > 3 ? node('details', null, 'oao-journal-evidence') : body;
                if (host !== body) {
                    host.append(node('summary', '收藏日记 · ' + journals + ' 篇'));
                    host.addEventListener('toggle', () => {
                        if (!host.open) host.querySelectorAll('details[open]').forEach(el => { el.open = false; });
                    });
                    body.append(host);
                }
                let n = 0;
                report.journals.forEach((item, i) => {
                    if (item.matched !== true) return;
                    addSource('收藏日记 ' + (++n) + ' · 请求文本已匹配', report.id,
                        () => recorder.readJournalEvidence(chat, type, report.id, i), host);
                });
            }
            const other = [matched('vector') && '向量检索',
                matched('memo') && '备忘录', matched('shortNotes') && '便签', matched('memoryCommitmentCue') && '约定'].filter(Boolean);
            if (other.length) body.append(node('small', '请求文本匹配：' + other.join('、')));
            else if (!events && !journals) body.append(node('span', '本次没有可核对的记忆片段。'));
            if (report.truncated || report.sourcesTruncated) body.append(node('small', '仅统计已检查的部分。'));
        };
        details.addEventListener('toggle', () => {
            reset();
            if (!details.open || !details.isConnected) return;
            watchers = new AbortController();
            const { signal } = watchers;
            // Notification navigation can change the active chat while the
            // library is still attached. Clear the already expanded DOM too.
            const stillHere = () => {
                if (!details.isConnected || !details.open) { close(); return false; }
                try { assertCurrent(); return true; } catch (_) { close(); return false; }
            };
            const navigation = new MutationObserver(stillHere);
            const room = document.getElementById('chat-room-screen');
            if (room) navigation.observe(room, { attributes: true, attributeFilter: ['class'] });
            navigation.observe(document.body, { childList: true });
            signal.addEventListener('abort', () => navigation.disconnect(), { once: true });
            recorder.watchReports(() => {
                if (!stillHere()) return;
                const current = recorder.get(chat, type);
                if (current?.id !== shown?.id || current?.status !== shown?.status) render();
            }, signal);
            root.addEventListener('uvu:request-diagnostics-changed', render, { signal });
            root.addEventListener('pagehide', close, { signal });
            document.addEventListener('visibilitychange', () => { if (document.hidden) close(); }, { signal });
            panel.addEventListener('mono-view-change', e => { if (e.detail !== 'retrieval') close(); }, { signal });
            render();
        });
        return close;
    }
    root.OAOContextInsights = root.UvUContextInsights = root.OwOContextInsights = Object.freeze({ bookPreview, mountPreviews, usageSnapshot, composition, appendUsage, mountEvidence });
})(globalThis);
