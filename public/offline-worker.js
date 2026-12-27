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

// A video element cannot set Authorization on its range requests. Ask only
// the requesting tab for this one file. Nothing is put in Cache Storage.
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || request.destination !== 'video' || url.origin !== self.location.origin ||
      !/^\/api\/febbox\/media\/[a-f0-9-]{36}$/.test(url.pathname)) return;
  event.respondWith((async () => {
    const client = await self.clients.get(event.clientId);
    if (!client) return Response.error();
    const { port1, port2 } = new MessageChannel();
    const headers = await new Promise(resolve => {
      const timer = setTimeout(() => resolve(null), 10000);
      port1.onmessage = e => { clearTimeout(timer); resolve(e.data); };
      client.postMessage({ type: 'febbox-range', path: url.pathname }, [port2]);
    });
    port1.close();
    if (!headers) return Response.error();
    const range = request.headers.get('range');
    if (range) headers.Range = range;
    return fetch('/api/febbox/stream', { method: 'POST', headers, credentials: 'omit',
      redirect: 'error', cache: 'no-store', signal: request.signal });
  })());
});
