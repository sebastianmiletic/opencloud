import { broadcastSource, isBroadcastEventId, isBroadcastLeague } from '../js/sports-broadcasts.js';

const MAX_BYTES = 512 * 1024;
const CACHE_MS = 30_000;

function httpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash ? url : null;
  } catch { return null; }
}

export function createSportsBroadcasts(env, fetchImpl = fetch, now = Date.now) {
  const feed = httpsUrl(env.SPORTS_BROADCAST_CATALOG_URL);
  const mediaOrigins = new Set(String(env.SPORTS_BROADCAST_MEDIA_ORIGINS || '').split(',')
    .map(value => httpsUrl(value.trim())?.origin).filter(Boolean));
  const enabled = Boolean(feed && mediaOrigins.size);
  let catalog = new Map();
  let refreshAt = 0;
  let pending;

  async function readCatalog() {
    if (!enabled || now() < refreshAt) return catalog;
    if (!pending) {
      pending = (async () => {
        try {
          const response = await fetchImpl(feed, {
            headers: { Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(4000)
          });
          if (!response.ok || Number(response.headers.get('content-length')) > MAX_BYTES) throw new Error('Unavailable catalog');
          const raw = await response.text();
          if (Buffer.byteLength(raw) > MAX_BYTES) throw new Error('Oversized catalog');
          const rows = JSON.parse(raw).broadcasts;
          if (!Array.isArray(rows) || rows.length > 1000) throw new Error('Invalid catalog');
          const next = new Map();
          for (const row of rows) {
            if (!isBroadcastLeague(row?.league) || !isBroadcastEventId(row.eventId)) continue;
            const expiresAt = Date.parse(row.expiresAt);
            if (!(expiresAt > now()) || !Array.isArray(row.sources)) continue;
            const sources = [...new Map(row.sources.map(broadcastSource).filter(source =>
              source && mediaOrigins.has(new URL(source.url).origin)).map(source => [source.url, source])).values()].slice(0, 8);
            if (!sources.length) continue;
            if (!next.has(row.league)) next.set(row.league, new Map());
            next.get(row.league).set(row.eventId, { expiresAt, sources });
          }
          catalog = next;
          refreshAt = now() + CACHE_MS;
        } catch {
          // Previously loaded entries remain usable until their original expiry.
          refreshAt = now() + 8000;
        } finally { pending = null; }
        return catalog;
      })();
    }
    return pending;
  }

  return {
    enabled,
    async lookup(params) {
      const league = params.get('league');
      const event = params.get('event');
      if (!isBroadcastLeague(league) || (event !== null && !isBroadcastEventId(event))) return null;
      const entries = (await readCatalog()).get(league);
      if (event !== null) {
        const record = entries?.get(event);
        return { sources: record?.expiresAt > now() ? record.sources : [] };
      }
      return { events: entries ? [...entries].filter(([, record]) => record.expiresAt > now()).map(([id]) => id) : [] };
    }
  };
}
