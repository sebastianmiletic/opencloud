import { mergeWatchedRanges } from './playback-progress.js';

export function rankWatchedSeries(sessions, progress) {
  const totals = new Map();
  for (const session of sessions) {
    const id = Number(session?.tmdb_id);
    const seconds = Number(session?.duration_seconds);
    if (session?.media_type !== 'tv' || !Number.isSafeInteger(id) || id <= 0 ||
        !Number.isFinite(seconds) || seconds <= 0) continue;
    const previous = totals.get(id);
    totals.set(id, {
      id, seconds: (previous?.seconds || 0) + seconds,
      last: Math.max(previous?.last || 0, Date.parse(session.ended_at || session.started_at) || 0)
    });
  }

  // Saved checkpoints also cover local playback that has not recorded a cloud session.
  for (const [id, row] of Object.entries(progress)) {
    const numericId = Number(id);
    if (!Number.isSafeInteger(numericId) || numericId <= 0 || totals.has(numericId) ||
        !(row?.mediaType === 'tv' || (row?.season && row?.episode))) continue;
    const episodes = Object.entries(row.episodes || {}).filter(([key]) => /^s\d+e\d+$/.test(key));
    const played = episodes.length ? episodes.reduce((sum, [, checkpoint]) => {
      const ranges = mergeWatchedRanges(checkpoint?.watchedRanges || []);
      return sum + (ranges.length ? ranges.reduce((total, [start, end]) => total + end - start, 0)
        : Math.max(0, Number(checkpoint?.playbackSeconds ?? checkpoint?.progress_seconds) || 0));
    }, 0) : Math.max(0, Number(row.playbackSeconds ?? row.progress_seconds) || 0);
    if (played > 0) totals.set(numericId, { id: numericId, seconds: played, last: Date.parse(row.updated_at) || 0 });
  }
  return [...totals.values()].sort((a, b) => b.seconds - a.seconds || b.last - a.last || a.id - b.id);
}
