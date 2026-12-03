import assert from 'node:assert/strict';
import test from 'node:test';
import { easterSunday, holidayFor, seasonalShelves } from '../js/seasonal.js';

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
