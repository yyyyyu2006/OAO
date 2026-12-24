// Read-only observation of the final provider body. No payload or credentials are retained.
(function(root){
    'use strict';
    const records=new Map(), recalls=new Map(), cacheInputs=new Map(), SETTING='uvu-request-diagnostics.v1',MAX_FIELDS=256,MAX_CHARS=2*1024*1024,TTL=60*60*1000;
    let enabled=false,sequence=0,attemptSequence=0;
    function readEnabled() {
        try { return root.localStorage?.getItem(SETTING) === 'true'; } catch (_) { return false; }
    }
    enabled = readEnabled();
    const compact=(value,max=100)=>String(value??'').slice(0,max);
    function hash(text){let a=2166136261,b=5381;for(const c of String(text)){const n=c.codePointAt(0);a=Math.imul(a^n,16777619);b=Math.imul(b,33)^n;}return (a>>>0).toString(16)+(b>>>0).toString(16);}
    function key(chat,type){return JSON.stringify([String(chat.id),type,String(chat.activeArchiveId??''),hash(JSON.stringify([chat.myName,chat.myPersona,chat.me?.persona,typeof db === 'undefined' ? null : db.activePersonaId]))]);}
    function prune() {
        for (const [id, record] of records) if (Date.now() - record.timestamp > TTL) records.delete(id);
        while (records.size > 16) records.delete(records.keys().next().value);
        for (const id of cacheInputs.keys()) if (!records.has(id)) cacheInputs.delete(id);
    }
    const recallReasons = new Set([
        'disabled', 'unavailable', 'greeting', 'empty-query', 'no-sources', 'configuration',
        'similarity', 'index-budget', 'index-incomplete', 'rerank-empty', 'rerank-threshold', 'context-budget',
        'selection-empty', 'selection-fallback-empty',
        'pipeline-budget', 'timeout', 'lookup-error', 'cancelled', 'source-changed', 'cache',
        'prepared', 'excluded-at-assembly', 'scan-limit', 'not-matched', 'applied'
    ]);
    const terminal = new Set(['completed', 'failed', 'cancelled', 'stale']);
    function pruneRecalls() {
        for (const [id, row] of recalls) if (Date.now() - row.timestamp > TTL) recalls.delete(id);
        while (recalls.size > 20) recalls.delete(recalls.keys().next().value);
    }
    function applyEnabled(next) {
        const changed = enabled !== next;
        enabled = next;
        if (!enabled) clear();
        if (changed) root.dispatchEvent?.(new Event('uvu:request-diagnostics-changed'));
    }
    function setEnabled(value) {
        const next = value === true;
        root.localStorage.setItem(SETTING, String(next));
        applyEnabled(next);
        return enabled;
    }
    root.addEventListener?.('storage', event => {
        if (event.key !== SETTING && event.key !== null) return;
        try { if (event.storageArea !== root.localStorage) return; } catch (_) { applyEnabled(false); return; }
        if (event.newValue !== 'true') applyEnabled(false);
        applyEnabled(readEnabled());
    });
    function startRecall(chat, type) {
        if (!enabled || !chat) return null;
        const ticket = { key: key(chat, type), attemptId: ++attemptSequence, history: chat.history };
        recalls.set(ticket.attemptId, {
            key: ticket.key, attemptId: ticket.attemptId, timestamp: Date.now(),
            phase: 'searching', reason: '', delivery: '', eligible: 0, prepared: 0, applied: 0, sources: []
        });
        pruneRecalls();
        return ticket;
    }
    function pendingRecall(ticket) {
        if (!enabled || !ticket) return null;
        pruneRecalls();
        const row = recalls.get(ticket.attemptId);
        return row?.key === ticket.key && !terminal.has(row.delivery) ? row : null;
    }
    function sameRecallScope(chat, type, ticket) {
        return key(chat, type) === ticket.key && chat.history === ticket.history;
    }
    function updateRecall(ticket, phase, reason, counts = {}) {
        const row = pendingRecall(ticket);
        if (!row || row.delivery || !recallReasons.has(reason) ||
            !['disabled', 'skipped', 'no-sources', 'no-pass', 'prepared', 'failed'].includes(phase)) return;
        row.phase = phase;
        row.reason = reason;
        if (Number.isSafeInteger(counts.eligible) && counts.eligible >= 0) row.eligible = counts.eligible;
        if (Number.isSafeInteger(counts.prepared) && counts.prepared >= 0) row.prepared = counts.prepared;
    }
    function finishRecall(ticket, chat, type, status) {
        const row = pendingRecall(ticket);
        if (!row || !terminal.has(status)) return;
        row.delivery = status === 'cancelled' || sameRecallScope(chat, type, ticket) ? status : 'stale';
        if (row.delivery === 'cancelled' || row.delivery === 'stale') {
            row.phase = row.delivery;
            row.reason = row.delivery === 'cancelled' ? 'cancelled' : 'source-changed';
            row.sources = [];
        } else if (row.phase === 'searching' || row.phase === 'prepared' && status === 'failed') {
            row.phase = 'failed';
            row.reason = 'unavailable';
        }
    }
    function getRecalls(chat, type = 'private') {
        if (!enabled || !chat) return [];
        pruneRecalls();
        const id = key(chat, type);
        return [...recalls.values()].reverse().filter(row => row.key === id).map(({ key: scope, ...row }) =>
            ({ ...row, sources: row.sources.map(source => ({ ...source })) }));
    }
    function setRecallFeedback(chat, type, attemptId, sourceId, revision, feedback) {
        if (!enabled || !['useful', 'irrelevant', null].includes(feedback)) return false;
        pruneRecalls();
        const row = recalls.get(attemptId);
        const source = row?.key === key(chat, type) && row.phase === 'applied' &&
            row.sources.find(item => item.id === sourceId && item.revision === revision);
        if (!source) return false;
        source.feedback = feedback;
        source.irrelevant = feedback === 'irrelevant';
        return true;
    }
    function recallFeedback(chat, type = 'private') {
        const choices = new Map();
        for (const row of getRecalls(chat, type)) {
            if (row.delivery !== 'completed') continue;
            for (const source of row.sources) {
                const identity = JSON.stringify([source.id, source.revision]);
                if (!choices.has(identity) && source.feedback) choices.set(identity, source.feedback);
            }
        }
        return choices;
    }
    function flagRecall(chat, type, attemptId, sourceId, revision) {
        if (!enabled) return false;
        pruneRecalls();
        const row = recalls.get(attemptId);
        const source = row?.key === key(chat, type) && row.phase === 'applied' &&
            row.sources.find(item => item.id === sourceId && item.revision === revision);
        if (!source) return false;
        const next = source.irrelevant ? null : 'irrelevant';
        return setRecallFeedback(chat, type, attemptId, sourceId, revision, next) && next === 'irrelevant';
    }
    function begin(chat,type,body,options={}){
        if(!enabled||!chat||!body)return null;
        prune();
        const recall = pendingRecall(options.recallTicket);
        if (options.recallTicket && (!recall || recall.delivery || !sameRecallScope(chat, type, options.recallTicket))) return null;
        const fields=[],texts=[];let textChars=0,fieldCount=0,opaqueParts=0,scanned=0,truncated=false;
        const add=(text,path,role)=>{if(typeof text!=='string')return;textChars+=text.length;fieldCount++;
            if(fields.length<MAX_FIELDS)fields.push({path,role:['system','user','assistant','model','tool'].includes(role)?role:'other',chars:text.length});else truncated=true;
            const size=texts.length<MAX_FIELDS?Math.min(text.length,Math.max(0,MAX_CHARS-scanned)):0;if(size)texts.push({text:text.slice(0,size),path,system:role==='system'});scanned+=size;if(size<text.length)truncated=true;};
        if(Array.isArray(body.messages))body.messages.forEach((m,i)=>{const path='messages['+i+'].content';if(typeof m.content==='string')add(m.content,path,m.role);else if(Array.isArray(m.content))m.content.forEach((p,j)=>{if(typeof p?.text==='string')add(p.text,path+'['+j+'].text',m.role);else opaqueParts++;});});
        else if(Array.isArray(body.contents)){
            (body.system_instruction?.parts||[]).forEach((p,j)=>{if(typeof p?.text==='string')add(p.text,'system_instruction.parts['+j+'].text','system');else opaqueParts++;});
            body.contents.forEach((m,i)=>(m.parts||[]).forEach((p,j)=>{if(typeof p?.text==='string')add(p.text,'contents['+i+'].parts['+j+'].text',m.role);else opaqueParts++;}));
        }
        const match=(fragment,systemOnly=false)=>{if(typeof fragment!=='string'||!fragment)return {chars:0,matched:false,paths:[]};const paths=texts.filter(f=>(!systemOnly||f.system)&&f.text.includes(fragment)).map(f=>f.path);return {chars:fragment.length,matched:paths.length?true:truncated?null:false,paths:paths.slice(0,8)};};
        const blocks=[];
        for(const kind of ['memo','autonomousMemo','memoryCommitmentCue','lifeBus','vector','environment','mcp','documents','music','calendar','sticker','stickerKnowledge', ...(options.blocks?.shortNotes ? ['shortNotes'] : [])])blocks.push({kind,...match(options.blocks?.[kind],true)});
        for(const kind of ['visualMemory','visualReferenceAlbum']){
            const block=options.blocks?.[kind];
            const attached=block?.attached===true?1:Number(block?.attached)||0;
            blocks.push({kind,...match(block?.fragment,true),attached:Math.min(2,Math.max(0,Math.floor(attached)))});
        }
        const sources=(values,systemOnly)=>Array.isArray(values)?values.slice(0,100).map(v=>({id:compact(v.id),label:compact(v.title||v.name||v.id,80),...match(v.fragment,systemOnly)})):[];
        const factChange=options.memoryFactReplacement;
        const memoryFactReplacement=factChange&&typeof factChange==='object'?{
            queryMode:['historical','mixed'].includes(factChange.queryMode)?factChange.queryMode:'current',triggered:factChange.triggered===true,
            relations:Array.isArray(factChange.relations)?factChange.relations.slice(0,20).map(item=>({
                supersedingId:compact(item.supersedingId),supersededId:compact(item.supersededId),
                oldSuppressed:item.oldSuppressed===true,oldAnnotated:item.oldAnnotated===true,
                effectiveDate:/^\d{4}-\d{2}-\d{2}$/.test(item.effectiveDate||'')?item.effectiveDate:''
            })):[]
        }:null;
        const report={id:++sequence,timestamp:Date.now(),status:'dispatched',textChars,fieldCount,opaqueParts,fields,truncated,
            blocks,journals:sources(options.journals,true),worldBooks:sources(options.worldBooks,false),memoryFactReplacement,
            sourcesTruncated:(options.journals?.length>100||options.worldBooks?.length>100)===true};
        if (options.eventRecall) {
            const events = root.UvUMemoryEventRecall?.diagnostic(options.eventRecall);
            if (events) {
                report.eventRecall = events;
                if (events.mode === 'on') blocks.push({ kind: 'eventMemory', ...match(options.blocks?.eventMemory, true) });
            }
        }
        const id = key(chat, type);
        if (recall) {
            report.attemptId = recall.attemptId;
            recall.delivery = 'dispatched';
            const vector = blocks.find(block => block.kind === 'vector');
            if (vector.matched === true && recall.phase === 'prepared') {
                recall.phase = 'applied';
                if (recall.reason !== 'cache') recall.reason = 'applied';
                recall.applied = options.vectorSources?.length ?? 0;
                recall.sources = (options.vectorSources || []).slice(0, 10)
                    .filter(source => typeof source.id === 'string' && source.id.length <= 256 && typeof source.revision === 'string' && source.revision.length <= 80)
                    .map(source => ({ id: source.id, revision: source.revision, derivedHistory: source.derivedHistory === true }));
            } else if (recall.phase === 'prepared') {
                recall.phase = 'not-applied';
                recall.reason = vector.matched === null ? 'scan-limit' : vector.chars ? 'not-matched' : 'excluded-at-assembly';
            }
        }
        if (report.attemptId && (records.get(id)?.attemptId ?? 0) > report.attemptId) return null;
        records.delete(id); records.set(id, report); prune();
        return { key: id, id: report.id };
    }
    function observeCache(ticket, wire, route) {
        const observer = root.UvURequestCacheObservation;
        if (!enabled || !ticket || !observer || typeof wire !== 'string') return;
        prune();
        const report = records.get(ticket.key);
        if (report?.id !== ticket.id || report.cache) return;
        report.cache = { state: 'pending', sharedBytes: null, usage: observer.usage(null) };
        const previous = cacheInputs.get(ticket.key);
        const next = observer.snapshot(wire, route).catch(() => null);
        cacheInputs.set(ticket.key, next);
        Promise.all([previous, next]).then(([a, b]) => {
            if (records.get(ticket.key) !== report) return;
            Object.assign(report.cache, observer.compare(a, b));
        });
    }
    function finish(ticket, status, usage) {
        if (!enabled || !ticket) return;
        prune();
        const report = records.get(ticket.key);
        if (report?.id !== ticket.id || terminal.has(report.status) || !terminal.has(status)) return;
        report.status = status;
        if (report.cache && usage != null) report.cache.usage = root.UvURequestCacheObservation.usage(usage);
    }
    function get(chat,type='private'){if(!enabled||!chat)return null;prune();const value=records.get(key(chat,type));return value?JSON.parse(JSON.stringify(value)):null;}
    function clear(chat, type = 'private') {
        if (!chat) { records.clear(); recalls.clear(); cacheInputs.clear(); return; }
        const id = key(chat, type);
        records.delete(id);
        cacheInputs.delete(id);
        for (const [attemptId, row] of recalls) if (row.key === id) recalls.delete(attemptId);
    }
    root.UvURequestDiagnostics = { isEnabled: () => enabled, setEnabled, begin, observeCache, finish, get, clear,
        startRecall, updateRecall, finishRecall, getRecalls, flagRecall, setRecallFeedback, recallFeedback };
})(typeof globalThis!=='undefined'?globalThis:window);
