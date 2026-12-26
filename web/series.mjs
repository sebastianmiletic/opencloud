import { wingsOfFire } from './wing-volumes.mjs';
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
// Publisher edition identifiers keep artwork tied to individual volumes even
// when a series search only returns boxed sets or translated editions.
const publisherIds = new Map([
  [olympians, [365824737, 365824750, 365824741, 365824753, 365824744]],
  [rings, [1602695461, 1602695831, 1602696018, 1602695647]],
  [court, [1487234733, 1488944272, 1487234674, 1492677284, 1523310944]],
  [throne, [1492495192, 1488792218, 1488792272, 1488792691, 1492673299, 1488793919, 1488791691, 1488792700]],
  [crescent, [1487786913, 1567243846, 6446295680]]
]);
const editions = new Map([['The Hobbit', 1602694961]]);
for (const [titles, ids] of publisherIds) titles.forEach((title, i) => editions.set(title, ids[i]));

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
  const wings = wingsOfFire(term);
  if (wings.length && ['all', 'title'].includes(field)) return wings;
  const match = series.find(([, aliases]) => aliases.includes(term));
  if (field === 'isbn') return [];
  if (!match) {
    if (field === 'author') return [];
    for (const [author, , titles] of series) {
      const title = titles.find(name => editionKey(name) === term);
      if (title) return [{ title, author, order: 0, apple: editions.get(title) }];
    }
    return [];
  }
  const [author, , titles] = match;
  if (field === 'author' && !words(term).every(word => words(author).includes(word))) return [];
  return titles.map((title, order) => ({ title, author, order, apple: editions.get(title) }));
}

// Group the catalog's matches by author instead of assuming the first result
// belongs to the series. Edition subtitles often contain the only series credit.
export function markSeries(books, query) {
  const term = words(query).join(' ').replace(/^the /, '').replace(/ (?:book )?series$/, '');
  if (term.length < 3 || /^\d+$/.test(term)) return;
  const groups = new Map();
  for (const book of books) {
    const allNames = words(book.author?.split(';')[0]);
    const fullNames = allNames.filter(name => name.length > 1);
    const names = fullNames.length >= 2 ? fullNames : allNames;
    if (names.length < 2 || !book.readers) continue;
    const key = names.join(' ');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(book);
  }
  let best, score = 0;
  for (const group of groups.values()) {
    if (group.length < 2 || !group.some(book => book.readers >= 100)) continue;
    const credited = group.filter(book => [book.title, book.editionTitle, book.subtitle].some(value =>
      value && (' ' + titleKey(value) + ' ').includes(' ' + term + ' ')));
    if (!credited.length && (group.length < 4 || !term.includes(' '))) continue;
    const weight = credited.length * 3 + group.reduce((n, book) => n + Math.log10(1 + book.readers), 0);
    if (weight > score) { best = group; score = weight; }
  }
  for (const book of best || []) {
    const numbered = [book.subtitle, book.editionTitle, book.title].find(value =>
      value && titleKey(value).includes(term) && /(?:#|book |vol(?:ume)?\.? )\s*\d+/i.test(value));
    if (book.readers < 30 && !numbered) continue;
    book.related = true;
    if (numbered) book.seriesNumber = Number(numbered.match(/(?:#|book |vol(?:ume)?\.? )\s*(\d+)/i)[1]);
  }
  // The first volume often predates the series label. Only infer it if
  // publication order and readership agree and no explicit book 1 exists.
  const members = best?.filter(book => book.related && book.year) || [];
  if (members.some(book => book.seriesNumber) && !best.some(book => book.seriesNumber === 1)) {
    const first = members.sort((a, b) => b.readers - a.readers)[0];
    if (!first.seriesNumber && members.every(book => first.year <= book.year)) first.seriesNumber = 1;
  }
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
