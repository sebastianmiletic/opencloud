import { espnImage, readHighlights, readScoreboard, sportsCatalog } from './sports-catalog.js';
import { fetchSportsContent, getStandingsLeague } from './sports-standings.js';

export const teamKey = team => `${team.league}:${team.id}`;

export function normalizeTeam({ id, league, name, image } = {}) {
  const competition = getStandingsLeague(league);
  if (!competition || !/^\d{1,12}$/.test(String(id || '')) || typeof name !== 'string' || !name.trim()) return null;
  return { id: String(id), league, name: name.trim().slice(0, 120), image: espnImage(image),
    competition: competition.name, sport: sportsCatalog.find(sport => sport.id === competition.sport)?.name };
}

export function readTeamSearch(payload) {
  if (!Array.isArray(payload?.items)) throw new Error('Team search is unavailable');
  const unique = new Map();
  for (const item of payload.items) {
    if (item?.type !== 'team' || item.isActive === false) continue;
    const league = getStandingsLeague(item.defaultLeagueSlug) ? item.defaultLeagueSlug : item.league;
    if (getStandingsLeague(league)?.sport !== item.sport) continue;
    const team = normalizeTeam({ id: item.id, league, name: item.displayName, image: item.logos?.[0]?.href });
    if (team) unique.set(teamKey(team), team);
  }
  return [...unique.values()].slice(0, 12);
}

const searches = new Map();
export function searchSportsTeams(query) {
  const term = String(query || '').trim().toLowerCase();
  if (term.length < 2 || term.length > 80) return Promise.resolve([]);
  const cached = searches.get(term);
  if (cached?.until > Date.now()) return cached.promise;
  const promise = fetchSportsContent('team-search', null, { query: term }).then(readTeamSearch).catch(error => {
    if (searches.get(term)?.promise === promise) searches.delete(term);
    throw error;
  });
  if (searches.size >= 60) searches.delete(searches.keys().next().value);
  searches.set(term, { until: Date.now() + 60_000, promise });
  return promise;
}

export function readTeamSchedule(payload, team) {
  if (!Array.isArray(payload?.events)) throw new Error('Team fixtures are unavailable');
  const league = getStandingsLeague(team.league);
  const games = payload.events.flatMap(event => {
    const competitors = event?.competitions?.[0]?.competitors;
    if (!Array.isArray(competitors)) return [];
    const side = competitors.find(competitor => String(competitor?.team?.id) === team.id);
    if (!side) return [];
    const opponent = competitors.find(competitor => competitor?.homeAway && competitor.homeAway !== side.homeAway);
    return readScoreboard({ events: [event] }, league).map(match => {
      const scores = [match.homeScore, match.awayScore];
      const played = match.phase === 'results' && scores.every(Number.isFinite);
      const [forTeam, against] = side.homeAway === 'home' ? scores : scores.reverse();
      const form = played ? (side.winner === true || forTeam > against ? 'W'
        : opponent?.winner === true || forTeam < against ? 'L' : 'D') : '';
      return { ...match, eventId: String(event.id), form };
    });
  });
  return games.sort((a, b) => a.startTime - b.startTime);
}

export function findTeamStanding(table, team) {
  for (const group of table.groups) {
    const index = group.rows.findIndex(row => row.teamId === team.id);
    if (index < 0) continue;
    const row = group.rows[index];
    return { ...row, rank: row.rank > 0 ? row.rank : team.sport === 'Football' ? index + 1 : null,
      group: group.name, season: table.season };
  }
  return null;
}

export function readTeamHighlights(payload, team) {
  const articles = payload?.articles?.filter(article => article.categories?.some(category =>
    category.type === 'team' && String(category.teamId) === team.id));
  return readHighlights({ articles }, getStandingsLeague(team.league))
    .sort((a, b) => Number(b.isHighlight) - Number(a.isHighlight) || b.published - a.published)
    .slice(0, 12);
}

export function readTeamReplays(payload, games, now = Date.now()) {
  const results = payload?.results?.find(result => result.type === 'replay')?.contents || [];
  const events = new Set(games.filter(game => game.phase === 'results').map(game => game.eventId));
  const replays = new Map();
  for (const replay of results) {
    const eventId = String(replay?.eventId || '');
    if (replay?.status !== 'replay' || replay.type !== 'listing' || !events.has(eventId) ||
        !replay.displayName || replay.airing?.withinPlayWindow === false || Date.parse(replay.airing?.expires) <= now) continue;
    let url;
    try { url = new URL(replay.link.web); } catch { continue; }
    if (url.origin !== 'https://www.espn.com' || url.username || url.password ||
        !/^\/watch\/player\/_\/(?:eventCalendarId\/\d{1,20}|id\/[a-f0-9-]{36})\/?$/i.test(url.pathname)) continue;
    const calendarId = url.pathname.match(/\/eventCalendarId\/(\d+)/)?.[1];
    if (calendarId && calendarId !== eventId) continue;
    const key = replay.id || url.href;
    replays.set(key, { title: replay.displayName, url: url.href, duration: replay.displayDuration || '',
      network: replay.airing?.network_shortName || 'ESPN', published: Date.parse(replay.date) || 0 });
  }
  return [...replays.values()].sort((a, b) => b.published - a.published).slice(0, 8);
}
