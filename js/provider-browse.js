import { fireTV, nativeFireTV } from './fire-tv.js';
import { setAccountMenu } from './accessibility.js';
import { fetchWithAuth } from './api.js';
import { BASE_URL, HERO_SLIDE_DURATION, IMG_BASE } from './config.js';
import { isElectron, isTauri, openExternal } from './desktop.js';
import { userCollection } from './state.js';
import { genreDiscoverParams, searchGenre } from './genre-search.js';
import { mergeSearchTitles, normalizeSearchText, rankSearchTitles, searchCollectionId } from './search-ranking.js';
import { addTitleArtwork } from './title-art.js';
import { showToast } from './utils.js';

const watchApps = {
  netflix: { ids: [8, 1796, 175], name: 'Netflix', network: 213, originalsCompanies: '11073|178464|185004|198834|145174|171251', featured: 'Popular movies', series: 'Popular series' },
  prime: { ids: [119, 2100], name: 'Prime Video', network: 1024, featured: 'Movies included with Prime', series: 'Series included with Prime' },
  disney: { ids: [337], name: 'Disney+', network: 2739, featured: 'Popular movies', series: 'Popular series' },
  hbo: { ids: [1899], name: 'HBO Max', network: '49|3186', featured: 'Movies on HBO Max', series: 'Series on HBO Max' },
  apple: { ids: [350], name: 'Apple TV+', network: 2552, featured: 'Movies on Apple TV+', series: 'Series on Apple TV+' }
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
const browseModes = ['all', 'movie', 'tv', 'originals'];
const expandedCatalogs = ['netflix', 'disney'];
const providerIntros = {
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

function catalogRequest(url, fresh = false) {
  let timeout;
  return Promise.race([
    fetchWithAuth(url, { fresh }),
    new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('Catalog request timed out')), 12000); })
  ]).finally(() => clearTimeout(timeout));
}

async function availableTitles(results, type, providerIds, region, isCurrent, fresh) {
  const candidates = results.filter(item => Number.isSafeInteger(item.id));
  const matches = [];
  let incomplete = false;
  for (let i = 0; i < candidates.length && isCurrent(); i += 5) {
    const batch = await Promise.allSettled(candidates.slice(i, i + 5).map(async item => {
      const data = await catalogRequest(`${BASE_URL}/${type}/${item.id}/watch/providers`, fresh);
      if (!data?.results) throw new Error('Availability unavailable');
      return data.results[region]?.flatrate?.some(({ provider_id }) => providerIds.includes(provider_id))
        ? item : null;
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

export function initProviderBrowse({ navigate, preview, play, save, resume, recommend }) {
  const view = document.getElementById('providerView');
  const entry = document.getElementById('watchApps');
  const heading = document.getElementById('providerTitle');
  const spotlight = document.getElementById('providerSpotlight');
  const status = document.getElementById('providerStatus');
  const rows = document.getElementById('providerRows');
  const retryButton = document.getElementById('providerRetry');
  const pageEnd = document.getElementById('providerPageEnd');
  const shelves = new Map();
  const originals = document.getElementById('providerOriginals');
  const sportsButton = document.getElementById('providerSports');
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
  const inlineMore = document.getElementById('providerInlineMore');
  const navLinks = view.querySelector('.provider-nav-links');
  const channelGroup = document.getElementById('primeChannels');
  const channelButtons = [...channelGroup.querySelectorAll('button')];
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
  const accountMenu = document.querySelector('#accountBtn').closest('.account-menu');
  const accountHome = accountMenu.parentElement;
  const accountSlot = document.getElementById('providerAccountSlot');
  const launch = document.getElementById('providerLaunch');
  const introVideo = document.getElementById('providerIntroVideo');
  const covered = [view.querySelector('.provider-navigation'), view.querySelector('.provider-main')];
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
  let channel = null;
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
  let primeMoviePages;
  let library;
  let busyGeneration = -1;
  let failed = false;
  let canPage = false;
  let observingPageEnd = false;
  const pageObserver = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) loadNext();
  }, { rootMargin: '0px 0px 320px' });

  function loadNext() {
    if (canPage && searchContent.hidden && launch.hidden && !view.classList.contains('hidden')) void load();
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
    if (!intro) return;
    clearTimeout(intro.timeout);
    intro.controller.abort();
    intro = null;
    launch.hidden = true;
    introVideo.pause();
    introVideo.removeAttribute('src');
    introVideo.load();
    view.removeAttribute('data-launching');
    for (const section of covered) section.inert = false;
    updateBrandPlayback();
    if (restoreFocus) observePageEnd(true);
    if (restoreFocus && !view.classList.contains('hidden')) {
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

  function spotlightImage(item) {
    return art(item.backdrop_path, fireTV ? 'w1280' : 'original') || art(item.poster_path, 'w780');
  }

  function makeSpotlight(item, container = spotlight) {
    const hero = element('div', 'provider-hero');
    const image = spotlightImage(item);
    if (image) {
      const fallback = art(item.backdrop_path, 'w780') || art(item.poster_path, 'w342');
      const layers = [image, fallback].filter(Boolean).map(src => `url("${src}")`);
      hero.style.backgroundImage = layers.join(', ');
    }
    const title = titleOf(item);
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
    const playLabel = element('span', '', item.resume ? 'Continue Watching' : current === 'netflix' ? 'Play' : 'Watch Now');
    watch.append(...(current === 'disney' ? [playLabel, playIcon] : [playIcon, playLabel]));
    watch.onclick = () => void play(item.id, item.media_type, current, item.resume?.next);
    actions.append(watch);
    if (current !== 'disney') {
      const info = element('button', 'provider-action provider-info');
      info.type = 'button';
      info.append(icon('info-circle'), element('span', '', 'More Info'));
      info.onclick = () => void preview(item.id, item.media_type, current);
      if (current === 'prime') actions.prepend(info);
      else actions.append(info);
    }
    const add = element('button', 'provider-action provider-save');
    add.type = 'button';
    const sync = () => {
      const saved = userCollection.some(entry => entry.id === item.id && entry.media_type === item.media_type);
      add.replaceChildren(icon(saved ? 'check' : 'plus'));
      add.setAttribute('aria-label', saved ? 'In My List' : 'Add to My List');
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
    copy.append(name, metadata);
    if (item.overview) copy.append(element('p', 'provider-overview', item.overview));
    copy.append(actions);
    if (current === 'prime' && !channel) {
      const included = element('p', 'prime-availability');
      const mark = icon('check');
      mark.classList.add('prime-included-tick');
      included.append(mark, document.createTextNode('Included with Prime'));
      copy.append(included);
    } else if (channel) copy.append(element('p', 'prime-availability', `Available with ${channel.name} on Prime Video`));
    hero.append(copy);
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
    addTitleArtwork(name, item.media_type, item.id);
  }

  function makeFeaturedGallery(movies, shows) {
    const newest = newReleases([...featuredLatest, ...movies, ...shows]);
    const featured = distinctTitles([
      featuredResume, featuredEndgame, movies[0], shows[0], newest[0], movies[1], shows[1],
      ...newest.slice(1, 4), ...movies, ...shows
    ].filter(item => item?.backdrop_path || item?.poster_path)).slice(0, 7);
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
    let row = registry.get(label);
    if (ranked && row) return row.shelf;
    if (!row) {
      const shelf = element('section', 'provider-shelf');
      shelf.append(element('h3', '', label));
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
    for (const [index, item] of titles.entries()) {
      const key = `${item.media_type}:${item.id}`;
      if (cards.has(key)) continue;
      const card = element('button', 'provider-title-card');
      card.type = 'button';
      const title = titleOf(item);
      const playMark = icon('play');
      playMark.classList.add('provider-card-play');
      const rank = index + 1;
      card.setAttribute('aria-label', ranked ? `Number ${rank}, ${title}` : `Open ${title}`);
      const src = (portrait ? art(item.poster_path, current === 'disney' ? 'w500' : 'w342')
        : art(item.backdrop_path, current === 'prime' ? 'w780' : 'w500'))
        || art(item.poster_path, 'w342');
      const artwork = ranked ? element('div', 'prime-rank-art') : card;
      if (ranked) card.append(artwork);
      if (src) {
        const image = element('img');
        image.src = src;
        image.alt = '';
        image.loading = searching && index < 8 ? 'eager' : 'lazy';
        image.decoding = 'async';
        const fallback = art(item.poster_path, 'w342') || art(item.backdrop_path, 'w300');
        image.onerror = () => {
          if (fallback && image.src !== fallback) image.src = fallback;
          else image.remove();
        };
        artwork.append(image);
      }
      {
        const caption = element('span', 'provider-card-caption', title);
        card.append(caption);
        if (!ranked) {
          let requested = false;
          const showTitleArtwork = () => {
            if (requested) return;
            requested = true;
            caption.replaceChildren(element('span', 'title-text-fallback', title));
            addTitleArtwork(caption, item.media_type, item.id);
          };
          card.addEventListener('pointerenter', showTitleArtwork, { once: true });
          card.addEventListener('focus', showTitleArtwork, { once: true });
        }
      }
      if (ranked) {
        const number = element('strong', 'prime-rank', String(rank));
        number.setAttribute('aria-hidden', 'true');
        card.append(number);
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
    }
    if (searching) {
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
    if (mode === 'all' && !brand && (page.movie && page.tv || !spotlight.childElementCount)) {
      makeFeaturedGallery(items.movie, items.tv);
    }
    if (view.hasAttribute('data-personalized')) showRecommended(all);
    const groups = [];
    const add = (label, list, portrait = ['disney', 'hbo'].includes(current)) => {
      if (list.length) groups.push(makeRow(label, list, portrait));
    };
    if (mode === 'list') {
      add('Movies', items.movie);
      add('Series', items.tv);
    } else if (mode === 'all' && current === 'apple') {
      add(catalog.series, items.tv, false);
      add(catalog.featured, items.movie, false);
      add('Drama', all.filter(item => item.genre_ids?.includes(18)).slice(0, 12), true);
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
      const australianTitles = channel ? [] : region === 'AU' ? all : primeAustralia || [];
      const ranked = australianTitles.filter(item => Number.isFinite(item.popularity))
        .sort((a, b) => b.popularity - a.popularity).slice(0, 10);
      if (ranked.length === 10 && (region !== 'AU' || (page.movie > 0 && page.tv > 0))) {
        groups.push(makeRow('Top 10 in Australia', ranked, false, true));
      }
      add(catalog.series, items.tv);
      add(catalog.featured, items.movie);
    } else if (mode === 'originals') {
      add(`${catalog.name} productions`, items.movie, true);
      add(`${catalog.name} original series`, items.tv, true);
    } else {
      add(mode === 'all' && !brand ? catalog.featured : 'Movies', items.movie);
      add(mode === 'all' && !brand ? catalog.series : 'Series', items.tv);
    }
    if (browseModes.includes(mode)) {
      for (const [label, titles] of supplementalRows) add(label, titles);
      const recent = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
      const releases = newReleases(all).filter(item => (item.release_date || item.first_air_date) >= recent).slice(0, shelfLimit);
      if (releases.length >= shelfMinimum) add('Recently Released', releases);
    }
    groups.forEach((group, index) => {
      if (rows.children[index] !== group) rows.insertBefore(group, rows.children[index] || null);
    });
  }

  function showRecommended(catalog = [...items.movie, ...items.tv]) {
    if (!view.hasAttribute('data-personalized') || shelves.get('Recommended for you')?.cards.size >= 14) return;
    const popular = [...catalog].sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
    const picks = distinctTitles([...(recommended?.picks || []), ...popular])
      .filter(item => !recommended?.excluded.has(titleKey(item))).slice(0, 14);
    if (!picks.length) return;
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
      const entry = results?.find(item => item.catalog?.backdrop_path || item.catalog?.poster_path);
      featuredResume = entry ? { ...entry.catalog, id: Number(entry.id), media_type: entry.type, resume: entry } : null;
      if (items.movie.length || items.tv.length) makeFeaturedGallery(items.movie, items.tv);
    }).catch(() => {});
    void recommend(available, valid).catch(() => ({ picks: [], excluded: new Set() })).then(result => {
      if (!valid()) return;
      recommended = result;
      picksSection.replaceChildren();
      shelves.delete('Recommended for you');
      showRecommended();
    });
  }

  function placeAccountMenu() {
    const destination = ['disney', 'netflix'].includes(current) && !view.classList.contains('hidden') ? accountSlot : accountHome;
    if (accountMenu.parentElement !== destination) {
      setAccountMenu(false);
      destination.append(accountMenu);
    }
  }

  function catalogMembership() {
    const key = channel ? `prime:${channel.name}` : current;
    if (!savedMembership.has(key)) savedMembership.set(key, new Map());
    return savedMembership.get(key);
  }

  function providerForApp(app = current) {
    const catalog = watchApps[app];
    if (app === 'prime' && channel) return { ...catalog, ...channel, featured: `Movies on ${channel.name}`, series: `Series on ${channel.name}` };
    return app === 'prime' && region !== 'AU' ? { ...catalog, ids: [...catalog.ids, 9] } : catalog;
  }

  async function verifyMembership(entries, type, provider, membership, accepts, fresh = false) {
    const unknown = entries.filter(item => !membership.has(titleKey(item)));
    const { matches, incomplete } = await availableTitles(unknown, type, provider.ids, region, accepts, fresh);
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
    const types = titleTypes.filter(type => mode === 'all' || mode === type ||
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
      const originals = channel ? [channel] : [
        { ...provider, originals: 'Prime Originals' }, primeChannels.paramount, primeChannels.max
      ];
      const today = new Date().toISOString().slice(0, 10);
      for (const service of originals) {
        add(service.originals, () => discover('tv', { with_networks: service.network, 'first_air_date.lte': today }, service, {}),
          1, service === channel || service.originals === 'Prime Originals');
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
    await Promise.allSettled(Array.from({ length: 3 }, async () => {
      while (jobs.length && accepts()) await jobs.shift()().catch(() => {});
    }));
  }

  async function load() {
    const run = generation;
    if (busyGeneration === run || view.classList.contains('hidden')) return;
    busyGeneration = run;
    const scope = mode;
    const catalog = watchApps[current];
    const provider = providerForApp();
    const membership = catalogMembership();
    const selection = { companies: brand?.dataset.companies, originals: scope === 'originals' };
    const retry = failed;
    const previousCount = items.movie.length + items.tv.length;
    const hadRows = rows.childElementCount > 0;
    const types = (scope === 'all' || scope === 'list' || (scope === 'originals' && provider.originalsCompanies)
      ? titleTypes : [scope === 'originals' ? 'tv' : scope])
      .filter(type => page[type] < lastPage[type]);
    // A horizontal shelf can grow without moving the bottom of the page.
    // Only rearm the vertical trigger when the page actually gets taller.
    const previousEnd = pageEnd.getBoundingClientRect().top + window.scrollY;
    canPage = false;
    retryButton.disabled = true;
    view.setAttribute('aria-busy', 'true');
    status.textContent = 'Loading titles…';
    const accepts = () => run === generation && !view.classList.contains('hidden');
    async function loadPage(type) {
      const next = page[type] + 1;
      let data;
      let incomplete = false;
      if (scope === 'list') {
        const saved = library.filter(item => item.media_type === type);
        const batch = saved.slice((next - 1) * 20, next * 20);
        incomplete = await verifyMembership(batch, type, provider, membership, accepts, retry);
        data = { results: batch.filter(item => membership.get(titleKey(item))), total_pages: Math.ceil(saved.length / 20) };
      } else if (current === 'prime' && !channel && region === 'AU' && type === 'movie' && ['all', 'movie'].includes(scope)) {
        const partitions = await Promise.all(primeAustraliaMovieRanges.map(async (dates, index) => {
          if (next > primeMoviePages[index]) return null;
          const result = await catalogRequest(catalogUrl(provider, type, next, region, selection, dates), retry);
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
        data = await catalogRequest(catalogUrl(provider, type, next, region, selection), retry);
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
      if (batch.length && (scope !== 'all' || current !== 'prime')) draw();
      if (incomplete) throw new Error('List availability check incomplete');
    }
    const australianChart = current === 'prime' && !channel && scope === 'all' && region !== 'AU' && !primeAustralia
      ? Promise.all(titleTypes.map(async type => {
        const data = await catalogRequest(catalogUrl(catalog, type, 1, 'AU', selection), retry);
        if (!Array.isArray(data?.results)) throw new Error('Australian chart unavailable');
        return data.results.filter(item => Number.isSafeInteger(item.id)).map(item => ({ ...item, media_type: type }));
      })).then(lists => {
        if (accepts()) primeAustralia = lists.flat();
      }).catch(() => {})
      : Promise.resolve();
    const results = await Promise.allSettled(types.map(loadPage));
    await australianChart;
    if (!accepts()) return;
    draw();
    if (!hadRows && rows.childElementCount && !reducedMotion.matches && !fireTV) {
      rows.animate([{ opacity: 0, transform: 'translateY(5px)' }, { opacity: 1, transform: 'none' }],
        { duration: 220, easing: 'ease-out' });
    }
    failed = results.some(result => result.status === 'rejected');
    const hasMore = types.some(type => page[type] < lastPage[type]);
    const count = items.movie.length + items.tv.length;
    const advanced = count > previousCount;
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
    canPage = hasMore && !failed && (advanced || tryEmptyPage || scope === 'list');
    const end = pageEnd.getBoundingClientRect().top + window.scrollY;
    observePageEnd(tryEmptyPage || (scope === 'list' && !advanced) || end > previousEnd + 1);
  }

  function reset(type = 'all', group = null) {
    closeInlineSearch();
    generation++;
    personalRun++;
    clearTimeout(featuredTimer);
    featuredKey = featuredSignature = featuredResume = featuredEndgame = null;
    featuredLatest = [];
    heroBackdrop = null;
    resumeSection.hidden = true;
    resumeRow.replaceChildren();
    picksSection.replaceChildren();
    recommended = null;
    view.toggleAttribute('data-personalized', type === 'all' && !group && !channel);
    failed = false;
    mode = type;
    view.dataset.catalogMode = type;
    brand = group;
    supplementalRows = new Map();
    searchIndex = new Map();
    page = { movie: 0, tv: 0 };
    lastPage = { movie: catalogPageLimit, tv: catalogPageLimit };
    items = { movie: [], tv: [] };
    primeAustralia = null;
    primeMoviePages = primeAustraliaMovieRanges.map(() => catalogPageLimit);
    library = type === 'list' ? userCollection.map(item => ({ ...item, id: Number(item.id) })) : [];
    spotlight.replaceChildren();
    clearShelves();
    sportsButton.hidden = current !== 'hbo';
    sportsButton.setAttribute('aria-pressed', String(type === 'sports'));
    sportsPanel.hidden = type !== 'sports';
    listButton.setAttribute('aria-pressed', String(type === 'list'));
    brandShelf.hidden = current !== 'disney' || type !== 'all';
    updateBrandPlayback();
    for (const tab of tabs) tab.setAttribute('aria-pressed', String(!brand && (!channel || mode !== 'all') && mode === tab.dataset.providerType));
    channelGroup.hidden = current !== 'prime';
    for (const button of channelButtons) {
      button.setAttribute('aria-pressed', String(channel === (primeChannels[button.dataset.primeChannel] || null)));
    }
    for (const button of brands) button.setAttribute('aria-pressed', String(brand === button));
    originals.hidden = current === 'prime';
    originals.setAttribute('aria-pressed', String(mode === 'originals'));
    for (const [label, standard, prime] of navLabels) label.textContent = current === 'prime' ? prime : standard;
    if (current === 'prime' && searchButton.parentElement !== navLinks) {
      seriesTab.before(moviesTab);
      navLinks.append(searchButton);
    } else if (current !== 'prime' && searchButton.parentElement === navLinks) {
      moviesTab.before(seriesTab);
      navLinks.after(searchButton);
    }
    const name = channel ? `${channel.name} on Prime Video` : watchApps[current].name;
    const suffix = group ? group.dataset.brandName || group.querySelector('img')?.alt
      : { list: current === 'prime' ? 'Saved' : 'My List', sports: 'Live Sports' }[type];
    heading.textContent = suffix ? `${name} · ${suffix}` : name;
    heading.classList.toggle('sr-only', current !== 'prime' || type !== 'list');
    window.scrollTo(0, 0);
    if (type !== 'all' || group) stopIntro(false);
    if (type === 'sports') {
      showHboSports();
    } else {
      if (type === 'list') {
        const membership = catalogMembership();
        for (const item of library) {
          if (membership.get(titleKey(item))) items[item.media_type]?.push(item);
        }
        draw();
      }
      void load();
      if (browseModes.includes(type)) void loadSupplementalRows();
      if (type === 'all' && !group) {
        seedFeatured();
        precheckSaved();
        if (!channel) refreshPersonalShelves();
      }
    }
    animateCatalogPage();
  }

  let pageAnimation;
  function animateCatalogPage() {
    pageAnimation?.cancel();
    if (!launch.hidden || reducedMotion.matches || fireTV) return;
    pageAnimation = view.querySelector('.provider-main').animate([
      { opacity: 0.45, transform: 'translateY(7px)' },
      { opacity: 1, transform: 'translateY(0)' }
    ], { duration: 260, easing: 'cubic-bezier(.2,.7,.25,1)' });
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
    searchContent.setAttribute('aria-busy', 'false');
    showSearchContent(false);
    inlineMore.hidden = true;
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
    inlineMore.hidden = true;
    searchContent.setAttribute('aria-busy', 'true');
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
        let found = 0;
        let incomplete = false;
        for (let index = 0; index < entries.length && accepts(); index += 5) {
          const batch = entries.slice(index, index + 5);
          if (!genre) {
            updateSearchMatches(batch.filter(item => membership.get(titleKey(item))), term, genre);
            if (await verifyMembership(batch, type, provider, membership, accepts)) incomplete = true;
          }
          if (!accepts()) return;
          const matches = genre ? batch : batch.filter(item => membership.get(titleKey(item)));
          found += matches.length;
          updateSearchMatches(matches, term, genre);
        }
        if (incomplete) throw new Error('Availability unavailable');
        inlinePage[type] = page < Math.min(catalogPageLimit, Number(data.total_pages)) ? page : null;
        if (found) return;
      }
    }));
    if (!accepts()) return;
    inlineBusy = false;
    searchContent.setAttribute('aria-busy', 'false');
    const failed = results.some(result => result.status === 'rejected');
    const haveMore = failed || titleTypes.some(type => inlinePage[type] !== null);
    inlineStatus.textContent = failed ? 'Some matches could not load.'
      : inlineMatches.length ? '' : haveMore ? 'No matches yet.' : `No matches on ${provider.name}.`;
    inlineMore.textContent = failed ? 'Try again' : 'More matches';
    inlineMore.hidden = !haveMore;
  }

  function queueInlineSearch(delay = 120) {
    clearTimeout(inlineTimer);
    const run = ++inlineRun;
    inlineBusy = false;
    inlinePage = { movie: 0, tv: 0 };
    inlineMatches = [];
    inlineMore.hidden = true;
    clearSearchResults();
    const term = inlineQuery.value.trim();
    showSearchContent(Boolean(term));
    inlineStatus.textContent = '';
    searchContent.setAttribute('aria-busy', String(Boolean(term)));
    if (!term) return;
    window.scrollTo(0, 0);
    const genre = searchGenre(term);
    if (!genre) {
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
    channel = null;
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
  listButton.onclick = () => reset('list');
  function closeSearchAndFocus() {
    closeInlineSearch();
    searchButton.focus();
  }
  searchButton.onclick = () => {
    if (!inlineSearch.hidden) closeSearchAndFocus();
    else {
      const label = `Search ${providerForApp().name}`;
      inlineForm.setAttribute('aria-label', label);
      document.getElementById('providerInlineLabel').textContent = label;
      inlineSearch.hidden = false;
      searchButton.setAttribute('aria-expanded', 'true');
      inlineQuery.focus();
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
  inlineMore.onclick = () => void loadInlineSearch(inlineRun);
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
  for (const button of channelButtons) {
    button.onclick = () => {
      channel = primeChannels[button.dataset.primeChannel] || null;
      reset();
    };
  }
  originals.onclick = () => reset('originals');
  sportsButton.onclick = () => reset('sports');
  for (const tab of view.querySelectorAll('[data-provider-type]')) tab.onclick = () => {
    if (tab.dataset.providerType !== mode || brand) reset(tab.dataset.providerType);
    else {
      closeInlineSearch();
      window.scrollTo(0, 0);
    }
  };
  for (const button of brands) {
    button.onclick = () => reset('all', brand === button ? null : button);
  }
  spotlight.addEventListener('focusout', () => queueMicrotask(() => {
    if (mode === 'all' && !brand && !view.classList.contains('hidden')) makeFeaturedGallery(items.movie, items.tv);
  }));
  const modal = document.getElementById('itemModal');
  const viewObserver = new MutationObserver(() => {
    placeAccountMenu();
    if (!view.classList.contains('hidden')) return;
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
  if (modal) new MutationObserver(() => {
    if (mode === 'list' && !view.classList.contains('hidden') && modal.classList.contains('hidden') &&
        (userCollection.length !== library.length || userCollection.some((item, index) =>
          Number(item.id) !== library[index]?.id || item.media_type !== library[index]?.media_type))) reset('list');
  }).observe(modal, { attributes: true, attributeFilter: ['class'] });
  window.addEventListener('opencloud:progress-refreshed', refreshPersonalShelves);
  window.addEventListener('opencloud:player-closed', () => {
    if (view.hasAttribute('data-personalized')) refreshPersonalShelves();
  });
  retryButton.onclick = () => void load();
}
