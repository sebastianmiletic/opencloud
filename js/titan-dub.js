// TMDB's third and fourth seasons each combine two separately numbered MAL parts.
const parts = [[1,1,25,16498],[2,1,12,25777],[3,1,12,35760],[3,13,22,38524],[4,1,16,40028],[4,17,28,48583]];

export function titanDubUrl({id,type,season,episode}) {
  if (type !== 'tv' || String(id) !== '1429' || !Number.isInteger(Number(episode))) return null;
  const part = parts.find(([s,start,end]) => s === Number(season) && episode >= start && episode <= end);
  if (!part) return null;
  return `https://vidlink.pro/anime/${part[3]}/${Number(episode)-part[1]+1}/dub`;
}
