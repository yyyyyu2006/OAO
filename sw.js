// Pages fills this from the final HTML, after startup resources have been bundled.
const offlineRelease = null;
const appScope = new URL(self.registration.scope);
const appIndex = new URL('index.html', appScope).href;
const offlineCachePrefix = `oao-offline:${appScope.href}:`;
const offlineCacheName = offlineRelease && offlineCachePrefix + offlineRelease.version;
const offlineAssets = new Set(offlineRelease?.assets.map(asset => new URL(asset, appScope).href));

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    if (offlineRelease) {
      const cache = await caches.open(offlineCacheName);
      await cache.addAll([...offlineAssets].map(url => new Request(url, { cache: 'reload' })));
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    if (offlineRelease) {
      const names = await caches.keys();
      await Promise.all(names.filter(name => name.startsWith(offlineCachePrefix) && name !== offlineCacheName)
        .map(name => caches.delete(name)));
    }
    await self.clients.claim();
  })());
});

self.addEventListener('push', event => {
  let payload;
  try { payload = event.data?.json(); } catch { return; }
  if (payload?.type !== 'uvu-focus-done' ||
      typeof payload.id !== 'string' || !/^[a-f0-9-]{36}$/i.test(payload.id) ||
      !Number.isSafeInteger(payload.endsAt) || payload.endsAt > Date.now() + 30000 ||
      payload.endsAt < Date.now() - 300000) return;
  event.waitUntil(self.registration.showNotification('OAO 桌宠', {
    body: '专注完成，休息一下吧。',
    tag: 'uvu-focus-' + payload.id,
    data: { type: 'uvu-focus-done' }
  }));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (!offlineRelease || request.method !== 'GET') return;
  const url = new URL(request.url);
  const isAppNavigation = request.mode === 'navigate' && url.origin === appScope.origin &&
    (url.pathname === appScope.pathname || url.pathname === appScope.pathname + 'index.html');
  // Only handle navigation and known static resources. API/proxy fetches stay on the original path.
  if (!isAppNavigation && (!request.destination || !offlineAssets.has(url.href))) return;
  const key = isAppNavigation ? appIndex : url.href;
  const isShell = isAppNavigation || ['script', 'style'].includes(request.destination);
  event.respondWith(fetchReleaseAsset(request, key, isShell));
});

async function fetchReleaseAsset(request, key, isShell) {
  const cached = () => caches.match(key, { cacheName: offlineCacheName });
  const fallback = isShell ? await cached().catch(() => undefined) : null;
  if (!fallback) {
    try { return await fetch(request); }
    catch (error) {
      if (isShell) throw error;
      const saved = await cached();
      if (!saved) throw error;
      return saved;
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);
  try {
    const response = await fetch(request, { signal: controller.signal });
    if (response.status >= 500 && response.status < 600) {
      controller.abort();
      return fallback;
    }
    if (response.body) {
      // Headers can arrive while the shell body is still stalled. Keep the timeout until EOF.
      const reader = response.clone().body.getReader();
      while (!(await reader.read()).done) {}
    }
    return response;
  } catch (error) {
    controller.abort();
    return fallback;
  } finally {
    clearTimeout(timeout);
  }
}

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
