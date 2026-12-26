import { collectionFile } from './wing-volumes.mjs';
import { bookRecord, excludedCollections } from './book-filter.mjs';
import { openAccess } from './open-access.mjs';
import { searchText, titleKey, words as normalizeWords } from '../js/book-works.js';
import { createSearch, filters as searchFilters, subjectTerms } from './catalogs.mjs';
import { standardFile } from './book-index.mjs';
import { createKindle } from './kindle.mjs';
import { pipeline } from 'node:stream/promises';

const validId = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,149}$/;
const rows = 24;
const fileTypes = { pdf: 'application/pdf', epub: 'application/epub+zip' };

export function catalogUrl(query, page, options = {}) {
  const words = query.match(/[\p{L}\p{M}\p{N}]+/gu) || [];
  if (query.length > 120 || (query && !words.length) || !Number.isSafeInteger(page) || page < 1) return null;
  const terms = words.map(word => '"' + word + '"').join(' AND ');
  const pdf = '(format:"Text PDF" OR format:"PDF")';
  const formats = options.format === 'pdf' ? pdf : options.format === 'epub' ? 'format:"EPUB"' : '(' + pdf + ' OR format:"EPUB")';
  const filters = ['mediatype:texts', formats, 'NOT access-restricted-item:true', 'NOT collection:inlibrary'];
  filters.push('NOT collection:(' + excludedCollections.join(' OR ') + ')');
  filters.push(...subjectTerms(options));
  if (options.year) filters.push('year:' + options.year);
  const field = { title: 'title', author: 'creator', isbn: 'isbn' }[options.field];
  if (terms && field) filters.push(field + ':(' + terms + ')');
  else if (terms) {
    const either = '(title:(' + terms + ') OR creator:(' + terms + '))';
    const combined = words.map(word => '(title:"' + word + '" OR creator:"' + word + '")').join(' AND ');
    filters.push(words.length > 1 ? '(' + either + ' OR (' + combined + '))' : either);
  }
  if (options.creator) {
    const names = wordsForAuthor(options.creator);
    if (!names.length) return null;
    filters.push('creator:(' + names.map(name => '"' + name + '"').join(' AND ') + ')');
  }
  const url = new URL('https://archive.org/advancedsearch.php');
  url.search = new URLSearchParams({ q: filters.join(' AND '), 'fl[]': 'identifier,title,creator,year,format',
    'sort[]': 'downloads desc', rows, page, output: 'json' });
  return url;
}

function wordsForAuthor(author) {
  return normalizeWords(author.split(/[;&]|\d{4}/)[0]).filter(w => w.length > 1).slice(0, 6);
}

async function findEditions(params, fetchImpl, signal) {
  const title = (params.get('title') || '').trim();
  const author = (params.get('author') || '').trim();
  if (!title || !author || author.length > 200) return [];
  const key = titleKey(title);
  const names = wordsForAuthor(author);
  const url = catalogUrl(key, 1, { field: 'title', creator: author });
  if (!key || !url) return [];
  const result = await fetchImpl(url, { redirect: 'error', signal });
  if (!result.ok) throw new Error('Edition lookup failed');
  const { docs } = (await result.json()).response;
  return docs.filter(d => bookRecord({ id: d.identifier, title: d.title, author: d.creator }) && validId.test(d.identifier) && d.identifier && typeof d.title === 'string' && titleKey(d.title) === key &&
    names.every(name => normalizeWords(d.creator).includes(name))).map(d => d.identifier);
}

export function publicPdf(item, id) {
  return publicFiles(item, id, 'pdf')[0];
}

function publicFiles(item, id, type) {
  const meta = item?.metadata;
  const groups = [meta?.collection].flat();
  if (!validId.test(id) || meta?.identifier !== id || meta.mediatype !== 'texts' ||
      /^(true|1|yes)$/i.test(String(meta['access-restricted-item'])) || item.is_dark ||
      (meta.title && !bookRecord({ id, title: meta.title, author: meta.creator })) ||
      groups.some(g => excludedCollections.includes(g) || ['inlibrary', 'printdisabled', 'lendinglibrary', 'loggedin'].includes(g))) return [];
  return (item.files || []).filter(file => !file.private && !file.restricted &&
    (type === 'pdf' ? ['PDF', 'Text PDF', 'Image Container PDF'].includes(file.format) ||
      (file.format === 'Additional Text PDF' && file.name?.endsWith('_text.pdf')) : file.format === 'EPUB') &&
    /^[^/\\\x00-\x1f]+\.(pdf|epub)$/i.test(file.name) && file.name.toLowerCase().endsWith('.' + type) &&
    !/_(encrypted|lcp)\./i.test(file.name) && Number.isSafeInteger(Number(file.size)) && Number(file.size) > 0);
}

async function getFile(id, file, type, fetchImpl, signal) {
  let url = new URL('https://archive.org/download/' + id + '/' + encodeURIComponent(file.name));
  for (let hop = 0; hop < 5; hop++) {
    const response = await fetchImpl(url, { redirect: 'manual', signal });
    if (response.status === 200 && response.headers.get('content-type')?.split(';')[0] === fileTypes[type]) return response;
    await response.body?.cancel();
    if (![301, 302, 303, 307, 308].includes(response.status)) break;
    url = new URL(response.headers.get('location'), url);
    if (url.protocol !== 'https:' || url.port || !url.hostname.endsWith('.archive.org')) break;
  }
  throw new Error('Book file unavailable');
}

export function createBooksHandler(fetchImpl = fetch, env = {}) {
  const kindle = createKindle(env, fetchImpl);
  const search = createSearch(fetchImpl);
  let active = 0;
  return async (req, res, url) => {
    function send(status, data = {}) {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': status === 200 ? 'private, max-age=300' : 'no-store' });
      res.end(JSON.stringify(data));
    }
    const [, id, action] = url.pathname.match(/^\/api\/books\/([^/]+)(\/pdf|\/epub|\/kindle)?$/) || [];
    const sending = action === '/kindle';
    if (req.method !== (sending ? 'POST' : 'GET')) return send(405);
    if (active >= 12) return send(429);
    active++;
    const controller = new AbortController();
    res.once('close', () => controller.abort());
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
    try {
      if (url.pathname === '/api/books/open-access' && url.searchParams.has('doi')) {
        const timeout = AbortSignal.any([signal, AbortSignal.timeout(4500)]);
        return send(200, { links: await openAccess(url.searchParams.get('doi'), env, fetchImpl, timeout) });
      }
      const standard = url.pathname.match(/^\/api\/books\/standard\/(.+)\/epub$/);
      if (standard) {
        const transfer = AbortSignal.any([controller.signal, AbortSignal.timeout(120000)]);
        const response = await standardFile(standard[1], fetchImpl, transfer);
        if (!response) return send(404);
        const filename = standard[1].replaceAll('/', '_') + '.epub';
        res.writeHead(200, { 'Content-Type': fileTypes.epub, 'Content-Disposition': 'attachment; filename="' + filename + '"',
          'Cache-Control': 'private, max-age=86400' });
        await pipeline(response.body, res, { signal: transfer });
        return;
      }
      const gutenberg = url.pathname.match(/^\/api\/books\/gutenberg\/([1-9]\d{0,6})\/epub$/);
      if (gutenberg) {
        const number = gutenberg[1];
        const transfer = AbortSignal.any([controller.signal, AbortSignal.timeout(120000)]);
        const base = 'https://www.gutenberg.org/cache/epub/' + number + '/pg' + number;
        let response;
        for (const suffix of ['-images-3.epub', '-images.epub', '.epub']) {
          let candidate;
          try {
            candidate = await fetchImpl(base + suffix, { redirect: 'error', signal: transfer });
          } catch (error) {
            if (transfer.aborted || !url.searchParams.has('alternate')) throw error;
            break;
          }
          if (candidate.status === 200 && candidate.headers.get('content-type')?.split(';')[0] === fileTypes.epub) {
            response = candidate;
            break;
          }
          await candidate.body?.cancel();
          if (![200, 404, 410].includes(candidate.status)) break;
        }
        if (!response && url.searchParams.has('alternate')) {
          response = await standardFile(url.searchParams.get('alternate'), fetchImpl, transfer);
        }
        if (!response) return send(404);
        res.writeHead(200, { 'Content-Type': fileTypes.epub, 'Content-Disposition': 'attachment; filename="pg' + number + '.epub"',
          'Cache-Control': 'private, max-age=86400' });
        await pipeline(response.body, res, { signal: transfer });
        return;
      }
      if (url.pathname === '/api/books/editions' && url.searchParams.has('title')) {
        return send(200, { ids: await findEditions(url.searchParams, fetchImpl, signal) });
      }
      if (url.pathname === '/api/books') {
        const page = Number(url.searchParams.get('page') ?? 1);
        const options = searchFilters(url.searchParams);
        const text = searchText(url.searchParams.get('q') || '');
        const query = options?.field === 'isbn' ? text.replace(/[- ]/g, '').toUpperCase() : text;
        if (options?.field === 'isbn' && query && !/^(?:\d{9}[0-9X]|\d{13})$/.test(query)) return send(400);
        const upstream = options && catalogUrl(query, page, options);
        if (!upstream || url.searchParams.has('source')) return send(400);
        const titles = query && options.field === 'all' ? catalogUrl(query, page, { ...options, field: 'title' }) : null;
        return send(200, await search(upstream, query, page, options, controller.signal, titles, catalogUrl('', 1, options)));
      }
      if (!id || !validId.test(id)) return send(404);
      const recipient = sending ? await kindle.authorize(req, signal) : null;
      if (recipient?.error) return send(recipient.error);
      const volume = collectionFile(id);
      const archive = volume?.archive || id;
      const metadata = await fetchImpl('https://archive.org/metadata/' + archive, { redirect: 'error', signal });
      if (!metadata.ok) return send(502);
      const item = await metadata.json();
      const select = type => publicFiles(item, archive, type).filter(file =>
        !volume || file.name === volume.stem + '.' + type ||
        (volume.compact && type === 'pdf' && file.name === volume.stem + '_text.pdf'));
      const pdfs = select('pdf');
      if (volume?.compact) pdfs.sort((a, b) => a.size - b.size);
      const epubs = select('epub');
      const [pdf] = pdfs;
      const [epub] = epubs;
      if (!pdf && !epub) return send(404);
      if (!action) return send(200, {
        ...(pdf && epub?.source === 'derivative' && pdf.source === 'original' && { preferPdf: true }),
        ...(pdf && { size: Number(pdf.size) }), ...(epub && { epubSize: Number(epub.size) }),
        ...(pdf && kindle.settings && { kindle: kindle.settings })
      });
      const type = action === '/epub' ? 'epub' : 'pdf';
      const file = type === 'epub' ? epub : pdf;
      if (!file) return send(404);
      if (sending) return send(await kindle.deliver(recipient.to, archive, file));
      const transfer = AbortSignal.any([controller.signal, AbortSignal.timeout(Number(file.size) > 50000000 ? 600000 : 180000)]);
      let response, selected;
      const candidates = type === 'epub' ? epubs : pdfs;
      for (const candidate of candidates.slice(0, 3)) {
        try {
          response = await getFile(archive, candidate, type, fetchImpl, transfer);
          selected = candidate;
          break;
        } catch (error) {
          if (transfer.aborted) throw error;
        }
      }
      if (!response) throw new Error('No working public book file');
      res.writeHead(200, { 'Content-Type': fileTypes[type], 'Content-Disposition': 'attachment; filename="' + id + '.' + type + '"',
        'Cache-Control': 'no-store', 'Content-Length': selected.size });
      await pipeline(response.body, res, { signal: transfer });
    } catch (error) {
      if (controller.signal.aborted) return;
      console.warn('[Books]', error.message);
      if (res.headersSent) res.destroy();
      else send(502);
    } finally { active--; }
  };
}
