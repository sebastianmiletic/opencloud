import { fetchWithAuth } from './api.js';
import { BASE_URL, IMG_BASE } from './config.js';

const MOVIE_TILES = '.category-card[data-type="movie"], .grid-item[data-type="movie"], .up-next-card[data-type="movie"]';
const HOVER_DELAY_MS = 550;
const OVERLAYS = '.modal:not(.hidden), .player-overlay:not(.hidden), dialog[open]';

export function initMoviePreview() {
  const app = document.getElementById('appContainer');
  if (!app) return;

  const panel = document.createElement('aside');
  panel.className = 'movie-tile-preview';
  panel.hidden = true;
  const art = document.createElement('img');
  art.alt = '';
  const copy = document.createElement('div');
  copy.className = 'movie-tile-preview-copy';
  const title = document.createElement('h3');
  const meta = document.createElement('p');
  meta.className = 'movie-tile-preview-meta';
  const overview = document.createElement('p');
  overview.id = 'movieTilePreviewDescription';
  overview.className = 'movie-tile-preview-overview';
  copy.append(title, meta, overview);
  panel.append(art, copy);
  app.append(panel);

  let active = null;
  let timer;
  let scrollTimer;
  let previousDescription = null;
  let pointerTile = null;
  let keyboardTile = null;

  const tileAt = node => node instanceof Element ? node.closest(MOVIE_TILES) : null;

  function closePreview() {
    clearTimeout(timer);
    if (active && !panel.hidden) {
      if (previousDescription === null) active.removeAttribute('aria-describedby');
      else active.setAttribute('aria-describedby', previousDescription);
    }
    panel.hidden = true;
    active = null;
  }

  function place(tile) {
    const anchor = tile.getBoundingClientRect();
    const topLimit = (document.querySelector('.main-header')?.getBoundingClientRect().bottom || 0);
    const minTop = Math.max(12, topLimit + 8);
    const width = Math.min(Math.max(anchor.width + 72, 264), 560, window.innerWidth - 24);
    panel.style.width = `${width}px`;
    const height = panel.offsetHeight;
    const center = anchor.left + anchor.width / 2;
    const left = Math.max(12, Math.min(center - width / 2, window.innerWidth - width - 12));
    const top = Math.max(minTop, Math.min(anchor.top - 12, window.innerHeight - height - 12));
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
  }

  function fill(movie, tile) {
    title.textContent = movie.title || 'Untitled';
    const rating = Number(movie.vote_average);
    const runtime = Number(movie.runtime);
    const genres = Array.isArray(movie.genres) ? movie.genres.slice(0, 3).map(genre => genre.name) : [];
    meta.textContent = [movie.release_date?.slice(0, 4), runtime > 0 && `${runtime} min`,
      rating > 0 && `★ ${rating.toFixed(1)}`, ...genres].filter(Boolean).join(' · ');
    overview.textContent = movie.overview || 'Synopsis unavailable.';
    const path = movie.backdrop_path;
    const poster = tile.querySelector('img')?.currentSrc;
    const source = /^\/[\w-]+\.(?:jpg|jpeg|png|webp)$/i.test(path || '') ? IMG_BASE + 'w780' + path : poster;
    art.hidden = !source;
    if (source) art.src = source;
    else art.removeAttribute('src');
    panel.hidden = false;
    place(tile);
    previousDescription = tile.getAttribute('aria-describedby');
    tile.setAttribute('aria-describedby', [previousDescription, overview.id].filter(Boolean).join(' '));
  }

  art.addEventListener('error', () => {
    art.hidden = true;
    if (active && !panel.hidden) place(active);
  });

  function schedule(tile) {
    if (tile === active) return;
    closePreview();
    if (!tile || !/^\d+$/.test(tile.dataset.id)) return;
    active = tile;
    timer = setTimeout(async () => {
      if (document.querySelector(OVERLAYS)) return;
      try {
        const movie = await fetchWithAuth(`${BASE_URL}/movie/${tile.dataset.id}?language=en-US`);
        if (active !== tile || !tile.isConnected || !tile.getClientRects().length || document.querySelector(OVERLAYS)) return;
        if (movie?.title) fill(movie, tile);
      } catch { /* The card remains usable when its details are unavailable. */ }
    }, HOVER_DELAY_MS);
  }

  app.addEventListener('pointerover', event => {
    if (event.pointerType === 'touch') return;
    pointerTile = tileAt(event.target);
    schedule(pointerTile || keyboardTile);
  });
  app.addEventListener('pointerout', event => {
    if (event.pointerType === 'touch' || tileAt(event.target) !== pointerTile) return;
    pointerTile = tileAt(event.relatedTarget);
    schedule(pointerTile || keyboardTile);
  });
  app.addEventListener('focusin', event => {
    keyboardTile = event.target.matches(':focus-visible') ? tileAt(event.target) : null;
    if (keyboardTile) schedule(keyboardTile);
  });
  app.addEventListener('focusout', event => {
    if (!keyboardTile || keyboardTile.contains(event.relatedTarget)) return;
    keyboardTile = null;
    schedule(pointerTile);
  });
  app.addEventListener('click', closePreview, true);
  window.addEventListener('scroll', () => {
    closePreview();
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      const hovered = pointerTile?.matches(':hover') ? pointerTile : null;
      schedule(hovered || keyboardTile);
    }, 120);
  }, { capture: true, passive: true });
  window.addEventListener('resize', closePreview);
  window.addEventListener('blur', closePreview);
  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || panel.hidden) return;
    closePreview();
    event.preventDefault();
    event.stopPropagation();
  }, true);
}
