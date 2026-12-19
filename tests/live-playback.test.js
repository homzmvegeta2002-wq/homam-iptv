import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStorageAdapter, createMemoryStorage } from '../src/platform/storage.js';
import { createCredentialStore } from '../src/data/credential-store.js';
import { createXtreamSession } from '../src/data/xtream-session.js';
import { createFakeMediaAdapter } from '../src/playback/fake-media-adapter.js';
import { createLivePlaybackService } from '../src/playback/live-playback-service.js';

// Phase 5 integration tests through the REAL session + REAL Xtream
// resolver, with a FakeMediaAdapter (no network, no real streams).
// Credentials are synthetic. These tests verify orchestration and
// security behaviour — NOT actual browser/TV media playback.

const CREDS = { serverUrl: 'https://panel.example.com:8080', username: 'alice', password: 'synthetic-pw' };
const CHANNEL_A = { streamId: '101', name: 'News HD', categoryId: '3', logoUrl: null, epgChannelId: 'news', added: null };
const CHANNEL_B = { streamId: '202', name: 'Sports Live', categoryId: '4', logoUrl: null, epgChannelId: null, added: null };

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

test('1-2) channel selection resolves via session credentials and loads to READY', async () => {
  const { session, service, adapter, controller } = makeService();
  await session.connect(CREDS, { remember: false });

  assert.equal(await service.openChannel(CHANNEL_A), true);
  assert.equal(controller.getState(), 'READY');
  assert.equal(controller.getSnapshot().contentType, 'live');
  assert.equal(controller.getSnapshot().contentId, '101');
  // Provisional .m3u8 convention (Phase 5 spike pending): the fake
  // adapter received the resolved URL internally.
  assert.ok(adapter.getSource().endsWith('/101.m3u8'));
  assert.ok(adapter.getSource().startsWith('https://panel.example.com:8080/live/'));
});

test('play / pause / resume / stop through the service controller', async () => {
  const { session, service, controller, adapter } = makeService();
  await session.connect(CREDS, { remember: false });
  await service.openChannel(CHANNEL_A);

  assert.equal(await controller.play(), true);
  assert.equal(controller.getState(), 'PLAYING');
  assert.equal(controller.pause(), true);
  assert.equal(controller.getState(), 'PAUSED');
  assert.equal(await controller.resume(), true);
  assert.equal(controller.getState(), 'PLAYING');

  service.stop();
  assert.equal(controller.getState(), 'STOPPED');
  assert.equal(adapter.getSource(), null);
});

test('3) invalid channel is rejected into ERROR without touching the adapter source', async () => {
  const { session, service, controller, adapter } = makeService();
  await session.connect(CREDS, { remember: false });

  await assert.rejects(service.openChannel({ name: 'No ID' }), (e) => e.code === 'VALIDATION');
  assert.equal(controller.getState(), 'ERROR');
  assert.equal(controller.getSnapshot().errorCode, 'VALIDATION');
  assert.equal(adapter.getSource(), null);

  await assert.rejects(service.openChannel(null), (e) => e.code === 'VALIDATION');
});

test('4) disconnected session surfaces AUTH_REQUIRED (no credential-less resolution)', async () => {
  const { service, controller, adapter } = makeService();
  // Never connected: credentialsProvider yields null.
  await assert.rejects(service.openChannel(CHANNEL_A), (e) => e.code === 'AUTH_REQUIRED');
  assert.equal(controller.getState(), 'ERROR');
  assert.equal(controller.getSnapshot().errorCode, 'AUTH_REQUIRED');
  assert.equal(adapter.getSource(), null);
});

test('5) channel replacement swaps source atomically and resets to READY', async () => {
  const { session, service, controller, adapter } = makeService();
  await session.connect(CREDS, { remember: false });
  await service.openChannel(CHANNEL_A);
  await controller.play();
  assert.equal(controller.getState(), 'PLAYING');

  assert.equal(await service.openChannel(CHANNEL_B), true);
  assert.equal(controller.getState(), 'READY');
  assert.equal(controller.getSnapshot().contentId, '202');
  assert.ok(adapter.getSource().endsWith('/202.m3u8'));
  assert.equal(adapter.getSource().includes('/101.'), false);
});

test('6) concurrent selections: stale resolution cannot overwrite the latest channel', async () => {
  const gate = deferred();
  let first = true;
  const { session, service, controller, adapter } = makeService({
    resolver: {
      async resolve(source) {
        if (first) {
          first = false;
          return gate.promise;
        }
        return Object.freeze({ url: `https://panel.example.com/live/x/y/${source.providerId}.m3u8` });
      },
    },
  });
  await session.connect(CREDS, { remember: false });

  const staleOpen = service.openChannel(CHANNEL_A);
  const freshOpen = service.openChannel(CHANNEL_B);
  assert.equal(await freshOpen, true);
  assert.equal(controller.getSnapshot().contentId, '202');

  gate.resolve(Object.freeze({ url: 'https://panel.example.com/live/x/y/101.m3u8' }));
  assert.equal(await staleOpen, false); // superseded: settled safely
  assert.equal(controller.getSnapshot().contentId, '202');
  assert.ok(adapter.getSource().endsWith('/202.m3u8'));
});

test('7) logout stops playback, clears the source and poisons pending opens', async () => {
  const gate = deferred();
  let gated = false;
  const { session, service, controller, adapter } = makeService({
    resolver: {
      async resolve(source) {
        if (gated) return gate.promise;
        return Object.freeze({ url: `https://panel.example.com/live/x/y/${source.providerId}.m3u8` });
      },
    },
  });
  await session.connect(CREDS, { remember: true });
  await service.openChannel(CHANNEL_A);
  await controller.play();
  assert.equal(controller.getState(), 'PLAYING');

  session.logout();
  assert.equal(controller.getState(), 'STOPPED');
  assert.equal(adapter.getSource(), null);
  assert.equal(controller.getSnapshot().contentId, null);

  // A pending open started before a second logout-invalidation must
  // not resurrect playback afterwards.
  await session.connect(CREDS, { remember: false });
  gated = true;
  const pending = service.openChannel(CHANNEL_B);
  session.logout();
  gate.resolve(Object.freeze({ url: 'https://panel.example.com/live/x/y/202.m3u8' }));
  assert.equal(await pending, false);
  assert.equal(controller.getState(), 'STOPPED');
  assert.equal(adapter.getSource(), null);
});

test('8) media/network errors land in ERROR with safe messages; retry reopens', async () => {
  const { session, service, controller, adapter } = makeService();
  await session.connect(CREDS, { remember: false });
  await service.openChannel(CHANNEL_A);
  await controller.play();

  adapter.simulateError({ code: 2 });
  assert.equal(controller.getState(), 'ERROR');
  const snap = controller.getSnapshot();
  assert.equal(snap.errorCode, 'NETWORK');
  assert.equal(snap.errorMessage.includes('panel.example.com'), false);
  assert.equal(snap.errorMessage.includes(CREDS.password), false);

  // User-driven retry (button in the player view) reopens the channel.
  assert.equal(await service.openChannel(CHANNEL_A), true);
  assert.equal(await controller.play(), true);
  assert.equal(controller.getState(), 'PLAYING');
});

test('9) snapshots never expose resolved URLs or credentials', async () => {
  const { session, service, controller } = makeService();
  await session.connect(CREDS, { remember: false });
  await service.openChannel(CHANNEL_A);
  await controller.play();
  const serialized = JSON.stringify(controller.getSnapshot());
  assert.equal(serialized.includes(CREDS.password), false);
  assert.equal(serialized.includes('panel.example.com'), false);
  assert.equal(serialized.includes('.m3u8'), false);
  assert.equal(serialized.includes('/live/'), false);
});

test('service dispose tears the controller down exactly once', async () => {
  const { session, service, controller, adapter } = makeService();
  await session.connect(CREDS, { remember: false });
  await service.openChannel(CHANNEL_A);
  service.dispose();
  assert.equal(controller.isDisposed(), true);
  assert.equal(adapter.isDisposed(), true);
  assert.equal(adapter.getSource(), null);
  service.dispose(); // safe repeat
});
