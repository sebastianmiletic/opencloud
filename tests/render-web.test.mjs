import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createWebServer, publicConfig, upstreamFor } from '../web/server.mjs';

test('Render serves build assets and public config without leaking server credentials', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'opencloud-web-'));
  await writeFile(path.join(root, 'index.html'), '<h1>OpenCloud</h1>');
  const formats = ['mp4', 'webm'];
  await Promise.all(formats.map(format => writeFile(path.join(root, `intro.${format}`), 'video fixture')));
  await writeFile(path.join(root, '.env'), 'secret');
  const env = { TMDB_BEARER_TOKEN: 'private-tmdb', OMDB_API_KEY: 'private-omdb', SUPABASE_URL: 'https://example.supabase.co', SUPABASE_ANON_KEY: 'public-anon' };
  let requests = 0;
  const server = createWebServer({ root, env, fetchImpl: async (url, options) => {
    requests++;
    assert.equal(url.hostname, 'api.themoviedb.org');
    assert.equal(options.headers.Authorization, 'Bearer private-tmdb');
    return new Response('{"results":[]}');
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await fetch(base + '/')).status, 200);
    for (const format of formats) {
      for (const [range, expected, contentRange] of [['bytes=0-1', 'vi', 'bytes 0-1/13'], ['bytes=-3', 'ure', 'bytes 10-12/13']]) {
        const media = await fetch(`${base}/intro.${format}`, { headers: { Range: range } });
        assert.equal(media.status, 206);
        assert.equal(media.headers.get('content-type'), `video/${format}`);
        assert.equal(media.headers.get('content-range'), contentRange);
        assert.equal(await media.text(), expected);
      }
    }
    const outOfRange = await fetch(base + '/intro.mp4', { headers: { Range: 'bytes=40-' } });
    assert.equal(outOfRange.status, 416);
    assert.equal(outOfRange.headers.get('content-range'), 'bytes */13');
    const config = await (await fetch(base + '/env.js')).text();
    assert.ok(config.includes('public-anon'));
    assert.ok(!config.includes('private-'));
    const home = await fetch(base + '/');
    assert.equal(home.headers.get('cross-origin-opener-policy'), 'same-origin');
    assert.match(home.headers.get('permissions-policy') || '', /camera=\(\)/);
    assert.match(home.headers.get('content-security-policy-report-only') || '', /frame-ancestors 'self'/);
    assert.equal(home.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.equal((await fetch(base + '/.env')).status, 404);
    assert.equal((await fetch(base + '/package.json')).status, 404);
    assert.equal((await fetch(base + '/api/tmdb/account')).status, 404);
    assert.equal((await fetch(base + '/api/tmdb/movie/550', { method: 'POST' })).status, 405);
    for (let i = 0; i < 2; i++) assert.equal((await fetch(base + '/api/tmdb/movie/550')).status, 200);
    assert.equal(requests, 1);
    assert.equal((await fetch(base + '/healthz')).status, 200);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true });
  }
});

test('sports proxy uses fixed public routes and never caches playback tokens', async () => {
  let requests = 0;
  const server = createWebServer({ fetchImpl: async (url, options) => {
    requests++;
    assert.equal(url.hostname, 'api.cameltv.live');
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.redirect, 'error');
    assert.equal(url.searchParams.has('url'), false);
    return new Response('{"status":200,"data":{"txSecret":"public-token"}}');
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await fetch(base + '/api/sports?resource=account')).status, 404);
    assert.equal((await fetch(base + '/api/sports?resource=schedule&date=20260230')).status, 404);
    for (let i = 0; i < 2; i++) {
      const response = await fetch(base + '/api/sports?resource=token&streamName=sd-test&url=https://evil.test');
      assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store');
    }
    assert.equal(requests, 2);
    for (let i = 0; i < 2; i++) assert.equal((await fetch(base + '/api/sports?resource=schedule&date=20261006')).status, 200);
    assert.equal(requests, 3, 'schedules receive a short cache, tokens do not');
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('catalog proxy has fixed destinations and owns authentication parameters', () => {
  const env = { OMDB_API_KEY: 'server-key' };
  assert.equal(upstreamFor(new URL('https://app/api/tmdb/https://evil.test'), env), null);
  assert.equal(upstreamFor(new URL('https://app/api/tmdb/watch/providers/regions'), env).url.pathname,
    '/3/watch/providers/regions');
  assert.equal(upstreamFor(new URL('https://app/api/tmdb/watch/providers/unknown'), env), null);
  const request = upstreamFor(new URL('https://app/api/omdb?apikey=attacker&callback=alert&t=Film'), env);
  assert.equal(request.url.hostname, 'www.omdbapi.com');
  assert.equal(request.url.searchParams.get('apikey'), 'server-key');
  assert.equal(request.url.searchParams.has('callback'), false);
});

test('standings proxy accepts only known leagues and reuses successful responses', async () => {
  let requests = 0;
  const server = createWebServer({ fetchImpl: async (url, options) => {
    requests++;
    assert.equal(url.href, 'https://site.api.espn.com/apis/v2/sports/soccer/uefa.champions/standings');
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.redirect, 'error');
    return new Response('{"children":[]}');
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/standings`;
  try {
    assert.equal((await fetch(base + '?league=unknown')).status, 404);
    assert.equal((await fetch(base + '?league=eng.1%2F..%2F')).status, 404);
    assert.equal((await fetch(base + '?league=uefa.champions', { method: 'POST' })).status, 405);
    const result = await fetch(base + '?league=uefa.champions&url=https://example.test');
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), { children: [] });
    const cached = await fetch(base + '?league=uefa.champions', { method: 'HEAD' });
    assert.equal(cached.status, 200);
    assert.equal(await cached.text(), '');
    assert.equal(requests, 1);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('sports content proxy serves fixed score and video feeds without forwarding arbitrary parameters', async () => {
  const requests = [];
  const server = createWebServer({ fetchImpl: async (url, { redirect, headers }) => {
    requests.push(url.href);
    assert.equal(redirect, 'error');
    assert.equal(headers.Authorization, undefined);
    return new Response('{}');
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/sports-content`;
  try {
    assert.equal((await fetch(base + '?kind=scores&league=nba&date=20261202&url=https://example.test')).status, 200);
    assert.equal((await fetch(base + '?kind=highlights&league=esp.1&date=20261202')).status, 200);
    assert.equal((await fetch(base + '?kind=highlight-clip&id=50647744')).status, 200);
    assert.equal((await fetch(base + '?kind=highlight-clip&id=50647744%2F')).status, 404);
    assert.equal((await fetch(base + '?kind=scores&league=nba&date=20260230')).status, 404);
    assert.equal((await fetch(base + '?kind=account&league=nba')).status, 404);
    assert.deepEqual(requests, [
      'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=20261202',
      'https://site.api.espn.com/apis/site/v2/sports/soccer/esp.1/news?limit=40',
      'https://content.core.api.espn.com/v1/video/clips/50647744'
    ]);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('the announcement is enabled only on the Render service origin', () => {
  const env = { RENDER_EXTERNAL_URL: 'https://opencloud-web.onrender.com' };
  assert.equal(publicConfig(env, 'test').WHATS_NEW_ORIGIN, undefined);
  assert.equal(publicConfig({ ...env, RENDER: 'true', IS_PULL_REQUEST: 'true' }, 'test').WHATS_NEW_ORIGIN, undefined);
  assert.equal(publicConfig({ ...env, RENDER: 'true' }, 'test').WHATS_NEW_ORIGIN, env.RENDER_EXTERNAL_URL);
});
