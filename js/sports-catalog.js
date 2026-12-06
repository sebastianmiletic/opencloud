export const sportsCatalog = [
  { id: 'soccer', name: 'Football', leagues: [] },
  { id: 'basketball', name: 'Basketball', leagues: [['nba', 'NBA'], ['wnba', 'WNBA']] },
  { id: 'football', name: 'American football', leagues: [['nfl', 'NFL']] },
  { id: 'hockey', name: 'Ice hockey', leagues: [['nhl', 'NHL']] },
  { id: 'baseball', name: 'Baseball', leagues: [['mlb', 'MLB']] }
];

export const additionalLeagues = sportsCatalog.flatMap(sport =>
  sport.leagues.map(([id, name]) => ({ id, name, sport: sport.id })));

export const highlightLeagues = ['eng.1', 'uefa.champions', 'esp.1', 'ita.1', 'ger.1', 'fra.1', 'aus.1', 'usa.1'];

export function espnImage(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port &&
        ['a.espncdn.com', 'espnmedia-cdn.akamaized.net'].includes(url.hostname)) return url.href;
  } catch { /* Missing or malformed media URL. */ }
  return '';
}

function score(value) {
  if (!/^(?:0|[1-9]\d*)$/.test(String(value ?? ''))) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : null;
}

export function readScoreboard(payload, league) {
  if (!Array.isArray(payload?.events)) throw new Error('Scores are unavailable.');
  const sportName = sportsCatalog.find(item => item.id === league.sport)?.name || '';
  return payload.events.flatMap(event => {
    const game = event?.competitions?.[0];
    const home = game?.competitors?.find(team => team?.homeAway === 'home');
    const away = game?.competitors?.find(team => team?.homeAway === 'away');
    const status = game?.status?.type || event?.status?.type;
    const startTime = Date.parse(event?.date);
    if (!/^\d{1,20}$/.test(event?.id || '') || !home?.team?.displayName ||
        !away?.team?.displayName || !Number.isFinite(startTime) ||
        !['pre', 'in', 'post'].includes(status?.state)) return [];
    const live = status.state === 'in';
    const phase = live ? 'live' : status.state === 'post' ? 'results' : 'upcoming';
    return [{
      id: `espn-${league.id}-${event.id}`, eventId: String(event.id), home: home.team.displayName, away: away.team.displayName,
      homeTeamId: String(home.team.id || ''), awayTeamId: String(away.team.id || ''),
      homeLogo: espnImage(home.team.logo || home.team.logos?.[0]?.href),
      awayLogo: espnImage(away.team.logo || away.team.logos?.[0]?.href),
      homeScore: phase === 'upcoming' ? null : score(home.score?.value ?? home.score),
      awayScore: phase === 'upcoming' ? null : score(away.score?.value ?? away.score),
      sportName, competition: league.name, competitionId: league.id, standingsId: league.id, startTime, live, phase,
      status: phase === 'upcoming' ? 1 : phase === 'results' ? 8 : 2,
      statusLabel: status.detail || status.description || '', watchable: false
    }];
  });
}

export function readHighlights(payload, league) {
  if (!Array.isArray(payload?.articles)) throw new Error('Highlights are unavailable.');
  const clips = new Map();
  for (const article of payload.articles) {
    if (!['Media', 'Video'].includes(article?.type) || article.premium || !article.headline) continue;
    let url;
    try { url = new URL(article.links.web.href); } catch { continue; }
    const id = /^\/video\/clip\/_\/id\/(\d+)(?:\/[^/]+)?\/?$/.exec(url.pathname)?.[1];
    if (!id || url.origin !== 'https://www.espn.com' || url.username || url.password || clips.has(id)) continue;
    clips.set(id, {
      id, url: url.origin + url.pathname, title: article.headline,
      league: league.name, leagueId: league.id,
      published: Date.parse(article.published) || 0,
      image: espnImage(article.images?.[0]?.url),
      isHighlight: /\b(?:highlights?|recap)\b/i.test(article.headline)
    });
  }
  return [...clips.values()];
}

export function highlightVideoSource(payload, id) {
  const clip = Array.isArray(payload?.videos)
    ? payload.videos.find(video => String(video?.id) === id && video?.premium !== true) : null;
  const source = clip?.links?.source;
  for (const href of [source?.HD?.href, source?.href, clip?.links?.mobile?.source?.href]) {
    try {
      const url = new URL(href);
      if (url.origin === 'https://espnmedia-cdn.akamaized.net' && !url.username &&
          !url.password && url.pathname.startsWith('/espn/media/') && /\.mp4$/i.test(url.pathname)) {
        return url.href;
      }
    } catch { /* This quality has no progressive video. */ }
  }
  return '';
}

// The league filter and the schedule use the same identity, including leagues
// whose names appear in more than one country.
export function groupFixtureLeagues(games, keyForMatch) {
  const preferred = ['eng.1', 'uefa.champions', 'esp.1', 'ita.1', 'ger.1', 'fra.1', 'aus.1'];
  const rank = key => {
    const index = preferred.indexOf(key);
    return index === -1 ? preferred.length : index;
  };
  const groups = new Map();
  for (const match of games) {
    const key = keyForMatch(match);
    if (!groups.has(key)) {
      const name = key === 'eng.1' ? 'Premier League' : key === 'esp.1' ? 'LaLiga' : match.competition;
      groups.set(key, { key, name, games: [] });
    }
    groups.get(key).games.push(match);
  }
  return [...groups.values()].sort((a, b) => rank(a.key) - rank(b.key) || a.name.localeCompare(b.name));
}
