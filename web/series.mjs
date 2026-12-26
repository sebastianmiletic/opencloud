import { titleKey, words } from '../js/book-works.js';

// Reading order for series whose individual titles often omit the series name.
// These are discovery records only. File availability always comes from a catalog.
const olympians = ['The Lightning Thief', 'The Sea of Monsters', "The Titan’s Curse",
  'The Battle of the Labyrinth', 'The Last Olympian'];
const rings = ['The Lord of the Rings', 'The Fellowship of the Ring', 'The Two Towers', 'The Return of the King'];
const court = ['A Court of Thorns and Roses', 'A Court of Mist and Fury', 'A Court of Wings and Ruin',
  'A Court of Frost and Starlight', 'A Court of Silver Flames'];
const throne = ['Throne of Glass', 'Crown of Midnight', 'Heir of Fire', 'Queen of Shadows',
  'Empire of Storms', 'Tower of Dawn', 'Kingdom of Ash', 'The Assassin’s Blade'];
const crescent = ['House of Earth and Blood', 'House of Sky and Breath', 'House of Flame and Shadow'];
const series = [
  ['Rick Riordan', ['percy jackson', 'percy jackson and the olympians', 'pjo'], olympians],
  ['J.R.R. Tolkien', ['lord of the rings'], rings],
  ['J.R.R. Tolkien', ['hobbit'], ['The Hobbit']],
  ['Sarah J. Maas', ['sarah j maas', 'sarah maas'], [court[0], throne[0], crescent[0], ...court.slice(1), ...throne.slice(1), ...crescent.slice(1)]],
  ['Sarah J. Maas', ['a court of thorns and roses'], court],
  ['Sarah J. Maas', ['throne of glass'], throne],
  ['Sarah J. Maas', ['crescent city'], crescent]
];

export function seriesBooks(query, field) {
  const term = words(query).join(' ').replace(/^the /, '');
  const match = series.find(([, aliases]) => aliases.includes(term));
  if (field === 'isbn') return [];
  if (!match) {
    if (field === 'author') return [];
    for (const [author, , titles] of series) {
      const title = titles.find(name => editionKey(name) === term);
      if (title) return [{ title, author, order: 0 }];
    }
    return [];
  }
  const [author, , titles] = match;
  if (field === 'author' && !words(term).every(word => words(author).includes(word))) return [];
  return titles.map((title, order) => ({ title, author, order }));
}

// Open Library indexes series and alternate titles. Keep the author's other
// high-confidence hits on that same search even if the series name is absent.
export function markSeries(books, query) {
  if (!query || books.length < 2) return;
  const lead = books[0];
  const author = lead.author?.split(';')[0];
  if (!author || lead.readers < 100) return;
  const sameAuthor = books.filter(b => b.author?.split(';')[0] === author && b.readers >= 30);
  const term = words(query).join(' ').replace(/^the /, '');
  if (!term || term.length < 3) return;
  const named = sameAuthor.some(b => titleKey(b.title).includes(term));
  if (!named && !(sameAuthor.length >= 4 && term.includes(' ') && !/\d/.test(term))) return;
  for (const book of sameAuthor) book.related = true;
}

function editionKey(title) {
  return titleKey(title.replace(/^\s*\d{1,2}[. -]+(?=\D)/, '')).replace(/^the /, '');
}

// Some scans put the author or series after the title instead of filling
// the creator field. Require the whole credit, never a bare title match.
function alternateCredits(book) {
  const credits = [words(book.author.split(';')[0]).join(' ')];
  if (court.includes(book.title) && book.author === 'Sarah J. Maas') credits.push(words(court[0]).join(' '));
  return credits.filter(credit => credit.includes(' ') && credit.length < 60);
}

export function sameVolume(book, edition) {
  const title = editionKey(book.title);
  const candidate = editionKey(edition.title);
  if (title === candidate) return Boolean(edition.author);
  return alternateCredits(book).some(credit =>
    candidate === title + ' ' + credit || candidate === title + ' by ' + credit);
}

// This particular public scan has all three volumes in its table of contents.
// Surface it as a separate, explicitly labelled option for individual titles.
export function trilogyPdf(book) {
  if (rings.slice(1).some(title => editionKey(title) === editionKey(book.title)) &&
      words(book.author).includes('tolkien')) return 'tolkien-j.-the-lord-of-the-rings-harper-collins-ebooks-2010';
}

// Batch missing volume lookups in one request, keeping both title and author
// constraints. Only normalized words can enter the Archive query.
export function volumeSearch(base, candidates) {
  const clauses = [];
  for (const book of candidates) {
    const title = words(book.title).join(' ').replace(/^the /, '');
    const author = words(book.author?.split(';')[0]).at(-1);
    if (!title || title.length > 85 || !author || author.length > 35) continue;
    const credits = alternateCredits(book).map(credit => 'title:"' + credit + '"');
    clauses.push('(title:"' + title + '" AND (' + ['creator:"' + author + '"', ...credits].join(' OR ') + '))');
  }
  if (!clauses.length) return;
  const url = new URL(base);
  url.searchParams.set('q', url.searchParams.get('q') + ' AND (' + clauses.join(' OR ') + ')');
  url.searchParams.set('rows', '80');
  return url;
}
