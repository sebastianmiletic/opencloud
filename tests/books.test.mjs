import { gzipSync } from 'node:zlib';
import { groupBooks } from '../js/book-works.js';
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

test('editions merge across pages while different authors keep separate works', () => {
  const first = groupBooks([
    { title: 'Emma', author: 'Jane Austen', work: '/works/OL1W' },
    { title: 'EMMA : a novel', author: 'Austen, Jane, 1775-1817', id: 'first' },
    { title: 'Emma', author: 'Kaoru Mori' }
  ]);
  const merged = groupBooks([...first, { title: 'Emma', author: 'Jane Austen', id: 'other' },
    { title: 'Emma', author: 'Jane Austen', id: 'first' }]);
  assert.equal(merged.length, 2);
  assert.deepEqual(merged[0].pdfs, ['first', 'other']);
  assert.equal(merged[1].author, 'Kaoru Mori');
});

test('combined search keeps one work, formats and catalog links across seven responses', async t => {
  const calls = [];
  const server = createWebServer({ fetchImpl: async url => {
    calls.push(url.hostname);
    switch (url.hostname) {
      case 'standardebooks.org':
        return new Response('<li typeof="schema:Book" about="/ebooks/jane-austen/emma"><span property="schema:name">Emma</span><span property="schema:name">Jane Austen</span></li>');
      case 'openlibrary.org':
        return Response.json({ numFound: 1, docs: [{ key: '/works/OL1W', author_name: ['Jane Austen'], title: 'Emma', cover_i: 5 }] });
      case 'archive.org':
        return Response.json({ response: { numFound: 1, docs: [{ identifier: 'emma', title: 'Emma', creator: 'Austen, Jane' }] } });
      case 'itunes.apple.com':
        return Response.json({ results: [{ trackId: 7, trackName: 'Emma', artistName: 'Jane Austen' }] });
      case 'www.gutenberg.org':
        return new Response(gzipSync('Text#,Type,Title,Authors,Subjects,Bookshelves\n158,Text,Emma,"Austen, Jane",Romance,Classics\n'));
      case 'api.crossref.org':
        return Response.json({ message: { items: [{ DOI: '10.1234/abc', title: ['Emma'] }] } });
      case 'rary.z-lib.id':
        return new Response(`<div class="resItemBox resItemBoxBooks exactMatch">
          <div data-isbn="123456789X"><h3 itemprop="name"><a href="/book/emma-1">Emma</a></h3>
          <div class="authors"><a>Jane Austen</a></div><a href="/login">Download</a>`);
    }
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port + '/api/books?q=Emma';
  const data = await (await fetch(url)).json();
  assert.equal(new Set(calls).size, 7);
  assert.equal(data.partial, false);
  assert.equal(data.books.length, 1);
  const b = data.books[0];
  assert.equal(b.standard, "jane-austen/emma");
  assert.deepEqual([b.id, b.work, b.epub, b.apple, b.doi, b.listing], ['emma','/works/OL1W',158,7,'10.1234/abc','emma-1']);
  assert.equal((await fetch(url + '&source=invalid')).status, 400);
  assert.equal((await fetch(url + '&age=unknown')).status, 400);
  assert.equal((await fetch(url + '&year=19')).status, 400);
});

test('an offline catalog does not suppress available results, age and genre require metadata', async t => {
  const server = createWebServer({ fetchImpl: async url => {
    if (url.hostname !== 'itunes.apple.com') return new Response('offline', { status: 503 });
    return Response.json({ results: [
      { trackId: 10, trackName: 'Test', artistName: 'First Author', genres: ['Young Adult Fiction', 'Fantasy'] },
      { trackId: 11, trackName: 'Other', artistName: 'First Author', genres: ['Fantasy'] },
      { trackId: 12, trackName: 'Third', artistName: 'Someone Else', genres: ['Young Adult Fiction', 'Fantasy'] }
    ] });
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port + '/api/books?field=author&q=First&genre=fantasy';
  const data = await (await fetch(base + '&age=teen')).json();
  assert.equal(data.partial, true);
  assert.deepEqual(data.books.map(b => b.apple), [10]);
  assert.equal((await (await fetch(base + '&age=adult')).json()).books.length, 0);
});

test('public language collections support PDF and EPUB without opening restricted copies', async t => {
  const id = 'spanish-book';
  const entry = { ...metadata, identifier: id, collection: ['booksbylanguage_spanish', 'booksbylanguage'] };
  const epub = { format: 'EPUB', name: 'Edition.epub', size: '4' };
  const files = [{ ...file, format: 'PDF' }, epub];
  assert.equal(publicPdf({ metadata: entry, files }, id), files[0]);
  const server = createWebServer({ fetchImpl: async url => {
    if (String(url) === 'https://archive.org/metadata/' + id) return Response.json({ metadata: entry, files });
    if (String(url) === 'https://archive.org/download/spanish-book/Edition.epub') {
      return new Response('PK03', { headers: { 'Content-Type': 'application/epub+zip' } });
    }
    throw new Error('Unexpected URL');
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port + '/api/books/' + id;
  assert.deepEqual(await (await fetch(base)).json(), { size: 5, epubSize: 4 });
  const download = await fetch(base + '/epub');
  assert.equal(download.headers.get('content-disposition'), 'attachment; filename="spanish-book.epub"');
  assert.equal(download.headers.get('content-type'), 'application/epub+zip');
  assert.equal(await download.text(), 'PK03');
  files.shift();
  assert.deepEqual(await (await fetch(base)).json(), { epubSize: 4 });
  assert.equal((await fetch(base + '/pdf')).status, 404);
  epub.private = true;
  assert.equal((await fetch(base + '/epub')).status, 404);
  epub.private = false;
  entry['access-restricted-item'] = 'true';
  assert.equal((await fetch(base + '/epub')).status, 404);
});

test('edition lookup only keeps matching titles and authors outside the first search page', async t => {
  const server = createWebServer({ fetchImpl: async url => {
    assert.equal(url.hostname, 'archive.org');
    assert.match(url.searchParams.get('q'), /creator:\("fernando" AND "aramburu"\)/);
    return Response.json({ response: { docs: [
      { identifier: 'same', title: 'Patria: A Novel', creator: 'Aramburu, Fernando' },
      { identifier: 'different', title: 'Patria', creator: 'Another Author' },
      { identifier: 'adaptation', title: 'Patria (novela gráfica)', creator: 'Fernando Aramburu' }
    ] } });
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port + '/api/books/editions?title=Patria&author=Fernando+Aramburu';
  assert.deepEqual(await (await fetch(base)).json(), { ids: ['same'] });
});

test('archive format metadata survives grouping and does not advertise PDF for EPUB-only titles', () => {
  const record = { id: 'only', title: 'Only', author: 'A', archiveEpub: 'only', pdfs: [] };
  const [book] = groupBooks([{ work: '/works/OL1W', title: 'Only', author: 'A' }, record]);
  assert.deepEqual(book.pdfs, []);
  assert.equal(book.archiveEpub, 'only');
  assert.match(catalogUrl('Patria Fernando Aramburu', 1).searchParams.get('q'), /title:"Patria".*creator:"Aramburu"/);
});

test('built-in reader serves Gutenberg EPUBs on the app origin and rejects missing or non-book data', async t => {
  const requests = [];
  const server = createWebServer({ fetchImpl: async (url, options) => {
    requests.push([url, options.redirect]);
    if (url.endsWith('/pg1342-images-3.epub')) return new Response('PK03', { headers: { 'Content-Type': 'application/epub+zip' } });
    return new Response('<html>Unavailable</html>', { headers: { 'Content-Type': 'text/html' } });
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port + '/api/books/gutenberg/';
  const epub = await fetch(base + '1342/epub');
  assert.equal(epub.headers.get('content-type'), 'application/epub+zip');
  assert.equal(await epub.text(), 'PK03');
  assert.deepEqual(requests, [['https://www.gutenberg.org/cache/epub/1342/pg1342-images-3.epub', 'error']]);
  assert.equal((await fetch(base + '99999/epub')).status, 404);
  assert.equal((await fetch(base + 'invalid/epub')).status, 404);
  assert.equal(requests.length, 4);
});

test('Open Library supplies public edition candidates and Gutenberg IDs independently of other catalogs', async t => {
  const server = createWebServer({ fetchImpl: async url => {
    if (url.hostname !== 'openlibrary.org') return new Response(null, { status: 503 });
    return Response.json({ numFound: 2, docs: [
      { key: '/works/OL1W', title: 'Emma', id_project_gutenberg: ['158'],
        editions: { docs: [{ title: 'Emma', ebook_access: 'public', ia: ['first', '../invalid'] }] } },
      { key: '/works/OL2W', title: 'Other', editions: { docs: [{ title: 'Other', ebook_access: 'borrowable', ia: ['locked'] }] } }
    ] });
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const { books } = await (await fetch('http://127.0.0.1:' + server.address().port + '/api/books')).json();
  assert.equal(books[0].epub, 158);
  assert.deepEqual(books[0].alternates, ['first']);
  assert.deepEqual(books[1].alternates, []);
  const [merged] = groupBooks([...books, { title: 'Emma', archiveEpub: 'second' }, { title: 'Emma', archiveEpub: 'third' }]);
  assert.deepEqual(merged.alternates, ['first', 'second', 'third']);
});

test('English Homeland keeps borrowing separate from Patria and handles the author typo', async t => {
  const server = createWebServer({ fetchImpl: async url => {
    if (url.hostname !== 'archive.org') return new Response(null, { status: 503 });
    return Response.json({ response: { numFound: 1, docs: [
      { identifier: 'patria', title: 'Patria', creator: 'Fernando Aramburu', format: ['PDF'] }
    ] } });
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port + '/api/books?q=homeland+by+fernando+aramuru';
  const { books } = await (await fetch(url)).json();
  assert.equal(books[0].title, 'Homeland');
  assert.deepEqual(books[0].overdrive, [4537879, 4295566]);
  assert.deepEqual(books[0].pdfs, []);
  assert.equal(books[1].title, 'Patria');
});

test('missing Gutenberg EPUB3 falls back to an older EPUB', async t => {
  const server = createWebServer({ fetchImpl: async url => url.endsWith('/pg158-images.epub')
    ? new Response('PK03', { headers: { 'Content-Type': 'application/epub+zip' } })
    : new Response(null, { status: 404 }) });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/books/gutenberg/158/epub');
  assert.equal(await response.text(), 'PK03');
});

test('Standard Ebooks supports download-only search and follows only same-file download instructions', async t => {
  let malicious = false;
  const server = createWebServer({ fetchImpl: async url => {
    if (url.hostname !== 'standardebooks.org') return new Response(null, { status: 503 });
    if (url.pathname === '/ebooks') return new Response(
      '<li typeof="schema:Book" about="/ebooks/jane-austen/emma"><span property="schema:name">Emma</span><span property="schema:name">Jane Austen</span></li>');
    assert.equal(url.pathname, '/ebooks/jane-austen/emma/downloads/jane-austen_emma.epub');
    if (url.searchParams.get('download-token') === 'abc') {
      return new Response('PK03', { headers: { 'content-type': 'application/epub+zip' } });
    }
    const path = (malicious ? 'https://example.org' : '') + url.pathname;
    return new Response('<meta http-equiv="refresh" content="0; url=' + path + '?download-token=abc"/>',
      { headers: { 'content-type': 'application/xhtml+xml' } });
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port + '/api/books';
  const data = await (await fetch(base + '?format=download&q=Emma')).json();
  assert.equal(data.books[0].standard, 'jane-austen/emma');
  const path = base + '/standard/jane-austen/emma/epub';
  assert.equal(await (await fetch(path)).text(), 'PK03');
  malicious = true;
  assert.equal((await fetch(path)).status, 404);
  assert.equal((await fetch(base + '/standard/invalid/epub')).status, 404);
});

test('open access links require matching DOI, secure links and optional server-side credentials', async () => {
  const { openAccess } = await import('../web/open-access.mjs');
  const doi = '10.1234/abc';
  const address = 'https://publisher.example/book.pdf';
  const seen = [];
  const fetchImpl = async (url, { headers }) => {
    seen.push(url.hostname);
    if (url.hostname === 'doaj.org') return Response.json({ results: [{ bibjson: {
      identifier: [{ type: 'doi', id: doi }], link: [{ type: 'fulltext', url: 'javascript:alert(1)' }]
    } }] });
    if (url.hostname === 'api.core.ac.uk') {
      assert.equal(headers.Authorization, 'Bearer test');
      return Response.json({ results: [{ doi: '10.1234/other', downloadUrl: 'https://other.example/' },
        { doi: doi.toUpperCase(), downloadUrl: address }] });
    }
    return Response.json({ doi, is_oa: true, best_oa_location: { url_for_pdf: address } });
  };
  const env = { CORE_API_KEY: 'test', UNPAYWALL_EMAIL: 'test@example.org' };
  assert.deepEqual(await openAccess(doi, env, fetchImpl), [address]);
  assert.deepEqual(await openAccess('bad', env, fetchImpl), []);
  assert.deepEqual(seen, ['doaj.org', 'api.core.ac.uk', 'api.unpaywall.org']);
});

test('catalog filters game scans and ranks the actual title above partial downloadable matches', async t => {
  const server = createWebServer({ fetchImpl: async url => {
    if (url.hostname === 'archive.org') return Response.json({ response: { numFound: 5, docs: [
      { title: 'Dune (PS2)', identifier: 'scan' },
      { title: 'Dune', collection: ['strategyguides'], identifier: 'guide' },
      { title: 'Dune', mediatype: 'software', identifier: 'rom' },
      { title: 'Dune Game Manual', identifier: 'manual' },
      { title: 'Dune Companion', identifier: 'companion', format: ['PDF', 'EPUB'] }
    ] } });
    if (url.hostname === 'openlibrary.org') return Response.json({ numFound: 1, docs: [
      { key: '/works/OL3W', title: 'Dune', author_name: ['Frank Herbert'], edition_count: 250 }
    ] });
    return new Response(null, { status: 503 });
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/books?q=Dune');
  const { books } = await response.json();
  assert.deepEqual(books.map(b => b.title), ['Dune', 'Dune Companion']);
  assert.deepEqual(books[0].pdfs, []);
  assert.equal(publicPdf({ metadata: { ...metadata, collection: ['strategyguides'] }, files: [file] }, 'austen'), undefined);
});

test('ranking after merging pages prioritizes multiword title plus author and exact titles', async () => {
  const { rankBooks } = await import('../js/book-works.js');
  const distant = { title: 'The History of Pride and Prejudice', author: 'Other', pdfs: ['abc'] };
  const exact = { title: 'Pride and Prejudice: A Novel', author: 'Austen, Jane' };
  const related = { title: 'Pride and Prejudice Companion', author: 'Other', epub: 123 };
  for (const query of ['Pride and Prejudice', 'Pride & Prejudice by Jane Austen', 'Jane Austen']) {
    assert.equal(rankBooks([distant, related, exact], query)[0], exact);
  }
});

test('a failed public file falls back to another file of the same format and skips private files', async t => {
  const server = createWebServer({ fetchImpl: async url => {
    if (String(url).includes('/metadata/')) return Response.json({ metadata, files: [
      file, { ...file, name: 'Private.pdf', private: true }, { ...file, name: 'Other.pdf', size: '7' }
    ] });
    if (String(url).endsWith('/Other.pdf')) return new Response('%PDF-ab', { headers: { 'content-type': 'application/pdf' } });
    return new Response(null, { status: 404 });
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/books/austen/pdf');
  assert.equal(response.headers.get('content-length'), '7');
  assert.equal(await response.text(), '%PDF-ab');
});

test('numbered console search does not match longer numbers or unrelated contributors', async t => {
  const server = createWebServer({ fetchImpl: async url => {
    if (url.hostname !== 'archive.org') return new Response(null, { status: 503 });
    return Response.json({ response: { numFound: 3, docs: [
      { identifier: 'archive', title: 'Harry Potter Games: Auxiliary and Historical Reference' },
      { identifier: 'solar', title: 'PS20 Solar Power Tower' },
      { identifier: 'game', title: 'Final Fantasy X (PS2)' },
      { identifier: 'travel', title: 'Travels', creator: ['Other Writer', 'Harry Brown', 'Jane Potter'] }
    ] } });
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  for (const q of ['PS2', 'Harry+Potter']) {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/books?q=' + q);
    assert.deepEqual((await response.json()).books, []);
  }
});

test('reader counts and series membership survive pagination and favor novels over lookalikes', async () => {
  const { rankBooks, searchText } = await import('../js/book-works.js');
  const { markSeries, seriesBooks, sameVolume, trilogyPdf } = await import('../web/series.mjs');
  const books = [{ title: 'The Chronicles of Narnia', author: 'C. S. Lewis', readers: 900 },
    { title: 'Prince Caspian', author: 'C. S. Lewis', readers: 800 },
    { title: 'Narnia Workbook', author: 'Other', readers: 0, id: 'guide' }];
  markSeries(books, 'Chronicles of Narnia');
  assert.equal(books[1].related, true);
  assert.equal(rankBooks(groupBooks(books.reverse()), 'Chronicles of Narnia')[1].title, 'Prince Caspian');
  const lotr = seriesBooks(searchText('lordmof the rings'), 'all');
  assert.equal(lotr[0].title, 'The Lord of the Rings');
  assert.ok(trilogyPdf(lotr[2]));
  assert.equal(trilogyPdf({ ...lotr[2], author: 'Other' }), undefined);
  assert.equal(seriesBooks('Sarah J Maas', 'author')[0].title, 'A Court of Thorns and Roses');
  assert.ok(sameVolume({ title: 'Throne of Glass', author: 'Sarah J. Maas' }, { title: 'Throne of Glass — Sarah J Maas' }));
  assert.equal(sameVolume(lotr[0], { title: 'Lord of the Rings Game' }), false);
  assert.equal(sameVolume(lotr[0], { title: 'The Lord of the Rings' }), false);
  assert.equal(sameVolume(lotr[0], { title: 'The Lord of the Rings', author: 'Tolkien' }), true);
  const hobbit = rankBooks([{ title: 'Hobbit', author: 'Other', pdfs: ['x'] },
    { title: 'The Hobbit', author: 'Tolkien', readers: 5000 }], 'hobbit');
  assert.equal(hobbit[0].author, 'Tolkien');
});

test('series search checks missing volume titles in one request and keeps only matching editions', async t => {
  let batches = 0;
  const server = createWebServer({ fetchImpl: async url => {
    if (url.hostname !== 'archive.org') return new Response(null, { status: 503 });
    if (url.searchParams.get('rows') === '80') {
      batches++;
      assert.match(url.searchParams.get('q'), /lightning thief/);
      return Response.json({ response: { numFound: 2, docs: [
        { identifier: 'novel', title: '01 The Lightning Thief', creator: 'Riordan, Rick', format: ['PDF'] },
        { identifier: 'fan', title: 'The Lightning Thief', creator: 'Fan Writer', format: ['EPUB'] }
      ] } });
    }
    return Response.json({ response: { numFound: 0, docs: [] } });
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port + '/api/books?q=Percy+Jackson&format=download';
  const data = await (await fetch(url)).json();
  assert.equal(batches, 1);
  assert.equal(data.books.length, 1);
  assert.deepEqual(data.books[0].pdfs, ['novel']);
  assert.equal(data.books[0].archiveEpub, undefined);
});

test('future Standard Ebooks listings never displace an available Archive EPUB', async () => {
  const { standardResults } = await import('../web/book-index.mjs');
  const future = '<li typeof="schema:Book" about="/ebooks/j-r-r-tolkien/the-hobbit" class="ribbon not-pd">' +
    '<span property="schema:name">The Hobbit</span><span property="schema:name">J. R. R. Tolkien</span></li>';
  assert.deepEqual(standardResults('<title>Browse Standard Ebooks</title>' + future).books, []);
  const [book] = groupBooks([{ title: 'The Hobbit', archiveEpub: 'available' }, ...standardResults(
    '<title>Browse Standard Ebooks</title>' + future).books]);
  assert.equal(book.standard, undefined);
  assert.equal(book.archiveEpub, 'available');
});

test('catalog metadata drives a single card while Archive scan names stay out of the shelf', async t => {
  const server = createWebServer({ fetchImpl: async url => {
    if (url.hostname === 'openlibrary.org') return Response.json({ numFound: 4, docs: [
      { key: '/works/OL7W', title: 'Emma', author_name: ['Jane Austen'], first_publish_year: 1815, edition_count: 300,
        editions: { docs: [{ title: 'Emma', cover_i: 901, isbn: ['9780141439587'] }] } },
      ...[1, 2, 3].map(n => ({ key: '/works/OL' + n + 'W', title: 'Emma ' + n, author_name: ['Other Author'] }))
    ] });
    if (url.hostname === 'archive.org') return Response.json({ response: { numFound: 2, docs: [
      { title: 'Emma by Jane Austen', identifier: 'scan', creator: 'Austen, Jane', format: ['PDF', 'EPUB'] },
      { title: 'Emma_scan_edition_02', identifier: 'raw', format: ['PDF'] }
    ] } });
    return new Response(null, { status: 503 });
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port + '/api/books?q=Emma';
  const { books } = await (await fetch(url)).json();
  assert.equal(books.length, 4);
  const book = books[0];
  assert.deepEqual([book.title, book.author, book.cover, book.year, book.editions, book.isbn],
    ['Emma', 'Jane Austen', 901, 1815, 300, '9780141439587']);
  assert.deepEqual(book.pdfs, ['scan']);
  assert.equal(book.archiveEpub, 'scan');
  const downloads = await (await fetch(url + '&format=download')).json();
  assert.ok(downloads.books.some(entry => entry.id === 'raw'));
});

test('series-level catalog records can supply a specific volume cover', async t => {
  const server = createWebServer({ fetchImpl: async url => url.hostname === 'openlibrary.org'
    ? Response.json({ numFound: 1, docs: [{ key: '/works/OL492646W', title: 'Percy Jackson',
      author_name: ['Rick Riordan'], cover_i: 12, editions: { docs: [
        { title: 'Percy Jackson and the Sea of Monsters', cover_i: 42 }
      ] } }] })
    : new Response(null, { status: 503 }) });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const { books } = await (await fetch('http://127.0.0.1:' + server.address().port + '/api/books?q=Percy+Jackson')).json();
  assert.equal(books[1].title, 'The Sea of Monsters');
  assert.equal(books[1].cover, 42);
  assert.equal(books[1].work, '/works/OL492646W');
});

test('series ranking uses edition credits even when another author has the first exact hit', async () => {
  const { markSeries } = await import('../web/series.mjs');
  const { rankBooks } = await import('../js/book-works.js');
  const books = [
    { title: 'Cloud Islands', author: 'Another Writer', readers: 8000 },
    { title: 'Return', author: 'Jane Example', readers: 200, subtitle: 'Cloud Islands, Book 2', year: 2008 },
    { title: 'Arrival', author: 'Jane Example', readers: 500, editionTitle: 'Cloud Islands: Arrival', year: 2006 }
  ];
  markSeries(books, 'Cloud Islands');
  assert.deepEqual(rankBooks(books, 'Cloud Islands', 'title').map(b => b.title), ['Arrival', 'Return', 'Cloud Islands']);
  assert.equal(books[2].related, undefined);
});

test('Wings of Fire retains separate volumes, adaptations and reading order', async () => {
  const { seriesBooks } = await import('../web/series.mjs');
  const { rankBooks } = await import('../js/book-works.js');
  const books = rankBooks(groupBooks(seriesBooks('Wings of Fire', 'all').reverse()), 'Wings of Fire');
  assert.equal(new Set(books.map(b => b.id)).size, 25);
  assert.equal(books[0].title, 'The Dragonet Prophecy');
  assert.equal(books[16].title, 'The Dragonet Prophecy (Graphic Novel)');
  for (const query of ['Wings of Fire graphic novel #2', 'WoF comics The Lost Heir']) {
    assert.deepEqual(seriesBooks(query, 'title').map(b => b.id), ['oc-wof-graphic-2']);
  }
  assert.deepEqual(seriesBooks('Wings of Fire', 'author'), []);
});

test('a collection serves only the requested public volume and never its neighbor', async t => {
  const files = ['1 - Wings of Fire The Dragonet Prophecy.pdf', '2 - Wings of Fire The Lost Heir.pdf']
    .map((name, i) => ({ name, size: String(10 + i), format: 'Image Container PDF' }));
  const identifier = 'wings-of-fire-graphic-novels';
  const server = createWebServer({ fetchImpl: async url => {
    assert.equal(String(url), 'https://archive.org/metadata/' + identifier);
    return Response.json({ metadata: { ...metadata, identifier }, files });
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port + '/api/books/oc-wof-graphic-';
  assert.deepEqual(await (await fetch(base + '2')).json(), { size: 11 });
  files[1].private = true;
  assert.equal((await fetch(base + '2')).status, 404);
  assert.equal((await fetch(base + '3')).status, 404);
});

test('publisher art, library covers and ISBN fallbacks stay tied to one edition', async () => {
  const { bookCoverUrls } = await import('../js/book-works.js');
  const art = 'https://is1-ssl.mzstatic.com/edition.jpg';
  assert.deepEqual(bookCoverUrls({ art, cover: 77, isbn: '978-0-14-143958-7', archive: 'set', id: 'volume-2' }), [
    art, 'https://covers.openlibrary.org/b/id/77-L.jpg?default=false',
    'https://covers.openlibrary.org/b/isbn/9780141439587-L.jpg?default=false'
  ]);
  const prose = { title: 'Moon Rising', author: 'Tui Sutherland', work: '/works/OL1W', cover: 88 };
  const graphic = { ...prose, title: 'Moon Rising (Graphic Novel)', cover: 99 };
  assert.deepEqual(groupBooks([prose, graphic]).map(book => book.cover), [88, 99]);
  assert.equal(groupBooks([{ ...prose, apple: 123 }, { ...prose, apple: 456, art }])[0].art, undefined);
});

test('publisher lookup uses IDs even when covers are reversed or absent', async t => {
  const server = createWebServer({ fetchImpl: async url => {
    if (url.pathname === '/lookup') {
      return Response.json({ results: [1377435721, 1245940508].map(trackId => ({
        trackId, trackName: 'Wings of Fire', artworkUrl100: 'https://is1-ssl.mzstatic.com/' + trackId + '/100x100bb.jpg'
      })) });
    }
    if (url.hostname === 'openlibrary.org') return Response.json({ numFound: 1, docs: [
      { key: '/works/OL1W', title: 'The Dragonet Prophecy [graphic novel]', author_name: ['Barry Deutsch'], cover_i: 77 }
    ] });
    return new Response(null, { status: 503 });
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const { books } = await (await fetch('http://127.0.0.1:' + server.address().port + '/api/books?q=Wings+of+Fire+graphic+novels')).json();
  assert.equal(books.length, 9);
  assert.equal(books[0].cover, 77);
  assert.match(books[0].art, /1245940508\/600x600bb.jpg$/);
  assert.match(books[1].art, /1377435721\/600x600bb.jpg$/);
  assert.equal(books[2].art, undefined);
});
