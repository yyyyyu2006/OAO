// 向量记忆的派生管理界面。原始聊天和总结提示词保持原样。
function memoryLibrarySnapshot(chat) {
    const archive = chat.activeArchiveId, history = chat.history, journals = chat.memoryJournals;
    return () => chat.activeArchiveId === archive && chat.history === history && chat.memoryJournals === journals &&
        [...(db.characters || []), ...(db.groups || [])].includes(chat);
}

const memoryOptionSaves = new WeakSet();
async function saveMemoryOptions(chat, next) {
    if (memoryOptionSaves.has(chat)) throw new Error('记忆设置正在保存，请稍后再试。');
    if (getCurrentAutoMemoryChat() !== chat) throw new Error('聊天已切换，请重新打开。');
    const before = chat.autoMemorySettings, archiveId = chat.activeArchiveId;
    const history = chat.history, type = currentChatType;
    memoryOptionSaves.add(chat);
    if (next === undefined) delete chat.autoMemorySettings;
    else chat.autoMemorySettings = next;
    try {
        await saveData();
    } catch (error) {
        // saveData mirrors the live settings into the archive before its transaction.
        // Only undo our own write, never an intervening edit or a newly opened archive.
        const restore = target => {
            if (!target || (target.autoMemorySettings !== next &&
                JSON.stringify(target.autoMemorySettings) !== JSON.stringify(next))) return;
            if (before === undefined) delete target.autoMemorySettings;
            else target.autoMemorySettings = before;
        };
        if (chat.activeArchiveId === archiveId) restore(chat);
        restore(chat.archives?.find(item => item.id === archiveId)?.data);
        if (error?.name === 'DataConflictError') throw error;
        throw new Error('记忆设置未保存，请检查存储空间后重试。');
    } finally {
        memoryOptionSaves.delete(chat);
    }
    if (currentChatType !== type || getCurrentAutoMemoryChat() !== chat ||
        chat.activeArchiveId !== archiveId || chat.history !== history || chat.autoMemorySettings !== next) return false;
    renderAutoMemoryStatus();
    return true;
}

// Journal and memory settings expose the same archive preference. No form
// submission, indexing job or model request is made by the switch itself.
function mountSmartMemoryControl(root, onSaved) {
    const label = document.createElement('label'), title = document.createElement('span');
    const input = document.createElement('input'), hint = document.createElement('p');
    label.className = 'panel-switch-row memory-setting-switch';
    title.textContent = '智能记忆';
    input.className = 'panel-switch'; input.type = 'checkbox';
    input.setAttribute('role', 'switch');
    hint.id = root.id + '-status'; hint.setAttribute('role', 'status');
    input.setAttribute('aria-describedby', hint.id);
    label.append(title, input); root.append(label, hint);
    let target, current;
    root.sync = chat => {
        target = chat;
        current = memoryLibrarySnapshot(chat);
        const active = smartMemoryActive(chat.autoMemorySettings);
        input.checked = active;
        if (!active) {
            const raw = chat.autoMemorySettings;
            const existing = [raw?.eventRecallMode === 'on' && '事件记忆', raw?.enabled === true && '自动总结',
                raw?.vectorSearchEnabled === true && '向量检索'].filter(Boolean);
            hint.textContent = '按需把本存档的相关原话和日记发给模型。自动总结、向量检索使用已配置的接口，可能计费。' +
                (existing.length ? ' 手动已开：' + existing.join('、') + '。' : '');
            return;
        }
        const settings = getAutoMemorySettings(chat);
        const manual = Array.isArray(settings.smartMemory.manual) ? settings.smartMemory.manual : [];
        const state = (key, name) => settings[key] ? name : name + (manual.includes(key) && !chat.autoMemorySettings[key] ? '已关闭' : '待配置');
        hint.textContent = ['事件记忆', state('enabled', '自动总结'), state('vectorSearchEnabled', '向量检索')].join(' · ');
    };
    input.addEventListener('change', async () => {
        const chat = target, isCurrent = current, on = input.checked;
        if (!chat || !isCurrent() || getCurrentAutoMemoryChat() !== chat) {
            input.checked = !on; hint.textContent = '聊天或存档已切换，请重新打开。'; return;
        }
        const focused = input.matches(':focus-visible');
        input.disabled = true;
        try {
            const before = getAutoMemorySettings(chat);
            if (!await saveMemoryOptions(chat, smartMemorySettings(chat.autoMemorySettings, on)) ||
                !root.isConnected || target !== chat || !isCurrent()) return;
            root.sync(chat);
            onSaved?.(before, getAutoMemorySettings(chat));
        } catch (error) {
            if (target === chat && isCurrent()) {
                root.sync(chat);
                showToast(error.message);
            }
        } finally {
            input.disabled = false;
            if (focused && document.activeElement === document.body && target === chat && isCurrent()) input.focus({ preventScroll: true });
        }
    });
}

function memoryVectorSourcePreview(chat, hit, snapshot) {
    if (!snapshot || snapshot !== vectorSourceFingerprint(chat)) return '来源或设置已变化，请重新检索；此处不展示旧正文。';
    const source = getVectorMemoryCandidates(chat).find(item => item.id === hit.id);
    if (!source) return '来源已不可用，原文未恢复。';
    const excerpts = (hit.candidateRanges || []).filter(range => Number.isInteger(range.start) && Number.isInteger(range.end) && range.start >= 0 && range.end <= source.content.length && range.end > range.start)
        .map(range => `清洗后正文 ${range.start}–${range.end}：\n${source.content.slice(range.start, range.end)}`);
    const ids = typeof VectorMemoryTools !== 'undefined' ? VectorMemoryTools.sourceIds(source, chat) : [];
    const originals = (chat.history || []).flatMap((message, index) => ids.includes(message.id) &&
        !message.isWithdrawn && !message.isHidden && !message.isContextDisabled && !message.isThinking ?
        [`第 ${index + 1} 楼 · ${message.role}\n${getVectorMemoryMessageText(chat, message)}`] : []);
    return [...excerpts, ...originals].join('\n\n') || '没有可定位的来源片段。';
}
async function readMemoryRecallSource(chat, type, reference, assertCurrent) {
    const archiveId = chat.activeArchiveId || 'default';
    const table = type === 'group' ? dexieDB?.groups : dexieDB?.characters;
    let timer;
    let saved;
    try {
        saved = await Promise.race([table?.get(chat.id), new Promise(resolve => { timer = setTimeout(resolve, 1000); })]);
    } finally { clearTimeout(timer); }
    assertCurrent();
    if (!saved || (saved.activeArchiveId || 'default') !== archiveId ||
        ![saved, chat].every(owner => getAutoMemorySettings(owner).vectorSearchEnabled)) return null;
    const persisted = saved;
    const readableJournal = (owner, source) => source && !source.localOnly && source.useContext !== false &&
        !source.vectorSupersededBy && source.qualityReview?.status !== 'pending' &&
        memoryJournalSourcesAllowed(owner, source) && (!source.autoMemory || getAutoMemoryState(owner).validIds.has(source.id));
    const currentMessages = (history, hashes) => {
        const messages = new Map((history || []).map(message => [message.id, message]));
        return hashes.every(({ id, hash }) => {
            const live = messages.get(id);
            return live && !live.isHidden && !live.isWithdrawn && !live.isContextDisabled &&
                isAutoMemoryFloor(live) && autoMemoryMessageHash(live) === hash;
        });
    };
    let source;
    if (reference.derivedHistory) {
        const candidates = await getVectorMemoryCandidatesCooperative(chat, assertCurrent);
        assertCurrent();
        source = candidates.find(item => item.derivedHistory && String(item.id) === reference.id);
        if (!source || !currentMessages(chat.history, source.sourceHashes) || !currentMessages(persisted.history, source.sourceHashes)) return null;
    } else {
        source = (chat.memoryJournals || []).find(item => String(item.id) === reference.id);
        const savedSource = (persisted.memoryJournals || []).find(item => String(item.id) === reference.id);
        if (!readableJournal(chat, source) || !readableJournal(persisted, savedSource) ||
            memoryRecallSourceRevision(savedSource) !== reference.revision) return null;
    }
    return source && memoryRecallSourceRevision(source) === reference.revision ? source : null;
}

function memorySummaryDependencies(chat, start, end) {
    const ids = new Set((chat.history || []).slice(start - 1, end).map(message => message.id));
    const journals = (chat.memoryJournals || []).filter(journal => journal.autoMemory);
    const matches = new Set(journals.filter(journal => journal.autoMemory.sources?.some(source => ids.has(source.id))).map(journal => journal.id));
    const parents = new Map();
    for (const journal of journals) for (const child of journal.autoMemory.children || []) {
        if (!parents.has(child.id)) parents.set(child.id, []);
        parents.get(child.id).push(journal.id);
    }
    for (const id of matches) for (const parent of parents.get(id) || []) matches.add(parent);
    return journals.filter(journal => matches.has(journal.id));
}
function memorySummarySourceMessages(chat, journal) {
    const ids = new Set(journal.autoMemory?.sources?.map(s => s.id) || []), start = journal.range?.start || 0, end = journal.range?.end || 0;
    return (chat.history || []).map((message,index) => ({ message, floor:index+1 }))
        .filter(({message,floor}) => (ids.size ? ids.has(message.id) : start > 0 && floor >= start && floor <= end) &&
            ['user','assistant'].includes(message.role) && !message.isWithdrawn && !message.isHidden && !message.isContextDisabled && !message.isThinking && !message.isStatusUpdate);
}
function memorySummarySentenceLinks(chat, journal) {
    const sourceMessages = memorySummarySourceMessages(chat, journal), normalize = text => String(text || '').replace(/\s+/g, '');
    const rows = String(journal.content || '').slice(0,24000).split(/(?<=[。！？!?\n])/u).map(s => s.trim()).filter(Boolean).slice(0,80).map(sentence => {
        const text = normalize(sentence);
        return { sentence, text, matches: [] };
    });
    let truncatedSourceCount = 0;
    for (const { message, floor } of sourceMessages) {
        const content = String(message.content || '');
        if (content.length > 12000) truncatedSourceCount++;
        const sourceText = normalize(content.slice(0, 12000));
        for (const row of rows) if (row.text.length >= 4 && row.matches.length < 5 && sourceText.includes(row.text))
            row.matches.push({ id: message.id, floor });
    }
    return rows.map(({ sentence, matches }) => ({ sentence, matches }));
}
function memorySummaryFidelity(chat,journal) {
    const ids=new Set(journal.autoMemory?.sources?.map(s=>s.id)||[]),range=journal.range||{};
    const sources=journal.manualMergeSources?.length?journal.manualMergeSources:(chat.history||[]).filter((m,i)=>(ids.size?ids.has(m.id):range.start>0&&i>=range.start-1&&i<range.end)&&['user','assistant'].includes(m.role)&&!m.isHidden&&!m.isWithdrawn&&!m.isContextDisabled);
    const warnings=[],summary=String(journal.content||''),seen=new Set(); let warningCount=0, truncatedSourceCount=0;
    const addWarning = warning => { warningCount++; if (warnings.length < 30) warnings.push(warning); };
    for(const source of sources){
        const content=String(source.content||''),raw=content.slice(0,12000),dates=raw.match(/\d{4}[-年/]\d{1,2}[-月/]\d{1,2}日?/g)||[];
        if(content.length>12000){truncatedSourceCount++;addWarning(`来源超过12000字，仅检查前12000字：${source.id||source.title||'未命名来源'}`);}
        for(const date of dates)if(!summary.includes(date)&&!seen.has(date)){addWarning('日期未逐字保留：'+date);seen.add(date);}
        for(const sentence of raw.split(/(?<=[。！？\n])/).filter(x=>/答应|约定|承诺|未完成|还没|改期|取消/.test(x)))if(!summary.includes(sentence.trim()))addWarning('请核对约定／待办：'+sentence.trim().slice(0,120));
    }
    return {rawCount:sources.length,checkedSourceCount:sources.length,truncatedSourceCount,warnings,warningCount,warningsTruncated:warningCount>warnings.length,
        verified:false,layer:journal.source==='character-memo'?'稳定事实':/临时|计划|约定/.test(journal.category||'')?'临时状态／计划':'事件摘要'};
}
function memoryLibraryGroups(journals, size = 6) {
    const categories = new Map();
    for (const journal of journals) {
        const key = journal.category || '未分类';
        if (!categories.has(key)) categories.set(key, []);
        categories.get(key).push(journal);
    }
    const groups = [];
    for (const [category, items] of categories) {
        items.sort((a, b) => String(a.timeline || '').localeCompare(String(b.timeline || ''), 'zh-CN', { numeric: true }) || a.createdAt - b.createdAt);
        for (let i = 0; i < items.length; i += size) groups.push({ category, sources: items.slice(i, i + size) });
    }
    return groups;
}
function memoryLibraryCanMerge(chat, journal, validIds) {
    return !journal.vectorSupersededBy && journal.qualityReview?.status !== 'pending' &&
        (!journal.autoMemory || (validIds || getAutoMemoryState(chat).validIds).has(journal.id)) &&
        (typeof memoryJournalSourcesAllowed !== 'function' || memoryJournalSourcesAllowed(chat, journal));
}
function memoryLibraryNormalizeText(value) {
    return value.toLocaleLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
}
function memoryLibraryTextProfile(value) {
    const text = memoryLibraryNormalizeText(value);
    const grams = new Set();
    for (let index = 0; index + 2 < text.length; index++) grams.add(text.slice(index, index + 3));
    return { text, grams };
}
function memoryLibraryTextSimilarity(left, right) {
    const { text: a, grams: leftGrams } = left;
    const { text: b, grams: rightGrams } = right;
    if (Math.min(a.length, b.length) < 24) return 0;
    if (a.includes(b) || b.includes(a)) return Math.min(a.length, b.length) / Math.max(a.length, b.length);
    let shared = 0;
    for (const gram of leftGrams) if (rightGrams.has(gram)) shared++;
    return shared / (leftGrams.size + rightGrams.size - shared);
}
function memoryLibraryInspectionCandidates(chat, now = Date.now()) {
    const journals = (chat.memoryJournals || []).filter(item => item && typeof item.content === 'string' &&
        item.qualityReview?.status !== 'pending' && !item.vectorSupersededBy &&
        (item.source !== 'sillytavern' || item.bridgeReview?.status === 'approved'));
    const duplicates = [];
    const firstByText = new Map();
    for (const journal of journals) {
        const normalized = memoryLibraryNormalizeText(journal.content);
        if (!normalized) continue;
        const first = firstByText.get(normalized);
        if (first) {
            duplicates.push({ a: first, b: journal, score: 1 });
            if (duplicates.length === 30) break;
        } else firstByText.set(normalized, journal);
    }
    const recent = duplicates.length < 30
        ? journals.slice(-500).map(journal => ({ journal, profile: memoryLibraryTextProfile(journal.content) }))
        : [];
    for (let left = 0; left < recent.length; left++) for (let right = left + 1; right < recent.length; right++) {
        const a = recent[left], b = recent[right];
        if (a.profile.text === b.profile.text) continue;
        const score = memoryLibraryTextSimilarity(a.profile, b.profile);
        if (score >= 0.72) duplicates.push({ a: a.journal, b: b.journal, score });
    }
    duplicates.sort((a, b) => b.score - a.score);
    const conflicts = typeof memoryFactInspectionSuggestions === 'function' ? memoryFactInspectionSuggestions(chat) : [];
    const dormant = journals.filter(journal => !journal.isFavorited && journal.isPermanent !== true)
        .map(journal => {
            const recalled = Number.isFinite(journal.lastRecalledAt) && journal.lastRecalledAt > 0;
            return { journal, recalled, referenceAt: recalled ? journal.lastRecalledAt : journal.createdAt };
        })
        .filter(({ referenceAt }) => Number.isFinite(referenceAt) && referenceAt > 0 &&
            now - referenceAt >= 90 * 24 * 60 * 60 * 1000)
        .sort((a, b) => a.referenceAt - b.referenceAt);
    return { duplicates: duplicates.slice(0, 30), conflicts: conflicts.slice(0, 30), dormant: dormant.slice(0, 50), fuzzyLimited: journals.length > 500 };
}
async function saveLibraryMemory(chat, fields, { existing = null, sources = [], isCurrent = memoryLibrarySnapshot(chat) } = {}) {
    if (!isCurrent()) throw new Error('存档已切换，请重新打开记忆管理');
    const content = String(fields.content || '').trim(), title = String(fields.title || '').trim();
    if (!title || !content) throw new Error('请填写标题和记忆正文');
    const archiveId = chat.activeArchiveId;
    const before = (chat.memoryJournals || []).slice();
    if (existing && !before.includes(existing) ||
        sources.some(source => !before.includes(source) || !memoryLibraryCanMerge(chat, source))) {
        throw new Error('来源记忆已变化，请重新打开');
    }
    const id = existing?.id || `manual_${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}_${Math.random().toString(36).slice(2, 9)}`}`;
    const lastRecalledAt = sources.map(source => source.lastRecalledAt ?? source.createdAt).filter(value => Number.isFinite(value) && value > 0).reduce((latest, value) => Math.max(latest, value), 0);
    const journal = { ...(existing || {}), id, title, content, category: String(fields.category || '').trim(),
        timeline: String(fields.timeline || '').trim(), createdAt: existing?.createdAt || Date.now(), updatedAt: Date.now(),
        range: existing?.range || { start: 0, end: 0 }, isFavorited: existing?.isFavorited ?? true, manualMemory: true };
    if (sources.length) {
        journal.isPermanent = sources.some(source => source.isPermanent === true);
        journal.recallCount = Math.max(0, ...sources.map(source => Number.isInteger(source.recallCount) && source.recallCount >= 0 ? source.recallCount : 0));
        if (lastRecalledAt) journal.lastRecalledAt = lastRecalledAt;
    } else if (!existing) {
        journal.isPermanent = false; journal.recallCount = 0; journal.lastRecalledAt = journal.createdAt;
    }
    if (sources.length) journal.manualMergeSources = sources.map(source => JSON.parse(JSON.stringify({ id: source.id, title: source.title, content: source.content,
        category: source.category || '', timeline: source.timeline || '', createdAt: source.createdAt, range: source.range,
        source: source.source, bridgeReview: source.bridgeReview, externalSceneId: source.externalSceneId, isFavorited: source.isFavorited,
        characterMemoId: source.characterMemoId, characterMemoReference: source.characterMemoReference,
        autoMemory: source.autoMemory, qualityReview: source.qualityReview ?? null, manualMergeSources: source.manualMergeSources,
        isPermanent: source.isPermanent === true, lastRecalledAt: source.lastRecalledAt, recallCount: source.recallCount,
        memorySourceTarget: { chatId: chat.id, archiveId: String(archiveId || 'default') } })));
    const next = before.filter(item => item.id !== id).map(item => sources.includes(item) ? { ...item, vectorSupersededBy: id } : item);
    next.push(journal);
    const changes = new Map(next.filter(item => !before.includes(item)).map(item => [item.id,
        { applied: JSON.stringify(item), original: before.find(previous => previous.id === item.id) }]));
    chat.memoryJournals = next;
    try { await saveData(); }
    catch (error) {
        const restore = data => {
            if (!Array.isArray(data?.memoryJournals)) return;
            data.memoryJournals = data.memoryJournals.flatMap(item => {
                const change = changes.get(item.id);
                if (!change || JSON.stringify(item) !== change.applied) return [item];
                return change.original ? [change.original] : [];
            });
        };
        if (chat.activeArchiveId === archiveId) restore(chat);
        restore(chat.archives?.find(item => item.id === archiveId)?.data);
        throw error;
    }
    return journal;
}

function memoryLibraryLocalDay(timestamp) {
    if (timestamp == null || timestamp === '') return '';
    const date = new Date(timestamp);
    if (!Number.isFinite(date.getTime())) return '';
    return [String(date.getFullYear()).padStart(4,'0'), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
}

async function deleteLibraryMemory(chat, journal, { isCurrent = memoryLibrarySnapshot(chat) } = {}) {
    if (!isCurrent() || !chat.memoryJournals?.includes(journal)) throw new Error('存档或记忆已变化，请重新打开记忆管理');
    if (journal.manualMergeSources?.length) return undoLibraryMemoryMerge(chat, journal, { isCurrent });
    const archiveId = chat.activeArchiveId, previous = chat.memoryJournals;
    const next = previous.filter(item => item !== journal);
    const applied = next.slice(), originalIndex = previous.indexOf(journal);
    chat.memoryJournals = next;
    try { await saveData(); }
    catch (error) {
        const restore = data => {
            const rows = data?.memoryJournals;
            if (!Array.isArray(rows) || rows.some(item => item.id === journal.id)) return;
            if (rows === next && rows.length === applied.length && rows.every((item, i) => item === applied[i])) {
                data.memoryJournals = previous; return;
            }
            // Restore only this deletion, keeping later edits and their ordering.
            const restored = rows.slice();
            const following = previous.slice(originalIndex + 1).find(item => restored.some(row => row.id === item.id));
            const position = following ? restored.findIndex(item => item.id === following.id) : Math.min(originalIndex, restored.length);
            restored.splice(position, 0, journal); data.memoryJournals = restored;
        };
        if (chat.activeArchiveId === archiveId) restore(chat);
        restore(chat.archives?.find(item => item.id === archiveId)?.data);
        throw error;
    }
    return next;
}

function queryMemoryLibrary(journals, { query = '', category = '', source = '', status = '', from = '', to = '', page = 0, pageSize = 20, states = new Map(), focusId } = {}) {
    const terms = String(query).toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
    const day = value => { const match = String(value || '').match(/\d{4}-\d{2}-\d{2}/); return match ? match[0] : ''; };
    const matches = journals.filter(journal => {
        const actualSource = journal.source === 'sillytavern' ? 'sillytavern' : journal.source === 'character-memo' ? 'character-memo' : journal.autoMemory ? 'summary' : 'manual';
        const actualStatus = journal.qualityReview?.status === 'pending' ? 'review' : journal.vectorSupersededBy ? 'superseded' : states.get(journal.id) || 'pending';
        const stamp = day(journal.timeline) || memoryLibraryLocalDay(journal.createdAt);
        const text = `${journal.title || ''}\n${journal.content || ''}\n${journal.timeline || ''}`.toLocaleLowerCase();
        return (!category || (journal.category || '未分类') === category) && (!source || source === actualSource) && (!status || status === actualStatus) &&
            (!from || stamp && stamp >= from) && (!to || stamp && stamp <= to) && terms.every(term => text.includes(term));
    }).sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
    pageSize = Math.max(1, Math.min(100, Math.floor(Number(pageSize) || 20)));
    if (focusId !== undefined) {
        const index = matches.findIndex(journal => journal.id === focusId);
        if (index >= 0) page = Math.floor(index / pageSize);
    }
    const pages = Math.max(1, Math.ceil(matches.length / pageSize)); page = Math.max(0, Math.min(pages - 1, Math.floor(Number(page) || 0)));
    return { items: matches.slice(page * pageSize, (page + 1) * pageSize), total: matches.length, pages, page };
}
function memoryLibraryMemoState(chat, note) {
    const settings=characterMemoSettings(chat);
    if(note.status==='pending')return 'review';
    if(note.status==='superseded'||note.status==='done')return note.status;
    if(note.localOnly)return 'local-only';
    if(!characterMemoSourceValid(chat,note))return 'source-invalid';
    if(!characterMemoPrivacyAllowed(chat,note.fact+' '+(note.content||'')))return 'private';
    if(!characterMemoAt(note))return note.validFrom>Date.now()?'future':'expired';
    if(!settings.enabled||!settings.useContext||note.useContext===false)return 'paused';
    return note.status==='approved'?'valid':'review';
}
function queryMemoryLibraryMemos(chat, options={}) {
    const notes=queryCharacterMemoRecords(chat).filter(note => !options.matchesEffective || options.matchesEffective('memo:' + note.id));
    const states=new Map(notes.map(note=>[note.id,memoryLibraryMemoState(chat,note)]));
    const byId=new Map(notes.map(note=>[note.id,note]));
    const result=queryMemoryLibrary(notes.map(note=>({id:note.id,source:'character-memo',title:note.fact,
        content:[note.content,...(note.topics||[])].filter(Boolean).join('\n'),category:note.category,
        createdAt:note.recordedAt??note.createdAt})),{...options,source:'character-memo',states});
    return {...result,items:result.items.map(item=>byId.get(item.id))};
}
function inspectMemoryMerge(sources) {
    const warnings = [], texts = new Map(), titles = new Map();
    for (const source of sources) {
        const text = String(source.content || '').replace(/\s+/g, '').trim();
        if (text && texts.has(text)) warnings.push(`“${source.title || source.id}”与“${texts.get(text)}”正文重复`);
        else if (text) texts.set(text, source.title || source.id);
        const key = String(source.title || '').trim();
        if (key && titles.has(key) && titles.get(key).content !== source.content) warnings.push(`同名记忆“${key}”内容不同，请核对人物、日期与事件`);
        else titles.set(key, source);
    }
    const timelines = new Set(sources.map(source => source.timeline).filter(Boolean));
    if (timelines.size > 1) warnings.push('来源包含不同剧情时间，请对照日期，避免把多次事件当成同一次');
    return warnings;
}
async function undoLibraryMemoryMerge(chat, merged, { isCurrent = memoryLibrarySnapshot(chat) } = {}) {
    if (!isCurrent() || !(chat.memoryJournals || []).includes(merged)) throw new Error('存档或合并记忆已变化，请重新打开');
    if (!merged.manualMergeSources?.length || merged.vectorSupersededBy) throw new Error('该记忆无法撤销，请先处理后续合并');
    const before = chat.memoryJournals, archiveId = chat.activeArchiveId;
    const next = before.filter(item => item !== merged).map(item => {
        if (item.vectorSupersededBy !== merged.id) return item;
        const restored = { ...item }; delete restored.vectorSupersededBy; return restored;
    });
    const changes = new Map(before.filter(item => !next.includes(item)).map(item => [item.id, item]));
    const applied = new Map(next.filter(item => changes.has(item.id)).map(item => [item.id, JSON.stringify(item)]));
    chat.memoryJournals = next;
    try { await saveData(); }
    catch (error) {
        const restore = target => {
            if (!Array.isArray(target?.memoryJournals)) return;
            target.memoryJournals = target.memoryJournals.map(item => {
                const old = changes.get(item.id);
                return old && applied.get(item.id) === JSON.stringify(item) ? old : item;
            });
            if (!target.memoryJournals.some(item => item.id === merged.id)) target.memoryJournals.push(merged);
        };
        if (chat.activeArchiveId === archiveId) restore(chat);
        restore(chat.archives?.find(item => item.id === archiveId)?.data);
        throw error;
    }
    return next;
}

function memoryLibraryCacheScopes(rows, chat, type, activeScope) {
    return rows.flatMap(row => {
        let scope; try { scope = JSON.parse(row.id); } catch (_) { return []; }
        if (!Array.isArray(scope) || scope.length !== 4 || scope[0] !== type || scope[1] !== chat.id) return [];
        return [{ ...row, archiveId: scope[2], current: row.id === activeScope }];
    });
}

async function memoryLibraryMigrationPreview(chat, type) {
    const api = vectorMemoryApiFingerprint(resolveVectorMemoryApi()), snapshot = JSON.stringify(chat);
    const guard = () => { if (JSON.stringify(chat) !== snapshot || vectorMemoryApiFingerprint(resolveVectorMemoryApi()) !== api) throw Error('存档或向量配置已变化，请刷新预览'); };
    const scopes = typeof VectorIndexStore !== 'undefined' ? memoryLibraryCacheScopes(await VectorIndexStore.listScopes(), chat, type, '') : [];
    guard();
    const active = chat.activeArchiveId || 'default';
    const archives = new Map((chat.archives || []).map(archive => [archive.id, archive]));
    if (!archives.has(active)) archives.set(active, { id: active, name: '当前存档' });
    for (const row of scopes) if (!archives.has(row.archiveId)) archives.set(row.archiveId, { id: row.archiveId, name: '旧存档（原文不可用）', unavailable: true });
    const result = [];
    for (const [archiveId, archive] of archives) {
        const target = { ...chat, ...(archiveId === active ? {} : archive.data || {}), activeArchiveId: archiveId, autoMemorySettings: chat.autoMemorySettings };
        if (archiveId !== active) { target.history = archive.data?.history || []; target.memoryJournals = archive.data?.memoryJournals || []; target.memoryVectorIndex = archive.data?.memoryVectorIndex || {}; }
        const scope = VectorMemoryTools.indexScope(target, api, type), matching = scopes.filter(row => row.archiveId === archiveId);
        if (getAutoMemorySettings(chat).vectorExternalIndex && typeof VectorIndexStore !== 'undefined') {
            const stored = await VectorIndexStore.read(scope); guard();
            target.memoryVectorIndex = { ...target.memoryVectorIndex, ...stored.index };
        }
        const preview = archive.unavailable ? null : getVectorMemoryIndexPreview(target);
        result.push({ archiveId, name: archive.name || archiveId, active: archiveId === active, unavailable: Boolean(archive.unavailable),
            currentChunks: matching.filter(row => row.id === scope).reduce((n, row) => n + row.chunkCount, 0),
            oldVersions: matching.filter(row => row.id !== scope).length, oldChunks: matching.filter(row => row.id !== scope).reduce((n, row) => n + row.chunkCount, 0),
            totalSources: preview?.totalSources || 0, newChunks: preview?.newChunks || 0, reusedChunks: preview?.reusedChunks || 0 });
    }
    guard(); return result;
}

function openMemoryLibrary() {
    const type = currentChatType;
    const chat = (type === 'private' ? db.characters : db.groups).find(item => item.id === currentChatId);
    if (!chat || document.querySelector('body > .feature-dialog.memory-library')) return;
    let isCurrent = memoryLibrarySnapshot(chat), closed = false;
    const jobs = new Set();
    const overlay = document.createElement('div'); overlay.className = 'feature-dialog memory-library';
    overlay.innerHTML = '<div class="feature-dialog-card"><header><strong>记忆管理</strong><button type="button" data-action="close">关闭</button></header><div class="memory-library-toolbar"><button type="button" data-action="add">添加</button><button type="button" data-action="integrate" aria-label="整合记忆" title="整合记忆">整合</button><button type="button" data-action="index" aria-label="继续建立记忆索引" title="继续建立记忆索引">继续</button><button type="button" data-action="rebuild" aria-label="重建记忆索引" title="重建记忆索引">重建</button><button type="button" data-action="pause" disabled>暂停</button><label><span class="sr-only">分类</span><select class="memory-library-filter" aria-label="分类"><option value="">全部分类</option></select></label></div><p class="memory-library-status" aria-live="polite"></p><div class="memory-library-list"></div><div class="memory-library-groups"></div></div>';
    const list = overlay.querySelector('.memory-library-list'), status = overlay.querySelector('.memory-library-status');
    const filter = overlay.querySelector('.memory-library-filter');
    const selection = new Set();
    let page = 0, indexJob = null;
    const stateLabels = { valid: '有效', pending: '待建立 / 续建', changed: '来源或模型改变', missing: '来源已移除', dimension: '维度不匹配', superseded: '已合并', review: '待质量审阅' };
    const memoStateLabels={valid:'可用于对话',review:'待审核',paused:'已暂停',expired:'已到期',future:'尚未生效','local-only':'仅本地查看','source-invalid':'原话不可用',private:'隐私排除',done:'已完成',superseded:'已更正'};
    const assertCurrent = () => { if (closed || !isCurrent()) throw new Error('存档或记忆已变化，请重新打开记忆管理'); };
    const element = (tag, text, className) => { const el = document.createElement(tag); if (text !== undefined) el.textContent = text; if (className) el.className = className; return el; };
    const button = (text, callback) => { const el = element('button', text); el.type = 'button'; el.onclick = callback; return el; };
    const actions = (className, ...buttons) => {
        const row = element('div', undefined, className);
        row.append(...buttons);
        return row;
    };
    const primary = control => { control.classList.add('memory-diag-primary'); return control; };
    const toolbar = overlay.querySelector('.memory-library-toolbar');
    const panel = toolbar.parentElement;
    const selectText = element('span', '多选');
    const select = button(undefined, () => {
        try { assertCurrent(); } catch (error) { showToast(error.message); return; }
        const selecting = panel.classList.toggle('draft-memory-selecting');
        select.setAttribute('aria-pressed', String(selecting));
        selectText.textContent = selecting ? '完成' : '多选';
        refresh();
    });
    select.dataset.action = 'select';
    select.dataset.icon = 'list-checks';
    select.append(selectText);
    select.setAttribute('aria-pressed', 'false');
    toolbar.prepend(select);
    const inspectButton = button('记忆体检', () => {
        try { assertCurrent(); } catch (error) { status.textContent = error.message; return; }
        const candidates = memoryLibraryInspectionCandidates(chat);
        inspection.replaceChildren();
        inspection.hidden = false;
        const showJournal = (journal, focusPairKey) => {
            try { assertCurrent(); } catch (error) { status.textContent = error.message; return; }
            filter.value = ''; sourceFilter.value = ''; stateFilter.value = ''; decayFilter.value = ''; effectiveFilter.value = '';
            from.value = ''; to.value = ''; search.value = '';
            page = 0; refresh(journal.id);
            requestAnimationFrame(() => {
                try { assertCurrent(); } catch (error) { status.textContent = error.message; return; }
                const card = [...list.querySelectorAll('[data-memory-id]')].find(item => item.dataset.memoryId === journal.id);
                if (!card) return;
                const presentation = card.memoryPresentation;
                if (presentation.openReader) {
                    presentation.openReader({ showSource: true, focusPairKey });
                    return;
                }
                presentation.openInlineSource(focusPairKey);
                card.scrollIntoView({ block: 'center', behavior: 'smooth' });
            });
        };
        const section = (title, rows, renderRow, empty) => {
            const group = element('section', undefined, 'memory-library-card');
            group.append(element('h3', title));
            if (!rows.length) group.append(element('p', empty, 'feature-help'));
            for (const row of rows) renderRow(group, row);
            inspection.append(group);
        };
        section('疑似重复，可进入手动合并', candidates.duplicates, (group, pair) => {
            const row = element('article');
            row.append(element('p', pair.a.title + ' ↔ ' + pair.b.title + ' · 词法相似度 ' + Math.round(pair.score * 100) + '%'));
            row.append(button('选择两条并进入手动合并', () => {
                try { assertCurrent(); } catch (error) { status.textContent = error.message; return; }
                const validIds = getAutoMemoryState(chat).validIds;
                if (![pair.a, pair.b].every(journal => chat.memoryJournals.includes(journal) && memoryLibraryCanMerge(chat, journal, validIds))) {
                    status.textContent = '候选已变化或无法合并，请重新体检。';
                    return;
                }
                selection.clear();
                selection.add(pair.a.id); selection.add(pair.b.id);
                panel.classList.add('draft-memory-selecting'); select.setAttribute('aria-pressed', 'true'); selectText.textContent = '完成';
                filter.value = ''; sourceFilter.value = ''; stateFilter.value = ''; decayFilter.value = ''; effectiveFilter.value = '';
                from.value = ''; to.value = ''; search.value = ''; page = 0; refresh();
                status.textContent = '正在打开手动合并，请核对每条原文后再保存。';
                integrateSelection([pair.a, pair.b]);
            }));
            group.append(row);
        }, '未发现相似度达到阈值的条目。');
        if (candidates.fuzzyLimited) inspection.firstElementChild.append(
            element('p', '相同正文查找覆盖当前存档，近似查找比较最近 500 条。', 'feature-help')
        );
        section('事实冲突或日期未知', candidates.conflicts, (group, pair) => {
            const row = element('article');
            row.append(element('p', pair.reason), element('pre', pair.a.fact + '\n↔\n' + pair.b.fact));
            row.append(button('查看并人工核对', () => showJournal(pair.journal, pair.key)));
            group.append(row);
        }, '没有发现待确认的事实冲突或日期未知更替。');
        section('90 天未召回', candidates.dormant, (group, item) => {
            const row = element('article');
            row.append(element('p', (item.journal.title || '未命名') + (item.recalled ? ' · 上次召回 ' : ' · 创建于 ') +
                new Date(item.referenceAt).toLocaleDateString()));
            row.append(button('查看原文', () => showJournal(item.journal)));
            group.append(row);
        }, '没有符合条件的沉睡条目。');
        inspection.scrollIntoView({ block: 'start', behavior: 'smooth' });
    });
    inspectButton.dataset.action = 'inspect';
    toolbar.insertBefore(inspectButton, select.nextSibling);
    const inspection = element('section', undefined, 'memory-library-inspection');
    inspection.hidden = true;
    overlay.querySelector('.memory-library-status').after(inspection);
    const indexActions = element('details', undefined, 'memory-library-index-actions');
    indexActions.append(element('summary', '索引'));
    for (const action of ['index', 'rebuild', 'pause']) indexActions.append(toolbar.querySelector(`[data-action="${action}"]`));
    toolbar.insertBefore(indexActions, toolbar.querySelector('label'));
    const filters = element('div', undefined, 'memory-library-filters');
    const addInput = (label, type) => { const wrap = element('label', label), input = element('input'); input.type = type; wrap.append(input); filters.append(wrap); return input; };
    const search = addInput('搜索标题 / 正文 / 时间线', 'search'), from = addInput('开始日期', 'date'), to = addInput('结束日期', 'date');
    const addSelect = (label, entries) => { const wrap = element('label', label), select = element('select');
        select.setAttribute('aria-label',label);
        for (const [value, text] of entries) { const option = element('option', text); option.value = value; select.append(option); }
        wrap.append(select); filters.append(wrap); return select; };
    const sourceFilter = addSelect('来源', [['', '全部来源'], ['manual', '手动记忆'], ['summary', '自动总结'], ['sillytavern', '酒馆导入'], ['character-memo','备忘录']]);
    const stateFilter = addSelect('索引状态', [['', '全部状态'], ...Object.entries(stateLabels)]);
    const decayFilter = addSelect('淡化状态', [['', '全部淡化状态'], ['未启用', '未启用'], ['收藏保护', '收藏保护'], ['永久', '永久'], ['清晰', '清晰'], ['渐淡', '渐淡'], ['较淡', '较淡'], ['待校正', '待校正']]);
    const effectiveLabels = { current: '当前生效', historical: '历史', future: '未来生效', unknown: '日期未知' };
    const effectiveFilter = addSelect('生效状态', [['', '全部生效状态'], ...Object.entries(effectiveLabels)]);
    const appendEffectiveStatus = (card, states) => {
        if (states?.size) card.append(element('p', [...states].map(state => effectiveLabels[state]).join(' · '), 'memo-status'));
    };
    const filterDisclosure = element('details', undefined, 'memory-library-filter-disclosure');
    const filterSummary = element('summary', undefined, 'memory-filter-trigger');
    const filterIcon = window.DerivedIcons?.create('sliders-horizontal');
    if (filterIcon) filterSummary.append(filterIcon);
    const filterCount = element('span', '', 'memory-filter-count');
    filterCount.hidden = true;
    filterSummary.append(element('span', '筛选'), filterCount);
    filterDisclosure.append(filterSummary, filters);
    toolbar.after(actions('memory-library-tools', filterDisclosure));
    const tuning = element('details', undefined, 'memory-library-tuning'); tuning.append(element('summary', '本存档记忆限额与总结审阅'));
    const tuningInputs = {};
    const settings = getAutoMemorySettings(chat);
    for (const [key, label, type, min, max] of [
        ['summaryQualityReviewEnabled', '总结先存为待审草稿', 'checkbox'],
        ['summaryAutoUseMerged', '大总结自动通过并引用', 'checkbox'],
        ['vectorIndexBudgetEnabled', '启用每轮建库限额', 'checkbox'],
        ['vectorIndexMaxBatches', '每轮最多嵌入批次', 'number', 0, 100],
        ['vectorIndexTimeBudgetMs', '建库等待预算（ms）', 'number', 100, 120000],
        ['vectorContextBudgetEnabled', '启用命中正文字数限额', 'checkbox'],
        ['vectorContextMaxChars', '命中正文上限（字）', 'number', 200, 60000]
    ]) {
        const wrap = element('label'), input = element('input'); input.type = type;
        if (type === 'checkbox') {
            input.checked = settings[key]; input.className = 'panel-switch'; input.setAttribute('role', 'switch');
            wrap.className = 'panel-switch-row memory-setting-switch';
        } else {
            input.value = settings[key]; input.min = min; input.max = max; wrap.className = 'memory-number-field';
        }
        tuningInputs[key] = input; wrap.append(element('span', label), input); tuning.append(wrap);
    }
    const batches = tuningInputs.vectorIndexMaxBatches.closest('label');
    const waiting = tuningInputs.vectorIndexTimeBudgetMs.closest('label');
    const limits = actions('memory-field-pair');
    batches.before(limits); limits.append(batches, waiting);
    const dimWhenOff = (toggle, group) => {
        const sync = () => group.classList.toggle('memory-limit-inactive', !toggle.checked);
        toggle.addEventListener('change', sync); sync();
    };
    dimWhenOff(tuningInputs.vectorIndexBudgetEnabled, limits);
    dimWhenOff(tuningInputs.vectorContextBudgetEnabled, tuningInputs.vectorContextMaxChars.closest('label'));
    const mode = element('select'), eventLimit = element('input');
    for (const [value, label] of [['off', '关闭'], ['preview', '仅诊断'], ['on', '启用']]) {
        const option = element('option', label); option.value = value; mode.append(option);
    }
    mode.value = settings.eventRecallMode;
    mode.setAttribute('aria-label', '事件记忆');
    eventLimit.type = 'number'; eventLimit.min = 100; eventLimit.max = 2400;
    eventLimit.value = settings.eventRecallMaxTokens;
    eventLimit.setAttribute('aria-label', '事件上限（Token）');
    const modeField = element('label'), limitField = element('label', undefined, 'memory-number-field');
    modeField.append(element('span', '事件记忆'), mode);
    limitField.append(element('span', '事件上限（Token）'), eventLimit);
    tuning.append(actions('memory-field-pair', modeField, limitField));
    const consent = element('p', '', 'memory-diag-status');
    consent.setAttribute('aria-live', 'polite');
    const explainMode = () => {
        consent.textContent = mode.value === 'on'
            ? '相关聊天原句、日记和允许引用的备忘录可发给聊天模型，替代整篇向量命中。'
            : mode.value === 'preview' ? '请在「检索 → 请求缓存观测」开启诊断。仅在本机预览，不改变请求。' : '';
        consent.hidden = !consent.textContent;
    };
    mode.addEventListener('change', explainMode); explainMode();
    tuning.append(consent);
    tuningInputs.eventRecallMode = mode;
    tuningInputs.eventRecallMaxTokens = eventLimit;
    const tuningHelp = element('details', undefined, 'memory-settings-help');
    tuningHelp.append(element('summary', '限额与审阅说明'));
    tuningHelp.append(element('p', '总结先存为草稿的设置不影响自动引用的大总结。每轮嵌入批次为 0 时仅查已有索引。建库等待预算的单请求计时精度为 1 秒。正文上限不含标题，也不是精确 Token 数。', 'feature-help'));
    tuningHelp.append(element('p', '事件索引在本机临时建立，无需新接口。每轮最多 3 件，上限按整个证据块估算，不计原收藏、短期聊天与置顶备忘录。打开实际请求诊断可看取舍。', 'feature-help'));
    tuningHelp.append(element('p', '原收藏沿用原规则。手动续建不受每轮批次限额约束。高风险总结一律待审。关闭自动引用或取消单篇收藏，将暂停相应自动大总结的引用和向量召回。', 'feature-help'));
    tuningHelp.append(element('p', '待审总结可编辑确认、重试或放弃。保存报错时先检查存储，不要直接刷新；待审稿可能仅保留在当前页面，原文继续保留。', 'feature-help'));
    tuning.append(tuningHelp);
    const tuningStatus = element('p', '', 'feature-help memory-settings-status');
    tuningStatus.setAttribute('aria-live', 'polite');
    const saveTuning = button('保存设置', async () => {
        saveTuning.disabled = true;
        try {
            assertCurrent(); const before = chat.autoMemorySettings;
            const changes = Object.fromEntries(Object.entries(tuningInputs).map(([key, input]) =>
                [key, input === mode ? mode.value : input.type === 'checkbox' ? input.checked : Number(input.value)]));
            const next = mergeAutoMemorySettings(before, changes);
            if (!await saveMemoryOptions(chat, next) || closed) return;
            syncTuning(changes, getAutoMemorySettings(chat));
            master.sync(chat);
            tuningStatus.textContent = smartMemoryActive(before) && !smartMemoryActive(next)
                ? '已退出智能记忆，恢复手动设置。' : '记忆选项已保存。';
        } catch (error) { tuningStatus.textContent = error.message; }
        finally { saveTuning.disabled = false; }
    });
    saveTuning.classList.add('memory-settings-save');
    tuning.append(saveTuning, tuningStatus);
    const master = element('section', undefined, 'smart-memory-control');
    master.id = 'library-smart-memory';
    const syncTuning = (before, after) => {
        // Synchronise the changed options without erasing an unfinished limit edit.
        for (const [key, input] of Object.entries(tuningInputs)) {
            const field = input.type === 'checkbox' ? 'checked' : 'value';
            if (before[key] === after[key] || String(input[field]) !== String(before[key])) continue;
            input[field] = after[key];
            input.dispatchEvent(new Event('change'));
        }
        tuningStatus.textContent = '';
    };
    mountSmartMemoryControl(master, syncTuning);
    master.sync(chat);
    const diagnostics = element('div', undefined, 'memory-library-diagnostics');
    const diagnosticMetrics = element('dl', undefined, 'memory-diag-metrics');
    const metricValues = ['本轮查询', '索引分块', '续建预计', '重排状态'].map(label => {
        const value = element('dd');
        diagnosticMetrics.append(actions('memory-diag-metric', element('dt', label), value));
        return value;
    });
    const diagnosticText = element('pre');
    const diagnosticLinks = element('div');
    const diagnosticDetails = element('details');
    diagnosticDetails.append(element('summary', '查看完整诊断'), diagnosticText, diagnosticLinks);
    diagnostics.append(diagnosticMetrics, diagnosticDetails);
    const cacheDetails = element('details', undefined, 'memory-cache-observation');
    const cacheResult = element('p', '', 'feature-help');
    const eventResult = element('p', '', 'feature-help');
    eventResult.setAttribute('role', 'status');
    cacheResult.setAttribute('role', 'status');
    const cacheToggle = element('input', undefined, 'panel-switch');
    cacheToggle.type = 'checkbox'; cacheToggle.setAttribute('role', 'switch');
    const cacheLabel = element('label', undefined, 'panel-switch-row memory-setting-switch');
    cacheLabel.append(element('span', '记录实际请求诊断'), cacheToggle);
    const assertCacheScope = () => {
        assertCurrent();
        if (currentChatId !== chat.id || currentChatType !== type) throw new Error('聊天已切换，请重新打开记忆管理');
    };
    const refreshCache = () => {
        const recorder = globalThis.UvURequestDiagnostics;
        eventResult.textContent = '';
        cacheToggle.checked = recorder?.isEnabled() === true;
        try {
            assertCacheScope();
            const report = recorder?.get(chat, type);
            eventResult.textContent = globalThis.UvUMemoryEventRecall?.describe(report) || '';
            const row = report?.cache;
            if (!row) {
                cacheResult.textContent = cacheToggle.checked ? '尚无本页请求样本。' : '开启后发送聊天消息，再回到此处查看。';
                return;
            }
            const prefix = { pending: '正在计算', unavailable: '浏览器不可用', first: '首个样本', 'route-changed': '模型、接口或凭据已变化' };
            const shared = row.state === 'compared' ? `至少 ${row.sharedBytes.toLocaleString()} B${row.limited ? '（扫描至 64 KiB）' : ''}` : prefix[row.state];
            const count = value => value === null ? '未报告' : String(value);
            const delivery = { dispatched: '等待回复', completed: '已处理', failed: '未交付', cancelled: '已取消', stale: '已失效' };
            cacheResult.textContent = `请求 JSON 共同前缀：${shared}。API 上报输入：${count(row.usage.totalInput)}，读取缓存：${count(row.usage.read)}，创建缓存：${count(row.usage.created)}。回复状态：${delivery[report.status]}。`;
        } catch (error) { cacheResult.textContent = error.message; }
    };
    cacheToggle.addEventListener('change', () => {
        try { assertCacheScope(); globalThis.UvURequestDiagnostics.setEnabled(cacheToggle.checked); refreshCache(); }
        catch (error) { refreshCache(); cacheResult.textContent = error.message; }
    });
    cacheDetails.addEventListener('toggle', () => { if (cacheDetails.open) refreshCache(); });
    cacheDetails.append(element('summary', '请求缓存观测'), cacheLabel, button('刷新观测', refreshCache),
        eventResult, cacheResult, element('p', '前缀按本页发送的 JSON 字节比较，用于定位变化。缓存用量以模型接口上报为准。', 'feature-help'));
    const diagnosticStatus = element('p', '', 'memory-diag-status');
    diagnosticStatus.setAttribute('aria-live', 'polite');
    const reportFallback = element('textarea'); reportFallback.readOnly = true; reportFallback.hidden = true; reportFallback.setAttribute('aria-label', '脱敏检索报告');
    diagnostics.append(button('复制报告', async () => {
        try {
            assertCurrent(); const text = JSON.stringify(getRedactedVectorMemoryReport(chat), null, 2);
            try { await navigator.clipboard.writeText(text); diagnosticStatus.textContent = '已复制，不含查询、正文、人名、接口地址或密钥；来源编号已转为校验标记。'; }
            catch (_) { reportFallback.value = text; reportFallback.hidden = false; reportFallback.focus(); reportFallback.select(); diagnosticStatus.textContent = '浏览器不允许自动复制，请复制已选中的脱敏报告。'; }
        } catch (error) { diagnosticStatus.textContent = error.message; }
    }), reportFallback, diagnosticStatus, cacheDetails);
    const disposeEvidence = globalThis.OAOContextInsights?.mountEvidence({
        chat, type, panel, cacheDetails, cacheToggle, assertCurrent: assertCacheScope, readSource: readMemoryRecallSource
    });
    const trial = element('details'), trialInput = element('input'), trialOutput = element('pre');
    trialInput.type = 'search'; trialInput.maxLength = 500; trialInput.setAttribute('aria-label', '试查记忆');
    trialOutput.setAttribute('aria-live', 'polite');
    let trialJob;
    const cancelTrial = button('取消试查', () => trialJob?.controller.abort());
    cancelTrial.className = 'memory-diag-cancel'; cancelTrial.disabled = true;
    const runTrial = async (withVector) => {
        const query = trialInput.value.trim();
        if (!query || trialJob) return;
        try {
            assertCurrent();
            if (!withVector) {
                const hits = VectorMemoryTools.topK(getVectorMemoryCandidates(chat).map(item => ({ item, score: VectorMemoryTools.lexical(query, `${item.title || ''}\n${item.content || ''}`) })).filter(row => row.score > 0), 8);
                trialOutput.textContent = hits.length ? hits.map(({item,score}) => `${item.title || '记忆'} · 关键词 ${score.toFixed(2)}\n${String(item.content || '').slice(0,240)}`).join('\n\n') : '本地关键词无匹配';
                return;
            }
            const job = { controller: new AbortController() }; trialJob = job; jobs.add(job); cancelTrial.disabled = false;
            trialOutput.textContent = '正在查询已有索引…';
            try {
                if (!getAutoMemorySettings(chat).vectorSearchEnabled) throw new Error('请先启用向量检索');
                await getVectorMemoryContext(chat, query, job.controller.signal, { trial: result => {
                    assertCurrent();
                    trialOutput.textContent = [...result.selected.map(item => `${item.title || '记忆'} · ${item.score.toFixed(3)}\n${item.content}`),
                        ...result.excluded.slice(0,12).map(item => `${item.id}：${item.reason}`), result.pendingCount ? `${result.pendingCount} 个分块没有可用索引，本次未建立` : ''].filter(Boolean).join('\n\n') || '已有索引未命中';
                } });
            } finally { jobs.delete(job); trialJob = null; cancelTrial.disabled = true; }
        } catch (error) { if (!closed) trialOutput.textContent = error.name === 'AbortError' ? '试查已取消' : error.message; }
    };
    trial.append(element('summary', '试查一句'), trialInput, actions('memory-diag-actions',
        button('关键词试查', () => runTrial(false)), primary(button('向量试查', () => runTrial(true)))), cancelTrial, trialOutput);
    diagnostics.append(trial);
    if (globalThis.UvUVisualMemory && globalThis.UvUVisualMemoryRetrieval) {
        const panel = element('details'), states = element('div'), overview = element('span', '等待读取'), output = element('pre'), query = element('input');
        query.type = 'search';
        query.maxLength = 500;
        query.setAttribute('aria-label', '试查图片记忆');
        output.setAttribute('aria-live', 'polite');
        const load = async () => {
            try {
                assertCurrent();
                const shares = await UvUVisualMemoryStorage.sharesFor({ chatId: String(chat.id), archiveId: String(chat.activeArchiveId || 'default') });
                const positions = new Map(chat.history.map((message, index) => [String(message.id), { message, index }]));
                const visible = shares.filter(share => {
                    const message = positions.get(String(share.messageId))?.message;
                    return !share.withdrawn && (!share.chatType || share.chatType === type) && message &&
                        !message.isWithdrawn && !message.isHidden && !message.isContextDisabled;
                });
                const recent = visible.slice(-12).reverse();
                const rows = await Promise.all(recent.map(async share => ({ share, media: await UvUVisualMemory.status(share.mediaId) })));
                assertCurrent();
                overview.textContent = visible.length ? '最近 ' + recent.length + ' 张分享' : '本存档当前分支暂无图片记忆';
                states.replaceChildren();
                const labels = { pending: '待分析', analyzing: '分析中', ready: '已分析', failed: '分析失败' };
                for (const { share, media } of rows) {
                    if (!media) continue;
                    const row = element('div');
                    row.append(element('p', '第 ' + (positions.get(String(share.messageId)).index + 1) + ' 楼 · ' +
                        (labels[media.analysisStatus] || '未知状态') + (media.errorMessage ? ' · ' + media.errorMessage : '')));
                    if (media.originalBlob && media.analysisStatus !== 'ready') {
                        const retry = button('重试分析', async () => {
                            retry.disabled = true;
                            try {
                                assertCurrent();
                                await UvUVisualMemory.retry(share.mediaId, share.shareId);
                                await load();
                            } catch (error) { if (!closed) output.textContent = error.message; }
                            finally { retry.disabled = false; }
                        });
                        row.append(retry);
                    }
                    states.append(row);
                }
            } catch (error) { if (!closed) output.textContent = error.message; }
        };
        let job;
        const search = button('试查图片', async () => {
            const text = query.value.trim();
            if (job || !text) return;
            job = { controller: new AbortController() }; jobs.add(job); search.disabled = true;
            const signal = job.controller.signal;
            try {
                assertCurrent();
                if (!UvUVisualMemory.enabled()) throw new Error('请先开启视觉记忆');
                output.textContent = '正在查询已有图片索引…';
                const result = await UvUVisualMemoryRetrieval.diagnose(chat, text, { readyOnly: true, topK: 5, signal });
                assertCurrent();
                if (!signal.aborted) output.textContent = result.results.map(hit => hit.score.toFixed(3) +
                    ' · 消息 ' + hit.messageId + '\n' + (hit.description || hit.ocrText || hit.nearbyContext)).join('\n\n') || '已有图片索引未命中';
            } catch (error) { if (!closed && !signal.aborted) output.textContent = error.message; }
            finally { jobs.delete(job); job = null; search.disabled = false; }
        });
        const refresh = button('', load);
        refresh.classList.add('memory-visual-refresh');
        refresh.setAttribute('aria-label', '刷新');
        refresh.title = '刷新图片记忆状态';
        refresh.innerHTML = globalThis.UvULucide?.['refresh-cw'] || '';
        refresh.firstElementChild?.setAttribute('aria-hidden', 'true');
        panel.append(element('summary', '图片记忆诊断'), actions('memory-diag-status-row', overview, refresh),
            states, actions('memory-visual-trial', query, primary(search)), output);
        panel.addEventListener('toggle', () => { if (panel.open) load(); });
        diagnostics.append(panel);
    }
    if (typeof VectorIndexStore !== 'undefined' && typeof VectorMemoryTools !== 'undefined') {
        const compare = element('details'), model = element('input'), query = element('input'), report = element('pre');
        model.maxLength = 200; model.placeholder = '候选嵌入模型'; model.setAttribute('aria-label', '候选嵌入模型');
        query.maxLength = 500; query.placeholder = '测试问题'; query.setAttribute('aria-label', '候选索引试查');
        report.setAttribute('aria-live', 'polite');
        let job, comparison;
        const reset = () => { comparison = null; switchModel.disabled = true; };
        const switchModel = button('采用候选模型', async () => {
            if (job || !comparison) return;
            const { candidate, scope, fingerprint, updatedAt, api } = comparison;
            if (!confirm(`切换嵌入模型为 ${candidate}？这会更新全局向量设置；其他存档可分别续建索引。旧索引保留。`)) return;
            switchModel.disabled = true;
            try {
                assertCurrent();
                const stored = await VectorIndexStore.read(scope);
                assertCurrent();
                if (stored.updatedAt !== updatedAt || stored.fingerprint !== fingerprint || vectorSourceFingerprint(chat) !== fingerprint ||
                    autoMemoryFingerprint(db.vectorMemoryApiSettings) !== api || model.value.trim() !== candidate) throw new Error('模型或来源已变化，请重新对比');
                const previous = db.vectorMemoryApiSettings, next = { ...previous, embeddingModel: candidate };
                db.vectorMemoryApiSettings = next;
                try { await saveData(); } catch (error) { if (db.vectorMemoryApiSettings === next) db.vectorMemoryApiSettings = previous; throw error; }
                reset(); report.textContent = '已切换；旧模型的独立索引保留。';
            } catch (error) { if (!closed) report.textContent = error.message; }
        });
        reset();
        model.oninput = query.oninput = reset;
        const compareModels = button('开始对比', async () => {
            if (job) return;
            const candidate = model.value.trim(), text = query.value.trim();
            if (!candidate || !text) { report.textContent = '请填写候选模型和试查问题'; return; }
            if (!confirm('使用当前向量 API 建立候选索引（最多新建 200 块），再分别试查现用模型与候选模型。继续？')) return;
            reset(); job = { controller: new AbortController() }; jobs.add(job); cancel.disabled = false; compareModels.disabled = true;
            model.disabled = query.disabled = true;
            const signal = job.controller.signal;
            try {
                assertCurrent();
                if (!getAutoMemorySettings(chat).vectorSearchEnabled) throw new Error('请先启用向量检索');
                const api = autoMemoryFingerprint(db.vectorMemoryApiSettings), fingerprint = vectorSourceFingerprint(chat);
                const scope = VectorMemoryTools.indexScope(chat, vectorMemoryApiFingerprint({ ...resolveVectorMemoryApi(), embeddingModel: candidate }));
                report.textContent = '正在建立候选索引…';
                await getVectorMemoryContext(chat, text, signal, { candidateModel: candidate, indexOnly: true, onProgress: p => {
                    if (!closed) report.textContent = `候选索引：${p.totalChunks || 0} 块，剩余 ${p.pendingChunks || 0} 块`;
                } });
                let active, proposed;
                await getVectorMemoryContext(chat, text, signal, { trial: result => { active = result; } });
                await getVectorMemoryContext(chat, text, signal, { candidateModel: candidate, trial: result => { proposed = result; } });
                const stored = await VectorIndexStore.read(scope);
                assertCurrent();
                if (signal.aborted || stored.fingerprint !== fingerprint || vectorSourceFingerprint(chat) !== fingerprint ||
                    autoMemoryFingerprint(db.vectorMemoryApiSettings) !== api || !active || !proposed || proposed.pendingCount) throw new Error('对比已取消，或索引与来源已变化');
                const hits = run => `${run.selected.map((row, i) => `${i + 1}. ${row.title || '记忆'}`).join('\n') || '没有命中'}${run.pendingCount ? `\n${run.pendingCount} 块尚未建立` : ''}`;
                report.textContent = `现用 ${resolveVectorMemoryApi().embeddingModel}\n${hits(active)}\n\n候选 ${candidate}\n${hits(proposed)}`;
                comparison = { candidate, scope, fingerprint, updatedAt: stored.updatedAt, api }; switchModel.disabled = false;
            } catch (error) { if (!closed) report.textContent = signal.aborted ? '对比已取消；现用模型未切换' : error.message; }
            finally { jobs.delete(job); job = null; compareModels.disabled = model.disabled = query.disabled = false; cancel.disabled = true; }
        });
        const cancel = button('取消对比', () => job?.controller.abort()); cancel.disabled = true;
        cancel.className = 'memory-diag-cancel';
        compare.append(element('summary', '对比候选索引'), model, query,
            actions('memory-diag-actions', primary(compareModels), cancel), report, switchModel);
        diagnostics.append(compare);
    }
    const coverage = element('details'), coverageOutput = element('ul', undefined, 'memory-diag-coverage');
    coverage.append(element('summary', '总结覆盖明细'), coverageOutput);
    coverage.addEventListener('toggle', () => {
        if (!coverage.open) return;
        try {
            assertCurrent();
            const state = getAutoMemoryState(chat), pending = new Set(), invalid = new Set();
            for (const journal of chat.memoryJournals || []) {
                const group = journal.qualityReview?.status === 'pending' ? pending : !state.validIds.has(journal.id) ? invalid : null;
                if (group) for (const source of journal.autoMemory?.sources || []) group.add(source.id);
            }
            const ranges = [];
            for (const [index, message] of (chat.history || []).entries()) {
                const stateName = !isAutoMemoryFloor(message) ? '不可用' : state.covered.has(message.id) ? '已覆盖' : pending.has(message.id) ? '待审核' : invalid.has(message.id) ? '旧总结来源已变化' : '未覆盖';
                const previous = ranges.at(-1);
                if (previous?.state === stateName) previous.end = index + 1;
                else ranges.push({ start: index + 1, end: index + 1, state: stateName });
            }
            const rows = ranges.slice(-300).map(({ start, end, state }) => {
                const row = element('li');
                row.append(element('span', `${start === end ? start : `${start}–${end}`} 楼`), element('small', state));
                return row;
            });
            if (!rows.length) rows.push(element('li', '暂无聊天记录'));
            if (ranges.length > 300) rows.unshift(element('li', '只显示最近 300 段'));
            coverageOutput.replaceChildren(...rows);
        } catch (error) { coverageOutput.replaceChildren(element('li', error.message)); }
    });
    diagnostics.append(coverage);
    const rebuildRange = element('details'), rangeResult = element('pre');
    rangeResult.setAttribute('aria-live', 'polite');
    const floors = actions('memory-field-pair');
    const rangeField = label => {
        const wrap = element('label', label), input = element('input'); input.type = 'number'; input.min = 1;
        input.max = Math.max(chat.history?.length || 0, 1); input.setAttribute('aria-label', label); wrap.append(input); floors.append(wrap); return input;
    };
    rebuildRange.append(element('summary', '指定楼层重算'));
    const firstFloor = rangeField('起始楼层'), lastFloor = rangeField('结束楼层');
    const focus = element('select'); focus.setAttribute('aria-label', '总结侧重点');
    for (const [id, label] of [['','默认总结'],['plot','剧情 · 副 API'],['commitments','约定 · 副 API'],['characters','人物变化 · 副 API']]) focus.append(new Option(label, id));
    rebuildRange.append(floors, focus);
    let approvedRange, rangeJob;
    const readSpan = () => {
        assertCurrent();
        const start = firstFloor.valueAsNumber, end = lastFloor.valueAsNumber;
        return planAutoMemoryRange(chat, start, end, 1);
    };
    const recalculate = button('生成草稿', async () => {
        if (rangeJob) return;
        try {
            const span = readSpan();
            const expected = JSON.stringify([span.start, span.end, span.sources.map(autoMemoryMessageHash)]);
            if (!approvedRange || approvedRange !== expected) throw new Error('楼层或来源已变化，请重新预览');
            recalculate.disabled = true; approvedRange = null; rangeJob = { controller: new AbortController() }; jobs.add(rangeJob); cancelRange.disabled = false;
            rangeResult.textContent = '正在生成待审稿…';
            const result = await runAutoMemory(chat.id, type, { range: { start: span.start, end: span.end, parts: 1 }, reviewOnly: true, focus: focus.value, signal: rangeJob.controller.signal });
            if (closed || !isCurrent()) return;
            rangeResult.textContent = result.error || (result.count ? `已保存 ${result.count} 篇待审稿` : '未生成待审稿');
            refresh(); renderJournalList();
        } catch (error) { if (!closed) rangeResult.textContent = error.message; }
        finally { jobs.delete(rangeJob); rangeJob = null; recalculate.disabled = cancelRange.disabled = true; }
    });
    const cancelRange = button('取消重算', () => rangeJob?.controller.abort()); cancelRange.disabled = true;
    cancelRange.className = 'memory-diag-cancel';
    recalculate.disabled = true;
    for (const input of [firstFloor, lastFloor]) input.oninput = () => { approvedRange = null; recalculate.disabled = true; };
    const previewRange = button('预览范围', () => {
        if (rangeJob) return;
        try {
            const span = readSpan(), affected = memorySummaryDependencies(chat, span.start, span.end);
            rangeResult.textContent = [`可重算 ${span.sources.length} 条 · 跳过已覆盖／待审 ${span.skipped} 条 · 不可用 ${span.excluded} 条`,
                ...affected.slice(0,30).map(j => (j.autoMemory.kind === 'merged' ? '大总结' : '小总结') + ' · ' + (j.title || '未命名')),
                affected.length > 30 ? `还有 ${affected.length - 30} 篇关联总结` : ''].filter(Boolean).join('\n');
            approvedRange = JSON.stringify([span.start, span.end, span.sources.map(autoMemoryMessageHash)]);
            recalculate.disabled = !span.sources.length;
        } catch (error) { approvedRange = null; recalculate.disabled = true; rangeResult.textContent = error.message; }
    });
    rebuildRange.append(actions('memory-diag-actions', previewRange, primary(recalculate)), cancelRange, rangeResult);
    diagnostics.append(rebuildRange);
    const migration = element('details', undefined, 'memory-library-migration');
    migration.append(element('summary', '各存档重建预览'));
    const migrationText = element('pre');
    let migrationSequence = 0;
    const loadMigration = async () => {
        const sequence = ++migrationSequence; migrationText.textContent = '正在读取索引范围…';
        try {
            assertCurrent();
            const rows = await memoryLibraryMigrationPreview(chat, type === 'private' ? 'character' : 'group');
            assertCurrent(); if (sequence !== migrationSequence) return;
            migrationText.textContent = rows.map(row => `${row.name}${row.active ? '（当前）' : ''}：${row.totalSources} 个来源；待嵌入 ${row.newChunks} 块 / 可复用 ${row.reusedChunks} 块；当前模型索引 ${row.currentChunks} 块；其他模型版本 ${row.oldVersions} 份 / ${row.oldChunks} 块${row.unavailable ? '；仅缓存，原存档内容不可用' : ''}`).join('\n') + '\n按当前已保存的模型和分块设置估算；不发送请求。重建按钮只处理当前存档，其他模型缓存保留，失败后可恢复旧模型继续使用。';
        } catch (error) { if (!closed && sequence === migrationSequence) migrationText.textContent = error.message; }
    };
    migration.append(button('刷新各存档预览', loadMigration), migrationText);
    migration.addEventListener('toggle', () => { if (migration.open) loadMigration(); });
    const pagination = element('div', undefined, 'memory-library-toolbar memory-library-pager'); list.after(pagination);
    const pagerButton = (label, dir, action) => { const b = button('', action); b.setAttribute('aria-label', label); b.title = label; b.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${dir === 'prev' ? 'm15 18-6-6 6-6' : 'm9 18 6-6-6-6'}"/></svg>`; return b; };
    if (type === 'private') globalThis.UvUMemoryContinuity?.mount({ chat, host: list, element, button, assertCurrent });
    overlay.querySelector('.feature-dialog-card').append(master, tuning, diagnostics, migration);
    let maintenanceCaches, refreshMaintenanceCaches;
    if (typeof VectorIndexStore !== 'undefined' && typeof VectorMemoryTools !== 'undefined') {
        const caches = element('details', undefined, 'memory-library-cache'); maintenanceCaches = caches;
        caches.append(element('summary', '独立索引缓存'));
        const cacheList = element('div', undefined, 'memory-library-cache-list');
        const loadCaches = async () => {
            cacheList.textContent = '正在读取…';
            try {
                assertCurrent();
                const activeScope = VectorMemoryTools.indexScope(chat, vectorMemoryApiFingerprint(resolveVectorMemoryApi()));
                const rows = memoryLibraryCacheScopes(await VectorIndexStore.listScopes(), chat, type === 'private' ? 'character' : 'group', activeScope);
                assertCurrent(); cacheList.replaceChildren();
                if (!rows.length) cacheList.append(element('p', '暂无独立索引', 'feature-help'));
                for (const row of rows) {
                    const archive = chat.archives?.find(item => item.id === row.archiveId);
                    const item = element('div', undefined, 'memory-library-cache-row');
                    const label = `${archive?.name || (row.archiveId === (chat.activeArchiveId || 'default') ? '当前存档' : '旧存档')} · ${row.sourceCount} 个来源 / ${row.chunkCount} 块` +
                        (row.descriptor ? ` · ${row.descriptor.model} / ${row.descriptor.dimension}维 · 清洗${row.descriptor.cleanerVersion} / 分块${row.descriptor.chunkerVersion}` : ' · 旧缓存，处理版本未记录') +
                        (row.estimatedVectorBytes !== null && row.estimatedVectorBytes !== undefined ? ` · 向量数据估算 ${(row.estimatedVectorBytes / 1024).toFixed(1)} KiB（非实际磁盘占用）` : '') +
                        (row.current && row.fingerprint !== vectorSourceFingerprint(chat) ? ' · 来源或设置已变化，需续建校验' : row.current ? ' · 当前模型缓存' : ' · 其他模型或存档缓存，可保留回退');
                    item.append(element('span', label));
                    const remove = button(row.current ? '使用中' : '清理', async event => {
                        if (indexJob) return showToast('请等待建库完成后清理');
                        if (!confirm('清理这份旧索引缓存？原聊天、日记和待审稿会保留，可重新建立索引。')) return;
                        const target = event.currentTarget; target.disabled = true;
                        try {
                            assertCurrent();
                            const latestScope = VectorMemoryTools.indexScope(chat, vectorMemoryApiFingerprint(resolveVectorMemoryApi()));
                            if (row.id === latestScope) throw Error('当前索引正在使用，请刷新清单');
                            await VectorIndexStore.removeScope(row.id, row.updatedAt);
                            if (!closed) await loadCaches();
                        } catch (error) { if (!closed) { status.textContent = error.message; target.disabled = false; } }
                    });
                    remove.disabled = row.current; item.append(remove); cacheList.append(item);
                }
            } catch (error) { if (!closed) cacheList.textContent = error.message; }
        };
        refreshMaintenanceCaches = loadCaches;
        caches.append(button('刷新清单', loadCaches), cacheList);
        caches.addEventListener('toggle', () => { if (caches.open) loadCaches(); });
        overlay.querySelector('.feature-dialog-card').append(caches);
    }
    if (typeof mountVectorMemoryMaintenance === 'function') mountVectorMemoryMaintenance({ chat, diagnostics, caches: maintenanceCaches,
        refreshCaches: refreshMaintenanceCaches, element, button, assertCurrent, jobs, isBusy: () => Boolean(indexJob) });
    const describe = journal => `剧情时间：${journal.timeline || '未指定'} · 创建：${new Date(journal.createdAt || 0).toLocaleString()} · 分类：${journal.category || '未分类'}`;
    const original = (journal, host, beforeRead) => {
        let focusPairKey;
        const details = element('details'), summary = element('summary', '对照原始聊天 / 合并来源'); details.append(summary);
        let readVersion = 0;
        details.addEventListener('toggle', async () => {
            if (beforeRead) {
                const version = ++readVersion;
                details.replaceChildren(summary);
                delete details.dataset.loaded;
                if (!details.open) return;
                try { await beforeRead(); }
                catch (error) {
                    if (details.open && version === readVersion) details.append(element('p', error.message, 'feature-help'));
                    return;
                }
                if (!details.open || version !== readVersion) return;
            }
            if (!details.open || details.dataset.loaded) return;
            if (closed || !isCurrent()) { status.textContent = '存档或记忆已变化，请重新打开记忆管理'; return; }
            details.dataset.loaded = 'true';
            const fidelity=memorySummaryFidelity(chat,journal),audit=element('details');
            audit.append(element('summary','总结保真对照'),element('p',fidelity.layer+' · 已检查 '+fidelity.checkedSourceCount+' 个来源；文字检查不能证明事实正确。'));
            if(fidelity.truncatedSourceCount)audit.append(element('p',`${fidelity.truncatedSourceCount} 条来源超过12000字，仅检查了前12000字，请展开原文继续核对。`));
            if(fidelity.warningsTruncated)audit.append(element('p',`共发现 ${fidelity.warningCount} 条待核对项，当前仅显示前30条，另有 ${fidelity.warningCount-fidelity.warnings.length} 条未显示。`));
            for(const warning of fidelity.warnings)audit.append(element('p',warning));details.append(audit);
            if (journal.manualMergeSources?.length) {
                for (const source of journal.manualMergeSources) details.append(element('pre', `${source.title}\n${describe(source)}\n${source.content}`));
            }
            const ids = new Set(journal.autoMemory?.sources?.map(source => source.id) || []);
            const start = Math.max(0, (journal.range?.start || 0) - 1), end = journal.range?.end || 0;
            const messages = (ids.size ? (chat.history || []).filter(message => ids.has(message.id)) : (chat.history || []).slice(start, end)).filter(isAutoMemoryFloor);
            details.append(element('pre', messages.map(message => `${new Date(message.timestamp || 0).toLocaleString()} · ${message.role}\n${message.content || ''}`).join('\n\n') || '手动记忆，无关联聊天楼层。'));
            const facts = element('details'); facts.append(element('summary', '人物 / 日期 / 约定 / 待办对照'));
            const sourceFacts = journal.manualMergeSources?.length ? journal.manualMergeSources : messages;
            facts.append(element('pre', getMemoryFactChecklist(sourceFacts).map(row => `来源 ${row.id || row.floor} · ${row.speaker}\n日期线索：${row.dates.join('、') || '未知；不使用发送时间推断剧情日期'}\n约定：${row.commitments.join(' ') || '未识别，请核对原文'}\n待办：${row.todos.join(' ') || '未识别，请核对原文'}`).join('\n\n') || '无关联来源；请对照手动输入。'));
            details.append(facts);
            const links = element('details'); links.append(element('summary', '逐句核对'), element('p', '按原文文字匹配，最多80句；改写或未命中请人工核对，不代表事实已确认。', 'feature-help'));
            links.addEventListener('toggle', () => {
                if (!links.open || links.dataset.loaded) return;
                if (closed || !isCurrent()) { status.textContent = '存档或记忆已变化，请重新打开记忆管理'; return; } links.dataset.loaded = 'true';
                const sentenceLinks = memorySummarySentenceLinks(chat, journal);
                const sourceMessages = memorySummarySourceMessages(chat, journal), truncatedSourceCount = sourceMessages.filter(({ message }) => String(message.content || '').length > 12000).length;
                links.querySelector('.feature-help').textContent = `按原文文字匹配，已遍历 ${sourceMessages.length} 条来源、最多80句；改写或未命中请人工核对，不代表事实已确认。` +
                    (truncatedSourceCount ? ` ${truncatedSourceCount} 条长来源仅核对前12000字。` : '');
                for (const row of sentenceLinks) {
                    const item = element('section'); item.append(element('p', row.sentence));
                    const excerpt = element('pre'); excerpt.hidden = true;
                    const stale = message => { status.textContent = message; excerpt.textContent = message; excerpt.hidden = false; };
                    for (const match of row.matches) item.append(button('第 '+match.floor+' 楼', () => {
                        if (closed || !isCurrent()) { stale('存档或记忆已变化，请重新打开记忆管理'); return; }
                        const original = chat.history[match.floor-1];
                        if (!memorySummarySentenceLinks(chat,journal).some(candidate => candidate.sentence === row.sentence && candidate.matches.some(m => m.id === match.id && m.floor === match.floor))) { stale('原消息已变化，请重新打开核对'); return; }
                        excerpt.textContent = original.content; excerpt.hidden = false; excerpt.scrollIntoView?.({block:'nearest'});
                    }));
                    if (!row.matches.length) item.append(element('small', '无逐字匹配，请对照完整来源'));
                    item.append(excerpt); links.append(item);
                }
            }); details.append(links);
            if (typeof mountMemoryFactReview === 'function') mountMemoryFactReview({ chat, journal, host: details, element, button, assertCurrent, focusPairKey });
        });
        host.append(details);
        return pairKey => {
            focusPairKey = pairKey;
            const expandFacts = () => {
                const facts = details.querySelector('.memory-fact-review');
                if (facts) facts.open = true;
            };
            if (pairKey) {
                if (details.dataset.loaded) expandFacts();
                else details.addEventListener('toggle', expandFacts, { once: true });
            }
            details.open = true;
        };
    };
    const fields = (host, value) => {
        const inputs = {};
        for (const [key, label] of [['title', '标题'], ['category', '分类'], ['timeline', '剧情时间线（可填日期或时间范围）'], ['content', '记忆正文']]) {
            const wrap = element('label', label), input = element(key === 'content' ? 'textarea' : 'input');
            input.value = value[key] || ''; if (key === 'content') input.rows = 8;
            inputs[key] = input; wrap.append(input); host.append(wrap);
        }
        return () => Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, input.value]));
    };
    const manageMemos = () => {
        assertCurrent();
        openCharacterMemos(chat, {
            dismiss: closeLibrary,
            hasDraft: () => !!overlay.querySelector('.memory-library-groups textarea')
        });
    };
    const refresh = focusId => {
        list.replaceChildren();
        const all=chat.memoryJournals||[],memoSource=sourceFilter.value==='character-memo'&&typeof queryCharacterMemoRecords==='function';
        const memoRecords=typeof queryCharacterMemoRecords==='function'?queryCharacterMemoRecords(chat):[];
        // Normalize controls before computing rows, so changing source takes effect once.
        const previousFilter=filter.value, categories=memoSource?memoRecords:sourceFilter.value?all:[...all,...memoRecords];
        filter.replaceChildren(new Option('全部分类',''));
        for(const category of [...new Set(categories.map(item=>item.category||'未分类'))].sort())filter.add(new Option(category,category));
        filter.value=[...filter.options].some(option=>option.value===previousFilter)?previousFilter:'';
        const previousState=stateFilter.value,labels=memoSource?memoStateLabels:stateLabels;
        stateFilter.replaceChildren(new Option('全部状态',''));
        for(const [value,label]of Object.entries(labels))stateFilter.add(new Option(label,value));
        stateFilter.value=Object.hasOwn(labels,previousState)?previousState:'';
        const count = [filter, from, to, stateFilter, decayFilter, effectiveFilter].filter(input => input.value).length;
        filterCount.hidden = count === 0;
        filterCount.textContent = count ? String(count) : '';
        filterSummary.classList.toggle('memory-filter-active', count > 0);
        const options={category:filter.value,query:search.value,from:from.value,to:to.value,status:stateFilter.value,page,pageSize:20};
        const today = new Date();
        const day = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')].join('-');
        const effectiveStates = typeof memoryFactEffectiveStates === 'function'
            ? memoryFactEffectiveStates(chat, day)
            : new Map();
        const matchesEffective = id => !effectiveFilter.value || effectiveStates.get(id)?.has(effectiveFilter.value);
        if(memoSource){
            const result=queryMemoryLibraryMemos(chat,{...options, matchesEffective});page=result.page;
            pagination.replaceChildren(pagerButton('上一页','prev',()=>{page--;refresh();}),element('span',`${page+1} / ${result.pages}`),pagerButton('下一页','next',()=>{page++;refresh();}));
            pagination.firstChild.disabled=page===0;pagination.lastChild.disabled=page+1>=result.pages;
            for(const note of result.items){
                const card=element('section',undefined,'memory-library-card'),heading=element('div',undefined,'memory-library-pick');
                card.dataset.memorySource='character-memo';card.dataset.memoryCreatedAt=String(note.recordedAt||note.createdAt||0);
                heading.append(element('strong',note.fact));card.append(heading,element('p',memoStateLabels[memoryLibraryMemoState(chat,note)],'memo-status'),element('pre',note.content||note.fact));
                appendEffectiveStatus(card, effectiveStates.get('memo:' + note.id));
                card.append(button('管理备忘录',manageMemos));list.append(card);
            }
            status.textContent=`备忘录 ${result.total} 条`;
            if(!result.total)list.append(element('p','没有匹配的备忘录'));return;
        }
        if(!sourceFilter.value&&search.value.trim()&&typeof queryCharacterMemoRecords==='function'){
            const memos=queryMemoryLibraryMemos(chat,{...options,page:0,pageSize:100,matchesEffective}).items.filter(n=>!all.some(j=>j.characterMemoId===n.id));
            if(memos.length){const matches=element('section',undefined,'memo-search-results');matches.append(element('strong',`备忘录 ${memos.length}`));for(const note of memos.slice(0,5))matches.append(element('p',note.fact));matches.append(button('查看全部备忘录',manageMemos));list.append(matches);}
        }
        const valid = getAutoMemoryState(chat).validIds;
        const sourceStates = getVectorMemorySourceStates(chat);
        const states = new Map(sourceStates.map(item => [item.id, item.status]));
        const decaySettings = getAutoMemorySettings(chat);
        const filtered = all.filter(journal => matchesEffective('journal:' + journal.id) &&
            (!decayFilter.value || getMemoryDecayState(journal, decaySettings) === decayFilter.value));
        const result = queryMemoryLibrary(filtered, { category: filter.value, query: search.value, from: from.value, to: to.value,
            source: sourceFilter.value, status: stateFilter.value, states, page, pageSize: 20, focusId });
        page = result.page;
        const visible = result.items;
        pagination.replaceChildren(pagerButton('上一页', 'prev', () => { page--; refresh(); }), element('span', `${page + 1} / ${result.pages}`), pagerButton('下一页', 'next', () => { page++; refresh(); }));
        pagination.firstChild.disabled = page === 0; pagination.lastChild.disabled = page + 1 >= result.pages;
        const diag = getVectorMemoryDiagnostics(chat);
        diagnosticLinks.replaceChildren();
        for (const hit of diag.selected || []) {
            const details = element('details'), excerpt = element('pre'); details.append(element('summary', '查看来源 · ' + (hit.title || '记忆')), excerpt);
            details.addEventListener('toggle', () => { if (details.open) {
                try { assertCurrent(); excerpt.textContent = memoryVectorSourcePreview(chat, hit, diag.sourceSnapshot); }
                catch (error) { excerpt.textContent = error.message; }
            } }); diagnosticLinks.append(details);
        }
        const indexPreview = getVectorMemoryIndexPreview(chat, sourceStates);
        const [currentQuery, chunkCount, estimated, rerank] = metricValues;
        currentQuery.textContent = diag.query || '暂无';
        chunkCount.textContent = `${diag.totalChunks || 0} 块`;
        estimated.textContent = `待嵌入 ${indexPreview.newChunks} 块`;
        const ranking = diag.rerank;
        const rankingState = ranking?.mode === 'selection'
            ? ranking.succeeded ? (diag.afterRerank?.length ? '精挑已完成' : '精挑无合适候选')
                : ranking.fallback === 'local' ? '精挑回退 · 本地候选'
                    : ranking.fallback === 'empty' ? '精挑回退 · 跳过召回' : ranking.skipped
            : ranking?.succeeded ? '已完成' : ranking?.executed ? '失败 · 使用原排序' : ranking?.skipped;
        rerank.textContent = rankingState || '暂无';
        diagnosticText.textContent = [diag.cleaningWarning || '', diag.query ? `查询：${diag.query}` : '尚无本轮查询',
            diag.rankingComparison?`排序对照（不改变本轮结果）：加权 ${(diag.rankingComparison.weighted||[]).join(' → ')}；RRF ${(diag.rankingComparison.rrf||[]).join(' → ')}`:'',
            `续建预览：待嵌入 ${indexPreview.newChunks} 块；复用 ${indexPreview.reusedChunks} 块；更新 ${indexPreview.updatedSources} 个来源；移除 ${indexPreview.deletedChunks} 块。至少 ${indexPreview.minimumBatches} 批嵌入（Token 分批可能增加；不估算费用）。`,
            indexPreview.batchLimit !== null ? `回复前预算 ${indexPreview.batchLimit} 批 / ${indexPreview.timeBudgetMs} ms；手动续建可暂停。` : '',
            `分块：${diag.totalChunks || 0}；待续建：${diag.pendingChunks || 0}；本次完成 ${diag.completedBatches || 0} 批`,
            `重排前：${(diag.beforeRerank || []).join(' → ') || '无'}；重排后：${(diag.afterRerank || []).join(' → ') || '无'}`,
            ...sourceStates.map(item => `${item.title}：${stateLabels[item.status]}（${item.chunks}/${item.totalChunks} 块）`),
            ranking ? [rankingState, ranking.error].filter(Boolean).join('；') : '',
            `上下文：${diag.injectionState || '未组装'}；${(diag.injectedIds || []).length} 个新增来源。检索命中不代表已发送请求。`,
            ...(diag.selected || []).map(item => `命中 ${item.title} · 检索分 ${item.score.toFixed(3)}${Number.isFinite(item.vectorScore) ? ` · 最高片段余弦 ${item.vectorScore.toFixed(3)}` : ''}${Number.isFinite(item.lexicalScore) ? ` · 最高片段词匹配 ${item.lexicalScore.toFixed(3)}` : ''}${Number.isFinite(item.rerankScore) ? ` · 重排分 ${item.rerankScore.toFixed(3)}` : ''} · ${diag.ranking} · ${item.timeline || '时间未指定'}\n${item.content}`),
            ...(diag.favoriteDeduplication || []).map(item => `${item.id}：${item.reason}`),
            ...(diag.excluded || []).map(item => `未完整注入 ${item.id}：${item.reason}`)
        ].filter(Boolean).join('\n\n');
        for (const journal of visible) {
            const card = element('section', undefined, 'memory-library-card');
            card.dataset.memoryId = journal.id;
            card.dataset.memorySource = journal.source || (journal.autoMemory ? 'summary' : 'manual');
            card.dataset.memoryCreatedAt = String(journal.createdAt || 0);
            // Presentation only: preserve the library's captured character/archive ownership.
            card.memoryPresentation = {
                archive: chat.archives?.find(item => item.id === chat.activeArchiveId)?.name || '当前存档',
                floors: journal.bridgeReview?.selectedFloorIds?.join('、') ||
                    (journal.range?.start ? journal.range.start + '—' + journal.range.end : ''),
                favorite: Boolean(journal.isFavorited),
                canFavorite: (!journal.autoMemory || valid.has(journal.id)) && journal.qualityReview?.status !== 'pending' && !journal.vectorSupersededBy &&
                    (journal.source !== 'sillytavern' || journal.bridgeReview?.status === 'approved'),
                edit: () => edit(journal),
                source: (host, focusPairKey) => { assertCurrent(); original(journal, host)(focusPairKey); },
                async setFavorite(value) {
                    assertCurrent();if(!card.memoryPresentation.canFavorite)throw new Error('请先完成记忆审核。');
                    const previous=journal.isFavorited;journal.isFavorited=Boolean(value);
                    try { await saveData(); } catch(error) { if(journal.isFavorited===Boolean(value))journal.isFavorited=previous;throw error; }
                    if(!closed&&isCurrent()){isCurrent=memoryLibrarySnapshot(chat);refresh();renderJournalList();}
                },
                async remove() {
                    assertCurrent();if(!confirm('确定删除这篇记忆？原始聊天会保留。'))return false;
                    const archiveId=chat.activeArchiveId,history=chat.history;
                    const next=await deleteLibraryMemory(chat,journal,{isCurrent});
                    selection.delete(journal.id);if(!closed&&chat.activeArchiveId===archiveId&&chat.history===history&&chat.memoryJournals===next){isCurrent=memoryLibrarySnapshot(chat);refresh();renderJournalList();}return true;
                }
            };
            const heading = element('label', undefined, 'memory-library-pick'), checkbox = element('input'); checkbox.type = 'checkbox';
            checkbox.disabled = !memoryLibraryCanMerge(chat, journal, valid);
            checkbox.hidden = !panel.classList.contains('draft-memory-selecting');
            checkbox.setAttribute('aria-label', '选择 ' + journal.title);
            if (checkbox.disabled) selection.delete(journal.id);
            checkbox.checked = selection.has(journal.id);
            checkbox.onchange = () => checkbox.checked ? selection.add(journal.id) : selection.delete(journal.id);
            heading.append(checkbox, element('strong', journal.title)); card.append(heading, element('p', describe(journal), 'feature-help'));
            appendEffectiveStatus(card, effectiveStates.get('journal:' + journal.id));
            const decayState = getMemoryDecayState(journal, decaySettings);
            const decayStatus = element('p', decayState, `memory-decay-state memory-decay-state-${decayState.replace(/[^\p{L}\p{N}-]/gu, '-')}`);
            card.append(decayStatus);
            const permanentButton = button(journal.isPermanent === true ? '解除永久锁' : '永久锁', async event => {
                permanentButton.disabled = true;
                const old = journal.isPermanent;
                try {
                    assertCurrent(); journal.isPermanent = !old;
                    try { await saveData(); } catch (error) { if (journal.isPermanent === !old) { if (old === undefined) delete journal.isPermanent; else journal.isPermanent = old; } throw error; }
                    if (!closed && isCurrent()) { isCurrent = memoryLibrarySnapshot(chat); refresh(); renderJournalList(); }
                } catch (error) { status.textContent = error.message; permanentButton.disabled = false; }
            });
            permanentButton.className = 'btn btn-secondary memory-decay-lock';
            if (journal.isFavorited) permanentButton.title = '收藏记忆当前已豁免淡化；永久锁设置会在取消收藏后继续生效';
            card.append(permanentButton);
            if (checkbox.disabled) card.append(element('p', journal.qualityReview?.status === 'pending' ? '待质量审阅；原始聊天继续进入上下文，确认后才启用总结。' : journal.vectorSupersededBy ? '已合并，保留原文；不再单独召回' : '总结来源已变化，不参与召回', 'feature-help'));
            card.append(element('pre', journal.content));
            card.memoryPresentation.openInlineSource = original(journal, card);
            const usage = getMemoryUsageExplanation(chat, journal), useDetail = element('details');
            useDetail.append(element('summary', '引用：' + usage.status), element('p', usage.reason, 'feature-help')); card.append(useDetail);
            card.append(element('p', `索引：${stateLabels[states.get(journal.id) || 'pending']}`, 'feature-help'));
            if (journal.qualityReview?.status === 'pending') {
                for (const warning of journal.qualityReview.warnings || []) card.append(element('p', `质量提醒：${warning}`, 'memory-library-warning'));
                const actions = element('div', undefined, 'memory-library-toolbar');
                const review = async (action, target) => {
                    if (target) target.disabled = true;
                    const job = { cancelled: false, controller: null }; jobs.add(job);
                    try {
                        assertCurrent(); await saveAutoMemoryReview(chat, journal, { action, type, control: job });
                        isCurrent = memoryLibrarySnapshot(chat); refresh(); renderJournalList();
                    } catch (error) { status.textContent = error.message; if (target) target.disabled = false; }
                    finally { jobs.delete(job); }
                };
                actions.append(button('编辑并确认总结', () => edit(journal)), button('重试生成待审稿', event => review('retry', event.currentTarget)),
                    button('保留原文 / 放弃待审稿', event => review('discard', event.currentTarget)));
                card.append(actions);
            } else card.append(button('编辑内容 / 分类 / 时间线', () => edit(journal)));
            if (journal.manualMergeSources?.length && !journal.vectorSupersededBy) card.append(button('撤销此次手动合并', async () => {
                try { assertCurrent(); await undoLibraryMemoryMerge(chat, journal, { isCurrent }); isCurrent = memoryLibrarySnapshot(chat); refresh(); renderJournalList(); }
                catch (error) { status.textContent = error.message; }
            }));
            list.append(card);
        }
        if (!list.children.length) list.append(element('p', '没有符合条件的记忆', 'memory-library-empty'));
        status.textContent = `共 ${all.length} 篇记忆；历史剧情索引 ${Object.keys(chat.memoryVectorIndex || {}).filter(id => /^(history|message):/.test(id)).length} 组。`;
    };
    const edit = journal => {
        try { assertCurrent(); } catch (error) { showToast(error.message); return; }
        const editor = element('div', undefined, 'feature-dialog memory-library');
        const card = element('div', undefined, 'feature-dialog-card'); editor.append(card);
        const reviewing = journal?.qualityReview?.status === 'pending';
        card.append(element('h3', reviewing ? '核对并确认总结' : journal ? '编辑记忆' : '添加记忆'));
        if (reviewing) card.append(element('p', '请核对来源、时间与事件；确认后总结才生效。取消保留待审稿，原文继续保留。', 'feature-help'));
        const read = fields(card, journal || {});
        if (journal) original(journal, card);
        const actions = element('div', undefined, 'memory-library-toolbar');
        actions.append(button('取消', () => editor.remove()), button(reviewing ? '确认并启用总结' : '保存', async event => {
            event.currentTarget.disabled = true;
            try {
                assertCurrent();
                if (reviewing) await saveAutoMemoryReview(chat, journal, { action: 'approve', fields: read(), type });
                else await saveLibraryMemory(chat, read(), { existing: journal, isCurrent });
                isCurrent = memoryLibrarySnapshot(chat); editor.remove(); refresh(); renderJournalList();
            } catch (error) { showToast(error.message); event.target.disabled = false; }
        }));
        card.append(actions); overlay.append(editor);
    };
    overlay.querySelector('[data-action="add"]').onclick = () => edit(null);
    for (const input of [filter, from, to, sourceFilter, stateFilter, decayFilter, effectiveFilter]) input.onchange = () => { page = 0; refresh(); };
    let searchTimer;
    search.oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { if (!closed) { page = 0; refresh(); } }, 180); };
    const toast = document.getElementById('toast-notification');
    const toastHome = toast?.parentNode, toastNext = toast?.nextSibling;
    const restoreToast = () => {
        if (toast?.parentNode === overlay) toastHome.insertBefore(toast, toastNext);
    };
    // The fixed phone shell has its own stacking context. Mount simple toasts with the open panel.
    const placeToast = () => {
        if (toast.classList.contains('simple')) overlay.append(toast);
        else restoreToast();
    };
    const toastObserver = toastHome && new MutationObserver(placeToast);
    const closeLibrary = () => {
        closed = true;
        disposeEvidence?.();
        clearTimeout(searchTimer);
        for (const job of jobs) { job.cancelled = true; job.controller?.abort(); }
        toastObserver?.disconnect();
        restoreToast();
        overlay.remove();
    };
    overlay.querySelector('[data-action="close"]').onclick = closeLibrary;
    overlay.querySelector('[data-action="pause"]').onclick = () => { if (indexJob) { indexJob.paused = true; status.textContent = '正在暂停；当前批次完成后保存进度。'; } };
    const index = async (event, rebuild = false) => {
        if (indexJob) return;
        const target = event.currentTarget, control = new AbortController();
        const job = { controller: control, paused: false }; jobs.add(job); indexJob = job;
        const pause = overlay.querySelector('[data-action="pause"]');
        target.disabled = true; pause.disabled = false; status.textContent = '正在过滤历史剧情并建立索引…';
        try {
            assertCurrent();
            if (!getAutoMemorySettings(chat).vectorSearchEnabled) throw new Error('请先在自动记忆设置中启用并配置向量 API');
            await getVectorMemoryContext(chat, '回顾历史剧情的重要事件、约定和关系', control.signal, { fullIndex: true, indexOnly: true, rebuild, shouldPause: () => job.paused,
                onProgress: progress => { if (!closed) status.textContent = `共 ${progress.totalSources} 个来源 / ${progress.totalChunks} 个分块；待建立 ${progress.pendingChunks} 块；本次已完成 ${progress.completedBatches} 批。`; } });
            assertCurrent(); refresh(); status.textContent += job.paused ? ' 已暂停，完成的索引已保存。' : ' 索引已更新。';
        } catch (error) { if (!closed) status.textContent = error.message; }
        finally { jobs.delete(job); indexJob = null; target.disabled = false; pause.disabled = true; }
    };
    overlay.querySelector('[data-action="index"]').onclick = event => index(event);
    overlay.querySelector('[data-action="rebuild"]').onclick = event => index(event, true);
    const integrateSelection = pair => {
        try { assertCurrent(); } catch (error) { showToast(error.message); return; }
        const validIds = getAutoMemoryState(chat).validIds;
        const selected = (chat.memoryJournals || []).filter(journal => selection.has(journal.id) && memoryLibraryCanMerge(chat, journal, validIds));
        if (selected.length < 2) return showToast('请至少选择两篇可整合的记忆');
        const host = overlay.querySelector('.memory-library-groups'); host.replaceChildren();
        const groups = pair && pair.every(journal => selected.includes(journal))
            ? [{ category: (pair[0].category === pair[1].category && pair[0].category) || '未分类', sources: selected }]
            : memoryLibraryGroups(selected);
        for (const group of groups) {
            const section = element('section', undefined, 'memory-library-card'); host.append(section);
            section.append(element('h3', `${group.category} · ${group.sources.length} 篇`));
            for (const warning of inspectMemoryMerge(group.sources)) section.append(element('p', `待核对：${warning}`, 'memory-library-warning'));
            for (const source of group.sources) {
                const details = element('details'), summary = element('summary', `${source.title} · ${describe(source)}`);
                details.append(summary, element('pre', source.content)); original(source, details); section.append(details);
            }
            const output = element('div'), progress = element('p', '可以直接编辑合并内容，或让 AI 整合后再核对。', 'feature-help');
            const read = fields(output, { title: `${group.category} · 合并记忆`, category: group.category === '未分类' ? '' : group.category,
                timeline: [...new Set(group.sources.map(source => source.timeline).filter(Boolean))].join('；'),
                content: group.sources.map(source => `【${source.title}】\n${describe(source)}\n${source.content}`).join('\n\n') });
            const inputs = output.querySelectorAll('input,textarea');
            const hashes = group.sources.map(source => autoMemoryFingerprint(source));
            const sourcesCurrent = () => {
                if (closed || !section.isConnected || !isCurrent()) return false;
                const validIds = getAutoMemoryState(chat).validIds;
                return group.sources.every((source, index) => (chat.memoryJournals || []).includes(source) &&
                    memoryLibraryCanMerge(chat, source, validIds) && autoMemoryFingerprint(source) === hashes[index]);
            };
            let job = null;
            const ai = button('AI 整合 / 重试本组', async () => {
                if (job) return;
                try {
                    assertCurrent(); if (!sourcesCurrent()) throw new Error('来源记忆已变化，请重新选择');
                    job = { cancelled: false, controller: null }; jobs.add(job); ai.disabled = true; save.disabled = true; progress.textContent = '正在整合本组…';
                    const sources = group.sources.map(source => ({ ...source, range: source.range || { start: 0, end: 0 },
                        content: `剧情时间：${source.timeline || '未指定'}；创建日期：${new Date(source.createdAt || 0).toLocaleString()}\n${source.content}` }));
                    const result = await requestAutoMemory(chat, type, sources, 'merged', getAutoMemorySettings(chat), job);
                    assertCurrent(); if (job.cancelled || !sourcesCurrent()) throw new Error('操作已取消或来源已变化');
                    inputs[0].value = result.title; inputs[3].value = result.content;
                    progress.textContent = '整合完成；请对照上方原文和日期后保存。';
                } catch (error) { if (!closed) progress.textContent = `未应用：${error.message}。可重试本组或保留原样。`; }
                finally { jobs.delete(job); job = null; ai.disabled = false; save.disabled = false; }
            });
            const keep = button('保留原样', () => { if (job) { job.cancelled = true; job.controller?.abort(); } section.remove(); });
            const save = button('确认手动合并', async () => {
                save.disabled = true;
                try {
                    assertCurrent(); if (!sourcesCurrent()) throw new Error('来源记忆已变化，请重新选择');
                    await saveLibraryMemory(chat, read(), { sources: group.sources, isCurrent: sourcesCurrent });
                    for (const source of group.sources) selection.delete(source.id);
                    isCurrent = memoryLibrarySnapshot(chat); section.remove(); refresh(); renderJournalList();
                } catch (error) { progress.textContent = error.message; save.disabled = false; }
            });
            const actions = element('div', undefined, 'memory-library-toolbar'); actions.append(ai, keep, save);
            section.append(output, progress, actions);
        }
        host.scrollIntoView({ block: 'start', behavior: 'smooth' });
    };
    overlay.querySelector('[data-action="integrate"]').onclick = () => integrateSelection();
    document.body.append(overlay);
    if (toastObserver) {
        toastObserver.observe(toast, { attributes: true, attributeFilter: ['class'] });
        placeToast();
    }
    refresh();
}
function openMemoryDecaySettings() {
    const type = currentChatType, chat = (type === 'private' ? db.characters : db.groups).find(item => item.id === currentChatId);
    if (!chat) return;
    const isCurrent = memoryLibrarySnapshot(chat), initial = getAutoMemorySettings(chat);
    const overlay = document.createElement('dialog'); overlay.id = 'memory-decay-dialog'; overlay.className = 'memory-library memory-decay-overlay';
    overlay.setAttribute('aria-labelledby', 'memory-decay-title');
    overlay.innerHTML = '<div class="feature-dialog-card"><header><h2 id="memory-decay-title">记忆自然淡化</h2><div class="memory-decay-header-actions"><button type="button" class="memory-decay-nav-button" data-action="close" aria-label="关闭" title="关闭">关闭</button><button type="button" class="sheet-aux memory-decay-help-open memory-decay-nav-button" data-action="help" aria-label="使用说明" title="使用说明">?</button></div></header><div class="memory-decay-control"><label for="memory-decay-enabled">启用记忆淡化</label><input id="memory-decay-enabled" class="panel-switch" type="checkbox" role="switch"></div><div class="memory-decay-control"><label for="memory-decay-preset">预设</label><select id="memory-decay-preset"><option value="fast">易忘日常</option><option value="standard">标准陪伴</option><option value="slow">长情慢忘</option></select></div><div class="memory-decay-control"><label for="memory-decay-refresh">成功回复后回温</label><input id="memory-decay-refresh" class="panel-switch" type="checkbox" role="switch"></div><details class="memory-decay-advanced"><summary>高级参数</summary><div class="memory-decay-grid"><label>保护天数<input id="memory-decay-grace" type="number" min="0" max="3650"></label><label>半衰期（天）<input id="memory-decay-half-life" type="number" min="1" max="3650"></label><label>最低权重<input id="memory-decay-floor" type="number" min="0" max="0.95" step="0.05"></label></div></details><p class="memory-library-status" data-role="status" aria-live="polite"></p><div class="memory-library-toolbar"><button type="button" class="btn btn-secondary" data-action="cancel">取消</button><button type="button" class="btn btn-primary panel-primary" data-action="save"><span>保存</span></button></div></div>';
    const presetValues = { fast: [3, 14, 0.4], standard: [7, 45, 0.5], slow: [14, 90, 0.65] };
    const enabled = overlay.querySelector('#memory-decay-enabled'), refresh = overlay.querySelector('#memory-decay-refresh');
    const preset = overlay.querySelector('#memory-decay-preset'), grace = overlay.querySelector('#memory-decay-grace');
    const halfLife = overlay.querySelector('#memory-decay-half-life'), floor = overlay.querySelector('#memory-decay-floor');
    enabled.checked = initial.memoryDecayEnabled; refresh.checked = initial.memoryRecallRefreshEnabled; preset.value = initial.memoryDecayPreset;
    grace.value = initial.memoryDecayGraceDays; halfLife.value = initial.memoryDecayHalfLifeDays; floor.value = initial.memoryDecayFloor;
    const setIcon = (control, name) => {
        const icon = window.DerivedIcons?.create(name);
        if (icon) control.replaceChildren(icon);
    };
    setIcon(overlay.querySelector('[data-action="close"]'), 'x');
    const helpButton = overlay.querySelector('[data-action="help"]');
    setIcon(helpButton, 'circle-help');
    helpButton.addEventListener('click', () => {
        const help = document.createElement('dialog');
        help.className = 'memory-decay-help-dialog';
        help.setAttribute('aria-labelledby', 'memory-decay-help-title');
        help.innerHTML = '<section class="feature-dialog-card"><header><h2 id="memory-decay-help-title">记忆淡化说明</h2><button type="button" class="memory-decay-nav-button" data-action="close" aria-label="关闭" title="关闭">关闭</button></header><p>记忆淡化只调整向量记忆的排序权重，不会删除或改写记忆正文。收藏与永久锁记忆不参与淡化。</p><p>开启回温后，只有向量记忆实际进入提示内容且回复成功，才更新召回时间与次数。试查不会更改召回记录。</p></section>';
        const closeHelp = help.querySelector('[data-action="close"]');
        setIcon(closeHelp, 'x');
        closeHelp.addEventListener('click', () => help.close());
        help.addEventListener('close', () => help.remove(), { once: true });
        document.body.append(help);
        help.showModal();
    });
    preset.addEventListener('change', () => { [grace.value, halfLife.value, floor.value] = presetValues[preset.value]; });
    const close = () => overlay.close();
    overlay.querySelector('[data-action="close"]').onclick = close;
    overlay.querySelector('[data-action="cancel"]').onclick = close;
    overlay.querySelector('[data-action="save"]').onclick = async event => {
        const target = event.currentTarget; target.disabled = true;
        const before = chat.autoMemorySettings, archiveId = chat.activeArchiveId;
        let next;
        try {
            if (!isCurrent()) throw new Error('聊天或存档已切换，请重新打开设置');
            next = mergeAutoMemorySettings(before, {
                memoryDecayEnabled: enabled.checked, memoryRecallRefreshEnabled: refresh.checked,
                memoryDecayPreset: preset.value, memoryDecayGraceDays: Number(grace.value),
                memoryDecayHalfLifeDays: Number(halfLife.value), memoryDecayFloor: Number(floor.value)
            });
            chat.autoMemorySettings = next;
            await saveData();
            if (!isCurrent()) throw new Error('保存期间聊天或存档已切换');
            showToast('记忆淡化设置已保存'); close();
        } catch (error) {
            if (chat.activeArchiveId === archiveId && chat.autoMemorySettings === next) {
                if (before === undefined) delete chat.autoMemorySettings; else chat.autoMemorySettings = before;
            }
            const archive = chat.archives?.find(item => item.id === archiveId);
            if (archive?.data && chat.activeArchiveId === archiveId) {
                if (before === undefined) delete archive.data.autoMemorySettings; else archive.data.autoMemorySettings = before;
            }
            overlay.querySelector('[data-role="status"]').textContent = error.message || '保存失败，请检查存储空间';
            target.disabled = false;
        }
    };
    overlay.addEventListener('close', () => overlay.remove(), { once: true });
    document.body.append(overlay); overlay.showModal();
}
function setupMemoryLibrary() {
    const entry = document.querySelector('#memory-journal-screen .auto-memory-entry');
    if (!entry) return;
    const master = document.getElementById('journal-smart-memory');
    if (master && !master.sync) mountSmartMemoryControl(master);
    if (!document.getElementById('memory-decay-open')) {
        const button = document.createElement('button'); button.type = 'button'; button.className = 'btn btn-secondary';
        button.id = 'memory-decay-open'; button.textContent = '记忆淡化'; button.title = '记忆自然淡化设置'; button.setAttribute('aria-label', button.title); button.onclick = openMemoryDecaySettings;
        entry.append(button);
    }
    if (!document.getElementById('memory-library-open')) {
        const button = document.createElement('button'); button.type = 'button'; button.className = 'btn btn-secondary';
        button.id = 'memory-library-open'; button.textContent = '管理 / 合并'; button.title = '记忆管理 / 手动合并'; button.setAttribute('aria-label', button.title); button.onclick = openMemoryLibrary;
        entry.append(button);
    }
}
