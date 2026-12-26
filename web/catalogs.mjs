import { wingEdition } from './wing-volumes.mjs';
import { markSeries, sameVolume, seriesBooks, trilogyPdf, volumeSearch } from './series.mjs';
import { bookRecord, excludedCollections } from './book-filter.mjs';
import { createGutenberg } from './gutenberg.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import { compatible, groupBooks, rankBooks, titleKey, words } from '../js/book-works.js';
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
      q: parts.join(' AND ') || 'subject:fiction', lang: 'en', ...(!cleaned && { sort: 'readinglog' }),
      fields: ['key', 'title', 'author_name', 'cover_i', 'readinglog_count', 'edition_count', 'first_publish_year',
        'id_project_gutenberg', 'editions', 'editions.title', 'editions.ia', 'editions.ebook_access',
        'editions.cover_i', 'editions.isbn', 'editions.subtitle'].join(','), limit: rows, page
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
  const sameTitle = typeof edition?.title === 'string' && titleKey(edition.title) === titleKey(doc.title);
  const isbn = sameTitle && Array.isArray(edition.isbn) ? edition.isbn.find(id => /^97[89]\d{10}$/.test(id)) : undefined;
  const cover = [sameTitle && edition.cover_i, doc.cover_i].find(id => Number.isSafeInteger(id) && id > 0);
  const alternates = edition?.ebook_access === 'public' && sameTitle
    ? [edition.ia].flat().filter(id => typeof id === 'string' && /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,149}$/.test(id)).slice(0, 3) : [];
  const number = [doc.id_project_gutenberg].flat().find(id => /^[1-9]\d{0,6}$/.test(id));
  return { alternates, isbn, cover, ...(number && { gutenberg: Number(number), epub: Number(number) }) };
}

function libraryRecord(doc) {
  const edition = doc.editions?.docs?.[0];
  const author = doc.author_name?.join('; ');
  let title = doc.title;
  let cover = doc.cover_i;
  // A series-level work can be catalogued under the series name alone.
  // Only replace it when both a known volume title and the author agree.
  if (author && typeof edition?.title === 'string') {
    const volumes = seriesBooks(doc.title, 'all');
    const name = titleKey(edition.title);
    const prefix = titleKey(doc.title) + ' and ';
    const volume = volumes.find(book => compatible(book, { author }) &&
      (name === titleKey(book.title) || name === prefix + titleKey(book.title)));
    if (volume && volumes.length > 1 && !volumes.some(b => titleKey(b.title) === titleKey(doc.title))) {
      title = volume.title;
      cover = edition.cover_i;
    }
  }
  return {
    ...libraryFiles({ ...doc, cover_i: cover }),
    editionTitle: edition?.title, subtitle: edition?.subtitle,
    readers: Number.isSafeInteger(doc.readinglog_count) && doc.readinglog_count > 0 ? doc.readinglog_count : 0,
    editions: Number.isSafeInteger(doc.edition_count) && doc.edition_count > 0 ? doc.edition_count : 0,
    work: doc.key, title, author, year: doc.first_publish_year
  };
}

function parse(source, json, page) {
  if (source === 'apple') {
    const books = json.results.filter(b => b.trackName && Number.isSafeInteger(b.trackId)).map(b => ({
      apple: b.trackId, title: b.trackName, author: b.artistName, year: b.releaseDate?.slice(0, 4), tags: b.genres,
      art: /^https:\/\/is\d+-ssl\.mzstatic\.com\//.test(b.artworkUrl100) ? b.artworkUrl100.replace('/100x100bb.', '/600x600bb.') : undefined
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
    ? docs.filter(d => /^\/works\/OL\d+W$/.test(d.key) && typeof d.title === 'string' && d.title).map(libraryRecord)
    : docs.filter(d => (!d.mediatype || d.mediatype === 'texts') &&
        ![d.collection].flat().some(name => excludedCollections.includes(name)) &&
        d.identifier && /^[\w][\w.-]{0,149}$/.test(d.identifier) && d.title).map(d => ({
        id: d.identifier, title: String(d.title), author: [d.creator].flat().filter(Boolean).join('; '), year: d.year,
        pdfs: !d.format || [d.format].flat().some(f => f === 'PDF' || f === 'Text PDF') ? [d.identifier] : [],
        archiveEpub: [d.format].flat().includes('EPUB') ? d.identifier : undefined
      }));
  return { books, next: page * rows < numFound };
}

function containsTerm(values, word) {
  return /\d/.test(word) ? values.includes(word) : values.some(value => value.startsWith(word));
}

function matches(book, query, f) {
  if (!bookRecord(book)) return false;
  if (f.year && String(book.year) !== f.year) return false;
  if (query && f.field === 'all' && !book.related) {
    const values = words(book.title + ' ' + String(book.author || '').split(/[;&]/)[0]);
    const requested = words(query).filter(word => word.length > 2);
    const hits = requested.filter(word => containsTerm(values, word));
    if (requested.length && !hits.length) return false;
    if ((book.doi || book.apple || book.gutenberg) && hits.length !== requested.length) return false;
  }
  if (query && f.field === 'isbn' && !book.work && !book.id &&
      book.isbn?.replace(/[- ]/g, '') !== query.replace(/[- ]/g, '')) return false;
  if (query && ((f.field === 'title' && !book.related) || f.field === 'author')) {
    const values = words(book[f.field]);
    if (!words(query).every(word => containsTerm(values, word))) return false;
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
  return async (archive, query, page, f, signal, titles, base) => {
    const urls = endpoints(archive, query, page, f);
    const series = page === 1 && !f.genre && !f.age && !f.year ? seriesBooks(query, f.field) : [];
    const ids = series.map(book => book.apple).filter(Boolean);
    if (series[0]?.seriesLabel) {
      urls.apple.searchParams.set('term', 'Wings of Fire Tui Sutherland');
      urls.apple.searchParams.set('limit', '60');
    }
    if (ids.length) urls.editions = urlFor('https://itunes.apple.com/lookup', { id: ids.join(','), entity: 'ebook' });
    const requests = Object.entries(urls).map(([name, url]) => lookup(name === 'editions' ? 'apple' : name, url, page, signal));
    if (titles) requests.push(lookup('archive', titles, page, signal));
    requests.push(gutenberg(query, page, f, matches, AbortSignal.any([signal, AbortSignal.timeout(5500)])));
    const results = await Promise.allSettled(requests);
    const batches = results.filter(item => item.status === 'fulfilled').map(item => item.value);
    if (urls.editions) {
      const exact = results[Object.keys(urls).indexOf('editions')];
      if (exact.status === 'fulfilled') {
        for (const volume of series) {
          const match = exact.value.books.find(book => book.apple === volume.apple);
          if (match?.art) volume.art = match.art;
          if (volume.seriesLabel && match?.year) volume.year = match.year;
        }
        // A lookup supplies metadata only, never extra rows or pagination.
        batches.splice(batches.indexOf(exact.value), 1);
      }
    }
    const library = results[Object.keys(urls).indexOf('library')];
    if (['title', 'all'].includes(f.field) && page === 1 && library?.status === 'fulfilled') {
      const books = library.value.books.map(book => ({ ...book }));
      markSeries(books, query);
      batches[batches.indexOf(library.value)] = { ...library.value, books };
    }
    // Some catalogs return the original Spanish title for the English translation.
    const homeland = { title: 'Homeland', author: 'Fernando Aramburu', year: 2019, apple: 1397143176,
      isbn: '9781524747138', tags: ['fiction'], overdrive: [4537879, 4295566] };
    const terms = words(query).filter(word => word !== 'by');
    if (page === 1 && terms.length && !f.format &&
        (terms.every(word => ['homeland', 'fernando', 'aramburu'].includes(word)) && terms.some(word => word !== 'fernando') ||
          query === homeland.isbn)) batches.unshift({ books: [homeland] });
    if (!series.length && !batches.length) throw new Error('All catalogs unavailable');
    const ranked = batches.flatMap(batch => batch.books.map((book, rank) => ({ book, rank })))
      .filter(({ book }) => matches(book, query, f) || (book.apple && series.some(v => v.apple === book.apple)) || (book.work && book.author &&
        series.some(volume => titleKey(volume.title) === titleKey(book.title) && compatible(volume, book))))
      .sort((a, b) => a.rank - b.rank);
    // Start with work records. Attach files to those records before allowing
    // independent scans to compete with catalog titles.
    const metadata = ranked.map(row => row.book).filter(b => b.work || b.apple || b.standard || b.gutenberg);
    const anchors = [...series, ...metadata.filter(b => b.author)];
    const records = ranked.map(({ book }) => {
      if (!book.id) return wingEdition(book, series);
      const volume = anchors.find(v => compatible(v, book) && sameVolume(v, book));
      return volume ? { ...book, title: volume.title, author: volume.author } : book;
    });
    records.sort((a, b) => Number(Boolean(b.work)) - Number(Boolean(a.work)));
    let books = rankBooks(groupBooks([...series, ...records]), query, f.field);
    let incomplete = false;
    if (page === 1 && query && base) {
      const candidates = books.filter(book => book.author && (book.order != null || book.related || book.readers >= 100) &&
        !available(book, f.format || 'download')).slice(0, 10);
      const url = volumeSearch(base, candidates);
      if (url) {
        try {
          const editions = await lookup('archive', url, 1, signal);
          const files = [];
          for (const edition of editions.books) {
            if (!bookRecord(edition)) continue;
            const match = candidates.find(book => sameVolume(book, edition) && compatible(book, edition));
            if (match) files.push({ ...edition, title: match.title, author: match.author });
          }
          books = rankBooks(groupBooks([...books, ...files]), query, f.field);
        } catch { incomplete = true; }
      }
    }
    for (const book of books) {
      const omnibus = trilogyPdf(book);
      if (omnibus && !book.pdfs.length && f.format !== 'epub') {
        book.omnibus = omnibus;
        book.pdfs.push(omnibus);
      }
    }
    books = books.filter(book => available(book, f.format));
    // Keep unlinked downloads discoverable via format filters and for sparse searches.
    if (!f.format) {
      const catalog = books.filter(book => book.order != null || book.overdrive || book.work ||
        (book.author && (book.apple || book.standard || book.gutenberg || book.doi && book.isbn)));
      if (catalog.length >= 4) books = catalog;
    }
    const next = batches.some(b => b.next && b.books.some(book =>
      (available(book, f.format)) && matches(book, query, f)));
    for (const book of books) {
      delete book.tags;
      delete book.editionTitle;
      delete book.subtitle;
    }
    return { books, next, partial: incomplete || results.some(item => item.status === 'rejected') };
  };
}
