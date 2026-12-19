import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  filterByCategory,
  searchItems,
  countByCategory,
  debounce,
  UNCATEGORIZED_KEY,
} from '../src/data/content-filter.js';

const items = [
  { streamId: '1', name: 'BBC News HD', title: 'BBC News HD', categoryId: '3' },
  { streamId: '2', name: 'bbc earth', title: 'bbc earth', categoryId: '4' },
  { streamId: '3', name: 'Star Wars (1977)', title: 'Star Wars (1977)', categoryId: '3' },
  { streamId: '4', name: 'No Category', title: 'No Category', categoryId: null },
];

test('category filter preserves order, string-compares ids, all means everything', () => {
  assert.deepEqual(filterByCategory(items, 'all').map((i) => i.streamId), ['1', '2', '3', '4']);
  assert.deepEqual(filterByCategory(items, null).map((i) => i.streamId), ['1', '2', '3', '4']);
  assert.deepEqual(filterByCategory(items, 3).map((i) => i.streamId), ['1', '3']);
  assert.deepEqual(filterByCategory(items, UNCATEGORIZED_KEY).map((i) => i.streamId), ['4']);
  assert.deepEqual(filterByCategory(items, '999'), []);
  assert.deepEqual(filterByCategory(null, '3'), []);
});

test('search is case-insensitive substring, special chars safe, whitespace collapsed', () => {
  assert.deepEqual(searchItems(items, 'BBC').map((i) => i.streamId), ['1', '2']);
  assert.deepEqual(searchItems(items, 'star  wars').map((i) => i.streamId), ['3']);
  assert.deepEqual(searchItems(items, '(1977)').map((i) => i.streamId), ['3']);
  assert.deepEqual(searchItems(items, '.*').map((i) => i.streamId), []); // literal, not regex
  assert.deepEqual(searchItems(items, '').map((i) => i.streamId), ['1', '2', '3', '4']);
  assert.deepEqual(searchItems(items, '   ').length, 4);
  assert.deepEqual(searchItems(items, 'nomatch'), []);
});

test('search uses custom title getter when provided', () => {
  const rows = [{ id: 1, label: 'Alpha' }, { id: 2, label: 'Beta' }];
  assert.deepEqual(searchItems(rows, 'alp', (r) => r.label).map((r) => r.id), [1]);
});

test('countByCategory buckets uncategorized items', () => {
  const counts = countByCategory(items);
  assert.equal(counts['3'], 2);
  assert.equal(counts['4'], 1);
  assert.equal(counts[UNCATEGORIZED_KEY], 1);
  assert.deepEqual(countByCategory(null), {});
});

test('debounce trailing edge + cancel', async () => {
  const calls = [];
  const debounced = debounce((v) => calls.push(v), 15);
  debounced('a');
  debounced('b');
  debounced('c');
  assert.deepEqual(calls, []);
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(calls, ['c']);

  debounced('x');
  debounced.cancel();
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(calls, ['c']);
});
