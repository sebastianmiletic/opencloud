// Keep markers separate from completion accounting. A credits button is not
// evidence that someone watched the episode.
const cache = new Map();
const seconds = value => Number.isFinite(value) && value >= 0 ? value / 1000 : null;

export function normalizeMarkers(data, context) {
  if (!data || Number(data.season) !== Number(context.season) ||
      Number(data.episode) !== Number(context.episode) ||
      (data.tmdb_id != null && String(data.tmdb_id) !== String(context.id))) return null;
  const intro = (Array.isArray(data.intro) ? data.intro : [data.intro])
    .map(m => ({ start: seconds(m?.start_ms), end: seconds(m?.end_ms) }))
    .filter(m => m.start != null && m.end != null && m.end - m.start >= 3 && m.end - m.start <= 300)
    .sort((a, b) => a.start - b.start)[0];
  const credits = (Array.isArray(data.credits) ? data.credits : [data.outro])
    .map(m => seconds(m?.start_ms)).filter(t => t != null && t > 0).sort((a, b) => a - b)[0];
  return intro || credits ? { intro, credits } : null;
}

export function cuesAt(markers, sample) {
  const { durationSeconds: duration, seconds: time, creditsStartSeconds: chapter } = sample;
  const valid = t => Number.isFinite(t) && t >= duration * 2 / 3 && t < duration - 2;
  // Reject a different broadcast cut, including intros paired with credits
  // beyond this video's runtime.
  const matches = !markers?.credits || valid(markers.credits);
  const intro = matches && markers?.intro;
  const credits = valid(chapter) ? chapter : matches ? markers?.credits : null;
  return {
    skipTo: intro && intro.end < duration && time >= intro.start && time < intro.end ? intro.end : null,
    credits: credits ?? null
  };
}

async function readJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  try {
    const res = await fetch(url, { signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    return res.ok ? await res.json() : null;
  } catch { return null; }
  finally { clearTimeout(timer); }
}

export async function episodeMarkers(context, web) {
  const { id, season, episode } = context;
  if (context.type !== 'tv' || ![id, season, episode].every(n => /^\d{1,9}$/.test(String(n)))) return null;
  const key = [id, season, episode].join('/');
  if (cache.has(key)) return cache.get(key);
  const request = (async () => {
    const primary = web ? '/api/segments/' + key :
      `https://api.theintrodb.org/v4/media?tmdb_id=${id}&season=${season}&episode=${episode}`;
    const markers = normalizeMarkers(await readJson(primary), context);
    if (markers || !web) return markers;
    const ids = await readJson('/api/tmdb/tv/' + id + '/external_ids');
    if (!/^tt\d{5,12}$/.test(ids?.imdb_id)) return null;
    return normalizeMarkers(await readJson(`/api/segments/${ids.imdb_id}/${season}/${episode}`), context);
  })();
  if (cache.size >= 100) cache.delete(cache.keys().next().value);
  cache.set(key, request);
  const result = await request;
  if (!result) cache.delete(key);
  return result;
}
