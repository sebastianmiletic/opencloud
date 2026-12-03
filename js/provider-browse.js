import { fetchWithAuth } from './api.js';
import { BASE_URL, IMG_BASE } from './config.js';
import { userCollection } from './state.js';
import { addTitleArtwork } from './title-art.js';
import { showToast } from './utils.js';

const watchApps = {
  netflix: { id: 8, name: 'Netflix', network: 213, featured: 'Trending', series: 'Trending Series' },
  disney: { id: 337, name: 'Disney+', network: 2739, featured: 'Recommended For You', series: 'Popular Series' }
};

export function watchRegion(locale = navigator.language, zone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  if (zone?.startsWith('Australia/')) return 'AU';
  try { return new Intl.Locale(locale).region || 'US'; }
  catch { return 'US'; }
}

function catalogUrl({ id, network }, type, page, region, companies, originals) {
  const params = new URLSearchParams({
    with_watch_providers: id, watch_region: region, with_watch_monetization_types: 'flatrate',
    include_adult: 'false', language: 'en-US', sort_by: 'popularity.desc', page
  });
  if (companies) params.set('with_companies', companies);
  if (originals) params.set('with_networks', network);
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

export function initProviderBrowse({ navigate, preview, play, save, search }) {
  const view = document.getElementById('providerView');
  const entry = document.getElementById('watchApps');
  const heading = document.getElementById('providerTitle');
  const spotlight = document.getElementById('providerSpotlight');
  const status = document.getElementById('providerStatus');
  const rows = document.getElementById('providerRows');
  const more = document.getElementById('providerLoadMore');
  const originals = document.getElementById('providerOriginals');
  const tabs = [...view.querySelectorAll('.provider-nav-links [data-provider-type]')];
  const brands = [...view.querySelectorAll('[data-provider-brand]')];
  const region = watchRegion();
  const regionLabel = typeof Intl.DisplayNames === 'function'
    ? new Intl.DisplayNames(['en'], { type: 'region' }).of(region) : region;
  let current;
  let mode;
  let brand;
  let page;
  let lastPage;
  let generation = 0;
  let items;

  function makeSpotlight(item) {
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
      current === 'disney' && rating > 0 ? rating.toFixed(1) : ''].filter(Boolean).join(' · ')));
    const actions = element('div', 'provider-hero-actions');
    const watch = element('button', 'provider-action provider-play');
    watch.type = 'button';
    watch.append(icon('play'), element('span', '', current === 'netflix' ? 'Play' : 'Watch Now'));
    watch.onclick = () => void play(item.id, item.media_type);
    const info = element('button', 'provider-action');
    info.type = 'button';
    info.append(icon('circle-info'), element('span', '', 'More Info'));
    info.onclick = () => void preview(item.id, item.media_type);
    actions.append(watch, info);
    if (current === 'disney') {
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
    }
    copy.append(name, metadata);
    if (item.overview) copy.append(element('p', 'provider-overview', item.overview));
    copy.append(actions);
    hero.append(copy);
    spotlight.replaceChildren(hero);
    if (current === 'disney') addTitleArtwork(name, item.media_type, item.id);
  }

  function makeRow(label, titles, portrait) {
    const shelf = element('section', 'provider-shelf');
    shelf.append(element('h3', '', label));
    const strip = element('div', 'provider-strip');
    strip.dataset.art = portrait ? 'poster' : 'wide';
    for (const item of titles) {
      const card = element('button', 'provider-title-card');
      card.type = 'button';
      const title = titleOf(item);
      card.setAttribute('aria-label', `Open ${title}`);
      const src = (portrait ? art(item.poster_path, 'w342') : art(item.backdrop_path, 'w500'))
        || art(item.poster_path, 'w342');
      if (src) {
        const image = element('img');
        image.src = src;
        image.alt = '';
        image.loading = 'lazy';
        image.onerror = () => image.remove();
        card.append(image);
      }
      card.append(element('span', '', title));
      card.onclick = () => void preview(item.id, item.media_type);
      strip.append(card);
    }
    // The source frontends have navigable shelves. These use native scrolling
    // so touch, keyboard, and browser accessibility share one list.
    strip.tabIndex = 0;
    strip.setAttribute('role', 'region');
    strip.setAttribute('aria-label', label);
    shelf.append(strip);
    return shelf;
  }

  function draw() {
    const catalog = watchApps[current];
    const all = [...items.movie, ...items.tv];
    if (!spotlight.childElementCount) {
      const lead = all.find(item => item.backdrop_path) || all[0];
      if (lead) makeSpotlight(lead);
    }
    const groups = [];
    const add = (label, list, portrait = current === 'disney') => {
      if (list.length) groups.push(makeRow(label, list, portrait));
    };
    if (mode === 'all' && !brand && current === 'netflix') {
      const genres = [[16, 'Animated'], [878, 'Science Fiction'], [35, 'Comedy'], [12, 'Adventure'], [27, 'Horror'], [10752, 'War']];
      add(catalog.featured, items.movie);
      add(catalog.series, items.tv);
      for (const [genre, label] of genres) add(label, all.filter(item => item.genre_ids?.includes(genre)));
    } else if (mode === 'originals') {
      add(`${catalog.name} Originals`, items.tv, true);
    } else {
      add(mode === 'all' && !brand ? catalog.featured : 'Movies', items.movie);
      add(mode === 'all' && !brand ? catalog.series : 'Series', items.tv);
    }
    rows.replaceChildren(...groups);
  }

  async function load() {
    const run = generation;
    const types = (mode === 'all' ? ['movie', 'tv'] : [mode === 'originals' ? 'tv' : mode])
      .filter(type => page[type] < lastPage[type]);
    more.disabled = true;
    view.setAttribute('aria-busy', 'true');
    status.textContent = 'Loading titles…';
    const results = await Promise.allSettled(types.map(async type => {
      const next = page[type] + 1;
      const data = await fetchWithAuth(catalogUrl(watchApps[current], type, next, region, brand?.dataset.companies, mode === 'originals'));
      if (!Array.isArray(data.results)) throw new Error('Catalog unavailable');
      if (run !== generation) return;
      const batch = data.results.filter(item => Number.isSafeInteger(item.id))
        .map(item => ({ ...item, media_type: type }));
      items[type] = [...new Map([...items[type], ...batch].map(item => [item.id, item])).values()];
      page[type] = next;
      lastPage[type] = Math.min(500, Number(data.total_pages) || next);
    }));
    if (run !== generation) return;
    draw();
    const failed = results.some(result => result.status === 'rejected');
    const available = Object.values(items).some(list => list.length);
    status.textContent = failed ? 'Some titles could not load. Try again.' : available ? '' : 'No titles are available for this selection.';
    more.textContent = failed ? 'Retry' : 'Load more';
    more.hidden = !types.some(type => page[type] < lastPage[type]);
    more.disabled = false;
    view.setAttribute('aria-busy', 'false');
  }

  function reset(type = 'all', group = null) {
    generation++;
    mode = type;
    brand = group;
    page = { movie: 0, tv: 0 };
    lastPage = { movie: 500, tv: 500 };
    items = { movie: [], tv: [] };
    spotlight.replaceChildren();
    rows.replaceChildren();
    more.hidden = true;
    document.getElementById('providerBrands').hidden = current !== 'disney' || type !== 'all';
    for (const tab of tabs) tab.setAttribute('aria-pressed', String(!brand && mode === tab.dataset.providerType));
    for (const button of brands) button.setAttribute('aria-pressed', String(brand === button));
    originals.setAttribute('aria-pressed', String(mode === 'originals'));
    heading.textContent = group ? `${watchApps[current].name} · ${group.querySelector('img').alt}` : watchApps[current].name;
    window.scrollTo(0, 0);
    void load();
  }

  entry.addEventListener('click', event => {
    const app = event.target.closest('[data-watch-app]')?.dataset.watchApp;
    if (!Object.hasOwn(watchApps, app)) return;
    current = app;
    view.dataset.watchApp = app;
    document.getElementById('providerRegion').textContent = `Catalog availability in ${regionLabel}`;
    navigate('provider');
    reset();
    heading.focus({ preventScroll: true });
  });
  document.getElementById('providerBack').onclick = () => {
    navigate('home');
    entry.querySelector(`[data-watch-app="${current}"]`)?.focus();
  };
  document.getElementById('providerHistory').onclick = () => navigate('history');
  document.getElementById('providerList').onclick = () => navigate('collection');
  document.getElementById('providerSearch').onclick = search;
  originals.onclick = () => reset('originals');
  for (const tab of view.querySelectorAll('[data-provider-type]')) tab.onclick = () => {
    if (tab.dataset.providerType !== mode || brand) reset(tab.dataset.providerType);
    else window.scrollTo(0, 0);
  };
  for (const button of brands) {
    const video = button.querySelector('video');
    button.onclick = () => reset('all', brand === button ? null : button);
    button.addEventListener('pointerenter', () => {
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) void video.play().catch(() => {});
    });
    button.addEventListener('pointerleave', () => video.pause());
  }
  more.onclick = () => void load();
}
