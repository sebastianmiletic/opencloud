import { BASE_URL, IMG_BASE } from './config.js';
import { fetchWithAuth } from './api.js';

const preferredLogos = new Map([
  ['movie:604', '/n4ZWRLXdndwzTUF9no5An006Yf4.png'],
  ['movie:605', '/yPTGd2aSXol963ILadJ1Me3M6Bd.png']
]);

const artworkRequests = new WeakMap();
const logoRequests = new Map();
const artworkQueue = [];
let activeArtwork = 0;

function runArtworkQueue() {
  while (activeArtwork < 4 && artworkQueue.length) {
    const { type, id, key, resolve, reject } = artworkQueue.shift();
    activeArtwork++;
    void loadTitleLogo(type, id).then(resolve, error => {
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
  return logoRequests.get(key);
}

function confirmedLogo(logo) {
  const ratio = Number(logo?.aspect_ratio) || Number(logo?.width) / Number(logo?.height);
  return /^\/[\w-]+\.(?:png|svg)$/i.test(logo?.file_path || '') &&
    ['en', null].includes(logo.iso_639_1) && ratio >= 0.9 && ratio <= 12 &&
    (logo.width >= 300 || /\.svg$/i.test(logo.file_path));
}

export function pickTitleLogo(logos, preferred) {
  if (!Array.isArray(logos)) return null;
  const clean = logos.filter(confirmedLogo);
  if (clean.some(logo => logo.file_path === preferred)) return preferred;
  return clean.sort((a, b) => Number(b.iso_639_1 === 'en') - Number(a.iso_639_1 === 'en') ||
    (b.vote_average || 0) - (a.vote_average || 0) ||
    (b.vote_count || 0) - (a.vote_count || 0) || b.width - a.width)[0]?.file_path || null;
}

export async function loadTitleLogo(type, id) {
  if (!['movie', 'tv'].includes(type) || !/^\d+$/.test(id)) return null;
  const images = await fetchWithAuth(`${BASE_URL}/${type}/${id}/images?include_image_language=en,null`);
  const path = pickTitleLogo(images.logos, preferredLogos.get(`${type}:${id}`));
  return path ? IMG_BASE + (/\.svg$/i.test(path) ? 'original' : 'w780') + path : null;
}

export async function warmTitleArtwork(type, id) {
  const src = await preloadTitleArtwork(type, id);
  if (!src) return;
  const image = new Image();
  image.decoding = 'async';
  image.src = src;
  if (image.decode) await image.decode();
}

export function addTitleArtwork(heading, type, id, { priority = 'hero' } = {}) {
  if (!heading || !['movie', 'tv'].includes(type) || !/^\d+$/.test(id)) return;
  const request = preloadTitleArtwork(type, id, priority).then(async src => {
    if (!src || !heading.isConnected) return;
    const image = document.createElement('img');
    image.className = 'title-release-art';
    image.alt = '';
    image.decoding = 'async';
    image.src = src;
    if (image.decode) await image.decode();
    if (!heading.isConnected) return;
    heading.querySelector('.title-text-fallback')?.classList.add('sr-only');
    heading.append(image);
  }).catch(() => {});
  artworkRequests.set(heading, request);
  return request;
}

export function titleArtworkReady(heading) {
  return artworkRequests.get(heading);
}
