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
    dayOfWeek: Array(7).fill(0), streak: 0, longestStreak: 0, activeDays: 0, movieSeconds: 0, topTitles: [] };
  const movies = new Set();
  const episodes = new Set();
  const titles = new Map();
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
    const titleKey = `${session.media_type}:${session.tmdb_id}`;
    const viewed = titles.get(titleKey) || { id: session.tmdb_id, type: session.media_type, title: '', seconds: 0 };
    viewed.seconds += seconds;
    const title = typeof session.title === 'string' ? session.title.trim() : '';
    if (!viewed.title && title && !/^TMDB[\s:#-]*\d+$/i.test(title)) viewed.title = title;
    titles.set(titleKey, viewed);
    if (session.media_type === 'movie') {
      movies.add(session.tmdb_id);
      stats.movieSeconds += seconds;
    } else if (session.season > 0 && session.episode > 0) {
      episodes.add(`${session.tmdb_id}:${session.season}:${session.episode}`);
    }
  }
  stats.movies = movies.size;
  stats.episodes = episodes.size;
  stats.topTitles = [...titles.values()]
    .filter(item => item.seconds >= 60 && item.title)
    .sort((a, b) => b.seconds - a.seconds)
    .slice(0, 5);
  const activeDays = Object.keys(stats.daily).sort();
  stats.activeDays = activeDays.length;
  let consecutive = 0;
  let lastDay;
  for (const key of activeDays) {
    consecutive = key === lastDay ? consecutive + 1 : 1;
    stats.longestStreak = Math.max(stats.longestStreak, consecutive);
    const next = new Date(`${key}T12:00:00`);
    next.setDate(next.getDate() + 1);
    lastDay = localDayKey(next);
  }
  const day = new Date(now);
  if (!stats.daily[localDayKey(day)]) day.setDate(day.getDate() - 1);
  while (stats.daily[localDayKey(day)]) {
    stats.streak++;
    day.setDate(day.getDate() - 1);
  }
  return stats;
}

export function sessionsInViewingRange(sessions, days, now = new Date()) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - days + 1);
  return sessions.filter(session => {
    const time = Date.parse(session?.started_at);
    return time >= start.getTime() && time <= now.getTime();
  });
}
