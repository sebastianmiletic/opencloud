import { subtitleLanguage, subtitleLanguageName } from './subtitle-preferences.js';
import { parseSubtitles, SUBTITLE_FILE_LIMIT } from './subtitles.js';

const CATALOG = 'https://opensubtitles-v3.strem.io';

export function subtitleLookupUrl(imdbId, { type, season, episode }) {
  if (!/^tt\d{7,12}$/.test(imdbId)) return null;
  if (type === 'movie') return `${CATALOG}/subtitles/movie/${imdbId}.json`;
  if (type !== 'tv' || !Number.isInteger(season) || season < 0 || season > 1000 ||
      !Number.isInteger(episode) || episode < 1 || episode > 10000) return null;
  return `${CATALOG}/subtitles/series/${imdbId}:${season}:${episode}.json`;
}

export function catalogSubtitleTracks(data, playback) {
  const tracks = new Map();
  for (const row of (Array.isArray(data?.subtitles) ? data.subtitles.slice(0, 500) : [])) {
    if (playback.type === 'tv' &&
        ((row?.season != null && Number(row.season) !== playback.season) ||
        (row?.episode != null && Number(row.episode) !== playback.episode))) continue;
    const file = trustedSubtitleUrl(row?.url);
    if (!file || tracks.has(file)) continue;
    const name = String(row.movieReleaseName || row.subtitleFileName || '').trim().slice(0, 110);
    const language = subtitleLanguage(row.lang);
    const label = language ? subtitleLanguageName(language) : String(row.lang || 'Unknown language').slice(0, 24);
    tracks.set(file, { file, language, label, name, forced: /\bforced\b/i.test(name),
      sdh: row.hearingImpaired === true || /\b(?:sdh|cc|hi)\b/i.test(name) });
  }
  return [...tracks.values()];
}

function trustedSubtitleUrl(value) {
  try {
    const url = new URL(value);
    if (url.origin !== 'https://subs5.strem.io' || url.username || url.password || url.search || url.hash ||
        !/^\/[a-z]{2}\/download\/subencoding-stremio-utf8\/src-api\/file\/\d+$/.test(url.pathname)) return null;
    return url.href;
  } catch {
    return null;
  }
}

async function fetchCatalog(url, signal) {
  const response = await fetch(url, { credentials: 'omit', redirect: 'error', signal });
  if (!response.ok) throw new Error('Subtitle service is unavailable.');
  return response;
}

export async function findCatalogSubtitles(imdbId, playback, signal) {
  const url = subtitleLookupUrl(imdbId, playback);
  if (!url) return [];
  let response;
  try {
    response = await fetchCatalog(url, signal);
  } catch (error) {
    if (signal?.aborted || globalThis.window?.ENV?.TMDB_API_BASE !== '/api/tmdb') throw error;
    // Some versions omit CORS headers. Retry the same file through the bounded web endpoint.
    const parts = new URL(url).pathname.split('/');
    response = await fetchCatalog(`/api/captions/${parts[1]}/${parts.at(-1)}`, signal);
  }
  return catalogSubtitleTracks(await response.json(), playback);
}

export async function loadCatalogSubtitle(track, signal) {
  const url = trustedSubtitleUrl(track.file);
  if (!url) throw new Error('Unsupported subtitle location.');
  let response;
  try {
    response = await fetchCatalog(url, signal);
  } catch (error) {
    if (signal?.aborted || globalThis.window?.ENV?.TMDB_API_BASE !== '/api/tmdb') throw error;
    // Some versions omit CORS headers. Retry the same file through the bounded web endpoint.
    const parts = new URL(url).pathname.split('/');
    response = await fetchCatalog(`/api/captions/${parts[1]}/${parts.at(-1)}`, signal);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > SUBTITLE_FILE_LIMIT) throw new Error('This subtitle file is larger than 2 MB.');
      text += decoder.decode(value, { stream: true });
    }
    return parseSubtitles(text + decoder.decode());
  } finally {
    await reader.cancel().catch(() => {});
  }
}
