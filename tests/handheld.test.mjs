import assert from 'node:assert/strict';
import test from 'node:test';
import { createHandheld } from '../web/handheld.mjs';

test('handheld search preserves TV and movie identities and removes record delimiters', async () => {
  const get = createHandheld({
    request: async path => {
      assert.equal(path, '/api/tmdb/search/multi?query=Star+Wars');
      return { results: [
        { id: 123, name: 'Star\tWars\nSeries', media_type: 'tv', poster_path: '/poster.jpg' },
        { id: 789, title: 'Star Wars', media_type: 'movie', backdrop_path: '//untrusted.test/a.jpg' },
        { id: 456, name: 'Actor', media_type: 'person' }
      ] };
    }
  });
  const rows = (await get(new URLSearchParams({ action: 'search', q: 'Star Wars' }))).trim().split('\n');
  assert.equal(rows.length, 2);
  assert.match(rows[0], /^tv\t123\tStar Wars Series\t\thttps:\/\/image\.tmdb\.org/);
  assert.match(rows[1], /^movie\t789\tStar Wars\t\t\t\t0\.0$/);
});

test('handheld playback requires exact episode coordinates and selects a 480p-or-smaller source', async () => {
  const get = createHandheld({
    env: { MOVIE_DOWNLOAD_CATALOG_URL: 'https://catalog.example.test' },
    fetchImpl: async url => {
      assert.equal(url.href, 'https://catalog.example.test/tv/42/season/2/episode/3.json');
      return Response.json({ tmdbId: 42, season: 2, episode: 3, creditURL: 'https://catalog.example.test/license', files: [
        { height: 1080, format: 'mp4', url: 'https://video.example.test/hd.mp4' },
        { height: 480, format: 'mp4', url: 'https://video.example.test/sd.mp4' }
      ] });
    }
  });
  const episode = { action: 'play', type: 'tv', id: '42', season: '2' };
  assert.equal(await get(new URLSearchParams(episode)), null);
  assert.equal(await get(new URLSearchParams({ ...episode, episode: '3' })), 'https://video.example.test/sd.mp4\tvod\n');
});
