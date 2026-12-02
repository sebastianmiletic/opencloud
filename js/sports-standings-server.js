import { standingsUpstream, sportsContentUpstream } from './sports-standings.js';

const CACHE_MS = 60_000;
const MAX_BODY_BYTES = 1024 * 1024;

export function createStandingsHandler({ fetchImpl = fetch } = {}) {
  const cache = new Map();
  let inFlight = 0;

  return async (request, response, url) => {
    const send = (status, body = '{}') => {
      response.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': status === 200 ? 'public, max-age=60' : 'no-store'
      });
      response.end(request.method === 'HEAD' ? undefined : body);
    };
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.setHeader('Allow', 'GET, HEAD');
      return send(405);
    }
    const league = url.searchParams.get('league');
    const kind = url.searchParams.get('kind');
    const id = kind === 'highlight-clip' ? url.searchParams.get('id') : league;
    const upstream = url.pathname === '/api/standings' ? standingsUpstream(league)
      : sportsContentUpstream(kind, id, url.searchParams.get('date'));
    if (!upstream) return send(404);
    const cached = cache.get(upstream.href);
    if (cached?.expires > Date.now()) return send(200, cached.body);
    if (inFlight >= 24) return send(429);

    inFlight++;
    try {
      const result = await fetchImpl(upstream, {
        headers: { Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(8000)
      });
      if (!result.ok) return send(502);
      if (Number(result.headers.get('content-length')) > MAX_BODY_BYTES) return send(502);
      const body = await result.text();
      if (Buffer.byteLength(body) > MAX_BODY_BYTES) return send(502);
      JSON.parse(body);
      if (cache.size >= 300) cache.delete(cache.keys().next().value);
      cache.set(upstream.href, { body, expires: Date.now() + CACHE_MS });
      return send(200, body);
    } catch {
      return send(502);
    } finally {
      inFlight--;
    }
  };
}
