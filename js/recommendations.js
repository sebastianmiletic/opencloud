import { watchedCoverage } from './playback-progress.js';

export const recommendationKey = (type, id) => `${type}:${id}`;

function checkpointSeconds(point) {
  if (!point) return 0;
  if (Array.isArray(point.watchedRanges)) {
    return watchedCoverage(point.watchedRanges, Number(point.durationSeconds) || Infinity);
  }
  if (['seeked', 'seeking'].includes(point.eventName)) return 0;
  return Math.max(0, Number(point.playbackSeconds ?? point.progress_seconds) || 0);
}

export function recommendationProfile(sessions, progress, now = Date.now()) {
  const watched = new Map();

  function add(type, rawId, seconds, date, title, accumulate = false, complete = false) {
    const id = Number(rawId);
    if (!['movie', 'tv'].includes(type) || !Number.isSafeInteger(id) || id <= 0 ||
        !Number.isFinite(seconds) || (seconds <= 0 && !complete)) return;
    const key = recommendationKey(type, id);
    const prior = watched.get(key);
    const last = Math.max(prior?.last || 0, Date.parse(date) || 0);
    const total = accumulate ? (prior?.seconds || 0) + seconds : Math.max(prior?.seconds || 0, seconds);
    watched.set(key, { type, id, seconds: total, last, title: title || prior?.title, complete: complete || prior?.complete });
  }

  for (const session of sessions) {
    add(session.media_type, session.tmdb_id, Number(session.duration_seconds),
      session.ended_at || session.started_at, session.title, true);
  }

  for (const [id, row] of Object.entries(progress)) {
    const movie = row.episodes?.movie || (row.mediaType === 'movie' ? row : null);
    add('movie', id, checkpointSeconds(movie), movie?.updated_at, undefined, false, movie?.completed === true);
    const episodes = Object.entries(row.episodes || {})
      .filter(([key]) => /^s\d+e\d+$/.test(key)).map(([, episode]) => episode);
    if (episodes.length) {
      const seconds = episodes.reduce((total, episode) => total + checkpointSeconds(episode), 0);
      const last = episodes.reduce((latest, episode) => Date.parse(episode?.updated_at) > (Date.parse(latest) || 0)
        ? episode.updated_at : latest, row.updated_at);
      add('tv', id, seconds, last, undefined, false, episodes.some(episode => episode?.completed === true));
    } else if (row.mediaType === 'tv' || (row.season && row.episode)) {
      add('tv', id, checkpointSeconds(row), row.updated_at, undefined, false, row.completed === true);
    }
  }

  function seedScore(item) {
    const ageDays = item.last ? Math.max(0, (now - item.last) / 86_400_000) : 90;
    return (Math.log1p(Math.min(item.seconds, 7200) / 300) + (item.complete ? 1.5 : 0)) /
      (1 + Math.log1p(ageDays / 21));
  }

  return {
    seeds: [...watched.values()].filter(item => item.seconds >= 300 || item.complete)
      .sort((a, b) => seedScore(b) - seedScore(a) || b.last - a.last || a.id - b.id),
    excluded: new Set([...watched].filter(([, item]) => item.seconds >= 120 || item.complete).map(([key]) => key))
  };
}

const combinedGenres = new Map([
  [28, 10759], [12, 10759], [878, 10765], [14, 10765], [36, 10768], [10752, 10768], [10770, 18]
]);

export function crossMediaGenres(genres, type) {
  const ids = new Set(genres);
  if (type === 'tv') {
    for (const [movie, tv] of combinedGenres) if (ids.delete(movie)) ids.add(tv);
    ids.delete(27); // TMDB has no Horror ID for TV.
    ids.delete(10749); // Keep the other tags on romance films.
  } else {
    for (const [movie, tv] of combinedGenres) if (ids.has(tv) && tv !== 18) ids.add(movie);
    for (const id of [10759, 10765, 10768, 10762, 10763, 10764, 10767]) ids.delete(id);
  }
  return [...ids];
}

const commonTerms = new Set(('about after again against along already among around before being between could during family finds first found friend great helps himself herself however into learns little living lives looking loves making might must never people trying their them then there these they those three through together tries turns wants were where which while whose will with world would years young your').split(' '));

function themes(description = '') {
  return new Set((String(description ?? '').toLowerCase().match(/[a-z]{4,}/g) || [])
    .filter(term => !commonTerms.has(term))
    .map(term => term.replace(/s$/, '')));
}

function genreAffinity(item, reference) {
  const genres = item.genre_ids || [];
  const weight = id => [18, 35].includes(id) ? .35 : 1;
  const shared = reference.filter(id => genres.includes(id)).reduce((sum, id) => sum + weight(id), 0);
  const total = reference.reduce((sum, id) => sum + weight(id), 0);
  return total ? shared / total : 0;
}

const storyTopics = [
  /\b(astronauts?|spacecraft|spaceships?|space (flight|travel|mission|station)|outer space|spacefar\w*|interstellar|wormhole)\b/i,
  /\b(cyberpunk|hackers?|hacking|cyberspace|simulated reality|virtual reality|computer simulation)\b/i,
  /\b(artificial intelligence|androids?|robots?|machines? rule|computer[ -]controlled)\b/i,
  /\b(royal court|thrones?|dynast\w*|civil war|succession|kingdoms?|medieval)\b/i,
  /\b(detectives?|murders? investigation|serial killers?|cold cases?|forensics)\b/i,
  /\b(haunt\w*|ghosts?|demons?|possession|exorc\w*)\b/i,
  /\b(time travel|time loops?|parallel universes?|alternate timeline|alternate realit\w*)\b/i,
  /\b(post.apocaly\w*|extinction|wasteland|dystopi\w*|totalitarian)\b/i
];

export function curateRecommendations(sources, excluded, anchorType, limit = 12, now = new Date(), anchor = {}) {
  const matches = new Map();
  const today = now.toISOString().slice(0, 10);
  const referenceThemes = themes(anchor.overview);
  const topics = storyTopics.filter(topic => topic.test(`${anchor.overview || ''} ${(anchor.keywords || []).join(' ')}`));
  for (const { items, type, strength, genres = [], thematic = false, franchise = false } of sources) {
    for (const [index, item] of items.entries()) {
      const id = Number(item.id);
      const date = item.release_date || item.first_air_date;
      const key = recommendationKey(type, id);
      if (!Number.isSafeInteger(id) || id <= 0 || excluded.has(key) || item.adult ||
          (type === anchorType && id === Number(anchor.id)) || !item.poster_path ||
          (date && date > today) || !(item.title || item.name)) continue;
      const votes = Number(item.vote_count) || 0;
      const rating = Number(item.vote_average) || 0;
      if (votes >= 25 && rating > 0 && rating < 5.8) continue;
      const quality = (rating - 6.6) * votes / (votes + 100);
      const affinity = genreAffinity(item, genres);
      const terms = themes(item.overview);
      const sharedThemes = [...referenceThemes].filter(term => terms.has(term)).length;
      const topicMatches = topics.filter(topic => topic.test(item.overview || '')).length;
      const story = Math.min(3.5, sharedThemes * .38 + topicMatches * 1.45);
      const childrenOnly = item.genre_ids?.includes(10762) && !genres.includes(10762);
      const animationMismatch = item.genre_ids?.includes(16) && !genres.includes(16);
      const mismatch = genres.length && item.genre_ids?.length && !affinity;
      if (childrenOnly || (thematic && mismatch)) continue;
      const crossFormat = type !== anchorType;
      const score = strength + quality + affinity * 2.4 + story + (thematic ? .6 : 0) -
        (mismatch && !franchise ? 2 : 0) - (animationMismatch ? 2.2 : 0) -
        (crossFormat && !topicMatches ? 1.5 : 0) - Math.min(index, 20) * .08;
      const prior = matches.get(key);
      matches.set(key, {
        item: score >= (prior?.best ?? -Infinity) ? { ...item, id, media_type: type } : prior.item,
        best: Math.max(prior?.best ?? -Infinity, score),
        hits: (prior?.hits || 0) + 1,
        franchise: franchise || prior?.franchise
      });
    }
  }
  const ranked = [...matches.values()].sort((a, b) => (b.best - a.best) + (b.hits - a.hits) * .75 ||
    Number(b.item.vote_count || 0) - Number(a.item.vote_count || 0) || a.item.id - b.item.id);
  const ordered = [];
  let franchiseCount = 0;
  for (const entry of ranked) {
    if (entry.franchise && ++franchiseCount > 2) continue;
    if (anchor.id && entry.best < 2.5) continue;
    ordered.push(entry.item);
    if (ordered.length === limit) break;
  }
  return ordered;
}

export async function recommendationsForSeed(fetchCatalog, base, seed, excluded, current = () => true) {
  const fetch = url => fetchCatalog(url).catch(() => null);
  const detail = await fetch(`${base}/${seed.type}/${seed.id}?language=en-US&append_to_response=keywords,recommendations,similar`);
  if (!detail || !current()) return { title: seed.title, items: [] };
  const genres = (detail.genres || []).map(genre => genre.id).filter(Number.isInteger);
  const title = detail.title || detail.name || seed.title;
  const sources = [
    { items: detail.recommendations?.results || [], type: seed.type, genres, strength: 4.2 },
    { items: detail.similar?.results || [], type: seed.type, genres, strength: 2.3 }
  ];
  const topics = (detail.keywords?.keywords || detail.keywords?.results || [])
    .filter(({ id, name }) => Number.isSafeInteger(id) &&
      !/^(based on\b|sequel$|remake$|friendship$|family$|saving the world$|love$|bravery$|space$|alien$|sun$|prophecy$|chosen one$|death$|murder$)/i.test(name || ''));
  const anchor = { id: seed.id, overview: detail.overview || '', keywords: topics.map(({ name }) => name) };
  const keywords = topics.slice(0, 12).map(({ id }) => id);
  const other = seed.type === 'movie' ? 'tv' : 'movie';
  const cross = crossMediaGenres(genres, other);
  const discover = (type, genreIds) => {
    const params = new URLSearchParams({
      language: 'en-US', include_adult: 'false', with_genres: genreIds.join('|'),
      'vote_count.gte': '35', 'vote_average.gte': '6.4', sort_by: 'popularity.desc',
      with_keywords: keywords.join('|')
    });
    return fetch(`${base}/discover/${type}?${params}`).then(data => {
      sources.push({ items: data?.results || [], type, genres: genreIds, thematic: true, strength: type === seed.type ? 2.1 : 1.15 });
    });
  };
  const collection = Number(detail.belongs_to_collection?.id);
  const extra = [];
  if (keywords.length && cross.length) extra.push(discover(other, cross));
  if (Number.isSafeInteger(collection) && collection > 0) {
    extra.push(fetch(`${base}/collection/${collection}?language=en-US`).then(data => {
      const parts = (data?.parts || []).slice().sort((a, b) => {
        const distance = item => Math.abs(Date.parse(item.release_date) - Date.parse(detail.release_date));
        return distance(a) - distance(b);
      });
      sources.push({ items: parts, type: seed.type, genres, franchise: true, strength: 6.5 });
    }));
  } else if (keywords.length && genres.length) {
    extra.push(discover(seed.type, genres));
  }
  await Promise.all(extra);
  return { title, items: current() ? curateRecommendations(sources, excluded, seed.type, 12, new Date(), anchor) : [] };
}
