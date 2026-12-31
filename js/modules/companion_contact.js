// A grant lives only in its requesting page. No messages, prompts or keys go to the worker.
(() => {
    function mode(chat) {
        const auto = !!chat?.autoReply?.enabled, real = chat?.realReply?.enabled === true;
        return auto === real ? null : real ? 'real' : 'auto';
    }
    function onlyWindow() {
        const controller = navigator.serviceWorker?.controller;
        if (!controller) return false;
        return new Promise(resolve => {
            const {port1, port2} = new MessageChannel();
            function finish(ok) {
                clearTimeout(timer);
                port1.close();
                resolve(ok && controller === navigator.serviceWorker.controller);
            }
            const timer = setTimeout(() => finish(false), 3000);
            port1.onmessage = e => finish(e.data === 'single-window');
            try { controller.postMessage({type:'oao-companion-window-count'}, [port2]); }
            catch { finish(false); }
        });
    }
    function create(id) {
        const chat = db.characters.find(item => String(item.id) === id);
        const kind = mode(chat);
        if (!id || !kind || !window.KeepAliveManager?.isEnabled() || !navigator.locks?.request ||
            !navigator.serviceWorker?.controller || typeof dexieDB === 'undefined' || !dexieDB.characters?.get) return null;
        const history = chat.history, archive = chat.activeArchiveId, persona = db.activePersonaId;
        const settings = target => JSON.stringify([target.myName, target.myPersona, target.persona,
            target.autoReply, target.realReply, target.friendRelationship?.revision, target.sceneMode]);
        const initial = settings(chat);
        const grant = { used: false, scope };
        return grant;

        function scope(current, report) {
            const last = history?.at(-1), length = history?.length;
            const fingerprint = JSON.stringify(last);
            let expected = initial, reserved = false, sent = false;
            const matches = target => target && target.activeArchiveId === archive && settings(target) === expected &&
                target.history?.length === length && JSON.stringify(target.history?.at(-1)) === fingerprint;
            function valid() {
                if (!current() || !last || persona !== db.activePersonaId || !db.characters.includes(chat) ||
                    chat.history !== history || history.at(-1) !== last || !matches(chat) ||
                    mode(chat) !== kind || window.UvUScene?.enabled?.(chat, 'private') ||
                    (typeof relationshipCanChat === 'function' && !relationshipCanChat(chat, 'private'))) return false;
                if (kind === 'real' && window.UvURealReply.isQuietNow(chat.realReply, new Date())) return false;
                return true;
            }
            async function verify() {
                if (!valid()) return false;
                if (!await onlyWindow()) {
                    report('无法确认单窗口，已跳过本轮后台联系');
                    return false;
                }
                if (!valid()) return false;
                const saved = await dexieDB.characters.get(chat.id);
                return valid() && matches(saved);
            }
            return {
                chat, kind, valid, verify,
                async reserve() {
                    if (grant.used || !await verify() || grant.used || !valid() || chatGenerationRequests.size) return false;
                    reserved = grant.used = true;
                    report('已占用本次后台联系机会');
                    return true;
                },
                marked() { expected = settings(chat); },
                async beforeSend() {
                    if (!reserved || sent || !await verify() || !valid() || sent) return false;
                    sent = true;
                    report('本次后台联系已发起');
                    return true;
                },
                finish() {
                    if (reserved && !sent) report('本次后台联系未发出，不自动重试');
                }
            };
        }
    }
    window.OAOCompanionContact = window.UvUCompanionContact = window.OwOCompanionContact = {mode, create};
})();
