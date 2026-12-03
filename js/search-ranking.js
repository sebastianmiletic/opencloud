function normalize(value) {
  return String(value || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function canonical(value) {
  return normalize(value).replace(/\bepisode (?:[ivxlcdm]+|\d+)\b/g, '').replace(/\s+/g, ' ').trim();
}

export function rankSearchTitles(results, query) {
  const term = normalize(query);
  const words = new Set(term.split(' '));
  function score(item) {
    const title = item.title || item.name;
    const name = normalize(title);
    if (name === term) return 1000;
    const normalized = canonical(title);
    if (normalized === canonical(term)) return 990;
    const tokens = new Set(normalized.split(' '));
    const hits = [...words].filter(word => tokens.has(word)).length;
    const extras = tokens.size - hits;
    return 100 * hits / words.size - 2 * extras + (normalized.startsWith(term) ? 5 : 0);
  }
  return [...results].sort((a, b) => score(b) - score(a) || (b.popularity || 0) - (a.popularity || 0));
}
