import { BASE_URL, IMG_BASE } from './config.js';
import { fetchWithAuth } from './api.js';

export function pickTitleLogo(logos) {
  if (!Array.isArray(logos)) return null;
  return logos.filter(logo => /^\/[\w-]+\.(?:png|svg)$/i.test(logo?.file_path || '') &&
    [null, 'en'].includes(logo.iso_639_1))
    .sort((a, b) => Number(b.iso_639_1 === 'en') - Number(a.iso_639_1 === 'en') ||
      (b.vote_count || 0) - (a.vote_count || 0) || (b.width || 0) - (a.width || 0))[0]?.file_path || null;
}

export async function loadTitleLogo(type, id) {
  if (!['movie', 'tv'].includes(type) || !/^\d+$/.test(id)) return null;
  const images = await fetchWithAuth(`${BASE_URL}/${type}/${id}/images?include_image_language=en,null`);
  const path = pickTitleLogo(images.logos);
  return path ? IMG_BASE + (/\.svg$/i.test(path) ? 'original' : 'w500') + path : null;
}

export function addTitleArtwork(heading, type, id) {
  if (!heading) return;
  void loadTitleLogo(type, id).then(src => {
    if (!src || !heading.isConnected) return;
    const image = document.createElement('img');
    image.className = 'title-release-art';
    image.alt = '';
    image.decoding = 'async';
    image.addEventListener('load', () => {
      if (!heading.isConnected) return;
      heading.querySelector('.title-text-fallback')?.classList.add('sr-only');
      heading.append(image);
    }, { once: true });
    image.src = src;
  }).catch(() => {});
}
