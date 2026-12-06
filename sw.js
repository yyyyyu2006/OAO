// A basic service worker to make the app installable
self.addEventListener('install', (event) => {
  console.log('Service worker installing...');
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('push', event => {
  let payload;
  try { payload = event.data?.json(); } catch { return; }
  if (payload?.type !== 'uvu-focus-done' ||
      typeof payload.id !== 'string' || !/^[a-f0-9-]{36}$/i.test(payload.id) ||
      !Number.isSafeInteger(payload.endsAt) || payload.endsAt > Date.now() + 30000 ||
      payload.endsAt < Date.now() - 300000) return;
  event.waitUntil(self.registration.showNotification('UvU 桌宠', {
    body: '专注完成，休息一下吧。',
    tag: 'uvu-focus-' + payload.id,
    data: { type: 'uvu-focus-done' }
  }));
});

self.addEventListener('fetch', (event) => {
  // This basic service worker doesn't intercept any requests.
  // It just lets the browser handle them as usual.
  return;
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const { chatId, chatType } = event.notification.data || {};
  const opensApp = ['uvu-notification-test', 'uvu-focus-done'].includes(event.notification.data?.type);
  if (!opensApp && (typeof chatId !== 'string' || !['private', 'group'].includes(chatType))) return;
  event.waitUntil((async () => {
    const scope = new URL(self.registration.scope);
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = windows.find(item => {
      const url = new URL(item.url);
      return url.origin === scope.origin && (url.pathname === scope.pathname || url.pathname === scope.pathname + 'index.html');
    });
    if (client) {
      await client.focus();
      if (!opensApp) client.postMessage({ type: 'uvu-open-chat', chatId, chatType });
    } else {
      if (!opensApp) scope.hash = 'uvu-notification=' + encodeURIComponent(JSON.stringify({ chatId, chatType }));
      await self.clients.openWindow(scope.href);
    }
  })());
});
