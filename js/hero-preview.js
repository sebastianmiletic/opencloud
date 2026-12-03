import { fetchWithAuth } from './api.js';
import { BASE_URL } from './config.js';
import { showToast } from './utils.js';

const HOVER_DELAY_MS = 1700;
const TRAILER_ORIGIN = 'https://www.youtube-nocookie.com';

export function heroPreviewKey(item) {
  const episode = item?.resume?.next;
  return item ? `${item.media_type}:${item.id}:${episode?.season || ''}:${episode?.episode || ''}` : '';
}

export function pickHeroVideo(results, episode = false) {
  if (!Array.isArray(results)) return null;
  const candidates = results.filter(video => video?.site === 'YouTube' &&
    /^[\w-]{11}$/.test(video.key || '') && (episode
      ? video.official === true && /\b(?:intro|opening (?:credits|titles|sequence)|title sequence)\b/i.test(video.name || '')
      : ['Trailer', 'Teaser'].includes(video.type)));
  return candidates.find(video => video.official && video.type === 'Trailer') ||
    candidates.find(video => video.type === 'Trailer') ||
    candidates.find(video => video.official) || candidates[0] || null;
}

export async function loadHeroVideo(item) {
  if (!/^\d+$/.test(item?.id || '') || !['movie', 'tv'].includes(item.media_type)) return null;
  const type = item.media_type;
  const endpoint = `${BASE_URL}/${type}/${item.id}`;
  const season = type === 'tv' ? item.resume?.next?.season || 1 : null;
  const episode = item.resume?.next?.episode;
  const read = async (path, intro = false) => {
    try {
      const data = await fetchWithAuth(`${endpoint}${path}/videos?language=en-US`);
      return pickHeroVideo(data?.results, intro);
    } catch { return null; }
  };

  if (type === 'tv' && season && episode) {
    const opening = await read(`/season/${season}/episode/${episode}`, true);
    if (opening) return { key: opening.key, label: `Season ${season} · Episode ${episode} intro` };
  }
  if (type === 'tv' && season) {
    const seasonTrailer = await read(`/season/${season}`);
    if (seasonTrailer) return {
      key: seasonTrailer.key, label: `Season ${season} ${seasonTrailer.type.toLowerCase()}`
    };
    if (season > 1) return null;
  }
  const trailer = await read('');
  return trailer ? { key: trailer.key, label: trailer.type } : null;
}

export function createHeroPreview(section, getCurrentItem) {
  const panel = document.createElement('aside');
  panel.className = 'hero-trailer';
  panel.hidden = true;
  section.append(panel);

  let timer;
  let run = 0;
  let scheduled = false;
  let dismissed = false;
  let pinned = false;
  let mostlyVisible = false;

  function stop() {
    clearTimeout(timer);
    run++;
    scheduled = false;
    pinned = false;
    const wasPlaying = !panel.hidden;
    panel.hidden = true;
    section.classList.remove('has-preview');
    panel.replaceChildren();
    if (wasPlaying && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      section.querySelector('.hero-viewport')?.animate(
        [{ opacity: 0.42 }, { opacity: 1 }], { duration: 240, easing: 'ease-out' });
    }
  }

  function canPreview() {
    return (pinned || mostlyVisible) && !document.hidden && !section.closest('.hidden') &&
      !document.querySelector('.modal:not(.hidden), .player-overlay:not(.hidden), dialog[open]');
  }

  function closeFromKeyboard() {
    dismissed = true;
    const returnSelector = pinned ? '.hero-trailer-btn' : '.hero-watch-btn';
    stop();
    section.querySelector(`.hero-slide.is-active ${returnSelector}`)?.focus({ preventScroll: true });
  }

  function play(video, item) {
    const top = document.createElement('div');
    top.className = 'hero-trailer-toolbar';
    const label = document.createElement('span');
    label.textContent = video.label;
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'header-icon-btn';
    close.setAttribute('aria-label', 'Close hero preview');
    const icon = document.createElement('i');
    icon.className = 'fas fa-times';
    icon.setAttribute('aria-hidden', 'true');
    close.append(icon);
    close.addEventListener('click', closeFromKeyboard);
    top.append(label, close);

    const frame = document.createElement('iframe');
    const url = new URL(`/embed/${video.key}`, TRAILER_ORIGIN);
    for (const [key, value] of Object.entries({ autoplay: '1', mute: '1', playsinline: '1', controls: '0',
      disablekb: '1', fs: '0', iv_load_policy: '3', rel: '0' })) {
      url.searchParams.set(key, value);
    }
    if (/^https?:\/\//.test(location.origin)) url.searchParams.set('origin', location.origin);
    frame.title = `${item.title || item.name || 'Featured title'} · ${video.label}`;
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    frame.allow = 'autoplay; encrypted-media';
    frame.tabIndex = -1;
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation');
    frame.src = url.href;
    panel.append(frame, top);
    section.classList.add('has-preview');
    panel.hidden = false;
    if (pinned) close.focus({ preventScroll: true });
  }

  async function start(item) {
    const current = ++run;
    scheduled = true;
    const video = await loadHeroVideo(item);
    if (current !== run || heroPreviewKey(getCurrentItem()) !== heroPreviewKey(item) || !canPreview()) return;
    if (video) play(video, item);
    else if (pinned) {
      stop();
      showToast('No trailer is available for this title', 'info');
    }
  }

  section.addEventListener('click', event => {
    if (!event.target.closest('.hero-slide.is-active .hero-trailer-btn') || !panel.hidden) return;
    const item = getCurrentItem();
    if (!item) return;
    clearTimeout(timer);
    pinned = true;
    void start(item);
  });

  section.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch' || dismissed || scheduled || !panel.hidden || !canPreview() ||
        !event.target.closest('.hero-slide.is-active .hero-slide-content') ||
        matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const item = getCurrentItem();
    if (!item) return;
    scheduled = true;
    timer = setTimeout(() => void start(item), HOVER_DELAY_MS);
  });

  section.addEventListener('pointerleave', () => { dismissed = false; if (!pinned) stop(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  window.addEventListener('opencloud:player-opened', stop);
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || panel.hidden) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    closeFromKeyboard();
  }, true);
  new IntersectionObserver(([entry]) => {
    mostlyVisible = entry.intersectionRatio >= 0.51;
    if (!entry.isIntersecting || (!pinned && panel.hidden && !mostlyVisible)) stop();
  }, { threshold: [0, 0.51] }).observe(section);
  const home = section.closest('#homeView');
  if (home) new MutationObserver(() => { if (!canPreview()) stop(); }).observe(home, {
    attributes: true, attributeFilter: ['class']
  });
  return { stop };
}
