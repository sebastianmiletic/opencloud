import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankSearchTitles } from '../js/search-ranking.js';

test('a Star Wars episode outranks its making-of when the query omits the episode number', () => {
  const documentary = { title: 'The Making of Star Wars - Revenge of the Sith', popularity: 99 };
  const film = { title: 'Star Wars: Episode III - Revenge of the Sith', popularity: 1 };
  assert.equal(rankSearchTitles([documentary, film], 'star wars revenge of the sith')[0], film);
  assert.equal(rankSearchTitles([documentary, film], 'the making of star wars revenge of the sith')[0], documentary);
});
