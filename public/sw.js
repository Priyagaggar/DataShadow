// Caches the app shell only. API traffic is never cached or intercepted.
const CACHE = 'shadow-shell-v1';
self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  const page = await fetch('/', { cache: 'reload' });
  const assets = [...(await page.clone().text()).matchAll(/(?:src|href)="(\/[^"]+)"/g)].map(m => m[1]);
  await cache.put('/', page);
  await cache.addAll(assets);
  await self.skipWaiting();
})()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (event.request.mode === 'navigate') {
      // Network first so updates arrive; cached shell when offline.
      try {
        const fresh = await fetch(event.request);
        if (fresh.ok) await cache.put('/', fresh.clone());
        return fresh;
      } catch { return cache.match('/'); }
    }
    const hit = await cache.match(event.request, { ignoreVary: true });
    if (hit) return hit;
    const fresh = await fetch(event.request);
    if (fresh.ok) await cache.put(event.request, fresh.clone());
    return fresh;
  })());
});
