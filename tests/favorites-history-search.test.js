import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStorageAdapter, createMemoryStorage } from '../src/platform/storage.js';
import { createFavoritesStore, FAVORITES_STORAGE_KEY, MAX_FAVORITES } from '../src/data/favorites-store.js';
import { createHistoryStore, HISTORY_STORAGE_KEY, MAX_HISTORY } from '../src/data/history-store.js';
import { groupSearchResults, MAX_RESULTS_PER_GROUP } from '../src/data/global-search.js';

// Phase A offline tests: synthetic data only, no URLs/secrets.

function makeStorage() {
  return createStorageAdapter(createMemoryStorage());
}

test('favorites: toggle add/remove, duplicate prevention, per-type listing', () => {
  let now = 10;
  const store = createFavoritesStore(makeStorage(), { nowFn: () => now++ });
  const movie = { contentType: 'vod', providerId: '55', title: 'Example Movie', containerExtension: 'mp4' };

  assert.equal(store.has({ contentType: 'vod', providerId: '55' }), false);
  assert.deepEqual(store.toggle(movie), { favorited: true, saved: true });
  assert.equal(store.has({ contentType: 'vod', providerId: '55' }), true);
  // Toggling the same content with different display metadata is a duplicate:
  assert.deepEqual(store.toggle({ ...movie, title: 'Other title' }), { favorited: false, saved: true });
  assert.equal(store.list().length, 0);

  store.toggle(movie);
  store.toggle({ contentType: 'live', providerId: '101', title: 'News HD' });
  store.toggle({ contentType: 'series', seriesId: '77', title: 'Example Series' });
  assert.equal(store.list().length, 3);
  assert.equal(store.list('live')[0].providerId, '101');
  assert.equal(store.list('series')[0].seriesId, '77');
  assert.deepEqual(store.list().map((e) => e.key), ['series:77', 'live:101', 'vod:55']);
});

test('favorites: invalid entries rejected, bounded, corrupt data self-heals', () => {
  const storage = makeStorage();
  const store = createFavoritesStore(storage, { maxEntries: 3, nowFn: (() => { let t = 0; return () => ++t; })() });
  assert.deepEqual(store.toggle({ contentType: 'vod', providerId: 'bad/id' }), { favorited: false, saved: false });
  assert.deepEqual(store.toggle({ contentType: 'radio', providerId: '1' }), { favorited: false, saved: false });
  assert.equal(store.toggle(null).saved, false);

  for (const id of ['1', '2', '3', '4']) store.toggle({ contentType: 'vod', providerId: id });
  assert.equal(store.list().length, 3); // oldest evicted
  assert.equal(store.has({ contentType: 'vod', providerId: '1' }), false);
  assert.equal(store.has({ contentType: 'vod', providerId: '4' }), true);

  storage.setItem(FAVORITES_STORAGE_KEY, '{corrupt');
  const fresh = createFavoritesStore(storage);
  assert.deepEqual(fresh.list(), []);
  assert.equal(storage.getItem(FAVORITES_STORAGE_KEY), null);

  storage.setItem(
    FAVORITES_STORAGE_KEY,
    JSON.stringify({ v: 1, entries: [
      { contentType: 'vod', providerId: '9', url: 'https://panel.example.com/secret' },
      { contentType: 'vod', providerId: '8', title: 'Kept' },
    ] }),
  );
  const reloaded = createFavoritesStore(storage);
  const list = reloaded.list();
  assert.equal(list.length, 2); // unknown url field is NOT copied into normalized records
  assert.equal(list.some((e) => 'url' in e), false);
  assert.equal(FAVORITES_STORAGE_KEY.includes('credential'), false);
});

test('favorites: clearAll empties storage', () => {
  const storage = makeStorage();
  const store = createFavoritesStore(storage);
  store.toggle({ contentType: 'vod', providerId: '55' });
  store.clearAll();
  assert.equal(store.list().length, 0);
  assert.equal(storage.getItem(FAVORITES_STORAGE_KEY), null);
});

test('history: records newest-first, dedupes by identity, bounded', () => {
  let now = 100;
  const store = createHistoryStore(makeStorage(), { maxEntries: 2, nowFn: () => now++ });
  assert.equal(store.record({ contentType: 'live', providerId: '101', title: 'News' }), true);
  assert.equal(store.record({ contentType: 'vod', providerId: '55', title: 'Movie' }), true);
  assert.equal(store.record({ contentType: 'live', providerId: '101', title: 'News HD' }), true);
  const list = store.list();
  assert.equal(list.length, 2);
  assert.equal(list[0].providerId, '101');
  assert.equal(list[0].title, 'News HD'); // re-recorded, moved to top

  store.record({ contentType: 'series-episode', providerId: '901', seriesId: '77', episodeId: '901', seasonNumber: 1, episodeNum: '1', title: 'Pilot' });
  assert.equal(store.list().length, 2); // bounded: oldest evicted
});

test('history: rejects invalid, handles corrupt storage, clearAll', () => {
  const storage = makeStorage();
  const store = createHistoryStore(storage);
  assert.equal(store.record(null), false);
  assert.equal(store.record({ contentType: 'series-episode', providerId: '901' }), false); // needs seriesId
  assert.equal(store.record({ contentType: 'live', providerId: 'bad/id' }), false);

  storage.setItem(HISTORY_STORAGE_KEY, 'not json');
  const fresh = createHistoryStore(storage);
  assert.deepEqual(fresh.list(), []);

  fresh.record({ contentType: 'vod', providerId: '55', title: 'Movie' });
  fresh.clearAll();
  assert.deepEqual(fresh.list(), []);
  assert.equal(storage.getItem(HISTORY_STORAGE_KEY), null);
  assert.ok(MAX_HISTORY > 0);
});

test('global search: empty query, grouping, counts, safe matching, cap', () => {
  const catalogs = {
    live: [{ streamId: '1', name: 'BBC News HD' }, { streamId: '2', name: 'Sports' }],
    vod: [{ streamId: '55', title: 'News Movie' }, { streamId: '56', title: 'Other' }],
    series: [{ seriesId: '77', title: 'Newsroom' }],
  };
  const empty = groupSearchResults('   ', catalogs);
  assert.equal(empty.total, 0);
  assert.deepEqual(empty.groups, { live: [], vod: [], series: [] });

  const news = groupSearchResults('news', catalogs);
  assert.equal(news.total, 3);
  assert.deepEqual(news.groupCounts, { live: 1, vod: 1, series: 1 });
  assert.equal(news.groups.live[0].streamId, '1');

  // Case-insensitive + regex metacharacters are literal:
  assert.equal(groupSearchResults('NEWS', catalogs).total, 3);
  assert.equal(groupSearchResults('.*', catalogs).total, 0);

  const many = Array.from({ length: 100 }, (_, i) => ({ streamId: String(i), name: `Channel ${i}` }));
  assert.equal(groupSearchResults('channel', { live: many }).groups.live.length, MAX_RESULTS_PER_GROUP);
  assert.equal(groupSearchResults('x', {}).total, 0); // missing catalogs are safe
});
