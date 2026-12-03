import {
  MIN_CONTENT_DURATION_SECONDS, episodeProgressKey, hasWatchedTwoThirds, isEpisodeComplete, selectEpisodeCheckpoint, watchedCoverage
} from './playback-progress.js';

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
    const nextDuration = Number(nextCheckpoint?.durationSeconds);
    const watchedNext = nextDuration >= MIN_CONTENT_DURATION_SECONDS &&
      watchedCoverage(nextCheckpoint.watchedRanges || [], nextDuration) >= Math.min(120, nextDuration * 0.2);
    if (!isEpisodeComplete(checkpoint) && !(hasWatchedTwoThirds(checkpoint) && watchedNext)) break;
    season = nextSeason;
    episode = nextEpisode;
    checkpoint = nextCheckpoint;
    advanced = true;
  }
  return { season, episode, advanced };
}
