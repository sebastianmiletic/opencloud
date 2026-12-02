import assert from 'node:assert/strict';
import test from 'node:test';
import { createCueIndex, estimateSubtitleTiming, parseSubtitles } from '../js/subtitles.js';

test('SRT, VTT headers, notes, markup, invalid cues and multiple lines are handled as text', () => {
  const srt = '\uFEFF1\r\n00:00:01,500 --> 00:00:04,000\r\n<i>First</i> &amp; line\r\nSecond line\r\n\r\n2\r\n00:60:02,000 --> 00:60:03,000\r\nInvalid';
  assert.deepEqual(parseSubtitles(srt), [{ start: 1.5, end: 4, text: 'First & line\nSecond line' }]);
  const vtt = 'WEBVTT\n\nNOTE Skip me\n00:02.000 --> 00:03.000\nNote\n\n00:12.987 --> 00:13.211 align:start\n<c.speaker>Hello</c> &#x2603;';
  assert.deepEqual(parseSubtitles(vtt), [{ start: 12.987, end: 13.211, text: 'Hello ☃' }]);
  assert.throws(() => parseSubtitles('no timestamps'), /No readable cues/);
});

test('the subtitle index includes coincident cues and observes half-open frame boundaries', () => {
  const lookup = createCueIndex([
    { start: 2, end: 8, text: 'Sustained' }, { start: 4, end: 5, text: 'Second cue' },
    { start: 6, end: 7, text: 'Third cue' }, { start: 8, end: 10, text: 'Next cue' }
  ]);
  assert.equal(lookup(1.999), '');
  assert.equal(lookup(4), 'Sustained\nSecond cue');
  assert.equal(lookup(5), 'Sustained');
  assert.equal(lookup(7.1), 'Sustained');
  assert.equal(lookup(8), 'Next cue');
  assert.equal(lookup(10), '');
});

const cueList = count => Array.from({ length: count }, (_, i) => ({
  start: 10 + i * 7.13, end: 12 + i * 7.13, text: `This is a distinct piece of dialogue, number ${i}.`
}));

test('automatic sync recovers the offset and frame-rate drift across varied movie and episode timelines', () => {
  for (let title = 0; title < 24; title++) {
    for (const scale of [1, 25 / 23.976, 23.976 / 25, 1.001]) {
      for (const offset of [-4.216, 0, 8.45, 94.123]) {
        const cues = cueList(title < 12 ? 240 + title : 72 + title);
        const file = cues.map(cue => ({ ...cue, text: `<i>${cue.text}</i>` }));
        const reference = cues.map((cue, i) => ({
          ...cue, start: Math.max(0, cue.start * scale + offset + Math.sin(i) * 0.02 + (i % 29 === 0 ? 7 : 0))
        }));
        const result = estimateSubtitleTiming(file, reference);
        assert.ok(result, JSON.stringify({ title, offset, scale }));
        assert.ok(Math.abs(result.offset - offset) < 0.012);
        assert.ok(Math.abs(result.scale - scale) < 0.00006);
        assert.ok(result.p95 < 0.022);
      }
    }
  }
});

test('auto-sync declines alternate cuts, unrelated dialogue, and sparse reference intervals', () => {
  const file = cueList(100);
  const differentCut = file.map((cue, i) => ({ ...cue, start: cue.start + (i < 50 ? 3 : 26) }));
  const unrelated = file.map(cue => ({ ...cue, text: cue.text.replace('distinct', 'unrelated') }));
  assert.equal(estimateSubtitleTiming(file, differentCut), null);
  assert.equal(estimateSubtitleTiming(file, unrelated), null);
  assert.equal(estimateSubtitleTiming(file, file.slice(0, 15)), null);
  assert.equal(estimateSubtitleTiming(file, [...file.slice(0, 9), ...file.slice(-9)]), null);
});
