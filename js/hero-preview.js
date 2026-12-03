import { fetchWithAuth } from './api.js';
import { BASE_URL } from './config.js';
import { showToast } from './utils.js';

const HOVER_DELAY_MS = 1700;
const TRAILER_ORIGIN = 'https://www.youtube-nocookie.com';
let apiRequest;

function youtubeAPI() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (!apiRequest) {
    apiRequest = new Promise(resolve => {
      const previous = window.onYouTubeIframeAPIReady;
      const script = document.createElement('script');
      const timeout = setTimeout(() => finish(null), 10000);
      function finish(api) {
        clearTimeout(timeout);
        if (window.onYouTubeIframeAPIReady === ready) window.onYouTubeIframeAPIReady = previous;
        if (!api) {
          script.remove();
          apiRequest = null;
        }
        resolve(api);
      }
      function ready() {
        try { previous?.(); } finally { finish(window.YT?.Player ? window.YT : null); }
      }
      window.onYouTubeIframeAPIReady = ready;
      script.src = 'https://www.youtube.com/iframe_api';
      script.onerror = () => finish(null);
      document.head.append(script);
    });
  }
  return apiRequest;
}

export function heroPreviewKey(item) {
  const episode = item?.resume?.next;
  return item ? `${item.media_type}:${item.id}:${episode?.season || ''}:${episode?.episode || ''}` : '';
}

export function pickHeroVideo(results, episode = false, excluded = new Set()) {
  if (!Array.isArray(results)) return null;
  const candidates = results.filter(video => video?.site === 'YouTube' &&
    /^[\w-]{11}$/.test(video.key || '') && !excluded.has(video.key) && (episode
      ? video.official === true && /\b(?:intro|opening (?:credits|titles|sequence)|title sequence)\b/i.test(video.name || '')
      : ['Trailer', 'Teaser'].includes(video.type)));
  return candidates.find(video => video.official && video.type === 'Trailer') ||
    candidates.find(video => video.type === 'Trailer') ||
    candidates.find(video => video.official) || candidates[0] || null;
}

export async function loadHeroVideo(item, excluded) {
  if (!/^\d+$/.test(item?.id || '') || !['movie', 'tv'].includes(item.media_type)) return null;
  const type = item.media_type;
  const endpoint = `${BASE_URL}/${type}/${item.id}`;
  const season = type === 'tv' ? item.resume?.next?.season || 1 : null;
  const episode = item.resume?.next?.episode;
  const read = async (path, intro = false) => {
    try {
      const data = await fetchWithAuth(`${endpoint}${path}/videos?language=en-US`);
      return pickHeroVideo(data?.results, intro, excluded);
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

export function createHeroPreview(section, getCurrentItem, onPin, onStop) {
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
  let controller;
  let autoplayBlocked = false;
  const trailerButton = () => section.querySelector('.hero-slide.is-active .hero-trailer-btn');

  function stop() {
    clearTimeout(timer);
    run++;
    scheduled = false;
    pinned = false;
    autoplayBlocked = false;
    const wasPlaying = !panel.hidden;
    controller?.destroy();
    controller = null;
    panel.hidden = true;
    section.classList.remove('has-preview', 'has-pinned-preview');
    trailerButton()?.setAttribute('aria-pressed', 'false');
    panel.replaceChildren();
    if (wasPlaying && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      section.querySelector('.hero-viewport')?.animate(
        [{ opacity: 0.42 }, { opacity: 1 }], { duration: 240, easing: 'ease-out' });
    }
    if (wasPlaying) onStop?.();
  }

  function canPreview() {
    return (pinned || mostlyVisible) && !document.hidden && !section.closest('.hidden') &&
      !document.querySelector('.modal:not(.hidden), .player-overlay:not(.hidden), dialog[open]');
  }

  function closeFromKeyboard() {
    dismissed = true;
    const wasPinned = pinned;
    stop();
    if (wasPinned) trailerButton()?.focus({ preventScroll: true });
  }

  function play(video, item, excluded) {
    const frame = document.createElement('iframe');
    const url = new URL(`/embed/${video.key}`, TRAILER_ORIGIN);
    for (const [key, value] of Object.entries({ autoplay: '1', mute: '0', playsinline: '1',
      controls: '0', fs: '0', iv_load_policy: '3', rel: '0', enablejsapi: '1' })) {
      url.searchParams.set(key, value);
    }
    if (/^https?:\/\//.test(location.origin)) url.searchParams.set('origin', location.origin);
    frame.title = `${item.title || item.name || 'Featured title'} · ${video.label}`;
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    frame.allow = 'autoplay; encrypted-media';
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation');

    frame.src = url.href;
    panel.replaceChildren(frame);
    section.classList.add('has-preview');
    panel.hidden = false;
    trailerButton()?.setAttribute('aria-pressed', 'true');
    if (pinned && section.getBoundingClientRect().top < -4) window.scrollTo({ top: 0, behavior: 'instant' });

    const request = run;
    void youtubeAPI().then(api => {
      if (!api || request !== run || !frame.isConnected) return;
      controller = new api.Player(frame, { events: {
        onReady({ target }) {
          if (request !== run) return;
          target.unMute();
          if (target.getPlayerState() === api.PlayerState.UNSTARTED) target.playVideo();
        },
        onAutoplayBlocked() {
          if (request !== run) return;
          if (pinned) autoplayBlocked = true;
          else {
            dismissed = true;
            stop();
          }
        },
        onStateChange({ data }) {
          if (request !== run) return;
          if (data === api.PlayerState.PLAYING) autoplayBlocked = false;
          if (data === api.PlayerState.ENDED) {
            dismissed = true;
            stop();
          }
        },
        onError({ data }) {
          if (request !== run) return;
          excluded.add(video.key);
          if (excluded.size < 3 && [5, 100, 101, 150].includes(data)) {
            controller?.destroy();
            controller = null;
            void start(item, excluded);
            return;
          }
          if (pinned) showToast('This trailer is unavailable in the player', 'info');
          dismissed = true;
          stop();
        }
      } });
    });
  }

  async function start(item, excluded = new Set()) {
    const current = ++run;
    scheduled = true;
    const video = await loadHeroVideo(item, excluded);
    if (current !== run || heroPreviewKey(getCurrentItem()) !== heroPreviewKey(item) || !canPreview()) return;
    if (video) {
      play(video, item, excluded);
      return;
    }
    if (pinned) showToast('No trailer is available for this title', 'info');
    dismissed = true;
    stop();
  }

  section.addEventListener('click', event => {
    if (!event.target.closest('.hero-slide.is-active .hero-trailer-btn')) return;
    if (!panel.hidden) {
      if (autoplayBlocked) controller?.playVideo();
      else closeFromKeyboard();
      return;
    }
    if (pinned) return;
    const item = getCurrentItem();
    if (!item) return;
    clearTimeout(timer);
    pinned = true;
    section.classList.add('has-pinned-preview');
    onPin?.();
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
