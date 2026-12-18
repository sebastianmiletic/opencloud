export function normalizeSearchText(value) {
  return String(value || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function canonical(value) {
  return normalizeSearchText(value).replace(/\bepisode (?:[ivxlcdm]+|\d+)\b/g, '').replace(/\s+/g, ' ').trim();
}

const starWars = [11, 1891, 1892, 1893, 1894, 1895, 140607, 181808, 181812];

export function searchCollectionId(query) {
  return normalizeSearchText(query) === 'star wars' ? 10 : null;
}

export function mergeSearchTitles(...lists) {
  const titles = new Map();
  for (const item of lists.flat()) titles.set(item.id, item);
  return [...titles.values()];
}

export function rankSearchTitles(results, query) {
  const term = normalizeSearchText(query);
  if (!term) return [...results];
  const words = new Set(term.split(' '));
  const saga = searchCollectionId(query) === 10;
  const canonicalTerm = canonical(term);
  function score(item) {
    const title = item.title || item.name;
    const name = normalizeSearchText(title);
    const sagaPosition = saga && item.media_type !== 'tv' ? starWars.indexOf(Number(item.id)) : -1;
    if (sagaPosition >= 0) return 1200 - sagaPosition;
    if (name === term) return 1000;
    const normalized = canonical(title);
    if (normalized === canonicalTerm) return 990;
    const tokens = new Set(normalized.split(' '));
    const hits = [...words].filter(word => tokens.has(word)).length;
    const extras = tokens.size - hits;
    const supplementary = /\b(making of|behind the scenes|documentary|fan film|spoofs?|recap|featurette|holiday special)\b/;
    const penalty = supplementary.test(name) && !supplementary.test(term) ? 37 : 0;
    const audience = Math.min(32, 3.5 * Math.log1p(Number(item.vote_count) || 0));
    return 100 * hits / words.size - 1.3 * extras + (normalized.startsWith(term) ? 10 : 0) + audience - penalty;
  }
  return [...results].sort((a, b) => score(b) - score(a) || (b.popularity || 0) - (a.popularity || 0));
}

export function titanDubQuery(query) {
  return /^(?:(?:english|eng)(?: dub(?:bed)?| audio)? )?(?:attack on titan|aot|shingeki no kyojin)(?: (?:english|eng|dub|dubbed|audio|version|series))*$/.test(normalizeSearchText(query));
}

export function hasTitanDub(type, id) {
  return type === 'tv' && String(id) === '1429';
}
