import test from 'node:test';
import assert from 'node:assert/strict';
import { recentBooks, readerPrefix } from '../js/reading-history.js';
import { recordPages } from '../js/reader-layout.js';

const user = { id: 'reader' };
const prefix = readerPrefix(user) + '/api/books/';
const pages = Array.from({ length: 10 }, (_, i) => i + 1);
const book = { title: 'Emma', page: 10, time: 50, seen: pages, percent: 5, work: '/works/OL1W' };
function storage(rows) {
  return { length: Object.keys(rows).length, key: i => Object.keys(rows)[i], getItem: key => JSON.stringify(rows[key]) };
}

test('the tenth distinct page qualifies and neither jumps nor backtracking count twice', () => {
  assert.deepEqual(recordPages([1], [1, 10, 10]), [1, 10]);
  const nine = recordPages([], pages.slice(0, 9));
  const list = seen => recentBooks(user, storage({ [prefix + 'emma/pdf']: { ...book, seen } }));
  assert.equal(list([...nine, 9]).length, 0);
  assert.equal(list(recordPages(nine, [10, 11]))[0].location, 'Page 10');
  assert.equal(recordPages(pages, [20]).length, 10);
  assert.deepEqual(recordPages(['1:0'], ['1:0', '1:1', '2:0']), ['1:0', '1:1', '2:0']);
});

test('resume is scoped to the active account and opens the latest qualifying format once per work', () => {
  const list = recentBooks(user, storage({
    [prefix + 'emma/pdf']: book,
    [prefix + 'gutenberg/158/epub']: { ...book, alternate: 'jane-austen/emma', time: 85, page: 4, leaf: 6 },
    [prefix + 'another/pdf']: { ...book, work: 'other', time: 10 },
    [prefix + '../elsewhere/pdf']: { ...book, work: 'invalid' },
    [readerPrefix({ id: 'reader2' }) + '/api/books/b/pdf']: { ...book, work: 'private' }
  }));
  assert.deepEqual(list.map(entry => entry.id), ['/works/OL1W', 'other']);
  assert.equal(list[0].location, 'Section 4 · Page 6');
  assert.equal(list[0].url, '/api/books/gutenberg/158/epub?alternate=jane-austen%2Femma');
  assert.equal(list[0].key, prefix + 'gutenberg/158/epub');
});

test('legacy positions, corrupted data and unavailable storage do not disrupt Continue', () => {
  assert.deepEqual(recentBooks(user, storage({ [prefix + 'old/pdf']: { page: 40 } })), []);
  assert.deepEqual(recentBooks(user, { get length() { throw new Error('private'); } }), []);
  assert.deepEqual(recentBooks(user, { length: 1, key: () => prefix + 'bad/pdf', getItem: () => '{' }), []);
});
