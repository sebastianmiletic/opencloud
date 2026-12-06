import { fireTV, nativeFireTV } from './fire-tv.js';
import { setAccountMenu } from './accessibility.js';
import { fetchWithAuth } from './api.js';
import { BASE_URL, HERO_SLIDE_DURATION, IMG_BASE } from './config.js';
import { isElectron, isTauri, openExternal } from './desktop.js';
import { userCollection } from './state.js';
import { genreDiscoverParams, searchGenre } from './genre-search.js';
import { mergeSearchTitles, normalizeSearchText, rankSearchTitles, searchCollectionId } from './search-ranking.js';
import { addTitleArtwork, warmTitleArtwork } from './title-art.js';
import { appleTitleMetadata, loadAppleTitleDetails } from './apple-title-details.js';
import { backdropTint } from './hero.js';
import { showToast } from './utils.js';

const watchApps = {
  netflix: { ids: [8, 1796, 175], name: 'Netflix', network: 213, originalsCompanies: '11073|178464|185004|198834|145174|171251', featured: 'Popular movies', series: 'Popular series' },
  prime: { ids: [119, 2100], name: 'Prime Video', network: 1024, featured: 'Movies included with Prime', series: 'Series included with Prime' },
  disney: { ids: [337], name: 'Disney+', network: 2739, featured: 'Popular movies', series: 'Popular series' },
  hbo: { ids: [1899], name: 'HBO Max', network: '49|3186', featured: 'Movies on HBO Max', series: 'Series on HBO Max' },
  apple: { ids: [350], name: 'Apple TV+', network: 2552, originalsCompanies: '194232', featured: 'Movies on Apple TV+', series: 'Series on Apple TV+' }
};

const primeChannels = {
  max: { name: 'Max', ids: [1825], network: 3186, originals: 'Max Originals' },
  paramount: { name: 'Paramount+', ids: [582], network: 4330, originals: 'Paramount+ Originals' }
};

const hboSportsCoverage = {
  US: {
    name: 'Sports on HBO Max',
    plan: 'Live sports with Standard or Premium.',
    leagues: ['MLB', 'NHL', 'NCAA', 'U.S. Soccer', 'Tennis', 'Cycling'],
    url: 'https://www.hbomax.com/sports',
    details: 'https://help.hbomax.com/us/answer/detail/000002560'
  },
  GB: {
    name: 'TNT Sports',
    plan: 'Live coverage with a TNT Sports subscription.',
    leagues: ['UEFA Champions League', 'Premier League', 'FA Cup', 'Rugby', 'MotoGP', 'UFC'],
    url: 'https://www.hbomax.com/gb/en/bundle/tnt-sports',
    details: 'https://help.hbomax.com/gb/answer/detail/000002560'
  },
  BR: {
    name: 'Football on HBO Max',
    plan: 'Live UEFA Champions League and select Paulistão fixtures.',
    leagues: ['UEFA Champions League', 'Paulistão'],
    url: 'https://www.hbomax.com/br/pt/sports/champions-league',
    details: 'https://help.hbomax.com/br/answer/detail/000002560'
  },
  FR: {
    name: 'Eurosport on HBO Max',
    plan: 'Live coverage with the Sports add-on.',
    leagues: ['Eurosport 1', 'Eurosport 2', 'Cycling', 'Tennis', 'Motorsport'],
    url: 'https://www.hbomax.com/fr/fr/sports',
    details: 'https://help.hbomax.com/fr-fr/answer/detail/000002560'
  },
  PT: {
    name: 'Eurosport on HBO Max',
    plan: 'Live coverage with the Sports add-on.',
    leagues: ['Eurosport 1', 'Eurosport 2', 'Cycling', 'Tennis', 'Motorsport'],
    url: 'https://www.hbomax.com/pt/pt/sports',
    details: 'https://help.hbomax.com/pt/answer/detail/000002560'
  }
};

export function watchRegion(locale = navigator.language, zone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  if (zone?.startsWith('Australia/')) return 'AU';
  const localeRegion = locale?.match(/^[a-z]{2,3}(?:-[a-z]{4})?-([a-z]{2})(?:-|$)/i)?.[1]?.toUpperCase();
  try { return new Intl.Locale(locale).region || 'US'; }
  catch { return localeRegion || 'US'; }
}

const titleTypes = ['movie', 'tv'];
const browseModes = ['all', 'apple-plus', 'movie', 'tv', 'originals'];
const expandedCatalogs = ['netflix', 'disney'];
const providerIntros = {
  apple: new URL('../assets/watch-apps/intros/apple-tv.mp4', import.meta.url).href,
  hbo: new URL('../assets/watch-apps/intros/hbo-max.mp4', import.meta.url).href,
  netflix: fireTV ? new URL('../assets/watch-apps/intros/netflix-hd.mp4', import.meta.url).href
    : new URL('../assets/watch-apps/intros/netflix.mp4', import.meta.url).href,
  disney: fireTV ? new URL('../assets/watch-apps/intros/disney-plus-hd.mp4', import.meta.url).href
    : new URL('../assets/watch-apps/intros/disney-plus.mp4', import.meta.url).href,
  prime: fireTV ? new URL('../assets/watch-apps/intros/prime-video-hd.mp4', import.meta.url).href
    : new URL('../assets/watch-apps/intros/prime-video.mp4', import.meta.url).href
};
const primeIntro6k = new URL('../assets/watch-apps/intros/prime-video-6k.mp4', import.meta.url).href;
const catalogPageLimit = 500;
// TMDB limits each discovery query to 500 pages. Prime Australia's movies
// exceed that limit, so use non-overlapping release-date ranges.
const primeAustraliaMovieRanges = [
  { 'primary_release_date.lte': '2012-12-31' },
  { 'primary_release_date.gte': '2013-01-01', 'primary_release_date.lte': '2020-12-31' },
  { 'primary_release_date.gte': '2021-01-01' }
];
const browseShelves = [
  'Action & Adventure', 'Comedy', 'Science Fiction & Fantasy', 'Drama', 'Animation', 'Family',
  'Crime', 'Mystery', 'Thriller', 'Horror', 'Romance', 'Documentary', 'History', 'War', 'Western'
];
const franchiseShelves = [
  ['Star Wars', { collections: [10], studios: { tv: '1' }, omit: /indiana jones|willow/i }],
  ['Marvel', { studios: { movie: '420', tv: '420|7505' } }],
  ['Avengers', { collections: [86311], keywords: { tv: '180547' }, include: /avengers/i }],
  ['Harry Potter', { collections: [1245, 435259] }],
  ['The Hunger Games', { collections: [131635] }],
  ['Jurassic Park', { collections: [328] }],
  ['The Lord of the Rings', { collections: [119], include: /lord of the rings/i }]
];
const shelfMinimum = 9;
const shelfLimit = 20;
const endgameId = 299534;

function titleKey(item) {
  return `${item.media_type}:${item.id}`;
}

function distinctTitles(titles) {
  const seen = new Set();
  return titles.filter(item => {
    const key = titleKey(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function newReleases(catalog) {
  const today = new Date().toISOString().slice(0, 10);
  return catalog.filter(item => {
    const date = item.release_date || item.first_air_date;
    return date && date <= today;
  }).sort((a, b) => (b.release_date || b.first_air_date).localeCompare(a.release_date || a.first_air_date));
}

const hboShelves = [
  ['Action', [28, 10759], true],
  ['Science Fiction', [878, 10765], false],
  ['Animation', [16], true],
  ['Horror', [27], true],
  ['Romance', [10749], true]
];

async function catalogRequest(url, fresh = false, retryTransient = false) {
  let timeout;
  return Promise.race([
    fetchWithAuth(url, { fresh }).catch(async error => {
      if (!retryTransient || ![429, 502, 503, 504].includes(error.status)) throw error;
      await new Promise(resolve => setTimeout(resolve, 650));
      return fetchWithAuth(url, { fresh });
    }),
    new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('Catalog request timed out')), 12000); })
  ]).finally(() => clearTimeout(timeout));
}

async function availableTitles(results, type, providerIds, region, isCurrent, fresh, onMatch) {
  const candidates = results.filter(item => Number.isSafeInteger(item.id));
  const matches = [];
  let incomplete = false;
  const concurrency = onMatch ? 8 : 5;
  for (let i = 0; i < candidates.length && isCurrent(); i += concurrency) {
    const batch = await Promise.allSettled(candidates.slice(i, i + concurrency).map(async item => {
      const data = await catalogRequest(`${BASE_URL}/${type}/${item.id}/watch/providers`, fresh, true);
      if (!data?.results) throw new Error('Availability unavailable');
      const match = data.results[region]?.flatrate?.some(({ provider_id }) => providerIds.includes(provider_id));
      if (match && isCurrent()) onMatch?.(item);
      return match ? item : null;
    }));
    for (const result of batch) {
      if (result.status === 'rejected') incomplete = true;
      else if (result.value) matches.push(result.value);
    }
    if (incomplete) break;
  }
  return { matches, incomplete };
}

function catalogUrl({ ids, network, originalsCompanies }, type, page, region, { companies, originals }, dates = {}) {
  const params = new URLSearchParams({
    with_watch_providers: ids.join('|'), watch_region: region, with_watch_monetization_types: 'flatrate',
    include_adult: 'false', language: 'en-US', sort_by: 'popularity.desc', page, ...dates
  });
  if (companies || (originals && type === 'movie' && originalsCompanies)) {
    params.set('with_companies', companies || originalsCompanies);
  }
  if (originals && type === 'tv') params.set('with_networks', network);
  return `${BASE_URL}/discover/${type}?${params}`;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function icon(name) {
  const node = element('i', `fas fa-${name}`);
  node.setAttribute('aria-hidden', 'true');
  return node;
}

function art(path, size) {
  return /^\/[\w-]+\.(?:jpe?g|png|webp)$/i.test(path || '') ? IMG_BASE + size + path : '';
}

function titleOf(item) {
  return item.title || item.name || 'Untitled';
}

function hboLink(label, url) {
  const link = element('a', 'provider-action', label);
  link.href = url;
  if (!nativeFireTV) link.target = '_blank';
  link.rel = 'noopener noreferrer';
  if (isElectron() || isTauri()) link.onclick = event => {
    event.preventDefault();
    void openExternal(url).catch(() => showToast('Could not open HBO Max', 'error'));
  };
  return link;
}

export function initProviderBrowse({ navigate, preview, play, save, resume, recommend, resumeTarget }) {
  const view = document.getElementById('providerView');
  const entry = document.getElementById('watchApps');
  const heading = document.getElementById('providerTitle');
  const spotlight = document.getElementById('providerSpotlight');
  const status = document.getElementById('providerStatus');
  const loading = document.getElementById('providerLoading');
  const rows = document.getElementById('providerRows');
  const retryButton = document.getElementById('providerRetry');
  const pageEnd = document.getElementById('providerPageEnd');
  const shelves = new Map();
  const originals = document.getElementById('providerOriginals');
  const sportsPanel = document.getElementById('providerSportsPanel');
  const searchButton = document.getElementById('providerSearch');
  const listButton = document.getElementById('providerList');
  const inlineSearch = document.getElementById('providerInlineSearch');
  const inlineForm = document.getElementById('providerInlineForm');
  const inlineQuery = document.getElementById('providerInlineQuery');
  const searchContent = document.getElementById('providerSearchContent');
  const searchRows = document.getElementById('providerSearchRows');
  const searchShelves = new Map();
  const navLabels = [
    [view.querySelector('.provider-nav-links [data-provider-type="tv"] span'), 'Series', 'TV Shows'],
    [listButton.querySelector('span'), 'My List', 'Saved']
  ];
  const inlineStatus = document.getElementById('providerInlineStatus');
  const inlineRetry = document.getElementById('providerInlineRetry');
  const searchEnd = document.getElementById('providerSearchEnd');
  const navLinks = view.querySelector('.provider-nav-links');
  const channelGroup = document.getElementById('primeChannels');
  const primeHome = channelGroup.querySelector('button');
  const tabs = [...navLinks.querySelectorAll('[data-provider-type]')];
  const moviesTab = navLinks.querySelector('[data-provider-type="movie"]');
  const seriesTab = navLinks.querySelector('[data-provider-type="tv"]');
  const brandShelf = document.getElementById('providerBrands');
  const brands = [...view.querySelectorAll('[data-provider-brand]')];
  const brandVideos = [...brandShelf.querySelectorAll('video')];
  const regionNames = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;
  const resumeSection = document.getElementById('providerResume');
  const resumeRow = document.getElementById('providerResumeRow');
  const picksSection = document.getElementById('providerPicks');
  const upNext = document.getElementById('providerUpNext');
  const applePlus = document.getElementById('providerApplePlus');
  const homeLabel = navLinks.querySelector('[data-provider-type="all"] span');
  const accountMenu = document.querySelector('#accountBtn').closest('.account-menu');
  const accountHome = accountMenu.parentElement;
  const accountSlot = document.getElementById('providerAccountSlot');
  const hboAccountLinks = document.getElementById('hboAccountLinks');
  const espnView = document.getElementById('espnView');
  const espnAccountSlot = document.getElementById('espnAccountSlot');
  const launch = document.getElementById('providerLaunch');
  const introVideo = document.getElementById('providerIntroVideo');
  const covered = [view.querySelector('.provider-navigation'), view.querySelector('.provider-main')];
  const main = covered[1];
  const browseContent = [spotlight, rows.closest('.provider-shelves')];
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const visibleBrandVideos = new Set();
  const brandObserver = new IntersectionObserver(entries => {
    for (const { target, intersectionRatio } of entries) {
      if (intersectionRatio >= 0.15) visibleBrandVideos.add(target);
      else visibleBrandVideos.delete(target);
    }
    updateBrandPlayback();
  }, { threshold: 0.15 });
  for (const video of brandVideos) {
    brandObserver.observe(video);
    video.addEventListener('playing', () => video.classList.add('is-playing'));
    video.addEventListener('pause', () => video.classList.remove('is-playing'));
    video.addEventListener('error', () => video.classList.remove('is-playing'));
  }
  document.addEventListener('visibilitychange', updateBrandPlayback);
  function updateBrandPlayback() {
    const allowMotion = !brandShelf.hidden && !view.hasAttribute('data-searching') && launch.hidden && !document.hidden && !reducedMotion.matches
      && !view.classList.contains('hidden');
    for (const video of brandVideos) {
      if (allowMotion && visibleBrandVideos.has(video)) {
        if (video.paused) void video.play().catch(() => {});
      } else if (!video.paused) {
        video.pause();
      }
    }
  }
  let intro;
  let canPlayPrime6k = false;
  if (!fireTV && navigator.mediaCapabilities?.decodingInfo) {
    void navigator.mediaCapabilities.decodingInfo({
      type: 'file',
      video: {
        contentType: 'video/mp4; codecs="av01.0.17M.08"',
        width: 6144,
        height: 3456,
        bitrate: 9000000,
        framerate: 60
      }
    }).then(({ supported, smooth, powerEfficient }) => {
      canPlayPrime6k = supported && smooth && powerEfficient;
    }).catch(() => {});
  }
  const region = watchRegion();
  const regionLabel = regionNames?.of(region) || region;
  let current;
  let mode;
  let appleNavHover;
  let cancelReturnToTop;
  let featuredTimer;
  let featuredKey;
  let featuredSignature;
  let featuredResume;
  let featuredEndgame;
  let featuredLatest = [];
  let heroBackdrop;
  let inlineRun = 0;
  let inlineTimer;
  let inlinePage;
  let inlineMatches;
  let inlineBusy = false;
  const cachedPages = new Map();
  const searchIndexes = new Map();
  let supplementalRows = new Map();
  let searchIndex;
  const savedMembership = new Map();
  let personalRun = 0;
  let recommended;
  let brand;
  let page;
  let lastPage;
  let generation = 0;
  let items;
  let primeAustralia;
  let primeRanking;
  let appleResumeKeys = new Set();
  let primeMoviePages;
  let library;
  let busyGeneration = -1;
  let failed = false;
  let canPage = false;
  let observingPageEnd = false;
  const pageObserver = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) loadNext();
  }, { rootMargin: '0px 0px 320px' });

  function showCatalogError(run) {
    if (run !== generation || view.classList.contains('hidden')) return;
    loading.hidden = true;
    view.setAttribute('aria-busy', 'false');
    status.textContent = 'Titles could not load. Try again.';
    retryButton.hidden = retryButton.disabled = false;
    failed = true;
    busyGeneration = -1;
  }

  function loadNext() {
    if (canPage && searchContent.hidden && launch.hidden && !view.classList.contains('hidden')) {
      const run = generation;
      void load().catch(() => showCatalogError(run));
    }
  }

  window.addEventListener('scroll', () => {
    if (canPage && !view.classList.contains('hidden') && pageEnd.getBoundingClientRect().top <= innerHeight + 320) loadNext();
  }, { passive: true });

  function observePageEnd(refresh = false) {
    const observe = canPage && searchContent.hidden && launch.hidden;
    if (observe === observingPageEnd && !refresh) return;
    pageObserver.unobserve(pageEnd);
    if (observe) pageObserver.observe(pageEnd);
    observingPageEnd = observe;
  }

  function clearShelves() {
    shelves.clear();
    rows.replaceChildren();
    canPage = false;
    retryButton.hidden = true;
    observePageEnd();
  }

  function stopIntro(restoreFocus = true) {
    const wasPlaying = !launch.hidden;
    if (intro) {
      clearTimeout(intro.timeout);
      intro.controller.abort();
      intro = null;
    }
    launch.hidden = true;
    view.removeAttribute('data-launching');
    for (const section of covered) section.inert = false;
    if (wasPlaying) {
      introVideo.pause();
      introVideo.removeAttribute('src');
      introVideo.load();
    }
    updateBrandPlayback();
    if (restoreFocus && wasPlaying) observePageEnd(true);
    if (restoreFocus && wasPlaying && !view.classList.contains('hidden')) {
      animateCatalogPage();
      heading.focus({ preventScroll: true });
    }
  }

  function startIntro(app) {
    const standard = providerIntros[app];
    if (!standard || reducedMotion.matches) return false;
    const largeDisplay = screen.width * devicePixelRatio >= 2880;
    const prefer6k = app === 'prime' && canPlayPrime6k && largeDisplay && !navigator.connection?.saveData;
    const controller = new AbortController();
    const session = intro = { controller, timeout: null, position: 0 };
    let source;
    let started = false;
    const finish = () => { if (intro === session) stopIntro(); };
    const options = { signal: controller.signal, once: true };
    function handleFailure() {
      if (intro !== session) return;
      if (!started && source === primeIntro6k) playClip(standard);
      else finish();
    }
    function playClip(src) {
      source = src;
      clearTimeout(session.timeout);
      session.timeout = setTimeout(handleFailure, 2500);
      introVideo.src = src;
      void introVideo.play().catch(() => {
        if (source === src) handleFailure();
      });
    }
    introVideo.addEventListener('ended', finish, options);
    introVideo.addEventListener('error', handleFailure, { signal: controller.signal });
    introVideo.addEventListener('playing', () => {
      started = true;
      clearTimeout(session.timeout);
      session.timeout = setTimeout(finish, 8500);
    }, options);
    introVideo.addEventListener('timeupdate', () => {
      if (intro !== session || !started || introVideo.currentTime <= session.position) return;
      session.position = introVideo.currentTime;
      clearTimeout(session.timeout);
      session.timeout = setTimeout(finish, 8500);
    }, { signal: controller.signal });
    launch.dataset.introApp = app;
    launch.setAttribute('aria-label', `${watchApps[app].name} intro`);
    view.setAttribute('data-launching', '');
    launch.hidden = false;
    for (const section of covered) section.inert = true;
    updateBrandPlayback();
    introVideo.muted = false;
    playClip(prefer6k ? primeIntro6k : standard);
    return true;
  }

  launch.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      stopIntro();
    }
  });
  reducedMotion.addEventListener('change', event => {
    if (event.matches) stopIntro();
    updateBrandPlayback();
  });

  function showHboSports() {
    const coverage = hboSportsCoverage[region];
    const title = element('h3', '', coverage?.name || 'Live Sports');
    title.id = 'providerSportsTitle';
    const summary = element('p', '', coverage?.plan ||
      `OpenCloud has no HBO Max live sports connection for ${regionLabel}.`);
    const actions = element('div', 'provider-hero-actions');
    sportsPanel.replaceChildren(title, summary);
    if (coverage) {
      const leagues = element('ul', 'provider-sports-leagues');
      leagues.append(...coverage.leagues.map(league => element('li', '', league)));
      sportsPanel.append(leagues);
      actions.append(hboLink('Open HBO Max Sports', coverage.url), hboLink('Coverage and plans', coverage.details));
    } else {
      const url = region === 'AU' ? 'https://www.hbomax.com/au/en' : 'https://www.hbomax.com/';
      actions.append(hboLink('Open HBO Max', url));
    }
    sportsPanel.append(actions);
    status.textContent = '';
    view.setAttribute('aria-busy', 'false');
  }

  function landingMode(type = mode) {
    return type === 'all' || type === 'apple-plus';
  }

  function updateAppleNavHighlight() {
    if (current !== 'apple' || view.classList.contains('hidden')) return;
    const target = appleNavHover || navLinks.querySelector('button:focus-visible') ||
      navLinks.querySelector('button[aria-pressed="true"]:not([hidden])');
    if (!target) return;
    const rail = navLinks.getBoundingClientRect();
    const button = target.getBoundingClientRect();
    navLinks.parentElement.style.setProperty('--apple-nav-width', `${rail.width}px`);
    if (!button.width) return;
    navLinks.style.setProperty('--apple-highlight-x', `${button.left - rail.left + navLinks.scrollLeft}px`);
    navLinks.style.setProperty('--apple-highlight-width', `${button.width}px`);
    navLinks.querySelector('.apple-nav-highlighted')?.classList.remove('apple-nav-highlighted');
    target.classList.add('apple-nav-highlighted');
  }

  navLinks.addEventListener('pointerover', event => {
    if (current !== 'apple' || event.pointerType !== 'mouse') return;
    appleNavHover = event.target.closest('button');
    updateAppleNavHighlight();
  });
  navLinks.addEventListener('pointerleave', () => {
    appleNavHover = null;
    updateAppleNavHighlight();
  });
  navLinks.addEventListener('focusin', updateAppleNavHighlight);
  navLinks.addEventListener('focusout', () => queueMicrotask(updateAppleNavHighlight));
  const navResize = new ResizeObserver(updateAppleNavHighlight);
  navResize.observe(navLinks);

  function syncHboHeroFade() {
    if (current !== 'hbo' || view.classList.contains('hidden') || !spotlight.childElementCount) return;
    const shelves = [...main.querySelectorAll('.provider-shelves:not(.hidden) .provider-shelf')]
      .filter(section => section.getClientRects().length);
    const first = shelves[0]?.getBoundingClientRect();
    const next = shelves[1]?.getBoundingClientRect();
    const hero = spotlight.getBoundingClientRect();
    const end = first ? Math.min(first.bottom + 24, next?.top ?? Infinity) : hero.bottom;
    spotlight.style.setProperty('--hbo-hero-tail', `${Math.max(0, Math.round(end - hero.bottom))}px`);
  }

  const hboHeroResize = new ResizeObserver(syncHboHeroFade);
  for (const section of [spotlight, resumeSection, picksSection, rows]) hboHeroResize.observe(section);

  function spotlightImage(item) {
    return art(item.backdrop_path, fireTV ? 'w1280' : 'original') || art(item.poster_path, 'w780');
  }

  function makeSpotlight(item, container = spotlight) {
    const hero = element('div', 'provider-hero');
    const image = spotlightImage(item);
    if (image) {
      const fallback = art(item.backdrop_path, 'w780') || art(item.poster_path, 'w342');
      const layers = [image, fallback].filter(Boolean).map(src => `url("${src}")`);
      if (current === 'hbo') hero.style.setProperty('--provider-backdrop', layers.join(', '));
      else hero.style.backgroundImage = layers.join(', ');
    }
    const title = titleOf(item);
    if (current === 'apple') {
      const hit = element('button', 'apple-hero-hit');
      hit.type = 'button';
      hit.setAttribute('aria-label', `Open ${title}`);
      hit.onclick = () => void preview(item.id, item.media_type, 'apple');
      const artwork = element('div', 'apple-hero-art');
      artwork.style.backgroundImage = hero.style.backgroundImage;
      hero.style.removeProperty('background-image');
      const copy = element('div', 'apple-hero-copy');
      const name = element('h3', 'provider-hero-title');
      name.append(element('span', 'title-text-fallback', title));
      const meta = element('div', 'apple-hero-meta');
      const genres = element('span');
      const cert = element('span', 'apple-certification');
      cert.hidden = true;
      meta.append(genres, cert);
      const overview = element('p', 'apple-hero-overview', item.overview);
      overview.hidden = !item.overview;
      copy.append(name, meta, overview);
      hero.append(artwork, hit, copy);
      mountSpotlight(hero, container);
      addTitleArtwork(name, item.media_type, item.id);
      void loadAppleTitleDetails(item.media_type, item.id).then(data => {
        if (!copy.isConnected) return;
        const metadata = appleTitleMetadata(data, item.media_type, region);
        genres.textContent = metadata.genres;
        cert.textContent = metadata.certification;
        cert.hidden = !metadata.certification;
        if (data.overview) {
          overview.textContent = data.overview;
          overview.hidden = false;
        }
      }).catch(() => {});
      const reflection = art(item.backdrop_path, 'w780');
      main.style.setProperty('--apple-reflection', reflection ? `url("${reflection}")` : 'none');
      void backdropTint(item.backdrop_path).then(colors => {
        if (current !== 'apple' || !hero.isConnected || hero.classList.contains('provider-hero-outgoing')) return;
        main.style.setProperty('--hero-art-color', colors?.left || colors?.right || '');
        main.style.setProperty('--hero-secondary-color', colors?.right || colors?.left || '');
      });
      return;
    }
    const copy = element('div', 'provider-hero-copy');
    const name = element('h3', 'provider-hero-title');
    name.append(element('span', 'title-text-fallback', title));
    const date = item.release_date || item.first_air_date;
    const rating = Number(item.vote_average);
    const metadata = element('div', 'provider-hero-meta');
    if (current === 'netflix' && rating > 0) {
      const stars = element('span', 'provider-stars');
      stars.setAttribute('aria-label', `${rating.toFixed(1)} out of 10`);
      stars.setAttribute('role', 'img');
      for (let index = 1; index <= 5; index++) {
        const mark = icon(rating / 2 >= index || rating / 2 < index - 0.5 ? 'star' : 'star-half-stroke');
        if (rating / 2 < index - 0.5) mark.classList.replace('fas', 'far');
        stars.append(mark);
      }
      metadata.append(stars);
    }
    const year = typeof date === 'string' ? date.slice(0, 4) : '';
    metadata.append(element('span', '', [year, item.media_type === 'tv' ? 'Series' : 'Movie',
      ['disney', 'prime'].includes(current) && rating > 0 ? rating.toFixed(1) : ''].filter(Boolean).join(' · ')));
    const actions = element('div', 'provider-hero-actions');
    const watch = element('button', 'provider-action provider-play');
    watch.type = 'button';
    const playIcon = icon('play');
    const app = current;
    const prime = app === 'prime';
    const hbo = app === 'hbo';
    let target = item.resume?.next;
    const label = () => prime
      ? (item.media_type === 'tv' ? `Play S${target?.season || 1} E${target?.episode || 1}` : 'Play Movie')
      : item.resume ? 'Continue Watching' : app === 'netflix' ? 'Play' : 'Watch Now';
    const playLabel = element('span', 'provider-play-label', label());
    const circle = prime ? element('span', 'prime-play-icon') : null;
    circle?.append(playIcon);
    watch.append(...(app === 'disney' ? [playLabel, playIcon] : [prime ? circle : playIcon, playLabel]));
    if (prime && item.media_type === 'tv' && !target) {
      void resumeTarget(item).then(next => {
        target = next;
        playLabel.textContent = label();
      }).catch(() => {});
    }
    watch.onclick = () => void play(item.id, item.media_type, app, target);
    actions.append(watch);
    if (hbo) {
      const titleButton = element('button', 'hbo-hero-title-button');
      titleButton.type = 'button';
      titleButton.setAttribute('aria-label', `Details for ${title}`);
      titleButton.append(...name.childNodes);
      titleButton.onclick = () => void preview(item.id, item.media_type, app);
      name.append(titleButton);

      const genres = element('p', 'hbo-hero-genres');
      genres.hidden = true;
      const score = element('p', 'hbo-hero-score');
      function setScore(value) {
        score.hidden = !(value > 0);
        if (!score.hidden) score.replaceChildren(icon('star'), document.createTextNode(`${value.toFixed(1)} / 10`));
      }
      setScore(rating);
      copy.append(name, genres, score, actions);
      hero.append(copy);
      mountSpotlight(hero, container);
      addTitleArtwork(titleButton, item.media_type, item.id);
      void catalogRequest(`${BASE_URL}/${item.media_type}/${item.id}?language=en-US`).then(data => {
        if (!hero.isConnected) return;
        genres.textContent = data.genres?.map(genre => genre.name).join(' · ') || '';
        genres.hidden = !genres.textContent;
        setScore(Number(data.vote_average ?? rating));
      }).catch(() => {});
      return;
    }
    const info = app === 'disney' ? null : element('button', 'provider-action provider-info');
    if (info) {
      info.type = 'button';
      info.setAttribute('aria-label', 'More Info');
      info.append(icon('info-circle'));
      if (!prime) {
        info.append(element('span', '', 'More Info'));
        actions.append(info);
      }
      info.onclick = () => void preview(item.id, item.media_type, app);
    }
    const add = element('button', 'provider-action provider-save');
    add.type = 'button';
    const sync = () => {
      const saved = userCollection.some(entry => Number(entry.id) === Number(item.id) && entry.media_type === item.media_type);
      add.replaceChildren(icon(saved ? 'check' : 'plus'));
      add.setAttribute('aria-label', prime ? (saved ? 'In Collection' : 'Add to Collection')
        : saved ? 'In My List' : 'Add to My List');
      add.disabled = saved;
    };
    sync();
    add.onclick = async () => {
      add.disabled = true;
      try {
        const membership = catalogMembership();
        await save(item);
        membership.set(titleKey(item), true);
      } catch { showToast('Could not save this title', 'error'); }
      finally { sync(); }
    };
    actions.append(add);
    if (prime && info) actions.append(info);
    copy.append(name, metadata);
    if (item.overview) copy.append(element('p', 'provider-overview', item.overview));
    copy.append(actions);
    if (prime) {
      const included = element('p', 'prime-availability');
      const mark = icon('check');
      mark.classList.add('prime-included-tick');
      included.append(mark, document.createTextNode('Included with Prime'));
      copy.append(included);
    }
    hero.append(copy);
    mountSpotlight(hero, container);
    addTitleArtwork(name, item.media_type, item.id);
  }

  function mountSpotlight(hero, container) {
    if (container === spotlight) container.replaceChildren(hero);
    else {
      const previous = container.querySelector('.provider-hero:not(.provider-hero-outgoing)');
      container.querySelector('.provider-hero-outgoing')?.remove();
      if (previous && !reducedMotion.matches) {
        previous.classList.remove('provider-hero-entering');
        previous.classList.add('provider-hero-outgoing');
        previous.inert = true;
        previous.setAttribute('aria-hidden', 'true');
        setTimeout(() => previous.remove(), 570);
        hero.classList.add('provider-hero-entering');
      } else previous?.remove();
      container.append(hero);
    }
  }

  function makeFeaturedGallery(movies, shows) {
    const newest = newReleases([...featuredLatest, ...movies, ...shows]);
    const candidates = mode === 'apple-plus'
      ? [newest[0], shows[0], movies[0], ...newest.slice(1), ...shows, ...movies]
      : [featuredResume, featuredEndgame, movies[0], shows[0], newest[0], movies[1], shows[1],
        ...newest.slice(1, 4), ...movies, ...shows];
    const featured = distinctTitles(candidates.filter(item => current === 'apple'
      ? item?.backdrop_path : item?.backdrop_path || item?.poster_path)).slice(0, 7);
    const signature = featured.map(item => {
      const next = item.resume?.next;
      return `${titleKey(item)}${item.resume ? `:resume:${next?.season}:${next?.episode}` : ''}`;
    }).join(',');
    if (!featured.length || signature === featuredSignature || spotlight.contains(document.activeElement)) return;
    featuredSignature = signature;
    clearTimeout(featuredTimer);
    if (featured.length === 1) {
      makeSpotlight(featured[0]);
      return;
    }
    const gallery = element('section', 'provider-editorial');
    gallery.setAttribute('aria-label', 'Featured titles');
    const stage = element('div', 'provider-editorial-stage');
    const controls = galleryDots(featured, 'Choose a featured title');
    const rail = controls[0].parentElement;
    for (const item of featured) void warmTitleArtwork(item.media_type, item.id).catch(() => {});
    let slideRun = 0;
    function show(index) {
      featuredKey = titleKey(featured[index]);
      controls.forEach((control, slot) => {
        control.classList.toggle('active', index === slot);
        if (control.tagName === 'BUTTON') control.setAttribute('aria-pressed', String(index === slot));
      });
      makeSpotlight(featured[index], stage);
      const next = spotlightImage(featured[(index + 1) % featured.length]);
      heroBackdrop = new Image();
      heroBackdrop.decoding = 'async';
      heroBackdrop.src = next;
      queueSlide(index);
    }
    async function selectSlide(index) {
      const run = ++slideRun;
      clearTimeout(featuredTimer);
      if (featuredKey === titleKey(featured[index])) {
        queueSlide(index);
        return;
      }
      const url = spotlightImage(featured[index]);
      if (url) {
        const image = heroBackdrop?.src === url ? heroBackdrop : new Image();
        if (!image.src) image.src = url;
        let timeout;
        try {
          await Promise.race([image.decode(), new Promise(resolve => {
            timeout = setTimeout(resolve, 550);
          })]);
        } catch { /* The hero gradient also works without artwork. */ }
        finally { clearTimeout(timeout); }
      }
      if (run === slideRun && gallery.isConnected && !view.classList.contains('hidden')) show(index);
    }
    function queueSlide(index) {
      if (reducedMotion.matches) return;
      clearTimeout(featuredTimer);
      featuredTimer = setTimeout(() => {
        if (!gallery.isConnected || view.classList.contains('hidden') || reducedMotion.matches) return;
        if (document.hidden || !launch.hidden || !searchContent.hidden || stage.contains(document.activeElement)) queueSlide(index);
        else void selectSlide((index + 1) % featured.length);
      }, HERO_SLIDE_DURATION);
    }
    if (!fireTV) controls.forEach((control, index) => { control.onclick = () => void selectSlide(index); });
    gallery.append(stage, rail);
    spotlight.replaceChildren(gallery);
    const selected = featured.findIndex(item => titleKey(item) === featuredKey);
    show(Math.max(selected, 0));
  }

  function galleryDots(featured, label) {
    const rail = element('div', 'hero-dots provider-hero-dots');
    rail.setAttribute('role', 'group');
    rail.setAttribute('aria-label', label);
    if (fireTV) rail.setAttribute('aria-hidden', 'true');
    const controls = featured.map((item, index) => {
      if (fireTV) return element('span', 'hero-dot');
      const button = element('button', 'hero-dot');
      button.type = 'button';
      button.setAttribute('aria-label', `Show featured title ${index + 1} of ${featured.length}: ${titleOf(item)}`);
      return button;
    });
    rail.append(...controls);
    return controls;
  }

  function makeRow(label, titles, portrait, ranked = false, registry = shelves) {
    const searching = registry === searchShelves;
    const saved = mode === 'list' && !searching;
    const reconcile = saved || searching || (current === 'prime' && !ranked) || (current === 'apple' && label === 'Up Next');
    let row = registry.get(label);
    if (ranked && row) return row.shelf;
    if (!row) {
      const shelf = element('section', 'provider-shelf');
      const disneyPrimary = current === 'disney' && ['Movies', 'Series', 'Disney+ original series'].includes(label)
        && ['movie', 'tv', 'originals'].includes(mode);
      if (!saved && !disneyPrimary) shelf.append(element('h3', '', label));
      const strip = element('div', 'provider-strip');
      strip.dataset.art = portrait ? 'poster' : 'wide';
      if (ranked) {
        strip.classList.add('prime-ranking');
        shelf.append(element('p', 'prime-ranking-source', 'Ranked by TMDB popularity'));
      }
      if (mode === 'list' || searching || (current === 'disney' &&
          ((mode === 'movie' && label === 'Movies') || (mode === 'tv' && label === 'Series') ||
            (mode === 'originals' && label === 'Disney+ original series')))) {
        strip.classList.add('provider-catalog-grid');
      }
      strip.tabIndex = 0;
      strip.setAttribute('role', 'region');
      strip.setAttribute('aria-label', label);
      if (!ranked && !searching) strip.addEventListener('scroll', () => {
        const remaining = strip.scrollWidth - strip.clientWidth - strip.scrollLeft;
        if (strip.scrollLeft > 0 && remaining < 280) loadNext();
      }, { passive: true });
      shelf.append(strip);
      row = { shelf, strip, cards: new Map() };
      registry.set(label, row);
    }
    const { shelf, strip, cards } = row;
    if (reconcile) {
      const active = new Set(titles.map(titleKey));
      for (const [key, card] of cards) {
        if (!active.has(key)) {
          card.remove();
          cards.delete(key);
        }
      }
    }
    for (const [index, item] of titles.entries()) {
      const key = `${item.media_type}:${item.id}`;
      if (cards.has(key)) continue;
      const card = element('button', 'provider-title-card');
      card.type = 'button';
      card.dataset.titleKey = key;
      const title = titleOf(item);
      const playMark = icon('play');
      playMark.classList.add('provider-card-play');
      const rank = index + 1;
      card.setAttribute('aria-label', ranked ? `Number ${rank}, ${title}` : `Open ${title}`);
      const src = (portrait ? art(item.poster_path, current === 'disney' || saved ? 'w500' : 'w342')
        : art(item.backdrop_path, current === 'prime' ? 'w780' : 'w500'))
        || art(item.poster_path, 'w342');
      const artwork = ranked ? element('div', 'prime-rank-art') : card;
      if (ranked) card.append(artwork);
      const caption = element('span', 'provider-card-caption');
      caption.append(element('span', 'title-text-fallback', title));
      if (src) {
        const image = element('img');
        image.src = src;
        image.alt = '';
        image.loading = (searching && index < 8) || (ranked && index < 5) ? 'eager' : 'lazy';
        image.decoding = 'async';
        const fallback = art(item.poster_path, 'w342') || art(item.backdrop_path, 'w300');
        image.onerror = () => {
          if (fallback && image.src !== fallback) image.src = fallback;
          else {
            image.remove();
            if (portrait) card.append(caption);
          }
        };
        artwork.append(image);
      }
      if (!portrait || !src) card.append(caption);
      if (ranked) {
        card.dataset.rank = String(rank);
        const number = element('strong', 'prime-rank', String(rank));
        number.setAttribute('aria-hidden', 'true');
        card.prepend(number);
      }
      artwork.append(playMark);
      card.onclick = () => void preview(item.id, item.media_type, current);
      if (!ranked && !searching) card.addEventListener('focus', () => {
        // Directional remotes can reach the last cards without a scroll event.
        const position = Array.prototype.indexOf.call(strip.children, card);
        if (position >= strip.childElementCount - 2) loadNext();
      });
      cards.set(key, card);
      strip.append(card);
      if (!portrait) {
        addTitleArtwork(caption, item.media_type, item.id, { priority: index < 7 && registry.size < 3 ? 'hero' : 'tile' });
      }
    }
    if (reconcile) {
      const focused = strip.contains(document.activeElement) ? document.activeElement : null;
      titles.forEach((item, index) => {
        const card = cards.get(titleKey(item));
        if (strip.children[index] !== card) strip.insertBefore(card, strip.children[index] || null);
      });
      if (focused && document.activeElement !== focused) focused.focus({ preventScroll: true });
    }
    return shelf;
  }

  function draw() {
    const catalog = providerForApp();
    const all = [...items.movie, ...items.tv];
    if (landingMode() && !brand && (page.movie && page.tv || !spotlight.childElementCount)) {
      makeFeaturedGallery(items.movie, items.tv);
    }
    const prime = current === 'prime';
    const focusedTitle = prime && rows.contains(document.activeElement) ? document.activeElement.dataset.titleKey : null;
    const used = new Set();
    const groups = [];
    function add(label, list, portrait = ['disney', 'hbo'].includes(current)) {
      const unique = prime ? list.filter(item => !used.has(titleKey(item))).slice(0, 16) : list;
      if (!unique.length) return;
      if (prime) unique.forEach(item => used.add(titleKey(item)));
      groups.push(makeRow(label, unique, portrait));
    }
    if (view.hasAttribute('data-personalized') && !prime) showRecommended(all);
    if (mode === 'list') {
      const available = new Set(all.map(titleKey));
      const savedTitles = library.filter(item => available.has(titleKey(item)));
      if (savedTitles.length) groups.push(makeRow(heading.textContent, savedTitles, true));
    } else if (landingMode() && current === 'apple') {
      showAppleUpNext(all);
      if (mode === 'apple-plus') {
        const latest = newReleases(all).slice(0, 14);
        add('Recently Released', latest, false);
      }
      add(catalog.series, items.tv, false);
      add(catalog.featured, items.movie, false);
    } else if (mode === 'all' && current === 'hbo') {
      add('Popular Movies', items.movie, true);
      const newest = [...items.tv].sort((a, b) => (b.first_air_date || '').localeCompare(a.first_air_date || ''));
      add('New Series', newest, false);
      for (const [label, genres, portrait] of hboShelves) {
        const titles = all.filter(item => item.genre_ids?.some(id => genres.includes(id)));
        if (titles.length >= 3) add(label, titles.slice(0, 12), portrait);
      }
    } else if (mode === 'all' && !brand && current === 'netflix') {
      add(catalog.featured, items.movie);
      add(catalog.series, items.tv);
    } else if (current === 'prime' && mode === 'all') {
      const australianTitles = region === 'AU' ? all : primeAustralia || [];
      if (!primeRanking && (region !== 'AU' || (page.movie > 0 && page.tv > 0))) {
        const ranked = australianTitles.filter(item => Number.isFinite(item.popularity))
          .sort((a, b) => b.popularity - a.popularity).slice(0, 10);
        if (ranked.length === 10) primeRanking = ranked;
      }
      if (primeRanking) {
        primeRanking.forEach(item => used.add(titleKey(item)));
        groups.push(makeRow('Top 10 in Australia', primeRanking, false, true));
      }
      add(catalog.series, items.tv);
      add(catalog.featured, items.movie);
      showRecommended(all, used);
    } else if (mode === 'originals') {
      add(current === 'apple' ? 'Apple TV+ original films' : `${catalog.name} productions`, items.movie, true);
      add(`${catalog.name} original series`, items.tv, true);
    } else {
      add(mode === 'all' && !brand ? catalog.featured : 'Movies', items.movie);
      add(mode === 'all' && !brand ? catalog.series : 'Series', items.tv);
    }
    if (browseModes.includes(mode)) {
      for (const [label, titles] of supplementalRows) add(label, titles);
      const recent = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
      const releases = newReleases(all).filter(item => (item.release_date || item.first_air_date) >= recent).slice(0, shelfLimit);
      if (releases.length >= shelfMinimum && mode !== 'apple-plus') add('Recently Released', releases);
    }
    if (prime) {
      for (const shelf of [...rows.children]) if (!groups.includes(shelf)) shelf.remove();
    }
    if (groups.length) loading.hidden = true;
    groups.forEach((group, index) => {
      if (rows.children[index] !== group) rows.insertBefore(group, rows.children[index] || null);
    });
    if (focusedTitle && !rows.contains(document.activeElement)) {
      rows.querySelector(`[data-title-key="${CSS.escape(focusedTitle)}"]`)?.focus({ preventScroll: true });
    }
  }

  function showAppleUpNext(catalog) {
    const picks = distinctTitles([...(recommended?.picks || []), ...newReleases(catalog)])
      .filter(item => !appleResumeKeys.has(titleKey(item)) && !recommended?.excluded.has(titleKey(item)))
      .slice(0, 12);
    upNext.hidden = !picks.length;
    if (picks.length) {
      const shelf = makeRow('Up Next', picks, false);
      if (!upNext.contains(shelf)) upNext.append(shelf);
    }
  }

  function showRecommended(catalog = [...items.movie, ...items.tv], used = new Set()) {
    if (!view.hasAttribute('data-personalized') || current === 'apple' ||
        (current !== 'prime' && shelves.get('Recommended for you')?.cards.size >= 14)) return;
    const popular = [...catalog].sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
    const picks = distinctTitles([...(recommended?.picks || []), ...popular])
      .filter(item => !used.has(titleKey(item)) && !recommended?.excluded.has(titleKey(item))).slice(0, 14);
    if (!picks.length) {
      if (current === 'prime') picksSection.replaceChildren();
      return;
    }
    picks.forEach(item => used.add(titleKey(item)));
    const shelf = makeRow('Recommended for you', picks, current === 'disney');
    if (!picksSection.contains(shelf)) picksSection.append(shelf);
  }


  function refreshPersonalShelves() {
    if (!view.hasAttribute('data-personalized') || view.classList.contains('hidden')) return;
    const run = ++personalRun;
    const app = current;
    const valid = () => run === personalRun && app === current && view.hasAttribute('data-personalized')
      && !view.classList.contains('hidden');
    const ids = app === 'prime' && region !== 'AU' ? [...watchApps[app].ids, 9] : watchApps[app].ids;
    async function available(titles) {
      const matches = await Promise.all(titleTypes.map(async type => {
        const { matches } = await availableTitles(titles.filter(item => item.media_type === type),
          type, ids, region, valid, false);
        return matches.map(item => `${type}:${item.id}`);
      }));
      return new Set(matches.flat());
    }
    void resume(app, available, valid).then(results => {
      if (!valid()) return;
      if (app === 'apple') {
        appleResumeKeys = new Set((results || []).map(item => `${item.type}:${item.id}`));
        showAppleUpNext([...items.movie, ...items.tv]);
      }
      const entry = results?.find(item => item.catalog?.backdrop_path || item.catalog?.poster_path);
      featuredResume = entry ? { ...entry.catalog, id: Number(entry.id), media_type: entry.type, resume: entry } : null;
      if (items.movie.length || items.tv.length) makeFeaturedGallery(items.movie, items.tv);
    }).catch(() => {});
    void recommend(available, valid).catch(() => ({ picks: [], excluded: new Set() })).then(result => {
      if (!valid()) return;
      recommended = result;
      picksSection.replaceChildren();
      shelves.delete('Recommended for you');
      if (app === 'prime' || app === 'apple') draw();
      else showRecommended();
    });
  }

  function placeAccountMenu() {
    const catalogVisible = !view.classList.contains('hidden');
    const destination = !espnView.classList.contains('hidden') ? espnAccountSlot
      : catalogVisible && ['disney', 'netflix', 'hbo'].includes(current) ? accountSlot : accountHome;
    hboAccountLinks.hidden = !catalogVisible || current !== 'hbo';
    if (accountMenu.parentElement !== destination) {
      setAccountMenu(false);
      destination.append(accountMenu);
    }
  }

  function catalogMembership() {
    if (!savedMembership.has(current)) savedMembership.set(current, new Map());
    return savedMembership.get(current);
  }

  function providerForApp(app = current) {
    const catalog = watchApps[app];
    return app === 'prime' && region !== 'AU' ? { ...catalog, ids: [...catalog.ids, 9] } : catalog;
  }

  async function verifyMembership(entries, type, provider, membership, accepts, fresh = false, onMatch) {
    const unknown = entries.filter(item => !membership.has(titleKey(item)));
    const { matches, incomplete } = await availableTitles(unknown, type, provider.ids, region, accepts, fresh, onMatch);
    const allowed = new Set(matches.map(titleKey));
    if (accepts()) {
      for (const item of unknown) {
        const key = titleKey(item);
        if (allowed.has(key) || !incomplete) membership.set(key, allowed.has(key));
      }
    }
    return incomplete;
  }

  function precheckSaved() {
    const app = current;
    const provider = providerForApp();
    const membership = catalogMembership();
    const accepts = () => app === current && !view.classList.contains('hidden');
    for (const type of titleTypes) {
      const entries = userCollection.filter(item => item.media_type === type && !membership.has(titleKey(item)));
      void verifyMembership(entries.slice(0, 10), type, provider, membership, accepts);
    }
  }

  function seedFeatured() {
    const run = generation;
    const accepts = () => run === generation && !view.classList.contains('hidden');
    const update = () => makeFeaturedGallery(items.movie, items.tv);
    const provider = providerForApp();
    const today = new Date().toISOString().slice(0, 10);
    for (const type of titleTypes) {
      const date = type === 'movie' ? 'primary_release_date' : 'first_air_date';
      const url = catalogUrl(provider, type, 1, region, {}, { sort_by: `${date}.desc`, [`${date}.lte`]: today });
      void catalogRequest(url).then(data => {
        if (!accepts() || !Array.isArray(data?.results)) return;
        featuredLatest.push(...data.results.slice(0, 5).map(item => ({ ...item, media_type: type })));
        if (items.movie.length || items.tv.length) update();
      }).catch(() => {});
    }
    if (current === 'disney') {
      const candidate = { id: endgameId, media_type: 'movie' };
      void verifyMembership([candidate], 'movie', provider, catalogMembership(), accepts).then(async () => {
        if (!accepts() || !catalogMembership().get(titleKey(candidate))) return;
        const item = await catalogRequest(`${BASE_URL}/movie/${endgameId}?language=en-US`);
        if (!accepts() || !item?.title) return;
        featuredEndgame = { ...item, ...candidate };
        if (items.movie.length || items.tv.length) update();
      }).catch(() => {});
    }
  }

  async function loadSupplementalRows() {
    const run = generation;
    const accepts = () => run === generation && !view.classList.contains('hidden');
    const provider = providerForApp();
    const types = titleTypes.filter(type => landingMode() || mode === type ||
      (mode === 'originals' && (type === 'tv' || provider.originalsCompanies)));
    const selection = { companies: brand?.dataset.companies, originals: mode === 'originals' };
    const memberships = catalogMembership();
    const jobs = [];
    function add(label, request, minimum = 2, belongsToCatalog = true) {
      supplementalRows.set(label, []);
      jobs.push(async () => {
        const titles = distinctTitles((await request()).flat()).slice(0, shelfLimit);
        if (!accepts() || titles.length < minimum) return;
        supplementalRows.set(label, titles);
        if (belongsToCatalog) for (const item of titles) {
          memberships.set(titleKey(item), true);
          searchIndex.set(titleKey(item), item);
        }
        draw();
      });
    }
    async function discover(type, filters, service = provider, scope = selection) {
      const data = await catalogRequest(catalogUrl(service, type, 1, region, scope, filters));
      return (data?.results || []).filter(item => Number.isSafeInteger(item.id) &&
        (item.poster_path || item.backdrop_path)).map(item => ({ ...item, media_type: type }));
    }
    if (current === 'prime' && types.includes('tv') && !brand) {
      const originals = [{ ...provider, originals: 'Prime Originals' }, primeChannels.paramount, primeChannels.max];
      const today = new Date().toISOString().slice(0, 10);
      for (const service of originals) {
        add(service.originals, () => discover('tv', { with_networks: service.network, 'first_air_date.lte': today }, service, {}),
          1, service.originals === 'Prime Originals');
      }
    }
    for (const label of browseShelves) {
      const genre = searchGenre(label);
      add(label, () => Promise.all(types.map(type => {
        const filters = genreDiscoverParams(genre, type);
        return filters ? discover(type, filters).catch(() => []) : [];
      })), shelfMinimum);
    }
    if (!brand && expandedCatalogs.includes(current) && mode !== 'originals') {
      for (const [label, franchise] of franchiseShelves) {
        add(label, async () => {
          const results = await Promise.all(types.map(async type => {
            const studio = franchise.studios?.[type];
            const keyword = franchise.keywords?.[type];
            if (studio || keyword) {
              const filters = studio ? { with_companies: studio } : { with_keywords: keyword };
              const titles = await discover(type, filters);
              return titles.filter(item => !franchise.omit?.test(titleOf(item)) &&
                (!franchise.include || franchise.include.test(titleOf(item))));
            }
            if (type !== 'movie' || !franchise.collections?.length || !accepts()) return [];
            const parts = (await Promise.all(franchise.collections.map(id =>
              catalogRequest(`${BASE_URL}/collection/${id}?language=en-US`).catch(() => null))))
              .flatMap(data => data?.parts || []).filter(item => Number.isSafeInteger(item.id))
              .map(item => ({ ...item, media_type: type }));
            await verifyMembership(parts, type, provider, memberships, accepts);
            return parts.filter(item => memberships.get(titleKey(item)));
          }));
          return results.flat();
        });
      }
    }
    // Limit background discovery pressure while allowing early shelves to render independently.
    await Promise.allSettled(Array.from({ length: 2 }, async () => {
      while (jobs.length && accepts()) await jobs.shift()().catch(() => {});
    }));
  }

  async function load() {
    const run = generation;
    if (busyGeneration === run || view.classList.contains('hidden')) return;
    busyGeneration = run;
    const scope = landingMode() ? 'all' : mode;
    const catalog = watchApps[current];
    const provider = providerForApp();
    const membership = catalogMembership();
    const selection = { companies: brand?.dataset.companies, originals: scope === 'originals' };
    const retry = failed;
    const previousCount = items.movie.length + items.tv.length;
    const hadRows = rows.childElementCount > 0;
    const previousPage = page.movie + page.tv;
    const types = (scope === 'all' || scope === 'list' || (scope === 'originals' && provider.originalsCompanies)
      ? titleTypes : [scope === 'originals' ? 'tv' : scope])
      .filter(type => page[type] < lastPage[type]);
    // A horizontal shelf can grow without moving the bottom of the page.
    // Only rearm the vertical trigger when the page actually gets taller.
    const previousEnd = pageEnd.getBoundingClientRect().top + window.scrollY;
    canPage = false;
    retryButton.disabled = true;
    view.setAttribute('aria-busy', 'true');
    loading.hidden = hadRows;
    status.textContent = hadRows ? '' : 'Loading titles…';
    const accepts = () => run === generation && !view.classList.contains('hidden');
    async function loadPage(type) {
      const next = page[type] + 1;
      let data;
      let incomplete = false;
      if (scope === 'list') {
        const saved = library.filter(item => item.media_type === type);
        const batch = saved.slice((next - 1) * 20, next * 20);
        incomplete = await verifyMembership(batch, type, provider, membership, accepts, retry, item => {
          membership.set(titleKey(item), true);
          if (!items[type].some(existing => existing.id === item.id)) items[type].push(item);
          draw();
        });
        data = { results: batch.filter(item => membership.get(titleKey(item))), total_pages: Math.ceil(saved.length / 20) };
      } else if (current === 'prime' && region === 'AU' && type === 'movie' && ['all', 'movie'].includes(scope)) {
        const partitions = await Promise.all(primeAustraliaMovieRanges.map(async (dates, index) => {
          if (next > primeMoviePages[index]) return null;
          const result = await catalogRequest(catalogUrl(provider, type, next, region, selection, dates), retry, true);
          if (!Array.isArray(result?.results)) throw new Error('Catalog partition unavailable');
          return result;
        }));
        if (!accepts()) return;
        partitions.forEach((result, index) => {
          if (result) primeMoviePages[index] = Math.min(catalogPageLimit, Number(result.total_pages) || next);
        });
        data = {
          results: mergeSearchTitles(...partitions.filter(Boolean).map(result => result.results))
            .sort((a, b) => (b.popularity || 0) - (a.popularity || 0)),
          total_pages: Math.max(...primeMoviePages)
        };
      } else {
        data = await catalogRequest(catalogUrl(provider, type, next, region, selection), retry, true);
      }
      if (!Array.isArray(data?.results)) throw new Error('Catalog unavailable');
      if (!accepts()) return;
      const batch = data.results.filter(item => Number.isSafeInteger(item.id))
        .map(item => ({ ...item, media_type: type }));
      for (const item of batch) {
        membership.set(titleKey(item), true);
        searchIndex.set(titleKey(item), item);
      }
      items[type] = [...new Map([...items[type], ...batch].map(item => [item.id, item])).values()];
      if (!incomplete) {
        page[type] = next;
        lastPage[type] = Math.min(catalogPageLimit, Number(data.total_pages) || next);
      }
      if (batch.length) {
        if (scope !== 'list' && !brand && scope !== 'originals' && next === 1) {
          cachedPages.set(`${current}:${type}`, batch);
        }
        draw();
      }
      if (incomplete) throw new Error('List availability check incomplete');
    }
    const australianChart = current === 'prime' && scope === 'all' && region !== 'AU' && !primeAustralia
      ? Promise.all(titleTypes.map(async type => {
        const data = await catalogRequest(catalogUrl(catalog, type, 1, 'AU', selection), retry);
        if (!Array.isArray(data?.results)) throw new Error('Australian chart unavailable');
        return data.results.filter(item => Number.isSafeInteger(item.id)).map(item => ({ ...item, media_type: type }));
      })).then(lists => {
        if (accepts()) primeAustralia = lists.flat();
      }).catch(() => {})
      : Promise.resolve();
    const results = await Promise.allSettled(types.map(loadPage));
    void australianChart.then(() => { if (accepts() && primeAustralia) draw(); });
    if (!accepts()) return;
    draw();
    loading.hidden = true;
    failed = results.some(result => result.status === 'rejected');
    const hasMore = types.some(type => page[type] < lastPage[type]);
    const count = items.movie.length + items.tv.length;
    const advanced = count > previousCount || (count > 0 && page.movie + page.tv > previousPage);
    const tryEmptyPage = !count && Math.max(page.movie, page.tv) < 3;
    const maxedOut = expandedCatalogs.includes(current) && browseModes.includes(scope) &&
      types.some(type => page[type] >= catalogPageLimit);
    status.textContent = failed ? 'Some titles could not load. Try again.'
      : scope === 'list' && !count && !hasMore ? `No saved titles available on ${catalog.name}.`
      : maxedOut ? 'Search by title to find more.'
      : !advanced && hasMore && !tryEmptyPage
        ? 'More titles are available through search.'
        : !count && !hasMore ? 'No titles are available for this selection.' : '';
    retryButton.hidden = !failed;
    retryButton.disabled = false;
    view.setAttribute('aria-busy', 'false');
    busyGeneration = -1;
    canPage = hasMore && !failed && (advanced || page.movie + page.tv > previousPage);
    if (canPage && !advanced && !count) status.textContent = 'Loading titles…';
    const end = pageEnd.getBoundingClientRect().top + window.scrollY;
    observePageEnd(tryEmptyPage || (scope === 'list' && !advanced) || end > previousEnd + 1);
  }

  function reset(type = 'all', group = null) {
    cancelReturnToTop?.();
    closeInlineSearch();
    generation++;
    personalRun++;
    clearTimeout(featuredTimer);
    featuredKey = featuredSignature = featuredResume = featuredEndgame = null;
    featuredLatest = [];
    heroBackdrop = null;
    resumeSection.hidden = true;
    resumeRow.replaceChildren();
    appleResumeKeys = new Set();
    upNext.hidden = true;
    upNext.replaceChildren();
    picksSection.replaceChildren();
    recommended = null;
    view.toggleAttribute('data-personalized', landingMode(type) && !group);
    failed = false;
    mode = type;
    view.dataset.catalogMode = type;
    brand = group;
    supplementalRows = new Map();
    if (!searchIndexes.has(current)) searchIndexes.set(current, new Map());
    searchIndex = searchIndexes.get(current);
    page = { movie: 0, tv: 0 };
    lastPage = { movie: catalogPageLimit, tv: catalogPageLimit };
    items = { movie: [], tv: [] };
    primeAustralia = null;
    primeRanking = null;
    primeMoviePages = primeAustraliaMovieRanges.map(() => catalogPageLimit);
    library = type === 'list' ? userCollection.map(item => ({ ...item, id: Number(item.id) })) : [];
    spotlight.replaceChildren();
    clearShelves();
    sportsPanel.hidden = type !== 'sports';
    listButton.setAttribute('aria-pressed', String(type === 'list'));
    brandShelf.hidden = current !== 'disney' || type !== 'all';
    updateBrandPlayback();
    for (const tab of tabs) tab.setAttribute('aria-pressed', String(!brand && mode === tab.dataset.providerType));
    channelGroup.hidden = current !== 'prime';
    for (const button of brands) button.setAttribute('aria-pressed', String(brand === button));
    originals.hidden = current === 'prime' || current === 'hbo';
    originals.setAttribute('aria-pressed', String(mode === 'originals'));
    const apple = current === 'apple';
    const hbo = current === 'hbo';
    const moviesFirst = current === 'prime' || hbo;
    appleNavHover = null;
    navLinks.querySelector('.apple-nav-highlighted')?.classList.remove('apple-nav-highlighted');
    applePlus.hidden = !apple;
    seriesTab.hidden = moviesTab.hidden = apple;
    homeLabel.textContent = apple ? 'Watch Now' : 'Home';
    for (const [label, standard, prime] of navLabels) label.textContent = current === 'prime' ? prime : standard;
    if (apple || hbo) listButton.querySelector('span').textContent = hbo ? 'My HBO' : 'Library';
    if (hbo) seriesTab.querySelector('span').textContent = 'TV Shows';
    searchButton.setAttribute('aria-label', hbo ? 'Search' : 'Search catalog');
    const linkedSearch = apple || moviesFirst;
    if (linkedSearch !== (searchButton.parentElement === navLinks)) {
      if (linkedSearch) navLinks.append(searchButton);
      else navLinks.after(searchButton);
    }
    if (apple) updateAppleNavHighlight();
    if (moviesFirst && (moviesTab.compareDocumentPosition(seriesTab) & Node.DOCUMENT_POSITION_PRECEDING)) {
      seriesTab.before(moviesTab);
    } else if (!moviesFirst && (seriesTab.compareDocumentPosition(moviesTab) & Node.DOCUMENT_POSITION_PRECEDING)) {
      moviesTab.before(seriesTab);
    }
    const name = watchApps[current].name;
    const suffix = group ? group.dataset.brandName || group.querySelector('img')?.alt
      : { tv: moviesFirst ? 'TV Shows' : 'Series', movie: 'Movies', originals: 'Originals',
        list: hbo ? 'My HBO' : current === 'prime' ? 'Saved' : apple ? 'Library' : 'My List', sports: 'Live Sports' }[type];
    heading.textContent = suffix || name;
    heading.classList.toggle('sr-only', !suffix || type === 'sports');
    window.scrollTo(0, 0);
    if (type !== 'all' || group) stopIntro(false);
    if (type === 'sports') {
      loading.hidden = true;
      showHboSports();
    } else {
      if (!group && (type === 'tv' || type === 'movie')) {
        items[type] = cachedPages.get(`${current}:${type}`) || [];
        if (items[type].length) draw();
      }
      if (type === 'list') {
        const membership = catalogMembership();
        for (const item of library) {
          if (membership.get(titleKey(item))) items[item.media_type]?.push(item);
        }
        draw();
      }
      const scopeRun = generation;
      void load().then(() => {
        if (scopeRun === generation && browseModes.includes(type) && !view.classList.contains('hidden')) {
          void loadSupplementalRows();
        }
      }).catch(() => showCatalogError(scopeRun));
      if (landingMode(type) && !group) {
        seedFeatured();
        precheckSaved();
        refreshPersonalShelves();
      }
    }
    animateCatalogPage();
  }

  let pageAnimation;
  function animateCatalogPage() {
    pageAnimation?.cancel();
    if (!launch.hidden || reducedMotion.matches || fireTV) return;
    // The hero has its own crossfade. Avoid moving the full-bleed artwork.
    const frames = current === 'apple' && landingMode()
      ? [{ opacity: 0.78 }, { opacity: 1 }]
      : [{ opacity: 0.6, transform: 'translateY(6px)' }, { opacity: 1, transform: 'translateY(0)' }];
    pageAnimation = main.animate?.(frames, { duration: 240, easing: 'cubic-bezier(.22,1,.36,1)' });
  }

  function selectCatalogPage(type) {
    cancelReturnToTop?.();
    const samePage = type === mode && !brand;
    if (samePage) closeInlineSearch();
    const smooth = current === 'apple' && !reducedMotion.matches && !fireTV && window.scrollY > 1;
    if (!smooth) {
      if (samePage) window.scrollTo(0, 0);
      else reset(type);
      return;
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (samePage) return;

    // Keep the old page in place while it scrolls. Removing its shelves first would snap to the top.
    const finish = () => reset(type);
    const onScroll = () => { if (window.scrollY <= 1) finish(); };
    const timeout = setTimeout(finish, 480);
    window.addEventListener('scroll', onScroll, { passive: true });
    cancelReturnToTop = () => {
      clearTimeout(timeout);
      window.removeEventListener('scroll', onScroll);
      cancelReturnToTop = null;
    };
  }

  function showSearchContent(active) {
    searchContent.hidden = !active;
    view.toggleAttribute('data-searching', active);
    for (const section of browseContent) section.classList.toggle('hidden', active);
    updateBrandPlayback();
    observePageEnd(true);
  }

  function drawSearch(genre) {
    if (!inlineMatches.length) return;
    const label = genre?.label || 'Search results';
    const row = makeRow(label, inlineMatches, false, false, searchShelves);
    if (!searchRows.contains(row)) searchRows.append(row);
  }

  function clearSearchResults() {
    searchRows.replaceChildren();
    searchShelves.clear();
  }

  function closeInlineSearch() {
    clearTimeout(inlineTimer);
    inlineRun++;
    inlineSearch.hidden = true;
    navLinks.inert = false;
    searchContent.setAttribute('aria-busy', 'false');
    showSearchContent(false);
    inlineRetry.hidden = true;
    searchObserver.unobserve(searchEnd);
    inlineQuery.value = '';
    clearSearchResults();
    inlineStatus.textContent = '';
    inlinePage = { movie: 0, tv: 0 };
    inlineMatches = [];
    inlineBusy = false;
    searchButton.setAttribute('aria-expanded', 'false');
  }

  function updateSearchMatches(found, term, genre) {
    if (!found.length) return;
    const candidates = distinctTitles([...found, ...inlineMatches]);
    for (const item of found) searchIndex.set(titleKey(item), item);
    inlineMatches = genre ? candidates.sort((a, b) => (b.popularity || 0) - (a.popularity || 0))
      : rankSearchTitles(candidates, term);
    drawSearch(genre);
  }

  async function loadInlineSearch(run) {
    const term = inlineQuery.value.trim();
    if (!term || inlineBusy) return;
    const accepts = () => run === inlineRun && !inlineSearch.hidden;
    const provider = providerForApp();
    const membership = catalogMembership();
    const genre = searchGenre(term);
    inlineBusy = true;
    inlineRetry.hidden = true;
    searchObserver.unobserve(searchEnd);
    searchContent.setAttribute('aria-busy', 'true');
    const previousCount = inlineMatches.length;
    const firstPass = titleTypes.every(type => inlinePage[type] === 0);
    const results = await Promise.allSettled(titleTypes.map(async type => {
      const filters = genreDiscoverParams(genre, type);
      if (genre && !filters) inlinePage[type] = null;
      for (let attempt = 0; attempt < 3 && accepts() && inlinePage[type] !== null; attempt++) {
        const page = inlinePage[type] + 1;
        const params = new URLSearchParams({ query: term, include_adult: 'false', language: 'en-US', page });
        const collection = type === 'movie' && page === 1 ? searchCollectionId(term) : null;
        const [data, franchise] = await Promise.all([
          catalogRequest(genre ? catalogUrl(provider, type, page, region, {}, filters) : `${BASE_URL}/search/${type}?${params}`),
          collection ? catalogRequest(`${BASE_URL}/collection/${collection}?language=en-US`).catch(() => null) : null
        ]);
        if (!accepts()) return;
        if (!Array.isArray(data?.results)) throw new Error('Search unavailable');
        const entries = mergeSearchTitles(franchise?.parts || [], data.results)
          .filter(item => Number.isSafeInteger(item.id)).map(item => ({ ...item, media_type: type }));
        const matches = genre ? entries : entries.filter(item => membership.get(titleKey(item)));
        updateSearchMatches(matches, term, genre);
        let found = matches.length;
        if (!genre && await verifyMembership(entries, type, provider, membership, accepts, false, item => {
          found++;
          updateSearchMatches([item], term, genre);
        })) throw new Error('Availability unavailable');
        if (!accepts()) return;
        if (genre) for (const item of matches) membership.set(titleKey(item), true);
        inlinePage[type] = page < Math.min(catalogPageLimit, Number(data.total_pages)) ? page : null;
        if (found) return;
      }
    }));
    if (!accepts()) return;
    inlineBusy = false;
    searchContent.setAttribute('aria-busy', 'false');
    const failed = results.some(result => result.status === 'rejected');
    const haveMore = titleTypes.some(type => inlinePage[type] !== null);
    inlineStatus.textContent = failed ? 'Some matches could not load.'
      : inlineMatches.length ? '' : `No matches on ${provider.name}.`;
    inlineRetry.hidden = !failed;
    if (!failed && haveMore && inlineMatches.length && (firstPass || inlineMatches.length > previousCount)) {
      searchObserver.observe(searchEnd);
    }
  }

  const searchObserver = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) void loadInlineSearch(inlineRun);
  }, { rootMargin: '0px 0px 220px' });

  function queueInlineSearch(delay = 65) {
    clearTimeout(inlineTimer);
    const run = ++inlineRun;
    inlineBusy = false;
    inlinePage = { movie: 0, tv: 0 };
    inlineMatches = [];
    inlineRetry.hidden = true;
    searchObserver.unobserve(searchEnd);
    clearSearchResults();
    const term = inlineQuery.value.trim();
    showSearchContent(Boolean(term));
    inlineStatus.textContent = '';
    searchContent.setAttribute('aria-busy', String(Boolean(term)));
    if (!term) return;
    window.scrollTo(0, 0);
    const genre = searchGenre(term);
    if (genre) {
      updateSearchMatches([...searchIndex.values()].filter(item => {
        const filters = genreDiscoverParams(genre, item.media_type);
        if (!filters?.with_genres || filters.with_keywords ||
          (filters.with_original_language && item.original_language !== filters.with_original_language)) return false;
        return String(filters.with_genres).split('|').some(id => item.genre_ids?.includes(Number(id)));
      }), term, genre);
    } else {
      const words = normalizeSearchText(term).split(' ').filter(Boolean);
      if (words.length) updateSearchMatches([...searchIndex.values()].filter(item => {
        const title = normalizeSearchText(titleOf(item));
        return words.every(word => title.includes(word));
      }), term, null);
    }
    inlineTimer = setTimeout(() => void loadInlineSearch(run), delay);
  }

  entry.addEventListener('click', event => {
    const app = event.target.closest('[data-watch-app]')?.dataset.watchApp;
    if (!Object.hasOwn(watchApps, app)) return;
    stopIntro(false);
    current = app;
    view.dataset.watchApp = app;
    const launching = startIntro(app);
    navigate('provider');
    placeAccountMenu();
    reset();
    (launching && !launch.hidden ? launch : heading).focus({ preventScroll: true });
  });
  document.getElementById('providerBack').onclick = () => {
    generation++;
    stopIntro(false);
    closeInlineSearch();
    navigate('home');
    entry.querySelector(`[data-watch-app="${current}"]`)?.focus();
  };
  listButton.onclick = () => selectCatalogPage('list');
  hboAccountLinks.addEventListener('click', event => {
    const type = event.target.closest('[data-hbo-page]')?.dataset.hboPage;
    if (!type) return;
    setAccountMenu(false, true);
    selectCatalogPage(type);
  });
  function closeSearchAndFocus() {
    closeInlineSearch();
    searchButton.focus();
  }
  searchButton.onclick = () => {
    cancelReturnToTop?.();
    if (!inlineSearch.hidden) closeSearchAndFocus();
    else {
      const label = `Search ${providerForApp().name}`;
      inlineForm.setAttribute('aria-label', label);
      document.getElementById('providerInlineLabel').textContent = label;
      inlineSearch.hidden = false;
      searchButton.setAttribute('aria-expanded', 'true');
      inlineQuery.focus({ preventScroll: true });
      if (current === 'apple') navLinks.inert = true;
    }
  };
  document.getElementById('providerInlineClose').onclick = closeSearchAndFocus;
  inlineForm.onsubmit = event => {
    event.preventDefault();
    queueInlineSearch(0);
  };
  inlineQuery.addEventListener('input', event => {
    if (!event.isComposing) queueInlineSearch();
  });
  inlineQuery.addEventListener('compositionend', () => queueInlineSearch());
  inlineRetry.onclick = () => void loadInlineSearch(inlineRun);
  inlineSearch.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeSearchAndFocus();
    } else if (event.key === 'ArrowDown' && event.target === inlineQuery) {
      const first = searchRows.querySelector('button');
      if (first) {
        event.preventDefault();
        first.focus();
      }
    }
  });
  view.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !inlineSearch.hidden) {
      event.preventDefault();
      event.stopPropagation();
      closeSearchAndFocus();
    }
  });
  primeHome.onclick = () => reset();
  originals.onclick = () => selectCatalogPage('originals');
  for (const tab of view.querySelectorAll('[data-provider-type]')) {
    tab.onclick = () => selectCatalogPage(tab.dataset.providerType);
  }
  for (const button of brands) {
    button.onclick = () => reset('all', brand === button ? null : button);
  }
  spotlight.addEventListener('focusout', () => queueMicrotask(() => {
    if (landingMode() && !brand && !view.classList.contains('hidden')) makeFeaturedGallery(items.movie, items.tv);
  }));
  const modal = document.getElementById('itemModal');
  const viewObserver = new MutationObserver(() => {
    placeAccountMenu();
    if (!view.classList.contains('hidden')) return;
    cancelReturnToTop?.();
    clearTimeout(featuredTimer);
    personalRun++;
    canPage = false;
    observePageEnd();
    generation++;
    closeInlineSearch();
    stopIntro(false);
    updateBrandPlayback();
  });
  viewObserver.observe(view, { attributes: true, attributeFilter: ['class'] });
  new MutationObserver(placeAccountMenu).observe(espnView, { attributes: true, attributeFilter: ['class'] });
  if (modal) new MutationObserver(() => {
    if (mode === 'list' && !view.classList.contains('hidden') && modal.classList.contains('hidden') &&
        (userCollection.length !== library.length || userCollection.some((item, index) =>
          Number(item.id) !== library[index]?.id || item.media_type !== library[index]?.media_type))) reset('list');
  }).observe(modal, { attributes: true, attributeFilter: ['class'] });
  window.addEventListener('opencloud:progress-refreshed', refreshPersonalShelves);
  window.addEventListener('opencloud:player-closed', () => {
    if (view.hasAttribute('data-personalized')) refreshPersonalShelves();
  });
  retryButton.onclick = () => {
    const run = generation;
    void load().catch(() => showCatalogError(run));
  };
}
