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
    return (Math.log1p(Math.min(item.seconds, 7200) / 300) + (item.complete ? 1 : 0)) /
      (1 + ageDays / 30);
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

export function curateRecommendations(sources, excluded, anchorType, limit = 12, now = new Date()) {
  const matches = new Map();
  const today = now.toISOString().slice(0, 10);
  for (const { items, type, strength, genres = [] } of sources) {
    for (const [index, item] of items.entries()) {
      const id = Number(item.id);
      const date = item.release_date || item.first_air_date;
      const key = recommendationKey(type, id);
      if (!Number.isSafeInteger(id) || id <= 0 || excluded.has(key) || item.adult ||
          !item.poster_path || (date && date > today) || !(item.title || item.name)) continue;
      const votes = Number(item.vote_count) || 0;
      const rating = Number(item.vote_average) || 0;
      if (votes >= 25 && rating > 0 && rating < 5.8) continue;
      const quality = ((rating * votes + 6.5 * 60) / (votes + 60) - 6.5) * 1.4;
      const overlap = (item.genre_ids || []).filter(id => genres.includes(id)).length;
      const score = strength + quality + Math.min(3, overlap) * 0.65 - index * 0.11;
      const prior = matches.get(key);
      matches.set(key, { item: { ...item, id, media_type: type }, best: Math.max(prior?.best ?? -Infinity, score), hits: (prior?.hits || 0) + 1 });
    }
  }
  const ranked = [...matches.values()].sort((a, b) => (b.best - a.best) + (b.hits - a.hits) * 0.8);
  const same = ranked.filter(({ item }) => item.media_type === anchorType);
  const other = ranked.filter(({ item }) => item.media_type !== anchorType);
  const ordered = [];
  while (ordered.length < limit && (same.length || other.length)) {
    const queue = ordered.length % 3 === 2 ? other : same;
    ordered.push((queue.shift() || same.shift() || other.shift()).item);
  }
  return ordered;
}
