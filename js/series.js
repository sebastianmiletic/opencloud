import { episodeProgressKey, isEpisodeComplete, selectEpisodeCheckpoint } from './playback-progress.js';

export function resolveUpNextEpisode(show, progress) {
  const start = selectEpisodeCheckpoint(progress);
  let season = start?.season ?? 1;
  let episode = start?.episode ?? 1;
  let checkpoint = start;
  let advanced = false;
  const seasons = (show?.seasons || [])
    .filter(item => item.season_number > 0 && item.episode_count > 0)
    .sort((a, b) => a.season_number - b.season_number);
  while (isEpisodeComplete(checkpoint)) {
    const current = seasons.find(item => item.season_number === season);
    if (current && episode < current.episode_count) {
      episode++;
    } else {
      const next = seasons.find(item => item.season_number > season);
      if (!next) break;
      season = next.season_number;
      episode = 1;
    }
    advanced = true;
    checkpoint = progress?.episodes?.[episodeProgressKey(season, episode)];
  }
  return { season, episode, advanced };
}
