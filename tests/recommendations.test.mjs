import test from 'node:test';
import assert from 'node:assert/strict';
import { recommendationProfile, crossMediaGenres, curateRecommendations, recommendationsForSeed } from '../js/recommendations.js';

const date = '2026-12-02T01:00:00Z';

test('viewing seeds combine session time and checkpoints without counting seeks or counting the same time twice', () => {
  const { seeds, excluded } = recommendationProfile([
    { tmdb_id: 15, media_type: 'movie', duration_seconds: 180, started_at: date },
    { tmdb_id: 15, media_type: 'movie', duration_seconds: 240, started_at: date },
    { tmdb_id: 22, media_type: 'movie', duration_seconds: 25, started_at: date }
  ], {
    15: { episodes: { movie: { playbackSeconds: 500, watchedRanges: [[0, 306]], updated_at: date } } },
    34: { episodes: { s1e2: { playbackSeconds: 1500, watchedRanges: [[0, 960]], updated_at: date } } },
    22: { mediaType: 'movie', playbackSeconds: 2100, eventName: 'seeked', updated_at: date }
  });
  assert.deepEqual(seeds.map(item => [item.type, item.id, item.seconds]), [['tv',34,960],['movie',15,420]]);
  assert.deepEqual([...excluded], ['movie:15','tv:34']);
  assert.deepEqual(recommendationProfile([], {}).seeds, []);
});

test('a relevant story outranks genre-only popularity with three catalog requests', async () => {
  const paths = [];
  const title = (id, overview, genre_ids = [878, 12]) => ({
    id, title: `Title ${id}`, overview, genre_ids, poster_path: '/art.jpg', vote_average: 8, vote_count: 100
  });
  const fetch = async path => {
    paths.push(path);
    if (path.includes('append_to_response')) return {
      title: 'Space Mission', overview: 'An astronaut is stranded aboard a spaceship.',
      genres: [{id:878},{id:12}], keywords: { keywords: [{id: 10, name: 'space mission'},{id: 11, name: 'alien'}] },
      recommendations: { results: [title(9, 'A superhero travels to distant cities.'), title(3, 'An astronaut stranded in deep space.')] },
      similar: { results: [title(1, 'The watched seed.'), title(4, 'A watched sequel aboard a spaceship.')] }
    };
    return { results: path.includes('/discover/tv') ? [title(8, 'A young hero battles demons.', [16, 10759])] : [] };
  };
  const result = await recommendationsForSeed(fetch, 'https://test.invalid', {type:'movie', id:1}, new Set(['movie:4']));
  assert.equal(paths.length, 3);
  assert.ok(paths.slice(1).every(path => new URL(path).searchParams.get('with_keywords') === '10'));
  assert.equal(result.title, 'Space Mission');
  assert.equal(result.items[0].id, 3);
  assert.ok(!result.items.some(item => [1, 4, 8].includes(item.id)));
});

test('recommendations curate both formats and exclude repeats, unreliable ratings, and unreleased titles', () => {
  const result = (id, fields = {}) => ({ id, title: 'Fixture', poster_path: '/art.jpg', vote_average: 8, vote_count: 110, ...fields });
  const sources = [
    { type: 'movie', strength: 5, items: [result(11),result(12),result(13,{vote_average:4}),result(14,{release_date:'2099-01-01'}),result(16)] },
    { type: 'movie', strength: 3, items: [result(12),result(15,{adult:true}),result(18,{poster_path:null})] },
    { type: 'tv', strength: 0, items: [result(11),result(20)] }
  ];
  const items = curateRecommendations(sources, new Set(['movie:11']), 'movie', 12, new Date(date));
  assert.deepEqual(items.map(item => [item.media_type,item.id]), [['movie',12],['movie',16],['tv',11],['tv',20]]);
  assert.deepEqual(crossMediaGenres([18,878,14], 'tv'),[18,10765]);
  assert.deepEqual(crossMediaGenres([18,10765], 'movie'),[18,878,14]);
});
