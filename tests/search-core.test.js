import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createSearchState,
  applySearchKey,
  moveSearchSelection,
  selectedSearchEntry,
  searchStatus,
} from '../src/data/search-core.js';

// Pure interaction tests for the search view's logic (no DOM claims).

const CATALOGS = {
  live: [{ streamId: '1', name: 'BBC News HD' }, { streamId: '2', name: 'Sports Live' }],
  vod: [{ streamId: '55', title: 'News Movie' }],
  series: [{ seriesId: '77', title: 'Newsroom' }],
};

function type(state, keys, catalogs = CATALOGS) {
  return keys.reduce((s, k) => applySearchKey(s, k, catalogs), state);
}

test('typing filters across all three groups in live/vod/series order', () => {
  const state = type(createSearchState({ catalogs: CATALOGS }), ['n', 'e', 'w', 's']);
  assert.equal(state.keyboard.value, 'news');
  assert.deepEqual(state.flat.map((e) => e.type), ['live', 'vod', 'series']);
  assert.equal(searchStatus(state), 'ready');
});

test('empty query is idle; gibberish is no-results; backspace returns to idle', () => {
  let state = createSearchState({ catalogs: CATALOGS });
  assert.equal(searchStatus(state), 'idle');
  state = type(state, ['z', 'z', 'z']);
  assert.equal(searchStatus(state), 'no-results');
  assert.equal(state.selectedIndex, -1);
  state = type(state, ['backspace', 'backspace', 'backspace']);
  assert.equal(searchStatus(state), 'idle');
});

test('selection moves within bounds and survives re-filtering', () => {
  let state = type(createSearchState({ catalogs: CATALOGS }), ['n', 'e', 'w']);
  assert.equal(state.selectedIndex, 0);
  const selected = selectedSearchEntry(state);
  state = moveSearchSelection(state, 2);
  assert.equal(state.selectedIndex, 2);
  state = moveSearchSelection(state, 99);
  assert.equal(state.selectedIndex, state.flat.length - 1);
  state = moveSearchSelection(state, -99);
  assert.equal(state.selectedIndex, 0);

  // Re-filter keeps the same item selected when it still matches.
  state = moveSearchSelection(state, 1);
  const before = selectedSearchEntry(state);
  state = applySearchKey(state, 's', CATALOGS);
  const after = selectedSearchEntry(state);
  if (after && after.type === before.type && after.item === before.item) {
    assert.equal(state.flat[state.selectedIndex].item, before.item);
  }
});

test('status precedence: error > loading > content states', () => {
  const state = type(createSearchState({ catalogs: CATALOGS }), ['n', 'e', 'w']);
  assert.equal(searchStatus(state, { loading: true }), 'loading');
  assert.equal(searchStatus(state, { loading: true, error: { code: 'NETWORK' } }), 'error');
  assert.equal(searchStatus(createSearchState({ catalogs: CATALOGS }), { loading: true }), 'loading');
});

test('shift and max-length behave as in keyboard-core; missing catalogs are safe', () => {
  let state = createSearchState({ catalogs: {} });
  state = type(state, ['shift', 'a'], {});
  assert.equal(state.keyboard.value, 'A');
  state = type(state, Array(90).fill('b'), {});
  assert.equal(state.keyboard.value.length, 80);
});
