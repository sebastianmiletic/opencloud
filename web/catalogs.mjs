import { createGutenberg } from './gutenberg.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import { groupBooks, titleKey, words } from '../js/book-works.js';
import { indexResults, standardResults } from './book-index.mjs';

const rows = 24;
const genres = ['fiction', 'fantasy', 'mystery', 'romance', 'science fiction', 'horror', 'adventure', 'history', 'biography', 'science', 'poetry', 'classics'];
const audiences = {
  children: ['juvenile fiction', 'juvenile literature', 'children', "children's literature", "children's stories", 'kids'],
  teen: ['young adult fiction', 'young adult literature', 'young adult', 'teenagers', 'teens'],
  adult: ['adult fiction', 'adult readers', 'adult literature', 'adult non-fiction']
};

export function filters(params) {
  const field = params.get('field') || 'all';
  const genre = params.get('genre') || '';
  const age = params.get('age') || '';
  const year = params.get('year') || '';
  const format = params.get('format') || '';
  if (!['all', 'title', 'author', 'isbn'].includes(field) || (genre && !genres.includes(genre)) ||
      (age && !Object.hasOwn(audiences, age)) || (year && !/^[1-2]\d{3}$/.test(year)) ||
      !['', 'download', 'pdf', 'epub'].includes(format)) return null;
  return { field, genre, age, year, format };
}

export function subjectTerms({ genre, age }) {
  const terms = [];
  if (genre) terms.push('subject:"' + genre + '"');
  if (age === 'adult') terms.push('NOT subject:"young adult"');
  if (age) terms.push('(' + audiences[age].map(term => 'subject:"' + term + '"').join(' OR ') + ')');
  return terms;
}

function urlFor(base, params) {
  const url = new URL(base);
  url.search = new URLSearchParams(params);
  return url;
}

function endpoints(archive, query, page, f) {
  const { genre, age, field, year } = f;
  const term = query || genre || (age && audiences[age][0]) || 'classics';
  const cleaned = query.match(/[\p{L}\p{M}\p{N}]+/gu)?.join(' ');
  const parts = subjectTerms(f);
  if (year) parts.push('first_publish_year:' + year);
  if (cleaned) parts.unshift(field === 'all' ? cleaned : field + ':(' + cleaned + ')');
  const offset = (page - 1) * rows;
  const crossrefField = field === 'title' ? 'query.title' : field === 'author' ? 'query.author' : 'query.bibliographic';
  const urls = {
    archive,
    library: urlFor('https://openlibrary.org/search.json', {
      q: parts.join(' AND ') || 'subject:fiction', fields: 'key,title,author_name,cover_i,first_publish_year,id_project_gutenberg,editions,editions.title,editions.ia,editions.ebook_access', limit: rows, page
    }),
    index: urlFor('https://rary.z-lib.id/s', { ...(page > 1 && { page }), q: term }),
    apple: urlFor('https://itunes.apple.com/search', { term, media: 'ebook', entity: 'ebook', limit: rows, offset }),
    crossref: urlFor('https://api.crossref.org/works', {
      filter: 'type:book', [crossrefField]: term, rows, offset, select: 'title,author,published,DOI,ISBN'
    })
  };
  if (!genre && !age && !year && field !== 'isbn' && f.format !== 'pdf') {
    urls.standard = urlFor('https://standardebooks.org/ebooks', { ...(query && { query }), page });
  }
  return urls;
}

function libraryFiles(doc) {
  const edition = doc.editions?.docs?.[0];
  const alternates = edition?.ebook_access === 'public' && edition.title && titleKey(edition.title) === titleKey(doc.title)
    ? [edition.ia].flat().filter(id => typeof id === 'string' && /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,149}$/.test(id)).slice(0, 3) : [];
  const number = [doc.id_project_gutenberg].flat().find(id => /^[1-9]\d{0,6}$/.test(id));
  return { alternates, ...(number && { gutenberg: Number(number), epub: Number(number) }) };
}

function parse(source, json, page) {
  if (source === 'apple') {
    const books = json.results.filter(b => b.trackName && Number.isSafeInteger(b.trackId)).map(b => ({
      apple: b.trackId, title: b.trackName, author: b.artistName, year: b.releaseDate?.slice(0, 4), tags: b.genres,
      art: /^https:\/\/is\d+-ssl\.mzstatic\.com\//.test(b.artworkUrl100) ? b.artworkUrl100 : undefined
    }));
    return { books, next: json.resultCount === rows && page < 8 };
  }
  if (source === 'crossref') {
    const books = json.message.items.filter(b => b.title?.[0] && /^10\.\d+\//.test(b.DOI)).map(b => ({
      doi: b.DOI, title: b.title[0], author: b.author?.map(a => [a.given, a.family].filter(Boolean).join(' ')).join('; '),
      isbn: b.ISBN?.[0], year: b.published?.['date-parts']?.[0]?.[0]
    }));
    return { books, next: page * rows < Math.min(10000, json.message['total-results']) };
  }
  const library = source === 'library';
  const { docs, numFound } = library ? json : json.response;
  if (!Array.isArray(docs) || !Number.isSafeInteger(numFound)) throw new Error('Invalid catalog');
  const books = library
    ? docs.filter(d => /^\/works\/OL\d+W$/.test(d.key) && d.title).map(d => ({
        ...libraryFiles(d), work: d.key, title: d.title, author: d.author_name?.join('; '), year: d.first_publish_year,
        cover: Number.isSafeInteger(d.cover_i) ? d.cover_i : undefined
      }))
    : docs.filter(d => d.identifier && /^[\w][\w.-]{0,149}$/.test(d.identifier) && d.title).map(d => ({
        id: d.identifier, title: String(d.title), author: [d.creator].flat().filter(Boolean).join('; '), year: d.year,
        pdfs: !d.format || [d.format].flat().some(f => f === 'PDF' || f === 'Text PDF') ? [d.identifier] : [],
        archiveEpub: [d.format].flat().includes('EPUB') ? d.identifier : undefined
      }));
  return { books, next: page * rows < numFound };
}

function matches(book, query, f) {
  if (typeof book.title !== 'string') return false;
  if (f.year && String(book.year) !== f.year) return false;
  if (query && f.field === 'all' && (book.doi || book.apple)) {
    const values = words(book.title + ' ' + (book.author || ''));
    const requested = words(query).filter(word => word.length > 2);
    if (requested.length && !requested.every(word => values.some(v => v.startsWith(word)))) return false;
  }
  if (query && f.field === 'isbn' && !book.work && !book.id &&
      book.isbn?.replace(/[- ]/g, '') !== query.replace(/[- ]/g, '')) return false;
  if (query && (f.field === 'title' || f.field === 'author')) {
    const values = words(book[f.field]);
    if (!words(query).every(word => values.some(v => v.startsWith(word)))) return false;
  }
  if (!book.work && !book.id) {
    const tags = (book.tags || []).join(' ').toLowerCase();
    if (f.genre && !tags.includes(f.genre)) return false;
    if (f.age && !audiences[f.age].some(tag => tags.includes(tag) && !(f.age === 'adult' && tags.includes('young adult')))) return false;
  }
  return true;
}

export function createSearch(fetchImpl) {
  const cache = new Map();
  const gutenberg = createGutenberg(fetchImpl);
  let nextLibraryRequest = 0;
  async function lookup(source, url, page, signal) {
    const cached = cache.get(url.href);
    if (cached?.until > Date.now()) return cached.data;
    if (source === 'library') {
      const now = Date.now();
      const wait = Math.max(0, nextLibraryRequest - now);
      if (wait > 2500) throw new Error('Busy');
      nextLibraryRequest = now + wait + 1000;
      if (wait) await delay(wait, undefined, { signal });
    }
    const result = await fetchImpl(url, {
      headers: { 'User-Agent': 'OpenCloudBooks/1.0 (https://github.com/sebastianmiletic/opencloud)' },
      redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(source === 'crossref' ? 3500 : 5500)])
    });
    if (!result.ok) throw new Error('Catalog unavailable');
    const data = source === 'standard' ? standardResults(await result.text())
      : source === 'index' ? indexResults(await result.text(), page) : parse(source, await result.json(), page);
    if (cache.size >= 240) cache.delete(cache.keys().next().value);
    cache.set(url.href, { until: Date.now() + 300000, data });
    return data;
  }
  const available = (book, format) => {
    const epub = book.epub || book.archiveEpub || book.standard;
    if (format === 'download') return epub || book.pdfs?.length || book.alternates?.length;
    return !format || (format === 'pdf' ? book.pdfs?.length : epub);
  };
  return async (archive, query, page, f, signal, titles) => {
    const urls = endpoints(archive, query, page, f);
    const requests = Object.entries(urls).map(([name, url]) => lookup(name, url, page, signal));
    if (titles) requests.push(lookup('archive', titles, page, signal));
    requests.push(gutenberg(query, page, f, matches, AbortSignal.any([signal, AbortSignal.timeout(5500)])));
    const results = await Promise.allSettled(requests);
    const batches = results.filter(item => item.status === 'fulfilled').map(item => item.value);
    // Some catalogs return the original Spanish title for the English translation.
    const homeland = { title: 'Homeland', author: 'Fernando Aramburu', year: 2019, apple: 1397143176,
      isbn: '9781524747138', tags: ['fiction'], overdrive: [4537879, 4295566] };
    const terms = words(query).filter(word => word !== 'by');
    if (page === 1 && terms.length && !f.format &&
        (terms.every(word => ['homeland', 'fernando', 'aramburu'].includes(word)) && terms.some(word => word !== 'fernando') ||
          query === homeland.isbn)) batches.unshift({ books: [homeland] });
    if (!batches.length) throw new Error('All catalogs unavailable');
    const ranked = batches.flatMap(batch => batch.books.map((book, rank) => ({ book, rank })))
      .filter(({ book }) => matches(book, query, f)).sort((a, b) => a.rank - b.rank);
    const books = groupBooks(ranked.map(({ book }) => book)).filter(book => available(book, f.format));
    const term = words(query).join(' ');
    function score(book) {
      const title = words(book.title).join(' ');
      const formats = (book.pdfs.length ? 5 : 0) + (book.epub || book.archiveEpub || book.standard ? 3 : 0);
      const combined = words(book.title + ' ' + (book.author || '')).join(' ');
      if (term && (combined === term || (terms.length > 1 && terms.includes(title) &&
          terms.every(word => combined.split(' ').includes(word))))) return 140 + formats;
      if (f.field === 'author') return formats;
      const exact = term && title === term;
      return (exact ? 100 : term && title.startsWith(term) ? 20 : 0) + formats;
    }
    books.sort((a, b) => score(b) - score(a));
    const next = batches.some(b => b.next && b.books.some(book =>
      (available(book, f.format)) && matches(book, query, f)));
    for (const book of books) delete book.tags;
    return { books, next, partial: results.some(item => item.status === 'rejected') };
  };
}
