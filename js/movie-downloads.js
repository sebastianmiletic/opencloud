import { getCurrentAuthUser } from './auth.js';
import { BASE_URL, IMG_BASE } from './config.js';
import { fetchWithAuth } from './api.js';
import { OFFLINE_ACCOUNT_KEY, deleteMovieDownload, listMovieDownloads, movieDownloadFile, saveMovieDownload } from './download-storage.js';
import { showConfirm, showToast } from './utils.js';
import { getMovieDownloadSources, lookupMovieDownloadSources, smallestDownload } from './movie-download-sources.js';

const byId = id => document.getElementById(id);
const accountId = () => getCurrentAuthUser()?.id;
let active;
let displayed;
let selected;
let episodes = [];
let seriesGeneration = 0;
let playerURL;
let renderRun = 0;

function formatSize(size) {
  if (size >= 1024 ** 3) return `${(size / 1024 ** 3).toFixed(2)} GB`;
  if (size < 1024 ** 2) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / 1024 ** 2).toFixed(1)} MB`;
}

function paintTrigger() {
  if (!displayed) return;
  const { item, trigger } = displayed;
  const running = active?.item.id === item.id && active.item.type === item.type;
  const percent = running ? active.percent : null;
  trigger.classList.toggle('is-downloading', Boolean(running));
  trigger.style.setProperty('--download-percent', `${percent ?? 0}%`);
  trigger.innerHTML = running ? '<span aria-hidden="true">' + (percent === null ? '…' : percent + '%') + '</span>'
    : '<i class="fas fa-download" aria-hidden="true"></i>';
  const label = running ? `Cancel download${percent === null ? '' : ', ' + percent + '%'}`
    : item.type === 'tv' ? 'Download episodes' : 'Download';
  trigger.title = label;
  trigger.setAttribute('aria-label', label);
  trigger.setAttribute('aria-haspopup', item.type === 'tv' && !running ? 'dialog' : 'false');
}

export function updateDownloadTrigger(item, trigger) {
  displayed = { item, trigger };
  paintTrigger();
}

export function closeMovieDownload() {
  const dialog = byId('downloadDialog');
  if (!dialog?.open) return false;
  dialog.close();
  seriesGeneration++;
  return true;
}

function option(value, label) {
  const element = document.createElement('option');
  element.value = value;
  element.textContent = label;
  return element;
}

async function populateEpisodes() {
  const run = ++seriesGeneration;
  const item = selected;
  const season = Number(byId('downloadSeason').value);
  const list = byId('downloadEpisode');
  const status = byId('downloadSeriesStatus');
  const actions = [byId('downloadEpisodeAction'), byId('downloadSeasonAction')];
  episodes = [];
  list.replaceChildren();
  list.disabled = true;
  actions.forEach(action => { action.disabled = true; });
  if (!season) { status.textContent = 'No seasons are available.'; return; }
  status.textContent = 'Loading episodes…';
  try {
    const data = await fetchWithAuth(`${BASE_URL}/tv/${item.id}/season/${season}?language=en-US`);
    if (run !== seriesGeneration) return;
    episodes = (data.episodes || []).filter(ep => ep.episode_number > 0);
    list.replaceChildren(...episodes.map(ep => option(ep.episode_number, `${ep.episode_number}. ${ep.name}`)));
    list.disabled = !episodes.length;
    actions.forEach(action => { action.disabled = !episodes.length; });
    status.textContent = episodes.length ? '' : 'No episodes are available.';
  } catch {
    if (run === seriesGeneration) status.textContent = 'This season could not load.';
  }
}

export function openMovieDownload(item, trigger) {
  updateDownloadTrigger(item, trigger);
  if (active) {
    if (active.item.id === item.id && active.item.type === item.type) active.controller.abort();
    else showToast('A download is already in progress.', 'info');
    return;
  }
  if (item.type === 'movie') {
    void download(item, [item]);
    return;
  }
  selected = item;
  const season = byId('downloadSeason');
  const seasons = (item.seasons || []).filter(entry => entry.season_number > 0);
  season.replaceChildren(...seasons.map(entry => option(entry.season_number, entry.name || `Season ${entry.season_number}`)));
  byId('downloadDialog').showModal();
  void populateEpisodes();
}

function downloadSeries(wholeSeason) {
  const season = Number(byId('downloadSeason').value);
  const episode = Number(byId('downloadEpisode').value);
  const targets = episodes.filter(ep => wholeSeason || ep.episode_number === episode).map(ep => ({
    ...selected, title: `${selected.title} · S${season} E${ep.episode_number} · ${ep.name}`,
    season, episode: ep.episode_number
  }));
  closeMovieDownload();
  if (targets.length) void download(selected, targets);
}

async function fileFor(item, signal) {
  const builtIn = item.type === 'movie' ? getMovieDownloadSources(item.id) : null;
  const sources = builtIn || await lookupMovieDownloadSources(window.ENV?.MOVIE_DOWNLOAD_CATALOG_URL, item.id,
    { signal, season: item.season, episode: item.episode });
  return smallestDownload(sources?.files || []);
}

async function download(item, targets) {
  const account = accountId();
  if (!account || active) return;
  const controller = new AbortController();
  const job = { controller, account, item, percent: null, message: `Finding files for ${item.title}…` };
  active = job;
  paintTrigger();
  let saved = 0;
  let unavailable = 0;
  try {
    void navigator.storage?.persist?.().catch(() => {});
    const existing = await listMovieDownloads(account);
    for (const [index, target] of targets.entries()) {
      if (controller.signal.aborted || account !== accountId()) break;
      if (existing.some(entry => entry.movieId === target.id && (entry.mediaType || 'movie') === target.type &&
          entry.season === target.season && entry.episode === target.episode)) {
        saved++;
        continue;
      }
      const lookup = new AbortController();
      const abortLookup = () => lookup.abort();
      controller.signal.addEventListener('abort', abortLookup, { once: true });
      const timeout = setTimeout(abortLookup, 8000);
      let file;
      try { file = await fileFor(target, lookup.signal); }
      finally {
        clearTimeout(timeout);
        controller.signal.removeEventListener('abort', abortLookup);
      }
      if (!file) { unavailable++; continue; }
      await saveMovieDownload(account, target, file.url, {
        signal: controller.signal,
        expectedBytes: file.bytes,
        progress(bytes, total) {
          const percent = total ? Math.min(99, Math.floor((index + Math.min(1, bytes / total)) / targets.length * 100)) : null;
          if (percent === job.percent && job.message.startsWith('Saving ')) return;
          job.percent = percent;
          job.message = job.percent === null ? `Saving ${item.title}…` : `Saving ${item.title} · ${job.percent}%`;
          byId('downloadsStatus').textContent = job.message;
          paintTrigger();
        }
      });
      saved++;
    }
    if (controller.signal.aborted || account !== accountId()) return;
    if (!saved) showToast('No downloadable file is available for this selection.', 'info');
    else {
      try { localStorage.setItem(OFFLINE_ACCOUNT_KEY, account); } catch { /* Online library still works. */ }
      if (import.meta.env?.PROD && window.ENV?.APP_PLATFORM === 'web') {
        void navigator.serviceWorker?.register('/offline-worker.js').catch(console.warn);
      }
      job.percent = 100;
      paintTrigger();
      showToast(unavailable ? `Saved ${saved} of ${targets.length} episodes. Some files are unavailable.`
        : 'Saved to Downloaded Movies', 'success');
    }
  } catch (error) {
    if (!controller.signal.aborted && account === accountId()) showToast(
      error.name === 'QuotaExceededError' ? 'There is not enough space on this device.'
        : error.name === 'AbortError' ? 'The download catalog took too long to respond.'
          : error.message || 'Could not save this download.', 'error');
  } finally {
    if (controller.signal.aborted && account === accountId()) showToast('Download canceled.', 'info');
    active = null;
    paintTrigger();
    if (account === accountId()) void renderMovieDownloads();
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
    status.textContent = active?.account === account ? active.message : items.length ? '' : 'Movies and episodes saved on this device will appear here.';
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
          byId('downloadFolder')?.focus();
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
  byId('downloadSeason').onchange = populateEpisodes;
  byId('downloadEpisodeAction').onclick = () => downloadSeries(false);
  byId('downloadSeasonAction').onclick = () => downloadSeries(true);
  byId('downloadDialog').addEventListener('close', () => { seriesGeneration++; });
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
