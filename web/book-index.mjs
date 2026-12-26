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

// Standard Ebooks uses the same slug for the catalog page and EPUB filename.
export const standardSlug = /^[a-z0-9-]+(?:\/[a-z0-9-]+){1,4}$/;

export function standardResults(html) {
  const books = [];
  for (const row of html.split('<li typeof="schema:Book" about="/ebooks/').slice(1, 31)) {
    // Forthcoming books can have a complete catalog page but no EPUB.
    if (/\b(?:not-pd|forthcoming|unreleased)\b/.test(row.split('>', 1)[0])) continue;
    const standard = row.split('"', 1)[0];
    const record = row.split('</li>', 1)[0];
    if (standard.length > 300 || !standardSlug.test(standard)) continue;
    const [title, author] = [...record.matchAll(/<span property="schema:name">([\s\S]*?)<\/span>/g)]
      .map(match => plain(match[1]));
    const cover = record.match(/src="(\/images\/covers\/[a-z0-9_-]+\/[a-f0-9]+\/cover@2x\.jpg)"/)?.[1];
    if (title && author) books.push({ standard, title, author, art: cover && 'https://standardebooks.org' + cover });
  }
  if (!books.length && !html.includes('Browse Standard Ebooks')) throw new Error('Invalid ebook catalog');
  return { books, next: html.includes('rel="next"') };
}

export async function standardFile(slug, fetchImpl, signal) {
  if (slug.length > 300 || !standardSlug.test(slug)) return;
  const url = new URL('https://standardebooks.org/ebooks/' + slug + '/downloads/' + slug.replaceAll('/', '_') + '.epub');
  const options = { redirect: 'error', signal };
  let response = await fetchImpl(url, options);
  // The donation page starts the download via an HTML refresh. Follow only
  // the publisher's token for the same file, never a supplied destination.
  if (response.ok && /^(application\/xhtml\+xml|text\/html)/.test(response.headers.get('content-type'))) {
    const target = (await response.text()).match(/<meta http-equiv="refresh" content="0; url=([^"]+)"/i)?.[1];
    if (!target) return;
    const next = new URL(target, url);
    const token = next.searchParams.get('download-token');
    if (next.origin !== url.origin || next.pathname !== url.pathname || !token || token.length > 256) return;
    url.searchParams.set('download-token', token);
    response = await fetchImpl(url, options);
  }
  if (response.status === 200 && response.headers.get('content-type')?.split(';')[0] === 'application/epub+zip') return response;
  await response.body?.cancel();
}
