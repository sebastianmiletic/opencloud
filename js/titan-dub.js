// TMDB seasons 3 and 4 combine two separately numbered anime parts.
// Season, first episode, last episode, MyAnimeList ID, AniList ID.
const parts = [
  [1, 1, 25, 16498, 16498], [2, 1, 12, 25777, 20958],
  [3, 1, 12, 35760, 99147], [3, 13, 22, 38524, 104578],
  [4, 1, 16, 40028, 110277], [4, 17, 28, 48583, 131681]
];

export function titanDubUrl({id, type, season, episode}, provider = 'arsenal') {
  if (type !== 'tv' || String(id) !== '1429' || !Number.isInteger(Number(episode))) return null;
  const part = parts.find(([s, start, end]) => s === Number(season) && episode >= start && episode <= end);
  if (!part) return null;
  const number = Number(episode) - part[1] + 1;
  if (provider === 'vidnest') return `https://vidnest.fun/anime/${part[4]}/${number}/dub`;
  if (provider === 'arsenal') return `https://vidlink.pro/anime/${part[3]}/${number}/dub`;
  return null;
}

export function dubSources(web) {
  return web ? ['vidnest', 'arsenal'] : ['arsenal'];
}
