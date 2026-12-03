const OFFLINE_SHELL = 'opencloud-offline-shell-v1';
const OFFLINE_PAGE = '/offline.html';

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const shell = await caches.open(OFFLINE_SHELL);
    const response = await fetch(OFFLINE_PAGE, { cache: 'reload' });
    if (!response.ok) throw new Error('Offline page unavailable');
    const html = await response.clone().text();
    // Vite emits the offline entry and its shared chunks as module scripts and preloads.
    const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/g)].map(match => match[1]);
    if (!assets.length) throw new Error('Offline assets unavailable');
    await shell.addAll(assets);
    await shell.put(OFFLINE_PAGE, response);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate' && ['/', OFFLINE_PAGE].includes(url.pathname)) {
    event.respondWith(fetch(request).catch(async () => {
      const shell = await caches.open(OFFLINE_SHELL);
      return await shell.match(OFFLINE_PAGE) || Response.error();
    }));
  } else if (url.pathname.startsWith('/assets/')) {
    event.respondWith((async () => {
      const shell = await caches.open(OFFLINE_SHELL);
      return await shell.match(request) || fetch(request);
    })());
  }
});
