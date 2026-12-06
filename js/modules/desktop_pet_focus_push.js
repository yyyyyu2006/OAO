'use strict';

const desktopPetFocusPush = (() => {
    let configured;
    async function request(path, method = 'GET', body) {
        const config = await fetch(new URL('assets/desktop-pet/focus-push.json', document.baseURI), {
            cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000)
        });
        if (!config.ok) throw new Error('本站尚未配置站外提醒服务。');
        const { serviceUrl } = await config.json();
        const base = new URL(serviceUrl);
        if (base.protocol !== 'https:' && !(base.origin === location.origin && base.hostname === '127.0.0.1')) {
            throw new Error('提醒服务需要 HTTPS。');
        }
        if (base.search || base.hash || base.username || base.password) throw new Error('提醒服务地址无效。');
        const response = await fetch(new URL(path, base.href.replace(/\/?$/, '/')), {
            method, redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(6000),
            ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        });
        if (!response.ok) throw new Error('提醒服务暂不可用，请重试。');
        return method === 'GET' ? response.json() : undefined;
    }

    function supportsPush() {
        return window.isSecureContext && 'Notification' in window && 'PushManager' in window && 'serviceWorker' in navigator;
    }

    function prepare() {
        configured ||= request('v1/focus/key').then(({ publicKey }) => {
            if (!/^[A-Za-z0-9_-]{87}$/.test(publicKey)) throw new Error('提醒服务的公钥无效。');
            return Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/') + '='), char => char.charCodeAt(0));
        }).catch(error => { configured = null; throw error; });
        return configured;
    }

    async function enable() {
        if (!supportsPush()) throw new Error('当前环境不支持站外提醒。');
        if (await Notification.requestPermission() !== 'granted') throw new Error('请在浏览器设置中允许通知。');
        const registration = await getMessageNotificationRegistration();
        const applicationServerKey = await prepare();
        let subscription = await registration.pushManager.getSubscription();
        if (subscription) {
            const key = new Uint8Array(subscription.options.applicationServerKey || []);
            if (key.length !== applicationServerKey.length || !key.every((byte, index) => byte === applicationServerKey[index])) {
                throw new Error('已有其他通知订阅，请联系站点维护者。');
            }
        } else {
            subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
        }
        return subscription.toJSON();
    }

    return {
        supportsPush, prepare, enable,
        schedule: (timer, subscription) => request('v1/focus/timers/' + timer.id, 'PUT', { endsAt: timer.endsAt, subscription }),
        cancel: timer => request('v1/focus/timers/' + timer.id, 'DELETE')
    };
})();
