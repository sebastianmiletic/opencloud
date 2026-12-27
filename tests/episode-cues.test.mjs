import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeMarkers, cuesAt } from '../js/episode-cues.js';

const context = { id: '71446', season: 1, episode: 3 };
const intro = { start_ms: 255500, end_ms: 313250 };
const data = { ...context, intro: [intro], credits: [{ start_ms: 2992961 }] };

test('timestamp sources agree on milliseconds and reject the wrong episode', () => {
  const markers = normalizeMarkers(data, context);
  assert.deepEqual(markers, { intro: { start: 255.5, end: 313.25 }, credits: 2992.961 });
  assert.deepEqual(normalizeMarkers({ ...context, intro, outro: data.credits[0] }, context), markers);
  assert.equal(normalizeMarkers(data, { ...context, episode: 4 }), null);
  assert.equal(normalizeMarkers({ ...context, intro: { start_ms: 0, end_ms: null } }, context), null);
});

test('missing timestamps and mismatched runtimes never skip scenes, native chapters take priority', () => {
  const markers = normalizeMarkers(data, context);
  const sample = { seconds: 260, durationSeconds: 3126, creditsStartSeconds: 3000 };
  assert.deepEqual(cuesAt(markers, sample), { skipTo: 313.25, credits: 3000 });
  assert.deepEqual(cuesAt(null, sample), { skipTo: null, credits: 3000 });
  assert.deepEqual(cuesAt(markers, { ...sample, durationSeconds: 2500 }), { skipTo: null, credits: null });
});
