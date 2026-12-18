import assert from 'node:assert/strict';
import test from 'node:test';
import { hasTitanDub, titanDubQuery } from '../js/search-ranking.js';
test('English dub searches resolve to the TV series only', () => {
  for (const q of ['Attack on Titan (English Dub)', 'AOT English', 'English dubbed Attack on Titan', 'Shingeki no Kyojin dub']) assert.ok(titanDubQuery(q));
  assert.equal(titanDubQuery('Attack on Titan live action'), false);
  assert.ok(hasTitanDub('tv', 1429));
  assert.equal(hasTitanDub('movie', 1429), false);
  assert.equal(hasTitanDub('tv', 14290), false);
});
