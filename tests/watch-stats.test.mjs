import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateStats, localDayKey, measuredWatchSeconds } from '../js/watch-stats.js';
import { liveSeekWindow } from '../js/sports-timeline.js';

test('time watched counts advancing samples and skips pauses, seek jumps, and frame switches', () => {
  const sample = (seconds, observedAt, eventName = 'timeupdate', frameId = 'current') =>
    ({ sample: { seconds }, observedAt, eventName, frameId });
  assert.equal(measuredWatchSeconds(sample(100, 1000), sample(104, 4000)), 3);
  assert.equal(measuredWatchSeconds(sample(100, 1000, 'pause'), sample(103, 4000)), 0);
  assert.equal(measuredWatchSeconds(sample(100, 1000), sample(508, 4000, 'seeked')), 0);
  assert.equal(measuredWatchSeconds(sample(100, 1000), sample(103, 4000, 'timeupdate', 'new')), 0);
});

test('watch stats count unique films and episodes and group sessions by local viewing day', () => {
  const now = new Date(2026, 11, 2, 11);
  const yesterday = new Date(2026, 11, 1, 23, 50);
  const movie = { started_at: yesterday.toISOString(), media_type: 'movie', tmdb_id: 605, duration_seconds: 185 };
  const tv = { ...movie, media_type: 'tv', tmdb_id: 84773, season: 3, episode: 5 };
  const stats = aggregateStats([movie, movie, tv, { ...tv, started_at: 'bad' }], now);
  assert.equal(stats.movies, 1);
  assert.equal(stats.episodes, 1);
  assert.equal(stats.totalSeconds, 555);
  assert.equal(stats.daily[localDayKey(yesterday)], 555);
  assert.equal(stats.streak, 1);
});

test('sports rewind stays in the most recent contiguous seekable interval', () => {
  assert.equal(liveSeekWindow({ seekable: { length: 0 } }), null);
  const seekable = { length: 2, start: i => [0, 16][i], end: i => [10, 60][i] };
  assert.deepEqual(liveSeekWindow({ seekable }), { start: 16, end: 59 });
});
