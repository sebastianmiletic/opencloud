// Rankings come only from the authenticated aggregate. A missing poster
// must not promote the next title or change its badge.
let ranks = new Map();

export function setRanks(rows) {
  const valid = rows.filter(({ tmdb_id, media_type, rank_no }) =>
    Number.isSafeInteger(tmdb_id) && tmdb_id > 0 && ['movie', 'tv'].includes(media_type) &&
    Number.isInteger(rank_no) && rank_no >= 1 && rank_no <= 10).sort((a, b) => a.rank_no - b.rank_no);
  ranks = new Map(valid.map(row => [row.media_type + ':' + row.tmdb_id, row.rank_no]));
  return valid;
}

export function rankText(key) {
  const rank = ranks.get(key);
  return rank ? `#${rank} on OpenCloud` : '';
}

// The only interpolated value is an integer validated by setRanks.
export function rankBadge(key) {
  const rank = ranks.get(key);
  return rank ? `<b>#${rank}</b> on OpenCloud` : '';
}

export function rankNumber(rank, outline = false) {
  if (!Number.isInteger(rank) || rank < 1 || rank > 10) return '';
  return `<svg class="rank-number${outline ? ' rank-outline' : ''}${rank === 10 ? ' rank-ten' : ''}" aria-hidden="true" viewBox="0 0 100 100">
    <text x="50" y="98" text-anchor="middle" textLength="${rank === 10 ? 98 : 78}" lengthAdjust="spacingAndGlyphs">${rank}</text>
  </svg>`;
}
