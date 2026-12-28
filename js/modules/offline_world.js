// Interpret retained Tavern metadata only for the local story.
(() => {
    'use strict';
    const app = globalThis.OaoOffline;

    function sources(chat) {
        const books = (chat.worldBookIds || []).map(id => db.worldBooks.find(b => b.id === id))
            .filter(b => b?.type !== 'folder' && b?.content);
        const raw = app.prompt.card(chat).character_book?.entries;
        if (Array.isArray(raw)) {
            const seen = new Set(books.map(book => book.content));
            raw.forEach((item, i) => {
                if (typeof item?.content !== 'string' || !item.content || seen.has(item.content)) return;
                seen.add(item.content);
                books.push({ id: 'card-' + chat.id + '-' + i, content: item.content,
                    name: item.comment || item.name || '角色卡条目 ' + (i + 1), importSource: item });
            });
        }
        return books;
    }

    function normalize(book) {
        const raw = book.importSource || {};
        const ext = raw.extensions || {};
        const rules = book.rules || {};
        const position = book.position && book.position !== 'unsupported' ? book.position : ext.position ?? raw.position ?? 'before';
        const mapped = { '0':'before', before_char:'before', '1':'after', after_char:'after', '4':'depth' };
        const role = rules.role ?? ext.role ?? raw.role;
        const supportedDepth = book.position === 'unsupported' && String(position) === '4';
        return {
            id: book.id, name: String(book.name || '世界书'), content: book.content,
            position: Object.hasOwn(mapped, position) ? mapped[position] : position,
            enabled: !raw.disable && raw.enabled !== false && (supportedDepth || rules.enabled !== false),
            role: ['assistant','system','user'].includes(role) ? role : ['system','user','assistant'][role] || 'system',
            depth: Math.floor(worldBookNumber(rules.chatDepth ?? ext.depth ?? raw.depth, 4)),
            order: worldBookNumber(rules.order ?? raw.order ?? raw.insertion_order ?? book.depth, 100),
            keys: worldBookKeys(rules.keys ?? raw.keys ?? raw.key),
            secondary: worldBookKeys(rules.secondaryKeys ?? raw.secondary_keys ?? raw.keysecondary),
            constant: rules.constant ?? raw.constant ?? (!book.importSource && !worldBookKeys(rules.keys).length),
            selective: rules.selective ?? raw.selective ?? true,
            logic: Number(rules.selectiveLogic ?? ext.selectiveLogic ?? raw.selectiveLogic ?? 0),
            caseSensitive: rules.caseSensitive ?? ext.caseSensitive ?? raw.caseSensitive,
            wholeWords: rules.wholeWords ?? ext.matchWholeWords ?? raw.matchWholeWords,
            scan: worldBookNumber(rules.scanDepth ?? ext.scanDepth ?? raw.scanDepth, 20, 0, 1000),
            probability: (ext.useProbability ?? raw.useProbability) === false ? 100 :
                worldBookNumber(rules.probability ?? ext.probability ?? raw.probability, 100, 0, 100)
        };
    }

    function match(book, text) {
        const haystack = book.caseSensitive ? text : text.toLowerCase();
        const includes = word => {
            const term = book.caseSensitive ? word : word.toLowerCase();
            if (!book.wholeWords) return haystack.includes(term);
            const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            return new RegExp('(?:^|[^\\p{L}\\p{N}_])' + escaped + '(?:$|[^\\p{L}\\p{N}_])', 'u').test(haystack);
        };
        const hits = book.keys.filter(includes);
        if (book.constant) return '常驻';
        if (!hits.length) return '';
        if (book.selective && book.secondary.length) {
            const matches = book.secondary.map(includes);
            const any = matches.some(Boolean), all = matches.every(Boolean);
            if (![any, !all, !any, all][book.logic]) return '';
        }
        return hits.join('、');
    }

    function owner(member) {
        return member && characterMemoHash(JSON.stringify([member.id,member.archiveId,member.player.name,member.player.persona]));
    }

    function scan(data, budget) {
        const { story, chat, history } = data;
        const modern = story.settings.tavern === true;
        const scope = owner(data.member);
        const books = [...sources(chat).map(book => ({...normalize(book),source:'character'})),
            ...(story.books || []).filter(book => !book.owner || modern && book.owner === scope)
                .map(book => ({...book,source:book.owner ? 'player' : 'story'}))];
        const priority = b => modern && story.settings.bookPriority === b.source ? 1 : 0;
        const trace = [], included = [];
        let remaining = Math.min(budget, story.settings.worldBudget ?? Math.floor(budget / 4));
        for (const book of books.sort((a, b) => priority(b)-priority(a) || b.order-a.order)) {
            const scanText = book.scan ? history.slice(-book.scan).map(row => row.content).join('\n') : '';
            const content = app.preset.expand(book.content, data.vars);
            const cost = app.prompt.estimate(content) + 4;
            const hit = match(book, scanText);
            let reason = '';
            if (story.settings.world === false || !(story.bookEnabled?.[book.id] ?? book.enabled)) reason = '已停用';
            else if (!['before','after','limit_break','guidelines','depth'].includes(book.position)) reason = '位置暂未支持';
            else if (!content) reason = '无可用正文';
            else if (!data.positions.has(book.position)) reason = '预设未开启对应位置';
            else if (!hit) reason = '关键词未命中';
            else if (book.probability < 100 && parseInt(characterMemoHash(JSON.stringify([story.id, book.id, scanText])), 36) % 100 >= book.probability) reason = '概率未命中';
            else if (remaining < cost) reason = '世界书预算不足';
            else { remaining -= cost; included.push({ ...book, content }); }
            const opening = !!hit && !book.constant && book.scan > 0 && data.floors.slice(-book.scan).some((f,i) =>
                (f.opening || app.prompt.selected(f).greeting) && match(book, history.slice(-book.scan)[i].content));
            const macros = data.worldTrace?.splice(0);
            trace.push({ ...(macros?.length && !reason ? {macros} : {}), source:book.source, opening, id: book.id, name: book.name, position: book.position, hit, reason, cost,
                enabled: story.bookEnabled?.[book.id] ?? book.enabled });
        }
        return { trace, included: included.sort((a,b) => a.order - b.order) };
    }
    function parse(value) {
        const { books } = importWorldBookJson(value);
        const report = [];
        for (const book of books) {
            const omitted = book.importCompatibility.preservedOnly;
            if (omitted.length) report.push(book.name + ' · 跳过 ' + omitted.join('、'));
        }
        return { books: books.map(normalize), report };
    }
    app.world = { owner, sources, scan, normalize, parse };
})();
