import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

test('interrupted watch saves retry with the same key only under the original account', async () => {
  const source = readFileSync(new URL('../js/supabase.js', import.meta.url), 'utf8')
    .replace(/^(import |export \{).*$/gm, '').replaceAll('export async', 'async');
  const values = new Map();
  const attempts = [];
  let id = 'a';
  const context = {
    getCurrentAuthUser: () => ({ id }),
    localStorage: { getItem: k => values.get(k), setItem: (k, v) => values.set(k, v) },
    syncRecordSession: async (user, row) => attempts.push([user, row.client_session]) > 1
  };
  runInNewContext(source, context);
  await context.recordWatchSession({ media_type: 'tv', tmdb_id: 71446, season: 1, episode: 3,
    started_at: '2026-12-27T00:00:00Z', duration_seconds: 60 });
  id = 'b';
  await context.retryWatchSessions();
  assert.equal(attempts.length, 1);
  id = 'a';
  await context.retryWatchSessions();
  await context.retryWatchSessions();
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts[0], attempts[1]);
});
