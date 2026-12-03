import { getCurrentAuthUser } from './auth.js';
import { IMG_BASE } from './config.js';
import { deleteMovieDownload, listMovieDownloads, movieDownloadFile, saveMovieDownload } from './download-storage.js';
import { showConfirm, showToast } from './utils.js';
import { getMovieDownloadSources, lookupMovieDownloadSources } from './movie-download-sources.js';

const byId = id => document.getElementById(id);
const accountId = () => getCurrentAuthUser()?.id;
let selected;
let anchor;
let active;
let playerURL;
let sourceLookup;
let renderRun = 0;
let initialized = false;

function formatSize(size) {
  if (size >= 1024 ** 3) return `${(size / 1024 ** 3).toFixed(2)} GB`;
  if (size < 1024 ** 2) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / 1024 ** 2).toFixed(1)} MB`;
}

function selectSource(mode) {
  const link = mode === 'link';
  byId('downloadForm').hidden = !link;
  byId('downloadLocalPanel').hidden = link;
  for (const button of byId('downloadSources').querySelectorAll('[data-download-mode]')) {
    button.setAttribute('aria-pressed', String(button.dataset.downloadMode === mode));
  }
  const status = byId('downloadStatus');
  status.textContent = '';
  delete status.dataset.state;
}

export function closeMovieDownload(restoreFocus = false) {
  const panel = byId('downloadDialog');
  if (!panel || panel.hidden) return false;
  sourceLookup?.abort();
  sourceLookup = null;
  panel.hidden = true;
  anchor?.setAttribute('aria-expanded', 'false');
  if (restoreFocus && anchor?.getClientRects().length) anchor.focus({ preventScroll: true });
  anchor = null;
  return true;
}

function placeDropdown() {
  const panel = byId('downloadDialog');
  if (!anchor || panel.hidden) return;
  if (!anchor.getClientRects().length) {
    closeMovieDownload();
    return;
  }
  const rect = anchor.getBoundingClientRect();
  const gutter = 12;
  const gap = 8;
  const below = window.innerHeight - rect.bottom - gap - gutter;
  const above = rect.top - gap - gutter;
  const openAbove = panel.scrollHeight > below && above > below;
  panel.style.maxHeight = `${Math.max(0, openAbove ? above : below)}px`;
  const left = Math.max(gutter, Math.min(rect.left, document.documentElement.clientWidth - panel.offsetWidth - gutter));
  panel.style.left = `${left}px`;
  panel.style.top = `${openAbove ? rect.top - gap - panel.offsetHeight : rect.bottom + gap}px`;
}

function renderVersions(sources, message, openFallback) {
  byId('downloadVersions').hidden = !sources;
  byId('downloadUnavailable').hidden = !message || Boolean(sources);
  byId('downloadUnavailable').textContent = message || '';
  if (openFallback) byId('downloadOtherSources').open = !sources;
  const list = byId('downloadVersionList');
  list.replaceChildren();
  if (!sources) return;
  const credit = byId('downloadCredit');
  credit.href = sources.creditURL;
  credit.textContent = sources.credit;
  for (const file of sources.files) {
    const button = makeButton(`${file.height}p`, () => void store(file.url));
    button.classList.add('download-version');
    button.setAttribute('aria-label', `Download ${file.height}p ${file.format}`);
    const details = document.createElement('span');
    details.textContent = file.bytes ? `${file.format} · ${formatSize(file.bytes)}` : file.format;
    const icon = document.createElement('i');
    icon.className = 'fas fa-download';
    icon.setAttribute('aria-hidden', 'true');
    button.append(details, icon);
    list.append(button);
  }
}

function lookupVersions(movie) {
  const builtIn = getMovieDownloadSources(movie?.id);
  const empty = 'No direct download is listed for this title.';
  const catalog = window.ENV?.MOVIE_DOWNLOAD_CATALOG_URL;
  if (builtIn || !catalog || !Number.isSafeInteger(movie?.id)) {
    renderVersions(builtIn, movie && empty, true);
    return;
  }
  const lookup = new AbortController();
  sourceLookup = lookup;
  byId('downloadOtherSources').open = false;
  renderVersions(null, 'Checking for available files…', false);
  const timeout = setTimeout(() => lookup.abort(), 6000);
  void lookupMovieDownloadSources(catalog, movie.id, { signal: lookup.signal })
    .then(sources => {
      if (sourceLookup !== lookup) return;
      renderVersions(sources, empty, !sources);
    })
    .catch(() => {
      if (sourceLookup === lookup) renderVersions(null, 'Could not check for files. Reopen the menu to retry.', true);
    })
    .finally(() => {
      clearTimeout(timeout);
      if (sourceLookup === lookup) {
        sourceLookup = null;
        placeDropdown();
      }
    });
}

export function openMovieDownload(movie, trigger) {
  const panel = byId('downloadDialog');
  if (anchor === trigger && !panel.hidden) {
    closeMovieDownload(true);
    return;
  }
  closeMovieDownload();
  anchor = trigger;
  (trigger.closest('.modal') || document.body).append(panel);
  if (!active) {
    selected = movie;
    byId('downloadTitle').textContent = movie ? 'Download movie' : 'Add a movie';
    const name = byId('downloadMovieName');
    name.hidden = !movie?.title;
    name.textContent = movie?.title || '';
    byId('downloadLink').value = '';
    byId('downloadFile').value = '';
    byId('downloadProgress').hidden = true;
    selectSource('link');
    lookupVersions(movie);
  }
  panel.hidden = false;
  anchor.setAttribute('aria-expanded', 'true');
  placeDropdown();
  (active ? byId('downloadCancel') : panel.querySelector('.download-version') ||
    (sourceLookup ? panel.querySelector('summary') : byId('downloadLink')))
    .focus({ preventScroll: true });
}

async function store(input) {
  const account = accountId();
  if (!input || active || !account) return;
  const panel = byId('downloadDialog');
  const progressBar = byId('downloadProgress');
  const status = byId('downloadStatus');
  const sources = byId('downloadSources');
  const controller = new AbortController();
  const movie = selected || { title: input instanceof File ? input.name.replace(/\.[^.]+$/, '') : '' };
  const cancel = byId('downloadCancel');
  const libraryStatus = byId('downloadsStatus');
  active = { controller, account, message: `Saving ${movie.title || 'movie'}…` };
  libraryStatus.textContent = active.message;
  cancel.hidden = false;
  let lastPainted = 0;
  progressBar.removeAttribute('value');
  progressBar.hidden = false;
  status.textContent = 'Saving movie…';
  delete status.dataset.state;
  sources.hidden = true;
  cancel.focus({ preventScroll: true });
  try {
    await saveMovieDownload(account, movie, input, {
      signal: controller.signal,
      progress(bytes, total) {
        const now = performance.now();
        if (now - lastPainted < 110 && bytes !== total) return;
        lastPainted = now;
        if (total) {
          progressBar.max = total;
          progressBar.value = Math.min(bytes, total);
        }
        status.textContent = `${formatSize(bytes)} saved${total ? ` of ${formatSize(total)}` : ''}`;
        active.message = `${movie.title || 'Movie'} · ${status.textContent}`;
        libraryStatus.textContent = active.message;
      }
    });
    if (account === accountId()) showToast('Saved to Downloaded Movies', 'success');
    closeMovieDownload(true);
  } catch (error) {
    status.textContent = controller.signal.aborted ? 'Download canceled.' : error.name === 'QuotaExceededError'
      ? 'There is not enough space on this device for this movie.'
      : error.message || 'Could not save this movie.';
    if (!controller.signal.aborted) status.dataset.state = 'error';
    if (panel.hidden && account === accountId()) showToast(status.textContent, 'info');
  } finally {
    active = null;
    cancel.hidden = true;
    progressBar.hidden = true;
    if (account === accountId()) void renderMovieDownloads();
    sources.hidden = false;
    if (!panel.hidden) {
      placeDropdown();
      const input = byId('downloadOtherSources').open
        ? (byId('downloadForm').hidden ? byId('downloadBrowse') : byId('downloadLink'))
        : panel.querySelector('.download-version');
      input?.focus({ preventScroll: true });
    }
  }
}

function makeButton(label, handler) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn btn-secondary';
  button.textContent = label;
  button.addEventListener('click', handler);
  return button;
}

async function exportMovie(account, id) {
  const { name, file } = await movieDownloadFile(account, id);
  if (account !== accountId()) return;
  const link = document.createElement('a');
  link.download = name;
  link.href = URL.createObjectURL(file);
  document.body.append(link);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
  link.remove();
}

async function playMovie(account, id) {
  const { title, file } = await movieDownloadFile(account, id);
  if (account !== accountId()) return;
  const player = byId('downloadPlayer');
  if (player.open) return;
  const video = byId('downloadVideo');
  byId('downloadPlayerTitle').textContent = title;
  byId('downloadPlayerStatus').textContent = '';
  playerURL = URL.createObjectURL(file);
  video.src = playerURL;
  player.showModal();
  void video.play().catch(() => {});
}

export async function renderMovieDownloads() {
  const run = ++renderRun;
  const grid = byId('downloadsGrid');
  if (!grid) return;
  const account = accountId();
  const status = byId('downloadsStatus');
  try {
    const items = await listMovieDownloads(account);
    if (run !== renderRun || account !== accountId()) return;
    status.textContent = active?.account === account ? active.message : items.length ? '' : 'Movies saved on this device will appear here.';
    grid.replaceChildren(...items.map(movie => {
      const card = document.createElement('article');
      card.className = 'download-card';
      if (/^\/[\w-]+\.(?:jpe?g|png|webp)$/i.test(movie.poster)) {
        const poster = document.createElement('img');
        poster.src = IMG_BASE + 'w185' + movie.poster;
        poster.alt = '';
        poster.loading = 'lazy';
        card.append(poster);
      }
      const info = document.createElement('div');
      const title = document.createElement('h4');
      title.textContent = movie.title;
      const size = document.createElement('p');
      size.textContent = formatSize(movie.size);
      const actions = document.createElement('div');
      actions.className = 'download-card-actions';
      const attempt = async action => {
        try { await action(); }
        catch (error) { showToast(error.message || 'Could not access this download', 'error'); }
      };
      actions.append(
        makeButton('Play', () => attempt(() => playMovie(account, movie.id))),
        makeButton('Save file', () => attempt(() => exportMovie(account, movie.id))),
        makeButton('Remove', () => attempt(async () => {
          if (!await showConfirm('Remove download?', `Remove ${movie.title} from this device?`)) return;
          if (account !== accountId()) return;
          await deleteMovieDownload(account, movie.id);
          await renderMovieDownloads();
          byId('downloadImport').focus();
        }))
      );
      info.append(title, size, actions);
      card.append(info);
      return card;
    }));
  } catch {
    if (run === renderRun) {
      grid.replaceChildren();
      status.textContent = 'Downloads could not be opened on this device.';
    }
  }
}

export function initMovieDownloads() {
  if (initialized) return;
  initialized = true;
  const dialog = byId('downloadDialog');
  const picker = byId('downloadFile');
  byId('downloadImport').addEventListener('click', event => openMovieDownload(null, event.currentTarget));
  byId('downloadClose').addEventListener('click', () => closeMovieDownload(true));
  document.addEventListener('pointerdown', event => {
    if (!dialog.hidden && !dialog.contains(event.target) && !anchor?.contains(event.target)) closeMovieDownload();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && closeMovieDownload(true)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  window.addEventListener('resize', placeDropdown);
  window.addEventListener('scroll', placeDropdown, { capture: true, passive: true });
  new ResizeObserver(placeDropdown).observe(dialog);
  byId('downloadOtherSources').addEventListener('toggle', placeDropdown);
  byId('downloadBrowse').addEventListener('click', () => {
    picker.value = '';
    picker.click();
  });
  for (const button of byId('downloadSources').querySelectorAll('[data-download-mode]')) {
    button.addEventListener('click', () => selectSource(button.dataset.downloadMode));
  }
  byId('downloadCancel').addEventListener('click', () => active?.controller.abort());
  picker.addEventListener('change', () => void store(picker.files[0]));
  byId('downloadForm').addEventListener('submit', event => {
    event.preventDefault();
    void store(byId('downloadLink').value.trim());
  });
  const player = byId('downloadPlayer');
  const video = byId('downloadVideo');
  byId('downloadPlayerClose').addEventListener('click', () => player.close());
  video.addEventListener('error', () => {
    if (player.open) byId('downloadPlayerStatus').textContent = 'This device cannot play the video format. Use Save file to open it in another player.';
  });
  player.addEventListener('close', () => {
    video.pause();
    video.removeAttribute('src');
    video.load();
    if (playerURL) URL.revokeObjectURL(playerURL);
    playerURL = null;
  });
}
