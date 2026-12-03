import {
  MIN_CONTENT_DURATION_SECONDS, episodeProgressKey, hasWatchedTwoThirds, isEpisodeComplete, selectEpisodeCheckpoint, watchedCoverage
} from './playback-progress.js';

export function canAdvanceEpisode(checkpoint, nextCheckpoint) {
  if (isEpisodeComplete(checkpoint)) return true;
  if (!checkpoint || !nextCheckpoint) return false;
  const nextDuration = Number(nextCheckpoint?.durationSeconds);
  const nextPosition = Number(nextCheckpoint?.playbackSeconds ?? nextCheckpoint?.progress_seconds);
  const threshold = Math.min(120, nextDuration > 0 ? nextDuration * 0.2 : 120);
  const nextRanges = nextCheckpoint?.watchedRanges;
  const watchedNext = isEpisodeComplete(nextCheckpoint) || (
    Array.isArray(nextRanges) ? watchedCoverage(nextRanges, nextDuration || Infinity) >= threshold
      : !['seeking', 'seeked', 'checkpoint'].includes(nextCheckpoint?.eventName) && nextPosition >= threshold
  );
  const priorDuration = Number(checkpoint.durationSeconds) || Number(checkpoint.episodeRuntime) * 60;
  const priorPosition = Number(checkpoint.playbackSeconds ?? checkpoint.progress_seconds ??
    Number(checkpoint.elapsedMinutes) * 60);
  // Old embeds sometimes stored only a timestamp. A verified adjacent
  // episode can resolve a legacy end position even without played ranges.
  const legacyEnding = !checkpoint.watchedRanges?.length && priorDuration >= MIN_CONTENT_DURATION_SECONDS &&
    !['seeking', 'seeked'].includes(checkpoint.eventName) && priorPosition <= priorDuration + 2 &&
    priorPosition >= priorDuration * 0.965;
  return watchedNext && (hasWatchedTwoThirds(checkpoint) || legacyEnding);
}

export function resolveUpNextEpisode(show, progress) {
  const start = selectEpisodeCheckpoint(progress);
  let season = start?.season ?? 1;
  let episode = start?.episode ?? 1;
  let checkpoint = start;
  let advanced = false;
  const seasons = (show?.seasons || [])
    .filter(item => item.season_number > 0 && item.episode_count > 0)
    .sort((a, b) => a.season_number - b.season_number);

  while (checkpoint) {
    const current = seasons.find(item => item.season_number === season);
    const nextSeason = current && episode < current.episode_count
      ? season : seasons.find(item => item.season_number > season)?.season_number;
    if (!nextSeason) break;
    const nextEpisode = nextSeason === season ? episode + 1 : 1;
    const nextCheckpoint = progress?.episodes?.[episodeProgressKey(nextSeason, nextEpisode)];
    const lastAired = show?.last_episode_to_air;
    const hasAired = !lastAired || nextSeason < lastAired.season_number ||
      (nextSeason === lastAired.season_number && nextEpisode <= lastAired.episode_number);
    if (!hasAired && !nextCheckpoint) break;
    // A real session in the next episode can resolve an uncertain credits
    // boundary. Keep the earlier episode's own completion record untouched.
    if (!canAdvanceEpisode(checkpoint, nextCheckpoint)) break;
    season = nextSeason;
    episode = nextEpisode;
    checkpoint = nextCheckpoint;
    advanced = true;
  }
  return { season, episode, advanced };
}
