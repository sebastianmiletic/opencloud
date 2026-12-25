import { indexResults } from './book-index.mjs';
import { createKindle } from './kindle.mjs';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';

const validId = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,149}$/;
const rows = 24;
const collections = ['americana', 'toronto', 'universallibrary', 'europeanlibraries', 'bpl', 'biodiversity', 'library_of_congress'];

export function catalogUrl(query, page) {
  const words = query.match(/[\p{L}\p{M}\p{N}]+/gu) || [];
  if (query.length > 120 || (query && !words.length) || !Number.isSafeInteger(page) || page < 1) return null;
  const terms = words.map(word => '"' + word + '"').join(' AND ');
  const filters = ['mediatype:texts', '(' + collections.map(c => 'collection:' + c).join(' OR ') + ')',
    'format:"Text PDF"', 'NOT access-restricted-item:true', 'NOT collection:inlibrary'];
  if (terms) filters.push('(title:(' + terms + ') OR creator:(' + terms + '))');
  const url = new URL('https://archive.org/advancedsearch.php');
  url.search = new URLSearchParams({ q: filters.join(' AND '), 'fl[]': 'identifier,title,creator,year',
    'sort[]': 'downloads desc', rows, page, output: 'json' });
  return url;
}

// Keep a small, short-lived cache of public search results per server process.
function createSearch(fetchImpl) {
  const cache = new Map();
  let nextLibraryRequest = 0;
  async function lookup(source, query, page, signal) {
    const library = source === 'library';
    const url = source === 'index' ? new URL('https://rary.z-lib.id/s')
      : library ? new URL('https://openlibrary.org/search.json') : catalogUrl(query, page);
    if (source === 'index') url.search = new URLSearchParams({ ...(page > 1 && { page }), q: query || 'classics' });
    if (library) {
      url.search = new URLSearchParams({
        q: query ? query.match(/[\p{L}\p{M}\p{N}]+/gu).join(' ') : 'subject:fiction',
        fields: 'key,title,author_name,cover_i,first_publish_year', limit: rows, page
      });
    }
    const cached = cache.get(url.href);
    if (cached?.until > Date.now()) return cached.data;
    if (library) {
      const now = Date.now();
      const wait = Math.max(0, nextLibraryRequest - now);
      if (wait > 3000) throw new Error('Library busy');
      nextLibraryRequest = now + wait + 1000;
      if (wait) await delay(wait, undefined, { signal });
    }
    const result = await fetchImpl(url, {
      headers: { 'User-Agent': 'OpenCloudBooks/1.0 (https://github.com/sebastianmiletic/opencloud)' },
      redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(8000)])
    });
    if (!result.ok) throw new Error('Catalog unavailable');
    const data = source === 'index' ? indexResults(await result.text(), page) : await parseCatalog(result, source, page);
    if (cache.size >= 100) cache.delete(cache.keys().next().value);
    cache.set(url.href, { until: Date.now() + 300000, data });
    return data;
  }
  async function parseCatalog(result, source, page) {
    const library = source === 'library';
    const json = await result.json();
    const { docs, numFound } = library ? json : json.response;
    if (!Array.isArray(docs) || !Number.isSafeInteger(numFound)) throw new Error('Invalid response');
    const books = library
      ? docs.filter(d => /^\/works\/OL\d+W$/.test(d.key) && d.title).map(d => ({
          work: d.key, title: String(d.title), author: (d.author_name || []).join(', '),
          year: d.first_publish_year, cover: Number.isSafeInteger(d.cover_i) ? d.cover_i : null
        }))
      : docs.filter(d => d.identifier && validId.test(d.identifier) && d.title).map(d => ({
          id: d.identifier, title: String(d.title), author: [d.creator].flat().filter(Boolean).join(', '), year: d.year
        }));
    if (docs.length && !books.length) throw new Error('Invalid catalog entries');
    return { source, books, total: numFound, next: page * rows < numFound };
  }
  return async (source, query, page, signal) => {
    const primary = source === 'auto' ? 'archive' : source;
    const order = [...new Set([primary, 'archive', 'library', 'index'])];
    let empty;
    for (const provider of order) {
      try {
        const data = await lookup(provider, query, provider === primary ? page : 1, signal);
        if (provider === primary && (data.books.length || page > 1 || source !== 'auto')) return data;
        if (data.books.length) return { ...data, fallback: empty ? 'empty' : 'unavailable' };
        empty ??= data;
      } catch (error) {
        if (signal.aborted) throw error;
      }
    }
    if (empty) return empty;
    throw new Error('All book catalogs unavailable');
  };
}

export function publicPdf(item, id) {
  const meta = item?.metadata;
  const groups = [meta?.collection].flat();
  if (!validId.test(id) || meta?.identifier !== id || meta.mediatype !== 'texts' ||
      String(meta['access-restricted-item']) === 'true' || item.is_dark || groups.includes('inlibrary') ||
      !groups.some(group => collections.includes(group))) return;
  return item.files?.find(file => file.format === 'Text PDF' && !file.private &&
    /^[^/\\\x00-\x1f]+\.pdf$/i.test(file.name) && Number(file.size) > 0);
}

async function getPdf(id, file, fetchImpl, signal) {
  let url = new URL('https://archive.org/download/' + id + '/' + encodeURIComponent(file.name));
  for (let hop = 0; hop < 5; hop++) {
    const response = await fetchImpl(url, { redirect: 'manual', signal });
    if (response.status === 200 && response.headers.get('content-type')?.split(';')[0] === 'application/pdf') return response;
    await response.body?.cancel();
    if (![301, 302, 303, 307, 308].includes(response.status)) break;
    url = new URL(response.headers.get('location'), url);
    if (url.protocol !== 'https:' || url.port || !url.hostname.endsWith('.archive.org')) break;
  }
  throw new Error('PDF unavailable');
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
    const [, id, action] = url.pathname.match(/^\/api\/books\/([^/]+)(\/pdf|\/kindle)?$/) || [];
    const sending = action === '/kindle';
    if (req.method !== (sending ? 'POST' : 'GET')) return send(405);
    if (active >= 12) return send(429);
    active++;
    const controller = new AbortController();
    res.once('close', () => controller.abort());
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
    try {
      if (url.pathname === '/api/books') {
        const page = Number(url.searchParams.get('page') ?? 1);
        const query = (url.searchParams.get('q') || '').trim();
        const source = url.searchParams.get('source') || 'auto';
        if (!catalogUrl(query, page) || !['auto', 'archive', 'library', 'index'].includes(source)) return send(400);
        return send(200, await search(source, query, page, controller.signal));
      }
      if (!id || !validId.test(id)) return send(404);
      const recipient = sending ? await kindle.authorize(req, signal) : null;
      if (recipient?.error) return send(recipient.error);
      const metadata = await fetchImpl('https://archive.org/metadata/' + id, { redirect: 'error', signal });
      if (!metadata.ok) return send(502);
      const file = publicPdf(await metadata.json(), id);
      if (!file) return send(404);
      if (sending) return send(await kindle.deliver(recipient.to, id, file));
      if (!action) return send(200, { size: Number(file.size), ...(kindle.settings && { kindle: kindle.settings }) });
      const transfer = AbortSignal.any([controller.signal, AbortSignal.timeout(180000)]);
      const response = await getPdf(id, file, fetchImpl, transfer);
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="' + id + '.pdf"',
        'Cache-Control': 'no-store', 'Content-Length': file.size });
      await pipeline(response.body, res, { signal: transfer });
    } catch (error) {
      if (controller.signal.aborted) return;
      console.warn('[Books]', error.message);
      if (res.headersSent) res.destroy();
      else send(502);
    } finally { active--; }
  };
}
