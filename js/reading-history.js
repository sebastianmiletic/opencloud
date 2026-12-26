export const readerPrefix = user => 'oc_reader_' + (user?.id || 'local') + '_';

// Derive the resume shelf from the same per-edition checkpoints as Books.
export function recentBooks(user, storage) {
  const prefix = readerPrefix(user);
  const works = new Map();
  try {
    storage ||= localStorage;
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key?.startsWith(prefix + '/api/books/')) continue;
      const path = key.slice(prefix.length);
      const format = path.match(/^\/api\/books\/(?:[\w][\w.-]{0,149}|standard\/[a-z0-9-]+(?:\/[a-z0-9-]+){1,4}|gutenberg\/\d+)\/(pdf|epub)$/)?.[1];
      if (!format) continue;
      let row;
      try { row = JSON.parse(storage.getItem(key)); } catch { continue; }
      if (!row?.title || typeof row.title !== 'string' || !Number.isFinite(row.time) ||
          !Array.isArray(row.seen) || new Set(row.seen).size < 10) continue;
      const id = String(row.work || path.slice(0, -format.length));
      if (works.get(id)?.time >= row.time) continue;
      const url = format === 'epub' && path.startsWith('/api/books/gutenberg/') && row.alternate
        ? path + '?alternate=' + encodeURIComponent(row.alternate) : path;
      works.set(id, { id, type: 'book', format, key, url, title: row.title, time: row.time,
        cover: typeof row.cover === 'string' && row.cover.startsWith('https://') ? row.cover : '',
        progress: Math.min(100, Math.max(0, Number(row.percent) || 0)),
        location: format === 'pdf' ? 'Page ' + row.page : 'Section ' + row.page + (row.leaf ? ' · Page ' + row.leaf : '') });
    }
  } catch { /* Private browsing may block local storage. */ }
  return [...works.values()].sort((a, b) => b.time - a.time);
}
