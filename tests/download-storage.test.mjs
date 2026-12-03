import assert from 'node:assert/strict';
import test from 'node:test';
import { directMovieURL, videoFileType } from '../js/download-storage.js';

test('direct downloads accept only absolute HTTPS links without embedded credentials', () => {
  assert.equal(directMovieURL('https://media.example/movie.mp4?token=example').pathname, '/movie.mp4');
  for (const link of ['http://host/movie.mp4', '/movie.mp4', 'file:///tmp/movie.mp4',
    'javascript:alert(1)', 'https://user:password@host/movie.mp4']) {
    assert.throws(() => directMovieURL(link), /direct HTTPS video link/);
  }
});

test('direct downloads require a video MIME or file extension and reject HTML and playlists', () => {
  assert.equal(videoFileType('/movie.MP4', 'application/octet-stream'), 'video/mp4');
  assert.equal(videoFileType('/movie', 'video/webm; codecs=vp9'), 'video/webm');
  assert.equal(videoFileType('movie.mkv', ''), 'video/x-matroska');
  assert.equal(videoFileType('movie.mp4', 'text/html'), '');
  assert.equal(videoFileType('movie.m3u8', 'application/vnd.apple.mpegurl'), '');
  assert.equal(videoFileType('unknown.zip', 'application/octet-stream'), '');
});

test('verified movie sources use exact catalog IDs and descending quality', async () => {
  const { getMovieDownloadSources } = await import('../js/movie-download-sources.js');
  for (const id of [10378, 45745, 133701]) {
    const { files } = getMovieDownloadSources(id);
    assert.ok(files.length >= 2);
    assert.deepEqual(files.map(file => file.height), files.map(file => file.height).sort((a,b) => b-a));
    for (const file of files) {
      assert.equal(new URL(file.url).origin, 'https://upload.wikimedia.org');
      assert.ok(file.bytes > 0);
    }
  }
  for (const id of [157336, null, '__proto__']) assert.equal(getMovieDownloadSources(id), null);
});
