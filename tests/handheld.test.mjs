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

test('handheld pairing protects account data and is redeemed once for the exact device', async () => {
  const { createHandheldAccount } = await import('../web/handheld-account.mjs');
  const env = { SUPABASE_URL: 'https://auth.example.test', SUPABASE_ANON_KEY: 'public-test-key' };
  let now = 3000;
  const records = {
    collections: [{ tmdb_id: 15, media_type: 'movie', title: 'Saved film' }],
    watch_progress: [{ tmdb_id: 42, media_type: 'tv', season: 1, episode: 2,
      episode_progress: { s1e2: { playbackSeconds: 2400, durationSeconds: 2400, completed: true,
        updated_at: '2026-12-08T10:00:00Z' } } }]
  };
  const account = createHandheldAccount({ env, now: () => now,
    request: async path => {
      assert.equal(path, '/api/tmdb/tv/42');
      return { name: 'Example series', seasons: [{ season_number: 1, episode_count: 4 }] };
    },
    makeClient: () => ({
      auth: { refreshSession: async ({ refresh_token }) => {
        assert.match(refresh_token, /^testrefresh/);
        return { data: { session: { refresh_token: 'testrefresh-rotated' }, user: { id: 'user-a', email: 'user@example.test' } } };
      } },
      rpc: async name => { assert.equal(name, 'get_my_access'); return { data: { state: 'active' } }; },
      from: table => {
        const query = {
          select: () => query, order: () => query,
          eq(key, value) { assert.equal(key, 'user_id'); assert.equal(value, 'user-a'); return query; },
          range: () => Promise.resolve({ data: records[table] }),
          limit: () => Promise.resolve({ data: records[table] })
        };
        return query;
      }
    })
  });
  const send = data => account(new URLSearchParams(data));
  const [, code, key] = (await send({ action: 'start' })).trim().split('\t');
  assert.match(code, /^[A-F0-9]{8}$/);
  assert.equal(await send({ action: 'check', code, key: 'wrong' }), 'expired\n');
  assert.equal(await send({ action: 'check', code, key }), 'pending\n');
  assert.equal(await send({ action: 'link', code, refresh: 'testrefresh-initial' }), 'ok\n');
  assert.equal(await send({ action: 'check', code, key }), 'linked\tuser@example.test\ttestrefresh-rotated\n');
  assert.equal(await send({ action: 'check', code, key }), 'expired\n');
  const library = await send({ action: 'library', refresh: 'testrefresh-rotated' });
  assert.match(library, /resume\t42\tExample series\tS1 E3\t\t\ttv\/1\/3\/0/);
  assert.match(library, /saved\t15\tSaved film/);
  const [, otherCode, otherKey] = (await send({ action: 'start' })).trim().split('\t');
  now += 301000;
  assert.equal(await send({ action: 'check', code: otherCode, key: otherKey }), 'expired\n');
});

test('handheld streaming catalog prefers SD and returns distinct fallbacks for the exact episode', async () => {
  const requested = [];
  const get = createHandheld({
    env: { HANDHELD_VIDEO_CATALOG_URL: 'https://catalog.example.test/media/' },
    fetchImpl: async (url, options) => {
      requested.push(url.href);
      assert.equal(options.redirect, 'error');
      return Response.json({ type: 'tv', tmdbId: 42, season: 2, episode: 3, sources: [
        { height: 480, url: 'https://video.example.test/admissible.mp4' },
        { height: 360, url: 'https://video.example.test/preferred.m3u8' },
        { height: 360, url: 'https://video.example.test/preferred.m3u8' },
        { height: 720, url: 'https://video.example.test/oversized.mp4' },
        { height: 360, url: 'https://video.example.test/embed.html' },
        { height: 360, url: 'http://video.example.test/insecure.mp4' }
      ] });
    }
  });
  const action = new URLSearchParams({ action: 'play', type: 'tv', id: '42', season: '2', episode: '3' });
  assert.equal(await get(action), 'https://video.example.test/preferred.m3u8\tvod\nhttps://video.example.test/admissible.mp4\tvod\n');
  action.set('episode', '4');
  assert.equal(await get(action), 'status\tno-title-feed\n');
  assert.deepEqual(requested, [
    'https://catalog.example.test/media/tv/42/season/2/episode/3.json',
    'https://catalog.example.test/media/tv/42/season/2/episode/4.json'
  ]);
});

test('handheld distinguishes an unconfigured video catalog from an unlisted title', async () => {
  const get = createHandheld({ request: async () => ({}) });
  const movie = new URLSearchParams({ action: 'play', type: 'movie', id: '603' });
  const episode = new URLSearchParams({ action: 'play', type: 'tv', id: '1399', season: '1', episode: '1' });
  assert.equal(await get(movie), 'status\tcatalog-not-configured\n');
  assert.equal(await get(episode), 'status\tcatalog-not-configured\n');
});
