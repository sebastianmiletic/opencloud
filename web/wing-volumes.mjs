// The Archive records are collections. Never substitute another volume when a
// requested file disappears, even when its format matches.
const titles = ['The Dragonet Prophecy', 'The Lost Heir', 'The Hidden Kingdom', 'The Dark Secret',
  'The Brightest Night', 'Moon Rising', 'Winter Turning', 'Escaping Peril', 'Talons of Power',
  'Darkness of Dragons', 'The Lost Continent', 'The Hive Queen', 'The Poison Jungle',
  'The Dangerous Gift', 'The Flames of Hope', 'The Hybrid Prince'];
const novels = [763513705, 771610331, 763525259, 763677127, 784461363, 881605662,
  948945682, 1005245025, 1125195787, 1181568565, 1276764341, 1377437251, 1434360528,
  1488807862, 1564014189, 6745417510];
const graphics = [1245940508, 1377435721, 1450855193, 1510843103, 1559133466, 1622726101,
  6447083878, 6480353307, 6743951398];
const collections = new Map();
const records = [];
for (const graphic of [false, true]) {
  const ids = graphic ? graphics : novels;
  ids.forEach((apple, index) => {
    const n = index + 1;
    const id = 'oc-wof-' + (graphic ? 'graphic-' : 'novel-') + n;
    const archive = !graphic ? '10-darkness-of-dragons' : n === 9
      ? 'talons-of-power-graphic-novel-9-wings-of-fire_202606' : 'wings-of-fire-graphic-novels';
    const stem = !graphic ? n + ' ' + (n === 15 ? 'Flames of Hope' : titles[index])
      : n === 9 ? 'Talons of Power - Graphic Novel 9 - Wings of Fire'
      : n + (n === 7 ? ' -' : ' - ') + 'Wings of Fire ' + titles[index];
    // Volume 9 also has a smaller image-preserving PDF of the same spreads.
    collections.set(id, { archive, stem, compact: graphic && n === 9 });
    records.push({ title: titles[index] + (graphic ? ' (Graphic Novel)' : ''), author: 'Tui T. Sutherland',
      seriesLabel: 'Wings of Fire · ' + (graphic ? 'Graphic novel ' : 'Book ') + n,
      graphic, apple, id, archive, pdfs: [id], archiveEpub: id, volume: n });
  });
}

export const collectionFile = id => collections.get(id);

export function wingsOfFire(term) {
  if (!/^(?:wings of fire|wof)(?: |$)/.test(term)) return [];
  const graphic = /graphic|comic/.test(term);
  const suffix = term.replace(/^(?:wings of fire|wof)/, '')
    .replace(/\b(?:series|books?|volumes?|vol|novels?|graphics?|comics?)\b/g, '')
    .trim().replace(/\s+/g, ' ').replace(/^the /, '');
  return records.filter(book => (!graphic || book.graphic) && (!suffix || suffix === String(book.volume) ||
    suffix === titles[book.volume - 1].toLowerCase().replace(/^the /, '')))
    .map(book => ({ ...book, order: book.volume - 1 + (book.graphic && !graphic ? novels.length : 0) }));
}

// Some library entries credit the adapter, or put the format before the
// title. Only fold known credits and unambiguous single-volume labels.
export function wingEdition(book, series) {
  if (!book.work || !series[0]?.seriesLabel ||
      !/sutherland|barry deutsch|mike holmes|^wings of fire graphic novel$/i.test(book.author)) return book;
  const name = book.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const graphic = /graphic novel/.test(name) || /graphic novel/i.test(book.subtitle) ||
    series.every(volume => volume.graphic);
  const key = name.replace(/^wings of fire /, '').replace(/\bgraphic novel\b/g, '')
    .trim().replace(/^the /, '');
  const match = series.find(volume => volume.graphic === graphic &&
    (key === titles[volume.volume - 1].toLowerCase().replace(/^the /, '') || key === 'book ' + volume.volume));
  return match ? { ...book, title: match.title, author: match.author } : book;
}
