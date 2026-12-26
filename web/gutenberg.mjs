import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import { parse } from 'csv-parse';
import { words } from '../js/book-works.js';

const feed = 'https://www.gutenberg.org/cache/epub/feeds/pg_catalog.csv.gz';
const normalize = text => words(text).join(' ');

async function readCatalog(fetchImpl) {
  const response = await fetchImpl(new URL(feed), { redirect: 'error', signal: AbortSignal.timeout(45000) });
  if (!response.ok) throw new Error('Catalog unavailable');
  const rows = Readable.fromWeb(response.body).compose(createGunzip()).compose(parse({ columns: true, bom: true }));
  const entries = [];
  for await (const row of rows) {
    if (row.Type !== 'Text' || !/^\d+$/.test(row['Text#']) || !row.Title) continue;
    const title = row.Title.replace(/\s+/g, ' ').trim();
    const author = row.Authors || '';
    entries.push({
      gutenberg: Number(row['Text#']), title, author,
      name: normalize(title), by: normalize(author),
      subjects: (row.Subjects + '; ' + row.Bookshelves).toLowerCase()
    });
  }
  if (!entries.length) throw new Error('Empty Gutenberg catalog');
  // The feed starts with historical documents. Lead with complete books when
  // browsing, using the same order for pagination and filtered searches.
  const featured = [1342, 84, 1661, 11, 98, 158, 2701, 345, 768, 174, 1260, 120, 74, 1400, 76, 46, 164, 36, 35, 43, 2600, 161, 55, 514];
  const order = new Map(featured.map((number, rank) => [number, rank]));
  return entries.sort((a, b) => (order.get(a.gutenberg) ?? featured.length) - (order.get(b.gutenberg) ?? featured.length));
}

export function createGutenberg(fetchImpl) {
  let catalog;
  let loading;
  let refresh = 0;
  return async (query, page, options, matches, signal) => {
    if (options.year || options.field === 'isbn') return { books: [], next: false };
    if (!loading && Date.now() >= refresh) {
      loading = readCatalog(fetchImpl).then(entries => {
        catalog = entries;
        refresh = Date.now() + 86400000;
      }).catch(() => { refresh = Date.now() + 60000; }).finally(() => { loading = null; });
    }
    if (!catalog && loading) {
      // A cancelled or slow first search must not cancel the shared catalog refresh.
      const timeout = new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
      await Promise.race([loading, timeout]);
    }
    if (!catalog) throw new Error('Gutenberg is loading');
    const terms = words(query);
    const start = (page - 1) * 24;
    const books = [];
    let count = 0;
    for (const entry of catalog) {
      if (options.genre && !entry.subjects.includes(options.genre)) continue;
      if (!terms.every(term => (options.field !== 'author' && entry.name.includes(term)) ||
          (options.field !== 'title' && entry.by.includes(term)))) continue;
      const { gutenberg, title, author } = entry;
      const book = { gutenberg, title, author, epub: gutenberg, tags: [entry.subjects] };
      if (!matches(book, query, options)) continue;
      if (count++ < start) continue;
      if (books.length === 24) return { books, next: true };
      books.push(book);
    }
    return { books, next: false };
  };
}
