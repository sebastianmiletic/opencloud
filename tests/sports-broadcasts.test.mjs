import test from 'node:test';
import assert from 'node:assert/strict';
import { createSportsBroadcasts } from '../web/sports-broadcasts.mjs';
import { createWebServer } from '../web/server.mjs';

const env = {
  SPORTS_BROADCAST_CATALOG_URL: 'https://catalog.example.com/broadcasts.json',
  SPORTS_BROADCAST_MEDIA_ORIGINS: 'https://media.example.com'
};
const url = 'https://media.example.com/nba/index.m3u8?key=fixture';
const epoch = Date.parse('2027-01-15T03:00:00Z');
const entry = (league, eventId, sources = [{ url, label: ' Main ' }]) => ({
  league, eventId, expiresAt: new Date(epoch + 75_000).toISOString(), sources
});
const query = (league, event) => new URLSearchParams(event ? { league, event } : { league });

test('the catalog matches exact leagues and event IDs and accepts only configured HLS origins', async () => {
  let requests = 0;
  const catalog = createSportsBroadcasts(env, async (location, options) => {
    requests++;
    assert.equal(location.href, env.SPORTS_BROADCAST_CATALOG_URL);
    assert.equal(options.redirect, 'error');
    return Response.json({ broadcasts: [
      entry('nba', '123'), entry('nfl', '123', [{ url: 'https://other.example.com/index.m3u8' }]),
      entry('nhl', '123', [{ url: 'https://media.example.com/player' }]),
      entry('mlb', '456'), entry('wnba', '4567'), entry('wnba', '1', [{ url: 'http://media.example.com/index.m3u8' }])
    ] });
  }, () => epoch);
  const availability = await Promise.all(['nba', 'nfl', 'nhl', 'mlb', 'wnba'].map(league => catalog.lookup(query(league))));
  assert.deepEqual(availability.map(result => result.events), [['123'], [], [], ['456'], ['4567']]);
  assert.deepEqual(await catalog.lookup(query('nba', '123')), { sources: [{ kind: 'broadcast', url, label: 'Main' }] });
  assert.deepEqual(await catalog.lookup(query('nba', '12')), { sources: [] });
  assert.equal(await catalog.lookup(query('nba', 'https://example.com')), null);
  assert.equal(await catalog.lookup(query('eng.1')), null);
  assert.equal(requests, 1);
});

test('catalog outages cannot extend the expiry of a game feed', async () => {
  let now = epoch;
  const catalog = createSportsBroadcasts(env, async () => {
    if (now > epoch) throw new Error('Fixture outage');
    return Response.json({ broadcasts: [entry('nfl', '20')] });
  }, () => now);
  assert.deepEqual(await catalog.lookup(query('nfl')), { events: ['20'] });
  now += 31_000;
  assert.deepEqual(await catalog.lookup(query('nfl')), { events: ['20'] });
  now += 45_000;
  assert.deepEqual(await catalog.lookup(query('nfl', '20')), { sources: [] });
  assert.deepEqual(await catalog.lookup(query('nfl')), { events: [] });
});

test('the unconfigured server leaves sports listings available and makes no catalog calls', async t => {
  let requests = 0;
  const server = createWebServer({ env: {}, fetchImpl: async () => { requests++; } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const [config, broadcasts] = await Promise.all([
    fetch(base + '/env.js'), fetch(base + '/api/sports-broadcasts?league=mlb')
  ]);
  assert.match(await config.text(), /"SPORTS_BROADCASTS_ENABLED":false/);
  assert.deepEqual(await broadcasts.json(), { events: [] });
  assert.equal(broadcasts.headers.get('cache-control'), 'no-store');
  assert.equal(requests, 0);
});
