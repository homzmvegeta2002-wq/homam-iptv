import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSeriesInfo } from '../src/data/xtream-normalize.js';
import {
  computeEpisodeWindow,
  resolveRestoredSeasonIndex,
  findEpisodeIndex,
} from '../src/ui/views/series-detail-view.js';
import { createStorageAdapter, createMemoryStorage } from '../src/platform/storage.js';
import { createCredentialStore } from '../src/data/credential-store.js';
import { createXtreamSession } from '../src/data/xtream-session.js';
import { createFakeMediaAdapter } from '../src/playback/fake-media-adapter.js';
import { createLivePlaybackService } from '../src/playback/live-playback-service.js';

// Phase 7 tests: normalization + pure detail helpers + service-level
// episode playback through the REAL session/resolver with a
// FakeMediaAdapter (synthetic credentials only, no DOM, no streams).

const CREDS = { serverUrl: 'https://panel.example.com:8080', username: 'alice', password: 'synthetic-pw' };

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeService({ resolver } = {}) {
  const credentialStore = createCredentialStore(createStorageAdapter(createMemoryStorage()));
  const client = {
    fetchAccountAndCategories: async () => ({
      account: { username: 'alice', auth: true },
      categories: { live: [], vod: [], series: [] },
      categoryErrors: {},
    }),
    getLiveStreams: async () => [],
    getVodStreams: async () => [],
    getSeriesList: async () => [],
    getSeriesInfo: async () => ({ info: null, seasons: [] }),
  };
  const session = createXtreamSession({ client, credentialStore });
  const adapter = createFakeMediaAdapter();
  const service = createLivePlaybackService({ session, adapter, resolver });
  return { session, credentialStore, adapter, service, controller: service.controller };
}

const EPISODE = { episodeId: '901', episodeNum: '1', title: 'Pilot', containerExtension: 'mkv', duration: '45:00' };
const openArgs = (episodeOverrides = {}) => ({
  seriesId: '77',
  season: { seasonNumber: 1 },
  episode: { ...EPISODE, ...episodeOverrides },
});

test('F4: duplicate episode IDs within a season keep the first occurrence only', () => {
  const detail = normalizeSeriesInfo({
    info: { series_id: 77, name: 'S' },
    seasons: [{
      name: 'Season 1', season_number: 1,
      episodes: [
        { id: 901, episode_num: 1, title: 'First', container_extension: 'mkv' },
        { id: 901, episode_num: 1, title: 'Duplicate Row', container_extension: 'mp4' },
        { id: 902, episode_num: 2, title: 'Second' },
      ],
    }, {
      name: 'Season 2', season_number: 2,
      episodes: [{ id: 901, episode_num: 1, title: 'Same ID other season', container_extension: 'avi' }],
    }],
  });
  const s1 = detail.seasons.find((s) => s.seasonNumber === 1);
  assert.equal(s1.episodes.length, 2);
  assert.equal(s1.episodes[0].title, 'First'); // first wins, not merged
  assert.equal(s1.episodes[0].containerExtension, 'mkv');
  // Same ID in a different season is a distinct episode and survives:
  const s2 = detail.seasons.find((s) => s.seasonNumber === 2);
  assert.equal(s2.episodes.length, 1);
  assert.equal(s2.episodes[0].episodeId, '901');
});

test('F5: numeric durations normalize safely alongside strings', () => {
  const detail = normalizeSeriesInfo({
    info: { series_id: 1, name: 'S' },
    seasons: [{
      name: 'Season 1', season_number: 1,
      episodes: [
        { id: 1, episode_num: 1, title: 'Num', info: { duration: 2520 } },
        { id: 2, episode_num: 2, title: 'Str', info: { duration: '45:00' } },
        { id: 3, episode_num: 3, title: 'NaN', duration: NaN },
        { id: 4, episode_num: 4, title: 'Negative', duration: -5 },
      ],
    }],
  });
  assert.deepEqual(detail.seasons[0].episodes.map((e) => e.duration), ['2520', '45:00', null, null]);
});

test('F3: episode window paging math (boundaries, >40 totals, clamping)', () => {
  assert.deepEqual(computeEpisodeWindow(0, 0), { start: 0, end: 0, hasPrev: false, hasNext: false });
  assert.deepEqual(computeEpisodeWindow(40, 0), { start: 0, end: 40, hasPrev: false, hasNext: false });
  assert.deepEqual(computeEpisodeWindow(41, 0), { start: 0, end: 40, hasPrev: false, hasNext: true });
  assert.deepEqual(computeEpisodeWindow(41, 40), { start: 40, end: 41, hasPrev: true, hasNext: false });
  assert.deepEqual(computeEpisodeWindow(205, 80), { start: 80, end: 120, hasPrev: true, hasNext: true });
  // Unaligned start snaps to its page; out-of-range start clamps to last page:
  assert.deepEqual(computeEpisodeWindow(205, 87).start, 80);
  assert.deepEqual(computeEpisodeWindow(205, 9999), { start: 200, end: 205, hasPrev: true, hasNext: false });
});

test('F1: season restoration by number, then name, then default; episode lookup by ID', () => {
  const seasons = [
    { name: 'Specials', seasonNumber: null, episodes: [] },
    { name: 'Season 1', seasonNumber: 1, episodes: [{ episodeId: 'a' }, { episodeId: 'b' }] },
    { name: 'Season 2', seasonNumber: 2, episodes: [{ episodeId: 'c' }] },
  ];
  assert.equal(resolveRestoredSeasonIndex(seasons, { seasonNumber: 2 }), 2);
  assert.equal(resolveRestoredSeasonIndex(seasons, { seasonNumber: 99, seasonName: 'Season 1' }), 1); // deleted number → name
  assert.equal(resolveRestoredSeasonIndex(seasons, { seasonNumber: 99, seasonName: 'Gone' }), 0);
  assert.equal(resolveRestoredSeasonIndex(seasons, {}), 0);
  assert.equal(resolveRestoredSeasonIndex([], { seasonNumber: 1 }), 0);
  assert.equal(findEpisodeIndex(seasons[1], 'b'), 1);
  assert.equal(findEpisodeIndex(seasons[1], 'missing'), -1);
  assert.equal(findEpisodeIndex(null, 'b'), -1);
  assert.equal(findEpisodeIndex(seasons[1], null), -1);
});

test('episode playback: valid source loads READY and plays (episode ID in resolver path)', async () => {
  const { session, service, controller, adapter } = makeService();
  await session.connect(CREDS, { remember: false });

  assert.equal(await service.openSeriesEpisode(openArgs()), true);
  assert.equal(controller.getState(), 'READY');
  assert.equal(controller.getSnapshot().contentType, 'series-episode');
  assert.equal(controller.getSnapshot().contentId, '901');
  assert.ok(adapter.getSource().endsWith('/901.mkv'));
  assert.equal(adapter.getSource().includes('/77.'), false); // seriesId never used as provider id

  assert.equal(await controller.play(), true);
  assert.equal(controller.getState(), 'PLAYING');
  assert.equal(controller.pause(), true);
  assert.equal(controller.getState(), 'PAUSED');
  assert.equal(await controller.resume(), true);
  service.stop();
  assert.equal(controller.getState(), 'STOPPED');
  assert.equal(adapter.getSource(), null);
});

test('missing/invalid container fails safely — no guessed extension', async () => {
  const { session, service, controller, adapter } = makeService();
  await session.connect(CREDS, { remember: false });

  await assert.rejects(
    service.openSeriesEpisode(openArgs({ containerExtension: null })),
    (e) => e.code === 'VALIDATION',
  );
  assert.equal(controller.getState(), 'ERROR');
  assert.equal(adapter.getSource(), null);

  await assert.rejects(
    service.openSeriesEpisode(openArgs({ containerExtension: '../evil' })),
    (e) => e.code === 'VALIDATION',
  );
  assert.equal(adapter.getSource(), null);

  await assert.rejects(
    service.openSeriesEpisode({ seriesId: '77', season: { seasonNumber: 1 }, episode: { title: 'No ID' } }),
    (e) => e.code === 'VALIDATION',
  );
});

test('disconnected session surfaces AUTH_REQUIRED for episodes', async () => {
  const { service, controller, adapter } = makeService();
  await assert.rejects(service.openSeriesEpisode(openArgs()), (e) => e.code === 'AUTH_REQUIRED');
  assert.equal(controller.getSnapshot().errorCode, 'AUTH_REQUIRED');
  assert.equal(adapter.getSource(), null);
});

test('episode switching is atomic; stale resolution cannot win', async () => {
  const gate = deferred();
  let gated = true;
  const { session, service, controller, adapter } = makeService({
    resolver: {
      async resolve(source) {
        if (gated) {
          gated = false;
          return gate.promise;
        }
        return Object.freeze({ url: `https://panel.example.com/series/x/y/${source.providerId}.${source.containerExtension}` });
      },
    },
  });
  await session.connect(CREDS, { remember: false });

  const stale = service.openSeriesEpisode(openArgs());
  const fresh = service.openSeriesEpisode(openArgs({ episodeId: '902', episodeNum: '2', title: 'Second' }));
  assert.equal(await fresh, true);
  assert.equal(controller.getSnapshot().contentId, '902');

  gate.resolve(Object.freeze({ url: 'https://panel.example.com/series/x/y/901.mkv' }));
  assert.equal(await stale, false);
  assert.equal(controller.getSnapshot().contentId, '902');
  assert.ok(adapter.getSource().endsWith('/902.mkv'));
});

test('logout during episode playback and pending resolution poisons both', async () => {
  const gate = deferred();
  let gated = false;
  const { session, service, controller, adapter } = makeService({
    resolver: {
      async resolve(source) {
        if (gated) return gate.promise;
        return Object.freeze({ url: `https://panel.example.com/series/x/y/${source.providerId}.${source.containerExtension}` });
      },
    },
  });
  await session.connect(CREDS, { remember: true });
  await service.openSeriesEpisode(openArgs());
  await controller.play();
  assert.equal(controller.getState(), 'PLAYING');

  session.logout();
  assert.equal(controller.getState(), 'STOPPED');
  assert.equal(adapter.getSource(), null);

  await session.connect(CREDS, { remember: false });
  gated = true;
  const pending = service.openSeriesEpisode(openArgs({ episodeId: '903', episodeNum: '3', title: 'Third' }));
  session.logout();
  gate.resolve(Object.freeze({ url: 'https://panel.example.com/series/x/y/903.mkv' }));
  assert.equal(await pending, false);
  assert.equal(controller.getState(), 'STOPPED');
  assert.equal(adapter.getSource(), null);
});

test('network error surfaces safely and user-driven reopen succeeds', async () => {
  const { session, service, controller, adapter } = makeService();
  await session.connect(CREDS, { remember: false });
  await service.openSeriesEpisode(openArgs());
  await controller.play();

  adapter.simulateError({ code: 2 });
  assert.equal(controller.getState(), 'ERROR');
  assert.equal(controller.getSnapshot().errorCode, 'NETWORK');
  assert.equal(controller.getSnapshot().errorMessage.includes('panel.example.com'), false);

  assert.equal(await service.openSeriesEpisode(openArgs()), true);
  assert.equal(await controller.play(), true);
  assert.equal(controller.getState(), 'PLAYING');
});

test('ended event and buffering transitions hold for episodes', async () => {
  const { session, service, controller, adapter } = makeService();
  await session.connect(CREDS, { remember: false });
  await service.openSeriesEpisode(openArgs());
  await controller.play();
  adapter.simulateWaiting();
  assert.equal(controller.getState(), 'BUFFERING');
  adapter.simulatePlaying();
  assert.equal(controller.getState(), 'PLAYING');
  adapter.simulateEnded();
  assert.equal(controller.getState(), 'ENDED');
});

test('snapshots never expose episode URLs or credentials', async () => {
  const { session, service, controller } = makeService();
  await session.connect(CREDS, { remember: false });
  await service.openSeriesEpisode(openArgs());
  await controller.play();
  const serialized = JSON.stringify(controller.getSnapshot());
  assert.equal(serialized.includes(CREDS.password), false);
  assert.equal(serialized.includes('panel.example.com'), false);
  assert.equal(serialized.includes('/series/'), false);
  assert.equal(serialized.includes('.mkv'), false);
});
