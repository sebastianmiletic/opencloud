import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeSearchTitles, rankSearchTitles, searchCollectionId } from '../js/search-ranking.js';

test('a Star Wars episode outranks its making-of when the query omits the episode number', () => {
  const documentary = { title: 'The Making of Star Wars - Revenge of the Sith', popularity: 99 };
  const film = { title: 'Star Wars: Episode III - Revenge of the Sith', popularity: 1 };
  assert.equal(rankSearchTitles([documentary, film], 'star wars revenge of the sith')[0], film);
  assert.equal(rankSearchTitles([documentary, film], 'the making of star wars revenge of the sith')[0], documentary);
});


test('a broad Star Wars search leads with the main films including titles without the franchise in their names', () => {
  const films = [
    { id: 1891, title: 'The Empire Strikes Back', media_type: 'movie' },
    { id: 1892, title: 'Return of the Jedi', media_type: 'movie' },
    { id: 11, title: 'Star Wars', media_type: 'movie' },
    { id: 123, title: 'Star Wars Holiday Special', vote_count: 99999, media_type: 'movie' },
    { id: 1891, name: 'Star Wars: The Clone Wars', media_type: 'tv' }
  ];
  assert.equal(searchCollectionId('Star Wars'), 10);
  assert.equal(searchCollectionId('Star Wars Holiday Special'), null);
  assert.deepEqual(rankSearchTitles(films, 'star wars').slice(0, 3).map(item => item.id), [11, 1891, 1892]);
  assert.equal(rankSearchTitles(films, 'star wars holiday special')[0].id, 123);
  assert.deepEqual(mergeSearchTitles([films[0]], [films[0], films[1]]), films.slice(0, 2));
});

test('genre search uses distinct film and TV filters and keeps anime scoped to Japanese animation', async () => {
  const { searchGenre, genreDiscoverParams } = await import('../js/genre-search.js');
  for (const type of ['movie', 'tv']) {
    assert.deepEqual(genreDiscoverParams(searchGenre('Anime'), type), {
      with_genres: 16, with_original_language: 'ja'
    });
    assert.deepEqual(genreDiscoverParams(searchGenre('Comedy'), type), { with_genres: 35 });
  }
  assert.deepEqual(genreDiscoverParams(searchGenre('fantasy movies'), 'movie'), { with_genres: 14 });
  assert.equal(genreDiscoverParams(searchGenre('fantasy movies'), 'tv'), null);
  assert.deepEqual(genreDiscoverParams(searchGenre('Sci-Fi & Fantasy'), 'tv'), { with_genres: 10765 });
  assert.deepEqual(genreDiscoverParams(searchGenre('horror TV shows'), 'tv'), { with_keywords: '315058|325319' });
  assert.equal(searchGenre('American Horror Story'), null);
});
