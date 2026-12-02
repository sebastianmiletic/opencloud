import assert from 'node:assert/strict';
import test from 'node:test';
import { rankWatchedSeries } from '../js/hero-personalization.js';

test('most watched series uses total viewing time, ignores movies and does not double-count session-backed checkpoints', () => {
  const sessions = [
    { tmdb_id: 1, media_type: 'tv', duration_seconds: 240, started_at: '2026-12-01T00:00:00Z' },
    { tmdb_id: 1, media_type: 'tv', duration_seconds: 260, started_at: '2026-12-02T00:00:00Z' },
    { tmdb_id: 2, media_type: 'tv', duration_seconds: 380, started_at: '2026-12-02T02:00:00Z' },
    { tmdb_id: 4, media_type: 'movie', duration_seconds: 6800 },
    { tmdb_id: 5, media_type: 'tv', duration_seconds: -1 },
    null
  ];
  const progress = {
    2: { season: 1, episode: 1, playbackSeconds: 1500 },
    3: { season: 1, episode: 2, episodes: {
      s1e1: { watchedRanges: [[0, 200], [100, 300]] },
      s1e2: { playbackSeconds: 180 },
      movie: { playbackSeconds: 2000 }
    } },
    4: { mediaType: 'movie', playbackSeconds: 6800 }
  };
  assert.deepEqual(rankWatchedSeries(sessions, progress).map(({ id, seconds }) => [id, seconds]),
    [[1, 500], [3, 480], [2, 380]]);
});
