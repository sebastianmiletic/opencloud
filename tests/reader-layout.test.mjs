import test from 'node:test';
import assert from 'node:assert/strict';
import { swipeDirection, pdfPageWidth, pageMetrics, pdfSpread } from '../js/reader-layout.js';

test('horizontal swipes turn pages without treating scrolls, taps or long presses as swipes', () => {
  assert.equal(swipeDirection(-140, 10, 390, 300), 1);
  assert.equal(swipeDirection(140, -10, 390, 200), -1);
  assert.equal(swipeDirection(10, 12, 390, 100), 0);
  assert.equal(swipeDirection(50, 140, 390, 300), 0);
  assert.equal(swipeDirection(-120, 15, 390, 1200), 0);
});

test('pagination includes incomplete spreads and ignores fractional pixel rounding', () => {
  assert.deepEqual(pageMetrics(347, 5821, 44), { stride: 391, pages: 15 });
  assert.equal(pageMetrics(1000, 1532, 64).pages, 2);
  assert.equal(pageMetrics(1000, 2064, 64).pages, 2);
  assert.equal(pageMetrics(1000.8, 1001, 64).pages, 1);
});

test('PDF page sizes honor aspect, layout and zoom', () => {
  assert.equal(pdfPageWidth(1200, 800, .75, 'fit', 1), 600);
  assert.equal(pdfPageWidth(1200, 800, .75, 'scroll', 1), 1200);
  assert.equal(pdfPageWidth(1200, 1600, .75, 'book', 1), 840);
  assert.equal(pdfPageWidth(350, 740, .75, 'fit', 1.5), 525);
});

test('facing pages preserve cover, requested page and unpaired final page', () => {
  assert.deepEqual(pdfSpread(1, 8, true), { start: 1, end: 1, previous: 0, next: 2 });
  assert.deepEqual(pdfSpread(3, 8, true), { start: 2, end: 3, previous: 1, next: 4 });
  assert.deepEqual(pdfSpread(8, 8, true), { start: 8, end: 8, previous: 6, next: 9 });
  assert.deepEqual(pdfSpread(7, 8, false), { start: 7, end: 7, previous: 6, next: 8 });
});
