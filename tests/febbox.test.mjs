import test from 'node:test';
import assert from 'node:assert/strict';
import { createWebServer } from '../web/server.mjs';

const credentials = 'Basic ' + Buffer.from('reader:example').toString('base64');
async function fixture(t, handler, active = true) {
  const env = { SUPABASE_URL: 'https://account.example', SUPABASE_ANON_KEY: 'public' };
  const server = createWebServer({ env, fetchImpl: async (url, options) => {
    if (url.hostname === 'account.example') {
      assert.equal(url.pathname, '/rest/v1/rpc/get_my_access');
      assert.equal(options.headers.authorization, 'Bearer example');
      assert.equal(options.headers['X-FebBox-Dav'], undefined);
      return Response.json({ state: active ? 'active' : 'disabled' });
    }
    return handler(url, options);
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  return (op, path, headers = {}, method = 'POST') => fetch(origin + '/api/febbox/' + op, {
    method, headers: { Authorization: 'Bearer example', 'X-FebBox-Dav': credentials,
      'X-FebBox-Path': encodeURIComponent(path), ...headers }
  });
}

test('FebBox lists only one directory level and never caches private listings', async t => {
  const request = await fixture(t, (url, opts) => {
    assert.equal(url.href, 'https://webdav.febbox.com/My%20shows/');
    assert.equal(opts.method, 'PROPFIND');
    assert.deepEqual(opts.headers, { Authorization: credentials, Depth: '1', 'Accept-Encoding': 'identity' });
    return new Response('<multistatus/>', { status: 207 });
  });
  const response = await request('list', '/My shows/');
  assert.equal(response.status, 200);
  assert.equal(await response.text(), '<multistatus/>');
  assert.match(response.headers.get('cache-control'), /no-store/);
});

test('FebBox sends ranges to the video host without forwarding credentials on CDN redirects', async t => {
  const request = await fixture(t, (url, opts) => {
    assert.equal(opts.headers.Range, 'bytes=2-4');
    if (url.hostname === 'webdav.febbox.com') {
      assert.equal(opts.headers.Authorization, credentials);
      return Response.redirect('https://cdn.febbox.com/file');
    }
    assert.equal(url.hostname, 'cdn.febbox.com');
    assert.equal(opts.headers.Authorization, undefined);
    return new Response('abc', { status: 206, headers: { 'Content-Range': 'bytes 2-4/10' } });
  });
  const response = await request('stream', '/movie.mp4', { Range: 'bytes=2-4' });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-range'), 'bytes 2-4/10');
  assert.equal(response.headers.get('content-type'), 'video/mp4');
  assert.equal(await response.text(), 'abc');
});

test('FebBox rejects invalid paths, wrong methods, unknown destinations and non-video files', async t => {
  let calls = 0;
  const request = await fixture(t, () => { calls++; return Response.redirect('https://other.example/file'); });
  assert.equal((await request('list', '/', { Authorization: '' })).status, 401);
  assert.equal((await request('list', '/', {}, 'DELETE')).status, 405);
  assert.equal((await request('stream', '/movie.txt')).status, 415);
  assert.equal((await request('list', '/../')).status, 400);
  assert.equal((await request('stream', '//elsewhere.example/x.mp4')).status, 400);
  assert.equal((await request('stream', '/movie.mp4', { Range: 'bytes=1-2,3-4' })).status, 400);
  assert.equal(calls, 0);
  assert.equal((await request('stream', '/movie.mp4')).status, 502);
  assert.equal(calls, 1);
});

test('FebBox requires an active OpenCloud account before contacting WebDAV', async t => {
  let calls = 0;
  const request = await fixture(t, () => { calls++; }, false);
  assert.equal((await request('list', '/')).status, 403);
  assert.equal(calls, 0);
});
