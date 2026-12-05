import { fetchWithAuth } from './api.js';
import { BASE_URL } from './config.js';

export function loadAppleTitleDetails(type, id) {
  const extra = type === 'tv' ? 'content_ratings' : 'release_dates';
  return fetchWithAuth(`${BASE_URL}/${type}/${id}?language=en-US&append_to_response=${extra}`);
}

export function appleTitleMetadata(data, type, region) {
  const entries = type === 'tv' ? data.content_ratings?.results : data.release_dates?.results;
  let certification = '';
  for (const market of new Set([region, 'US'])) {
    const entry = entries?.find(item => item.iso_3166_1 === market);
    if (type === 'tv') certification = entry?.rating?.trim() || '';
    else {
      const releases = entry?.release_dates?.filter(item => item.certification?.trim()) || [];
      certification = (releases.find(item => item.type === 4) ||
        releases.find(item => item.type === 3) || releases[0])?.certification.trim() || '';
    }
    if (certification) break;
  }
  return {
    certification,
    genres: (data.genres || []).slice(0, 2).map(genre => genre.name).join(' · ')
  };
}
