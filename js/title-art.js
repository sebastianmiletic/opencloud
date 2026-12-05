import { BASE_URL, IMG_BASE } from './config.js';
import { fetchWithAuth } from './api.js';

const preferredLogos = new Map([
  ['movie:604', '/n4ZWRLXdndwzTUF9no5An006Yf4.png'],
  ['movie:605', '/yPTGd2aSXol963ILadJ1Me3M6Bd.png']
]);

const artworkRequests = new WeakMap();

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

export function addTitleArtwork(heading, type, id) {
  if (!heading) return;
  const request = loadTitleLogo(type, id).then(async src => {
    if (!src || !heading.isConnected) return;
    const image = document.createElement('img');
    image.className = 'title-release-art';
    image.alt = '';
    image.decoding = 'async';
    image.src = src;
    await image.decode();
    if (!heading.isConnected) return;
    heading.querySelector('.title-text-fallback')?.classList.add('sr-only');
    heading.append(image);
  }).catch(() => {});
  artworkRequests.set(heading, request);
}

export function titleArtworkReady(heading) {
  return artworkRequests.get(heading);
}
