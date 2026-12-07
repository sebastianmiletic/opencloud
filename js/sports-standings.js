import { invokeDesktop, isTauri } from './desktop.js';
import { additionalLeagues, espnImage, sportsCatalog } from './sports-catalog.js';
import { createSportsPicker } from './sports-picker.js';
import { nameKey } from './sports-data.js';

// ESPN football competitions that publish a standings table.
const competitions = [
  ["afc.asian.cup", "AFC Asian Cup", "Asian Cup"],
  ["afc.champions", "AFC Champions League Elite", "AFC Champions League"],
  ["afc.cup", "AFC Champions League Two", "AFC Champions League 2", "AFC Cup"],
  ["caf.nations", "Africa Cup of Nations", "Africa Cup of Nations", "AFCON"],
  ["arg.1", "Argentine Liga Profesional de Fútbol", "Argentine Division 1", "Argentine Primera Division", "Argentina Liga Profesional", "Liga Profesional"],
  ["arg.2", "Argentine Nacional B", "Argentine Primera Nacional"],
  ["aus.1", "Australian A-League Men", "Australian A-League", "Australia A-League", "A-League", "A-League Men"],
  ["aus.w.1", "Australian A-League Women", "A-League Women", "Australian W-League"],
  ["aut.1", "Austrian Bundesliga", "Austria Bundesliga"],
  ["bel.1", "Belgian Pro League", "Belgian First Division A", "Belgian First Division", "Jupiler Pro League"],
  ["bol.1", "Bolivian Liga Profesional", "Bolivian Primera Division"],
  ["bra.1", "Brazilian Serie A", "Brazilian Campeonato Serie A", "Brazil Serie A", "Brasileirao Serie A"],
  ["bra.2", "Brazilian Serie B", "Brazilian Campeonato Serie B", "Brazil Serie B"],
  ["caf.champions", "CAF Champions League"],
  ["caf.confed", "CAF Confederation Cup"],
  ["chi.1", "Chilean Primera División"],
  ["chn.1", "Chinese Super League", "China Super League"],
  ["col.1", "Colombian Primera A", "Categoria Primera A"],
  ["concacaf.gold", "Concacaf Gold Cup", "Gold Cup"],
  ["conmebol.libertadores", "CONMEBOL Libertadores", "Copa Libertadores", "CONMEBOL Copa Libertadores"],
  ["conmebol.sudamericana", "CONMEBOL Sudamericana", "Copa Sudamericana", "CONMEBOL Copa Sudamericana"],
  ["conmebol.america", "Copa América", "CONMEBOL Copa America"],
  ["crc.1", "Costa Rican Primera Division"],
  ["den.1", "Danish Superliga"],
  ["ned.1", "Dutch Eredivisie", "Eredivisie", "Netherlands Eredivisie"],
  ["eng.2", "English League Championship", "EFL Championship", "English Championship", "English Football League Championship"],
  ["eng.3", "English League One", "EFL League One"],
  ["eng.4", "English League Two", "EFL League Two"],
  ["eng.1", "English Premier League", "Premier League"],
  ["eng.w.1", "English Women's Super League", "English FA Women Super League", "FA Women's Super League", "Women Super League", "Women's Super League", "WSL"],
  ["fifa.cwc", "FIFA Club World Cup", "Club World Cup"],
  ["fifa.wwc", "FIFA Women's World Cup", "Women's World Cup", "FIFA Women World Cup"],
  ["fifa.world", "FIFA World Cup", "World Cup"],
  ["fifa.worldq.afc", "FIFA World Cup Qualifying - AFC", "World Cup qualification AFC", "FIFA World Cup qualification AFC", "World Cup Asian Qualifiers"],
  ["fifa.worldq.caf", "FIFA World Cup Qualifying - CAF", "World Cup qualification CAF", "FIFA World Cup qualification CAF", "World Cup African Qualifiers"],
  ["fifa.worldq.concacaf", "FIFA World Cup Qualifying - Concacaf", "World Cup qualification Concacaf", "FIFA World Cup qualification Concacaf"],
  ["fifa.worldq.conmebol", "FIFA World Cup Qualifying - CONMEBOL", "World Cup qualification CONMEBOL", "FIFA World Cup qualification CONMEBOL", "World Cup South American Qualifiers"],
  ["fifa.worldq.uefa", "FIFA World Cup Qualifying - UEFA", "World Cup qualification UEFA", "FIFA World Cup qualification UEFA", "World Cup European Qualifiers"],
  ["fra.1", "French Ligue 1", "Ligue 1"],
  ["fra.2", "French Ligue 2", "Ligue 2"],
  ["ger.2", "German 2. Bundesliga", "German Bundesliga 2", "2 Bundesliga", "Bundesliga 2"],
  ["ger.1", "German Bundesliga", "Bundesliga"],
  ["gre.1", "Greek Super League", "Greece Super League", "Super League Greece"],
  ["gua.1", "Guatemalan Liga Nacional"],
  ["hon.1", "Honduran Liga Nacional"],
  ["ind.1", "Indian Super League"],
  ["idn.1", "Indonesian Super League"],
  ["isr.1", "Israeli Premier League"],
  ["ita.1", "Italian Serie A", "Serie A"],
  ["ita.2", "Italian Serie B", "Serie B"],
  ["jpn.1", "Japanese J.League", "J1 League", "Japanese J1 League", "Japan J1 League"],
  ["uru.1", "Liga AUF Uruguaya", "Uruguayan Primera Division", "Uruguay Primera Division"],
  ["ecu.1", "LigaPro Ecuador", "Ecuadorian LigaPro", "Ecuador LigaPro"],
  ["mex.1", "Mexican Liga BBVA MX", "Liga MX", "Mexico Liga MX", "Mexican Liga MX"],
  ["mex.w.1", "Mexican Liga BBVA MX Femenil"],
  ["usa.1", "MLS", "Major League Soccer", "United States Major League Soccer", "USA Major League Soccer"],
  ["nor.1", "Norwegian Eliteserien"],
  ["usa.nwsl", "NWSL", "National Womens Soccer League", "National Women's Soccer League", "USA National Women Soccer League"],
  ["par.1", "Paraguayan Primera División"],
  ["per.1", "Peruvian Liga 1"],
  ["por.1", "Portuguese Primeira Liga", "Primeira Liga", "Portuguese Primera Liga", "Liga Portugal"],
  ["rus.1", "Russian Premier League"],
  ["slv.1", "Salvadoran Primera Division"],
  ["ksa.1", "Saudi Pro League", "Saudi Professional League", "Roshn Saudi League"],
  ["sco.2", "Scottish Championship"],
  ["sco.1", "Scottish Premiership", "Scottish Premier League"],
  ["sgp.1", "Singaporean Premier League"],
  ["rsa.1", "South African Premiership", "South African Premier Soccer League", "South Africa Premier Soccer League"],
  ["esp.1", "Spanish LALIGA", "LaLiga", "La Liga", "Spanish La Liga"],
  ["esp.2", "Spanish LALIGA 2", "LaLiga 2", "Spanish Segunda Division", "Segunda Division"],
  ["esp.w.1", "Spanish Liga F"],
  ["swe.1", "Swedish Allsvenskan"],
  ["tha.1", "Thai League 1"],
  ["tur.1", "Turkish Super Lig", "Turkish Super League", "Super Lig"],
  ["uefa.champions", "UEFA Champions League", "Champions League", "European Champions League"],
  ["uefa.europa.conf", "UEFA Conference League", "Conference League", "Europa Conference League", "UEFA Europa Conference League"],
  ["uefa.europa", "UEFA Europa League", "Europa League"],
  ["uefa.euro", "UEFA European Championship", "Euro", "UEFA Euro", "European Championship"],
  ["uefa.nations", "UEFA Nations League", "Nations League"],
  ["uefa.wchampions", "UEFA Women's Champions League", "UEFA Women Champions League", "Women Champions League", "Women's Champions League"],
  ["usa.usl.1", "USL Championship"],
  ["ven.1", "Venezuelan Primera División"],
  ["wal.1", "Welsh Premier League", "Cymru Premier"],
];

export const standingsLeagues = [
  ...competitions.map(([id, name]) => ({ id, name, sport: 'soccer' })),
  ...additionalLeagues
];
const leagueCatalog = new Map(standingsLeagues.map(league => [league.id, league]));
export const getStandingsLeague = id => leagueCatalog.get(id);
const leaguesByAlias = new Map(competitions.flatMap(([id, ...names]) =>
  names.map(name => [nameKey(name), id])));
const leaguesById = new Set(standingsLeagues.map(league => league.id));

const regionalLeagueNames = new Map([
  ['serie a', { brazil: 'bra.1', italy: 'ita.1' }],
  ['serie b', { brazil: 'bra.2', italy: 'ita.2' }],
  ['bundesliga', { austria: 'aut.1', germany: 'ger.1' }],
  ['premier league', { england: 'eng.1', israel: 'isr.1', russia: 'rus.1' }],
  ['super league', { china: 'chn.1', greece: 'gre.1', india: 'ind.1', indonesia: 'idn.1', turkey: 'tur.1' }],
  ['primera division', { argentina: 'arg.1', chile: 'chi.1', paraguay: 'par.1', uruguay: 'uru.1' }]
]);
const defaultCountryNames = new Set(['', 'europe', 'world', 'international', 'unknown']);

export function standingsLeagueForMatch(match) {
  if (leagueCatalog.has(match?.standingsId)) return match.standingsId;
  const name = nameKey(match?.competition);
  const country = nameKey(match?.country);
  const regional = regionalLeagueNames.get(name);
  if (regional && !defaultCountryNames.has(country)) {
    return Object.prototype.hasOwnProperty.call(regional, country) ? regional[country] : null;
  }
  const nameWithCountry = leaguesByAlias.get(`${country} ${name}`);
  return nameWithCountry ?? leaguesByAlias.get(name) ?? null;
}

function readStandingRow(entry, sport) {
  const name = entry?.team?.displayName || entry?.team?.name;
  if (typeof name !== 'string' || !name.trim()) return null;
  const stats = Object.fromEntries((Array.isArray(entry.stats) ? entry.stats : [])
    .filter(stat => typeof stat?.name === 'string' && typeof stat.value === 'number' && Number.isFinite(stat.value))
    .map(stat => [stat.name, stat.value]));
  if (sport === 'soccer' ? typeof stats.points !== 'number' : typeof stats.wins !== 'number') return null;
  const image = espnImage(entry.team.logos?.[0]?.href);
  const row = {
    name, rank: stats.rank ?? stats.playoffSeed, played: stats.gamesPlayed, wins: stats.wins,
    draws: stats.ties, losses: stats.losses, difference: stats.pointDifferential, points: stats.points
  };
  if (/^\d{1,12}$/.test(String(entry.team.id || ''))) row.teamId = String(entry.team.id);
  if (image) row.image = image;
  if (sport !== 'soccer') {
    row.percentage = typeof stats.winPercent === 'number' ? stats.winPercent.toFixed(3) : undefined;
    row.behind = stats.gamesBehind;
    row.overtime = stats.otLosses;
  }
  return row;
}

export function readStandings(data, sport = 'soccer') {
  const groups = [];
  const visit = node => {
    const entries = node?.standings?.entries;
    const rows = Array.isArray(entries) ? entries.map(entry => readStandingRow(entry, sport)).filter(Boolean) : [];
    if (rows.length) {
      rows.sort((a, b) => (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER));
      groups.push({ name: node.name || node.standings.name || '', rows });
    } else if (Array.isArray(node?.children)) {
      node.children.forEach(visit);
    }
  };
  visit(data);
  const season = data?.season?.displayName?.match(/\b\d{4}(?:[–-]\d{2,4})?\b/)?.[0] || '';
  return { season, groups };
}

export function standingsUpstream(id) {
  if (!leaguesById.has(id)) return null;
  return new URL(`https://site.api.espn.com/apis/v2/sports/${leagueCatalog.get(id).sport}/${id}/standings`);
}

export function sportsContentUpstream(kind, id, date, { query, team } = {}) {
  if (kind === 'team-search' || kind === 'team-replays') {
    const term = String(query || '').trim();
    if (term.length < 2 || term.length > 80 || /[\x00-\x1F\x7F]/.test(term)) return null;
    const replay = kind === 'team-replays';
    const url = new URL(`https://site.api.espn.com/apis/${replay ? 'search/v2' : 'common/v3/search'}`);
    url.search = new URLSearchParams({ query: term, type: replay ? 'replay' : 'team', limit: replay ? '12' : '20' });
    return url;
  }
  if (kind === 'highlight-clip') {
    return /^[0-9]{1,12}$/.test(id || '') ? new URL(`https://content.core.api.espn.com/v1/video/clips/${id}`) : null;
  }
  const league = leagueCatalog.get(id);
  if (league && kind === 'match-summary') {
    if (!/^\d{1,12}$/.test(team || '')) return null;
    const url = new URL(`https://site.api.espn.com/apis/site/v2/sports/${league.sport}/${id}/summary`);
    url.searchParams.set('event', team);
    return url;
  }
  if (league && ['team-schedule', 'team-news'].includes(kind)) {
    if (!/^\d{1,12}$/.test(team || '')) return null;
    const base = `https://site.api.espn.com/apis/site/v2/sports/${league.sport}/${id}`;
    if (kind === 'team-schedule') return new URL(`${base}/teams/${team}/schedule`);
    const url = new URL(`${base}/news`);
    url.search = new URLSearchParams({ team, limit: '40' });
    return url;
  }
  if (!league || !['scores', 'highlights'].includes(kind)) return null;
  const url = new URL(`https://site.api.espn.com/apis/site/v2/sports/${league.sport}/${id}/${kind === 'scores' ? 'scoreboard' : 'news'}`);
  if (kind === 'scores' && date) {
    if (!/^\d{8}(?:-\d{8})?$/.test(date)) return null;
    const days = date.split('-').map(value => {
      const iso = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
      const day = new Date(`${iso}T00:00:00Z`);
      return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === iso ? day.getTime() : NaN;
    });
    if (days.some(day => !Number.isFinite(day))) return null;
    const span = days.at(-1) - days[0];
    if (span < 0 || span > 8 * 86_400_000) return null;
    url.searchParams.set('dates', date);
    if (days.length > 1) url.searchParams.set('limit', '100');
  }
  if (kind === 'highlights') url.searchParams.set('limit', '40');
  return url;
}

export async function fetchSportsContent(kind, id, { signal, date, query, team } = {}) {
  if (!sportsContentUpstream(kind, id, date, { query, team })) throw new Error('Unknown sports feed');
  if (typeof window !== 'undefined' && isTauri()) {
    const data = await invokeDesktop('fetch_sports', { resource: kind, matchId: id, date: query ?? date, streamName: team });
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    return data;
  }
  const params = new URLSearchParams({ kind });
  if (id) params.set(kind === 'highlight-clip' ? 'id' : 'league', id);
  if (date) params.set('date', date);
  if (query) params.set('query', query);
  if (team) params.set('team', team);
  const response = await fetch(`/api/sports-content?${params}`, { credentials: 'omit', signal });
  if (!response.ok) throw new Error('Sports feed unavailable');
  return response.json();
}

const cache = new Map();
export async function fetchStandings(id, signal) {
  if (!leaguesById.has(id)) throw new Error('Unknown competition');
  const cached = cache.get(id);
  if (cached && Date.now() - cached.loadedAt < 5 * 60_000) return cached.table;
  let data;
  if (typeof window !== 'undefined' && isTauri()) {
    data = await invokeDesktop('fetch_sports', { resource: 'standings', matchId: id });
  } else {
    const response = await fetch(`/api/standings?league=${encodeURIComponent(id)}`, { credentials: 'omit', signal });
    if (!response.ok) throw new Error(`Standings returned HTTP ${response.status}`);
    data = await response.json();
  }
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const table = readStandings(data, leagueCatalog.get(id).sport);
  if (table.groups.length) cache.set(id, { loadedAt: Date.now(), table });
  return table;
}

const columns = [
  { label: '#', key: 'rank', description: 'Position' },
  { label: 'Team', key: 'name' },
  { label: 'P', key: 'played', description: 'Played' },
  { label: 'W', key: 'wins', description: 'Won' },
  { label: 'D', key: 'draws', description: 'Drawn' },
  { label: 'L', key: 'losses', description: 'Lost' },
  { label: 'GD', key: 'difference', description: 'Goal difference' },
  { label: 'Pts', key: 'points', description: 'Points' }
];

export function renderTable(group, league, { compact = false, teamId } = {}) {
  const base = columns.slice(0, 2);
  const records = columns.filter(column => ['wins', 'losses'].includes(column.key));
  const sportColumns = {
    soccer: columns,
    basketball: [...base, ...records, { label: 'PCT', key: 'percentage' }, { label: 'GB', key: 'behind' }],
    football: [...base, ...records, { label: 'T', key: 'draws', description: 'Ties' }, { label: 'PCT', key: 'percentage' }],
    hockey: [...base, columns[2], ...records, { label: 'OTL', key: 'overtime', description: 'Overtime losses' }, columns.at(-1)],
    baseball: [...base, ...records, { label: 'PCT', key: 'percentage' }, { label: 'GB', key: 'behind' }]
  };
  const visibleColumns = sportColumns[league.sport].filter(({ key }) =>
    !compact || ['rank', 'name', 'wins', 'losses', 'points'].includes(key));
  const table = document.createElement('table');
  table.createCaption().textContent = group.name || league.name;
  const heading = table.createTHead().insertRow();
  for (const column of visibleColumns) {
    const cell = document.createElement('th');
    cell.scope = 'col';
    cell.textContent = column.label;
    if (column.description) cell.setAttribute('aria-label', column.description);
    heading.append(cell);
  }
  const body = table.createTBody();
  group.rows.forEach((standing, index) => {
    const row = body.insertRow();
    if (standing.teamId === teamId) row.classList.add('espn-current-team');
    for (const { key } of visibleColumns) {
      if (key === 'name') {
        const cell = document.createElement('th');
        cell.scope = 'row';
        const name = document.createElement('span');
        name.className = 'sports-standing-team';
        if (standing.image) {
          const image = document.createElement('img');
          image.src = standing.image;
          image.alt = '';
          image.loading = 'lazy';
          image.addEventListener('error', () => image.remove(), { once: true });
          name.append(image);
        }
        name.append(standing.name);
        cell.append(name);
        row.append(cell);
      } else {
        const value = standing[key] ?? (key === 'rank' ? index + 1 : '—');
        row.insertCell().textContent = key === 'difference' && value > 0 ? `+${value}` : value;
      }
    }
  });
  return table;
}

export function initSportsStandings() {
  const dialog = document.getElementById('sportsStandings');
  const league = createSportsPicker(document.getElementById('sportsStandingsLeague'), {
    label: 'Competition', placeholder: 'Choose a competition', onChange: id => void load(id), searchable: true
  });
  league.setOptions(sportsCatalog.flatMap(sport => standingsLeagues.filter(item => item.sport === sport.id)
    .map(item => ({ ...item, group: sport.name }))));
  const season = document.getElementById('sportsStandingsSeason');
  const status = document.getElementById('sportsStandingsStatus');
  const retry = document.getElementById('sportsStandingsRetry');
  const tables = document.getElementById('sportsStandingsTables');
  const source = document.getElementById('sportsStandingsSource');
  const closeButton = document.getElementById('sportsStandingsClose');
  let trigger = null;
  let request = null;
  let lastLeague = '';

  async function load(id) {
    request?.abort();
    const controller = new AbortController();
    request = controller;
    const timeout = setTimeout(() => controller.abort(), 10000);
    status.textContent = 'Loading standings…';
    tables.replaceChildren();
    season.textContent = '';
    source.classList.add('hidden');
    retry.classList.add('hidden');
    lastLeague = id;
    try {
      const table = await fetchStandings(id, controller.signal);
      if (request !== controller) return;
      if (!table.groups.length) {
        status.textContent = 'No standings are available for this season.';
        return;
      }
      season.textContent = table.season;
      tables.replaceChildren(...table.groups.map(group => renderTable(group, leagueCatalog.get(id))));
      tables.scrollTop = 0;
      source.classList.remove('hidden');
      status.textContent = '';
    } catch {
      if (request !== controller) return;
      status.textContent = 'Could not load standings.';
      retry.classList.remove('hidden');
    } finally {
      clearTimeout(timeout);
      if (request === controller) request = null;
    }
  }

  function open(button, match, preferredLeague) {
    request?.abort();
    request = null;
    trigger = button;
    dialog.classList.remove('hidden');
    document.body.classList.add('standings-open');
    const id = match ? standingsLeagueForMatch(match) : preferredLeague || lastLeague || 'eng.1';
    league.setValue(id || '', match?.competition);
    if (id) {
      void load(id);
    } else {
      tables.replaceChildren();
      season.textContent = '';
      source.classList.add('hidden');
      retry.classList.add('hidden');
      status.textContent = `A standings table is unavailable for ${match.competition}.`;
    }
    closeButton.focus({ preventScroll: true });
  }

  function close(restoreFocus = true) {
    if (dialog.classList.contains('hidden')) return;
    request?.abort();
    request = null;
    league.close();
    dialog.classList.add('hidden');
    document.body.classList.remove('standings-open');
    if (restoreFocus) trigger?.focus({ preventScroll: true });
    trigger = null;
  }

  retry.addEventListener('click', () => { if (league.value) void load(league.value); });
  closeButton.addEventListener('click', () => close());
  dialog.querySelector('.modal-overlay').addEventListener('click', () => close());

  return { open, close };
}
