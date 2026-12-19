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
import { titanDubUrl } from '../js/titan-dub.js';
test('English audio routes all 87 regular episodes to the correct part', () => {
  const url = (season,episode) => titanDubUrl({id:1429,type:'tv',season,episode});
  const seen = new Set();
  for (const [season,count] of [[1,25],[2,12],[3,22],[4,28]]) {
    for (let ep=1; ep<=count; ep++) {
      assert.match(url(season,ep), /^https:\/\/vidlink\.pro\/anime\/\d+\/\d+\/dub$/);
      seen.add(url(season,ep));
    }
    assert.equal(url(season,count+1),null);
  }
  assert.equal(seen.size,87);
  assert.match(url(3,13), /38524\/1\/dub$/);
  assert.match(url(4,17), /48583\/1\/dub$/);
  assert.equal(url(0,1),null);
});
import { dubSources } from '../js/titan-dub.js';
test('web dub uses AniList numbering, with MAL as a separate backup', () => {
  assert.deepEqual(dubSources(true), ['vidnest', 'arsenal']);
  assert.deepEqual(dubSources(false), ['arsenal']);
  const urls = new Set();
  for (const [season, first, last, id] of [[1,1,25,16498],[2,1,12,20958],[3,1,12,99147],
    [3,13,22,104578],[4,1,16,110277],[4,17,28,131681]]) {
    for (let episode = first; episode <= last; episode++) {
      const context = {id:1429, type:'tv', season, episode};
      const url = titanDubUrl(context, 'vidnest');
      assert.equal(url, `https://vidnest.fun/anime/${id}/${episode-first+1}/dub`);
      assert.equal(titanDubUrl(context, 'platinum'), null);
      assert.equal(titanDubUrl({...context, id: 14290}, 'vidnest'), null);
      urls.add(url);
    }
  }
  assert.equal(urls.size, 87);
});
