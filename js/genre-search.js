// TMDB uses separate movie and series genres. Use curated keywords when a
// series category has no dedicated genre, and Japanese animation for anime.
const genres = [
  ['Anime', 'anime|japanese animation', 16, 16, { with_original_language: 'ja' }],
  ['Animation', 'animation|animated|cartoon|cartoons', 16, 16],
  ['Action', 'action', 28, 10759],
  ['Adventure', 'adventure', 12, 10759],
  ['Action & Adventure', 'action and adventure', '28|12', 10759],
  ['Comedy', 'comedy|comedies', 35, 35],
  ['Drama', 'drama', 18, 18],
  ['Fantasy', 'fantasy', 14, 10765],
  ['Science Fiction', 'sci fi|scifi|science fiction', 878, 10765],
  ['Science Fiction & Fantasy', 'sci fi and fantasy|science fiction and fantasy', '878|14', 10765],
  ['Horror', 'horror|scary', 27, null, { with_keywords: '315058|325319' }],
  ['Thriller', 'thriller|suspense', 53, null, { with_keywords: 316362 }],
  ['Mystery', 'mystery|mysteries', 9648, 9648],
  ['Crime', 'crime', 80, 80],
  ['Romance', 'romance|romantic', 10749, null, { with_keywords: 9840 }],
  ['Documentary', 'documentary|documentaries|docuseries', 99, 99],
  ['Family', 'family', 10751, 10751],
  ['Kids', 'kids|children|childrens', 10751, 10762],
  ['History', 'history|historical', 36, null, { with_keywords: 282633 }],
  ['War', 'war|war and politics', 10752, 10768],
  ['Western', 'western', 37, 37],
  ['Music', 'music|musical', 10402, null, { with_keywords: 283297 }],
  ['Sports', 'sports|sport', null, null, { with_keywords: 333328 }],
  ['Superhero', 'superhero|superheroes', null, null, { with_keywords: 9715 }],
  ['Reality TV', 'reality|reality tv', null, 10764],
  ['Talk Shows', 'talk|talk show|talk shows', null, 10767],
  ['Soap Operas', 'soap|soap opera|soap operas', null, 10766],
  ['News', 'news', null, 10763],
  ['TV Movies', 'tv movie|tv movies|television films', 10770, null]
];
const aliases = new Map(genres.flatMap(genre => genre[1].split('|').map(alias => [alias, genre])));

export function searchGenre(query) {
  const term = String(query || '').toLowerCase().trim().replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const topic = term.replace(/^(?:genre\s+|browse\s+|popular\s+|best\s+)+/, '');
  const titleType = /\b(?:tv shows?|shows?|series)\b$/.test(topic) ? 'tv'
    : /\b(?:movies?|films?)\b$/.test(topic) ? 'movie' : null;
  const genre = aliases.get(topic) || aliases.get(topic.replace(/ (?:tv shows?|shows?|series|movies?|films?)$/, ''));
  if (!genre) return null;
  const [label, , movie, tv, options] = genre;
  return { label, titleType, movie, tv, options };
}

export function genreDiscoverParams(genre, type) {
  if (!genre || (genre.titleType && genre.titleType !== type)) return null;
  const id = genre[type];
  const extras = id && genre.options?.with_keywords ? {} : genre.options;
  if (!id && !extras?.with_keywords) return null;
  return { ...(id ? { with_genres: id } : {}), ...extras };
}
