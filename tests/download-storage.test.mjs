import assert from 'node:assert/strict';
import test from 'node:test';
import { directMovieURL, videoFileType } from '../js/download-storage.js';
import { getMovieDownloadSources, lookupMovieDownloadSources } from '../js/movie-download-sources.js';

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

test('verified movie sources use exact catalog IDs and descending quality', () => {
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

test('a configured download catalog accepts only matching movies and valid file variants', async t => {
  const base = 'https://catalog.example/movies';
  const video = 'https://media.example/movie';
  const creditURL = 'https://catalog.example/license';
  let entry = { tmdbId: 42, creditURL, files: [
    { height: 480, format: 'WebM', url: video + '.webm', bytes: 1000 },
    { height: 2160, format: 'M3U8', url: video + '.m3u8' },
    { height: 720, format: 'MP4', url: video + '.mp4' },
    { height: 1080, format: 'MP4', url: 'http://media.example/movie.mp4' }
  ] };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.credentials, 'omit');
    if (url.href !== base + '/42.json') return new Response(null, { status: 404 });
    return Response.json(entry);
  });
  const sources = await lookupMovieDownloadSources(base, 42);
  assert.deepEqual(sources.files.map(file => [file.height, file.format, file.bytes]),
    [[720, 'MP4', null], [480, 'WebM', 1000]]);
  entry = { ...entry, tmdbId: 99 };
  assert.equal(await lookupMovieDownloadSources(base, 42), null);
  assert.equal(await lookupMovieDownloadSources(base, 99), null);
});

test('download size takes precedence over resolution and series files require an exact episode match', async t => {
  const { smallestDownload } = await import('../js/movie-download-sources.js');
  assert.deepEqual(smallestDownload([{ height: 240, bytes: 200 }, { height: 480, bytes: 100 }]), { height: 480, bytes: 100 });
  let episode = 2;
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url.pathname, '/catalog/tv/91/season/1/episode/2.json');
    return Response.json({ tmdbId: 91, season: 1, episode,
      creditURL: 'https://catalog.example/license',
      files: [{ height: 720, format: 'WebM', url: 'https://cdn.example/episode.webm' }] });
  });
  assert.equal((await lookupMovieDownloadSources('https://catalog.example/catalog', 91, { season: 1, episode: 2 })).files.length, 1);
  episode = 3;
  assert.equal(await lookupMovieDownloadSources('https://catalog.example/catalog', 91, { season: 1, episode: 2 }), null);
});
