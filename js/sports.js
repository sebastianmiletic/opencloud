import { fireTV } from './fire-tv.js';
import { isElectron, isTauri, openExternal } from './desktop.js';
import { fetchSports } from './sports-api.js';
import { filterSportsMatches, isMainFootballMatch, normalizeSportsMatches, sportsStreams, sportsStreamLabel, sportsCompetitionColors, crestVerticalOffset, selectFeaturedSportsMatches } from './sports-data.js';
import { createSportsPlayback } from './sports-playback.js';
import { fetchBroadcasts, isBroadcastLeague } from './sports-broadcasts.js';
import { bindPlayerChrome } from './player-chrome.js';
import { fetchSportsContent, getStandingsLeague, initSportsStandings, standingsLeagueForMatch, standingsLeagues } from './sports-standings.js';
import { additionalLeagues, groupFixtureLeagues, highlightLeagues, highlightVideoSource, readHighlights, readScoreboard, sportsCatalog, sportsWatchGuide } from './sports-catalog.js';
import { createSportsPicker } from './sports-picker.js';
import { sportsIcon } from './sports-icons.js';
import { bindSportsTimeline } from './sports-timeline.js';
import { followedMatch, readMatchPlayers, sameTeams } from './sports-match-players.js';
import { showToast } from './utils.js';

let initialized = false;
const scheduleCache = new Map();
const scheduleRequests = new Map();
const crestOffsets = new Map();
const CACHE_MS = 60000;
const SCHEDULE_DAYS = [0, 1, 2];
const BOARD_DAYS = [...SCHEDULE_DAYS, -1];
const RECENT_DAYS = Array.from({ length: 7 }, (_, day) => -day);
const scoreCache = new Map();
const scoreRequests = new Map();
const broadcastRequests = new Map();
const viewerTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const localDate = (time = Date.now()) => {
  const date = new Date(time);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};
const utcDate = (offset = 0) => {
  const day = new Date(); day.setUTCDate(day.getUTCDate() + offset);
  return day.toISOString().slice(0, 10);
};

function mergeMatches(groups) {
  const merged = new Map();
  groups.flat().forEach(match => {
    const previous = merged.get(match.id);
    const updated = match.providerUpdatedAt || 0;
    const previousUpdated = previous?.providerUpdatedAt || 0;
    if (!previous || updated > previousUpdated || (updated === previousUpdated &&
        (match.phase === 'results' || (match.live && previous.phase !== 'results')))) merged.set(match.id, match);
  });
  return [...merged.values()];
}

async function loadMatchDay(offset, { force = false, signal } = {}) {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const date = typeof offset === 'string' ? offset : utcDate(offset);
  const cached = scheduleCache.get(date);
  if (!force && cached && Date.now() - cached.loadedAt < (date < utcDate(-1) ? 15 * CACHE_MS : CACHE_MS)) return cached.matches;

  // Warm-up, the board, and search can all need the same day.
  if (!scheduleRequests.has(date)) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    const request = fetchSports('schedule', { date: date.replace(/-/g, '') }, controller.signal).then(data => {
      const matches = normalizeSportsMatches(data).filter(isMainFootballMatch);
      if (scheduleCache.size >= 24 && !scheduleCache.has(date)) scheduleCache.delete(scheduleCache.keys().next().value);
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

function firstRecentDate() {
  const start = new Date();
  start.setDate(start.getDate() - 6);
  return localDate(start);
}

function neighboringDates(date) {
  const day = Date.parse(`${date}T00:00:00Z`);
  return [-1, 0, 1].map(offset => new Date(day + offset * 86_400_000).toISOString().slice(0, 10));
}

async function loadScoreDay(id, date, force = false) {
  const matches = await readScoreDay(id, date, force);
  if (window.ENV?.SPORTS_BROADCASTS_ENABLED !== true || !isBroadcastLeague(id) ||
      !matches.some(match => match.live)) return matches;

  let cached = broadcastRequests.get(id);
  if (!cached || cached.expiresAt <= Date.now()) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const events = fetchBroadcasts(id, null, controller.signal)
      .then(ids => new Set(ids), () => new Set()).finally(() => clearTimeout(timeout));
    cached = { events, expiresAt: Date.now() + 30_000 };
    broadcastRequests.set(id, cached);
  }
  const events = await cached.events;
  return matches.map(match => match.live && events.has(match.eventId)
    ? { ...match, broadcast: true, watchable: true } : match);
}

async function readScoreDay(id, date, force) {
  const key = `${id}:${date || 'current'}`;
  const cached = scoreCache.get(key);
  if (!force && cached && Date.now() - cached.loadedAt < (date && date < utcDate(-1) ? 15 * CACHE_MS : CACHE_MS)) {
    return cached.matches;
  }
  if (!scoreRequests.has(key)) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9500);
    const request = fetchSportsContent('scores', id, { date: date?.replace(/-/g, ''), signal: controller.signal })
      .then(data => {
        const matches = readScoreboard(data, getStandingsLeague(id));
        if (scoreCache.size >= 120 && !scoreCache.has(key)) scoreCache.delete(scoreCache.keys().next().value);
        scoreCache.set(key, { matches, loadedAt: Date.now() });
        return matches;
      }).finally(() => {
        clearTimeout(timer);
        scoreRequests.delete(key);
      });
    scoreRequests.set(key, request);
  }
  return scoreRequests.get(key);
}

async function loadLeagueSchedule(id, dates, force) {
  const days = await Promise.allSettled(dates.map(date => loadScoreDay(id, date, force)));
  const fetched = days.filter(day => day.status === 'fulfilled');
  const games = mergeMatches(fetched.map(day => day.value));
  if (games.length || dates.includes(undefined) && fetched.length) return games;
  if (!fetched.length) return loadScoreDay(id, undefined, force);
  return loadScoreDay(id, undefined, force).catch(() => []);
}

export async function loadFollowedGames(teams, followedLeagues) {
  const leagues = [...new Set([...followedLeagues, ...teams.map(team => team.league)])];
  if (!leagues.length) return [];
  const pending = leagues.slice();
  const scores = [];
  const football = leagues.some(league => getStandingsLeague(league)?.sport === 'soccer');
  const streams = football ? Promise.allSettled([-1, 0, 1].map(day => loadMatchDay(day))) : Promise.resolve([]);
  await Promise.all(Array.from({ length: Math.min(pending.length, 5) }, async () => {
    while (pending.length) {
      const league = pending.shift();
      const matches = await Promise.allSettled([loadScoreDay(league), loadScoreDay(league, utcDate(1))]);
      scores.push(...matches.flatMap(result => result.status === 'fulfilled' ? result.value : [])
        .filter(match => followedLeagues.includes(league) || followedMatch(match, teams, league)));
    }
  }));
  const sourceMatches = (await streams).flatMap(result => result.status === 'fulfilled' ? result.value : []);
  const playable = sourceMatches.filter(match => match.live && match.watchable);
  const linked = scores.map(match => {
    const source = match.live && playable.find(entry => standingsLeagueForMatch(entry) === match.standingsId && sameTeams(entry, match));
    return source ? { ...match, watchable: true, source } : match;
  });
  for (const match of sourceMatches) {
    const league = standingsLeagueForMatch(match);
    if ((followedLeagues.includes(league) || followedMatch(match, teams, league)) && !linked.some(item => item.standingsId === league && sameTeams(item, match))) linked.push(match);
  }
  return mergeMatches([linked]).sort((a, b) => a.startTime - b.startTime);
}

function searchDate(query) {
  const date = /\b\d{4}-\d{2}-\d{2}\b/.exec(query)?.[0];
  if (!date) return '';
  const timestamp = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date ? date : '';
}

/** Search fixtures and results across the supported sports as each feed settles. */
export async function searchLiveGames(query, { onUpdate, isCurrent = () => true } = {}) {
  query = String(query || '').trim();
  if (query.length < 2) return [];
  const date = searchDate(query);
  const term = date ? query.replace(date, '').trim() : query;
  const available = [];
  const firstDay = firstRecentDate();
  let successes = 0;
  let previous = [];
  function results() {
    const games = filterSportsMatches(mergeMatches(available), { query: term })
      .filter(match => {
        const day = localDate(match.startTime);
        if (date && day !== date) return false;
        if (match.phase === 'results') return Boolean(date) || day >= firstDay;
        return match.live || match.status === 1 || match.status === 13;
      });
    const finished = games.filter(match => match.phase === 'results');
    const scheduled = games.filter(match => match.phase !== 'results');
    return [...scheduled.slice(0, finished.length ? 12 : 24), ...finished.slice(0, 24 - Math.min(12, scheduled.length))];
  }
  async function collect(requests) {
    await Promise.allSettled(requests.map(async request => {
      const batch = await request();
      if (!isCurrent()) return;
      successes++;
      available.push(batch);
      if (!batch.length || !onUpdate) return;
      const next = results();
      if (next.length === previous.length && next.every((match, index) => match === previous[index])) return;
      previous = next;
      onUpdate(next);
    }));
  }

  const dates = date ? neighboringDates(date) : [...new Set([...SCHEDULE_DAYS, ...RECENT_DAYS, -7])].map(utcDate);
  await Promise.all([
    collect(dates.map(day => () => loadMatchDay(day))),
    (async () => {
      const days = date ? dates : [utcDate(), utcDate(-1), undefined, ...dates.filter(day => day < utcDate(-1))];
      for (const day of days) {
        if (!isCurrent()) break;
        await collect(additionalLeagues.map(({ id }) => () => loadScoreDay(id, day)));
      }
    })()
  ]);
  if (isCurrent() && !successes) throw new Error('Games are unavailable');
  return results();
}

let openKnownGame = () => false;
export function openLiveGame(match, options) { return openKnownGame(match, options); }
export function sportsViewingLabel(match) {
  if (match?.live && (match.watchable || match.watchUrl)) return 'Watch live';
  if (match?.watchUrl || sportsWatchGuide(standingsLeagueForMatch(match), viewerTimeZone)) return 'Where to watch';
  return '';
}
let openKnownClip = () => {};
export function openSportsClip(clip, trigger) { openKnownClip(clip, trigger); }
let openKnownStandings = () => {};
export function openSportsStandings(league, trigger) { openKnownStandings(league, trigger); }

export function initLiveGames() {
  if (initialized) return;
  const section = document.getElementById('liveGamesSection');
  if (!section) return;
  initialized = true;
  const standings = initSportsStandings();
  openKnownStandings = (league, trigger) => standings.open(trigger, null, league);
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
  const resultControls = document.getElementById('sportsResultsControls');
  const resultDate = document.getElementById('sportsResultsDate');
  const recentResults = document.getElementById('sportsResultsRecent');
  let history = { key: '', matches: [] };
  let resultRun = 0;
  const resultsKey = () => `${sport.id}:${resultDate.value || 'recent-' + localDate()}`;
  resultDate.max = localDate();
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
  const detailsWatch = document.getElementById('sportsMatchWatch');
  const detailsCoverage = document.getElementById('sportsMatchCoverage');
  const viewingOptions = document.getElementById('sportsViewingOptions');
  let captainRequest;
  let detailsKey;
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
  const updateTimeline = bindSportsTimeline(video, document.getElementById('sportsSeek'), document.getElementById('sportsGoLive'),
    () => !player.hasAttribute('data-controls-idle'));
  const chrome = bindPlayerChrome(player, '.sports-player-header, .sports-playback-footer', {
    menuOpen: () => !document.getElementById('sportsStandings').classList.contains('hidden'),
    onReveal: updateTimeline
  });

  const playback = createSportsPlayback({ video, lowMemory: fireTV, monitorProgress: () => !document.hidden,
    onSourceChange(index) { source.value = String(index); },
    onState(state, message) {
      chrome.setPlaying(state === 'playing');
      playbackStatus.textContent = message; playbackStatus.dataset.state = state;
      player.dataset.state = state;
      document.getElementById('sportsVideoMessage').textContent = message;
      retry.classList.toggle('hidden', state !== 'error' && state !== 'ended');
      playButton.classList.toggle('hidden', state !== 'paused');

    }
  });
  const timezone = viewerTimeZone || 'your timezone';
  timezoneNote.textContent = `Times in ${timezone}.`;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function viewingLink({ label, url }) {
    const link = element('a', 'sports-pill', label);
    link.href = url;
    if (isTauri() || isElectron()) link.onclick = event => {
      event.preventDefault();
      void openExternal(url).catch(() => showToast('Could not open the broadcaster.', 'error'));
    };
    return link;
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
    chrome.reset();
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
      if (fireTV) featureDots.setAttribute('aria-hidden', 'true');
      featureDots.replaceChildren(...featuredItems.map(match => {
        if (fireTV) return element('span', 'hero-dot');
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
      if (!fireTV) button.setAttribute('aria-pressed', String(selected));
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
    const viewing = sportsViewingLabel(match);
    featureAction.firstElementChild.replaceWith(sportsIcon(viewing ? 'play' : 'details'));
    featureAction.querySelector('span').textContent = match.live && match.watchable && staleLive ? 'Open stream' :
      viewing || (match.live ? 'View scores' : 'View fixture');
  }

  function renderMatch(match) {
    const viewing = sportsViewingLabel(match);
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
      art.classList.add('has-live-status');
      const staleLive = sport.id === 'soccer' && stale;
      const badge = element('span', 'match-live-status', staleLive ? 'Last reported' : 'Live');
      if (staleLive) badge.classList.add('is-stale');
      art.append(badge);
    }
    const action = element('span', 'match-play');
    if (viewing) action.classList.add('match-play-labelled');
    action.append(sportsIcon(viewing ? 'play' : match.phase === 'upcoming' ? 'calendar' : 'details'));
    if (viewing) action.append(element('span', '', viewing));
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
    item.setAttribute('aria-label', `${viewing || 'View match'} · ${title}, ${match.competition}, ${timing}${score ? `, ${score}` : ''}`);
    item.append(art, element('strong', 'match-title', title), meta);
    return item;
  }

  const phases = [['live', 'Live now'], ['upcoming', 'Upcoming'], ['results', 'Recent results']];
  const leagueKey = match => standingsLeagueForMatch(match) || match.competitionId;
  const sportMatches = () => {
    if (view === 'results') return history.key === resultsKey() ? history.matches : [];
    return sport.id === 'soccer' ? matches : extraGames.get(sport.id)?.matches || [];
  };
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
    board.hidden = view === 'highlights';
    resultControls.hidden = view !== 'results';
    highlightsBoard.classList.toggle('hidden', view !== 'highlights');
    timezoneNote.hidden = view === 'highlights';
    const viewing = view === 'highlights' ? [] : (league.value ? [league.value] : sport.leagues.map(([id]) => id))
      .map(id => sportsWatchGuide(id, timezone)).filter(Boolean);
    const viewingKey = viewing.map(guide => guide.url).join(' ');
    if (viewingOptions.dataset.sources !== viewingKey) {
      viewingOptions.dataset.sources = viewingKey;
      viewingOptions.replaceChildren(...viewing.map(viewingLink));
    }
    viewingOptions.hidden = !viewing.length;
    const refreshLabel = `Refresh ${view}`;
    refresh.setAttribute('aria-label', refreshLabel);
    refresh.title = refreshLabel;
    tabs.forEach(tab => tab.setAttribute('aria-pressed', String(tab.dataset.sportsView === view)));
  }

  function renderGames() {
    renderFeatured();
    if (view === 'highlights') return;
    const focusedId = board.contains(document.activeElement) ? document.activeElement.closest('[data-live-match-id]')?.dataset.liveMatchId : null;
    const eligible = visibleMatches();
    const currentDetails = detailsMatch && eligible.find(match => match.id === detailsMatch.id);
    if (currentDetails && currentDetails !== detailsMatch) updateMatchDetails(currentDetails);
    const visiblePhases = view === 'results' ? [['results', 'Final scores']] : phases;
    const shelves = visiblePhases.flatMap(([phase, title]) => {
      let games = filterSportsMatches(eligible, { phase });
      if (phase === 'upcoming') games = games.filter(match => match.status === 1 || match.status === 13);
      if (phase === 'results' && view === 'games') games = games.slice(0, 20);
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
    const unavailable = view === 'results' ? history.key === resultsKey() && history.failed
      : sport.id !== 'soccer' && extraGames.get(sport.id)?.error;
    board.replaceChildren(...(shelves.length ? shelves : [element('p', 'live-games-empty',
      board.getAttribute('aria-busy') === 'true' ? 'Checking games…' :
        unavailable ? 'Could not load games. Try refreshing.' :
        view === 'results' ? 'No completed games found for this selection.' :
        league.value ? 'No games for this league.' : 'No games scheduled.')]));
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
    if (sport !== next) {
      league.setValue('');
      resultRun++;
    }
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
    if (view === 'games') {
      contentRequest?.abort(); contentRequest = null;
      scheduleController?.abort(); scheduleController = null;
      loading = false; refresh.disabled = false;
    }
    view = next;
    resultRun++;
    board.setAttribute('aria-busy', 'false');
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
  resultDate.addEventListener('change', () => {
    if (!resultDate.validity.valid) {
      resultDate.reportValidity();
      return;
    }
    recentResults.setAttribute('aria-pressed', String(!resultDate.value));
    void refreshGames();
  });
  recentResults.addEventListener('click', () => {
    resultDate.value = '';
    recentResults.setAttribute('aria-pressed', 'true');
    void refreshGames();
  });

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
  openKnownClip = openClip;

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
      const dates = currentSport.id === 'football' ? [undefined, utcDate(), utcDate(1)] : [-1, 0, 1, 2, 3].map(utcDate);
      const sets = await Promise.allSettled(currentSport.leagues.map(async ([id]) => {
        const scores = await loadLeagueSchedule(id, dates, force);
        available.push(scores);
        if (!current() || !scores.length || controller.signal.aborted) return;
        extraGames.set(currentSport.id, { matches: mergeMatches(available), error: false });
        syncLeagueFilter(true);
        renderGames();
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

  async function loadResults(force = false) {
    const key = resultsKey();
    if (!force && key === history.key && Date.now() - history.loadedAt < CACHE_MS) {
      updated.textContent = history.failed ? 'Results unavailable' : history.partial ? 'Some results unavailable' : '';
      board.setAttribute('aria-busy', 'false');
      syncLeagueFilter(true);
      renderGames();
      return;
    }
    const run = ++resultRun;
    const pickedDate = resultDate.value;
    const dates = pickedDate ? neighboringDates(pickedDate) : [...RECENT_DAYS.map(utcDate), utcDate(-7), utcDate(1)];
    const firstDay = firstRecentDate();
    const lastDay = localDate();
    const selectedSport = sport;
    updated.textContent = 'Checking…';
    updated.dataset.stale = 'false';
    board.setAttribute('aria-busy', 'true');
    renderGames();
    const available = selectedSport.id === 'soccer'
      ? await Promise.allSettled(dates.map(date => loadMatchDay(date, { force })))
      : await Promise.allSettled(selectedSport.leagues.flatMap(([id]) => dates.map(date => loadScoreDay(id, date, force))));
    if (run !== resultRun || !active || view !== 'results' || resultsKey() !== key) return;
    const ok = available.filter(result => result.status === 'fulfilled');
    const games = mergeMatches(ok.map(result => result.value)).filter(match => {
      if (match.phase !== 'results' || !Number.isFinite(match.startTime)) return false;
      const day = localDate(match.startTime);
      return pickedDate ? day === pickedDate : day >= firstDay && day <= lastDay;
    });
    const previous = history.key === key ? history.matches : [];
    history = { key, matches: ok.length ? games : previous, failed: !ok.length,
      partial: ok.length < available.length, loadedAt: Date.now() };
    updated.textContent = history.failed ? 'Results unavailable' : history.partial ? 'Some results unavailable' : '';
    updated.dataset.stale = String(history.partial);
    board.setAttribute('aria-busy', 'false');
    syncLeagueFilter(true);
    renderGames();
  }

  function refreshGames(force = false) {
    if (!active || document.hidden) return;
    if (view === 'highlights') return loadHighlights(force);
    if (view === 'results') return loadResults(force);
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
    let publishTimer;
    try {
      const settled = await Promise.allSettled(days.map(async ({ offset }) => {
        const day = await loadMatchDay(offset, { force, signal });
        if (signal.aborted || !active) return;
        fresh.set(offset, day);
        if (day.length && !matches.length) publishSchedule();
        else if (publishTimer == null) {
          publishTimer = setTimeout(() => {
            publishTimer = null;
            if (visibleFootball()) publishSchedule();
          }, 100);
        }
      }));
      clearTimeout(publishTimer);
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
      const available = match.broadcast
        ? await fetchBroadcasts(match.standingsId, match.eventId, streamController.signal)
        : sportsStreams(await fetchSports('streams', { matchId: match.id }, streamController.signal));
      if (run !== selection) return;
      streams = available;
      if (!streams.length) throw new Error('No in-app stream is available for this match right now. Try again shortly.');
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
    const espn = document.body.classList.contains('espn-active');
    matchDetails.toggleAttribute('data-espn-match', espn);
    detailsWatch.hidden = !match.live || !match.watchable;
    document.getElementById('sportsMatchDetailsTitle').textContent = `${match.home} vs ${match.away}`;
    const score = matchScore(match);
    applyCompetitionColors(detailsArt, match.competition);
    if (!espn || detailsKey !== match.id) {
      captainRequest?.abort();
      detailsKey = match.id;
      const matchup = matchTeams(match, espn ? null : score);
      if (espn) {
        const sides = ['home', 'away'].map(side => element('figure', `espn-match-player espn-match-player-${side}`));
        detailsArt.removeAttribute('aria-hidden');
        detailsArt.replaceChildren(sides[0], matchup, sides[1]);
        captainRequest = new AbortController();
        const { signal } = captainRequest;
        const league = getStandingsLeague(standingsLeagueForMatch(match));
        if (league) void (async () => {
          const fixture = match.eventId ? match : (await loadScoreDay(league.id, localDate(match.startTime)))
            .find(entry => sameTeams(entry, match));
          if (!fixture || signal.aborted) return;
          const data = await fetchSportsContent('match-summary', league.id, { team: fixture.eventId, signal });
          if (signal.aborted) return;
          readMatchPlayers(data, fixture, league.sport).forEach((athlete, i) => {
            if (!athlete) return;
            if (athlete.headshot) {
              const portrait = element('img');
              portrait.alt = '';
              portrait.src = athlete.headshot;
              portrait.onerror = () => portrait.remove();
              sides[i].append(portrait);
            }
            const label = element('figcaption', '', athlete.name);
            label.append(element('small', '', athlete.role));
            sides[i].append(label);
          });
        })().catch(() => {});
      } else {
        detailsArt.setAttribute('aria-hidden', 'true');
        detailsArt.replaceChildren(matchup);
      }
    } else {
      const matchup = detailsArt.querySelector('.match-art-teams');
      if (matchup) matchup.replaceWith(matchTeams(match));
    }
    const kickoff = Number.isFinite(match.startTime) && match.status !== 13
      ? new Date(match.startTime).toLocaleString([], {
        month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit'
      })
      : 'To be confirmed';
    const facts = [['League', match.competition], ['Kickoff', kickoff],
      ['Status', match.statusLabel || (match.live ? 'Live' : match.phase === 'results' ? 'Final' : 'Upcoming')]];
    if (match.broadcasters?.length) facts.push(['Listed broadcasters', match.broadcasters.join(', ')]);
    if (espn && score) facts.push(['Score', score]);
    document.getElementById('sportsMatchScore').textContent = !espn && score ? `Score ${score}` : '';
    document.getElementById('sportsMatchFacts').replaceChildren(...facts.map(([label, value]) => {
      const fact = element('div');
      fact.append(element('dt', '', label), element('dd', '', value));
      return fact;
    }));
    const leagueId = standingsLeagueForMatch(match);
    const coverage = [
      match.watchUrl && { label: 'Watch on ESPN', url: match.watchUrl },
      sportsWatchGuide(leagueId, timezone)
    ].filter(Boolean);
    const coverageKey = coverage.map(guide => guide.url).join(' ');
    if (detailsCoverage.dataset.sources !== coverageKey) {
      if (detailsCoverage.contains(document.activeElement)) detailsClose.focus({ preventScroll: true });
      detailsCoverage.dataset.sources = coverageKey;
      detailsCoverage.replaceChildren(...coverage.map(viewingLink));
    }
    const tableAvailable = Boolean(leagueId);
    detailsTable.hidden = !tableAvailable;
    detailsClips.hidden = !tableAvailable;
  }

  function openMatchDetails(match, trigger, showViewing = false) {
    detailsTrigger = trigger;
    updateMatchDetails(match);
    matchDetails.classList.remove('hidden');
    document.body.classList.add('sports-details-open');
    const viewingTarget = !detailsWatch.hidden ? detailsWatch : detailsCoverage.querySelector('a');
    (showViewing && viewingTarget || detailsClose).focus({ preventScroll: true });
  }

  function closeMatchDetails(restoreFocus = true) {
    if (!detailsMatch) return;
    matchDetails.classList.add('hidden');
    captainRequest?.abort();
    detailsKey = null;
    document.body.classList.remove('sports-details-open');
    if (restoreFocus) {
      const replacement = [...document.querySelectorAll('.game-search-card')].find(card => card.dataset.matchId === detailsMatch.id);
      (detailsTrigger?.isConnected ? detailsTrigger : replacement || matchTile(detailsMatch.id))?.focus({ preventScroll: true });
    }
    detailsMatch = null;
    detailsTrigger = null;
  }

  function activateMatch(match) {
    if (!match?.live || !match.watchable) return;
    match = match.source || match;
    if (selected?.id === match.id && !['error', 'ended'].includes(player.dataset.state)) {
      showPlayer();
      if (player.dataset.state === 'paused') void playback.play();
    } else void watch(match);
  }

  openKnownGame = (match, { play = true, trigger } = {}) => {
    if (!match) return false;
    const showViewing = play && Boolean(sportsViewingLabel(match));
    const espn = document.body.classList.contains('espn-active');
    if (showViewing && match.live && !espn) {
      if (match.watchable) {
        activateMatch(match);
        return true;
      }
      if (match.watchUrl) {
        const link = viewingLink({ label: 'Watch on ESPN', url: match.watchUrl });
        document.body.append(link);
        link.click();
        link.remove();
        return true;
      }
    }
    openMatchDetails(match, trigger, showViewing);
    return true;
  };

  function activate() {
    const visible = !section.classList.contains('hidden') &&
      !document.body.classList.contains('player-active') && !document.body.classList.contains('sports-expanded');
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
      resultRun++;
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
      resultRun++;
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
    openKnownGame(featuredMatch, { trigger: featureAction });
  });
  board.addEventListener('click', event => {
    const tile = event.target.closest('[data-match-id]');
    const match = tile && knownMatch(tile.dataset.matchId);
    if (!match) return;
    openKnownGame(match, { trigger: tile });
  });
  detailsWatch.addEventListener('click', () => {
    const match = detailsMatch;
    if (!match?.live || !match.watchable) return;
    closeMatchDetails(false);
    activateMatch(match);
  });
  detailsClose.addEventListener('click', () => closeMatchDetails());
  matchDetails.querySelector('.modal-overlay').addEventListener('click', () => closeMatchDetails());
  detailsTable.addEventListener('click', () => {
    if (detailsMatch) standings.open(detailsTable, detailsMatch);
  });
  detailsClips.addEventListener('click', () => {
    const id = standingsLeagueForMatch(detailsMatch);
    if (!id) return;
    const matchSport = sportsCatalog.find(item => item.id === getStandingsLeague(id)?.sport) || sportsCatalog[0];
    closeMatchDetails(false);
    if (section.classList.contains('hidden')) {
      const selector = document.body.classList.contains('espn-active')
        ? '#espnView [data-espn-page="sports"]' : '.nav-btn[data-tab="sports"]';
      document.querySelector(selector)?.click();
    }
    selectSport(matchSport);
    league.setValue(id);
    if (view === 'highlights') void loadHighlights();
    else selectView('highlights');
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
