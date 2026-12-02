export function localDayKey(date) {
  const local = [date.getFullYear(), date.getMonth() + 1, date.getDate()];
  return local.map((unit, index) => String(unit).padStart(index === 0 ? 4 : 2, '0')).join('-');
}

export function measuredWatchSeconds(previous, current) {
  if (!previous || previous.frameId !== current.frameId ||
      previous.sample.mediaId !== current.sample.mediaId || previous.sample.paused ||
      ['pause', 'ended', 'seeking', 'waiting', 'stalled'].includes(previous.eventName) ||
      ['seeking', 'seeked', 'checkpoint'].includes(current.eventName)) return 0;
  const elapsed = (current.observedAt - previous.observedAt) / 1000;
  const advanced = current.sample.seconds - previous.sample.seconds;
  if (!(elapsed > 0 && elapsed <= 20 && advanced > 0 && advanced <= elapsed * 2.5 + 1)) return 0;
  return Math.min(elapsed, advanced);
}

export function aggregateStats(sessions, now = new Date()) {
  const stats = { totalSeconds: 0, movies: 0, episodes: 0, daily: {},
    dayOfWeek: Array(7).fill(0), streak: 0 };
  const movies = new Set();
  const episodes = new Set();
  for (const session of sessions || []) {
    if (!session) continue;
    const date = new Date(session.started_at);
    const seconds = Number(session.duration_seconds);
    if (!['movie', 'tv'].includes(session.media_type) || !Number.isFinite(date.getTime()) ||
        !Number.isFinite(seconds) || seconds <= 0 || !session.tmdb_id) continue;
    const key = localDayKey(date);
    stats.totalSeconds += seconds;
    stats.daily[key] = (stats.daily[key] || 0) + seconds;
    stats.dayOfWeek[date.getDay()] += seconds;
    if (session.media_type === 'movie') movies.add(session.tmdb_id);
    else if (session.season > 0 && session.episode > 0) {
      episodes.add(`${session.tmdb_id}:${session.season}:${session.episode}`);
    }
  }
  stats.movies = movies.size;
  stats.episodes = episodes.size;
  const day = new Date(now);
  if (!stats.daily[localDayKey(day)]) day.setDate(day.getDate() - 1);
  while (stats.daily[localDayKey(day)]) {
    stats.streak++;
    day.setDate(day.getDate() - 1);
  }
  return stats;
}
