import { fetchWithAuth } from './api.js';
import { BASE_URL } from './config.js';

export const watchApps = Object.freeze({
  netflix: { id: 8, name: 'Netflix' },
  disney: { id: 337, name: 'Disney+' }
});

export function watchRegion(locale = navigator.language, zone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  if (zone?.startsWith('Australia/')) return 'AU';
  try { return new Intl.Locale(locale).region || 'US'; }
  catch { return 'US'; }
}

function catalogUrl(app, type, page, region) {
  return `${BASE_URL}/discover/${type}?${new URLSearchParams({
    with_watch_providers: app.id, watch_region: region, with_watch_monetization_types: 'flatrate',
    include_adult: 'false', language: 'en-US', sort_by: 'popularity.desc', page
  })}`;
}

export function initProviderBrowse({ navigate, renderLead, renderRow }) {
  const view = document.getElementById('providerView');
  const entry = document.getElementById('watchApps');
  const heading = document.getElementById('providerTitle');
  const spotlight = document.getElementById('providerSpotlight');
  const status = document.getElementById('providerStatus');
  const more = document.getElementById('providerLoadMore');
  const tabs = [...view.querySelectorAll('[data-provider-type]')];
  const region = watchRegion();
  const regionLabel = typeof Intl.DisplayNames === 'function'
    ? new Intl.DisplayNames(['en'], { type: 'region' }).of(region) : region;
  const shelves = { movie: document.getElementById('providerMovies'), tv: document.getElementById('providerSeries') };
  let current;
  let media;
  let page;
  let lastPage;
  let generation = 0;
  let items;

  function draw() {
    const active = Object.entries(shelves).filter(([type]) => media === 'all' || media === type);
    for (const [type, shelf] of Object.entries(shelves)) {
      const visible = active.some(([key]) => key === type) && items[type].length > 0;
      shelf.hidden = !visible;
      if (visible) renderRow(shelf.querySelector('.category-row').id, items[type], type);
    }
    if (!spotlight.childElementCount) {
      const lead = active.flatMap(([type]) => items[type]).find(item => item.backdrop_path);
      if (lead) renderLead(spotlight, lead);
    }
  }

  async function load() {
    const run = generation;
    const types = Object.keys(shelves).filter(type => (media === 'all' || media === type) && page[type] < lastPage[type]);
    more.disabled = true;
    view.setAttribute('aria-busy', 'true');
    status.textContent = 'Loading titles…';
    const results = await Promise.allSettled(types.map(async type => {
      const next = page[type] + 1;
      const data = await fetchWithAuth(catalogUrl(watchApps[current], type, next, region));
      if (!Array.isArray(data.results)) throw new Error('Catalog unavailable');
      if (run !== generation) return;
      const batch = data.results.filter(item => Number.isSafeInteger(item.id))
        .map(item => ({ ...item, media_type: type }));
      items[type] = [...new Map([...items[type], ...batch].map(item => [item.id, item])).values()];
      page[type] = next;
      lastPage[type] = Math.min(500, Number(data.total_pages) || next);
      draw();
    }));
    if (run !== generation) return;
    const failed = results.some(result => result.status === 'rejected');
    const available = Object.values(items).some(list => list.length);
    status.textContent = failed ? 'Some titles could not be loaded. Try again.' : available ? '' : 'No titles are listed in this catalog.';
    more.textContent = failed ? 'Retry' : 'Load more';
    more.hidden = !Object.keys(shelves).some(type => (media === 'all' || media === type) && page[type] < lastPage[type]);
    more.disabled = false;
    view.setAttribute('aria-busy', 'false');
  }

  function reset(type = 'all') {
    generation++;
    media = type;
    page = { movie: 0, tv: 0 };
    lastPage = { movie: 500, tv: 500 };
    items = { movie: [], tv: [] };
    spotlight.replaceChildren();
    more.hidden = true;
    for (const shelf of Object.values(shelves)) shelf.hidden = true;
    for (const tab of tabs) tab.setAttribute('aria-pressed', String(media === tab.dataset.providerType));
    void load();
  }

  entry.addEventListener('click', event => {
    const app = event.target.closest('[data-watch-app]')?.dataset.watchApp;
    if (!watchApps[app]) return;
    current = app;
    view.dataset.watchApp = app;
    heading.textContent = watchApps[app].name;
    document.getElementById('providerRegion').textContent = regionLabel;
    navigate('provider');
    heading.focus({ preventScroll: true });
    reset();
  });
  document.getElementById('providerBack').addEventListener('click', () => {
    navigate('home');
    entry.querySelector(`[data-watch-app="${current}"]`)?.focus();
  });
  for (const tab of tabs) tab.addEventListener('click', () => {
    if (tab.dataset.providerType !== media) reset(tab.dataset.providerType);
  });
  more.addEventListener('click', () => void load());
}
