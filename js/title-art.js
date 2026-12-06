import { BASE_URL, IMG_BASE } from './config.js';
import { fetchWithAuth } from './api.js';

const preferredLogos = new Map([
  ['movie:604', '/n4ZWRLXdndwzTUF9no5An006Yf4.png'],
  ['movie:605', '/yPTGd2aSXol963ILadJ1Me3M6Bd.png']
]);

const artworkRequests = new WeakMap();
const logoRequests = new Map();
const artworkQueue = [];
const cacheKey = 'opencloud.title-art.v1';
const cacheLimit = 300;

function storedLogos() {
  const logos = new Map();
  try {
    const entries = JSON.parse(localStorage.getItem(cacheKey) || '[]');
    for (const [key, url] of entries.slice(-cacheLimit)) {
      if (/^(?:movie|tv):\d+$/.test(key) && typeof url === 'string' &&
          url.startsWith(IMG_BASE) && /\/(?:w500|w780|original)\/[\w-]+\.(?:png|svg|webp)$/i.test(url)) logos.set(key, url);
    }
  } catch { /* Artwork can still load without storage. */ }
  return logos;
}

const readyLogos = storedLogos();

function rememberLogo(key, url) {
  readyLogos.delete(key);
  if (url) readyLogos.set(key, url);
  if (readyLogos.size > cacheLimit) readyLogos.delete(readyLogos.keys().next().value);
  try {
    const saved = storedLogos();
    saved.delete(key);
    if (url) saved.set(key, url);
    localStorage.setItem(cacheKey, JSON.stringify([...saved].slice(-cacheLimit)));
  } catch { /* The in-memory cache is enough for this session. */ }
}

function loadImage(src) {
  const image = new Image();
  image.decoding = 'async';
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Title artwork timed out')), 3500);
    image.onload = () => { clearTimeout(timeout); resolve(image); };
    image.onerror = () => { clearTimeout(timeout); reject(new Error('Title artwork unavailable')); };
    image.src = src;
  });
}

async function resolveArtwork(type, id, key) {
  const cached = readyLogos.get(key);
  if (cached) {
    try { await loadImage(cached); return cached; }
    catch { rememberLogo(key, null); }
  }
  const url = `${BASE_URL}/${type}/${id}/images?include_image_language=en,null`;
  let data;
  try { data = await fetchWithAuth(url); }
  catch { data = await fetchWithAuth(url, { fresh: true }); }
  if (!Array.isArray(data?.logos)) throw new Error('Title artwork response is unavailable');
  const candidates = rankTitleLogos(data.logos, preferredLogos.get(key));
  for (const { file_path: path } of candidates.slice(0, 4)) {
    const sizes = /\.svg$/i.test(path) ? ['original'] : ['w780', 'w500', 'original'];
    for (const size of sizes) {
      const src = IMG_BASE + size + path;
      try { await loadImage(src); rememberLogo(key, src); return src; }
      catch { /* Another resolution or logo may be available. */ }
    }
  }
  if (candidates.length) throw new Error('Title artwork could not load');
  return null;
}
let activeArtwork = 0;

function runArtworkQueue() {
  while (activeArtwork < 4 && artworkQueue.length) {
    const { type, id, key, resolve, reject } = artworkQueue.shift();
    activeArtwork++;
    void resolveArtwork(type, id, key).then(resolve, error => {
      logoRequests.delete(key);
      reject(error);
    }).finally(() => {
      activeArtwork--;
      runArtworkQueue();
    });
  }
}

function preloadTitleArtwork(type, id, priority = 'hero') {
  const key = `${type}:${id}`;
  if (!logoRequests.has(key)) {
    const request = new Promise((resolve, reject) => {
      const job = { type, id, key, resolve, reject };
      if (priority === 'tile') artworkQueue.push(job);
      else artworkQueue.unshift(job);
    });
    logoRequests.set(key, request);
    if (logoRequests.size > 1600) logoRequests.delete(logoRequests.keys().next().value);
    queueMicrotask(runArtworkQueue);
  }
  if (priority !== 'tile') {
    const index = artworkQueue.findIndex(job => job.key === key);
    if (index > 0) artworkQueue.unshift(...artworkQueue.splice(index, 1));
  }
  return logoRequests.get(key);
}

function confirmedLogo(logo) {
  const ratio = Number(logo?.aspect_ratio) || Number(logo?.width) / Number(logo?.height);
  return /^\/[\w-]+\.(?:png|svg|webp)$/i.test(logo?.file_path || '') &&
    ['en', null].includes(logo.iso_639_1) && ratio >= 0.9 && ratio <= 12 &&
    (logo.width >= 144 || /\.svg$/i.test(logo.file_path));
}

function rankTitleLogos(logos, preferred) {
  if (!Array.isArray(logos)) return [];
  return logos.filter(confirmedLogo).sort((a, b) => Number(b.file_path === preferred) - Number(a.file_path === preferred) ||
    Number(b.iso_639_1 === 'en') - Number(a.iso_639_1 === 'en') || (b.vote_average || 0) - (a.vote_average || 0) ||
    (b.vote_count || 0) - (a.vote_count || 0) || b.width - a.width);
}

export function pickTitleLogo(logos, preferred) {
  return rankTitleLogos(logos, preferred)[0]?.file_path || null;
}

export function loadTitleLogo(type, id) {
  if (!['movie', 'tv'].includes(type) || !/^\d+$/.test(id)) return Promise.resolve(null);
  return preloadTitleArtwork(type, id);
}

export function warmTitleArtwork(type, id) {
  return loadTitleLogo(type, id);
}

export function addTitleArtwork(heading, type, id, { priority = 'hero' } = {}) {
  if (!heading || !['movie', 'tv'].includes(type) || !/^\d+$/.test(id)) return;
  const existing = artworkRequests.get(heading);
  if (existing) return existing;
  const fallback = heading.querySelector('.title-text-fallback');
  const key = `${type}:${id}`;
  const cached = readyLogos.get(key);
  let image;
  function show(src) {
    if (!src || !heading.isConnected) return;
    if (image?.src === src && image.isConnected) return;
    image?.remove();
    image = document.createElement('img');
    image.className = 'title-release-art';
    image.alt = '';
    image.addEventListener('error', () => {
      image.remove();
      fallback?.classList.remove('sr-only');
    }, { once: true });
    image.src = src;
    fallback?.classList.add('sr-only');
    heading.append(image);
  }
  if (cached) show(cached);
  const request = preloadTitleArtwork(type, id, priority).then(show).catch(() => {
    if (!cached || !heading.isConnected) return;
    image?.remove();
    fallback?.classList.remove('sr-only');
  });
  artworkRequests.set(heading, request);
  return request;
}

export function titleArtworkReady(heading) {
  return artworkRequests.get(heading);
}
