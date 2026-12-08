import { directMovieURL, videoFileType } from './download-storage.js';

const bbb = 'Big_Buck_Bunny_4K.webm';
const sintel = 'Sintel_movie_4K.webm';
const steel = 'Tears_of_Steel_in_4k_-_Official_Blender_Foundation_release.webm';
const blenderMovies = {
  10378: {
    credit: 'Blender Foundation · CC BY 3.0',
    creditURL: 'https://commons.wikimedia.org/wiki/File:Big_Buck_Bunny_4K.webm',
    files: [
      [720, 168474034, `c/c0/${bbb}/${bbb}.720p.vp9.webm`],
      [480, 96645673, `c/c0/${bbb}/${bbb}.480p.vp9.webm`],
      [240, 30448117, `c/c0/${bbb}/${bbb}.240p.vp9.webm`]
    ]
  },
  45745: {
    credit: 'Blender Foundation · CC BY 3.0',
    creditURL: 'https://commons.wikimedia.org/wiki/File:Sintel_movie_4K.webm',
    files: [
      [720, 125513431, `f/f1/${sintel}/${sintel}.720p.vp9.webm`],
      [480, 70387310, `f/f1/${sintel}/${sintel}.480p.vp9.webm`]
    ]
  },
  133701: {
    credit: 'Blender Foundation · CC BY 3.0',
    creditURL: 'https://commons.wikimedia.org/wiki/File:Tears_of_Steel_in_4k_-_Official_Blender_Foundation_release.webm',
    files: [
      [720, 158610336, `1/10/${steel}/${steel}.720p.vp9.webm`],
      [480, 91416943, `1/10/${steel}/${steel}.480p.vp9.webm`]
    ]
  }
};

export function getMovieDownloadSources(id) {
  const movie = Object.hasOwn(blenderMovies, id) ? blenderMovies[id] : null;
  if (!movie) return null;
  return {
    credit: movie.credit, creditURL: movie.creditURL,
    files: movie.files.map(([height, bytes, path]) => ({
      height, bytes, format: 'WebM',
      url: 'https://upload.wikimedia.org/wikipedia/commons/transcoded/' + path
    }))
  };
}

export async function lookupMovieDownloadSources(baseURL, movieId, { signal, season, episode, fetchImpl = fetch } = {}) {
  if (!baseURL || !Number.isSafeInteger(movieId) || movieId < 1) return null;
  const base = directMovieURL(baseURL);
  const series = Number.isSafeInteger(season) && Number.isSafeInteger(episode) && season > 0 && episode > 0;
  const route = series ? `tv/${movieId}/season/${season}/episode/${episode}.json` : `${movieId}.json`;
  base.pathname = `${base.pathname.replace(/\/$/, '')}/${route}`;
  base.search = '';
  base.hash = '';
  const response = await fetchImpl(base, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (response.status === 404 || response.status === 204) return null;
  if (!response.ok) throw new Error('Movie download catalog unavailable');
  const entry = await response.json();
  if (entry?.tmdbId !== movieId || !Array.isArray(entry.files)) return null;
  if (series && (entry.season !== season || entry.episode !== episode)) return null;
  let creditURL;
  try { creditURL = directMovieURL(entry.creditURL).href; }
  catch { return null; }
  const files = [];
  for (const file of entry.files.slice(0, 20)) {
    if (!Number.isSafeInteger(file?.height) || file.height < 1 || typeof file.format !== 'string') continue;
    const format = file.format.trim();
    if (!videoFileType(`file.${format}`)) continue;
    let url;
    try { url = directMovieURL(file.url).href; }
    catch { continue; }
    if (files.some(item => item.url === url)) continue;
    files.push({ height: file.height, format, url,
      bytes: Number.isSafeInteger(file.bytes) && file.bytes > 0 ? file.bytes : null });
  }
  files.sort((a, b) => b.height - a.height);
  return files.length ? { files, creditURL, credit: typeof entry.credit === 'string'
    ? entry.credit.trim().slice(0, 160) || 'Source and license' : 'Source and license' } : null;
}

export function smallestDownload(files) {
  return [...files].sort((a, b) => (a.bytes ?? Infinity) - (b.bytes ?? Infinity) || a.height - b.height)[0];
}
