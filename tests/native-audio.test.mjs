import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function harness(origin = 'https://cinesrc.st') {
  const events = {};
  class HTMLVideoElement { duration = 2400; }
  const window = { top: {}, location: { origin } };
  runInNewContext(readFileSync(new URL('../js/native-audio.js', import.meta.url), 'utf8'), {
    window, HTMLVideoElement, document: {
      addEventListener: (event, handler) => { (events[event] ??= []).push(handler); },
      querySelectorAll: () => []
    }
  });
  const video = new HTMLVideoElement();
  return { video, window, emit: name => events[name].forEach(handler => handler({ target: video })) };
}

test('Platinum selects late English HLS audio once per source and respects a manual switch', () => {
  const { video, window, emit } = harness();
  const hls = window.__cinesrcHls = { media: video, audioTrack: 0, audioTracks: [{ lang: 'es' }] };
  emit('loadedmetadata');
  assert.equal(hls.audioTrack, 0);
  hls.audioTracks.push({ lang: 'en-US' });
  emit('playing');
  assert.equal(hls.audioTrack, 1);
  hls.audioTrack = 0;
  emit('timeupdate');
  assert.equal(hls.audioTrack, 0);
  emit('emptied');
  emit('canplay');
  assert.equal(hls.audioTrack, 1);
});

test('native tracks select English without modifying captions or short clips', () => {
  const { video, emit } = harness();
  video.audioTracks = [{ language: 'es', enabled: true }, { label: 'English Dolby', enabled: false }];
  video.textTracks = [{ mode: 'disabled' }];
  video.duration = 30;
  emit('playing');
  assert.equal(video.audioTracks[0].enabled, true);
  video.duration = 2400;
  emit('playing');
  assert.deepEqual(video.audioTracks.map(t => t.enabled), [false, true]);
  assert.equal(video.textTracks[0].mode, 'disabled');
});

test('native Arsenal starts audible without overriding a later mute', () => {
  const { video, emit } = harness('https://vidlink.pro');
  video.muted = true;
  emit('playing');
  assert.equal(video.muted, false);
  video.muted = true;
  emit('playing');
  assert.equal(video.muted, true);
});
