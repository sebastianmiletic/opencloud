import { standingsUpstream, sportsContentUpstream } from './sports-standings.js';

const CACHE_MS = 60_000;
const MAX_BODY_BYTES = 1024 * 1024;

function compactTeamSchedule(payload) {
  if (!Array.isArray(payload?.events)) throw new Error('Team schedule is missing');
  return { events: payload.events.flatMap(event => {
    const game = event?.competitions?.[0];
    if (!Array.isArray(game?.competitors)) return [];
    const competitors = game.competitors.filter(side => side?.team?.id).map(side => ({
      homeAway: side.homeAway, winner: side.winner,
      score: side.score?.value ?? side.score,
      team: { id: side.team.id, displayName: side.team.displayName,
        logo: side.team.logo || side.team.logos?.[0]?.href }
    }));
    return [{ id: event.id, date: event.date, status: { type: event.status?.type },
      competitions: [{ status: { type: game.status?.type }, competitors }] }];
  }) };
}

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
      : sportsContentUpstream(kind, id, url.searchParams.get('date'), {
        query: url.searchParams.get('query'), team: url.searchParams.get('team')
      });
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
      const limit = ['scores', 'team-schedule', 'match-summary'].includes(kind) ? 3 * MAX_BODY_BYTES : MAX_BODY_BYTES;
      if (Number(result.headers.get('content-length')) > limit) return send(502);
      let body = await result.text();
      if (Buffer.byteLength(body) > limit) return send(502);
      const data = JSON.parse(body);
      if (kind === 'team-schedule') body = JSON.stringify(compactTeamSchedule(data));
      if (kind === 'match-summary') {
        const { rosters, leaders } = data;
        body = JSON.stringify({ rosters, leaders });
      }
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
