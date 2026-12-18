import test from 'node:test';
import assert from 'node:assert/strict';
import { createWebServer } from '../web/server.mjs';

test('caption fallback pins the upstream, rejects HTML, oversized files and invalid paths', async t => {
  let calls = 0;
  const server = createWebServer({ fetchImpl: async (url, options) => {
    calls++;
    assert.equal(url, 'https://subs5.strem.io/en/download/subencoding-stremio-utf8/src-api/file/123');
    assert.equal(options.redirect, 'error');
    if (calls === 2) return new Response('error', { headers: { 'content-type': 'text/html' } });
    if (calls === 3) return new Response(new Uint8Array(2097153));
    return new Response('WEBVTT');
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api/captions/en/`;
  assert.equal(await (await fetch(base+'123')).text(), 'WEBVTT');
  for (const status of [502,413]) assert.equal((await fetch(base+'123')).status,status);
  for (const path of ['abc','123?url=other','123/other']) assert.equal((await fetch(base+path)).status,404);
  assert.equal(calls,3);
});
