import test from 'node:test';
import assert from 'node:assert/strict';
import { setRanks, rankBadge, rankNumber, rankText } from '../js/top-ten.js';
import { seasonalIcon, holidayFor } from '../js/seasonal.js';

test('Top 10 preserves ranks across missing metadata and separates movies from series', () => {
  const rows = setRanks([
    { media_type: 'tv', tmdb_id: 42, rank_no: 10 },
    { media_type: 'movie', tmdb_id: 42, rank_no: 1 },
    { media_type: 'movie', tmdb_id: 1, rank_no: 11 },
    { media_type: 'person', tmdb_id: 2, rank_no: 2 }
  ]);
  assert.deepEqual(rows.map(row => row.rank_no), [1, 10]);
  assert.equal(rankText('movie:42'), '#1 on OpenCloud');
  assert.equal(rankText('tv:42'), '#10 on OpenCloud');
  assert.equal(rankText('tv:4'), '');
  assert.equal(rankNumber('10'), '');
  assert.match(rankNumber(10), /rank-ten/);
  setRanks([]);
  assert.equal(rankText('tv:42'), '');
});

test('Santa icon stays through December without delaying the New Year shelf', () => {
  const december = new Date(2026, 11, 31);
  assert.equal(holidayFor(december), 'newyear');
  assert.equal(seasonalIcon(december), 'christmas');
  assert.equal(seasonalIcon(new Date(2027, 0, 1)), 'newyear');
  assert.equal(seasonalIcon(new Date(2027, 0, 4)), '');
  assert.equal(seasonalIcon(december, 'halloween'), 'halloween');
});

test('rank badges highlight only the number and clear when the ranking changes', () => {
  setRanks([1, 2, 10].map(rank_no => ({ media_type: 'tv', tmdb_id: rank_no, rank_no })));
  for (const n of [1, 2, 10]) {
    assert.equal(rankBadge('tv:' + n), `<b>#${n}</b> on OpenCloud`);
  }
  setRanks([]);
  assert.equal(rankBadge('tv:1'), '');
});
