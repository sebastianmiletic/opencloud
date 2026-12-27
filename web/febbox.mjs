import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const origin = 'https://webdav.febbox.com';
const types = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska' };

// Only two operations on a fixed host. No credentials, filenames or playback
// capabilities in URLs, logs, caches, database rows or server-side sessions.
export function createFebBoxHandler(fetchImpl, env) {
  let active = 0;
  return async (req, res, url) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    const fail = code => { res.writeHead(code); res.end(); };
    const list = url.pathname === '/api/febbox/list';
    if (!list && url.pathname !== '/api/febbox/stream') return fail(404);
    if (req.method !== 'POST') return fail(405);
    const { authorization, range, 'x-febbox-dav': dav, 'x-febbox-path': encoded } = req.headers;
    if (!/^Bearer [^\s]+$/.test(authorization || '')) return fail(401);
    if (!/^Basic [a-zA-Z0-9+/]{4,2048}={0,2}$/.test(dav || '') ||
        !encoded || encoded.length > 4096 || (range && !/^bytes=(?:\d{1,16}-\d{0,16}|-\d{1,16})$/.test(range))) return fail(400);
    let path;
    try { path = decodeURIComponent(encoded); } catch { return fail(400); }
    if (!path.startsWith('/') || /[\\\x00-\x1f]/.test(path) || path.includes('//') ||
        path.split('/').some(part => part === '.' || part === '..') || list !== path.endsWith('/')) return fail(400);
    const type = types[path.match(/\.(mp4|m4v|mov|webm|mkv)$/i)?.[1].toLowerCase()];
    if (!list && !type) return fail(415);
    if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return fail(503);
    if (active >= 24) return fail(429);
    active++;
    const controller = new AbortController();
    const abort = () => controller.abort();
    const timer = setTimeout(abort, 30000);
    res.once('close', abort);
    try {
      const { signal } = controller;
      const access = await fetchImpl(new URL('/rest/v1/rpc/get_my_access', env.SUPABASE_URL), {
        signal, method: 'POST', redirect: 'error', body: '{}',
        headers: { authorization, apikey: env.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }
      });
      if (!access.ok || (await access.json()).state !== 'active') return fail(403);
      let target = new URL(path.split('/').map(encodeURIComponent).join('/'), origin);
      const headers = { Authorization: dav, 'Accept-Encoding': 'identity' };
      if (list) headers.Depth = '1';
      else if (range) headers.Range = range;
      let upstream = await fetchImpl(target, { signal, headers: { ...headers }, method: list ? 'PROPFIND' : 'GET', redirect: 'manual' });
      for (let i = 0; !list && i < 3 && [301,302,303,307,308].includes(upstream.status); i++) {
        await upstream.body?.cancel();
        target = new URL(upstream.headers.get('location'), target);
        if (target.protocol !== 'https:' || target.port || target.username || target.password ||
            !/(^|\.)feb(box|cloud)\.com$/.test(target.hostname)) return fail(502);
        if (target.origin !== origin) delete headers.Authorization;
        upstream = await fetchImpl(target, { signal, headers: { ...headers }, redirect: 'manual' });
      }
      if (!upstream.ok || !upstream.body || (list && upstream.status !== 207) ||
          (!list && ![200,206].includes(upstream.status))) {
        await upstream.body?.cancel();
        return fail([401,403,404,416,429].includes(upstream.status) ? upstream.status : 502);
      }
      if (list) {
        const chunks = [];
        let length = 0;
        for await (const chunk of upstream.body) {
          length += chunk.length;
          if (length > 4 * 1024 * 1024) return fail(413);
          chunks.push(chunk);
        }
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(Buffer.concat(chunks));
        return;
      }
      clearTimeout(timer);
      res.setHeader('Content-Type', type);
      for (const name of ['content-length', 'content-range', 'accept-ranges']) {
        const value = upstream.headers.get(name);
        if (value && !upstream.headers.has('content-encoding')) res.setHeader(name, value);
      }
      res.writeHead(upstream.status);
      await pipeline(Readable.fromWeb(upstream.body), res);
    } catch {
      if (!res.headersSent && !res.destroyed) fail(502);
      else res.destroy();
    } finally {
      clearTimeout(timer);
      res.off('close', abort);
      controller.abort();
      active--;
    }
  };
}
