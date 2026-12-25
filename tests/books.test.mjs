import test from 'node:test';
import assert from 'node:assert/strict';
import { createWebServer } from '../web/server.mjs';
import { catalogUrl, publicPdf } from '../web/books.mjs';

const metadata = { identifier: 'austen', mediatype: 'texts', collection: ['americana'] };
const file = { name: 'First edition.pdf', format: 'Text PDF', size: '5' };

test('catalog searches literal title and author terms and paginates', () => {
  const params = catalogUrl('Jane Austen', 2).searchParams;
  assert.match(params.get('q'), /title:\("Jane" AND "Austen"\) OR creator:/);
  assert.equal(params.get('page'), '2');
  assert.equal(catalogUrl('***', 1), null);
  assert.equal(catalogUrl('', -2), null);
});

test('only public PDFs of eligible book editions are selected', () => {
  const item = { metadata, files: [file] };
  assert.equal(publicPdf(item, 'austen'), file);
  for (const fields of [{ 'access-restricted-item': 'true' }, { collection: ['americana', 'inlibrary'] }, { identifier: 'other' }]) {
    assert.equal(publicPdf({ ...item, metadata: { ...metadata, ...fields } }, 'austen'), undefined);
  }
  for (const fields of [{ private: true }, { name: '../file.pdf' }, { format: 'Encrypted PDF' }]) {
    assert.equal(publicPdf({ metadata, files: [{ ...file, ...fields }] }, 'austen'), undefined);
  }
});

test('Render streams PDF attachments and rejects redirects away from the archive', async t => {
  let location = 'https://ia123.archive.org/book.pdf';
  const server = createWebServer({ fetchImpl: async url => {
    if (String(url) === 'https://archive.org/metadata/austen') return Response.json({ metadata, files: [file] });
    if (String(url) === 'https://archive.org/download/austen/First%20edition.pdf') return Response.redirect(location);
    if (String(url) === 'https://ia123.archive.org/book.pdf') return new Response('%PDF-', { headers: { 'Content-Type': 'application/pdf' } });
    throw new Error('Unexpected request');
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port + '/api/books/austen';
  assert.deepEqual(await (await fetch(base)).json(), { size: 5 });
  const response = await fetch(base + '/pdf');
  assert.equal(response.headers.get('content-disposition'), 'attachment; filename="austen.pdf"');
  assert.equal(await response.text(), '%PDF-');
  location = 'https://example.org/elsewhere';
  assert.equal((await fetch(base + '/pdf')).status, 502);
});

test('Kindle mail requires active access and delivers only selected archive PDFs', async t => {
  const env = { SUPABASE_URL: 'https://auth.example.org', SUPABASE_ANON_KEY: 'anon',
    KINDLE_FROM_EMAIL: 'books@example.org', RESEND_API_KEY: 'fake-key' };
  let state = 'active';
  let size = 200;
  const sent = [];
  const server = createWebServer({ env, fetchImpl: async (url, options) => {
    switch (String(url)) {
      case 'https://auth.example.org/auth/v1/user':
        assert.equal(options.headers.authorization, 'Bearer session');
        return Response.json({ id: 'reader' });
      case 'https://auth.example.org/rest/v1/rpc/get_my_access':
        return Response.json({ state });
      case 'https://archive.org/metadata/austen':
        return Response.json({ metadata, files: [{ ...file, size }] });
      case 'https://api.resend.com/emails':
        sent.push(options);
        return Response.json({ id: 'accepted' });
      default: throw new Error('Unexpected request');
    }
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const path = 'http://127.0.0.1:' + server.address().port + '/api/books/austen';
  const detail = await (await fetch(path)).json();
  assert.deepEqual(detail.kindle, { sender: env.KINDLE_FROM_EMAIL, maxBytes: 28000000 });
  const send = async (to = 'reader@kindle.com', authorization = 'Bearer session') =>
    (await fetch(path + '/kindle', { method: 'POST', headers: { 'Content-Type': 'application/json', authorization },
      body: JSON.stringify({ to, path: 'https://example.com/injected.pdf' }) })).status;
  assert.equal(await send(undefined, ''), 401);
  assert.equal(await send('reader@example.com'), 400);
  state = 'suspended';
  assert.equal(await send(), 403);
  state = 'active';
  size = 30000000;
  assert.equal(await send(), 413);
  assert.equal(sent.length, 0);
  size = 200;
  assert.equal(await send(), 202);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].headers.Authorization, 'Bearer fake-key');
  assert.ok(sent[0].headers['Idempotency-Key']);
  const message = JSON.parse(sent[0].body);
  assert.deepEqual(message.to, ['reader@kindle.com']);
  assert.deepEqual(message.attachments, [{ filename: 'austen.pdf', path: 'https://archive.org/download/austen/First%20edition.pdf' }]);
  for (let i = 0; i < 8; i++) assert.equal(await send(), 202);
  assert.equal(await send(), 429);
});

test('catalog switches on failure or empty auto search and retries preferred source on new searches', async t => {
  const calls = [];
  const server = createWebServer({ fetchImpl: async url => {
    calls.push(url.hostname);
    const q = url.searchParams.get('q');
    if (url.hostname === 'openlibrary.org') {
      if (q === 'offline') return new Response('down', { status: 503 });
      return Response.json({ numFound: 1, docs: [{ key: '/works/OL1W', author_name: ['Austen'], title: 'Emma', cover_i: 5 }] });
    }
    if (q.includes('broken')) return new Response('<html>notice</html>');
    if (q.includes('empty')) return Response.json({ response: { numFound: 0, docs: [] } });
    return Response.json({ response: { numFound: 1, docs: [{ identifier: 'emma', title: 'Emma' }] } });
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port + '/api/books?';
  const search = async params => (await fetch(base + params)).json();
  const result = await search('q=broken');
  assert.equal(result.source, 'library');
  assert.equal(result.fallback, 'unavailable');
  assert.equal(result.books[0].work, '/works/OL1W');
  assert.equal((await search('q=emma')).source, 'archive');
  assert.equal((await search('q=empty&source=archive')).total, 0);
  assert.equal((await fetch(base + 'source=invalid')).status, 400);
  assert.deepEqual(calls, ['archive.org', 'openlibrary.org', 'archive.org', 'archive.org']);
  assert.equal((await search('q=empty')).fallback, 'empty');
  assert.equal((await search('q=offline&source=library')).source, 'archive');
});

test('Auto uses public .id metadata after both catalogs fail without forwarding download links', async t => {
  const server = createWebServer({ fetchImpl: async url => {
    if (url.hostname !== 'rary.z-lib.id') return new Response('offline', { status: 503 });
    assert.equal(url.search, '?q=Emma');
    return new Response(`<div class="resItemBox resItemBoxBooks exactMatch">
      <div data-isbn="123456789X"><h3 itemprop="name"><a href="/book/emma-1">Emma &amp; More</a></h3>
      <div class="authors"><a>Jane Austen</a></div><a href="/login">Download</a>
      <a href="/s?page=2&amp;q=Emma">Next</a>`);
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port + '/api/books?q=Emma';
  const data = await (await fetch(url)).json();
  assert.equal(data.source, 'index');
  assert.equal(data.next, true);
  assert.deepEqual(data.books, [{ listing: 'emma-1', title: 'Emma & More', author: 'Jane Austen', isbn: '123456789X' }]);
});
