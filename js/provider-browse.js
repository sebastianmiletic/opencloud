import { fireTV, nativeFireTV } from './fire-tv.js';
import { setAccountMenu } from './accessibility.js';
import { fetchWithAuth } from './api.js';
import { BASE_URL, HERO_SLIDE_DURATION, IMG_BASE } from './config.js';
import { isElectron, isTauri, openExternal } from './desktop.js';
import { userCollection, userHistory } from './state.js';
import { mergeSearchTitles, rankSearchTitles, searchCollectionId } from './search-ranking.js';
import { addTitleArtwork } from './title-art.js';
import { showToast } from './utils.js';

const watchApps = {
  netflix: { ids: [8, 1796, 175], name: 'Netflix', network: 213, originalsCompanies: '11073|178464|185004|198834|145174|171251', featured: 'Popular movies', series: 'Popular series' },
  prime: { ids: [119, 2100], name: 'Prime Video', network: 1024, featured: 'Movies included with Prime', series: 'Series included with Prime' },
  disney: { ids: [337], name: 'Disney+', network: 2739, featured: 'Popular movies', series: 'Popular series' },
  hbo: { ids: [1899], name: 'HBO Max', network: '49|3186', featured: 'Movies on HBO Max', series: 'Series on HBO Max' },
  apple: { ids: [350], name: 'Apple TV+', network: 2552, featured: 'Movies on Apple TV+', series: 'Series on Apple TV+' }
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
const scopedModes = ['search', 'list', 'history'];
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
  const form = document.getElementById('providerSearchForm');
  const query = document.getElementById('providerQuery');
  const searchButton = document.getElementById('providerSearch');
  const listButton = document.getElementById('providerList');
  const historyButton = document.getElementById('providerHistory');
  const tabs = [...view.querySelectorAll('.provider-nav-links [data-provider-type]')];
  const brandShelf = document.getElementById('providerBrands');
  const brands = [...view.querySelectorAll('[data-provider-brand]')];
  const brandVideos = [...brandShelf.querySelectorAll('video')];
  const regionNames = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;
  const attribution = document.getElementById('providerAttribution');
  const resumeSection = document.getElementById('providerResume');
  const resumeRow = document.getElementById('providerResumeRow');
  const picksSection = document.getElementById('providerPicks');
  const accountMenu = document.querySelector('#accountBtn').closest('.account-menu');
  const accountHome = accountMenu.parentElement;
  const accountSlot = document.getElementById('providerAccountSlot');
  const launch = document.getElementById('providerLaunch');
  const introVideo = document.getElementById('providerIntroVideo');
  const covered = [view.querySelector('.provider-navigation'), spotlight, view.querySelector('.provider-shelves')];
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
    const allowMotion = !brandShelf.hidden && launch.hidden && !document.hidden && !reducedMotion.matches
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
  if (nativeFireTV) attribution.removeAttribute('href');
  const region = watchRegion();
  const regionLabel = regionNames?.of(region) || region;
  let current;
  let mode;
  let featuredTimer;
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
  let searchTimer;
  let searchTerm = '';
  let busyGeneration = -1;
  let failed = false;
  let canPage = false;
  let observingPageEnd = false;
  const pageObserver = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) loadNext();
  }, { rootMargin: '0px 0px 320px' });

  function loadNext() {
    if (canPage && launch.hidden && !view.classList.contains('hidden')) void load();
  }

  function observePageEnd(refresh = false) {
    const observe = canPage && launch.hidden;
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
    for (const section of covered) section.inert = false;
    updateBrandPlayback();
    if (restoreFocus) observePageEnd();
    if (restoreFocus && !view.classList.contains('hidden')) heading.focus({ preventScroll: true });
  }

  function startIntro(app) {
    const standard = providerIntros[app];
    if (!standard || reducedMotion.matches) return false;
    const largeDisplay = screen.width * devicePixelRatio >= 2880;
    const prefer6k = app === 'prime' && canPlayPrime6k && largeDisplay && !navigator.connection?.saveData;
    const controller = new AbortController();
    const session = intro = { controller, timeout: null };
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
      // Cap the intro if a stream stalls partway through.
      session.timeout = setTimeout(finish, 8500);
    }, options);
    launch.setAttribute('aria-label', `${watchApps[app].name} intro`);
    launch.hidden = false;
    for (const section of covered) section.inert = true;
    updateBrandPlayback();
    launch.focus({ preventScroll: true });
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

  function makeSpotlight(item, container = spotlight) {
    const hero = element('div', 'provider-hero');
    const image = art(item.backdrop_path, 'original') || art(item.poster_path, 'w780');
    if (image) hero.style.backgroundImage = `url("${image}")`;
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
    const playLabel = element('span', '', current === 'netflix' ? 'Play' : 'Watch Now');
    watch.append(...(current === 'disney' ? [playLabel, playIcon] : [playIcon, playLabel]));
    watch.onclick = () => void play(item.id, item.media_type, current);
    actions.append(watch);
    if (current !== 'disney') {
      const info = element('button', 'provider-action');
      info.type = 'button';
      info.append(icon('info-circle'), element('span', '', 'More Info'));
      info.onclick = () => void preview(item.id, item.media_type, current);
      actions.append(info);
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
      try { await save(item); }
      catch { showToast('Could not save this title', 'error'); }
      finally { sync(); }
    };
    actions.append(add);
    copy.append(name, metadata);
    if (item.overview) copy.append(element('p', 'provider-overview', item.overview));
    if (current === 'prime') {
      const included = element('p', 'prime-availability');
      included.append(icon('check-circle'), document.createTextNode('Included with Prime'));
      copy.append(included);
    }
    copy.append(actions);
    hero.append(copy);
    container.replaceChildren(hero);
    if (Object.hasOwn(providerIntros, current)) addTitleArtwork(name, item.media_type, item.id);
  }

  function makeFeaturedGallery(movies, shows) {
    const candidates = [shows[0], movies[0], shows[1], movies[1], ...shows.slice(2), ...movies.slice(2)]
      .filter(item => item?.backdrop_path).slice(0, 4);
    const featured = candidates.length ? candidates : [...shows, ...movies].slice(0, 1);
    if (featured.length < 2) {
      if (featured[0]) makeSpotlight(featured[0]);
      return;
    }
    const gallery = element('section', 'provider-editorial');
    gallery.setAttribute('aria-label', 'Featured titles');
    const stage = element('div', 'provider-editorial-stage');
    const dots = current === 'disney';
    const rail = element('div', dots ? 'hero-dots provider-hero-dots' : 'provider-feature-options');
    rail.setAttribute('role', 'group');
    rail.setAttribute('aria-label', 'Choose a featured title');
    const controls = featured.map((item, index) => {
      if (dots && fireTV) return element('span', 'hero-dot');
      const button = element('button', dots ? 'hero-dot' : 'provider-feature-option');
      button.type = 'button';
      if (dots) {
        button.setAttribute('aria-label', `Show featured title ${index + 1} of ${featured.length}: ${titleOf(item)}`);
        return button;
      }
      if (current === 'prime') {
        const image = element('img');
        image.src = art(item.backdrop_path, 'w500');
        image.alt = '';
        image.decoding = 'async';
        image.onerror = () => image.remove();
        button.append(image);
      }
      button.append(element('span', '', titleOf(item)));
      return button;
    });
    function show(index) {
      controls.forEach((control, slot) => {
        control.classList.toggle('active', index === slot);
        if (control.tagName === 'BUTTON') control.setAttribute('aria-pressed', String(index === slot));
      });
      makeSpotlight(featured[index], stage);
      queueSlide(index);
    }
    function queueSlide(index) {
      if (!dots || reducedMotion.matches) return;
      clearTimeout(featuredTimer);
      featuredTimer = setTimeout(() => {
        if (!gallery.isConnected || view.classList.contains('hidden') || reducedMotion.matches) return;
        if (document.hidden || !launch.hidden || stage.contains(document.activeElement)) queueSlide(index);
        else show((index + 1) % featured.length);
      }, HERO_SLIDE_DURATION);
    }
    if (dots && fireTV) rail.setAttribute('aria-hidden', 'true');
    else controls.forEach((control, index) => { control.onclick = () => show(index); });
    rail.append(...controls);
    gallery.append(stage, rail);
    spotlight.replaceChildren(gallery);
    show(0);
  }

  function makeRow(label, titles, portrait, ranked = false) {
    let row = shelves.get(label);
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
      if (mode === 'search' || ((expandedCatalogs.includes(current) || current === 'prime') && (mode !== 'all' || brand))) {
        strip.classList.add('provider-catalog-grid');
      }
      strip.tabIndex = 0;
      strip.setAttribute('role', 'region');
      strip.setAttribute('aria-label', label);
      if (!ranked) strip.addEventListener('scroll', () => {
        const remaining = strip.scrollWidth - strip.clientWidth - strip.scrollLeft;
        if (strip.scrollLeft > 0 && remaining < 280) loadNext();
      }, { passive: true });
      shelf.append(strip);
      row = { shelf, strip, cards: new Map() };
      shelves.set(label, row);
    }
    const { shelf, strip, cards } = row;
    for (const [index, item] of titles.entries()) {
      const key = `${item.media_type}:${item.id}`;
      if (cards.has(key)) continue;
      const card = element('button', 'provider-title-card');
      card.type = 'button';
      const title = titleOf(item);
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
        image.loading = 'lazy';
        image.onerror = () => image.remove();
        artwork.append(image);
      }
      if (mode === 'search') {
        const details = element('span', 'provider-result-copy');
        const year = (item.release_date || item.first_air_date || '').slice(0, 4);
        details.append(element('strong', '', title), element('small', '',
          [item.media_type === 'tv' ? 'Series' : 'Movie', year].filter(Boolean).join(' · ')));
        card.append(details);
      } else {
        card.append(element('span', '', title));
      }
      if (ranked) {
        const number = element('strong', 'prime-rank', String(rank));
        number.setAttribute('aria-hidden', 'true');
        card.append(number);
      }
      card.onclick = () => void preview(item.id, item.media_type, current);
      if (!ranked) card.addEventListener('focus', () => {
        // Directional remotes can reach the last cards without a scroll event.
        const position = Array.prototype.indexOf.call(strip.children, card);
        if (position >= strip.childElementCount - 2) loadNext();
      });
      cards.set(key, card);
      strip.append(card);
    }
    if (mode === 'search') {
      const focused = document.activeElement;
      titles.forEach((item, index) => {
        const card = cards.get(`${item.media_type}:${item.id}`);
        if (strip.children[index] !== card) strip.insertBefore(card, strip.children[index] || null);
      });
      if (focused instanceof HTMLElement && strip.contains(focused)) focused.focus({ preventScroll: true });
    }
    return shelf;
  }

  function draw() {
    const catalog = watchApps[current];
    const all = [...items.movie, ...items.tv];
    if (!scopedModes.includes(mode) && !spotlight.childElementCount) {
      if (mode === 'all' && !brand && ['disney', 'prime'].includes(current)) {
        makeFeaturedGallery(items.movie, items.tv);
      } else {
        const lead = all.find(item => item.backdrop_path) || all[0];
        if (lead) makeSpotlight(lead);
      }
    }
    if (view.hasAttribute('data-personalized')) showRecommended(all);
    const groups = [];
    const add = (label, list, portrait = ['disney', 'hbo'].includes(current)) => {
      if (list.length) groups.push(makeRow(label, list, portrait));
    };
    if (mode === 'search') {
      add('Titles', rankSearchTitles(all, searchTerm), false);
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
      const genres = [[16, 'Animated'], [878, 'Science Fiction'], [35, 'Comedy'], [12, 'Adventure'], [27, 'Horror'], [10752, 'War']];
      add(catalog.featured, items.movie);
      add(catalog.series, items.tv);
      for (const [genre, label] of genres) add(label, all.filter(item => item.genre_ids?.includes(genre)));
    } else if (current === 'prime' && mode === 'all') {
      const australianTitles = region === 'AU' ? all : primeAustralia || [];
      const ranked = australianTitles.filter(item => Number.isFinite(item.popularity))
        .sort((a, b) => b.popularity - a.popularity).slice(0, 10);
      if (ranked.length === 10 && (region !== 'AU' || (page.movie > 0 && page.tv > 0))) {
        groups.push(makeRow('Top 10 in Australia', ranked, false, true));
      }
      add(catalog.series, items.tv);
      add(catalog.featured, items.movie);
      for (const [genre, label] of [[28, 'Action'], [18, 'Drama'], [35, 'Comedy']]) {
        add(label, all.filter(item => item.genre_ids?.includes(genre)));
      }
    } else if (mode === 'originals') {
      add(`${catalog.name} productions`, items.movie, true);
      add(`${catalog.name} original series`, items.tv, true);
    } else {
      add(mode === 'all' && !brand ? catalog.featured : 'Movies', items.movie);
      add(mode === 'all' && !brand ? catalog.series : 'Series', items.tv);
    }
    groups.forEach((group, index) => {
      if (rows.children[index] !== group) rows.insertBefore(group, rows.children[index] || null);
    });
  }

  function showRecommended(catalog = [...items.movie, ...items.tv]) {
    if (picksSection.childElementCount || !view.hasAttribute('data-personalized')) return;
    if (!recommended) return;
    const picks = recommended.picks.length ? recommended.picks : catalog
      .filter(item => !recommended.excluded.has(`${item.media_type}:${item.id}`))
      .sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
    if (picks.length) picksSection.append(makeRow('Recommended for you', picks.slice(0, 12), current === 'disney'));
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
    void resume(app, available, valid).catch(() => {});
    void recommend(available, valid).catch(() => ({ picks: [], excluded: new Set() })).then(result => {
      if (!valid()) return;
      recommended = result;
      picksSection.replaceChildren();
      shelves.delete('Recommended for you');
      showRecommended();
    });
  }

  function placeAccountMenu() {
    const destination = current === 'disney' && !view.classList.contains('hidden') ? accountSlot : accountHome;
    if (accountMenu.parentElement !== destination) {
      setAccountMenu(false);
      destination.append(accountMenu);
    }
  }

  async function load() {
    const run = generation;
    if (busyGeneration === run || view.classList.contains('hidden')) return;
    busyGeneration = run;
    const scope = mode;
    const term = searchTerm;
    const catalog = watchApps[current];
    const provider = current === 'prime' && region !== 'AU' ? { ...catalog, ids: [...catalog.ids, 9] } : catalog;
    const selection = { companies: brand?.dataset.companies, originals: scope === 'originals' };
    const retry = failed;
    const previousCount = items.movie.length + items.tv.length;
    const types = (scope === 'all' || scopedModes.includes(scope) || (scope === 'originals' && provider.originalsCompanies)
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
      if (scope === 'list' || scope === 'history') {
        const saved = library.filter(item => item.media_type === type);
        data = { results: saved.slice((next - 1) * 20, next * 20), total_pages: Math.ceil(saved.length / 20) };
      } else if (current === 'prime' && region === 'AU' && type === 'movie' && ['all', 'movie'].includes(scope)) {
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
        const url = scope === 'search'
          ? `${BASE_URL}/search/${type}?${new URLSearchParams({ query: term, include_adult: 'false', language: 'en-US', page: next })}`
          : catalogUrl(provider, type, next, region, selection);
        const collectionId = scope === 'search' && next === 1 && type === 'movie' ? searchCollectionId(term) : null;
        const [result, franchise] = await Promise.all([
          catalogRequest(url, retry),
          collectionId ? catalogRequest(`${BASE_URL}/collection/${collectionId}?language=en-US`, retry).catch(() => null) : null
        ]);
        data = Array.isArray(franchise?.parts) && Array.isArray(result?.results)
          ? { ...result, results: mergeSearchTitles(franchise.parts, result.results) }
          : result;
      }
      if (!Array.isArray(data?.results)) throw new Error('Catalog unavailable');
      const result = scopedModes.includes(scope)
        ? await availableTitles(data.results, type, provider.ids, region, accepts, retry)
        : { matches: data.results, incomplete: false };
      if (!accepts()) return;
      const batch = result.matches.filter(item => Number.isSafeInteger(item.id))
        .map(item => ({ ...item, media_type: type }));
      items[type] = [...new Map([...items[type], ...batch].map(item => [item.id, item])).values()];
      if (result.incomplete) throw new Error('Availability check incomplete');
      page[type] = next;
      lastPage[type] = Math.min(catalogPageLimit, Number(data.total_pages) || next);
      if (!launch.hidden && items[type].length && !(current === 'prime' && scope === 'all')) {
        draw();
      }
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
    const results = await Promise.allSettled(types.map(async type => {
      const previous = items[type].length;
      // Global results can span several pages before reaching a title available on this service.
      const attempts = scope === 'search' ? 6 : 1;
      for (let attempt = 0; attempt < attempts && accepts() && page[type] < lastPage[type]; attempt++) {
        await loadPage(type);
        if (items[type].length > previous) break;
      }
    }));
    await australianChart;
    if (!accepts()) return;
    draw();
    failed = results.some(result => result.status === 'rejected');
    const hasMore = types.some(type => page[type] < lastPage[type]);
    const count = items.movie.length + items.tv.length;
    const advanced = count > previousCount;
    const tryEmptyPage = !count && scope !== 'search' && Math.max(page.movie, page.tv) < 3;
    const maxedOut = expandedCatalogs.includes(current) && browseModes.includes(scope) &&
      types.some(type => page[type] >= catalogPageLimit);
    status.textContent = failed ? 'Some titles could not load. Try again.'
      : scope === 'search' && !count ? `No matches found on ${provider.name}. Try a different title.`
      : maxedOut ? 'Search by title to find more.'
      : !advanced && hasMore && !tryEmptyPage
        ? 'Try a different title to find more matches.'
        : !count && !hasMore ? 'No titles are available for this selection.' : '';
    retryButton.hidden = !failed;
    retryButton.disabled = false;
    view.setAttribute('aria-busy', 'false');
    busyGeneration = -1;
    canPage = hasMore && !failed && (advanced || tryEmptyPage);
    const end = pageEnd.getBoundingClientRect().top + window.scrollY;
    observePageEnd(tryEmptyPage || end > previousEnd + 1);
  }

  function reset(type = 'all', group = null) {
    clearTimeout(searchTimer);
    generation++;
    personalRun++;
    clearTimeout(featuredTimer);
    resumeSection.hidden = true;
    resumeRow.replaceChildren();
    picksSection.replaceChildren();
    recommended = null;
    view.toggleAttribute('data-personalized', type === 'all' && !group);
    failed = false;
    mode = type;
    view.dataset.catalogMode = type;
    brand = group;
    page = { movie: 0, tv: 0 };
    lastPage = { movie: catalogPageLimit, tv: catalogPageLimit };
    items = { movie: [], tv: [] };
    primeAustralia = null;
    primeMoviePages = primeAustraliaMovieRanges.map(() => catalogPageLimit);
    library = type === 'list' ? [...userCollection] : type === 'history'
      ? [...userHistory].sort((a, b) => new Date(b.watched_at) - new Date(a.watched_at)) : [];
    spotlight.replaceChildren();
    clearShelves();
    form.hidden = type !== 'search';
    sportsButton.hidden = current !== 'hbo';
    sportsButton.setAttribute('aria-pressed', String(type === 'sports'));
    sportsPanel.hidden = type !== 'sports';
    searchButton.setAttribute('aria-pressed', String(type === 'search'));
    listButton.setAttribute('aria-pressed', String(type === 'list'));
    historyButton.setAttribute('aria-pressed', String(type === 'history'));
    brandShelf.hidden = current !== 'disney' || type !== 'all';
    updateBrandPlayback();
    for (const tab of tabs) tab.setAttribute('aria-pressed', String(!brand && mode === tab.dataset.providerType));
    for (const button of brands) button.setAttribute('aria-pressed', String(brand === button));
    originals.setAttribute('aria-pressed', String(mode === 'originals'));
    const name = watchApps[current].name;
    const suffix = group ? group.dataset.brandName || group.querySelector('img')?.alt
      : { list: 'My List', history: 'History', sports: 'Live Sports' }[type];
    heading.textContent = suffix ? `${name} · ${suffix}` : name;
    heading.classList.toggle('sr-only', current !== 'prime' || !['list', 'history'].includes(type));
    window.scrollTo(0, 0);
    if (type !== 'all' || group) stopIntro(false);
    if (type === 'sports') {
      showHboSports();
    } else if (type === 'search' && !searchTerm) {
      view.setAttribute('aria-busy', 'false');
      status.textContent = 'Search movies and series on ' + name + '.';
    } else {
      void load();
      refreshPersonalShelves();
    }
  }

  function submitSearch() {
    const term = query.value.trim();
    if (mode === 'search' && term === searchTerm && rows.childElementCount) return;
    searchTerm = term;
    reset('search');
  }

  entry.addEventListener('click', event => {
    const app = event.target.closest('[data-watch-app]')?.dataset.watchApp;
    if (!Object.hasOwn(watchApps, app)) return;
    stopIntro(false);
    query.value = '';
    searchTerm = '';
    current = app;
    view.dataset.watchApp = app;
    attribution.hidden = false;
    navigate('provider');
    placeAccountMenu();
    reset();
    if (!startIntro(app)) heading.focus({ preventScroll: true });
  });
  document.getElementById('providerBack').onclick = () => {
    clearTimeout(searchTimer);
    generation++;
    stopIntro(false);
    navigate('home');
    entry.querySelector(`[data-watch-app="${current}"]`)?.focus();
  };
  historyButton.onclick = () => reset('history');
  listButton.onclick = () => reset('list');
  searchButton.onclick = () => {
    const label = `Search ${watchApps[current].name}`;
    document.getElementById('providerSearchLabel').textContent = label;
    query.placeholder = 'Movie or series title';
    submitSearch();
    query.focus({ preventScroll: true });
  };
  form.onsubmit = event => {
    event.preventDefault();
    submitSearch();
  };
  query.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      reset();
      searchButton.focus();
    } else if (event.key === 'ArrowDown') {
      const first = rows.querySelector('.provider-title-card');
      if (!first) return;
      event.preventDefault();
      first.focus();
    }
  });
  function queueSearch() {
    clearTimeout(searchTimer);
    generation++;
    clearShelves();
    status.textContent = query.value.trim() ? 'Searching…' : '';
    searchTimer = setTimeout(submitSearch, 260);
  }
  query.addEventListener('input', event => { if (!event.isComposing) queueSearch(); });
  query.addEventListener('compositionend', queueSearch);
  originals.onclick = () => reset('originals');
  sportsButton.onclick = () => reset('sports');
  for (const tab of view.querySelectorAll('[data-provider-type]')) tab.onclick = () => {
    if (tab.dataset.providerType !== mode || brand) reset(tab.dataset.providerType);
    else window.scrollTo(0, 0);
  };
  for (const button of brands) {
    button.onclick = () => reset('all', brand === button ? null : button);
  }
  const modal = document.getElementById('itemModal');
  const viewObserver = new MutationObserver(() => {
    placeAccountMenu();
    if (!view.classList.contains('hidden')) return;
    clearTimeout(featuredTimer);
    personalRun++;
    canPage = false;
    observePageEnd();
    generation++;
    clearTimeout(searchTimer);
    stopIntro(false);
    updateBrandPlayback();
  });
  viewObserver.observe(view, { attributes: true, attributeFilter: ['class'] });
  if (modal) new MutationObserver(() => {
    if (mode === 'list' && !view.classList.contains('hidden') && modal.classList.contains('hidden') &&
        (userCollection.length !== library.length || userCollection.some((item, index) =>
          item.id !== library[index]?.id || item.media_type !== library[index]?.media_type))) reset('list');
  }).observe(modal, { attributes: true, attributeFilter: ['class'] });
  window.addEventListener('opencloud:progress-refreshed', refreshPersonalShelves);
  window.addEventListener('opencloud:player-closed', () => {
    if (view.hasAttribute('data-personalized')) refreshPersonalShelves();
    if (mode === 'history' && !view.classList.contains('hidden')) reset('history');
  });
  retryButton.onclick = () => void load();
}
