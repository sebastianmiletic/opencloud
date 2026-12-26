export function words(value) {
  return String(value || '').normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '')
    .replace(/&/g, ' and ').replace(/['’]/g, '').match(/[\p{L}\p{N}]+/gu) || [];
}

export function titleKey(title) {
  return words(title.replace(/\s*\[(?:microform|electronic resource)\]/gi, '')
    .replace(/\s*[:(\[]\s*(?:a novel|illustrated|unabridged|annotated|complete and unabridged)\b.*$/i, ''))
    .join(' ');
}

export function searchText(query) {
  const text = query.trim().replace(/\baramuru\b/gi, 'Aramburu').replace(/\blordmof\b/gi, 'lord of');
  const aliases = { lotr: 'The Lord of the Rings', acotar: 'A Court of Thorns and Roses', pjo: 'Percy Jackson', 'sarah j maas books': 'Sarah J. Maas' };
  return Object.hasOwn(aliases, text.toLowerCase()) ? aliases[text.toLowerCase()] : text;
}

export function authorLabel(value) {
  if (!value) return '';
  return String(value).split(';').map(name => name.trim().replace(/,?\s+\d{4}\s*[-–]\s*\d{0,4}$/, '')
    .replace(/^([^,]+),\s*([^,]+)$/, '$2 $1')).filter(Boolean).slice(0, 3).join(', ');
}

function authorKey(author) {
  const primary = String(author || '').split(/\s*(?:;|&|,?\s*\d{4})/)[0];
  return words(primary).filter(word => word.length > 1 || /[^a-z]/.test(word));
}

export function compatible(a, b) {
  if (a.id && a.id === b.id || a.work && a.work === b.work || a.isbn && a.isbn === b.isbn) return true;
  const left = authorKey(a.author);
  const right = authorKey(b.author);
  if (!left.length || !right.length) return true;
  const credits = words(b.author);
  if (left.length >= 2 && left.every(word => credits.includes(word))) return true;
  if (right.length >= 2 && right.every(word => words(a.author).includes(word))) return true;
  const overlap = left.filter(word => right.includes(word)).length;
  return overlap >= Math.min(2, left.length, right.length);
}

// Merge editions without losing a PDF, a free EPUB or a better cover from another catalog.
export function groupBooks(records) {
  const byTitle = new Map();
  const byId = new Map();
  const books = [];
  for (const record of records) {
    const key = titleKey(record.title);
    if (!key) continue;
    const matches = byTitle.get(key) || [];
    const ids = ['id', 'work', 'gutenberg', 'standard', 'apple', 'doi', 'listing', 'isbn']
      .filter(field => record[field]).map(field => field + ':' + record[field]);
    const existing = ids.map(id => byId.get(id)).find(Boolean) || matches.find(item => compatible(item, record));
    if (!existing) {
      const book = { ...record, pdfs: record.pdfs ? [...record.pdfs] : record.id ? [record.id] : [] };
      book.alternates = [...new Set([record.archiveEpub, ...(record.alternates || [])].filter(Boolean))];
      for (const id of ids) byId.set(id, book);
      matches.push(book);
      byTitle.set(key, matches);
      books.push(book);
      continue;
    }
    for (const id of ids) byId.set(id, existing);
    for (const id of record.pdfs || (record.id ? [record.id] : [])) {
      if (!existing.pdfs.includes(id)) existing.pdfs.push(id);
    }
    for (const id of [record.archiveEpub, ...(record.alternates || [])]) {
      if (id && !existing.alternates.includes(id)) existing.alternates.push(id);
    }
    if (!existing.seriesLabel && ((!existing.work && (record.work || (record.apple && !existing.apple))) ||
        (record.work && existing.work && (record.readers || 0) > (existing.readers || 0)))) {
      if (record.work) {
        existing.work = record.work;
        existing.cover = record.cover || existing.cover;
        existing.editions = record.editions || existing.editions;
      }
      existing.title = record.title;
      existing.author = record.author || existing.author;
      existing.year = record.year || existing.year;
    }
    if (record.order != null) existing.order = record.order;
    if (record.related) existing.related = true;
    if (record.seriesNumber) existing.seriesNumber = record.seriesNumber;
    if (record.readers) existing.readers = Math.max(existing.readers || 0, record.readers);
    for (const field of ['id', 'author', 'editions', 'year', 'cover', 'isbn', 'work', 'listing', 'gutenberg', 'standard', 'epub', 'archiveEpub', 'apple', 'art', 'doi', 'overdrive', 'omnibus']) {
      if (!existing[field] && record[field]) existing[field] = record[field];
    }
  }
  return books;
}

// Keep relevance independent of which catalog returned first. Apply the same
// order after merging another page or replacing provisional download results.
export function rankBooks(books, query, field = 'all') {
  query = searchText(query);
  const term = words(query).join(' ');
  const requested = words(query).filter(word => word !== 'by');
  const scores = new Map();
  for (const book of books) {
    const title = titleKey(book.title);
    const author = words(String(book.author || '').split(/[;&]/)[0]);
    const tokens = title.split(' ');
    const hasTitle = tokens.every(word => requested.includes(word));
    const hasAuthor = requested.some(word => author.includes(word) && !tokens.includes(word));
    const complete = requested.every(word => tokens.includes(word) || author.includes(word));
    let relevance = 0;
    if (term && field !== 'isbn') {
      if (field !== 'author' && title.replace(/^the /, '') === term.replace(/^the /, '')) relevance = 100;
      else if (field === 'all' && hasTitle && hasAuthor && complete) relevance = 95;
      else if (field !== 'title' && requested.length && requested.every(word => author.includes(word))) relevance = 85;
      else if (field !== 'author' && title.startsWith(term + ' ')) relevance = 75;
      else if (field !== 'author' && (' ' + title + ' ').includes(' ' + term + ' ')) relevance = 65;
      else if (complete) relevance = 55;
      else relevance = 40 * requested.filter(word => tokens.includes(word) || author.includes(word)).length / Math.max(1, requested.length);
    }
    if (book.related && (field === 'all' || field === 'title')) {
      // Give the series author priority over unrelated books with the same name.
      relevance = relevance === 100 ? 114 : book.seriesNumber ? 110 - Math.min(4, book.seriesNumber / 4)
        : book.readers >= 100 ? 101 : Math.max(relevance, 89);
    }
    if (book.order != null) relevance = 140 - book.order;
    const formats = Number(Boolean(book.pdfs?.length)) + Number(Boolean(book.epub || book.archiveEpub || book.standard));
    const corroboration = [book.work, book.apple, book.gutenberg, book.standard, book.id, book.listing, book.doi].filter(Boolean).length;
    const popularity = Math.min(60, Math.log2(1 + (book.readers || 0)) * 4) +
      Math.min(30, Math.log2(1 + (book.editions || 0)) * 4);
    const catalog = (book.work ? 12 : 0) + (book.cover || book.art ? 6 : 0);
    const quality = catalog + formats * 3 + corroboration * 2 + popularity + Number(Boolean(book.author));
    scores.set(book, relevance * 150 + quality);
  }
  return books.sort((a, b) => scores.get(b) - scores.get(a));
}
