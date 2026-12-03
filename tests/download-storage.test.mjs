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
