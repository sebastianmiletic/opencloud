import { fetchSports } from './sports-api.js';
import { filterSportsMatches, isMainFootballMatch, normalizeSportsMatches, sportsStreams, sportsStreamLabel, sportsCompetitionColors, crestVerticalOffset, selectFeaturedSportsMatches } from './sports-data.js';
import { createSportsPlayback } from './sports-playback.js';
import { fetchSportsContent, getStandingsLeague, initSportsStandings, standingsLeagueForMatch, standingsLeagues } from './sports-standings.js';
import { groupFixtureLeagues, highlightLeagues, highlightVideoSource, readHighlights, readScoreboard, sportsCatalog } from './sports-catalog.js';
import { createSportsPicker } from './sports-picker.js';
import { sportsIcon } from './sports-icons.js';
import { bindSportsTimeline } from './sports-timeline.js';

let initialized = false;
const scheduleCache = new Map();
const scheduleRequests = new Map();
const crestOffsets = new Map();
const CACHE_MS = 60000;
const SCHEDULE_DAYS = [0, 1, 2];
const BOARD_DAYS = [...SCHEDULE_DAYS, -1];
const utcDate = (offset = 0) => {
  const day = new Date(); day.setUTCDate(day.getUTCDate() + offset);
  return day.toISOString().slice(0, 10);
};

function mergeMatches(groups) {
  const merged = new Map();
  groups.flat().forEach(match => {
    const previous = merged.get(match.id);
    if (!previous || match.live || (match.providerUpdatedAt || 0) > (previous.providerUpdatedAt || 0)) merged.set(match.id, match);
  });
  return [...merged.values()];
}

async function loadMatchDay(offset, { force = false, signal } = {}) {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const date = utcDate(offset);
  const cached = scheduleCache.get(date);
  if (!force && cached && Date.now() - cached.loadedAt < CACHE_MS) return cached.matches;

  // Warm-up, the board, and search can all need the same day.
  if (!scheduleRequests.has(date)) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    const request = fetchSports('schedule', { date: date.replace(/-/g, '') }, controller.signal).then(data => {
      const matches = normalizeSportsMatches(data).filter(isMainFootballMatch).map(match => ({ ...match, scheduleDate: date }));
      if (scheduleCache.size >= 7) scheduleCache.delete(scheduleCache.keys().next().value);
      scheduleCache.set(date, { matches, loadedAt: Date.now() });
      return matches;
    }).finally(() => {
      clearTimeout(timeout);
      scheduleRequests.delete(date);
    });
    scheduleRequests.set(date, request);
  }

  const matches = await scheduleRequests.get(date);
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  return matches;
}

/** Search only current/future real provider fixtures. Supports “country vs country”. */
export async function searchLiveGames(query) {
  if (String(query || '').trim().length < 2) return [];
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    const settled = await Promise.allSettled(SCHEDULE_DAYS.map(offset => loadMatchDay(offset, { signal: controller.signal })));
    const available = settled.filter(result => result.status === 'fulfilled').map(result => result.value);
    if (!available.length) SCHEDULE_DAYS.forEach(offset => {
      const cached = scheduleCache.get(utcDate(offset));
      if (cached) available.push(cached.matches);
    });
    return filterSportsMatches(mergeMatches(available), { query })
      .filter(match => match.live || match.status === 1 || match.status === 13)
      .slice(0, 24);
  } finally { clearTimeout(timeout); }
}

let openKnownGame = () => false;
export function openLiveGame(matchId, options) { return openKnownGame(matchId, options); }

export function initLiveGames() {
  if (initialized) return;
  const section = document.getElementById('liveGamesSection');
  if (!section) return;
  initialized = true;
  const standings = initSportsStandings();
  const board = document.getElementById('liveGamesBoard');
  const sportFilters = document.getElementById('sportsSportFilters');
  const highlightsBoard = document.getElementById('sportsHighlights');
  const clipPlayer = document.getElementById('sportsClipPlayer');
  const clipVideo = document.getElementById('sportsClipVideo');
  const clipClose = document.getElementById('sportsClipClose');
  const clipStatus = document.getElementById('sportsClipStatus');
  const clipRetry = document.getElementById('sportsClipRetry');
  const timezoneNote = document.getElementById('liveGamesTimezone');
  const tabs = [...section.querySelectorAll('[data-sports-view]')];
  let sport = sportsCatalog[0];
  let view = 'games';
  let contentRequest = null;
  let highlightRequest = null;
  let highlightKey = '';
  let highlightsLoadedAt = 0;
  let clipRequest = null;
  let currentClip = null;
  let clipTrigger = null;
  let pausedMatch = null;
  const extraGames = new Map();
  const league = createSportsPicker(document.getElementById('sportsLeagueFilter'), {
    label: 'Filter by league', placeholder: 'All leagues', searchable: true, onChange() {
      renderGames();
      if (view === 'highlights') void loadHighlights();
    }
  });
  const feature = document.getElementById('sportsFeatured');
  const featureArt = document.getElementById('sportsFeaturedArt');
  const featureStatus = document.getElementById('sportsFeaturedStatus');
  const featureMatch = document.getElementById('sportsFeaturedMatch');
  const featureDetail = document.getElementById('sportsFeaturedDetail');
  const featureAction = document.getElementById('sportsFeaturedAction');
  const featureDots = document.getElementById('sportsFeatureDots');
  const refresh = document.getElementById('liveGamesRefresh');
  const updated = document.getElementById('liveGamesUpdated');
  const matchDetails = document.getElementById('sportsMatchDetails');
  const detailsClose = document.getElementById('sportsMatchDetailsClose');
  const detailsTable = document.getElementById('sportsMatchTable');
  const detailsClips = document.getElementById('sportsMatchClips');
  const detailsArt = document.getElementById('sportsMatchDetailsArt');
  let detailsMatch = null;
  let detailsTrigger = null;
  detailsClose.append(sportsIcon('close'));
  detailsTable.prepend(sportsIcon('standings'));
  detailsClips.prepend(sportsIcon('play'));
  clipClose.append(sportsIcon('close'));
  for (const [id, icon] of [['sportsBrowseStandings', 'standings'], ['sportsPlayerStandings', 'standings'],
    ['liveGamesRefresh', 'refresh'], ['sportsStandingsClose', 'close'], ['sportsFullscreen', 'fullscreen']]) {
    const button = document.getElementById(id);
    button.querySelector('i')?.replaceWith(sportsIcon(icon));
  }
  tabs.find(tab => tab.dataset.sportsView === 'highlights')?.querySelector('i')?.replaceWith(sportsIcon('play'));
  tabs.find(tab => tab.dataset.sportsView === 'games')?.prepend(sportsIcon('calendar'));
  const player = document.getElementById('sportsPlayer');
  const video = document.getElementById('sportsVideo');
  const source = document.getElementById('sportsStream');
  const retry = document.getElementById('sportsRetry');
  const playButton = document.getElementById('sportsPlay');
  const pauseButton = document.getElementById('sportsPause');
  const playbackStatus = document.getElementById('sportsPlaybackStatus');
  const closePlayer = document.getElementById('sportsPlayerBack');
  let matches = [], active = false, stale = false, timer = null, loadedAt = 0;
  let scheduleController = null, loading = false, selected = null, streams = [];
  let selection = 0, streamController = null;
  let resumeOnReturn = false;
  let artworkKey = '';
  let featuredMatch = null;
  let featuredItems = [];
  let featureKey = '';
  let featureTimer = null;
  bindSportsTimeline(video, document.getElementById('sportsSeek'), document.getElementById('sportsGoLive'));

  const playback = createSportsPlayback({ video, monitorProgress: () => !document.hidden,
    onSourceChange(index) { source.value = String(index); },
    onState(state, message) {
      playbackStatus.textContent = message; playbackStatus.dataset.state = state;
      player.dataset.state = state;
      document.getElementById('sportsVideoMessage').textContent = message;
      retry.classList.toggle('hidden', state !== 'error' && state !== 'ended');
      playButton.classList.toggle('hidden', state !== 'paused');

    }
  });
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'your timezone';
  timezoneNote.textContent = `Times in ${timezone}.`;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function alignCrest(image, logo) {
    if (!crestOffsets.has(logo)) {
      const scale = Math.min(1, 96 / Math.max(image.naturalWidth, image.naturalHeight));
      const width = Math.max(1, Math.round(image.naturalWidth * scale));
      const height = Math.max(1, Math.round(image.naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) return;
      try {
        context.drawImage(image, 0, 0, width, height);
        const { data } = context.getImageData(0, 0, width, height);
        crestOffsets.set(logo, crestVerticalOffset(data, width, height));
      } catch {
        return;
      }
    }
    image.style.setProperty('--crest-offset', `${crestOffsets.get(logo) * 100}%`);
  }

  function crest(name, logo) {
    const initials = name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();
    const slot = element('span', 'match-crest');
    const fallback = element('span', 'match-monogram', initials);
    if (logo) {
      const image = element('img');
      image.alt = '';
      image.loading = 'lazy';
      image.decoding = 'async';
      image.draggable = false;
      image.referrerPolicy = 'no-referrer';
      image.crossOrigin = 'anonymous';
      if (crestOffsets.has(logo)) alignCrest(image, logo);
      fallback.hidden = true;
      image.addEventListener('load', () => {
        if (image.crossOrigin === 'anonymous') alignCrest(image, logo);
      }, { once: true });
      image.addEventListener('error', () => {
        if (image.crossOrigin === 'anonymous') {
          image.removeAttribute('crossorigin');
          image.src = logo;
          return;
        }
        image.remove();
        fallback.hidden = false;
      });
      image.src = logo;
      slot.append(image);
    }
    slot.append(fallback);
    return slot;
  }

  video.addEventListener('volumechange', () => {
    if (video.muted) video.muted = false;
    if (video.volume === 0) video.volume = 1;
  });

  function updatePause() {
    pauseButton.disabled = video.readyState < 2 || video.ended;
    pauseButton.textContent = video.paused ? 'Play live' : 'Pause';
  }
  for (const event of ['loadeddata', 'play', 'pause', 'ended', 'emptied']) {
    video.addEventListener(event, updatePause);
  }
  pauseButton.addEventListener('click', () => {
    if (video.paused) void playback.play();
    else video.pause();
  });
  updatePause();

  function showPlayer() {
    if (!selected) return;
    player.classList.remove('hidden');
    document.body.classList.add('sports-expanded');
    closePlayer.focus({ preventScroll: true });
  }

  function stopWatching(restoreFocus = false) {
    standings.close(false);
    selection++;
    resumeOnReturn = false;
    streamController?.abort(); streamController = null;
    playback.stop();
    player.classList.add('hidden');
    playButton.classList.add('hidden');
    document.body.classList.remove('sports-expanded');
    const previous = selected;
    selected = null;
    streams = [];
    renderGames();
    if (!restoreFocus || !previous) return;
    const tile = board.querySelector(`button[data-live-match-id="${previous.id}"]`);
    if (tile?.getClientRects().length) tile.focus({ preventScroll: true });
    else document.querySelector('.nav-btn.active')?.focus({ preventScroll: true });
  }

  function dayLabel(match) {
    const value = new Date(match.startTime);
    if (!Number.isFinite(match.startTime) || match.status === 13) return 'Upcoming';
    const today = new Date();
    const tomorrow = new Date(today);
    tomorrow.setDate(today.getDate() + 1);
    if (value.toDateString() === today.toDateString()) return 'Today';
    if (value.toDateString() === tomorrow.toDateString()) return 'Tomorrow';
    return value.toLocaleDateString([], { weekday: 'short' });
  }

  function applyCompetitionColors(art, competition) {
    const colors = sportsCompetitionColors(competition);
    if (colors.palette) art.dataset.palette = colors.palette;
    else delete art.dataset.palette;
    art.style.setProperty('--match-hue', String(colors.hue));
  }

  function matchScore(match) {
    return (match.live || match.phase === 'results') && match.homeScore != null && match.awayScore != null
      ? `${match.homeScore} : ${match.awayScore}` : '';
  }

  function matchTeams(match, score) {
    const teams = element('span', 'match-art-teams');
    teams.append(crest(match.home, match.homeLogo), element('span', 'match-score', score || 'vs'),
      crest(match.away, match.awayLogo));
    return teams;
  }

  function matchTiming(match) {
    if (match.live) return match.statusLabel;
    if (match.phase === 'results') {
      const date = new Date(match.startTime).toLocaleDateString([], { month: 'short', day: 'numeric' });
      return `${match.statusLabel || 'Final'} · ${date}`;
    }
    if (!Number.isFinite(match.startTime) || match.status === 13) return 'Time TBC';
    const time = new Date(match.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return `${dayLabel(match)}, ${time}`;
  }

  function renderFeatured(preferredId = featuredMatch?.id) {
    featuredItems = view === 'games' ? selectFeaturedSportsMatches(visibleMatches()) : [];
    featuredMatch = featuredItems.find(match => match.id === preferredId) || featuredItems[0];
    feature.classList.toggle('hidden', !featuredMatch);
    if (!featuredMatch) return;
    const key = featuredItems.map(match => `${match.id}:${match.phase}`).join('|');
    if (key !== featureKey) {
      featureKey = key;
      featureDots.replaceChildren(...featuredItems.map(match => {
        const button = element('button', 'hero-dot');
        button.type = 'button';
        button.setAttribute('aria-label', `${match.live ? 'Live' : 'Upcoming'}: ${match.home} vs ${match.away}`);
        button.addEventListener('click', () => renderFeatured(match.id));
        return button;
      }));
    }
    featureDots.hidden = featuredItems.length < 2;
    const match = featuredMatch;
    [...featureDots.children].forEach((button, index) => {
      const selected = featuredItems[index].id === match.id;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
    const score = matchScore(match);
    applyCompetitionColors(featureArt, match.competition);
    const nextArtworkKey = [match.id, match.home, match.away, match.homeLogo, match.awayLogo, score].join('|');
    if (nextArtworkKey !== artworkKey) {
      featureArt.replaceChildren(matchTeams(match, score));
      artworkKey = nextArtworkKey;
    }
    const staleLive = sport.id === 'soccer' && stale;
    feature.dataset.live = String(match.live && !staleLive);
    featureStatus.textContent = match.live ? (staleLive ? 'Last reported live' : 'Live now') : 'Coming up';
    featureMatch.textContent = `${match.home} vs ${match.away}`;
    featureDetail.textContent = `${match.competition} · ${matchTiming(match)}`;
    if (score) featureDetail.append(element('span', 'sr-only', `. Score ${score}`));
    const watchable = match.live && match.watchable;
    featureAction.firstElementChild.replaceWith(sportsIcon(watchable ? 'play' : 'details'));
    featureAction.querySelector('span').textContent = watchable ? (staleLive ? 'Open stream' : 'Watch live') : match.live ? 'View scores' : 'View fixture';
  }

  function renderMatch(match) {
    const watchable = match.live && match.watchable;
    const item = element('button', 'match-tile');
    item.dataset.liveMatchId = match.id;
    item.type = 'button';
    item.dataset.matchId = match.id;
    item.setAttribute('aria-haspopup', 'dialog');
    const title = `${match.home} vs ${match.away}`;
    const art = element('span', 'match-art');
    applyCompetitionColors(art, match.competition);
    art.setAttribute('aria-hidden', 'true');

    if (match.live) {
      const staleLive = sport.id === 'soccer' && stale;
      const badge = element('span', 'match-live-status', staleLive ? 'Last reported' : 'Live');
      if (staleLive) badge.classList.add('is-stale');
      art.append(badge);
    }
    const action = element('span', 'match-play');
    action.append(sportsIcon(watchable ? 'play' : match.phase === 'upcoming' ? 'calendar' : 'details'));
    art.append(action);
    const score = matchScore(match);
    art.append(matchTeams(match, score));

    const meta = element('span', 'match-meta');
    const start = new Date(match.startTime);
    const hasTime = Number.isFinite(match.startTime) && match.status !== 13;
    const timing = matchTiming(match);
    const status = element(!match.live && hasTime ? 'time' : 'span', 'match-timing', timing);
    if (status.tagName === 'TIME') status.dateTime = start.toISOString();
    meta.append(element('span', 'match-competition', match.competition), status);
    item.setAttribute('aria-label', `${watchable ? 'Watch' : 'View'} ${title}, ${match.competition}, ${timing}${score ? `, ${score}` : ''}`);
    item.append(art, element('strong', 'match-title', title), meta);
    return item;
  }

  const phases = [['live', 'Live now'], ['upcoming', 'Upcoming'], ['results', 'Recent results']];
  const leagueKey = match => standingsLeagueForMatch(match) || match.competitionId;
  const sportMatches = () => sport.id === 'soccer' ? matches : extraGames.get(sport.id)?.matches || [];
  const visibleMatches = () => sportMatches().filter(match => !league.value || leagueKey(match) === league.value);
  let leagueLabels = new Map();

  function syncLeagueFilter(keepSelection = false) {
    const supported = standingsLeagues.filter(item => item.sport === sport.id);
    const leagues = new Map(sportMatches().map(match => [leagueKey(match), match.competition]));
    for (const item of supported) {
      if (view === 'highlights' || sport.id !== 'soccer') leagues.set(item.id, item.name);
    }
    if (league.value && !leagues.has(league.value)) {
      if (keepSelection && leagueLabels.has(league.value)) leagues.set(league.value, leagueLabels.get(league.value));
      else if (!keepSelection) league.setValue('');
    }
    leagueLabels = leagues;
    league.setOptions([{ id: '', name: 'All leagues' }, ...[...leagues.entries()]
      .sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => ({ id, name }))]);
    board.hidden = view !== 'games';
    highlightsBoard.classList.toggle('hidden', view !== 'highlights');
    timezoneNote.hidden = view !== 'games';
    const refreshLabel = view === 'highlights' ? 'Refresh highlights' : 'Refresh games';
    refresh.setAttribute('aria-label', refreshLabel);
    refresh.title = refreshLabel;
    tabs.forEach(tab => tab.setAttribute('aria-pressed', String(tab.dataset.sportsView === view)));
  }

  function renderGames() {
    renderFeatured();
    if (view !== 'games') return;
    const focusedId = board.contains(document.activeElement) ? document.activeElement.closest('[data-live-match-id]')?.dataset.liveMatchId : null;
    const eligible = visibleMatches();
    const currentDetails = detailsMatch && eligible.find(match => match.id === detailsMatch.id);
    if (currentDetails && currentDetails !== detailsMatch) updateMatchDetails(currentDetails);
    const shelves = phases.flatMap(([phase, title]) => {
      let games = filterSportsMatches(eligible, { phase });
      if (phase === 'upcoming') games = games.filter(match => match.status === 1 || match.status === 13);
      if (phase === 'results') games = games.sort((a, b) => b.startTime - a.startTime).slice(0, 20);
      if (!games.length) return [];
      const shelf = element('section', 'sports-shelf');
      const heading = element('h3', '', title);
      heading.id = `sports-shelf-${phase}`;
      shelf.setAttribute('aria-labelledby', heading.id);
      const leagues = element('div', 'sports-leagues');
      for (const group of groupFixtureLeagues(games, leagueKey)) {
        const block = element('div', 'sports-league-group');
        block.dataset.size = group.games.length > 2 ? 'wide' : String(group.games.length);
        const leagueHeading = element('h4', 'sports-league-heading', group.name);
        const grid = element('div', 'live-games-grid');
        grid.append(...group.games.map(renderMatch));
        block.append(leagueHeading, grid);
        leagues.append(block);
      }
      shelf.append(heading, leagues);
      return [shelf];
    });
    const unavailable = sport.id !== 'soccer' && extraGames.get(sport.id)?.error;
    board.replaceChildren(...(shelves.length ? shelves : [element('p', 'live-games-empty',
      board.getAttribute('aria-busy') === 'true' ? 'Checking fixtures…' :
        unavailable ? 'Could not load games. Try refreshing.' : league.value ? 'No games for this league.' : 'No games scheduled.')]));
    if (focusedId) board.querySelector(`[data-live-match-id="${focusedId}"]`)?.focus({ preventScroll: true });
  }

  function showLoading() {
    const grid = element('div', 'live-games-grid');
    grid.append(...Array.from({ length: 5 }, () => {
      const tile = element('div', 'match-tile');
      tile.append(element('div', 'match-art live-games-skeleton'));
      return tile;
    }));
    board.replaceChildren(grid);
  }

  function selectSport(next) {
    if (sport !== next) league.setValue('');
    sport = next;
    sportFilters.querySelectorAll('button').forEach(button =>
      button.setAttribute('aria-pressed', String(button.dataset.sport === sport.id)));
    syncLeagueFilter();
    renderGames();
    if (view === 'highlights') void loadHighlights();
    else void refreshGames();
  }

  for (const item of sportsCatalog) {
    const button = element('button', 'sports-pill');
    button.type = 'button';
    button.dataset.sport = item.id;
    button.setAttribute('aria-pressed', String(item === sport));
    button.setAttribute('aria-label', item.name);
    const full = element('span', 'sports-sport-name', item.name);
    const short = element('span', 'sports-sport-short', item.id === 'football' ? 'Am. Football' : item.id === 'hockey' ? 'Hockey' : item.name);
    short.setAttribute('aria-hidden', 'true');
    button.append(sportsIcon(item.id), full, short);
    button.onclick = () => selectSport(item);
    sportFilters.append(button);
  }

  sportFilters.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const buttons = [...sportFilters.querySelectorAll('button')];
    const index = buttons.indexOf(document.activeElement);
    if (index === -1 || event.defaultPrevented) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
      (index + (event.key === 'ArrowRight' ? 1 : buttons.length - 1)) % buttons.length;
    buttons[next].focus();
  });

  function selectView(next) {
    if (view === next) return;
    const tab = tabs.find(item => item.dataset.sportsView === next);
    const previousTop = tab.getBoundingClientRect().top;
    view = next;
    highlightRequest?.abort();
    if (view === 'games' && sport.id === 'soccer' &&
        league.value && !sportMatches().some(match => leagueKey(match) === league.value)) league.setValue('');
    syncLeagueFilter();
    renderGames();
    const headerHeight = document.querySelector('.main-header')?.offsetHeight || 64;
    if (previousTop < window.innerHeight) {
      window.scrollBy(0, tab.getBoundingClientRect().top - Math.max(previousTop, headerHeight + 12));
    }
    if (view === 'highlights') void loadHighlights();
    else void refreshGames();
  }
  for (const tab of tabs) tab.addEventListener('click', () => selectView(tab.dataset.sportsView));

  function clipError() {
    if (!clipPlayer.open) return;
    clipStatus.textContent = 'This ESPN video could not be played.';
    clipRetry.hidden = false;
  }

  async function playClip() {
    clipRequest?.abort();
    const controller = new AbortController();
    clipRequest = controller;
    clipStatus.textContent = 'Loading video…';
    clipRetry.hidden = true;
    const { id } = currentClip;
    try {
      const data = await fetchSportsContent('highlight-clip', id, { signal: controller.signal });
      if (clipRequest !== controller || !clipPlayer.open) return;
      const source = highlightVideoSource(data, id);
      if (!source) return clipError();
      clipVideo.src = source;
      void clipVideo.play().catch(() => {});
    } catch {
      if (clipRequest === controller) clipError();
    }
  }

  function openClip(clip, trigger) {
    currentClip = clip;
    clipTrigger = trigger;
    document.getElementById('sportsClipTitle').textContent = clip.title;
    document.getElementById('sportsClipLeague').textContent = `${clip.league} · ESPN`;
    clipVideo.poster = clip.image || '';
    if (selected && !video.paused) {
      pausedMatch = selected.id;
      video.pause();
    }
    clipPlayer.showModal();
    clipClose.focus();
    void playClip();
  }

  clipVideo.addEventListener('loadeddata', () => { clipStatus.textContent = ''; });
  clipVideo.addEventListener('error', clipError);
  clipRetry.addEventListener('click', () => void playClip());
  clipClose.addEventListener('click', () => clipPlayer.close());
  clipPlayer.addEventListener('close', () => {
    clipRequest?.abort();
    clipRequest = null;
    currentClip = null;
    clipVideo.pause();
    clipVideo.removeAttribute('src');
    clipVideo.load();
    if (pausedMatch && selected?.id === pausedMatch && !video.ended) void playback.play();
    pausedMatch = null;
    const highlightsTab = tabs.find(tab => tab.dataset.sportsView === 'highlights');
    const focused = document.activeElement;
    if (!focused || focused === document.body || clipPlayer.contains(focused)) {
      (clipTrigger?.isConnected ? clipTrigger : highlightsTab)?.focus({ preventScroll: true });
    }
    clipTrigger = null;
  });

  function highlightCard(clip) {
    const button = element('button', 'sports-clip');
    button.type = 'button';
    button.setAttribute('aria-haspopup', 'dialog');
    button.addEventListener('click', () => openClip(clip, button));
    const art = element('span', 'sports-clip-art');
    if (clip.image) {
      const image = element('img');
      image.src = clip.image;
      image.alt = '';
      image.loading = 'lazy';
      image.addEventListener('error', () => image.remove(), { once: true });
      art.append(image);
    }
    const play = element('span', 'sports-clip-play');
    play.setAttribute('aria-hidden', 'true');
    play.append(sportsIcon('play'));
    art.append(play);
    const detail = [clip.isHighlight ? '' : 'Analysis', clip.published && new Date(clip.published).toLocaleDateString([], {
      month: 'short', day: 'numeric'
    })].filter(Boolean).join(' · ');
    button.append(art, element('strong', 'match-title', clip.title), element('span', 'match-meta', detail));
    return button;
  }

  async function loadHighlights(force = false) {
    highlightRequest?.abort();
    const key = `${sport.id}:${league.value}`;
    if (!force && key === highlightKey && Date.now() - highlightsLoadedAt < 5 * CACHE_MS) {
      highlightsBoard.setAttribute('aria-busy', 'false');
      return;
    }
    highlightKey = '';
    const controller = new AbortController();
    highlightRequest = controller;
    const timeout = setTimeout(() => controller.abort(), 10000);
    const status = element('p', 'live-games-empty', 'Loading videos…');
    status.setAttribute('role', 'status');
    highlightsBoard.replaceChildren(status);
    highlightsBoard.setAttribute('aria-busy', 'true');
    if (!loading) updated.textContent = '';
    const ids = league.value ? [league.value] : sport.id === 'soccer' ? highlightLeagues : sport.leagues.map(([id]) => id);
    const shelves = new Map();
    try {
      const results = await Promise.allSettled(ids.map(async id => {
        const item = getStandingsLeague(id);
        const clips = item ? readHighlights(await fetchSportsContent('highlights', id, { signal: controller.signal }), item) : [];
        if (!clips.length || highlightRequest !== controller || controller.signal.aborted || view !== 'highlights') return;
        const items = clips.sort((a, b) => Number(b.isHighlight) - Number(a.isHighlight) ||
          b.published - a.published).slice(0, league.value ? 16 : 4);
        const shelf = element('section', 'sports-shelf');
        shelf.dataset.league = id;
        const grid = element('div', 'sports-clip-grid');
        grid.append(...items.map(highlightCard));
        shelf.append(element('h3', '', item.name), grid);
        status.classList.add('sr-only');
        status.textContent = '';
        const next = ids.slice(ids.indexOf(id) + 1).find(other => shelves.has(other));
        highlightsBoard.insertBefore(shelf, shelves.get(next) || null);
        shelves.set(id, shelf);
      }));
      if (highlightRequest !== controller || view !== 'highlights') return;
      const failed = results.every(result => result.status === 'rejected');
      if (!shelves.size) {
        status.textContent = failed ? 'Could not load videos. Try refreshing.' :
          league.value ? 'No videos available for this league.' : 'No videos available for this sport.';
      }
      if (results.every(result => result.status === 'fulfilled')) {
        highlightKey = key;
        highlightsLoadedAt = Date.now();
      }
    } finally {
      clearTimeout(timeout);
      if (highlightRequest === controller) highlightsBoard.setAttribute('aria-busy', 'false');
    }
  }

  async function loadOtherGames(force) {
    const currentSport = sport;
    const existing = extraGames.get(currentSport.id);
    if (!force && existing && Date.now() - existing.loadedAt < CACHE_MS) {
      updated.textContent = existing.error ? 'Games unavailable' : '';
      return;
    }
    contentRequest?.abort();
    const controller = new AbortController();
    contentRequest = controller;
    const timeout = setTimeout(() => controller.abort(), 10000);
    board.setAttribute('aria-busy', 'true');
    if (!existing?.matches.length) showLoading();
    updated.textContent = 'Checking…';
    const available = [];
    const current = () => contentRequest === controller && sport === currentSport && view === 'games';
    try {
      const sets = await Promise.allSettled(currentSport.leagues.flatMap(([id]) => {
        const dates = ['nba', 'nhl'].includes(id) ? [undefined, utcDate(0).replace(/-/g, '')] : [undefined];
        return dates.map(async date => {
          const scores = readScoreboard(
            await fetchSportsContent('scores', id, { date, signal: controller.signal }), getStandingsLeague(id));
          available.push(scores);
          if (!current() || !scores.length || controller.signal.aborted) return;
          extraGames.set(currentSport.id, { matches: mergeMatches(available), error: false });
          syncLeagueFilter(true);
          renderGames();
        });
      }));
      if (!current()) return;
      const failed = sets.every(result => result.status === 'rejected');
      extraGames.set(currentSport.id, { matches: failed ? existing?.matches || [] : mergeMatches(available),
        error: failed, loadedAt: Date.now() });
      updated.textContent = failed ? 'Games unavailable' : '';
      board.setAttribute('aria-busy', 'false');
      syncLeagueFilter();
      renderGames();
    } finally {
      clearTimeout(timeout);
      if (contentRequest === controller) board.setAttribute('aria-busy', 'false');
    }
  }

  function refreshGames(force = false) {
    if (!active || document.hidden) return;
    if (view === 'highlights') return loadHighlights(force);
    if (sport.id !== 'soccer') return loadOtherGames(force);
    if (force || Date.now() - loadedAt > CACHE_MS) return loadGames(force);
  }

  async function loadGames(force = false) {
    if (!active || document.hidden || loading) return;
    scheduleController = new AbortController();
    const signal = scheduleController.signal;
    loading = true; refresh.disabled = true; board.setAttribute('aria-busy', 'true');
    updated.textContent = 'Checking…';
    const days = BOARD_DAYS.map(offset => ({ offset, date: utcDate(offset) }));
    const cached = days.map(({ date }) => scheduleCache.get(date)?.matches).filter(Boolean);
    if (!matches.length && cached.length) {
      matches = mergeMatches(cached);
      stale = !days.some(({ offset, date }) => offset === 0 && Date.now() - (scheduleCache.get(date)?.loadedAt || 0) < CACHE_MS);
      syncLeagueFilter(true);
      renderGames();
    }
    if (!matches.length) showLoading();
    const fresh = new Map();
    const visibleFootball = () => active && !signal.aborted && sport.id === 'soccer' && view === 'games';
    function publishSchedule(final = false) {
      const available = days.flatMap(({ offset, date }) => {
        const day = fresh.get(offset) || scheduleCache.get(date)?.matches;
        return day ? [day] : [];
      });
      matches = mergeMatches(available);
      stale = !fresh.has(0) && Date.now() - (scheduleCache.get(days[0].date)?.loadedAt || 0) >= CACHE_MS;
      if (visibleFootball()) {
        syncLeagueFilter(!final);
        renderGames();
      }
    }
    try {
      const settled = await Promise.allSettled(days.map(async ({ offset }) => {
        const day = await loadMatchDay(offset, { force, signal });
        if (signal.aborted || !active) return;
        fresh.set(offset, day);
        if (day.length || matches.length) publishSchedule();
      }));
      if (signal.aborted || !active) return;
      if (!fresh.size) {
        throw settled.find(result => result.status === 'rejected')?.reason || new Error('Live games are unavailable.');
      }
      loadedAt = Date.now();
      if (visibleFootball()) {
        const partial = fresh.size !== days.length;
        updated.dataset.stale = String(partial);
        updated.textContent = partial ? 'Some fixtures unavailable' : `Updated ${new Date(loadedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
        board.setAttribute('aria-busy', 'false');
      }
      publishSchedule(true);
      const current = selected && matches.find(match => match.id === selected.id);
      if (current) {
        selected = current;
        document.getElementById('sportsPlayerLeague').textContent = `${selected.competition} · ${selected.statusLabel}`;
      }
    } catch (error) {
      if (signal.aborted || !active || sport.id !== 'soccer' || view !== 'games') return;
      stale = true; updated.dataset.stale = 'true';
      if (matches.length) {
        updated.textContent = 'Connection lost. Last checked fixtures.'; renderGames();
      } else {
        updated.textContent = 'Games unavailable';
        renderFeatured();
        board.replaceChildren(element('p', 'live-games-empty', error?.message || 'Could not load live games.'));
      }
    } finally {
      if (scheduleController?.signal === signal) {
        loading = false; refresh.disabled = false; board.setAttribute('aria-busy', 'false');
      }
    }
  }

  async function watch(match) {
    if (!match?.live || !match.watchable) return;
    stopWatching(); selected = match;
    const run = selection;
    streamController = new AbortController();
    player.dataset.state = 'loading';
    const title = `${match.home} vs ${match.away}`;
    document.getElementById('sportsPlayerTitle').textContent = title;
    showPlayer();
    document.getElementById('sportsPlayerLeague').textContent = `${match.competition} · ${match.statusLabel}`;
    playbackStatus.textContent = 'Finding available streams…'; playbackStatus.dataset.state = 'loading';
    document.getElementById('sportsVideoMessage').textContent = 'Finding available streams…';
    retry.classList.add('hidden'); playButton.classList.add('hidden');
    source.replaceChildren(); source.disabled = true; document.getElementById('sportsSourceField').classList.add('hidden');
    video.muted = false;
    if (video.volume === 0) video.volume = 1;
    renderGames();
    try {
      const available = sportsStreams(await fetchSports('streams', { matchId: match.id }, streamController.signal));
      if (run !== selection) return;
      streams = available;
      if (!streams.length) throw new Error('Camel has no video feed for this match right now. Try again shortly.');
      streams.forEach((stream, index) => {
        const option = element('option', '', sportsStreamLabel(stream, index)); option.value = String(index); source.append(option);
      });
      source.disabled = streams.length < 2;
      document.getElementById('sportsSourceField').classList.toggle('hidden', !streams.length);
      await playback.start(streams);
    } catch (error) {
      if (run !== selection) return;
      playbackStatus.textContent = error?.message || 'The live feed could not be loaded.';
      playbackStatus.dataset.state = 'error'; player.dataset.state = 'error';
      document.getElementById('sportsVideoMessage').textContent = playbackStatus.textContent;
      retry.classList.remove('hidden');
    }
  }

  function knownMatch(id) {
    const current = sportMatches().find(match => match.id === id) || matches.find(match => match.id === id);
    if (current) return current;
    for (const entry of scheduleCache.values()) {
      const found = entry.matches.find(match => match.id === id);
      if (found) return found;
    }
    return null;
  }

  function matchTile(id) {
    return [...board.querySelectorAll('[data-live-match-id]')].find(tile => tile.dataset.liveMatchId === id);
  }

  function updateMatchDetails(match) {
    detailsMatch = match;
    document.getElementById('sportsMatchDetailsTitle').textContent = `${match.home} vs ${match.away}`;
    const score = matchScore(match);
    applyCompetitionColors(detailsArt, match.competition);
    detailsArt.replaceChildren(matchTeams(match, score));
    const kickoff = Number.isFinite(match.startTime) && match.status !== 13
      ? new Date(match.startTime).toLocaleString([], {
        month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit'
      })
      : 'To be confirmed';
    const facts = [['League', match.competition], ['Kickoff', kickoff],
      ['Status', match.live ? match.statusLabel || 'Live' : match.statusLabel || 'Upcoming']];
    document.getElementById('sportsMatchScore').textContent = score ? `Score ${score}` : '';
    document.getElementById('sportsMatchFacts').replaceChildren(...facts.map(([label, value]) => {
      const fact = element('div');
      fact.append(element('dt', '', label), element('dd', '', value));
      return fact;
    }));
    const tableAvailable = Boolean(standingsLeagueForMatch(match));
    detailsTable.hidden = !tableAvailable;
    detailsClips.hidden = !tableAvailable;
  }

  function openMatchDetails(match, trigger) {
    detailsTrigger = trigger;
    updateMatchDetails(match);
    matchDetails.classList.remove('hidden');
    document.body.classList.add('sports-details-open');
    detailsClose.focus({ preventScroll: true });
  }

  function closeMatchDetails(restoreFocus = true) {
    if (!detailsMatch) return;
    matchDetails.classList.add('hidden');
    document.body.classList.remove('sports-details-open');
    if (restoreFocus) (detailsTrigger?.isConnected ? detailsTrigger : matchTile(detailsMatch.id))?.focus({ preventScroll: true });
    detailsMatch = null;
    detailsTrigger = null;
  }

  function activateMatch(match) {
    if (!match?.live || !match.watchable) return;
    if (selected?.id === match.id && !['error', 'ended'].includes(player.dataset.state)) {
      showPlayer();
      if (player.dataset.state === 'paused') void playback.play();
    } else void watch(match);
  }

  openKnownGame = (matchId, { play = true } = {}) => {
    const match = knownMatch(String(matchId));
    if (!match) return false;
    if (!matches.some(item => item.id === match.id)) matches = mergeMatches([matches, [match]]);
    document.querySelector('.nav-btn[data-tab="sports"]')?.click();
    view = 'games';
    league.setValue('');
    selectSport(sportsCatalog[0]);
    requestAnimationFrame(() => {
      if (play && match.live && match.watchable) activateMatch(match);
      else openMatchDetails(match, matchTile(match.id));
    });
    return true;
  };

  function activate() {
    const visible = !section.classList.contains('hidden') && !document.body.classList.contains('player-active');
    if (visible === active) return;
    active = visible; clearInterval(timer); timer = null;
    clearInterval(featureTimer); featureTimer = null;
    if (active) {
      void refreshGames();
      timer = setInterval(() => void refreshGames(view === 'games'), CACHE_MS);
      featureTimer = setInterval(() => {
        if (document.hidden || view !== 'games' || featuredItems.length < 2 ||
            feature.matches(':hover, :focus-within') || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        const index = featuredItems.findIndex(match => match.id === featuredMatch?.id);
        renderFeatured(featuredItems[(index + 1) % featuredItems.length].id);
      }, 6500);
    } else {
      contentRequest?.abort(); contentRequest = null;
      highlightRequest?.abort(); highlightRequest = null;
      highlightsBoard.setAttribute('aria-busy', 'false');
      scheduleController?.abort(); scheduleController = null; loading = false;
      refresh.disabled = false; board.setAttribute('aria-busy', 'false');
    }
  }

  const sportsTab = document.querySelector('.nav-btn[data-tab="sports"]');
  const warmSchedule = () => {
    if (!active && !document.hidden) void loadMatchDay(0).catch(() => {});
  };
  sportsTab?.addEventListener('pointerenter', warmSchedule);
  sportsTab?.addEventListener('focus', warmSchedule);

  const visibilityObserver = new MutationObserver(activate);
  visibilityObserver.observe(section, { attributes: true, attributeFilter: ['class'] });
  visibilityObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      resumeOnReturn = Boolean(selected && !video.paused && !video.ended);
      contentRequest?.abort(); contentRequest = null;
      highlightRequest?.abort(); highlightRequest = null;
      highlightsBoard.setAttribute('aria-busy', 'false');
      scheduleController?.abort(); scheduleController = null; loading = false;
      refresh.disabled = false; board.setAttribute('aria-busy', 'false');
      return;
    }
    if (resumeOnReturn && selected && video.paused && !video.ended && player.dataset.state !== 'error') {
      void playback.play();
    }
    resumeOnReturn = false;
    if (active) void refreshGames();
  });
  window.addEventListener('pagehide', event => {
    if (!event.persisted) stopWatching();
  });
  refresh.addEventListener('click', () => void refreshGames(true));
  document.getElementById('sportsBrowseStandings').addEventListener('click', event => {
    standings.open(event.currentTarget, null, getStandingsLeague(league.value)?.id || sport.leagues[0]?.[0]);
  });
  document.getElementById('sportsPlayerStandings').addEventListener('click', event => {
    if (selected) standings.open(event.currentTarget, selected);
  });
  featureAction.addEventListener('click', () => {
    if (!featuredMatch) return;
    if (featuredMatch.live && featuredMatch.watchable) activateMatch(featuredMatch);
    else openMatchDetails(featuredMatch, featureAction);
  });
  board.addEventListener('click', event => {
    const tile = event.target.closest('[data-match-id]');
    const match = tile && knownMatch(tile.dataset.matchId);
    if (!match) return;
    if (match.live && match.watchable) activateMatch(match);
    else openMatchDetails(match, tile);
  });
  detailsClose.addEventListener('click', () => closeMatchDetails());
  matchDetails.querySelector('.modal-overlay').addEventListener('click', () => closeMatchDetails());
  detailsTable.addEventListener('click', () => {
    if (detailsMatch) standings.open(detailsTable, detailsMatch);
  });
  detailsClips.addEventListener('click', () => {
    const id = standingsLeagueForMatch(detailsMatch);
    if (!id) return;
    closeMatchDetails(false);
    league.setValue(id);
    selectView('highlights');
    tabs.find(tab => tab.dataset.sportsView === 'highlights').focus();
  });
  closePlayer.addEventListener('click', () => stopWatching(true));
  retry.addEventListener('click', () => { if (selected) void watch(selected); });
  playButton.addEventListener('click', () => void playback.play());
  source.addEventListener('change', () => { if (streams[Number(source.value)]) void playback.start(streams, Number(source.value)); });
  document.getElementById('sportsFullscreen').addEventListener('click', async () => {
    try {
      if (document.fullscreenElement === player) await document.exitFullscreen();
      else if (player.requestFullscreen) await player.requestFullscreen();
      else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
      else playbackStatus.textContent = 'Fullscreen is unavailable on this device.';
    } catch { playbackStatus.textContent = 'Could not enter fullscreen.'; }
  });
  document.addEventListener('fullscreenchange', () => {
    const fullscreen = document.fullscreenElement === player;
    const button = document.getElementById('sportsFullscreen');
    button.setAttribute('aria-pressed', String(fullscreen));
    button.setAttribute('aria-label', fullscreen ? 'Exit fullscreen' : 'Fullscreen live game');
  });
  syncLeagueFilter();
  activate();
}
