import { recentBooks } from './reading-history.js';
import { initBooks } from './books.js';
/** UI Rendering: Search, Categories, Modals, Collection, History */
import {
  userCollection, userHistory, watchProgress, userFolders, currentTab, currentModalItem, setCurrentTab,
  setCurrentModalItem, heroSlides, setHeroSlides,
  setUserCollection, setUserHistory, setWatchProgress, setUserFolders,
  searchGalleryResults, setSearchGalleryResults, searchGalleryQuery, setSearchGalleryQuery
} from './state.js';
import {
  getUserCollection, saveUserCollection, getUserHistory,
  getWatchProgress, saveWatchProgress, syncWatchProgressCheckpoint, getUserFolders, saveUserFolders,
  addToUserCollection as storageAddCollection, removeFromUserCollection as storageRemoveCollection,
  addToUserHistory as storageAddHistory, removeFromUserHistory as storageRemoveHistory,
  saveUserFolders as storageSaveFolders
} from './storage.js';
import { BASE_URL, IMG_BASE, STAR_WARS_SAGA_ORDER, API_KEY } from './config.js';
import { fetchWithAuth, getOMDBRatingsBatch, getOMDBRating } from './api.js';
import { showToast, lockScroll, unlockScroll, showConfirm, escapeAttribute, escapeHtml } from './utils.js';
import { openPlayer } from './player.js';
import { backdropTint, renderHeroSlides, setPersonalHeroSlides } from './hero.js';
import { titleArtworkReady } from './title-art.js';
import { setDisclosure, setAccountMenu } from './accessibility.js';
import { getSavedPlaybackDuration, getSavedPlaybackSeconds, selectEpisodeCheckpoint, episodeProgressKey, isEpisodeComplete, isMovieComplete, isMovieFiledAsWatched, isRecentMovieCheckpoint, hasWatchedMovieMinimum, formatPlaybackTime } from './playback-progress.js';
import { initHomeLayout } from './home-layout.js';
import { genreDiscoverParams, searchGenre } from './genre-search.js';
import { hasTitanDub, titanDubQuery, mergeSearchTitles, rankSearchTitles, searchCollectionId } from './search-ranking.js';
import { resolveUpNextEpisode } from './series.js';
import { rankWatchedSeries } from './hero-personalization.js';
import { getCurrentAuthUser, getSupabaseClient } from './auth.js';
import { recommendationProfile, recommendationKey, recommendationsForSeed } from './recommendations.js';
import { getWatchSessions } from './supabase.js';
import { initLiveGames, openLiveGame, searchLiveGames, sportsViewingLabel } from './sports.js';
import { initSportsTeams, sportsTeamCard } from './sports-teams.js';
import { initEspn } from './espn.js';
import { searchSportsTeams, teamKey } from './sports-teams-data.js';
import { closeMovieDownload, initMovieDownloads, renderMovieDownloads } from './movie-downloads.js';
import { addTitleArtwork } from './title-art.js';
import { initProviderBrowse, watchRegion } from './provider-browse.js';
import { appleTitleMetadata, loadAppleTitleDetails } from './apple-title-details.js';
import { isElectron, isTauri, openExternal } from './desktop.js';
import { rankBadge, rankNumber, setRanks } from './top-ten.js';
import { ENDGAME, newYearMovies, seasonalShelves } from './seasonal.js';

/* DOM refs */
const searchToggle = document.getElementById('searchToggle');
const searchPopover = document.getElementById('searchPopover');
const searchInput = document.getElementById('searchInput');
const clearSearchBtn = document.getElementById('clearSearch');
const homeView = document.getElementById('homeView');
const collectionView = document.getElementById('collectionView');
const collectionGrid = document.getElementById('collectionGrid');
const historyView = document.getElementById('historyView');
const sportsView = document.getElementById('liveGamesSection');
const sportsTeamView = document.getElementById('sportsTeamView');
let sportsTeamPage;
const espnView = document.getElementById('espnView');
let espn;
let sportsTeamOrigin;
let restoredTeamFocus;
const watchHistoryBtn = document.getElementById('watchHistoryBtn');
const historyGrid = document.getElementById('historyGrid');
const searchView = document.getElementById('searchView');
const searchScopes = document.getElementById('searchScopes');
const searchScopeEmpty = document.getElementById('searchScopeEmpty');
let searchScope = 'all';
let livePeople = [];
let liveTeams = [];
let searchTintPath;
const providerView = document.getElementById('providerView');
const searchGrid = document.getElementById('searchGrid');
const searchQueryTitle = document.getElementById('searchQueryTitle');
const searchResultCount = document.getElementById('searchResultCount');
const gameSearchSection = document.getElementById('gameSearchSection');
const gameSearchGrid = document.getElementById('gameSearchGrid');
const gameSearchCount = document.getElementById('gameSearchCount');
const titleSearchHeading = document.getElementById('titleSearchHeading');
const searchFiltersWrap = document.querySelector('.search-filters-dropdown-wrap');
const filtersToggle = document.getElementById('searchFiltersToggle');
const filtersDropdown = document.getElementById('searchFiltersDropdown');
const searchBackBtn = document.getElementById('searchBackBtn');
const itemModal = document.getElementById('itemModal');
const historySort = document.getElementById('historySort');

/* Collection folder state */
let _collectionFolder = null; // null = show all (no folder filter)

/* Inline folder creation state */
let _creatingFolder = false;

/* Previous view for back navigation */
let _previousView = 'home';

/* Saved home scroll position for back navigation */
let _homeScrollY = 0;
let _searchGalleryGames = [];
let _searchGeneration = 0;
let liveSearchOrigin = null;

/* Franchise / genre search mapping */
const FRANCHISE_MAP = {
  'marvel': { companies: [420], keywords: [180547, 335711], name: 'Marvel' },
  'star wars': { keywords: [1605, 161257], collections: [10], name: 'Star Wars' },
  'dc': { companies: [429], keywords: [234700, 270768], name: 'DC' },
  'dc comics': { companies: [429], keywords: [234700, 270768], name: 'DC' },
  'pixar': { companies: [3], name: 'Pixar' },
  'disney': { companies: [2], name: 'Disney' },
  'harry potter': { keywords: [2343, 2344], collections: [1241], name: 'Harry Potter' },
  'lord of the rings': { keywords: [12565, 1956], collections: [119], name: 'Lord of the Rings' },
  'hobbit': { keywords: [12565, 1956], collections: [121938], name: 'The Hobbit' },
  'fast and furious': { keywords: [13057], collections: [130], name: 'Fast & Furious' },
  'james bond': { keywords: [470], collections: [645], name: 'James Bond' },
  'jurassic park': { keywords: [10085], collections: [328], name: 'Jurassic Park' },
  'mission impossible': { keywords: [182778], collections: [87361], name: 'Mission: Impossible' },
  'transformers': { keywords: [9887], collections: [14890], name: 'Transformers' },
  'terminator': { keywords: [296], collections: [528], name: 'Terminator' },
  'batman': { keywords: [10065, 1945], collections: [120794], name: 'Batman' },
  'superman': { keywords: [10065, 8534], name: 'Superman' },
  'spider-man': { keywords: [10065, 9887], name: 'Spider-Man' },
  'spiderman': { keywords: [10065, 9887], name: 'Spider-Man' },
  'avengers': { keywords: [9926, 180547], name: 'Avengers' },
  'indiana jones': { keywords: [13302], collections: [84], name: 'Indiana Jones' },
  'matrix': { keywords: [1694], collections: [2344], name: 'The Matrix' },
  'pirates of the caribbean': { keywords: [335711], collections: [295], name: 'Pirates of the Caribbean' },
  'john wick': { keywords: [185106], collections: [404609], name: 'John Wick' },
  'rocky': { keywords: [5331], collections: [531], name: 'Rocky' },
  'alien': { keywords: [1601], collections: [8091], name: 'Alien' },
  'predator': { keywords: [184], collections: [166], name: 'Predator' },
  'godzilla': { keywords: [3947, 12654], collections: [535313], name: 'Godzilla' },
  'king kong': { keywords: [10263, 12654], collections: [535313], name: 'King Kong' },
  'sherlock holmes': { keywords: [414], name: 'Sherlock Holmes' },
  'planet of the apes': { keywords: [10266], collections: [173710], name: 'Planet of the Apes' },
  'mad max': { keywords: [417], collections: [5289], name: 'Mad Max' },
  'die hard': { keywords: [1711], collections: [1579], name: 'Die Hard' },
  'men in black': { keywords: [10370], collections: [86082], name: 'Men in Black' },
  'ghostbusters': { keywords: [2452], collections: [2980], name: 'Ghostbusters' },
  'back to the future': { keywords: [1601], collections: [264], name: 'Back to the Future' },
  'the mummy': { keywords: [2412], collections: [3535], name: 'The Mummy' },
  'hunger games': { keywords: [13183], collections: [131635], name: 'The Hunger Games' },
  'twilight': { keywords: [13184], collections: [33566], name: 'Twilight' },
  'divergent': { keywords: [13183], collections: [283597], name: 'Divergent' },
  ' maze runner': { keywords: [13183], collections: [227544], name: 'The Maze Runner' },
  'fantastic beasts': { keywords: [2343], collections: [435259], name: 'Fantastic Beasts' },
  'monsterverse': { keywords: [12654], collections: [535313], name: 'MonsterVerse' },
  'wizarding world': { keywords: [2343], name: 'Wizarding World' },
  'x-men': { keywords: [10065, 13290], name: 'X-Men' },
  'xmen': { keywords: [10065, 13290], name: 'X-Men' },
  'blade runner': { keywords: [221], collections: [422837], name: 'Blade Runner' },
  'dune': { keywords: [210024], collections: [726871], name: 'Dune' },
  'interstellar': { keywords: [10373], name: 'Interstellar' },
  'inception': { keywords: [10373], name: 'Inception' },
  'tenet': { keywords: [10373], name: 'Tenet' },
  'dark knight': { keywords: [10065, 1945], name: 'The Dark Knight' },
  'gladiator': { keywords: [10373], name: 'Gladiator' },
};

function getMatchedFranchise(query) {
  const lower = query.toLowerCase();
  for (const [key, value] of Object.entries(FRANCHISE_MAP)) {
    if (lower.includes(key)) return value;
  }
  return null;
}

async function fetchFranchiseResults(franchise) {
  const results = [];
  const seen = new Set();
  const opts = { headers: { 'Authorization': `Bearer ${API_KEY}`, 'Accept': 'application/json' } };

  const addItems = (items, mediaType) => {
    items.forEach(item => {
      if (!item?.id || seen.has(item.id)) return;
      seen.add(item.id);
      results.push({ ...item, media_type: mediaType });
    });
  };

  // 1. Try collection endpoints (most reliable)
  if (franchise.collections?.length) {
    await Promise.all(franchise.collections.map(async (id) => {
      try {
        const res = await fetch(`${BASE_URL}/collection/${id}?language=en-US`, opts);
        if (!res.ok) return;
        const data = await res.json();
        if (data.parts?.length) addItems(data.parts, 'movie');
      } catch (e) { /* skip */ }
    }));
  }

  // 2. Try search as fallback (very reliable)
  try {
    const searchRes = await fetch(
      `${BASE_URL}/search/movie?query=${encodeURIComponent(franchise.name)}&language=en-US&page=1`,
      opts
    );
    if (searchRes.ok) {
      const searchData = await searchRes.json();
      if (searchData.results?.length) addItems(searchData.results.slice(0, 20), 'movie');
    }
  } catch (e) { /* skip */ }

  // 3. Try discover for movies
  try {
    const params = new URLSearchParams({
      language: 'en-US', page: '1', sort_by: 'popularity.desc',
      include_adult: 'false'
    });
    if (franchise.companies?.length) params.append('with_companies', franchise.companies.join(','));
    if (franchise.keywords?.length) params.append('with_keywords', franchise.keywords.join(','));
    const discRes = await fetch(`${BASE_URL}/discover/movie?${params.toString()}`, opts);
    if (discRes.ok) {
      const discData = await discRes.json();
      if (discData.results?.length) addItems(discData.results, 'movie');
    }
  } catch (e) { /* skip */ }

  // 4. Try TV discover
  try {
    const tvParams = new URLSearchParams({
      language: 'en-US', page: '1', sort_by: 'popularity.desc',
      include_adult: 'false'
    });
    if (franchise.keywords?.length) tvParams.append('with_keywords', franchise.keywords.join(','));
    const tvRes = await fetch(`${BASE_URL}/discover/tv?${tvParams.toString()}`, opts);
    if (tvRes.ok) {
      const tvData = await tvRes.json();
      if (tvData.results?.length) addItems(tvData.results, 'tv');
    }
  } catch (e) { /* skip */ }

  return results;
}

/* Nav */
export function initNav() {
  initLiveGames();
  sportsTeamPage = initSportsTeams({ launch: openTeamPage, back: returnFromTeamPage });
  espn = initEspn({
    following: sportsTeamPage,
    navigate(team) {
      navigateToTab('espn');
      if (team) sportsTeamPage.open(team, { espn: true });
    },
    exit() {
      navigateToTab('home');
      document.querySelector('.watch-app-card[data-watch-app="espn"]')?.focus();
    }
  });
  initMovieDownloads();
  initShelfScrolling();
  document.getElementById('snapOpen').onclick = () => openPlayer(ENDGAME, 'movie', undefined, undefined, '', '', { snapEvent: true });
  window.addEventListener('opencloud:seasonal-change', loadSeasonalPicks);
  const seedButton = document.getElementById('recommendationSeed');
  const seedOptions = document.getElementById('recommendationOptions');
  const closeSeeds = (focus = false) => {
    seedOptions.hidden = true;
    seedButton.setAttribute('aria-expanded', 'false');
    if (focus) seedButton.focus();
  };
  seedButton.onclick = () => {
    if (!seedOptions.hidden) { closeSeeds(); return; }
    seedOptions.hidden = false;
    seedButton.setAttribute('aria-expanded', 'true');
    void nameRecommendationOptions();
    (seedOptions.querySelector('[aria-pressed="true"]') || seedOptions.querySelector('button'))?.focus();
  };
  seedOptions.addEventListener('click', event => {
    const choice = event.target.closest('[data-seed]');
    if (!choice) return;
    chosenSeed = choice.dataset.seed;
    closeSeeds(true);
    void loadRecommendations();
  });
  document.addEventListener('pointerdown', event => {
    if (!seedOptions.hidden && !seedOptions.contains(event.target) && !seedButton.contains(event.target)) closeSeeds();
  });
  seedOptions.addEventListener('keydown', event => {
    if (event.key === 'Escape') { closeSeeds(true); event.stopImmediatePropagation(); }
  });
  initHomeLayout(() => {
    const settings = document.getElementById('settingsModal');
    if (settings && !settings.classList.contains('hidden')) document.getElementById('settingsClose').click();
    if (currentTab !== 'home') navigateToTab('home');
  });
  initProviderBrowse({
    resumeTarget: async item => {
      const progress = getWatchProgress()[item.id];
      const saved = selectEpisodeCheckpoint(progress);
      if (!saved) return { season: 1, episode: 1 };
      const show = await fetchWithAuth(`${BASE_URL}/tv/${item.id}?language=en-US`).catch(() => null);
      return show ? resolveUpNextEpisode(show, progress) : saved;
    },
    navigate: navigateToTab,
    preview: (id, type, app) => openItemModal(id, type, app),
    play: (id, type, app, next) => openPlayer(id, type, next?.season, next?.episode, app),
    save: addToUserCollection,
    resume: loadCatalogContinueWatching,
    recommend: loadCatalogRecommendations
  });
  const header = document.querySelector('.main-header');
  const nav = header.querySelector('.main-nav');
  requestAnimationFrame(updateActiveNav);
  const navObserver = new ResizeObserver(updateActiveNav);
  navObserver.observe(nav);
  for (const button of nav.querySelectorAll('.nav-btn')) navObserver.observe(button);
  for (const link of document.querySelectorAll('#siteGithub')) {
    link.addEventListener('click', event => {
      if (!isTauri() && !isElectron()) return;
      event.preventDefault();
      void openExternal(link.href).catch(() => showToast('GitHub could not be opened', 'error'));
    });
  }
  window.addEventListener('opencloud:player-closed', () => {
    sessionCache = null;
    if (currentTab === 'home') {
      void loadContinueWatching();
      void loadTopTen();
      if (document.documentElement.dataset.holiday === 'newyear') void loadSeasonalPicks();
      void loadRecommendations();
    }
  });
  window.addEventListener('opencloud:progress-refreshed', () => {
    if (currentTab === 'home') void loadContinueWatching();
  });
  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.addEventListener('click', () => navigateToTab(btn.dataset.tab));
  });
  if (window.ENV?.APP_PLATFORM === 'web') initBooks(() => setAccountMenu(false, true), getSupabaseClient, getCurrentAuthUser);
  watchHistoryBtn?.addEventListener('click', () => {
    setAccountMenu(false, true);
    navigateToTab('history');
    document.getElementById('watchHistoryTitle')?.focus({ preventScroll: true });
  });
}

function updateActiveNav() {
  const nav = document.querySelector('.main-nav');
  const button = nav?.querySelector('.nav-btn.active');
  const width = button?.offsetWidth || 0;
  if (!nav) return;
  nav.style.setProperty('--active-nav-width', `${width}px`);
  if (width) nav.style.setProperty('--active-nav-x', `${button.offsetLeft}px`);
}

function navigateToTab(tab) {
  document.querySelectorAll('.nav-btn').forEach(button => {
    const current = button.dataset.tab === (tab === 'team' ? 'sports' : tab);
    button.classList.toggle('active', current);
    if (current) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  if (tab === 'history') watchHistoryBtn?.setAttribute('aria-current', 'page');
  else watchHistoryBtn?.removeAttribute('aria-current');
  setCurrentTab(tab);
  toggleView(tab);
  updateActiveNav();
  const target = document.querySelector('#mainContent > section:not(.hidden)');
  if (tab !== 'espn' && !document.body.classList.contains('device-fire-tv') &&
      target?.dataset.watchApp !== 'apple' && !target?.hasAttribute('data-launching') &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    target?.animate?.([{ opacity: 0.82, translate: '0 6px' }, { opacity: 1, translate: '0 0' }], { duration: 220, easing: 'ease-out' });
  }
  window.scrollTo(0, 0);
}

function openTeamPage(team) {
  if (currentTab !== 'team' || liveSearchOrigin) {
    const previous = currentTab === 'team' ? sportsTeamOrigin?.tab || 'sports' : currentTab;
    sportsTeamOrigin = { tab: previous, query: liveSearchOrigin ? searchInput.value.trim() : '',
      scope: searchScope, focus: document.activeElement, team: teamKey(team), scrollY: window.scrollY };
  }
  navigateToTab('team');
  sportsTeamPage.open(team);
}

function returnFromTeamPage() {
  if (currentTab === 'espn') return espn.backFromTeam();
  const origin = sportsTeamOrigin;
  sportsTeamOrigin = null;
  navigateToTab(origin?.tab || 'sports');
  if (origin?.query) {
    openSearch(false);
    searchInput.value = origin.query;
    updateLiveSearch(origin.query);
    restoredTeamFocus = origin.team;
    searchScope = origin.scope;
    updateSearchScopes(true);
    return;
  }
  requestAnimationFrame(() => {
    window.scrollTo(0, origin?.scrollY || 0);
    const target = origin?.focus?.isConnected ? origin.focus
      : [...document.getElementById('followedTeamCards').children].find(card => card.dataset.teamKey === origin?.team);
    (target || document.querySelector('.nav-btn[data-tab="sports"]'))?.focus({ preventScroll: true });
  });
}

function initShelfScrolling() {
  document.querySelectorAll('.category-row[id]').forEach(row => {
    row.tabIndex = 0;
    const heading = row.previousElementSibling?.querySelector('h3');
    if (!row.hasAttribute('aria-labelledby') && heading) {
      if (!heading.id) heading.id = `${row.id}Heading`;
      row.setAttribute('aria-labelledby', heading.id);
    }
    row.setAttribute('role', 'region');

    let drag = null;
    let suppressClick = false;
    row.addEventListener('pointerdown', event => {
      suppressClick = false;
      if (row.closest('.layout-editing') || event.pointerType !== 'mouse' || event.button !== 0 || row.scrollWidth <= row.clientWidth) return;
      drag = { id: event.pointerId, x: event.clientX, scrollLeft: row.scrollLeft, started: false };
    });
    row.addEventListener('pointermove', event => {
      if (!drag || drag.id !== event.pointerId) return;
      const dx = event.clientX - drag.x;
      if (!drag.started && Math.abs(dx) >= 6) {
        drag.started = true;
        suppressClick = true;
        row.setPointerCapture(event.pointerId);
        row.classList.add('is-dragging');
      }
      if (!drag.started) return;
      event.preventDefault();
      row.scrollLeft = drag.scrollLeft - dx;
    });
    const finishDrag = event => {
      if (drag?.id !== event.pointerId) return;
      drag = null;
      row.classList.remove('is-dragging');
    };
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      row.addEventListener(event, finishDrag);
    }
    row.addEventListener('pointerleave', event => { if (!drag?.started) finishDrag(event); });
    row.addEventListener('dragstart', event => { if (drag) event.preventDefault(); });
    row.addEventListener('click', event => {
      if (!suppressClick || !event.detail) return;
      suppressClick = false;
      event.preventDefault();
      event.stopPropagation();
    }, true);
    row.addEventListener('keydown', event => {
      if (event.target !== row || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      row.scrollBy({ left: (event.key === 'ArrowLeft' ? -1 : 1) * row.clientWidth * 0.75,
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    });
  });
}

function toggleView(tab) {
  _searchGeneration++;
  setDisclosure(filtersToggle, filtersDropdown, false, { activeClass: 'active' });
  closeSearch();
  homeView?.classList.toggle('hidden', tab !== 'home');
  collectionView?.classList.toggle('hidden', tab !== 'collection');
  historyView?.classList.toggle('hidden', tab !== 'history');
  const espnActive = tab === 'espn';
  const teamActive = tab === 'team' || (espnActive && espn.page === 'team');
  document.body.classList.toggle('espn-active', espnActive);
  espnView?.classList.toggle('hidden', !espnActive);
  if (!espnActive) espn?.close();
  sportsView?.classList.toggle('hidden', tab !== 'sports' && !(espnActive && espn.page === 'sports'));
  sportsTeamView?.classList.toggle('hidden', !teamActive);
  if (!teamActive) sportsTeamPage?.close();
  providerView?.classList.toggle('hidden', tab !== 'provider');
  searchView?.classList.add('hidden');
  document.getElementById('collectionsView')?.classList.add('hidden');
  if (tab === 'collection') {
    renderUserCollection();
    void renderMovieDownloads();
  }
  if (tab === 'history') renderUserHistory();
  if (tab === 'home') {
    void loadTopTen();
    loadRecommendations();
    loadContinueWatching();
  }
}

/* Search */
const searchableViews = () => [
  homeView, collectionView, historyView, sportsView, sportsTeamView, providerView, espnView,
  document.getElementById('collectionsView'), searchView
].filter(Boolean);

function cancelSearchQuery() {
  _searchGeneration++;
  restoredTeamFocus = null;
  clearTimeout(window._searchTimeout);
}

function restoreSearchOrigin() {
  const origin = liveSearchOrigin;
  liveSearchOrigin = null;
  if (!origin) return;
  searchableViews().forEach(view => view.classList.toggle('hidden', !origin.visible.includes(view)));
  searchView.classList.remove('live-search-view');
  searchGrid?.setAttribute('aria-busy', 'false');
  setDisclosure(filtersToggle, filtersDropdown, false, { activeClass: 'active' });
  if (origin.gallery) {
    const { results, query, heading, games } = origin.gallery;
    _searchGalleryGames = games;
    setSearchGalleryResults(results);
    setSearchGalleryQuery(query);
    renderSearchGallery(results, query, query ? null : heading);
  }
  requestAnimationFrame(() => window.scrollTo(0, origin.scrollY));
}

let searchMotion;
function animateSearch(open) {
  searchMotion?.cancel();
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !searchPopover.animate) {
    searchPopover.classList.toggle('hidden', !open);
    return;
  }
  const frames = [{ opacity: 0, transform: 'translate(-50%, -0.35rem) scale(.98)' },
    { opacity: 1, transform: 'translateX(-50%) scale(1)' }];
  const motion = searchPopover.animate(open ? frames : frames.reverse(),
    { duration: open ? 200 : 150, easing: 'ease-out', fill: 'forwards' });
  searchMotion = motion;
  motion.onfinish = () => {
    if (searchMotion !== motion) return;
    searchPopover.classList.toggle('hidden', !open);
    searchMotion = null;
    motion.cancel();
  };
}

function closeSearch(restoreFocus = false) {
  if (!searchPopover || searchToggle.getAttribute('aria-expanded') !== 'true') return;
  cancelSearchQuery();
  searchInput.value = '';
  clearSearchBtn?.classList.add('hidden');
  animateSearch(false);
  searchPopover.inert = true;
  searchToggle.setAttribute('aria-expanded', 'false');
  searchToggle.closest('.main-header')?.classList.remove('search-open');
  if (restoreFocus) {
    restoreSearchOrigin();
    searchToggle.focus({ preventScroll: true });
  } else {
    liveSearchOrigin = null;
    searchView?.classList.remove('live-search-view');
    renderPeople([]);
    renderTeamResults([]);
    searchGrid?.classList.remove('hidden');
  }
  searchGrid?.setAttribute('aria-busy', 'false');
}

function openSearch(focusInput = true) {
  setAccountMenu(false);
  searchPopover.classList.remove('hidden');
  searchPopover.inert = false;
  animateSearch(true);
  searchToggle.closest('.main-header')?.classList.add('search-open');
  searchToggle.setAttribute('aria-expanded', 'true');
  (focusInput ? searchInput : searchToggle).focus();
}

function updateLiveSearch(query) {
  cancelSearchQuery();
  clearSearchBtn?.classList.toggle('hidden', !query);
  if (!query) {
    renderPeople([]);
    renderTeamResults([]);
    searchGrid?.classList.remove('hidden');
    restoreSearchOrigin();
    return;
  }

  if (!liveSearchOrigin) {
    searchScope = 'all';
    const visible = searchableViews().filter(view => !view.classList.contains('hidden'));
    liveSearchOrigin = {
      visible, scrollY: window.scrollY,
      gallery: visible.includes(searchView) ? { results: searchGalleryResults, query: searchGalleryQuery,
        heading: searchQueryTitle.textContent, games: _searchGalleryGames } : null
    };
    searchableViews().forEach(view => view.classList.toggle('hidden', view !== searchView));
    searchView.classList.add('live-search-view');
    window.scrollTo(0, 0);
  }

  _searchGalleryGames = [];
  renderPeople([]);
  renderTeamResults([]);
  searchGrid.classList.remove('hidden');
  setSearchGalleryResults([]);
  setSearchGalleryQuery(query);
  gameSearchSection?.classList.add('hidden');
  titleSearchHeading?.classList.add('hidden');
  livePeople = [];
  liveTeams = [];
  updateSearchWash(null);
  updateSearchScopes(true);
  searchScopeEmpty.hidden = true;
  searchFiltersWrap?.classList.add('hidden');
  setDisclosure(filtersToggle, filtersDropdown, false, { activeClass: 'active' });
  searchResultCount.textContent = 'Searching…';
  searchGrid.setAttribute('aria-busy', 'true');
  searchGrid.innerHTML = '<div class="live-search-skeleton" aria-hidden="true"><span></span><span></span><span></span><span></span><span></span><span></span></div>';
  const generation = _searchGeneration;
  window._searchTimeout = setTimeout(() => searchTMDBGallery(query, generation), 130);
}

export function initSearch() {
  if (!searchInput || !searchToggle || !searchPopover) return;
  searchScopes.addEventListener('click', event => {
    const scope = event.target.closest('[data-search-scope]')?.dataset.searchScope;
    if (!scope) return;
    searchScope = scope;
    updateSearchScopes(searchGrid.getAttribute('aria-busy') === 'true');
  });

  searchToggle.addEventListener('click', () => {
    if (searchToggle.getAttribute('aria-expanded') === 'true') {
      closeSearch(true);
      return;
    }
    openSearch();
  });
  document.getElementById('closeSearch')?.addEventListener('click', () => closeSearch(true));
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || searchPopover.inert || searchPopover.classList.contains('hidden') ||
        document.querySelector('.modal:not(.hidden), .player-overlay:not(.hidden), dialog[open]')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    closeSearch(true);
  }, true);

  searchInput.addEventListener('input', event => {
    if (!event.isComposing) updateLiveSearch(searchInput.value.trim());
  });
  searchInput.addEventListener('compositionend', () => updateLiveSearch(searchInput.value.trim()));
  searchInput.addEventListener('keydown', event => {
    if (!['Enter', 'ArrowDown'].includes(event.key) || event.isComposing || !liveSearchOrigin) return;
    event.preventDefault();
    const first = [...searchView.querySelectorAll('.grid-item, .person-card, .game-search-card, .oc-team-card')]
      .find(item => item.getClientRects().length);
    (first || searchQueryTitle)?.focus({ preventScroll: true });
    first?.scrollIntoView({ block: 'nearest' });
  });
  clearSearchBtn?.addEventListener('click', () => {
    searchInput.value = '';
    updateLiveSearch('');
    searchInput.focus();
  });

  searchBackBtn?.addEventListener('click', () => {
    if (liveSearchOrigin) {
      closeSearch(true);
      return;
    }
    searchView?.classList.add('hidden');
    if (_previousView === 'collections') {
      document.getElementById('collectionsView')?.classList.remove('hidden');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      navigateToTab(currentTab);
      requestAnimationFrame(() => window.scrollTo(0, _homeScrollY));
    }
  });

  // Collections view back button
  const collectionsBackBtn = document.getElementById('collectionsBackBtn');
  collectionsBackBtn?.addEventListener('click', () => {
    document.getElementById('collectionsView')?.classList.add('hidden');
    homeView?.classList.remove('hidden');
    const homeBtn = document.querySelector('.nav-btn[data-tab="home"]');
    if (homeBtn) homeBtn.click();
    // Restore home scroll position
    requestAnimationFrame(() => {
      window.scrollTo(0, _homeScrollY);
    });
  });

  historySort?.addEventListener('change', renderUserHistory);

  const setFiltersOpen = open => setDisclosure(filtersToggle, filtersDropdown, open, { activeClass: 'active' });
  filtersToggle?.addEventListener('click', () => setFiltersOpen(filtersToggle.getAttribute('aria-expanded') !== 'true'));
  document.addEventListener('click', (e) => {
    if (!searchFiltersWrap?.contains(e.target)) setFiltersOpen(false);
  });
  searchFiltersWrap?.addEventListener('focusout', (e) => {
    if (e.relatedTarget && !searchFiltersWrap.contains(e.relatedTarget)) setFiltersOpen(false);
  });

  // Search gallery filter listeners
  ['searchFilterType', 'searchFilterRating', 'searchFilterSort'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', () => {
      if (searchGalleryResults.length > 0) renderSearchGallery(searchGalleryResults, searchGalleryQuery);
    });
  });
}

async function searchCatalog(route, query) {
  const collectionId = route === 'movie' ? searchCollectionId(query) : null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const [data, franchise] = await Promise.all([
      fetchWithAuth(`${BASE_URL}/search/${route}?query=${encodeURIComponent(query)}&page=1`,
        { signal: controller.signal }),
      collectionId ? fetchWithAuth(`${BASE_URL}/collection/${collectionId}?language=en-US`,
        { signal: controller.signal }).catch(() => null) : null
    ]);
    return mergeSearchTitles(Array.isArray(franchise?.parts) ? franchise.parts : [],
      Array.isArray(data?.results) ? data.results : []);
  } finally {
    clearTimeout(timer);
  }
}

function streamSearch(query, isCurrent, update) {
  const parts = new Map();
  const genre = searchGenre(query);
  const sources = genre ? ['movie', 'tv'].flatMap(type => {
    const filters = genreDiscoverParams(genre, type);
    if (!filters) return [];
    const params = new URLSearchParams({ ...filters, include_adult: 'false', sort_by: 'popularity.desc' });
    return [[type, fetchWithAuth(`${BASE_URL}/discover/${type}?${params}`,
      { signal: AbortSignal.timeout?.(8000) }).then(data => data.results || [])]];
  }) : [
    ['movie', searchCatalog('movie', query)],
    ['tv', searchCatalog('tv', titanDubQuery(query) ? 'Attack on Titan' : query)],
    ['person', searchCatalog('person', query)],
    ['teams', searchSportsTeams(query)],
    ['games', searchLiveGames(query, { isCurrent, onUpdate: items => report('games', items, false, false) })]
  ];

  function report(key, items, failed = false, complete = true) {
    if (!isCurrent()) return;
    parts.set(key, { items, failed, complete });
    const titles = ['movie', 'tv'].flatMap(type =>
      (parts.get(type)?.items || []).map(item => ({ ...item, media_type: type })));
    update({
      titles,
      games: parts.get('games')?.items || [],
      people: parts.get('person')?.items || [],
      teams: parts.get('teams')?.items || [],
      pending: [...parts.values()].filter(part => part.complete).length < sources.length,
      failed: [...parts.values()].some(part => part.failed),
      changed: key
    });
  }

  for (const [key, promise] of sources) {
    promise.then(items => report(key, items), () => report(key, [], true));
  }
}

function gameSearchTiming(match) {
  if (match.live) return match.statusLabel || 'Live';
  if (!Number.isFinite(match.startTime) || match.status === 13) return 'Time TBC';
  const start = new Date(match.startTime);
  const date = start.toLocaleDateString([], { month: 'short', day: 'numeric' });
  if (match.phase === 'results') return `${match.statusLabel || 'Final'} · ${date}`;
  const today = new Date();
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  const day = start.toDateString() === today.toDateString() ? 'Today'
    : start.toDateString() === tomorrow.toDateString() ? 'Tomorrow' : date;
  return `${day} · ${start.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

function updateSearchWash(item) {
  const candidate = item?.backdrop_path || item?.poster_path || '';
  const path = /^\/[\w-]+\.(?:jpg|png|webp)$/i.test(candidate) ? candidate : '';
  if (path === searchTintPath) return;
  searchTintPath = path;
  searchView.style.setProperty('--search-art', path ? `url("${IMG_BASE}w780${path}")` : 'none');
  if (!path) {
    searchView.style.removeProperty('--hero-art-color');
    searchView.style.removeProperty('--hero-secondary-color');
    return;
  }
  void backdropTint(path).then(colors => {
    if (searchTintPath !== path) return;
    searchView.style.setProperty('--hero-art-color', colors?.left || colors?.right || '');
    searchView.style.setProperty('--hero-secondary-color', colors?.right || colors?.left || '');
  });
}

function updateSearchScopes(pending = false) {
  const live = searchView.classList.contains('live-search-view');
  searchScopes.hidden = !live;
  searchScopeEmpty.hidden = true;
  if (!live) {
    delete searchView.dataset.scope;
    return;
  }
  searchView.dataset.scope = searchScope;
  const counts = {
    movie: searchGalleryResults.filter(item => item.media_type === 'movie').length,
    tv: searchGalleryResults.filter(item => item.media_type === 'tv').length,
    games: _searchGalleryGames.length,
    people: livePeople.length,
    teams: liveTeams.length
  };
  for (const button of searchScopes.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.searchScope === searchScope));
  }
  searchScopeEmpty.hidden = pending || searchScope === 'all' || counts[searchScope] > 0;
}

function searchTMDBGallery(query, generation) {
  streamSearch(query, () => generation === _searchGeneration, ({ titles, games, people, teams, pending, failed, changed }) => {
    if (pending && !titles.length && !games.length && !people.length && !teams.length) return;
    const existingTitles = searchGalleryResults.length;
    const peopleChanged = livePeople !== people && (changed === 'person' || !livePeople.length);
    livePeople = people;
    if (peopleChanged) renderPeople(people);
    liveTeams = teams;
    if (changed === 'teams') renderTeamResults(teams);
    searchGrid.setAttribute('aria-busy', String(pending));
    _searchGalleryGames = games;
    if (['games', 'person', 'teams'].includes(changed) && existingTitles && titles.length === existingTitles) {
      if (changed === 'games') renderGameSearchGallery(games);
    } else {
      setSearchGalleryResults(titles);
      setSearchGalleryQuery(query);
      renderSearchGallery(titles, query);
    }
    const total = titles.length + games.length + people.length + teams.length;
    searchResultCount.textContent = `${total} result${total === 1 ? '' : 's'}`;
    searchGrid.classList.toggle('hidden', !titles.length && (people.length > 0 || games.length > 0 || teams.length > 0));
    if (failed && !pending && !total) {
      searchGrid.innerHTML = '<div class="search-loading" role="status">Some search sources are unavailable. Try again.</div>';
    }
    updateSearchScopes(pending);
  });
}

function renderTeamResults(teams) {
  const section = document.getElementById('teamSearchResults');
  section.hidden = !teams.length;
  const cards = teams.map(team => sportsTeamCard(team, openTeamPage));
  section.querySelector('.oc-team-card-grid').replaceChildren(...cards);
  if (restoredTeamFocus) {
    const card = cards.find(item => item.dataset.teamKey === restoredTeamFocus) || cards[0];
    card?.focus({ preventScroll: true });
    card?.scrollIntoView({ block: 'nearest' });
    restoredTeamFocus = null;
  }
}

function renderPeople(people) {
  const section = document.getElementById('peopleResults');
  section.hidden = !people.length;
  section.querySelector('.category-row').replaceChildren(...people.slice(0, 20).map(person => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'person-card';
    if (person.profile_path) {
      const portrait = document.createElement('img');
      portrait.src = IMG_BASE + 'w185' + person.profile_path;
      portrait.alt = '';
      portrait.loading = 'lazy';
      button.append(portrait);
    }
    const name = document.createElement('span');
    name.textContent = person.name;
    button.append(name);
    button.onclick = () => void openPerson(person.id);
    return button;
  }));
}

let personRun = 0;
async function openPerson(id) {
  const run = ++personRun;
  const dialog = document.getElementById('personDialog');
  const body = document.getElementById('personDetails');
  body.textContent = 'Loading profile…';
  if (!dialog.open) dialog.showModal();
  try {
    const person = await fetchWithAuth(`${BASE_URL}/person/${id}?language=en-US&append_to_response=combined_credits`);
    if (!dialog.open || run !== personRun) return;
    const heading = document.createElement('h2');
    heading.textContent = person.name;
    const lead = document.createElement('div');
    lead.className = 'person-profile-heading';
    if (/^\/[\w-]+\.(?:jpe?g|png|webp)$/i.test(person.profile_path || '')) {
      const portrait = document.createElement('img');
      portrait.src = IMG_BASE + 'w185' + person.profile_path;
      portrait.alt = '';
      lead.append(portrait);
    }
    lead.append(heading);
    const bio = document.createElement('p');
    bio.textContent = [person.known_for_department, person.biography].filter(Boolean).join('\n\n');
    const credits = document.createElement('div');
    credits.className = 'person-credits';
    const unique = new Map((person.combined_credits?.cast || []).filter(item => ['movie', 'tv'].includes(item.media_type))
      .sort((a, b) => (b.popularity || 0) - (a.popularity || 0)).map(item => [`${item.media_type}:${item.id}`, item]));
    for (const item of [...unique.values()].slice(0, 40)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn-secondary';
      button.textContent = item.title || item.name;
      button.onclick = () => { dialog.close(); void openItemModal(item.id, item.media_type); };
      credits.append(button);
    }
    body.replaceChildren(lead, bio, credits);
  } catch {
    if (run === personRun) body.textContent = 'This profile could not load.';
  }
}

function renderGameSearchGallery(games) {
  if (!gameSearchSection || !gameSearchGrid) return;
  gameSearchSection.classList.toggle('hidden', !games.length);
  if (gameSearchCount) gameSearchCount.textContent = `${games.length} match${games.length === 1 ? '' : 'es'}`;
  const focused = gameSearchGrid.contains(document.activeElement) ? document.activeElement.dataset.matchId : null;
  gameSearchGrid.innerHTML = games.map(match => {
    const score = (match.live || match.phase === 'results') && (match.homeScore != null || match.awayScore != null)
      ? `<span class="game-search-score">${match.homeScore ?? '–'} : ${match.awayScore ?? '–'}</span>` : '';
    return `<button type="button" class="game-search-card" data-match-id="${escapeAttribute(match.id)}">
      <span class="game-search-status ${match.live ? 'is-live' : ''}">${match.live ? 'Live' : escapeHtml(gameSearchTiming(match))}</span>
      <span class="game-search-competition">${escapeHtml(match.competition)}</span>
      <span class="game-search-team">${match.homeLogo ? `<img src="${escapeAttribute(match.homeLogo)}" alt="" loading="lazy">` : ''}<strong>${escapeHtml(match.home)}</strong></span>
      <span class="game-search-team">${match.awayLogo ? `<img src="${escapeAttribute(match.awayLogo)}" alt="" loading="lazy">` : ''}<strong>${escapeHtml(match.away)}</strong></span>
      <span class="game-search-card-footer">${score}<span>${escapeHtml(sportsViewingLabel(match) ||
        (match.phase === 'results' ? 'View result' : 'View match'))}</span></span>
    </button>`;
  }).join('');
  gameSearchGrid.querySelectorAll('.game-search-card').forEach(card => card.addEventListener('click', () => {
    const match = games.find(item => item.id === card.dataset.matchId);
    if (match) openLiveGame(match, { trigger: card });
  }));
  if (focused) [...gameSearchGrid.children].find(card => card.dataset.matchId === focused)?.focus({ preventScroll: true });
}

function getSearchFilters() {
  return {
    type: document.getElementById('searchFilterType')?.value || 'all',
    rating: document.getElementById('searchFilterRating')?.value || 'all',
    sort: document.getElementById('searchFilterSort')?.value || 'popularity'
  };
}

function applySearchFilters(results, query = searchGalleryQuery) {
  const filters = getSearchFilters();
  let filtered = [...results];

  if (filters.type !== 'all') {
    filtered = filtered.filter(item => item.media_type === filters.type);
  }
  if (filters.rating !== 'all') {
    const min = parseFloat(filters.rating);
    filtered = filtered.filter(item => {
      const r = item.omdbRating || item.vote_average || 0;
      return r >= min;
    });
  }

  switch (filters.sort) {
    case 'rating-desc': filtered.sort((a, b) => (b.omdbRating || b.vote_average || 0) - (a.omdbRating || a.vote_average || 0)); break;
    case 'rating-asc': filtered.sort((a, b) => (a.omdbRating || a.vote_average || 0) - (b.omdbRating || b.vote_average || 0)); break;
    case 'year-desc': filtered.sort((a, b) => ((b.release_date || b.first_air_date || '').localeCompare(a.release_date || a.first_air_date || ''))); break;
    case 'year-asc': filtered.sort((a, b) => ((a.release_date || a.first_air_date || '').localeCompare(b.release_date || b.first_air_date || ''))); break;
    default: {
      const term = String(query || '').toLocaleLowerCase();
      const isExactTitle = item => Boolean(term && (item.title || item.name || '').toLocaleLowerCase() === term);
      filtered.sort((a, b) => Number(isExactTitle(b)) - Number(isExactTitle(a)) ||
        (b.popularity || 0) - (a.popularity || 0));
      break;
    }
  }

  return filtered;
}

/* Genre Gallery */
export async function showGenreGallery(genreId, genreName) {
  _searchGeneration++; _searchGalleryGames = [];
  gameSearchSection?.classList.add('hidden'); titleSearchHeading?.classList.add('hidden');
  _previousView = 'home';
  _homeScrollY = window.scrollY;
  homeView?.classList.add('hidden');
  collectionView?.classList.add('hidden');
  historyView?.classList.add('hidden');
  sportsView?.classList.add('hidden');
  document.getElementById('collectionsView')?.classList.add('hidden');
  searchView?.classList.remove('hidden');
  window.scrollTo({ top: 0, behavior: 'smooth' });

  if (!searchGrid) return;
  searchGrid.innerHTML = '<div class="search-loading"><i class="fas fa-spinner"></i> Loading...</div>';
  if (searchQueryTitle) searchQueryTitle.textContent = genreName || 'Genre Results';
  if (searchResultCount) searchResultCount.textContent = '';

  try {
    const [movieRes, tvRes] = await Promise.all([
      fetch(`${BASE_URL}/discover/movie?with_genres=${genreId}&language=en-US&page=1&sort_by=popularity.desc`, {
        headers: { 'Authorization': `Bearer ${API_KEY}`, 'Accept': 'application/json' }
      }),
      fetch(`${BASE_URL}/discover/tv?with_genres=${genreId}&language=en-US&page=1&sort_by=popularity.desc`, {
        headers: { 'Authorization': `Bearer ${API_KEY}`, 'Accept': 'application/json' }
      })
    ]);
    const movies = await movieRes.json();
    const tvShows = await tvRes.json();
    const results = [
      ...movies.results.map(item => ({ ...item, media_type: 'movie' })),
      ...tvShows.results.map(item => ({ ...item, media_type: 'tv' }))
    ].sort((a, b) => (b.popularity || 0) - (a.popularity || 0));

    const omdbRatings = await getOMDBRatingsBatch(results);
    results.forEach(item => { if (omdbRatings[item.id]) item.omdbRating = omdbRatings[item.id]; });

    setSearchGalleryResults(results);
    setSearchGalleryQuery('');
    renderSearchGallery(results, '', `${genreName} Movies & TV Shows`);
  } catch (error) {
    searchGrid.innerHTML = '<div class="search-loading">Failed to load genre results.</div>';
  }
}

/* Collection Gallery */
export async function showCollectionGallery(collectionId, collectionName) {
  _searchGeneration++; _searchGalleryGames = [];
  gameSearchSection?.classList.add('hidden'); titleSearchHeading?.classList.add('hidden');
  const fromCollections = !document.getElementById('collectionsView')?.classList.contains('hidden');
  _previousView = fromCollections ? 'collections' : 'home';
  if (!fromCollections) _homeScrollY = window.scrollY;
  homeView?.classList.add('hidden');
  collectionView?.classList.add('hidden');
  historyView?.classList.add('hidden');
  sportsView?.classList.add('hidden');
  document.getElementById('collectionsView')?.classList.add('hidden');
  searchView?.classList.remove('hidden');
  window.scrollTo({ top: 0, behavior: 'smooth' });

  if (!searchGrid) return;
  searchGrid.innerHTML = '<div class="search-loading"><i class="fas fa-spinner"></i> Loading...</div>';
  if (searchQueryTitle) searchQueryTitle.textContent = collectionName || 'Collection';
  if (searchResultCount) searchResultCount.textContent = '';

  const seen = new Set();
  const results = [];
  const opts = { headers: { 'Authorization': `Bearer ${API_KEY}`, 'Accept': 'application/json' } };

  // 1. Try collection endpoint
  try {
    const data = await fetchWithAuth(`${BASE_URL}/collection/${collectionId}?language=en-US`);
    if (data.parts?.length) {
      data.parts.forEach(item => {
        if (!item.poster_path || seen.has(item.id)) return;
        seen.add(item.id);
        results.push({ ...item, media_type: 'movie' });
      });
    }
  } catch (e) { /* skip */ }

  // 2. Always search by collection name to find more movies
  if (collectionName) {
    try {
      const searchRes = await fetch(`${BASE_URL}/search/movie?query=${encodeURIComponent(collectionName)}&language=en-US&page=1`, opts);
      if (searchRes.ok) {
        const searchData = await searchRes.json();
        if (searchData.results?.length) {
          searchData.results.forEach(item => {
            if (!item.poster_path || seen.has(item.id)) return;
            seen.add(item.id);
            results.push({ ...item, media_type: 'movie' });
          });
        }
      }
    } catch (e) { /* skip */ }
  }

  // 3. Always try franchise discover to get ALL franchise movies (merges with collection)
  if (collectionName) {
    const franchise = getMatchedFranchise(collectionName);
    if (franchise) {
      const franchiseResults = await fetchFranchiseResults(franchise);
      franchiseResults.forEach(item => {
        if (!item.poster_path || seen.has(item.id)) return;
        seen.add(item.id);
        results.push(item);
      });
    }
  }

  // Sort by release date
  results.sort((a, b) => {
    const aDate = a.release_date || a.first_air_date || '';
    const bDate = b.release_date || b.first_air_date || '';
    return aDate.localeCompare(bDate);
  });

  if (results.length === 0) {
    searchGrid.innerHTML = '<div class="search-loading">No movies found in this collection.</div>';
    return;
  }

  const omdbRatings = await getOMDBRatingsBatch(results);
  results.forEach(item => { if (omdbRatings[item.id]) item.omdbRating = omdbRatings[item.id]; });

  setSearchGalleryResults(results);
  setSearchGalleryQuery('');
  renderSearchGallery(results, '', collectionName);
}

/* Popular Collections on Home — verified TMDB collection IDs */
const POPULAR_COLLECTIONS = [
  { id: 1241, name: 'Harry Potter' },
  { id: 10, name: 'Star Wars' },
  { id: 86311, name: 'Marvel: The Infinity Saga' },
  { id: 119, name: 'The Lord of the Rings' },
  { id: 121938, name: 'The Hobbit' },
  { id: 130, name: 'Fast & Furious' },
  { id: 645, name: 'James Bond' },
  { id: 328, name: 'Jurassic Park' },
  { id: 528, name: 'Terminator' },
  { id: 120794, name: 'Batman' },
  { id: 84, name: 'Indiana Jones' },
  { id: 2344, name: 'The Matrix' },
  { id: 295, name: 'Pirates of the Caribbean' },
  { id: 404609, name: 'John Wick' },
  { id: 531, name: 'Rocky' },
  { id: 8091, name: 'Alien' },
  { id: 166, name: 'Predator' },
  { id: 5289, name: 'Mad Max' },
  { id: 1579, name: 'Die Hard' },
  { id: 86082, name: 'Men in Black' },
  { id: 2980, name: 'Ghostbusters' },
  { id: 264, name: 'Back to the Future' },
  { id: 3535, name: 'The Mummy' },
  { id: 131635, name: 'The Hunger Games' },
  { id: 33566, name: 'Twilight' },
  { id: 283597, name: 'Divergent' },
  { id: 227544, name: 'The Maze Runner' },
  { id: 435259, name: 'Fantastic Beasts' },
  { id: 748, name: 'X-Men' },
  { id: 726871, name: 'Dune' },
  { id: 264, name: 'Back to the Future' },
  { id: 14890, name: 'Transformers' },
  { id: 87361, name: 'Mission: Impossible' },
  { id: 1241, name: 'Harry Potter' },
  { id: 10, name: 'Star Wars' },
];

/* All Collections for See All view */
const ALL_COLLECTIONS = [
  ...POPULAR_COLLECTIONS,
  { id: 553717, name: 'Creed' },
  { id: 168, name: 'Planet of the Apes' },
  { id: 2604, name: 'Scream' },
  { id: 2607, name: 'Friday the 13th' },
  { id: 8580, name: 'A Nightmare on Elm Street' },
  { id: 10451, name: 'Child\'s Play' },
  { id: 91361, name: 'Halloween' },
  { id: 402322, name: 'The Conjuring Universe' },
  { id: 259187, name: 'Annabelle' },
  { id: 230932, name: 'Kick-Ass' },
  { id: 391860, name: 'Kingsman' },
  { id: 430863, name: 'Now You See Me' },
  { id: 128, name: 'Ocean\'s' },
  { id: 86119, name: 'The Hangover' },
  { id: 151687, name: 'The Transporter' },
  { id: 5039, name: 'Rambo' },
  { id: 126125, name: 'The Expendables' },
  { id: 332402, name: 'Taken' },
  { id: 372983, name: 'The Mechanic' },
  { id: 111583, name: 'Crank' },
  { id: 222938, name: 'Anchorman' },
  { id: 250616, name: 'Zoolander' },
  { id: 252374, name: 'Step Brothers' },
  { id: 146130, name: 'Wedding Crashers' },
  { id: 139370, name: 'Old School' },
  { id: 306809, name: 'Ted' },
  { id: 352854, name: 'Neighbors' },
  { id: 392562, name: '21 Jump Street' },
  { id: 630322, name: 'The Equalizer' },
  { id: 172699, name: 'RED' },
  { id: 392583, name: 'Olympus Has Fallen' },
  { id: 848, name: 'The Naked Gun' },
  { id: 221147, name: 'Pitch Perfect' },
  { id: 386770, name: 'Ride Along' },
  { id: 306810, name: 'Get Hard' },
  { id: 306812, name: 'Horrible Bosses' },
  { id: 306813, name: 'Bridesmaids' },
  { id: 504359, name: 'Central Intelligence' },
  { id: 392861, name: 'We\'re the Millers' },
  { id: 392862, name: 'Identity Thief' },
  { id: 392863, name: 'The Heat' },
  { id: 392864, name: 'Spy' },
  { id: 392865, name: 'Girls Trip' },
  { id: 392866, name: 'Night School' },
  { id: 378386, name: 'Think Like a Man' },
  { id: 306811, name: 'About Last Night' },
  { id: 238155, name: 'The Best Man' },
  { id: 159440, name: 'Barbershop' },
  { id: 120658, name: 'Ride Along' },
  { id: 96601, name: 'Evil Dead' },
  { id: 65633, name: 'Saw' },
  { id: 231617, name: 'The Texas Chainsaw Massacre' },
  { id: 142638, name: 'The Hills Have Eyes' },
  { id: 158097, name: 'The Grudge' },
  { id: 102322, name: 'The Ring' },
  { id: 223247, name: 'Paranormal Activity' },
  { id: 855094, name: 'Joker' },
  { id: 2746, name: 'The Crow' },
  { id: 3167, name: 'RoboCop' },
  { id: 5282, name: 'Total Recall' },
  { id: 136835, name: 'Starship Troopers' },
  { id: 3945, name: 'Stargate' },
  { id: 173311, name: 'Independence Day' },
  { id: 230, name: 'Spaceballs' },
  { id: 15121, name: 'Super Troopers' },
  { id: 302322, name: 'Hot Shots!' },
  { id: 118990, name: 'Austin Powers' },
  { id: 5350, name: 'Wayne\'s World' },
  { id: 91766, name: 'Bill & Ted' },
  { id: 531242, name: 'The Lego Movie' },
  { id: 173710, name: 'Planet of the Apes (Reboot)' },
  { id: 535313, name: 'MonsterVerse' },
  { id: 422837, name: 'Blade Runner' },
  { id: 529892, name: 'DC Extended Universe' },
  { id: 531241, name: 'Spider-Man (MCU)' },
  { id: 531241, name: 'Spider-Man' },
];

/* Full Franchises for See All view (uses discover, not collections) */
const FULL_FRANCHISES = [
  { key: 'marvel', name: 'Marvel Cinematic Universe', gradient: 'linear-gradient(135deg, #8B0000 0%, #DC143C 50%, #FF4500 100%)' },
  { key: 'star wars', name: 'Star Wars Saga', gradient: 'linear-gradient(135deg, #0B1426 0%, #1a3a5c 50%, #4a90c2 100%)' },
  { key: 'dc', name: 'DC Universe', gradient: 'linear-gradient(135deg, #0f0c29 0%, #302b63 50%, #24243e 100%)' },
  { key: 'harry potter', name: 'Wizarding World', gradient: 'linear-gradient(135deg, #1a0a00 0%, #4a2511 50%, #8B6914 100%)' },
  { key: 'lord of the rings', name: 'Middle-earth', gradient: 'linear-gradient(135deg, #0f2027 0%, #203a43 50%, #2c5364 100%)' },
  { key: 'fast and furious', name: 'Fast & Furious', gradient: 'linear-gradient(135deg, #1a1a2e 0%, #16213e 50%, #e94560 100%)' },
  { key: 'james bond', name: 'James Bond', gradient: 'linear-gradient(135deg, #000000 0%, #1a1a1a 50%, #4a4a4a 100%)' },
  { key: 'jurassic park', name: 'Jurassic World', gradient: 'linear-gradient(135deg, #0a2f0a 0%, #1a5c1a 50%, #2e8b57 100%)' },
  { key: 'mission impossible', name: 'Mission: Impossible', gradient: 'linear-gradient(135deg, #1a0a1a 0%, #4a1a4a 50%, #8B008B 100%)' },
  { key: 'transformers', name: 'Transformers', gradient: 'linear-gradient(135deg, #1a1a00 0%, #4a4a1a 50%, #8B8B00 100%)' },
  { key: 'terminator', name: 'Terminator', gradient: 'linear-gradient(135deg, #1a0000 0%, #4a0a0a 50%, #8B0000 100%)' },
  { key: 'batman', name: 'Batman', gradient: 'linear-gradient(135deg, #050505 0%, #1a1a1a 50%, #333333 100%)' },
  { key: 'spider-man', name: 'Spider-Man', gradient: 'linear-gradient(135deg, #1a0000 0%, #4a0000 50%, #8B0000 100%)' },
  { key: 'x-men', name: 'X-Men', gradient: 'linear-gradient(135deg, #0a0a2e 0%, #1a1a5e 50%, #4a4a8B 100%)' },
  { key: 'avengers', name: 'The Avengers', gradient: 'linear-gradient(135deg, #2e0000 0%, #5c0000 50%, #8B0000 100%)' },
  { key: 'indiana jones', name: 'Indiana Jones', gradient: 'linear-gradient(135deg, #3d2b1f 0%, #6b4423 50%, #8B6914 100%)' },
  { key: 'matrix', name: 'The Matrix', gradient: 'linear-gradient(135deg, #000000 0%, #003300 50%, #00cc00 100%)' },
  { key: 'pirates of the caribbean', name: 'Pirates of the Caribbean', gradient: 'linear-gradient(135deg, #0a1a2e 0%, #1a3a5c 50%, #2e5c8B 100%)' },
  { key: 'john wick', name: 'John Wick', gradient: 'linear-gradient(135deg, #1a0a00 0%, #3d2b1f 50%, #5c4033 100%)' },
  { key: 'rocky', name: 'Rocky / Creed', gradient: 'linear-gradient(135deg, #2e0000 0%, #5c1a1a 50%, #8B4513 100%)' },
  { key: 'alien', name: 'Alien / Prometheus', gradient: 'linear-gradient(135deg, #0a0a0a 0%, #1a1a1a 50%, #2e2e2e 100%)' },
  { key: 'predator', name: 'Predator', gradient: 'linear-gradient(135deg, #0a1a0a 0%, #1a3a1a 50%, #2e5c2e 100%)' },
  { key: 'godzilla', name: 'Godzilla / King Kong', gradient: 'linear-gradient(135deg, #1a1a1a 0%, #0a2e0a 50%, #1a5c1a 100%)' },
  { key: 'planet of the apes', name: 'Planet of the Apes', gradient: 'linear-gradient(135deg, #2e2e1a 0%, #4a4a2e 50%, #6b6b4a 100%)' },
  { key: 'mad max', name: 'Mad Max', gradient: 'linear-gradient(135deg, #3d2b1f 0%, #5c4033 50%, #8B4513 100%)' },
  { key: 'die hard', name: 'Die Hard', gradient: 'linear-gradient(135deg, #2e0000 0%, #5c0000 50%, #8B0000 100%)' },
  { key: 'men in black', name: 'Men in Black', gradient: 'linear-gradient(135deg, #0a0a0a 0%, #1a1a2e 50%, #2e2e5c 100%)' },
  { key: 'ghostbusters', name: 'Ghostbusters', gradient: 'linear-gradient(135deg, #0a1a0a 0%, #1a3a1a 50%, #2e5c2e 100%)' },
  { key: 'back to the future', name: 'Back to the Future', gradient: 'linear-gradient(135deg, #2e2e1a 0%, #5c5c2e 50%, #8B8B00 100%)' },
  { key: 'hunger games', name: 'The Hunger Games', gradient: 'linear-gradient(135deg, #2e0000 0%, #5c1a0a 50%, #8B4513 100%)' },
  { key: 'twilight', name: 'The Twilight Saga', gradient: 'linear-gradient(135deg, #0a0a1a 0%, #1a1a3a 50%, #2e2e5c 100%)' },
  { key: 'dune', name: 'Dune', gradient: 'linear-gradient(135deg, #3d2b1f 0%, #5c4033 50%, #8B6914 100%)' },
  { key: 'blade runner', name: 'Blade Runner', gradient: 'linear-gradient(135deg, #0a1a2e 0%, #1a3a4a 50%, #2e5c6b 100%)' },
  { key: 'pixar', name: 'Pixar', gradient: 'linear-gradient(135deg, #0a2e5c 0%, #1a5c8B 50%, #4a90c2 100%)' },
  { key: 'disney', name: 'Disney Animation', gradient: 'linear-gradient(135deg, #2e2e5c 0%, #4a4a8B 50%, #6b6bb6 100%)' },
];

/* Collections Gallery (See All) */
export async function showCollectionsGallery() {
  _searchGeneration++;
  const view = document.getElementById('collectionsView');
  const movieGrid = document.getElementById('movieCollectionsGrid');
  const franchiseGrid = document.getElementById('franchisesGrid');
  const movieCount = document.getElementById('movieCollectionsCount');
  const franchiseCount = document.getElementById('franchisesCount');

  if (!view) return;

  _searchGalleryGames = []; gameSearchSection?.classList.add('hidden'); titleSearchHeading?.classList.add('hidden');
  // Save scroll position before leaving home
  _homeScrollY = window.scrollY;

  // Hide other views
  homeView?.classList.add('hidden');
  collectionView?.classList.add('hidden');
  historyView?.classList.add('hidden');
  sportsView?.classList.add('hidden');
  searchView?.classList.add('hidden');
  view.classList.remove('hidden');
  window.scrollTo({ top: 0, behavior: 'smooth' });

  // Render franchises grid immediately
  if (franchiseGrid) {
    franchiseGrid.innerHTML = FULL_FRANCHISES.map(f => `
      <div class="franchise-tile" data-key="${f.key}" data-name="${f.name}">
        <div class="franchise-tile-bg" style="background:${f.gradient};"></div>
        <div class="franchise-tile-overlay"></div>
        <div class="franchise-tile-content">
          <div class="franchise-tile-name">${f.name}</div>
          <div class="franchise-tile-desc">Movies & TV Shows</div>
        </div>
      </div>
    `).join('');

    franchiseGrid.querySelectorAll('.franchise-tile').forEach(tile => {
      tile.addEventListener('click', () => {
        const franchise = getMatchedFranchise(tile.dataset.key);
        if (franchise) {
          showFranchiseGallery(franchise, tile.dataset.name);
        }
      });
    });
  }
  if (franchiseCount) franchiseCount.textContent = FULL_FRANCHISES.length;

  // Load all movie collections
  if (movieGrid) {
    movieGrid.innerHTML = '<div class="row-loading"><i class="fas fa-spinner"></i> Loading collections...</div>';
    const collections = [];
    for (const col of ALL_COLLECTIONS) {
      try {
        const data = await fetchWithAuth(`${BASE_URL}/collection/${col.id}?language=en-US`);
        if (data.parts?.length > 0) {
          const backdrop = data.backdrop_path || data.parts[0]?.backdrop_path || '';
          const poster = data.parts[0]?.poster_path || '';
          collections.push({
            id: col.id,
            name: data.name || col.name,
            count: data.parts.length,
            backdrop,
            poster,
          });
        }
      } catch (e) { /* skip invalid */ }
    }

    if (collections.length === 0) {
      movieGrid.innerHTML = '<div class="row-loading">No collections found</div>';
    } else {
      movieGrid.innerHTML = collections.map(col => {
        const bg = col.backdrop ? `${IMG_BASE}w780${col.backdrop}` : (col.poster ? `${IMG_BASE}w300${col.poster}` : '');
        return `
          <div class="collection-tile" data-id="${col.id}" data-name="${col.name}">
            <div class="collection-tile-bg" style="background-image:url('${bg}')"></div>
            <div class="collection-tile-overlay"></div>
            <div class="collection-tile-content">
              <div class="collection-tile-name">${col.name}</div>
              <div class="collection-tile-count">${col.count} movies</div>
            </div>
          </div>`;
      }).join('');

      movieGrid.querySelectorAll('.collection-tile').forEach(tile => {
        tile.addEventListener('click', () => {
          showCollectionGallery(parseInt(tile.dataset.id), tile.dataset.name);
        });
      });
    }
    if (movieCount) movieCount.textContent = collections.length;
  }
}

/* Show a full franchise gallery (all movies + TV) */
async function showFranchiseGallery(franchise, displayName) {
  _searchGeneration++; _searchGalleryGames = [];
  gameSearchSection?.classList.add('hidden'); titleSearchHeading?.classList.add('hidden');
  _previousView = 'collections';
  homeView?.classList.add('hidden');
  collectionView?.classList.add('hidden');
  historyView?.classList.add('hidden');
  sportsView?.classList.add('hidden');
  document.getElementById('collectionsView')?.classList.add('hidden');
  searchView?.classList.remove('hidden');
  window.scrollTo({ top: 0, behavior: 'smooth' });

  if (!searchGrid) return;
  searchGrid.innerHTML = '<div class="search-loading"><i class="fas fa-spinner"></i> Loading franchise...</div>';
  if (searchQueryTitle) searchQueryTitle.textContent = displayName || 'Franchise Results';
  if (searchResultCount) searchResultCount.textContent = '';

  try {
    const results = await fetchFranchiseResults(franchise);
    results.sort((a, b) => (b.popularity || 0) - (a.popularity || 0));

    const omdbRatings = await getOMDBRatingsBatch(results);
    results.forEach(item => { if (omdbRatings[item.id]) item.omdbRating = omdbRatings[item.id]; });

    setSearchGalleryResults(results);
    setSearchGalleryQuery('');
    renderSearchGallery(results, '', displayName);
  } catch (error) {
    searchGrid.innerHTML = '<div class="search-loading">Failed to load franchise results.</div>';
  }
}

function renderSearchGallery(results, query, customTitle = null) {
  if (!searchGrid) return;
  if (!query || customTitle) _searchGalleryGames = [];
  const live = searchView.classList.contains('live-search-view');
  if (!live) {
    renderPeople([]);
    searchGrid.classList.remove('hidden');
  }
  const filtered = live
    ? searchGenre(query) ? [...results].sort((a, b) => (b.popularity || 0) - (a.popularity || 0)) : rankSearchTitles(results, query)
    : applySearchFilters(results, query);
  if (titanDubQuery(query)) filtered.sort((a, b) =>
    Number(hasTitanDub(b.media_type, b.id)) - Number(hasTitanDub(a.media_type, a.id)));
  updateSearchWash(live ? filtered[0] : null);
  updateSearchScopes();
  renderGameSearchGallery(_searchGalleryGames);
  titleSearchHeading?.classList.toggle('hidden', !_searchGalleryGames.length || !results.length);
  searchFiltersWrap?.classList.toggle('hidden', !results.length);
  if (searchQueryTitle) {
    if (customTitle) {
      searchQueryTitle.textContent = customTitle;
    } else {
      searchQueryTitle.textContent = query ? `Results for “${query}”` : 'Search Results';
    }
  }
  const total = filtered.length + _searchGalleryGames.length;
  if (searchResultCount) searchResultCount.textContent = `${total} result${total === 1 ? '' : 's'}`;

  if (filtered.length === 0) {
    if (_searchGalleryGames.length && !results.length) searchGrid.replaceChildren();
    else searchGrid.innerHTML = `
      <div class="empty-state">
        <i class="fas fa-search"></i>
        <h3>${_searchGalleryGames.length ? 'No movies or shows match your filters' : 'No results found'}</h3>
        <p>${_searchGalleryGames.length ? 'Game results are shown above. Adjust filters for movies and TV.' : 'Try another team, country, title, or filter.'}</p>
      </div>`;
    return;
  }

  searchGrid.innerHTML = filtered.map(item => {
    const poster = live && item.backdrop_path ? `${IMG_BASE}w780${item.backdrop_path}`
      : item.poster_path ? `${IMG_BASE}w342${item.poster_path}` :
        item.backdrop_path ? `${IMG_BASE}w500${item.backdrop_path}` : '';
    const title = (item.media_type === 'movie' ? item.title : item.name) || 'Untitled';
    return `
      <button type="button" class="grid-item" data-id="${escapeAttribute(item.id)}" data-type="${escapeAttribute(item.media_type)}" aria-label="${escapeAttribute(`Open ${title}`)}">
        <span class="item-poster">
          <span class="collection-art-fallback" aria-hidden="true"><i class="fas fa-film"></i></span>
          ${poster ? `<img src="${escapeAttribute(poster)}" alt="" loading="lazy" decoding="async" onerror="this.remove()">` : ''}
        </span>
        ${live ? `<span class="search-card-copy"><strong><span class="title-text-fallback">${escapeHtml(title)}</span></strong><small>${hasTitanDub(item.media_type, item.id) ? 'TV show · English dub' : item.media_type === 'tv' ? 'TV show' : 'Movie'}${item.release_date || item.first_air_date ? ` · ${escapeHtml((item.release_date || item.first_air_date).slice(0, 4))}` : ''}</small></span>` : ''}
      </button>`;
  }).join('');

  searchGrid.querySelectorAll('.grid-item').forEach(card => {
    addTitleArtwork(card.querySelector('.search-card-copy strong'), card.dataset.type, card.dataset.id, { priority: 'tile' });
    card.addEventListener('click', () => {
      openItemModal(parseInt(card.dataset.id), card.dataset.type);
    });
  });
}

/* Categories */
let rankingRun = 0;
let refreshedAt = 0;

function updateRankTags() {
  for (const slide of document.querySelectorAll('.hero-slide[data-title-key]')) {
    const badge = slide.querySelector('.opencloud-rank');
    if (badge) badge.innerHTML = rankBadge(slide.dataset.titleKey);
  }
  for (const badge of document.querySelectorAll('.category-card .opencloud-rank:not(.new-year-pick)')) {
    const { type, id } = badge.closest('.category-card').dataset;
    badge.innerHTML = rankBadge(type + ':' + id);
  }
  const badge = document.getElementById('modalRank');
  if (badge) {
    badge.innerHTML = rankBadge(currentModalItem?.media_type + ':' + currentModalItem?.id);
    badge.hidden = !badge.textContent;
  }
}

async function loadTopTen() {
  const client = getSupabaseClient();
  const user = getCurrentAuthUser()?.id;
  if (!user || !client || Date.now() - refreshedAt < 60000) return;
  const run = ++rankingRun;
  const current = () => run === rankingRun && user === getCurrentAuthUser()?.id;
  try {
    const { data, error } = await client.rpc('opencloud_top_ten');
    if (!current()) return;
    if (error) throw error;
    const ranked = setRanks(data || []);
    updateRankTags();
    const titles = await Promise.allSettled(ranked.map(async ({ media_type, tmdb_id, rank_no }) => {
      const details = await fetchWithAuth(`${BASE_URL}/${media_type}/${tmdb_id}?language=en-US`);
      return details?.id === tmdb_id ? { ...details, media_type, rank: rank_no } : null;
    }));
    if (!current()) return;
    const items = titles.filter(t => t.status === 'fulfilled' && t.value).map(t => t.value);
    if (ranked.length && !items.length) return;
    const section = document.getElementById('topTenSection');
    section.classList.toggle('hidden', !items.length);
    if (items.length) renderCategoryRow('topTenRow', items, 'movie');
    refreshedAt = Date.now();
  } catch (error) {
    console.warn('[Top 10] Could not refresh rankings', error.message);
  }
}

let seasonalRun = 0;

async function loadSeasonalPicks() {
  const run = ++seasonalRun;
  const holiday = document.documentElement.dataset.holiday;
  const shelf = seasonalShelves[holiday];
  const section = document.getElementById('seasonalSection');
  const row = document.getElementById('seasonalRow');
  section.classList.add('hidden');
  row.replaceChildren();
  if (!shelf) return;
  let picks = shelf.picks;
  let title = shelf.title;
  if (holiday === 'newyear') {
    section.classList.remove('hidden');
    document.getElementById('seasonalTitle').textContent = title;
    try {
      const { data } = await getSupabaseClient()?.rpc('opencloud_new_year_movies') || {};
      if (run !== seasonalRun) return;
      const result = newYearMovies(data || []);
      picks = result.picks;
      if (result.ranked.length) title = 'New Year’s Picks & Most Watched';
    } catch { /* The curated films remain available offline. */ }
  }
  const items = [];
  for (let index = 0; index < picks.length; index += 4) {
    const batch = await Promise.allSettled(picks.slice(index, index + 4).map(async ([media_type, id]) => {
      const data = await fetchWithAuth(`${BASE_URL}/${media_type}/${id}?language=en-US`);
      const poster_path = shelf.posterOverrides?.[id] || data?.poster_path;
      return data?.id === id && poster_path ? { ...data, media_type, poster_path } : null;
    }));
    if (run !== seasonalRun) return;
    items.push(...batch.filter(result => result.status === 'fulfilled' && result.value).map(result => result.value));
    if (!items.length) continue;
    document.getElementById('seasonalTitle').textContent = title;
    const backdrop = items.find(item => item.id === ENDGAME)?.backdrop_path;
    if (holiday === 'newyear' && /^\/[\w-]+\.jpg$/.test(backdrop || '')) {
      document.getElementById('snapFeature').style.setProperty('--snap-art', `url("${IMG_BASE}w1280${backdrop}")`);
    }
    document.getElementById('seasonalSection').querySelector('.shelf-remove')?.setAttribute('aria-label', `Remove ${title} row`);
    renderCategoryRow(row.id, items, 'movie');
    section.classList.remove('hidden');
  }
}

export async function loadHomeCategories() {
  const endpoints = [
    { id: 'popularRow', url: `${BASE_URL}/movie/popular?language=en-US&page=1` },
    { id: 'nowPlayingRow', url: `${BASE_URL}/movie/now_playing?language=en-US&page=1` },
    { id: 'topRatedRow', url: `${BASE_URL}/movie/top_rated?language=en-US&page=1` },
    { id: 'comedyRow', url: `${BASE_URL}/discover/movie?with_genres=35&language=en-US&page=1` },
    { id: 'actionRow', url: `${BASE_URL}/discover/movie?with_genres=28&language=en-US&page=1` },
    { id: 'horrorRow', url: `${BASE_URL}/discover/movie?with_genres=27&language=en-US&page=1` },
    { id: 'scifiRow', url: `${BASE_URL}/discover/movie?with_genres=878&language=en-US&page=1` },
  ];

  for (const ep of endpoints) {
    const el = document.getElementById(ep.id);
    if (el) el.innerHTML = '<div class="row-loading"><i class="fas fa-spinner"></i></div>';
  }

  // Start personal and editorial rows immediately; none blocks another row.
  loadRecommendations();
  void loadSeasonalPicks();
  void loadTopTen();
  loadStarWarsSaga();
  const resumeReady = loadContinueWatching();

  const duneReady = fetchWithAuth(`${BASE_URL}/movie/1170608?language=en-US`).then(item => {
    if (item.id !== 1170608 || !item.backdrop_path) return;
    setHeroSlides([{ ...item, media_type: 'movie' }, ...heroSlides.filter(slide => slide.id !== item.id)]);
    renderHeroSlides();
  }).catch(() => {});

  await Promise.allSettled(endpoints.map(async (ep, index) => {
    try {
      const data = await fetchWithAuth(ep.url);
      renderCategoryRow(ep.id, data.results?.slice(0, 12) || [], 'movie');

      if (index === 0 && data.results?.length > 0) {
        const featured = data.results.filter(item => item.backdrop_path).slice(0, 5)
          .map(item => ({ ...item, media_type: 'movie' }));
        setHeroSlides([...heroSlides.filter(item => item.id === 1170608), ...featured.filter(item => item.id !== 1170608)]);
        renderHeroSlides();
        getOMDBRatingsBatch(featured).then(omdbRatings => {
          featured.forEach(item => { if (omdbRatings[item.id]) item.omdbRating = omdbRatings[item.id]; });
          renderHeroSlides();
        }).catch(() => {});
      }
    } catch (error) {
      const el = document.getElementById(ep.id);
      if (el) el.innerHTML = '<div class="row-loading">Failed to load</div>';
    }
  }));

  await Promise.allSettled([resumeReady, duneReady]);
  const activeSlide = document.querySelector('.hero-slide.is-active');
  const backdrop = activeSlide?.querySelector('.hero-slide-backdrop');
  const imageUrl = backdrop?.style.backgroundImage.match(/^url\(["']?(.*?)["']?\)$/)?.[1];
  const artwork = [titleArtworkReady(activeSlide?.querySelector('h1'))];
  const heroImage = backdrop?.querySelector('.hero-backdrop-image');
  if (heroImage) artwork.push(heroImage.decode());
  else if (imageUrl) {
    const image = new Image();
    image.src = imageUrl;
    if (image.decode) artwork.push(image.decode());
  }
  let timeout;
  await Promise.race([
    Promise.allSettled(artwork),
    new Promise(resolve => { timeout = setTimeout(resolve, 2200); })
  ]);
  clearTimeout(timeout);

  // Attach See All listeners to genre headers once.
  document.querySelectorAll('.category-header[data-genre]').forEach(header => {
    const btn = header.querySelector('.see-all-btn');
    if (!btn || btn.dataset.wired === 'true') return;
    btn.dataset.wired = 'true';
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const genreId = header.dataset.genre;
      const genreName = header.dataset.genreName;
      if (genreId && genreName) showGenreGallery(genreId, genreName);
    });
  });
}

export async function loadStarWarsSaga() {
  const section = document.getElementById('starWarsSection');
  const container = document.getElementById('starWarsRow');
  if (!section || !container) return;

  container.innerHTML = '<div class="row-loading"><i class="fas fa-spinner"></i></div>';

  try {
    const collectionData = await fetchWithAuth(`${BASE_URL}/collection/10?language=en-US`);
    if (collectionData.parts?.length > 0) {
      const sorted = sortStarWarsSaga(collectionData.parts.filter(p => p.poster_path));
      const omdbRatings = await getOMDBRatingsBatch(sorted);
      sorted.forEach(item => { if (omdbRatings[item.id]) item.omdbRating = omdbRatings[item.id]; });
      renderCategoryRow('starWarsRow', sorted.slice(0, 12), 'movie');
      return;
    }
  } catch (err) {
    try {
      const searchData = await fetchWithAuth(`${BASE_URL}/search/movie?query=Star%20Wars&language=en-US&page=1`);
      const filtered = sortStarWarsSaga(searchData.results.filter(r => r.poster_path));
      renderCategoryRow('starWarsRow', filtered.slice(0, 12), 'movie');
    } catch (e) {
      container.innerHTML = '<div class="row-loading">Failed to load</div>';
    }
  }
}

let continueWatchingGeneration = 0;
let sessionCache;

function currentWatchSessions() {
  const account = getCurrentAuthUser()?.id;
  const now = Date.now();
  if (!sessionCache || sessionCache.account !== account || now - sessionCache.at > 30_000) {
    sessionCache = { account, at: now, request: getWatchSessions(null).catch(() => []) };
  }
  return sessionCache.request;
}

async function updatePersonalHero(progress, getCandidate, entries, generation) {

  const movieTask = (async () => {
    for (const entry of entries) {
      if (generation !== continueWatchingGeneration) return null;
      if (entry.type !== 'movie') continue;
      const item = await getCandidate(entry);
      if (item) return { ...item.catalog, id: Number(item.id), media_type: 'movie', resume: item };
    }
    return null;
  })();
  const seriesTask = currentWatchSessions().then(async sessions => {
    for (const { id } of rankWatchedSeries(sessions, progress)) {
      if (generation !== continueWatchingGeneration) return null;
      const row = progress[id];
      const saved = selectEpisodeCheckpoint(row);
      if (!saved || row.episodes?.hidden?.tv) continue;
      const resume = await getCandidate({ id: String(id), type: 'tv', row, series: saved });
      if (resume?.catalog?.name) return { ...resume.catalog, id, media_type: 'tv', personalLabel: 'Most watched', resume };
    }
    return null;
  });
  const items = await Promise.all([seriesTask, movieTask]);
  if (generation === continueWatchingGeneration) setPersonalHeroSlides(items.filter(Boolean));
}


function savedMovie(id) {
  return userCollection.find(item => item.media_type === 'movie' && String(item.id) === String(id));
}

function continueWatchingEntries(progress) {
  const savedMovies = new Map(userCollection.filter(item => item.media_type === 'movie')
    .map(item => [String(item.id), item]));
  return Object.entries(progress).flatMap(([id, row]) => {
    const items = [];
    const series = selectEpisodeCheckpoint(row);
    const hidden = row.episodes?.hidden;
    const hasSeriesProgress = series && (getSavedPlaybackSeconds(row, 'tv', series.season, series.episode) > 0 ||
      isEpisodeComplete(series) || Object.keys(row.episodes || {}).some(key => /^s\d+e\d+$/.test(key)));
    if (hasSeriesProgress && !hidden?.tv) {
      const updatedAt = Object.entries(row.episodes || {}).reduce((latest, [key, entry]) =>
        /^s\d+e\d+$/.test(key) && Date.parse(entry.updated_at) > (Date.parse(latest) || 0)
          ? entry.updated_at : latest, series.updated_at);
      items.push({ id, type: 'tv', row, series, updatedAt });
    }
    const movie = row.episodes?.movie || (row.mediaType === 'movie' ? row : null);
    if (!hidden?.movie && hasWatchedMovieMinimum(movie) &&
        !isMovieComplete(movie) && !isMovieFiledAsWatched(savedMovies.get(id), movie) && isRecentMovieCheckpoint(movie)) {
      items.push({ id, type: 'movie', row, updatedAt: movie.updated_at });
    }
    return items;
  }).sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
}

async function loadContinueWatchingCandidate({ id, type, row, series, updatedAt }) {
  const item = await fetchWithAuth(`${BASE_URL}/${type}/${id}?language=en-US`);
  if (type === 'movie') {
    const checkpoint = row.episodes?.movie || row;
    const catalogDuration = Number(item.runtime) * 60 || 0;
    if (isMovieComplete(checkpoint, catalogDuration) ||
        isMovieFiledAsWatched(savedMovie(id), checkpoint, Number(checkpoint.durationSeconds) || catalogDuration)) return null;
  }
  const next = series ? resolveUpNextEpisode(item, row) : {};
  if (series) {
    const nextCheckpoint = row.episodes?.[episodeProgressKey(next.season, next.episode)];
    if (isEpisodeComplete(nextCheckpoint) || (isEpisodeComplete(series) && !next.advanced)) return null;
  }
  const seasonData = series ? await fetchWithAuth(`${BASE_URL}/tv/${id}/season/${next.season}?language=en-US`).catch(() => null) : null;
  const ep = seasonData?.episodes?.find(episode => episode.episode_number === next.episode);
  const seconds = getSavedPlaybackSeconds(row, type, next.season, next.episode);
  const duration = getSavedPlaybackDuration(row, type, next.season, next.episode) ||
    (Number(type === 'movie' ? item.runtime : ep?.runtime) || 0) * 60;
  return { id, type, time: Date.parse(updatedAt) || 0, title: item.title || item.name || 'Untitled', backdrop: ep?.still_path || item.backdrop_path,
    next, episodeName: ep?.name, seconds, duration, catalog: item };
}

async function loadCatalogContinueWatching(app, available, current) {
  const section = document.getElementById('providerResume');
  const row = document.getElementById('providerResumeRow');
  const entries = continueWatchingEntries(getWatchProgress());
  const results = [];
  for (let index = 0; index < entries.length && results.length < 12 && current(); index += 12) {
    const batch = entries.slice(index, index + 12);
    const allowed = await available(batch.map(entry => ({ id: Number(entry.id), media_type: entry.type })));
    if (!current()) return;
    const matches = batch.filter(entry => allowed.has(recommendationKey(entry.type, entry.id)));
    const items = await Promise.all(matches.map(entry => loadContinueWatchingCandidate(entry).catch(() => null)));
    results.push(...items.filter(Boolean));
  }
  if (!current()) return;
  renderContinueWatching(row, results, app);
  section.hidden = !results.length;
  return results;
}

async function loadCatalogRecommendations(available, current) {
  const profile = recommendationProfile(await currentWatchSessions(), getWatchProgress());
  for (const seed of profile.seeds.slice(0, 2)) {
    if (!current()) break;
    const { items } = await recommendationsForSeed(fetchWithAuth, BASE_URL, seed, profile.excluded, current);
    if (!items.length || !current()) continue;
    const found = await available(items);
    const picks = items.filter(item => found.has(recommendationKey(item.media_type, item.id)));
    if (picks.length) return { picks, excluded: profile.excluded };
  }
  return { picks: [], excluded: profile.excluded };
}

export async function loadContinueWatching() {
  const section = document.getElementById('continueWatchingSection');
  const container = document.getElementById('continueWatchingRow');
  if (!section || !container) return;
  const generation = ++continueWatchingGeneration;
  const progress = getWatchProgress();
  const entries = continueWatchingEntries(progress);

  const reading = window.ENV?.APP_PLATFORM === 'web' ? recentBooks(getCurrentAuthUser()) : [];
  const eligible = new Set([...entries, ...reading].map(({ id, type }) => `${type}:${id}`));
  container.querySelectorAll('.up-next-card').forEach(card => {
    if (!eligible.has(`${card.dataset.type}:${card.dataset.id}`)) card.closest('.home-resume-item').remove();
  });
  if (!container.childElementCount) section.classList.add('hidden');

  const requests = new Map();
  const getCandidate = entry => {
    const key = `${entry.type}:${entry.id}`;
    if (!requests.has(key)) requests.set(key, loadContinueWatchingCandidate(entry).catch(() => null));
    return requests.get(key);
  };

  void updatePersonalHero(progress, getCandidate, entries, generation);
  const items = [];
  for (let index = 0; index < entries.length && items.length < 12; index += 12) {
    const settled = await Promise.all(entries.slice(index, index + 12).map(getCandidate));
    if (generation !== continueWatchingGeneration) return;
    items.push(...settled.filter(Boolean));
  }
  if (generation !== continueWatchingGeneration) return;
  const combined = [...reading, ...items].sort((a, b) => b.time - a.time);
  section.classList.toggle('hidden', !combined.length);
  renderContinueWatching(container, combined);
}

function renderContinueWatching(container, items, app) {
  container.innerHTML = items.slice(0, 12).map((item, index) => {
    const { id, type, title, backdrop, next, episodeName, seconds, duration } = item;
    if (type === 'book') {
      const art = item.cover ? `<img alt="" src="${escapeAttribute(item.cover)}" referrerpolicy="no-referrer">` : '';
      return `<div class="home-resume-item" data-default-order="${index}" data-id="${escapeAttribute(id)}" data-type="book">
        <button class="up-next-card" type="button" data-id="${escapeAttribute(id)}" data-type="book"
          aria-label="${escapeAttribute('Continue reading ' + title + ', ' + item.location)}">
          <span class="up-next-art resume-book-art">${art}${art || '<i class="fas fa-book-open"></i>'}
            <span class="up-next-progress" aria-hidden="true" style="--watched:${item.progress}%"></span>
          </span>
          <span class="up-next-copy"><strong>${escapeHtml(title)}</strong>
            <span class="up-next-meta"><span class="up-next-episode">Book</span>
            <span class="up-next-state">${escapeHtml(item.location)}</span></span>
          </span>
        </button><button type="button" class="resume-remove" hidden aria-label="${escapeAttribute('Remove ' + title + ' from Continue')}"></button></div>`;
    }
    const isNext = next.advanced && !seconds;
    const episode = type === 'tv' ? `Season ${next.season} · Episode ${next.episode}` : 'Movie';
    const shortEpisode = type === 'tv' ? `S${next.season} E${next.episode}` : 'Movie';
    const detail = [shortEpisode, episodeName].filter(Boolean).join(' · ');
    const time = seconds > 0 ? formatPlaybackTime(seconds) : '';
    const minutesLeft = duration ? Math.max(1, Math.ceil((duration - seconds) / 60)) : 0;
    const progress = duration ? Math.min(100, seconds / duration * 100) : 0;
    const state = isNext ? 'Up next' : time && (minutesLeft ? `${minutesLeft} min left` : `At ${time}`);
    const action = isNext ? 'Play next episode' : 'Resume';
    const access = [`${action} ${title}`, episode, episodeName, time && `at ${time}`, time && state]
      .filter(Boolean).join(', ');
    return `<div class="home-resume-item" data-default-order="${index}" data-id="${escapeAttribute(id)}" data-type="${type}"><button class="up-next-card" type="button" data-id="${escapeAttribute(id)}" data-type="${type}"
      data-season="${next.season || ''}" data-episode="${next.episode || ''}"
      aria-label="${escapeAttribute(access)}">
      <span class="up-next-art"${backdrop ? ` style="background-image:url('${escapeAttribute(IMG_BASE + 'w780' + backdrop)}')"` : ''}>
        <span class="up-next-play" aria-hidden="true"><i class="fas fa-play"></i></span>
        ${progress ? `<span class="up-next-progress" aria-hidden="true" style="--watched:${progress}%"></span>` : ''}
      </span>
      <span class="up-next-copy">
        <strong><span class="title-text-fallback">${escapeHtml(title)}</span></strong>
        <span class="up-next-meta">
          <span class="up-next-episode">${escapeHtml(detail)}</span>
          ${state ? `<span class="up-next-state">${escapeHtml(state)}</span>` : ''}
        </span>
      </span>
    </button><button type="button" class="resume-remove" hidden aria-label="${escapeAttribute(`Remove ${title} from Continue`)}"></button></div>`;
  }).join('');
  container.querySelectorAll('.up-next-card').forEach(card => {
    if (card.dataset.type === 'book') {
      const book = items.find(item => item.type === 'book' && item.id === card.dataset.id);
      card.addEventListener('click', async () => {
        if (!book || card.disabled) return;
        card.disabled = true;
        try {
          const { openReader } = await import('./book-reader.js');
          if (card.isConnected) await openReader({ ...book, type: book.format, work: book.id });
        } catch { showToast('Couldn’t reopen the book. Try again from Books.', 'error'); }
        finally { card.disabled = false; }
      });
      return;
    }
    addTitleArtwork(card.querySelector('.up-next-copy strong'), card.dataset.type, card.dataset.id, { priority: 'tile' });
    card.addEventListener('click', () => openPlayer(Number(card.dataset.id), card.dataset.type,
      Number(card.dataset.season) || undefined, Number(card.dataset.episode) || undefined, app));
  });
}

let recommendationsRun = 0;
let recommendationsAccount;
let recommendationSeeds = [];
let chosenSeed;

const seedKey = ({ type, id }) => recommendationKey(type, id);

function drawRecommendationOptions(active, options) {
  options.replaceChildren(...recommendationSeeds.filter(seed => seed.title).map(seed => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.seed = seedKey(seed);
    button.textContent = seed.title;
    button.setAttribute('aria-pressed', String(seedKey(seed) === active));
    return button;
  }));
}

async function nameRecommendationOptions() {
  const run = recommendationsRun;
  const options = document.getElementById('recommendationOptions');
  const missing = recommendationSeeds.filter(seed => !seed.title);
  for (let index = 0; index < missing.length && !options.hidden; index += 4) {
    const batch = missing.slice(index, index + 4);
    await Promise.all(batch.map(async seed => {
      const detail = await fetchWithAuth(`${BASE_URL}/${seed.type}/${seed.id}?language=en-US`).catch(() => null);
      seed.title = detail?.title || detail?.name;
    }));
    if (run !== recommendationsRun || options.hidden) return;
    const focus = document.activeElement?.dataset.seed;
    const active = options.querySelector('[aria-pressed="true"]')?.dataset.seed;
    drawRecommendationOptions(active, options);
    if (focus) options.querySelector(`[data-seed="${focus}"]`)?.focus({ preventScroll: true });
  }
}

export async function loadRecommendations() {
  const section = document.getElementById('recommendationsSection');
  const row = document.getElementById('recommendationsRow');
  const picker = document.getElementById('recommendationSeed');
  const options = document.getElementById('recommendationOptions');
  const run = ++recommendationsRun;
  const account = getCurrentAuthUser()?.id;
  const current = () => run === recommendationsRun && account === getCurrentAuthUser()?.id;
  if (recommendationsAccount !== account) {
    recommendationsAccount = account;
    section.classList.add('hidden');
    row.replaceChildren();
    recommendationSeeds = [];
    chosenSeed = null;
    picker.hidden = true;
    picker.setAttribute('aria-expanded', 'false');
    options.hidden = true;
  }
  if (!account) return;
  const profile = recommendationProfile(await currentWatchSessions(), getWatchProgress());
  if (!current()) return;

  const previousNames = new Map(recommendationSeeds.map(seed => [seedKey(seed), seed.title]));
  const historyNames = new Map(userHistory.map(item => [recommendationKey(item.media_type, item.id), item.title]));
  recommendationSeeds = profile.seeds.slice(0, 12).map(seed => ({
    ...seed,
    title: seed.title || previousNames.get(seedKey(seed)) || historyNames.get(seedKey(seed))
  }));
  const selected = recommendationSeeds.find(seed => seedKey(seed) === chosenSeed);
  if (!selected) chosenSeed = null;
  const label = picker.querySelector('span');
  if (selected?.title && label.textContent !== selected.title) {
    label.textContent = selected.title;
    row.innerHTML = '<p class="row-loading" role="status">Finding related titles…</p>';
  }

  for (const seed of selected ? [selected] : recommendationSeeds.slice(0, 3)) {
    const { title, items } = await recommendationsForSeed(fetchWithAuth, BASE_URL, seed, profile.excluded, current);
    if (!current()) return;
    if (!title || (!items.length && !selected)) continue;
    seed.title = title;
    picker.hidden = false;
    if (label.textContent !== title || !label.classList.contains('seed-reveal')) {
      label.textContent = title;
      label.classList.remove('seed-reveal');
      requestAnimationFrame(() => { if (current()) label.classList.add('seed-reveal'); });
    }
    drawRecommendationOptions(seedKey(seed), options);
    if (items.length) renderCategoryRow(row.id, items, seed.type);
    else row.innerHTML = '<p class="row-loading" role="status">No close matches for this title. Choose another title you’ve watched.</p>';
    section.classList.remove('hidden');
    return;
  }
  section.classList.add('hidden');
  row.replaceChildren();
  picker.hidden = true;
  picker.setAttribute('aria-expanded', 'false');
  options.hidden = true;
}

function sortStarWarsSaga(items) {
  const orderMap = {};
  STAR_WARS_SAGA_ORDER.forEach((title, index) => { orderMap[title.toLowerCase()] = index; });
  return [...items].sort((a, b) => {
    const titleA = (a.title || '').toLowerCase();
    const titleB = (b.title || '').toLowerCase();
    let idxA = 999, idxB = 999;
    for (const [key, val] of Object.entries(orderMap)) {
      if (titleA.includes(key)) idxA = val;
      if (titleB.includes(key)) idxB = val;
    }
    return idxA - idxB;
  });
}

export function renderCategoryRow(containerId, items, type, showProgress = false) {
  const container = document.getElementById(containerId);
  if (!container) return;
  if (!items?.length) {
    container.innerHTML = '<div class="row-loading">No results</div>';
    return;
  }

  container.innerHTML = items.map(item => {
    const poster = item.poster_path ? `${IMG_BASE}w342${item.poster_path}` : '';
    const title = item.title || item.name || 'Untitled';
    const year = (item.release_date || item.first_air_date || '').slice(0, 4);
    const featured = containerId === 'seasonalRow' && item.id === ENDGAME && document.documentElement.dataset.holiday === 'newyear';
    const rank = containerId === 'topTenRow' ? item.rank : null;
    const progressBadge = (showProgress && item._savedProgress)
      ? `<span class="card-progress">S${item._savedProgress.season} E${item._savedProgress.episode}</span>`
      : '';

    // Progress bar under poster for Continue
    let progressBar = '';
    if (showProgress && item._savedProgress && item._savedProgress.episodeRuntime) {
      const elapsed = item._savedProgress.elapsedMinutes || 0;
      const runtime = item._savedProgress.episodeRuntime;
      const pct = Math.min(Math.round((elapsed / runtime) * 100), 100);
      progressBar = `
        <span class="card-progress-bar-wrap" aria-hidden="true">
          <span class="card-progress-bar" style="width:${pct}%"></span>
        </span>`;
    }

    return `
      <button type="button" class="category-card" data-id="${escapeAttribute(item.id)}" data-type="${escapeAttribute(item.media_type || type)}" aria-label="${escapeAttribute(`${rank ? `#${rank} on OpenCloud. ` : ''}Open ${title}${year ? ', ' + year : ''}`)}">
        ${rankNumber(rank)}
        <span class="card-poster">
          <span class="card-poster-placeholder" aria-hidden="true"><i class="fas fa-film"></i></span>
          ${poster ? `<img src="${escapeAttribute(poster)}" alt="" loading="lazy" decoding="async" onerror="this.remove()">` : ''}
          ${progressBadge}
          ${featured ? '<span class="opencloud-rank new-year-pick"><b>#1</b> New Year’s pick</span>' : rank || showProgress ? '' : `<span class="opencloud-rank">${rankBadge((item.media_type || type) + ':' + item.id)}</span>`}
          <span class="home-card-title"><span class="title-text-fallback">${escapeHtml(title)}</span></span>
        </span>
        ${rankNumber(rank, true)}
        ${progressBar}
      </button>`;
  }).join('');

  container.querySelectorAll('.category-card').forEach(card => {
    card.addEventListener('click', () => {
      openItemModal(parseInt(card.dataset.id), card.dataset.type);
    });
  });
}

/* Item Modal */
let modalRequest = 0;
function renderHboCast(credits) {
  const section = document.getElementById('hboCastSection');
  const list = document.getElementById('hboCastList');
  const cast = (Array.isArray(credits) ? credits : []).filter(person => Number.isSafeInteger(person?.id) && person.name).slice(0, 10);
  list.replaceChildren(...cast.map(person => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    const portrait = document.createElement('div');
    portrait.className = 'hbo-cast-portrait';
    if (/^\/[\w-]+\.(?:jpe?g|png|webp)$/i.test(person.profile_path || '')) {
      const image = document.createElement('img');
      image.src = IMG_BASE + 'w185' + person.profile_path;
      image.alt = '';
      image.loading = 'lazy';
      image.onerror = () => image.remove();
      portrait.append(image);
    }
    const name = document.createElement('strong');
    name.textContent = person.name;
    const role = document.createElement('span');
    role.textContent = person.character || '';
    button.append(portrait, name, role);
    button.onclick = () => void openPerson(person.id);
    item.append(button);
    return item;
  }));
  section.hidden = !cast.length;
}

export async function openItemModal(id, type, app = '') {
  if (!itemModal) return;
  const request = ++modalRequest;
  closeModalFolderDropdown();
  closeMovieDownload();
  try {
    const apple = app === 'apple';
    const hbo = app === 'hbo';
    const fetchDetails = () => fetchWithAuth(`${BASE_URL}/${type}/${id}?language=en-US`);
    const data = await (apple ? loadAppleTitleDetails(type, id).catch(fetchDetails)
      : hbo ? fetchWithAuth(`${BASE_URL}/${type}/${id}?language=en-US&append_to_response=credits`).catch(fetchDetails)
      : fetchDetails());
    if (request !== modalRequest) return;

    const title = type === 'movie' ? data.title : data.name;
    const year = type === 'movie' ? data.release_date?.slice(0, 4) : data.first_air_date?.slice(0, 4);
    const poster = data.poster_path ? `${IMG_BASE}w300${data.poster_path}` : '';
    const backdrop = data.backdrop_path ? `${IMG_BASE}${apple ? 'w1280' : 'original'}${data.backdrop_path}`
      : hbo && data.poster_path ? `${IMG_BASE}w780${data.poster_path}` : '';
    const genres = data.genres?.map(g => `<span class="genre-tag">${g.name}</span>`).join('') || '';
    const omdbRating = apple || hbo ? null : await getOMDBRating(title, year);
    if (request !== modalRequest) return;
    setCurrentModalItem({ ...data, media_type: type });
    updateRankTags();
    const rating = omdbRating != null ? omdbRating.toFixed(1) : (data.vote_average != null ? data.vote_average.toFixed(1) : 'N/A');

    const modalTitle = document.getElementById('modalTitle');
    const modalYear = document.getElementById('modalYear');
    const modalRating = document.getElementById('modalRating');
    const modalType = document.getElementById('modalType');
    const modalOverview = document.getElementById('modalOverview');
    const modalGenres = document.getElementById('modalGenres');
    const modalPoster = document.getElementById('modalPoster');

    if (modalTitle) {
      modalTitle.textContent = title;
      if (app) {
        const artwork = document.createElement('span');
        artwork.className = 'catalog-modal-title';
        const fallback = document.createElement('span');
        fallback.className = 'title-text-fallback';
        fallback.textContent = title;
        artwork.append(fallback);
        modalTitle.replaceChildren(artwork);
        addTitleArtwork(artwork, type, id);
      }
    }
    itemModal.dataset.catalogApp = app;
    itemModal.toggleAttribute('data-has-backdrop', Boolean(backdrop));
    const metadata = apple ? appleTitleMetadata(data, type, watchRegion()) : {};
    const certification = document.getElementById('modalCertification');
    const appleGenres = document.getElementById('modalAppleGenres');
    certification.textContent = metadata.certification || '';
    certification.hidden = !metadata.certification;
    appleGenres.textContent = metadata.genres || '';
    appleGenres.hidden = !metadata.genres;
    if (modalYear) modalYear.textContent = year || 'Unknown';
    if (modalRating) {
      const span = modalRating.querySelector('span');
      if (span) span.textContent = rating;
    }
    if (modalType) {
      modalType.textContent = hbo && type === 'movie' && data.runtime ? `${data.runtime} min`
        : hbo && type === 'tv' && data.number_of_seasons
          ? `${data.number_of_seasons} ${data.number_of_seasons === 1 ? 'season' : 'seasons'}`
          : type === 'movie' ? 'Movie' : 'TV Show';
    }
    renderHboCast(hbo ? data.credits?.cast : undefined);
    if (modalOverview) modalOverview.textContent = data.overview || 'No overview available.';
    if (modalGenres) modalGenres.innerHTML = genres;
    if (modalPoster) {
      modalPoster.src = poster;
      modalPoster.style.display = poster ? 'block' : 'none';
    }

    const backdropEl = document.querySelector('.modal-backdrop');
    if (backdropEl) {
      if (backdrop) {
        backdropEl.style.backgroundImage = `url(${backdrop})`;
        backdropEl.style.display = 'block';
      } else {
        backdropEl.style.display = 'none';
      }
    }

    const watchBtn = document.getElementById('modalWatchBtn');
    document.getElementById('titanDubLink')?.remove();
    document.getElementById('titanOfficialLink')?.remove();
    if (hasTitanDub(type, id) && watchBtn) {
      const dub = document.createElement('button');
      dub.id = 'titanDubLink';
      dub.type = 'button';
      dub.className = 'btn btn-secondary';
      dub.textContent = 'Play English dub';
      dub.onclick = () => openPlayer(id, type, undefined, undefined, app, 'english-dub');
      watchBtn.after(dub);
      if (window.ENV?.APP_PLATFORM === 'web') {
        const official = document.createElement('a');
        official.id = 'titanOfficialLink';
        official.className = 'btn btn-secondary';
        official.href = 'https://www.crunchyroll.com/series/GR751KNZY/';
        official.target = '_blank';
        official.rel = 'noopener noreferrer';
        official.textContent = 'Crunchyroll ↗';
        official.title = 'Choose English under Audio on Crunchyroll. Availability depends on your region and plan.';
        dub.after(official);
      }
    }
    const savedProg = watchProgress[String(id)];
    const series = type === 'tv' ? selectEpisodeCheckpoint(savedProg) : null;
    const target = series ? resolveUpNextEpisode(data, savedProg) : null;
    const seconds = getSavedPlaybackSeconds(savedProg, type, target?.season, target?.episode);

    if (watchBtn) {
      const action = target ? `${seconds > 0 ? 'Resume' : 'Play'} S${target.season} E${target.episode}`
        : seconds > 0 ? 'Resume Movie' : 'Watch Now';
      watchBtn.innerHTML = `<i class="fas fa-play" aria-hidden="true"></i> ${action}`;
      watchBtn.onclick = () => openPlayer(id, type, target?.season, target?.episode, app);
    }

    renderModalCollectionButton(document.getElementById('modalCollectionBtn'), id, type);

    itemModal.classList.remove('hidden');
    itemModal.querySelector('.modal-content').scrollTop = 0;
    lockScroll();
  } catch (error) {
    if (request === modalRequest) showToast('Failed to load item details', 'error');
  }
}

/* Modals close handling */
export function initModals() {
  const addAccountModal = document.getElementById('addAccountModal');
  const manageAccountsModal = document.getElementById('manageAccountsModal');
  const settingsModal = document.getElementById('settingsModal');
  function closeModal(modal) {
    if (!modal) return;
    modal.classList.add('hidden');
    if (modal === itemModal) {
      modalRequest++;
      closeMovieDownload();
    }
    // Close any open folder dropdown
    closeModalFolderDropdown();
    // Only unlock scroll if no other modals are open
    const anyOpen = [itemModal, addAccountModal, manageAccountsModal, settingsModal]
      .some(m => m && !m.classList.contains('hidden'));
    if (!anyOpen) unlockScroll();
  }

  // Close on overlay click
  [itemModal, addAccountModal, manageAccountsModal, settingsModal].forEach(modal => {
    if (!modal) return;
    const overlay = modal.querySelector('.modal-overlay');
    if (overlay) {
      overlay.addEventListener('click', () => closeModal(modal));
    }
  });

  // Close buttons
  document.querySelectorAll('.modal-close').forEach(btn => {
    btn.addEventListener('click', () => {
      const modal = btn.closest('.modal');
      closeModal(modal);
    });
  });

  // Escape key
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !document.querySelector('dialog[open], #confirmModal:not(.hidden)')) {
      [itemModal, addAccountModal, manageAccountsModal, settingsModal].forEach(modal => {
        closeModal(modal);
      });
      closeModalFolderDropdown();
    }
  });

  itemModal?.querySelector('.modal-content')?.addEventListener('scroll', () => closeModalFolderDropdown());
  window.addEventListener('resize', () => closeModalFolderDropdown());
  document.addEventListener('click', event => {
    if (!event.target.closest('.modal-folder-picker, .modal-folder-dropdown')) closeModalFolderDropdown();
  });
}

function closeModalFolderDropdown(restoreFocus = false) {
  const trigger = document.querySelector('#modalCollectionBtn.modal-folder-picker');
  setDisclosure(trigger, document.getElementById('modalFolderDropdown'), false, { restoreFocus });
}

function isCurrentModalTitle(id, type) {
  return currentModalItem?.id === id && currentModalItem.media_type === type &&
    !itemModal.classList.contains('hidden');
}

function renderModalCollectionButton(btn, id, type) {
  btn.disabled = false;
  if (userCollection.some(item => item.id === id && item.media_type === type)) {
    renderModalFolderPicker(btn, id, type);
    return;
  }

  btn.innerHTML = '<i class="fas fa-plus"></i> Add to Collection';
  btn.className = 'btn btn-secondary';
  btn.removeAttribute('aria-expanded');
  btn.removeAttribute('aria-controls');
  btn.onclick = async () => {
    if (!isCurrentModalTitle(id, type)) return;
    btn.disabled = true;
    await addToUserCollection(currentModalItem);
    if (isCurrentModalTitle(id, type)) {
      renderModalCollectionButton(btn, id, type);
      btn.focus({ preventScroll: true });
    }
  };
}

function renderModalFolderPicker(btn, id, type) {
  const dropdown = document.getElementById('modalFolderDropdown');
  if (!dropdown) return;

  btn.className = 'btn btn-secondary modal-folder-picker';
  btn.setAttribute('aria-expanded', 'false');
  btn.setAttribute('aria-controls', dropdown.id);
  btn.innerHTML = '<span class="modal-folder-label"><i class="fas fa-check"></i> In Collection</span><i class="fas fa-chevron-down" style="font-size:0.6rem;margin-left:0.25rem;"></i>';

  btn.onclick = () => {
    if (!dropdown.classList.contains('hidden')) {
      closeModalFolderDropdown();
      return;
    }

    const item = userCollection.find(c => c.id === id && c.media_type === type);
    if (!item) return;
    const folders = [{ name: 'All', value: null }, ...userFolders.filter(Boolean).map(name => ({ name, value: name }))];
    const options = folders.map(({ name, value }) => {
      const option = document.createElement('button');
      option.type = 'button';
      option.className = 'modal-folder-option-btn';
      const selected = value === (item.folder || null);
      option.classList.toggle('active', selected);
      option.setAttribute('aria-pressed', String(selected));
      option.innerHTML = value === null ? '<i class="fas fa-layer-group"></i>' : '<i class="fas fa-folder"></i>';
      option.append(name);
      option.addEventListener('click', () => {
        if (!selected) {
          item.folder = value;
          item.folder_updated_at = new Date().toISOString();
          saveUserCollection([...userCollection]);
          setUserCollection([...userCollection]);
          if (currentTab === 'collection') renderUserCollection();
          showToast(value ? `Moved to ${value}` : 'Moved to All', 'success');
        }
        closeModalFolderDropdown(true);
      });
      return option;
    });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'modal-folder-option-btn';
    remove.innerHTML = '<i class="fas fa-trash-can" aria-hidden="true"></i> Remove from Collection';
    remove.onclick = async () => {
      closeModalFolderDropdown();
      btn.disabled = true;
      unlockScroll();
      try {
        await removeFromUserCollection(id, type);
      } catch {
        showToast('Could not remove title from collection', 'error');
      } finally {
        if (isCurrentModalTitle(id, type)) {
          renderModalCollectionButton(btn, id, type);
          if (document.body.style.position !== 'fixed') lockScroll();
          btn.focus({ preventScroll: true });
        }
      }
    };
    dropdown.replaceChildren(...options, remove);
    setDisclosure(btn, dropdown, true);
    const rect = btn.getBoundingClientRect();
    const below = Math.max(0, window.innerHeight - rect.bottom - 14);
    const above = Math.max(0, rect.top - 14);
    dropdown.style.maxHeight = '';
    const openAbove = dropdown.offsetHeight > below && above > below;
    dropdown.style.maxHeight = `${openAbove ? above : below}px`;
    dropdown.style.top = `${openAbove ? rect.top - dropdown.offsetHeight - 6 : rect.bottom + 6}px`;
    dropdown.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - dropdown.offsetWidth - 8))}px`;
    (dropdown.querySelector('.active') || options[0]).focus({ preventScroll: true });
  };
}

/* Add / Remove from Collection */
export async function addToUserCollection(item, folder = null) {
  console.log('[addToUserCollection] Called with:', item, 'folder:', folder);

  if (!item || !item.id || !item.media_type) {
    console.error('[addToUserCollection] Invalid item:', item);
    showToast('Cannot add: invalid item data', 'error');
    return;
  }

  if (!Array.isArray(userCollection)) {
    console.error('[addToUserCollection] userCollection is not an array:', userCollection);
    showToast('Cannot add: collection data corrupted', 'error');
    return;
  }

  if (userCollection.some(c => c.id === item.id && c.media_type === item.media_type)) {
    showToast('Already in collection', 'info');
    return;
  }

  const title = item.title || item.name || 'Unknown';
  const year = (item.release_date || item.first_air_date || '').slice(0, 4);

  console.log('[addToUserCollection] Adding:', { id: item.id, media_type: item.media_type, title, year, folder });

  try {
    const newItem = {
      id: item.id,
      media_type: item.media_type,
      title: title,
      year: year,
      poster_path: item.poster_path || null,
      vote_average: item.vote_average || 0,
      folder: folder || null,
      folder_updated_at: new Date().toISOString(),
      added_at: new Date().toISOString()
    };

    userCollection.unshift(newItem);
    setUserCollection([...userCollection]);          // optimistic: state first
    await saveUserCollection([...userCollection]);    // cache
    await storageAddCollection(newItem);              // sync (pass normalized, not raw)
    console.log('[addToUserCollection] Saved to Supabase');

    if (currentTab === 'collection') renderUserCollection();
    if (currentTab === 'history') renderUserHistory();
    showToast(`${title} added to collection`, 'success');
  } catch (err) {
    console.error('[addToUserCollection] Save error:', err);
    showToast('Failed to add to collection', 'error');
  }
}

async function removeFromUserCollection(id, type) {
  const item = userCollection.find(c => c.id === id && c.media_type === type);
  if (!item) return;
  const confirmed = await showConfirm('Remove from Collection?', `Remove "${item.title}" from your collection? This cannot be undone.`);
  if (!confirmed) return;
  const newCollection = userCollection.filter(c => !(c.id === id && c.media_type === type));
  await saveUserCollection(newCollection);
  setUserCollection(newCollection);
  await storageRemoveCollection(id, type);
  if (currentTab === 'collection') renderUserCollection();
  showToast(`${item.title} removed from collection`, 'success');
}

/* Collection rendering */
const downloadsFolder = Symbol('downloads');

export function renderUserCollection() {
  if (!collectionGrid) return;
  const sorted = [...userCollection].sort((a, b) => new Date(b.added_at) - new Date(a.added_at));

  // Render folder tabs above the grid
  const folderTabsEl = document.getElementById('collectionFolderTabs');
  if (folderTabsEl) {
    // Build tabs: All + custom folders (no "Default")
    const customFolders = userFolders.filter(f => f);
    const allTabs = ['All', ...customFolders];

    const isDownloads = _collectionFolder === downloadsFolder;
    let tabsHtml = `<button type="button" class="folder-tab${isDownloads ? ' active' : ''}" id="downloadFolder" aria-pressed="${isDownloads}">
      <i class="fas fa-folder" aria-hidden="true"></i> Downloaded Movies</button>` + allTabs.map(folder => {
      const isActive = (_collectionFolder === folder) || (folder === 'All' && !_collectionFolder);
      const count = folder === 'All'
        ? sorted.length
        : sorted.filter(item => item.folder === folder).length;
      return `<button type="button" class="folder-tab ${isActive ? 'active' : ''}" aria-pressed="${isActive}" data-folder="${escapeAttribute(folder)}">${escapeHtml(folder)} <span class="folder-count">${count}</span></button>`;
    }).join('');

    // Inline create-folder form or + button
    if (_creatingFolder) {
      tabsHtml += `
        <div class="folder-tab folder-tab-create">
          <input type="text" id="newFolderInput" aria-label="Folder name" placeholder="Folder name..." maxlength="24" autocomplete="off">
          <button id="saveNewFolderBtn" aria-label="Create folder" title="Create"><i class="fas fa-check"></i></button>
          <button id="cancelNewFolderBtn" aria-label="Cancel new folder" title="Cancel"><i class="fas fa-times"></i></button>
        </div>`;
    } else {
      tabsHtml += `<button class="folder-tab folder-tab-new" id="addFolderBtn"><i class="fas fa-plus" aria-hidden="true"></i> New folder</button>`;
    }

    folderTabsEl.innerHTML = tabsHtml;
    document.getElementById('downloadFolder').onclick = () => {
      _collectionFolder = downloadsFolder;
      renderUserCollection();
      document.getElementById('downloadFolder').focus();
    };

    folderTabsEl.querySelectorAll('.folder-tab[data-folder]').forEach(tab => {
      tab.addEventListener('click', () => {
        const folder = tab.dataset.folder;
        _collectionFolder = folder === 'All' ? null : folder;
        renderUserCollection();
        [...folderTabsEl.querySelectorAll('button[data-folder]')].find(button => button.dataset.folder === folder)?.focus();
      });
    });

    if (_creatingFolder) {
      const input = document.getElementById('newFolderInput');
      const saveBtn = document.getElementById('saveNewFolderBtn');
      const cancelBtn = document.getElementById('cancelNewFolderBtn');

      if (input) {
        input.focus();
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') saveNewFolder(input.value.trim());
          if (e.key === 'Escape') cancelNewFolder();
        });
      }
      saveBtn?.addEventListener('click', () => saveNewFolder(input?.value.trim() || ''));
      cancelBtn?.addEventListener('click', cancelNewFolder);
    } else {
      const addFolderBtn = document.getElementById('addFolderBtn');
      if (addFolderBtn) {
        addFolderBtn.onclick = () => {
          _creatingFolder = true;
          renderUserCollection();
        };
      }
    }
  }

  const showDownloads = _collectionFolder === downloadsFolder;
  document.getElementById('downloadsFolderContent').hidden = !showDownloads;
  collectionGrid.classList.toggle('hidden', showDownloads);
  if (showDownloads) {
    document.getElementById('collectionTitleCount').textContent = 'Downloads saved on this device';
    void renderMovieDownloads();
    return;
  }
  // Filter by selected folder
  const filtered = _collectionFolder
    ? sorted.filter(item => item.folder === _collectionFolder)
    : sorted;
  const count = document.getElementById('collectionTitleCount');
  if (count) count.textContent = `${filtered.length} ${filtered.length === 1 ? 'title' : 'titles'}`;

  if (filtered.length === 0) {
    collectionGrid.innerHTML = `
      <div class="empty-state">
        <i class="fas fa-layer-group"></i>
        <h3>${_collectionFolder ? `No titles in ${escapeHtml(_collectionFolder)}` : sorted.length ? 'No titles match this filter' : 'Your collection is empty'}</h3>
        <p>${sorted.length ? 'Choose another folder.' : 'Save movies and shows as you browse.'}</p>
      </div>`;
    return;
  }

  collectionGrid.innerHTML = filtered.map((item, index) => {
    const isSpotlight = index === 0;
    const poster = item.poster_path ? `${IMG_BASE}${isSpotlight ? 'w500' : 'w300'}${item.poster_path}` : '';
    const title = item.title || 'Untitled';
    const rating = Number(item.vote_average);
    const ratingLabel = rating > 0 && rating <= 10 ? rating.toFixed(1) : '';
    const metadata = [item.year, item.media_type === 'tv' ? 'Series' : 'Movie'].filter(Boolean).join(' · ');
    const description = [metadata, ratingLabel && `Rating ${ratingLabel} out of 10`].filter(Boolean).join(', ');
    const prog = item.media_type === 'tv' ? watchProgress[String(item.id)] : null;

    // Progress bar for items with watch progress (same as Continue)
    let progressBar = '';
    if (prog && prog.episodeRuntime) {
      const elapsed = prog.elapsedMinutes || 0;
      const runtime = prog.episodeRuntime;
      const pct = Math.min(Math.round((elapsed / runtime) * 100), 100);
      progressBar = `
        <span class="card-progress-bar-wrap" aria-hidden="true">
          <span class="card-progress-bar" style="width:${pct}%"></span>
        </span>`;
    }

    return `
      <button type="button" class="grid-item${isSpotlight ? ' collection-spotlight' : ''}" data-id="${escapeAttribute(item.id)}" data-type="${escapeAttribute(item.media_type)}" aria-label="${escapeAttribute(`Open ${title}`)}" aria-description="${escapeAttribute(description)}">
        <span class="item-poster">
          <span class="collection-art-fallback" aria-hidden="true"><i class="fas fa-film"></i></span>
          ${poster ? `<img src="${escapeAttribute(poster)}" alt="" loading="${isSpotlight ? 'eager' : 'lazy'}" onerror="this.remove()">` : ''}
        </span>
        <span class="collection-title-reveal" aria-hidden="true">
          <span class="collection-title-details">
            <span class="collection-title-name"><span class="title-text-fallback">${escapeHtml(title)}</span></span>
            <span class="collection-title-meta">
              ${ratingLabel ? `<span><i class="fas fa-star"></i> ${ratingLabel}</span>` : ''}
              <span>${escapeHtml(metadata)}</span>
            </span>
          </span>
        </span>
        ${progressBar}
      </button>`;
  }).join('');

  const spotlight = collectionGrid.querySelector('.collection-spotlight');
  const featured = filtered[0];
  if (spotlight && ['movie', 'tv'].includes(featured.media_type) && /^\d+$/.test(featured.id)) {
    void fetchWithAuth(`${BASE_URL}/${featured.media_type}/${featured.id}?language=en-US`).then(item => {
      if (!spotlight.isConnected || !/^\/[\w-]+\.(?:jpg|jpeg|png|webp)$/i.test(item.backdrop_path || '')) return;
      const backdrop = document.createElement('img');
      backdrop.alt = '';
      backdrop.decoding = 'async';
      backdrop.addEventListener('load', () => {
        if (!spotlight.isConnected) return;
        const art = spotlight.querySelector('.item-poster');
        const poster = art.querySelector('img');
        if (poster) poster.replaceWith(backdrop);
        else art.querySelector('.collection-art-fallback').after(backdrop);
        spotlight.classList.add('has-backdrop');
      }, { once: true });
      backdrop.src = IMG_BASE + 'w780' + item.backdrop_path;
    }).catch(() => {});
  }
  collectionGrid.querySelectorAll('.grid-item').forEach(card => {
    addTitleArtwork(card.querySelector('.collection-title-name'), card.dataset.type, card.dataset.id, { priority: 'tile' });
    card.addEventListener('click', () => {
      void openItemModal(Number(card.dataset.id), card.dataset.type);
    });
  });
}

async function saveNewFolder(name) {
  if (!name) {
    cancelNewFolder();
    return;
  }
  const cleanName = name.trim();
  if (!cleanName) {
    cancelNewFolder();
    return;
  }
  if (userFolders.includes(cleanName) || cleanName.toLowerCase() === 'all') {
    showToast('Folder already exists', 'error');
    return;
  }
  const nextFolders = [...userFolders, cleanName];
  await saveUserFolders(nextFolders);
  setUserFolders(nextFolders);
  _creatingFolder = false;
  _collectionFolder = cleanName;
  renderUserCollection();
  showToast(`Folder "${cleanName}" created`, 'success');
}

function cancelNewFolder() {
  _creatingFolder = false;
  renderUserCollection();
}

export async function addToUserHistory(item) {
  if (!item || !item.id || !item.media_type) return;

  let historyItem = item;
  if (!historyItem.title && !historyItem.name) {
    try {
      const data = await fetchWithAuth(`${BASE_URL}/${item.media_type}/${item.id}?language=en-US`);
      historyItem = { ...data, media_type: item.media_type };
    } catch (err) {
      historyItem = { ...item };
    }
  }

  const title = historyItem.title || historyItem.name || 'Unknown';
  const year = (historyItem.release_date || historyItem.first_air_date || '').slice(0, 4);

  const newItem = {
    id: item.id,
    media_type: item.media_type,
    title,
    year,
    poster_path: historyItem.poster_path || null,
    vote_average: historyItem.vote_average || 0,
    watched_at: new Date().toISOString()
  };
  await storageAddHistory(newItem);
  if (currentTab === 'history') renderUserHistory();
}

async function removeFromUserHistory(id, type) {
  const item = userHistory.find(h => h.id === id && h.media_type === type);
  if (!item) return;
  const confirmed = await showConfirm('Remove from History?', `Remove "${item.title}" from your history?`);
  if (!confirmed) return;
  await storageRemoveHistory(id, type);

  if (currentTab === 'home') void loadContinueWatching();

  if (currentTab === 'history') renderUserHistory();
  showToast(`${item.title} removed from history`, 'success');
}

function getSortedUserHistory() {
  const sorted = [...userHistory];
  const sort = historySort?.value || 'date-desc';
  switch (sort) {
    case 'date-desc': sorted.sort((a, b) => new Date(b.watched_at) - new Date(a.watched_at)); break;
    case 'date-asc': sorted.sort((a, b) => new Date(a.watched_at) - new Date(b.watched_at)); break;
    case 'title-asc': sorted.sort((a, b) => a.title.localeCompare(b.title)); break;
    case 'title-desc': sorted.sort((a, b) => b.title.localeCompare(a.title)); break;
    case 'rating-desc': sorted.sort((a, b) => (b.vote_average || 0) - (a.vote_average || 0)); break;
  }
  return sorted;
}

export function renderUserHistory() {
  if (!historyGrid) return;
  const sorted = getSortedUserHistory();

  if (sorted.length === 0) {
    historyGrid.innerHTML = `
      <div class="empty-state">
        <i class="fas fa-clock-rotate-left"></i>
        <h3>Your history is empty</h3>
        <p>Start watching to build your history</p>
      </div>`;
    return;
  }

  historyGrid.innerHTML = sorted.map(item => {
    const poster = item.poster_path ? `${IMG_BASE}w300${item.poster_path}` : '';
    const rating = item.vote_average != null ? item.vote_average.toFixed(1) : 'N/A';
    const isInCollection = userCollection.some(c => c.id === item.id && c.media_type === item.media_type);
    const prog = item.media_type === 'tv' ? watchProgress[String(item.id)] : null;
    return `
      <div class="grid-item" data-id="${item.id}" data-type="${item.media_type}">
        <div class="item-poster">
          <img src="${poster}" alt="${item.title}" loading="lazy" onerror="this.style.display='none'">
          <span class="type-badge">${item.media_type === 'movie' ? 'Movie' : 'TV'}</span>
          ${progressBadge}
          <div class="item-overlay">
            <div class="item-actions">
              <button class="item-action-btn watch-btn" data-id="${item.id}" data-type="${item.media_type}" title="Watch Now"><i class="fas fa-play"></i></button>
              <button class="item-action-btn collection-btn" data-id="${item.id}" data-type="${item.media_type}" title="Save to Collection" ${isInCollection ? 'disabled' : ''}><i class="fas ${isInCollection ? 'fa-check' : 'fa-plus'}"></i></button>
              <button class="item-action-btn delete-btn" data-id="${item.id}" data-type="${item.media_type}" title="Remove from History"><i class="fas fa-trash"></i></button>
            </div>
          </div>
        </div>
        <div class="item-info">
          <div class="item-title">${item.title}</div>
          <div class="item-meta">
            <span class="item-rating"><i class="fas fa-star"></i> ${rating}</span>
            <span class="item-year">${item.year || ''}</span>
          </div>
        </div>
      </div>`;
  }).join('');

  historyGrid.querySelectorAll('.watch-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openPlayer(parseInt(btn.dataset.id), btn.dataset.type);
    });
  });

  historyGrid.querySelectorAll('.collection-btn').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (btn.disabled) return;
      const id = parseInt(btn.dataset.id);
      const type = btn.dataset.type;
      const item = userHistory.find(h => h.id === id && h.media_type === type);
      if (!item) return;
      addToUserCollection(item);
      btn.innerHTML = '<i class="fas fa-check"></i>';
      btn.disabled = true;
    });
  });

  historyGrid.querySelectorAll('.delete-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      removeFromUserHistory(parseInt(btn.dataset.id), btn.dataset.type);
    });
  });
}
