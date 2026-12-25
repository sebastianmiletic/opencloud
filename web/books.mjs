import { createSearch, filters as searchFilters, subjectTerms } from './catalogs.mjs';
import { createKindle } from './kindle.mjs';
import { pipeline } from 'node:stream/promises';


const validId = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,149}$/;
const rows = 24;
const collections = ['americana', 'toronto', 'universallibrary', 'europeanlibraries', 'bpl', 'biodiversity', 'library_of_congress'];

export function catalogUrl(query, page, options = {}) {
  const words = query.match(/[\p{L}\p{M}\p{N}]+/gu) || [];
  if (query.length > 120 || (query && !words.length) || !Number.isSafeInteger(page) || page < 1) return null;
  const terms = words.map(word => '"' + word + '"').join(' AND ');
  const filters = ['mediatype:texts', '(' + collections.map(c => 'collection:' + c).join(' OR ') + ')',
    'format:"Text PDF"', 'NOT access-restricted-item:true', 'NOT collection:inlibrary'];
  filters.push(...subjectTerms(options));
  if (options.year) filters.push('year:' + options.year);
  const field = { title: 'title', author: 'creator', isbn: 'isbn' }[options.field];
  if (terms && field) filters.push(field + ':(' + terms + ')');
  else if (terms) filters.push('(title:(' + terms + ') OR creator:(' + terms + '))');
  const url = new URL('https://archive.org/advancedsearch.php');
  url.search = new URLSearchParams({ q: filters.join(' AND '), 'fl[]': 'identifier,title,creator,year',
    'sort[]': 'downloads desc', rows, page, output: 'json' });
  return url;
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
        const options = searchFilters(url.searchParams);
        const text = (url.searchParams.get('q') || '').trim();
        const query = options?.field === 'isbn' ? text.replace(/[- ]/g, '').toUpperCase() : text;
        if (options?.field === 'isbn' && query && !/^(?:\d{9}[0-9X]|\d{13})$/.test(query)) return send(400);
        const upstream = options && catalogUrl(query, page, options);
        if (!upstream || url.searchParams.has('source')) return send(400);
        return send(200, await search(upstream, query, page, options, controller.signal));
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
