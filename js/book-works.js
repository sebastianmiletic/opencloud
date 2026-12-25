export function words(value) {
  return String(value || '').normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '')
    .replace(/&/g, ' and ').replace(/['’]/g, '').match(/[\p{L}\p{N}]+/gu) || [];
}

export function titleKey(title) {
  return words(title.replace(/\s*\[(?:microform|electronic resource)\]/gi, '')
    .replace(/\s*[:(\[]\s*(?:a novel|illustrated|unabridged|annotated|complete and unabridged)\b.*$/i, ''))
    .join(' ');
}

function authorKey(author) {
  const primary = String(author || '').split(/\s*(?:;|&|,?\s*\d{4})/)[0];
  return words(primary).filter(word => word.length > 1 || /[^a-z]/.test(word));
}

function compatible(a, b) {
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
    if (!existing.work && (record.work || (record.apple && !existing.apple))) {
      existing.title = record.title;
      existing.author = record.author || existing.author;
      existing.year = record.year || existing.year;
    }
    for (const field of ['id', 'author', 'year', 'cover', 'isbn', 'work', 'listing', 'gutenberg', 'standard', 'epub', 'archiveEpub', 'apple', 'art', 'doi', 'overdrive']) {
      if (!existing[field] && record[field]) existing[field] = record[field];
    }
  }
  return books;
}
