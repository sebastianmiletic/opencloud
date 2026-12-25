// Read public listing metadata only. Never forward page markup, cookies or file URLs.
function plain(value = '') {
  return value.replace(/<[^>]*>/g, '').replace(/&(amp|quot|lt|gt|apos|#039|#39|nbsp);/g,
    (_, key) => ({ amp: '&', quot: '"', lt: '<', gt: '>', apos: "'", '#039': "'", '#39': "'", nbsp: ' ' })[key])
    .replace(/\s+/g, ' ').trim().slice(0, 350);
}

export function indexResults(html, page) {
  const books = [];
  for (const row of html.split('<div class="resItemBox resItemBoxBooks').slice(1, 31)) {
    const record = row.split('</h3>')[0];
    const match = record.match(/<h3 itemprop="name">\s*<a href="\/book\/([\w-]{1,240})"[^>]*>([\s\S]*?)<\/a>/);
    if (!match || !plain(match[2])) continue;
    const authors = row.match(/<div class="authors">([\s\S]*?)<\/div>/)?.[1];
    books.push({
      listing: match[1], title: plain(match[2]), author: plain(authors),
      year: row.match(/property_year">[\s\S]{0,180}?>(\d{4})<\/div>/)?.[1],
      isbn: record.match(/data-isbn="(\d{9}[0-9X]|\d{13})"/)?.[1]
    });
  }
  if (!books.length) throw new Error('No usable index records');
  return { books, total: null, source: 'index', next: html.includes('/s?page=' + (page + 1) + '&') };
}
