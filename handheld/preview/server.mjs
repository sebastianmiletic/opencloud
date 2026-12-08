import { createServer } from 'node:http';
import { open, readFile, stat } from 'node:fs/promises';
import { createHandheld } from '../../web/handheld.mjs';

const [frame, controls] = process.argv.slice(2);
const origin = process.env.OPENCLOUD_PREVIEW_UPSTREAM || 'https://opencloud-web.onrender.com';
const handheld = createHandheld({
  async request(path) {
    const response = await fetch(origin + path, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error('Catalog request failed');
    return response.json();
  },
  async fetchImpl(url, options) { return fetch(url, options); },
  broadcasts: {
    async lookup(params) {
      const response = await fetch(origin + '/api/sports-broadcasts?' + params, { signal: AbortSignal.timeout(8000) });
      return response.ok ? response.json() : null;
    }
  }
});
const html = await readFile(new URL('./index.html', import.meta.url));
createServer(async (req, res) => {
  const localHosts = ['localhost:1446', '127.0.0.1:1446'];
  const url = new URL(req.url, 'http://localhost');
  function send(status, type, body) {
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(body);
  }
  try {
    if (!localHosts.includes(req.headers.host) ||
        (req.headers.origin && !localHosts.some(host => req.headers.origin === 'http://' + host))) {
      return send(403, 'text/plain', '');
    }
    if (req.method === 'GET' && url.pathname === '/') return send(200, 'text/html; charset=utf-8', html);
    if (req.method === 'GET' && url.pathname === '/api/handheld') {
      const data = await handheld(url.searchParams);
      return send(data === null ? 404 : 200, 'text/plain; charset=utf-8', data ?? '');
    }
    if (req.method === 'POST' && url.pathname === '/api/handheld/account') {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 12000) return send(413, 'text/plain', '');
      }
      const response = await fetch(origin + url.pathname, { method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body,
        signal: AbortSignal.timeout(24000) });
      return send(response.status, 'text/plain; charset=utf-8', await response.text());
    }
    if (req.method === 'GET' && url.pathname === '/frame') {
      const meta = await stat(frame);
      const tag = '"' + meta.mtimeMs + '"';
      if (req.headers['if-none-match'] === tag) { res.writeHead(304); return res.end(); }
      res.setHeader('ETag', tag);
      return send(200, 'image/bmp', await readFile(frame));
    }
    if (req.method === 'POST' && url.pathname === '/input') {
      if (!/^(?:10|[0-9]|click \d{1,3} \d{1,3})$/.test(url.searchParams.get('key') || '')) return send(400, 'text/plain', '');
      // Opening read/write avoids hanging if the preview has exited.
      const pipe = await open(controls, 'r+');
      try { await pipe.writeFile(url.searchParams.get('key') + '\n'); } finally { await pipe.close(); }
      return send(204, 'text/plain', '');
    }
    send(404, 'text/plain', '');
  } catch { send(502, 'text/plain', 'Preview unavailable'); }
}).listen(1446, '127.0.0.1', () => console.log('OpenCloud handheld preview http://localhost:1446'));
