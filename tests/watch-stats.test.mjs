import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateStats, localDayKey, measuredWatchSeconds, sessionsInViewingRange } from '../js/watch-stats.js';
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

test('viewing ranges use local calendar days and count longest streak and time by title', () => {
  const now = new Date(2026, 11, 5, 12);
  const session = (day, type, title, duration) => ({
    started_at: new Date(2026, 11, day, 1).toISOString(), tmdb_id: 11, media_type: type,
    season: 1, episode: 2, title, duration_seconds: duration
  });
  const sessions = [session(2, 'movie', 'First Film', 600), session(3, 'movie', 'First Film', 1800),
    session(4, 'tv', 'First Series', 1700), session(5, 'tv', 'First Series', 900),
    session(1, 'movie', 'Outside', 1200), session(6, 'movie', 'Future', 900)];
  const stats = aggregateStats(sessionsInViewingRange(sessions, 4, now), now);
  assert.equal(stats.totalSeconds, 5000);
  assert.equal(stats.movieSeconds, 2400);
  assert.equal(stats.activeDays, 4);
  assert.equal(stats.longestStreak, 4);
  assert.equal(stats.streak, 4);
  assert.deepEqual(stats.topTitles.map(title => [title.type, title.title, title.seconds]), [
    ['tv', 'First Series', 2600], ['movie', 'First Film', 2400]
  ]);
});

test('most watched skips brief sessions and technical titles, while retaining playback totals', () => {
  const entry = (id, title, seconds) => ({
    tmdb_id: id, media_type: 'movie', duration_seconds: seconds, title,
    started_at: '2026-12-03T01:00:00Z'
  });
  const stats = aggregateStats([
    entry(771, 'TMDB 771', 9),
    entry(1458300, 'TMDB 1458300', 4),
    entry(605, 'TMDB 605', 2),
    entry(50, 'TMDB 50', 7500),
    entry(99, 'A real title', 32),
    entry(11, 'TMDB 11', 45),
    entry(11, 'Star Wars', 26)
  ]);
  assert.deepEqual(stats.topTitles.map(item => [item.title, item.seconds]), [['Star Wars', 71]]);
  assert.equal(stats.totalSeconds, 7618);
});
