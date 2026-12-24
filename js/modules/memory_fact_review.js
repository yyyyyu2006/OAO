// Human-confirmed, local annotations. These never rewrite a journal or a prompt.
const memoryFactWrites = new WeakMap();
const memoryFactSingleSlots = new Map([
    ['当前称呼', '当前称呼'], ['现用称呼', '当前称呼'],
    ['主居住地', '主居住地'], ['主要居住地', '主居住地'], ['当前居住地', '主居住地'], ['现居地', '主居住地']
]);
function normalizeMemoryFactLabel(value) {
    return String(value || '').trim().toLocaleLowerCase();
}
function memoryFactAttribute(row) {
    const label = normalizeMemoryFactLabel(row.attribute);
    return memoryFactSingleSlots.get(label) || label;
}
function memoryFactSingleSlotConflict(a, b) {
    const slot = memoryFactSingleSlots.get(normalizeMemoryFactLabel(a.attribute));
    return Boolean(slot && a.entityId && a.entityId === b.entityId && slot === memoryFactAttribute(b) &&
        a.polarity === 'positive' && b.polarity === 'positive' && a.value && b.value &&
        normalizeMemoryFactLabel(a.value) !== normalizeMemoryFactLabel(b.value));
}
function memoryFactOwner(chat) {
    return autoMemoryFingerprint([String(chat.id), String(chat.activeArchiveId || 'default'), String(chat.myName || ''), String(chat.myPersona || '')]);
}
function memoryFactSourceStamp(chat, journal) {
    const ids = typeof VectorMemoryTools !== 'undefined' ? VectorMemoryTools.sourceIds(journal, chat) : [];
    const range = journal.range || {};
    const messages = (chat.history || []).filter((message, i) => ids.length ? ids.includes(message.id) : range.start > 0 && i >= range.start - 1 && i < range.end);
    return autoMemoryFingerprint([journal.content, journal.autoMemory, journal.manualMergeSources, journal.characterMemoReference,
        messages.map(message => [message.id, autoMemoryMessageHash(message), message.isHidden, message.isContextDisabled])]);
}
function memoryFactJournalAllowed(chat, journal) {
    return (chat.memoryJournals || []).includes(journal) && journal.qualityReview?.status !== 'pending' &&
        memoryJournalSourcesAllowed(chat, journal) && (!journal.autoMemory || getAutoMemoryState(chat).validIds.has(journal.id));
}
function memoryFactDate(value) {
    if (!value) return '';
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
        !Number.isFinite(Date.parse(value)) || new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) !== value) throw Error('事件日期请填写有效的年、月、日');
    return value;
}
function memoryFactFields(chat, journal, fields) {
    const text = (key, max) => String(fields[key] || '').trim().slice(0, max);
    const fact = text('fact', 600), subject = fields.subject;
    if (!fact || !String(journal.content || '').includes(fact)) throw Error('请从这篇记忆复制需要核对的完整原句');
    if (!['user', 'char', 'unknown'].includes(subject)) throw Error('请选择事实主体');
    if (!(db.characters || []).includes(chat) && subject !== 'unknown') throw Error('群聊请先保留主体未知；暂不把多人归为一个角色');
    const period = ['current', 'range'].includes(fields.period) ? fields.period : 'unknown';
    const from = period === 'range' ? memoryFactDate(fields.from) : '', to = period === 'range' ? memoryFactDate(fields.to) : '';
    if (period === 'range' && (!from || !to || to < from)) throw Error('请填写完整、有序的事件起止日期；单日事件填写同一天');
    return { fact, subject, entityId: subject === 'unknown' ? '' : subject === 'char' ? 'char:' + chat.id : 'user:' + memoryFactOwner(chat),
        attribute: text('attribute', 80), value: text('value', 200), polarity: ['positive', 'negative'].includes(fields.polarity) ? fields.polarity : 'unknown',
        period, from, to, recordedAt: Date.now(), sourceRecordedAt: Number.isFinite(journal.createdAt) ? journal.createdAt : null,
        owner: memoryFactOwner(chat), sourceStamp: memoryFactSourceStamp(chat, journal), confirmed: true };
}
function memoryFactValid(chat, journal, fact) {
    return fact?.confirmed === true && fact.owner === memoryFactOwner(chat) && typeof fact.fact === 'string' &&
        String(journal.content || '').includes(fact.fact) && fact.sourceStamp === memoryFactSourceStamp(chat, journal) && memoryFactJournalAllowed(chat, journal);
}
function memoryFactRelationRecords(chat) {
    const records = new Map(), owner = memoryFactOwner(chat);
    for (const journal of chat.memoryJournals || []) for (const relation of Array.isArray(journal.memoryFactRelations) ? journal.memoryFactRelations : []) {
        if (!relation || relation.owner !== owner || typeof relation.key !== 'string') continue;
        const previous = records.get(relation.key);
        if (!previous || (Number.isFinite(relation.at) ? relation.at : -Infinity) >= (Number.isFinite(previous.at) ? previous.at : -Infinity))
            records.set(relation.key, relation);
    }
    return records;
}
function memoryFactRows(chat, { keys, journalId, allJournals = false } = {}) {
    const rows = [], journals = chat.memoryJournals || [];
    const visibleJournals = keys || allJournals ? journals : [...new Set([...journals.slice(-200), ...journals.filter(journal => journal.id === journalId)])];
    for (const journal of visibleJournals) {
        for (const fact of (Array.isArray(journal.memoryFacts) ? journal.memoryFacts : []).slice(0, 20)) {
            const key = 'journal:' + journal.id + ':' + fact.id;
            if ((!keys || keys.has(key)) && memoryFactValid(chat, journal, fact)) rows.push({ ...fact, key, journalId: journal.id, title: journal.title });
        }
    }
    const memos = typeof queryCharacterMemoRecords === 'function' ? queryCharacterMemoRecords(chat) : [];
    for (const note of keys ? memos : memos.slice(-200)) {
        if (keys && !keys.has('memo:' + note.id)) continue;
        if (!(typeof characterMemoApprovedAt === 'function' ? characterMemoApprovedAt(note, Date.now(), chat) : note.status === 'approved' && characterMemoAt(note)) ||
            note.localOnly || note.useContext === false ||
            !characterMemoSourceValid(chat, note) || !characterMemoPrivacyAllowed(chat, note.fact + ' ' + (note.content || ''))) continue;
        const range = Number.isFinite(note.validFrom) && Number.isFinite(note.validTo);
        rows.push({ key: 'memo:' + note.id, memoId: note.id, title: '角色备忘录', fact: note.fact, subject: note.subject,
            entityId: note.subject === 'char' ? 'char:' + chat.id : note.subject === 'user' ? 'user:' + memoryFactOwner(chat) : '',
            attribute: note.attribute, value: note.value, polarity: note.polarity || 'unknown', period: range ? 'range' : 'unknown',
            from: range ? new Date(note.validFrom).toISOString().slice(0, 10) : '',
            to: range ? new Date(note.validTo).toISOString().slice(0, 10) : '', recordedAt: note.recordedAt || note.createdAt });
    }
    return rows;
}
function memoryFactSuggestions(chat, journalId, relations = memoryFactRelationRecords(chat), rows) {
    rows ??= [...new Map([...memoryFactRows(chat, { journalId }), ...memoryFactRelationRows(chat, relations)].map(row => [row.key, row])).values()];
    const suggestions = [];
    for (const a of rows.filter(row => row.journalId === journalId)) for (const b of rows) {
        if (a.journalId === b.journalId) continue;
        if (!a.entityId || a.entityId !== b.entityId || !a.attribute || memoryFactAttribute(a) !== memoryFactAttribute(b) || !a.value || !b.value) continue;
        const samePeriod = a.period === 'current' && b.period === 'current' || a.period === 'range' && b.period === 'range' && a.from <= b.to && b.from <= a.to;
        if (!samePeriod || a.polarity === 'unknown' || b.polarity === 'unknown') continue;
        if (normalizeMemoryFactLabel(a.value) === normalizeMemoryFactLabel(b.value) && a.polarity === b.polarity) continue;
        const key = [a.key, b.key].sort().join('|');
        const stamp = autoMemoryFingerprint([a, b].sort((left, right) => left.key < right.key ? -1 : left.key > right.key ? 1 : 0));
        const candidate = relations.get(key);
        const decision = candidate?.stamp === stamp ? candidate : null;
        let effectiveDate = '';
        try { effectiveDate = memoryFactDate(decision?.effectiveDate); } catch (_) {}
        const directionConfirmed = decision?.decision === 'changed' &&
            [a.key, b.key].includes(decision.supersedingKey) && [a.key, b.key].includes(decision.supersededKey) &&
            decision.supersedingKey !== decision.supersededKey;
        suggestions.push({ key, stamp, a, b, decision: decision?.decision || '', relation: decision || null,
            directionConfirmed, effectiveDate, reason: memoryFactSingleSlotConflict(a, b)
                ? '同一时期的「' + memoryFactAttribute(a) + '」存在两个不同取值，请核对正确的取值和生效日期'
                : '同主体、同属性且时期重叠，内容可能不同；请人工判断' });
        if (suggestions.length === 30) return suggestions;
    }
    return suggestions;
}
function memoryFactInspectionSuggestions(chat) {
    const relations = memoryFactRelationRecords(chat);
    const rows = [...new Map([...memoryFactRows(chat, { allJournals: true }), ...memoryFactRelationRows(chat, relations)].map(row => [row.key, row])).values()];
    const journalIds = new Set(rows.filter(row => row.journalId !== undefined).map(row => row.journalId));
    const unique = new Map();
    for (const journal of chat.memoryJournals || []) {
        if (!journalIds.has(journal.id)) continue;
        for (const pair of memoryFactSuggestions(chat, journal.id, relations, rows)) {
            if (pair.decision === 'coexist' || pair.decision === 'changed' && pair.directionConfirmed && pair.effectiveDate) continue;
            if (!unique.has(pair.key)) unique.set(pair.key, { ...pair, journal });
            if (unique.size === 30) return [...unique.values()];
        }
    }
    return [...unique.values()];
}
function memoryFactReviewPair(chat, journalId, key) {
    const keys = new Set(String(key || '').split('|'));
    if (keys.size !== 2) return null;
    const rows = memoryFactRows(chat, { keys });
    return memoryFactSuggestions(chat, journalId, memoryFactRelationRecords(chat), rows)
        .find(pair => pair.key === key) || null;
}
function memoryFactQueryMode(query) {
    const value = String(query || '');
    const explicitDate = value.match(/\b\d{4}[-/]\d{1,2}[-/]\d{1,2}\b|(?<!\d)\d{4}年\d{1,2}月\d{1,2}日?|(?<!\d)\d{1,2}月\d{1,2}[日号]?/);
    const historical = /当时|那时|那时候|那天|当初|以前|过去|之前|从前|曾经|原来|旧时|旧日期|历史上|昨天|昨日|前天|上周|上星期|上个月|上月|去年|上次|[一二三四五六七八九十\d]+天前/.test(value);
    const current = /现在|目前|如今|当前|这会儿|现阶段|现今|今天|\b(?:now|currently|today)\b/i.test(value);
    const previous = historical || Boolean(explicitDate) || /\b(?:previously|back then|in the past)\b/i.test(value);
    return { mode: previous ? current ? 'mixed' : 'historical' : 'current', explicitDate: Boolean(explicitDate) };
}
function memoryFactRelationRows(chat, records = memoryFactRelationRecords(chat)) {
    const keys = new Set();
    for (const relation of records.values()) {
        if (relation.decision !== 'changed') continue;
        for (const key of relation.key.split('|')) keys.add(key);
    }
    return keys.size ? memoryFactRows(chat, { keys }) : [];
}
function memoryFactValidReplacementRelations(chat, records = memoryFactRelationRecords(chat), rows = memoryFactRelationRows(chat, records)) {
    const byKey = new Map(rows.map(row => [row.key, row]));
    const relations = [];
    for (const relation of records.values()) {
        if (relation?.decision !== 'changed') continue;
        const [leftKey, rightKey] = String(relation.key || '').split('|');
        const left = byKey.get(leftKey), right = byKey.get(rightKey);
        if (!left || !right || !leftKey || !rightKey) continue;
        const stamp = autoMemoryFingerprint([left, right].sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
        if (relation.stamp !== stamp) continue;
        const directionConfirmed = [leftKey, rightKey].includes(relation.supersedingKey) &&
            [leftKey, rightKey].includes(relation.supersededKey) && relation.supersedingKey !== relation.supersededKey;
        if (!directionConfirmed) continue;
        let effectiveDate = '';
        try { effectiveDate = memoryFactDate(relation.effectiveDate); } catch (_) { continue; }
        const superseding = byKey.get(relation.supersedingKey), superseded = byKey.get(relation.supersededKey);
        if (!superseding || !superseded) continue;
        relations.push({ key: relation.key, superseding, superseded, effectiveDate,
            oldFavorited: Boolean(superseded.journalId && (chat.memoryJournals || []).some(item => item.id === superseded.journalId && item.isFavorited)) });
    }
    return relations;
}
// Display only. Older decisions without a reliable date still appear in the library.
function memoryFactEffectiveStates(chat, today) {
    const records = memoryFactRelationRecords(chat);
    const rows = memoryFactRelationRows(chat, records);
    const byFact = new Map(rows.map(row => [row.key, row]));
    const relations = memoryFactValidReplacementRelations(chat, records);
    const replacements = new Map(relations.map(relation => [relation.key, relation]));
    const targets = memoryFactReplacementTargets(relations);
    const timeline = new Map();
    const facts = key => {
        if (!timeline.has(key)) timeline.set(key, { starts: [], ends: [], unknown: false });
        return timeline.get(key);
    };
    for (const record of records.values()) {
        if (record.decision !== 'changed') continue;
        const relation = replacements.get(record.key);
        if (!relation?.effectiveDate || memoryFactReplacementConflicts(targets, relation)) {
            for (const key of record.key.split('|')) if (byFact.has(key)) facts(key).unknown = true;
            continue;
        }
        facts(relation.superseding.key).starts.push(relation.effectiveDate);
        facts(relation.superseded.key).ends.push(relation.effectiveDate);
    }
    const states = new Map();
    for (const [key, { starts, ends, unknown }] of timeline) {
        const row = byFact.get(key);
        const id = row.journalId != null ? 'journal:' + row.journalId : 'memo:' + row.memoId;
        if (!states.has(id)) states.set(id, new Set());
        const state = unknown || new Set(starts).size > 1 || new Set(ends).size > 1 ||
            (starts.length && ends.length && starts[0] >= ends[0]) ? 'unknown' :
            starts[0] > today ? 'future' : ends[0] <= today ? 'historical' : 'current';
        states.get(id).add(state);
    }
    return states;
}

function memoryFactReplacementTargets(relations) {
    const targets = new Map();
    for (const { superseded, superseding } of relations) {
        if (!targets.has(superseded.key)) targets.set(superseded.key, []);
        targets.get(superseded.key).push(superseding);
    }
    return targets;
}
function memoryFactReplacementReaches(targets, start, end) {
    const pending = [start], visited = new Set();
    while (pending.length) {
        const key = pending.pop();
        if (key === end) return true;
        if (visited.has(key)) continue;
        visited.add(key);
        for (const target of targets.get(key) || []) pending.push(target.key);
    }
    return false;
}
function memoryFactReplacementConflicts(targets, { superseded, superseding }) {
    return targets.get(superseded.key).some(other => memoryFactSingleSlotConflict(superseding, other)) ||
        memoryFactReplacementReaches(targets, superseding.key, superseded.key);
}
function memoryFactReplacementState(chat, query, now = Date.now()) {
    const temporal = memoryFactQueryMode(query), todayDate = new Date(now);
    const today = `${todayDate.getFullYear()}-${String(todayDate.getMonth() + 1).padStart(2, '0')}-${String(todayDate.getDate()).padStart(2, '0')}`;
    const records = temporal.mode === 'historical' ? new Map() : memoryFactRelationRecords(chat);
    const rows = memoryFactRelationRows(chat, records);
    let relations = memoryFactValidReplacementRelations(chat, records, rows)
        .filter(relation => !relation.effectiveDate || relation.effectiveDate <= today);
    const targets = memoryFactReplacementTargets(relations);
    relations = relations.filter(relation => !memoryFactReplacementConflicts(targets, relation));
    // Losing access to the correction does not make the old claim true again.
    // This is a veto only; never read an unavailable successor, even for its title.
    const unavailable = [];
    if (temporal.mode === 'current') {
        const byKey = new Map(rows.map(row => [row.key, row]));
        for (const edge of records.values()) {
            const old = byKey.get(edge.supersededKey);
            if (edge.decision !== 'changed' || !old || !edge.supersedingKey || byKey.has(edge.supersedingKey) ||
                edge.effectiveDate && edge.effectiveDate > today ||
                [edge.supersedingKey, edge.supersededKey].sort().join('|') !== edge.key) continue;
            unavailable.push(old);
        }
    }
    return { queryMode: temporal.mode, relations, unavailable, today, signature: autoMemoryFingerprint([temporal.mode, today, unavailable.map(row => row.key),
        relations.map(item => [item.key, item.superseding.key, item.superseded.key, item.effectiveDate, item.oldFavorited])]) };
}
function memoryFactSnapshot(chat, journal) {
    const owner = memoryFactOwner(chat), history = chat.history, journals = chat.memoryJournals;
    const stamp = memoryFactSourceStamp(chat, journal), metadata = JSON.stringify([journal.memoryFacts, journal.memoryFactRelations]);
    return () => [...(db.characters || []), ...(db.groups || [])].includes(chat) && memoryFactOwner(chat) === owner &&
        chat.history === history && chat.memoryJournals === journals && journals.includes(journal) &&
        memoryFactSourceStamp(chat, journal) === stamp &&
        JSON.stringify([journal.memoryFacts, journal.memoryFactRelations]) === metadata;
}
async function saveMemoryFactReview(chat, journal, action, fields, isCurrent = memoryFactSnapshot(chat, journal)) {
    const commit = async () => {
        if (!isCurrent()) throw Error('来源、标签或存档已变化，请重新打开事实核对');
        if (action !== 'remove' && !memoryFactJournalAllowed(chat, journal)) throw Error('来源尚未审核或已失效，请先核对原文');
        const key = action === 'relation' ? 'memoryFactRelations' : 'memoryFacts';
        const previous = journal[key], archive = chat.activeArchiveId;
        const entries = Array.isArray(previous) ? previous : [];
        let next;
        if (action === 'add') {
            if (entries.length >= 20) throw Error('每篇最多核对20条事实，请先移除不用的标签');
            next = [...entries, { ...memoryFactFields(chat, journal, fields), id: characterMemoId() }];
        } else if (action === 'remove') next = entries.filter(item => item.id !== fields.id);
        else if (action === 'relation') {
            if (!['coexist', 'changed', 'unresolved', ''].includes(fields.decision)) throw Error('请选择有效的关系');
            const pair = memoryFactReviewPair(chat, journal.id, fields.key);
            if (!pair || pair.stamp !== fields.stamp) throw Error('关联来源已变化，请重新核对');
            next = entries.filter(item => item.key !== fields.key);
            const records = memoryFactRelationRecords(chat);
            const priorRelation = records.get(pair.key);
            const at = Math.max(Date.now(), Number.isFinite(priorRelation?.at) ? priorRelation.at + 1 : 0);
            if (fields.decision === 'changed') {
                if (![pair.a.key, pair.b.key].includes(fields.supersedingKey) || ![pair.a.key, pair.b.key].includes(fields.supersededKey) ||
                    fields.supersedingKey === fields.supersededKey) throw Error('请明确选择哪条新事实替代哪条旧事实');
                const effectiveDate = memoryFactDate(fields.effectiveDate);
                records.delete(pair.key);
                const targets = memoryFactReplacementTargets(memoryFactValidReplacementRelations(chat, records));
                if (memoryFactReplacementReaches(targets, fields.supersedingKey, fields.supersededKey)) {
                    throw Error('这条更替会形成循环，请先撤销或改判已有关系');
                }
                const superseding = pair.a.key === fields.supersedingKey ? pair.a : pair.b;
                if (targets.get(fields.supersededKey)?.some(other => memoryFactSingleSlotConflict(superseding, other))) {
                    throw Error('同一条旧事实已经被另一个取值替代，请先核对已有关系，或标记待核实');
                }
                next.push({ key: pair.key, stamp: pair.stamp, decision: 'changed', owner: memoryFactOwner(chat),
                    supersedingKey: fields.supersedingKey, supersededKey: fields.supersededKey,
                    ...(effectiveDate ? { effectiveDate } : {}), at });
            } else next.push({ key: pair.key, stamp: pair.stamp, decision: fields.decision, owner: memoryFactOwner(chat), at });
            if (next.length > 60) throw Error('关系记录已达上限，请先撤销不用的确认');
        } else throw Error('未知的事实核对操作');
        journal[key] = next;
        const applied = JSON.stringify(next);
        try { await saveData(); }
        catch (error) {
            const restore = data => {
                const live = data?.memoryJournals?.find(item => item.id === journal.id);
                if (live && JSON.stringify(live[key]) === applied) { if (previous === undefined) delete live[key]; else live[key] = previous; }
            };
            if (chat.activeArchiveId === archive) restore(chat);
            restore(chat.archives?.find(item => item.id === archive)?.data);
            throw error;
        }
        return next;
    };
    const prior = memoryFactWrites.get(chat), task = prior ? prior.catch(() => {}).then(commit) : commit();
    memoryFactWrites.set(chat, task);
    const cleanup = () => { if (memoryFactWrites.get(chat) === task) memoryFactWrites.delete(chat); };
    task.then(cleanup, cleanup); return task;
}

function mountMemoryFactReview({ chat, journal, host, element, button, assertCurrent, focusPairKey }) {
    const panel = element('details', undefined, 'memory-fact-review'); panel.append(element('summary', '事实标签 / 新旧核对'));
    const body = element('div'); panel.append(body); host.append(panel);
    const render = () => {
        body.replaceChildren();
        const feedback = element('p'); feedback.setAttribute('role', 'status');
        let guard;
        try { assertCurrent(); guard = memoryFactSnapshot(chat, journal); if (!guard()) throw Error('来源已变化，请重新打开'); }
        catch (error) { body.append(element('p', error.message)); return; }
        const help = element('details'); help.append(element('summary', '核对规则'), element('p',
            '仅对方向明确且来源仍有效的人工确认更替关系调整当前事实检索；方向未确认、待核实或来源失效时不压制任何一方。生效日期选填，留空表示未知。事件日期不从日记生成时间推断，不改写原始日记、收藏或聊天提示词。'));
        body.append(help);
        const run = async (action, fields, target) => {
            target.disabled = true;
            try { assertCurrent(); await saveMemoryFactReview(chat, journal, action, fields, guard); assertCurrent(); render(); }
            catch (error) { feedback.textContent = error.message; target.disabled = false; }
        };
        for (const fact of (Array.isArray(journal.memoryFacts) ? journal.memoryFacts : []).filter(item => item && typeof item === 'object').slice(0, 20)) {
            const row = element('section'), valid = memoryFactValid(chat, journal, fact);
            row.append(element('pre', fact.fact), element('p', valid ?
                `${({ user: '用户', char: '角色', unknown: '主体未知' })[fact.subject]} · ${fact.attribute || '属性未知'} · ${fact.value || '取值未知'} · ${({ positive: '肯定', negative: '否定', unknown: '极性未知' })[fact.polarity]} · ${fact.period === 'range' ? fact.from + ' 至 ' + fact.to : fact.period === 'current' ? '人工确认当前状态' : '事件时间未知'}` : '来源或身份已变化，旧标签不参与核对'));
            row.append(element('small', `记忆创建：${fact.sourceRecordedAt == null ? '未知' : new Date(fact.sourceRecordedAt).toLocaleString()} · 标签确认：${new Date(fact.recordedAt).toLocaleString()}`),
                button('移除标签', event => run('remove', { id: fact.id }, event.currentTarget))); body.append(row);
        }
        const form = element('form'), inputs = {}; form.setAttribute('aria-label', '核对记忆事实');
        const input = (key, title, choices) => {
            const wrap = element('div'), label = element('label', title), control = element(choices ? 'select' : key === 'fact' ? 'textarea' : 'input');
            control.name = key; control.id = 'memory-fact-' + characterMemoId(); label.htmlFor = control.id;
            if (choices) for (const [value, text] of choices) { const option = element('option', text); option.value = value; control.append(option); }
            else { control.type = ['from', 'to'].includes(key) ? 'date' : 'text'; control.maxLength = key === 'fact' ? 600 : key === 'attribute' ? 80 : 200; }
            wrap.append(label, control); form.append(wrap); inputs[key] = control; return control;
        };
        input('fact', '事实原句（从本篇复制）').required = true;
        input('subject', '主体', [['unknown', '未知 / 其他人物'], ['user', '用户'], ['char', '角色']]);
        input('attribute', '属性（例如饮品偏好）'); input('value', '取值（例如茶）');
        input('polarity', '肯定或否定', [['unknown', '未知'], ['positive', '肯定'], ['negative', '否定']]);
        input('period', '事件时期', [['unknown', '未知'], ['current', '确认是当前状态'], ['range', '指定事件日期']]);
        input('from', '事件开始日期'); input('to', '事件结束日期');
        const dates = () => { for (const key of ['from', 'to']) { inputs[key].disabled = inputs.period.value !== 'range'; inputs[key].required = inputs.period.value === 'range'; } };
        inputs.period.onchange = dates; dates();
        const submit = element('button', '确认事实标签'); submit.type = 'submit'; form.append(submit);
        form.onsubmit = event => { event.preventDefault(); run('add', Object.fromEntries(Object.entries(inputs).map(([key, field]) => [key, field.value])), submit); };
        body.append(form);
        let suggestions = memoryFactSuggestions(chat, journal.id);
        if (focusPairKey) {
            const focused = memoryFactReviewPair(chat, journal.id, focusPairKey);
            if (focused) suggestions = [focused, ...suggestions.filter(pair => pair.key !== focusPairKey)];
            else body.append(element('p', '这对事实的来源已变化，请重新体检。'));
        }
        for (const pair of suggestions) {
            const row = element('section', undefined, 'memory-fact-pair'); row.append(element('p', pair.reason), element('pre', pair.a.fact + '\n↔\n' + pair.b.fact));
            const currentKey = pair.a.journalId === journal.id ? pair.a.key : pair.b.key;
            const status = pair.decision === 'changed' && !pair.directionConfirmed ? '方向未确认（旧记录）' :
                pair.directionConfirmed ? (pair.relation.supersedingKey === currentKey ? '本篇替代对方' : '对方替代本篇') +
                    (pair.effectiveDate ? ` · 生效日期：${pair.effectiveDate}` : ' · 生效日期未知') :
                    ({ coexist: '保留并存', unresolved: '存在矛盾，待核实' }[pair.decision] || '未确认');
            row.append(element('p', '已确认关系：' + status));
            if (pair.decision === 'changed' && !pair.directionConfirmed)
                row.append(element('p', '这条旧记录没有保存替代方向；重新选择后才会影响当前事实检索。'));
            const dateLabel = element('label', '生效日期（选填）'), dateInput = element('input');
            dateInput.type = 'date'; dateInput.value = pair.effectiveDate || ''; dateInput.setAttribute('aria-label', '生效日期（选填）');
            dateLabel.append(dateInput); row.append(dateLabel);
            const saveDirection = (supersedingKey, supersededKey, target) => run('relation', { key: pair.key, stamp: pair.stamp,
                decision: 'changed', supersedingKey, supersededKey, effectiveDate: dateInput.value }, target);
            row.append(button('本篇替代对方', event => saveDirection(currentKey, currentKey === pair.a.key ? pair.b.key : pair.a.key, event.currentTarget)),
                button('对方替代本篇', event => saveDirection(currentKey === pair.a.key ? pair.b.key : pair.a.key, currentKey, event.currentTarget)));
            for (const [decision, label] of [['coexist', '保留并存'], ['unresolved', '标记待核实'], ['', '撤销关系确认']])
                row.append(button(label, event => run('relation', { key: pair.key, stamp: pair.stamp, decision }, event.currentTarget)));
            body.append(row);
        }
        body.append(feedback);
    };
    panel.addEventListener('toggle', () => { if (panel.open) render(); });
}
