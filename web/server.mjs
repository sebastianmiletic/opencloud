import { createFebBoxHandler } from './febbox.mjs';
import { createBooksHandler } from './books.mjs';
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sportsUpstream } from '../js/sports-data.js';
import { createStandingsHandler } from '../js/sports-standings-server.js';
import { createSportsBroadcasts } from './sports-broadcasts.mjs';
import { createHandheld } from './handheld.mjs';
import { createHandheldAccount } from './handheld-account.mjs';
import { sportsContentUpstream, standingsUpstream } from '../js/sports-standings.js';

const project = fileURLToPath(new URL('../', import.meta.url));
const mime = { '.html': 'text/html', '.js': 'application/javascript', '.mjs': 'application/javascript', '.wasm': 'application/wasm', '.css': 'text/css',
  '.json': 'application/json', '.mp4': 'video/mp4', '.webm': 'video/webm', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.webp': 'image/webp' };

export function publicConfig(env, version, broadcastsEnabled = false) {
  return { TMDB_API_BASE: '/api/tmdb', OMDB_API_BASE: '/api/omdb',
    SUPABASE_URL: env.SUPABASE_URL || '', SUPABASE_ANON_KEY: env.SUPABASE_ANON_KEY || '',
    MOVIE_DOWNLOAD_CATALOG_URL: env.MOVIE_DOWNLOAD_CATALOG_URL || '',
    APP_VERSION: version, APP_PLATFORM: 'web', APP_ARCHITECTURE: 'browser',
    SPORTS_BROADCASTS_ENABLED: broadcastsEnabled,
    ...(env.RENDER === 'true' && env.IS_PULL_REQUEST !== 'true' && env.RENDER_EXTERNAL_URL
      ? { WHATS_NEW_ORIGIN: env.RENDER_EXTERNAL_URL } : {}) };
}

export function upstreamFor(url, env) {
  let upstream;
  const headers = { Accept: 'application/json' };
  const markers = /^\/api\/segments\/(tt\d{5,12}|[1-9]\d{0,8})\/(\d{1,4})\/([1-9]\d{0,4})$/.exec(url.pathname);
  if (markers) {
    const [, id, season, episode] = markers;
    const imdb = id.startsWith('tt');
    upstream = new URL(imdb ? 'https://api.introdb.app/segments' : 'https://api.theintrodb.org/v4/media');
    upstream.search = new URLSearchParams({ [imdb ? 'imdb_id' : 'tmdb_id']: id, season, episode });
    return { url: upstream, headers };
  }
  if (url.pathname.startsWith('/api/tmdb/')) {
    const route = url.pathname.slice('/api/tmdb'.length);
    // Read-only catalog routes, never arbitrary destinations or account APIs.
    if (!/^\/(movie|tv|search|discover|trending|genre|collection|person|configuration)(\/[a-zA-Z0-9_-]+)*$/.test(route) &&
        !/^\/watch\/providers\/(regions|movie|tv)$/.test(route)) return null;
    upstream = new URL(`https://api.themoviedb.org/3${route}`);
    headers.Authorization = `Bearer ${env.TMDB_BEARER_TOKEN}`;
  } else if (url.pathname === '/api/omdb') {
    upstream = new URL('https://www.omdbapi.com/');
  } else if (url.pathname === '/api/sports') {
    upstream = sportsUpstream(url.searchParams.get('resource'), Object.fromEntries(url.searchParams));
    return upstream ? { url: upstream, headers: { ...headers, 'Accept-Language': 'en' } } : null;
  } else return null;
  for (const [key, value] of url.searchParams) {
    if (!['api_key', 'apikey', 'access_token', 'callback'].includes(key.toLowerCase())) upstream.searchParams.append(key, value);
  }
  if (url.pathname === '/api/omdb') upstream.searchParams.set('apikey', env.OMDB_API_KEY);
  return { url: upstream, headers };
}

export function createWebServer({ env = process.env, root = path.join(project, 'web-dist'), version = 'web', fetchImpl = fetch } = {}) {
  const cache = new Map();
  const books = createBooksHandler(fetchImpl, env);
  const standings = createStandingsHandler({ fetchImpl });
  const broadcasts = createSportsBroadcasts(env, fetchImpl);
  async function handheldRequest(route) {
    const url = new URL(route, 'http://localhost');
    const kind = url.searchParams.get('kind');
    const espn = url.pathname === '/api/standings' ? standingsUpstream(url.searchParams.get('league'))
      : url.pathname === '/api/sports-content'
        ? sportsContentUpstream(kind, url.searchParams.get(kind === 'highlight-clip' ? 'id' : 'league')) : null;
    const upstream = espn ? { url: espn, headers: { Accept: 'application/json' } } : upstreamFor(url, env);
    if (!upstream) throw new Error('Invalid handheld request');
    const response = await fetchImpl(upstream.url, {
      headers: upstream.headers, redirect: 'error', signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) throw new Error('Handheld catalog unavailable');
    const body = await response.text();
    if (body.length > 4 * 1024 * 1024) throw new Error('Oversized handheld response');
    return JSON.parse(body);
  }
  const handheld = createHandheld({ env, broadcasts, fetchImpl, request: handheldRequest });
  const handheldAccount = createHandheldAccount({ env, fetchImpl, request: handheldRequest });
  const febbox = createFebBoxHandler(fetchImpl, env);
  let accountRequests = 0;
  let inFlight = 0;
  return http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), usb=(), serial=()');
    res.setHeader('Content-Security-Policy-Report-Only',
      "default-src 'self'; base-uri 'self'; object-src 'none'; form-action 'self'; frame-ancestors 'self'; " +
      "script-src 'self' 'unsafe-inline' https://*.supabase.co; " +
      "style-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com; " +
      "img-src 'self' https://standardebooks.org https://archive.org https://*.archive.org https://covers.openlibrary.org https://www.gutenberg.org https://*.mzstatic.com data: blob: https://image.tmdb.org https://*.tmdb.org https://a.espncdn.com https://*.espncdn.com https://*.akamaized.net https://img.thesports.com https://*.thesports.com https://upload.wikimedia.org; " +
      "connect-src 'self' https://*.supabase.co https://api.themoviedb.org https://image.tmdb.org https://*.tmdb.org https://api.cameltv.live https://opensubtitles-v3.strem.io https://subs5.strem.io; " +
      "media-src 'self' blob: https:; frame-src https://vidsrc.cc https://embedmaster.link https://vsembed.ru https://vidsrc.me https://vidsrc.to https://moviesapi.to https://vixsrc.to https://vidlink.pro https://vidnest.fun https://cinesrc.st https://vidfast.pro https://*.cineflix.st https://*.aether.bar https://cloudorchestranova.com https://stellarconductornexus.com https://data.vidsrcme.ru https://www.espn.com https://espnmedia-cdn.akamaized.net;")
    const send = (status, body, type = 'application/json', caching = 'no-store') => {
      res.writeHead(status, { 'Content-Type': type, 'Cache-Control': caching });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    try {
      if ((req.url || '').length > 4096) return send(414, '{}');
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/febbox/')) return await febbox(req, res, url);
      if (url.pathname === '/api/handheld/account' && req.method === 'POST') {
        if (!String(req.headers['content-type']).startsWith('application/x-www-form-urlencoded')) return send(415, '{}');
        if (accountRequests >= 12) return send(429, 'error\tAccount service is busy.\n', 'text/plain; charset=utf-8');
        accountRequests++;
        try {
          let size = 0;
          const chunks = [];
          for await (const chunk of req.iterator({ destroyOnReturn: false })) {
            size += chunk.length;
            if (size > 12_000) return send(413, '{}');
            chunks.push(chunk);
          }
          const result = await handheldAccount(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
          return send(200, result, 'text/plain; charset=utf-8');
        } catch { return send(200, 'error\tAccount service unavailable. Try again.\n', 'text/plain; charset=utf-8'); }
        finally { accountRequests--; }
      }
      if (/^\/api\/books(?:\/|$)/.test(url.pathname)) return await books(req, res, url);
      if (!['GET', 'HEAD'].includes(req.method)) { res.setHeader('Allow', 'GET, HEAD'); return send(405, '{}'); }
      if (url.pathname === '/handheld/sign-in' || url.pathname === '/handheld/sign-in.js') {
        const script = url.pathname.endsWith('.js');
        if (!script) {
          const authOrigin = env.SUPABASE_URL ? new URL(env.SUPABASE_URL).origin : "'none'";
          res.setHeader('Content-Security-Policy', `default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self' ${authOrigin}; form-action 'none'; frame-ancestors 'none'`);
          res.setHeader('Referrer-Policy', 'no-referrer');
        }
        const source = await readFile(new URL(script ? './handheld-sign-in.js' : './handheld-sign-in.html', import.meta.url));
        return send(200, source, script ? 'application/javascript; charset=utf-8' : 'text/html; charset=utf-8');
      }
      if (url.pathname === '/api/handheld') {
        if (inFlight >= 24) return send(429, 'Busy. Try again.', 'text/plain; charset=utf-8');
        inFlight++;
        try {
          const body = await handheld(url.searchParams);
          return send(body === null ? 404 : 200, body ?? '', 'text/plain; charset=utf-8');
        } finally { inFlight--; }
      }
      if (['/api/standings', '/api/sports-content'].includes(url.pathname)) return await standings(req, res, url);
      if (url.pathname === '/api/sports-broadcasts') {
        const data = await broadcasts.lookup(url.searchParams);
        return data ? send(200, JSON.stringify(data)) : send(404, '{}');
      }
      const caption = /^\/api\/captions\/([a-z]{2})\/(\d{1,12})$/.exec(url.pathname);
      if (caption && !url.search) {
        if (inFlight >= 24) return send(429, '{}');
        inFlight++;
        try {
          const source = `https://subs5.strem.io/${caption[1]}/download/subencoding-stremio-utf8/src-api/file/${caption[2]}`;
          const upstream = await fetchImpl(source, { redirect: 'error', signal: AbortSignal.timeout(8000) });
          if (!upstream.ok || !upstream.body || /html/i.test(upstream.headers.get('content-type') || '')) {
            await upstream.body?.cancel();
            return send(502, '{}');
          }
          const chunks = [];
          let size = 0;
          for await (const chunk of upstream.body) {
            size += chunk.length;
            if (size > 2097152) return send(413, '{}');
            chunks.push(chunk);
          }
          return send(200, Buffer.concat(chunks), 'text/plain; charset=utf-8', 'public, max-age=3600');
        } catch { return send(502, '{}'); }
        finally { inFlight--; }
      }
      if (url.pathname === '/healthz') return send(200, '{"ok":true}');
      if (url.pathname === '/env.js') return send(200, `window.ENV = ${JSON.stringify(publicConfig(env, version, broadcasts.enabled))};`, 'application/javascript');
      if (url.pathname.startsWith('/api/')) {
        const upstream = upstreamFor(url, env);
        if (!upstream) return send(404, '{}');
        const key = upstream.url.href;
        const sports = url.pathname === '/api/sports';
        const cacheable = !sports || url.searchParams.get('resource') === 'schedule';
        const caching = cacheable ? `public, max-age=${sports ? 15 : 60}` : 'no-store';
        const cached = cacheable && cache.get(key);
        if (cached && cached.expires > Date.now()) return send(200, cached.body, 'application/json', caching);
        if (inFlight >= 24) { res.setHeader('Retry-After', '5'); return send(429, '{"error":"Busy. Retry shortly."}'); }
        inFlight++;
        try {
          const response = await fetchImpl(upstream.url, { headers: upstream.headers, redirect: 'error', signal: AbortSignal.timeout(15000) });
          if (!response.ok) return send(response.status, '{"error":"Catalog request failed"}');
          const body = await response.text();
          if (sports && body.length > 3 * 1024 * 1024) throw new Error('Oversized sports response');
          const parsed = JSON.parse(body);
          if (cacheable && (!sports || parsed.status === 200)) {
            if (cache.size >= 500) cache.delete(cache.keys().next().value);
            cache.set(key, { body, expires: Date.now() + (sports ? 15000 : 60000) });
          }
          return send(200, body, 'application/json', sports && parsed.status !== 200 ? 'no-store' : caching);
        } catch { return send(502, '{"error":"Catalog temporarily unavailable"}'); }
        finally { inFlight--; }
      }
      const pathname = decodeURIComponent(url.pathname);
      // Publish only build artifacts. Never serve repo files, dotfiles or maps.
      if (pathname.split('/').some(part => part.startsWith('.')) || pathname.endsWith('.map')) return send(404, '{}');
      const file = path.resolve(root, `.${pathname === '/' ? '/index.html' : pathname}`);
      if (!file.startsWith(path.resolve(root) + path.sep)) return send(404, '{}');
      if (!(await stat(file)).isFile()) return send(404, '{}');
      const body = await readFile(file);
      const caching = pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
      const type = mime[path.extname(file)] || 'application/octet-stream';
      if (type.startsWith('video/')) {
        res.setHeader('Accept-Ranges', 'bytes');
        const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
        if (req.method === 'GET' && range && (range[1] || range[2]) && !req.headers['if-range']) {
          const start = range[1] ? Number(range[1]) : Math.max(0, body.length - Number(range[2]));
          const end = range[1] && range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
          if (start > end || start >= body.length) {
            res.setHeader('Content-Range', `bytes */${body.length}`);
            return send(416, '');
          }
          res.setHeader('Content-Range', `bytes ${start}-${end}/${body.length}`);
          res.setHeader('Content-Length', end - start + 1);
          return send(206, body.subarray(start, end + 1), type, caching);
        }
        res.setHeader('Content-Length', body.length);
      }
      send(200, body, type, caching);
    } catch { send(404, '{}'); }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const required = ['TMDB_BEARER_TOKEN', 'OMDB_API_KEY', 'SUPABASE_URL', 'SUPABASE_ANON_KEY'];
  if (required.some(key => !process.env[key])) throw new Error('Missing configuration: ' + required.filter(key => !process.env[key]).join(', '));
  const pkg = JSON.parse(await readFile(path.join(project, 'package.json'), 'utf8'));
  const server = createWebServer({ version: pkg.version });
  server.listen(Number(process.env.PORT || 10000), '0.0.0.0', () => console.log('OpenCloud web server ready'));
  process.on('SIGTERM', () => server.close(() => process.exit(0)));
}
