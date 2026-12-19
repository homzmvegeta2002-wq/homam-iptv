import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStorageAdapter, createMemoryStorage } from '../src/platform/storage.js';
import { createResumeStore, RESUME_STORAGE_KEY, shouldOfferResume } from '../src/data/resume-store.js';
import { createResumeTracker } from '../src/playback/resume-tracker.js';
import { createFakeMediaAdapter } from '../src/playback/fake-media-adapter.js';
import { createNativeMediaAdapter } from '../src/playback/native-media-adapter.js';
import { createPlaybackController } from '../src/playback/playback-controller.js';
import { createXtreamSession } from '../src/data/xtream-session.js';
import { createCredentialStore } from '../src/data/credential-store.js';
import { buildNextEpisodeQueue } from '../src/ui/views/series-detail-view.js';

// Phase 10B offline tests (fake media/elements only, synthetic data).

const VOD_SOURCE = {
  contentType: 'vod',
  providerId: '55',
  title: 'Example Movie',
  categoryId: '9',
  containerExtension: 'mp4',
};
const EP_SOURCE = {
  contentType: 'series-episode',
  providerId: '901',
  seriesId: '77',
  seasonNumber: 1,
  episodeNum: '1',
  title: 'Pilot',
  containerExtension: 'mkv',
};

function memoryResumeStore(options = {}) {
  const adapter = createStorageAdapter(createMemoryStorage());
  return { store: createResumeStore(adapter, options), adapter };
}

test('resume save/get/list: validation, ordering, dedupe by stable key', () => {
  let now = 1000;
  const { store } = memoryResumeStore({ nowFn: () => now });
  assert.equal(store.saveProgress(VOD_SOURCE, 120, 600).saved, true);
  now = 2000;
  assert.equal(store.saveProgress(EP_SOURCE, 300, 2700).saved, true);
  now = 3000;
  assert.equal(store.saveProgress(VOD_SOURCE, 180, 600).saved, true); // same key overwrites

  const list = store.list();
  assert.equal(list.length, 2);
  assert.equal(list[0].providerId, '55'); // newest first
  assert.equal(list[0].positionSeconds, 180);
  assert.equal(list[0].containerExtension, 'mp4');
  assert.equal(store.get({ contentType: 'vod', providerId: '55' }).positionSeconds, 180);
  assert.equal(store.get({ contentType: 'series-episode', seriesId: '77', episodeId: '901' }).episodeId, '901');
  assert.equal(store.get({ contentType: 'vod', providerId: 'missing' }), null);
});

test('resume: too-early positions are not saved; completion removes the record', () => {
  const { store } = memoryResumeStore();
  assert.deepEqual(store.saveProgress(VOD_SOURCE, 5, 600), { saved: false, completed: false });
  assert.equal(store.get({ contentType: 'vod', providerId: '55' }), null);

  assert.equal(store.saveProgress(VOD_SOURCE, 300, 600).saved, true);
  assert.deepEqual(store.saveProgress(VOD_SOURCE, 596, 600), { saved: false, completed: true }); // within tail 15s
  assert.equal(store.get({ contentType: 'vod', providerId: '55' }), null);

  assert.equal(store.saveProgress(VOD_SOURCE, 300, 600).saved, true);
  assert.deepEqual(store.saveProgress(VOD_SOURCE, 570, 600), { saved: false, completed: true }); // 95%
  assert.equal(store.get({ contentType: 'vod', providerId: '55' }), null);
});

test('resume: Live TV is excluded; invalid positions rejected', () => {
  const { store } = memoryResumeStore();
  assert.equal(store.saveProgress({ contentType: 'live', providerId: '101' }, 300, 600).saved, false);
  assert.equal(store.saveProgress(VOD_SOURCE, -1, 600).saved, false);
  assert.equal(store.saveProgress(VOD_SOURCE, NaN, 600).saved, false);
  assert.equal(store.saveProgress(VOD_SOURCE, Infinity, 600).saved, false);
  assert.equal(store.saveProgress({ contentType: 'vod', providerId: 'bad/id' }, 300, 600).saved, false);
  assert.equal(store.list().length, 0);
});

test('resume: corrupt storage is ignored and cleared; unknown duration still saves', () => {
  const adapter = createStorageAdapter(createMemoryStorage());
  const store = createResumeStore(adapter);
  adapter.setItem(RESUME_STORAGE_KEY, '{corrupt');
  assert.deepEqual(store.list(), []);
  assert.equal(adapter.getItem(RESUME_STORAGE_KEY), null);

  adapter.setItem(
    RESUME_STORAGE_KEY,
    JSON.stringify({
      v: 1,
      records: [
        { contentType: 'vod', providerId: '55', positionSeconds: 120, durationSeconds: 'bad', updatedAt: 5 },
        { contentType: 'live', providerId: '101', positionSeconds: 120, updatedAt: 6 },
        { contentType: 'vod', providerId: '56', positionSeconds: -3, updatedAt: 7 },
      ],
    }),
  );
  const fresh = createResumeStore(adapter);
  const loaded = fresh.list();
  assert.equal(loaded.length, 1); // only the valid one survives (duration → null)
  assert.equal(loaded[0].durationSeconds, null);
});

test('resume: bounded at 50 records, newest kept', () => {
  let now = 0;
  const { store } = memoryResumeStore({ nowFn: () => ++now });
  for (let i = 0; i < 55; i += 1) {
    store.saveProgress({ ...VOD_SOURCE, providerId: String(i) }, 100, 600);
  }
  const list = store.list();
  assert.equal(list.length, 50);
  assert.equal(list[0].providerId, '54');
  assert.equal(store.get({ contentType: 'vod', providerId: '0' }), null);
});

test('tracker: saves on progress/pause, removes on ended, never saves live', async () => {
  const adapter = createFakeMediaAdapter();
  const { store } = memoryResumeStore();
  const controller = createPlaybackController({
    adapter,
    resolver: {
      async resolve(source) {
        return Object.freeze({ url: `https://panel.example.com/${source.contentType}/${source.providerId}.x` });
      },
    },
  });
  const tracker = createResumeTracker({ controller, resumeStore: store });
  adapter.setDuration(600);
  adapter.setSeekableRanges([{ start: 0, end: 600 }]);

  // Live first: progress must not be saved.
  assert.equal(await controller.load({ contentType: 'live', providerId: '101' }), true);
  adapter.setPosition(120);
  adapter.simulateTimeUpdate();
  assert.equal(store.list().length, 0);

  // VOD: progress save, pause flush, ended removal.
  assert.equal(await controller.load(VOD_SOURCE), true);
  await controller.play();
  adapter.setPosition(120);
  adapter.simulateTimeUpdate();
  assert.equal(store.get({ contentType: 'vod', providerId: '55' }).positionSeconds, 120);

  adapter.setPosition(200);
  controller.pause(); // PAUSED snapshot flushes (force)
  assert.equal(store.get({ contentType: 'vod', providerId: '55' }).positionSeconds, 200);

  assert.equal(await controller.resume(), true);
  adapter.simulateEnded();
  // Controller ENDED only fires from PLAYING/BUFFERING/PAUSED via event; pause-emitted state:
  assert.equal(store.get({ contentType: 'vod', providerId: '55' }), null);
  tracker.dispose();
  controller.teardown();
});

test('tracker: session logout clears resume records', async () => {
  const credentialStore = createCredentialStore(createStorageAdapter(createMemoryStorage()));
  const client = {
    fetchAccountAndCategories: async () => ({
      account: { username: 'alice', auth: true },
      categories: { live: [], vod: [], series: [] },
      categoryErrors: {},
    }),
  };
  const session = createXtreamSession({ client, credentialStore });
  const adapter = createFakeMediaAdapter();
  const controller = createPlaybackController({
    adapter,
    resolver: { async resolve() { return Object.freeze({ url: 'https://panel.example.com/movie/x/55.mp4' }); } },
  });
  const { store } = memoryResumeStore();
  const tracker = createResumeTracker({ controller, resumeStore: store, session });

  await session.connect({ serverUrl: 'https://panel.example.com', username: 'alice', password: 'synthetic-pw' }, { remember: false });
  await controller.load(VOD_SOURCE);
  adapter.setDuration(600);
  adapter.setSeekableRanges([{ start: 0, end: 600 }]);
  await controller.play();
  adapter.setPosition(150);
  adapter.simulateTimeUpdate();
  assert.notEqual(store.get({ contentType: 'vod', providerId: '55' }), null);

  session.logout();
  assert.equal(store.list().length, 0);
  tracker.dispose();
  controller.teardown();
});

test('tracks (fake adapter): discovery null vs list, selection exclusivity, off', async () => {
  const adapter = createFakeMediaAdapter();
  const controller = createPlaybackController({
    adapter,
    resolver: { async resolve() { return Object.freeze({ url: 'https://panel.example.com/movie/x/55.mp4' }); } },
  });

  // API absent:
  assert.equal(controller.getAudioTracks(), null);
  assert.equal(controller.getTextTracks(), null);
  assert.equal(controller.selectAudioTrack('a1'), false);

  adapter.setAudioTracks([
    { id: 'a1', label: 'Arabic', language: 'ar', enabled: true },
    { id: 'a2', label: 'English', language: 'en', enabled: false },
  ]);
  adapter.setTextTracks([
    { id: 't1', label: 'Arabic subs', language: 'ar', mode: 'disabled' },
    { id: 't2', label: 'English subs', language: 'en', mode: 'disabled' },
  ]);

  const trackEvents = [];
  const unsubscribe = controller.subscribeTracks((info) => trackEvents.push(info));

  assert.equal(controller.getAudioTracks().length, 2);
  assert.equal(controller.selectAudioTrack('a2'), true);
  assert.deepEqual(controller.getAudioTracks().map((t) => t.enabled), [false, true]);
  assert.equal(controller.selectAudioTrack('missing'), false);
  assert.deepEqual(controller.getAudioTracks().map((t) => t.enabled), [false, true]); // unchanged

  assert.equal(controller.selectTextTrack('t2'), true);
  assert.deepEqual(controller.getTextTracks().map((t) => t.mode), ['disabled', 'showing']);
  assert.equal(controller.selectTextTrack('missing'), false);
  assert.equal(controller.selectTextTrack(null), true); // Off
  assert.deepEqual(controller.getTextTracks().map((t) => t.mode), ['disabled', 'disabled']);
  assert.ok(trackEvents.length >= 3); // selections emitted change notifications
  unsubscribe();
  controller.teardown();
});

test('tracks (native adapter over fake element): discovery, selection, absent API', async () => {
  const makeTrackList = (tracks) => ({
    length: tracks.length,
    item: (i) => tracks[i] ?? null,
    addEventListener() {},
    removeEventListener() {},
  });
  const audioTracks = [
    { id: 'a1', label: 'Arabic', language: 'ar', enabled: true },
    { id: 'a2', label: 'English', language: 'en', enabled: false },
  ];
  const textTracks = [
    { id: 't1', label: 'Subs AR', language: 'ar', mode: 'disabled' },
    { id: 't2', label: 'Subs EN', language: 'en', mode: 'disabled' },
  ];
  const element = {
    src: '',
    error: null,
    audioTracks: makeTrackList(audioTracks),
    textTracks: makeTrackList(textTracks),
    listeners: new Map(),
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    },
    play() { return Promise.resolve(); },
    pause() {},
    load() {},
    removeAttribute() {},
  };
  const adapter = createNativeMediaAdapter({ element });
  assert.equal(adapter.getAudioTracks().length, 2);
  assert.equal(adapter.selectAudioTrack('a2'), true);
  assert.deepEqual(audioTracks.map((t) => t.enabled), [false, true]);
  assert.equal(adapter.selectAudioTrack('nope'), false);

  assert.equal(adapter.getTextTracks().length, 2);
  assert.equal(adapter.selectTextTrack('t1'), true);
  assert.deepEqual(textTracks.map((t) => t.mode), ['showing', 'disabled']);
  assert.equal(adapter.selectTextTrack('off'), true);
  assert.deepEqual(textTracks.map((t) => t.mode), ['disabled', 'disabled']);
  adapter.teardown();

  const bare = createNativeMediaAdapter({
    element: {
      src: '', error: null, listeners: new Map(),
      addEventListener() {}, removeEventListener() {}, play() { return Promise.resolve(); }, pause() {}, load() {}, removeAttribute() {},
    },
  });
  assert.equal(bare.getAudioTracks(), null); // API absent ≠ empty
  assert.equal(bare.getTextTracks(), null);
  assert.equal(bare.selectAudioTrack('a1'), false);
  bare.teardown();
});

test('shouldOfferResume: capability-gated, position-bounded decision (11.5B)', () => {
  const record = { positionSeconds: 20 };
  const info = { seekable: true, durationSeconds: 60 };
  assert.equal(shouldOfferResume(record, info), true);
  // Missing/invalid record or capability:
  assert.equal(shouldOfferResume(null, info), false);
  assert.equal(shouldOfferResume({}, info), false);
  assert.equal(shouldOfferResume(record, null), false);
  assert.equal(shouldOfferResume(record, { seekable: false, durationSeconds: 60 }), false);
  assert.equal(shouldOfferResume(record, { seekable: true, durationSeconds: null }), false);
  assert.equal(shouldOfferResume(record, { seekable: true, durationSeconds: Infinity }), false);
  assert.equal(shouldOfferResume(record, { seekable: true, durationSeconds: 0 }), false);
  // Position bounds:
  assert.equal(shouldOfferResume({ positionSeconds: 5 }, info), false); // too early
  assert.equal(shouldOfferResume({ positionSeconds: -1 }, info), false);
  assert.equal(shouldOfferResume({ positionSeconds: NaN }, info), false);
  assert.equal(shouldOfferResume({ positionSeconds: 50 }, info), false); // within 15s tail
  assert.equal(shouldOfferResume({ positionSeconds: 58 }, { seekable: true, durationSeconds: 60 }), false);
  assert.equal(shouldOfferResume({ positionSeconds: 95 }, { seekable: true, durationSeconds: 100 }), false); // 95%
  assert.equal(shouldOfferResume({ positionSeconds: 94 }, { seekable: true, durationSeconds: 100 }), false); // inside 15s tail
  assert.equal(shouldOfferResume({ positionSeconds: 80 }, { seekable: true, durationSeconds: 100 }), true);
});

test('waitForSeekable: resolves on a later progress event, times out cleanly, unsubscribes', async () => {
  const { waitForSeekable } = await import('../src/ui/views/player-view.js');
  const listeners = new Set();
  let seekable = false;
  const controller = {
    getPositionInfo: () => ({ seekable, durationSeconds: seekable ? 60 : null }),
    subscribeProgress(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };

  const pending = waitForSeekable(controller, 500);
  assert.equal(listeners.size, 1);
  seekable = true;
  for (const fn of [...listeners]) fn({ positionSeconds: 0 });
  assert.equal(await pending, true);
  assert.equal(listeners.size, 0);

  // Timeout path (short bound) also cleans up:
  seekable = false;
  const timedOut = await waitForSeekable(controller, 20);
  assert.equal(timedOut, false);
  assert.equal(listeners.size, 0);
});

test('next-episode queue: within season, across boundary, unknown/last → empty', () => {
  const seasons = [
    { name: 'Season 1', seasonNumber: 1, episodes: [
      { episodeId: '1', episodeNum: '1', title: 'One', containerExtension: 'mkv' },
      { episodeId: '2', episodeNum: '2', title: 'Two', containerExtension: 'mkv' },
    ] },
    { name: 'Season 2', seasonNumber: 2, episodes: [
      { episodeId: '3', episodeNum: '1', title: 'Three', containerExtension: 'mp4' },
    ] },
  ];
  assert.deepEqual(buildNextEpisodeQueue(seasons, '77', '1').map((e) => e.episodeId), ['2', '3']);
  assert.deepEqual(buildNextEpisodeQueue(seasons, '77', '2').map((e) => e.episodeId), ['3']);
  assert.deepEqual(buildNextEpisodeQueue(seasons, '77', '3'), []);
  assert.deepEqual(buildNextEpisodeQueue(seasons, '77', 'missing'), []);
  const queue = buildNextEpisodeQueue(seasons, '77', '1');
  assert.equal(queue[1].seasonNumber, 2);
  assert.equal(queue[1].seriesId, '77');
  assert.equal(queue[1].containerExtension, 'mp4');
});
