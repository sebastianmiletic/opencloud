import assert from 'node:assert/strict';
import test from 'node:test';
import { easterSunday, holidayFor, newYearMovies, snapCountdown, snapPosition, seasonalShelves } from '../js/seasonal.js';

test('seasonal themes change on local calendar boundaries, including across New Year', () => {
  assert.equal(holidayFor(new Date(2026, 10, 30, 23, 59)), '');
  assert.equal(holidayFor(new Date(2026, 11, 1)), 'christmas');
  assert.equal(holidayFor(new Date(2026, 11, 26, 23, 59)), 'christmas');
  assert.equal(holidayFor(new Date(2026, 11, 27)), 'newyear');
  assert.equal(holidayFor(new Date(2027, 0, 2, 23, 59)), 'newyear');
  assert.equal(holidayFor(new Date(2027, 0, 3)), '');
  assert.equal(holidayFor(new Date(2026, 9, 31)), 'halloween');
  assert.equal(holidayFor(new Date(2027, 1, 14)), 'valentine');
});

test('Easter follows the changing date of Western Easter Sunday', () => {
  assert.equal(+easterSunday(2026), +new Date(2026, 3, 5));
  assert.equal(+easterSunday(2027), +new Date(2027, 2, 28));
  assert.equal(+easterSunday(2038), +new Date(2038, 3, 25));
  assert.equal(holidayFor(new Date(2027, 2, 20, 23, 59)), '');
  assert.equal(holidayFor(new Date(2027, 2, 21)), 'easter');
  assert.equal(holidayFor(new Date(2027, 2, 29, 23, 59)), 'easter');
  assert.equal(holidayFor(new Date(2027, 2, 30)), '');
  assert.ok(seasonalShelves.easter.picks.some(([type]) => type === 'tv'));
});

test('New Year includes all six movies, pins Endgame and respects sitewide audience order', () => {
  assert.deepEqual(newYearMovies([]).picks.map(([, id]) => id), [299534, 140607, 19995, 76600, 634649, 13]);
  const rows = [13, 299534, 1, 2, 3, 4, 5, 76600, 13, -1].map(tmdb_id => ({ tmdb_id }));
  assert.deepEqual(newYearMovies(rows).picks.map(([, id]) => id),
    [299534, 13, 1, 2, 3, 4, 76600, 140607, 19995, 634649]);
});

test('snap countdown uses local midnight, with late seek and no stale timer in January', () => {
  const at = (h, m, s, ms = 0) => snapCountdown(new Date(2026, 11, 31, h, m, s, ms));
  assert.equal(snapCountdown(new Date(2026, 11, 27, 21, 29, 29)).time, '4d 00:00:00');
  assert.deepEqual(at(21, 29, 28, 999), { label: 'Start in', time: '00:00:01' });
  assert.deepEqual(at(21, 29, 29), { label: 'Start now', time: '00:00:00' });
  assert.deepEqual(at(22, 0, 0), { label: 'Seek to', time: '00:30:31' });
  assert.equal(at(23, 59, 59).time, '02:30:30');
  assert.equal(snapPosition(new Date(2026, 11, 31, 21, 0)), 0);
  assert.equal(snapPosition(new Date(2026, 11, 31, 22, 0)), 1831);
  assert.equal(snapCountdown(new Date(2027, 0, 1)), null);
  assert.equal(snapCountdown(new Date(2027, 11, 26)), null);
});
