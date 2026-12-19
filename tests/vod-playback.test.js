import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStorageAdapter, createMemoryStorage } from '../src/platform/storage.js';
import { createCredentialStore } from '../src/data/credential-store.js';
import { createXtreamSession } from '../src/data/xtream-session.js';
import { createFakeMediaAdapter } from '../src/playback/fake-media-adapter.js';
import { createLivePlaybackService } from '../src/playback/live-playback-service.js';
import { normalizeVodStreams } from '../src/data/xtream-normalize.js';

// Phase 6 VOD tests through the REAL session + REAL Xtream resolver
// with a FakeMediaAdapter. No network, no real streams, synthetic
// credentials only. This verifies orchestration/security — not
// actual browser/TV media playback, and not player-view DOM.

const CREDS = { serverUrl: 'https://panel.example.com:8080', username: 'alice', password: 'synthetic-pw' };
const CHANNEL = { streamId: '101', name: 'News HD', categoryId: '3' };
const MOVIE = { streamId: '55', title: 'Example Movie', categoryId: '9', containerExtension: 'mp4', posterUrl: null, rating: '8.0', releaseDate: '2024-01-01', genre: 'Drama' };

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

test('1-3) movie selection → valid VOD source loads READY with container preserved', async () => {
  const { session, service, controller, adapter } = makeService();
  await session.connect(CREDS, { remember: false });

  // Normalized item carries validated container metadata:
  const [normalized] = normalizeVodStreams([
    { stream_id: 55, name: 'Example Movie', category_id: '9', container_extension: 'MP4', rating: 8 },
  ]);
  assert.equal(normalized.containerExtension, 'mp4');

  assert.equal(await service.openVodMovie(normalized), true);
  assert.equal(controller.getState(), 'READY');
  assert.equal(controller.getSnapshot().contentType, 'vod');
  assert.equal(controller.getSnapshot().contentId, '55');
  assert.ok(adapter.getSource().endsWith('/55.mp4'));
  assert.ok(adapter.getSource().startsWith('https://panel.example.com:8080/movie/'));
});

test('5) missing containerExtension is a safe VALIDATION failure — never guessed', async () => {
  const { session, service, controller, adapter } = makeService();
  await session.connect(CREDS, { remember: false });

  await assert.rejects(
    service.openVodMovie({ ...MOVIE, containerExtension: null }),
    (e) => e.code === 'VALIDATION',
  );
  assert.equal(controller.getState(), 'ERROR');
  assert.equal(controller.getSnapshot().errorCode, 'VALIDATION');
  assert.equal(adapter.getSource(), null);
  // No substituted extension was queued onto the adapter:
  assert.equal(adapter.getPlayCalls(), 0);
});

test('6) invalid containerExtension is rejected before resolution', async () => {
  const { session, service, controller, adapter } = makeService();
  await session.connect(CREDS, { remember: false });
  await assert.rejects(
    service.openVodMovie({ ...MOVIE, containerExtension: '../evil' }),
    (e) => e.code === 'VALIDATION',
  );
  assert.equal(controller.getState(), 'ERROR');
  assert.equal(adapter.getSource(), null);
});

test('7-8) disconnected session surfaces AUTH_REQUIRED for VOD too', async () => {
  const { service, controller, adapter } = makeService();
  await assert.rejects(service.openVodMovie(MOVIE), (e) => e.code === 'AUTH_REQUIRED');
  assert.equal(controller.getSnapshot().errorCode, 'AUTH_REQUIRED');
  assert.equal(adapter.getSource(), null);
});

test('9-14) play/pause/resume/stop/ended/buffering through the shared controller', async () => {
  const { session, service, controller, adapter } = makeService();
  await session.connect(CREDS, { remember: false });
  await service.openVodMovie(MOVIE);

  assert.equal(await controller.play(), true);
  assert.equal(controller.getState(), 'PLAYING');
  adapter.simulateWaiting();
  assert.equal(controller.getState(), 'BUFFERING');
  adapter.simulatePlaying();
  assert.equal(controller.getState(), 'PLAYING');

  assert.equal(controller.pause(), true);
  assert.equal(controller.getState(), 'PAUSED');
  assert.equal(await controller.resume(), true);
  assert.equal(controller.getState(), 'PLAYING');

  adapter.simulateEnded();
  assert.equal(controller.getState(), 'ENDED');

  // Replay path: stop then reopen the same movie.
  service.stop();
  assert.equal(controller.getState(), 'STOPPED');
  assert.equal(adapter.getSource(), null);
  assert.equal(await service.openVodMovie(MOVIE), true);
  assert.equal(controller.getState(), 'READY');
});

test('15-17) media/network errors surface safely; retry reopens successfully', async () => {
  const { session, service, controller, adapter } = makeService();
  await session.connect(CREDS, { remember: false });
  await service.openVodMovie(MOVIE);
  await controller.play();

  adapter.simulateError({ code: 2 });
  assert.equal(controller.getState(), 'ERROR');
  assert.equal(controller.getSnapshot().errorCode, 'NETWORK');
  assert.equal(controller.getSnapshot().errorMessage.includes('panel.example.com'), false);
  assert.equal(controller.getSnapshot().errorMessage.includes(CREDS.password), false);

  assert.equal(await service.openVodMovie(MOVIE), true);
  assert.equal(await controller.play(), true);
  assert.equal(controller.getState(), 'PLAYING');
});

test('24) shared controller: live and VOD sources replace each other atomically', async () => {
  const { session, service, controller, adapter } = makeService();
  await session.connect(CREDS, { remember: false });

  await service.openChannel(CHANNEL);
  await controller.play();
  assert.ok(adapter.getSource().endsWith('/101.m3u8'));

  assert.equal(await service.openVodMovie(MOVIE), true);
  assert.equal(controller.getState(), 'READY');
  assert.equal(controller.getSnapshot().contentType, 'vod');
  assert.ok(adapter.getSource().endsWith('/55.mp4'));
  assert.equal(await controller.play(), true);

  // …and back to live still works on the same controller (regression).
  assert.equal(await service.openChannel(CHANNEL), true);
  assert.equal(controller.getSnapshot().contentType, 'live');
  assert.ok(adapter.getSource().endsWith('/101.m3u8'));
});

test('25-26) concurrent movie selections: stale resolution cannot win', async () => {
  const gate = deferred();
  let gated = true;
  const { session, service, controller, adapter } = makeService({
    resolver: {
      async resolve(source) {
        if (gated) {
          gated = false;
          return gate.promise;
        }
        return Object.freeze({ url: `https://panel.example.com/movie/x/y/${source.providerId}.${source.containerExtension}` });
      },
    },
  });
  await session.connect(CREDS, { remember: false });

  const stale = service.openVodMovie(MOVIE);
  const fresh = service.openVodMovie({ ...MOVIE, streamId: '56', title: 'Second Movie' });
  assert.equal(await fresh, true);
  assert.equal(controller.getSnapshot().contentId, '56');

  gate.resolve(Object.freeze({ url: 'https://panel.example.com/movie/x/y/55.mp4' }));
  assert.equal(await stale, false);
  assert.equal(controller.getSnapshot().contentId, '56');
  assert.ok(adapter.getSource().endsWith('/56.mp4'));
});

test('27-28) logout stops VOD playback and poisons a pending VOD resolution', async () => {
  const gate = deferred();
  let gated = false;
  const { session, service, controller, adapter } = makeService({
    resolver: {
      async resolve(source) {
        if (gated) return gate.promise;
        return Object.freeze({ url: `https://panel.example.com/movie/x/y/${source.providerId}.${source.containerExtension}` });
      },
    },
  });
  await session.connect(CREDS, { remember: true });
  await service.openVodMovie(MOVIE);
  await controller.play();
  assert.equal(controller.getState(), 'PLAYING');

  session.logout();
  assert.equal(controller.getState(), 'STOPPED');
  assert.equal(adapter.getSource(), null);
  assert.equal(controller.getSnapshot().contentId, null);

  await session.connect(CREDS, { remember: false });
  gated = true;
  const pending = service.openVodMovie(MOVIE);
  session.logout();
  gate.resolve(Object.freeze({ url: 'https://panel.example.com/movie/x/y/55.mp4' }));
  assert.equal(await pending, false);
  assert.equal(controller.getState(), 'STOPPED');
  assert.equal(adapter.getSource(), null);
});

test('31-33) snapshots expose no VOD URL, host, or credentials', async () => {
  const { session, service, controller } = makeService();
  await session.connect(CREDS, { remember: false });
  await service.openVodMovie(MOVIE);
  await controller.play();
  const serialized = JSON.stringify(controller.getSnapshot());
  assert.equal(serialized.includes(CREDS.password), false);
  assert.equal(serialized.includes('panel.example.com'), false);
  assert.equal(serialized.includes('/movie/'), false);
  assert.equal(serialized.includes('.mp4'), false);
});

test('openSource passes a validated series-episode source through (future Phase 7 seam)', async () => {
  const { session, service, controller } = makeService({
    resolver: {
      async resolve(source) {
        return Object.freeze({ url: `https://panel.example.com/series/x/y/${source.providerId}.${source.containerExtension}` });
      },
    },
  });
  await session.connect(CREDS, { remember: false });
  const loaded = await service.openSource({
    contentType: 'series-episode',
    providerId: '901',
    seriesId: '77',
    seasonNumber: 1,
    episodeNum: '1',
    title: 'Pilot',
    containerExtension: 'mkv',
  });
  assert.equal(loaded, true);
  assert.equal(controller.getSnapshot().contentType, 'series-episode');
});
