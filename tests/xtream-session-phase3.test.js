import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStorageAdapter, createMemoryStorage } from '../src/platform/storage.js';
import { createCredentialStore } from '../src/data/credential-store.js';
import { createXtreamSession } from '../src/data/xtream-session.js';
import { createXtreamError } from '../src/data/xtream-client.js';

const CREDS = { serverUrl: 'http://panel.example.com:8080', username: 'alice', password: 'synthetic-pw' };

function makeSession(clientOverrides = {}) {
  const credentialStore = createCredentialStore(createStorageAdapter(createMemoryStorage()));
  const calls = { lists: 0 };
  const client = {
    fetchAccountAndCategories: async () => ({
      account: { username: 'alice', auth: true },
      categories: { live: [], vod: [], series: [] },
      categoryErrors: {},
    }),
    getLiveStreams: async () => {
      calls.lists += 1;
      return [{ streamId: '1', name: 'Live One' }];
    },
    getVodStreams: async () => [],
    getSeriesList: async () => [],
    getSeriesInfo: async () => ({ info: { seriesId: '3', title: 'S' }, seasons: [] }),
    ...clientOverrides,
  };
  return { session: createXtreamSession({ client, credentialStore }), credentialStore, calls };
}

test('loadContent caches per session and requires sign-in', async () => {
  const { session, calls } = makeSession();
  await assert.rejects(session.loadContent('live'), (e) => e.code === 'NOT_CONNECTED');
  await session.connect(CREDS, { remember: false });
  await session.loadContent('live');
  await session.loadContent('live');
  assert.equal(calls.lists, 1);
  await session.loadContent('live', { force: true });
  assert.equal(calls.lists, 2);
});

test('logout clears cached content so the next sign-in refetches', async () => {
  const { session, calls } = makeSession();
  await session.connect(CREDS, { remember: true });
  await session.loadContent('live');
  assert.equal(session.getContentState('live').status, 'ready');
  session.logout();
  assert.equal(session.getContentState('live').status, 'idle');
  assert.deepEqual(session.getContentState('live').items, []);
  await session.connect(CREDS, { remember: false });
  await session.loadContent('live');
  assert.equal(calls.lists, 2);
});

test('auth failure during content load resets session and clears stored credentials', async () => {
  const { session, credentialStore } = makeSession({
    getLiveStreams: async () => {
      throw createXtreamError('AUTH_FAILED', 'Login failed.');
    },
  });
  await session.connect(CREDS, { remember: true });
  assert.notEqual(credentialStore.load(), null);
  await assert.rejects(session.loadContent('live'), (e) => e.code === 'AUTH_FAILED');
  assert.equal(session.isConnected(), false);
  assert.equal(credentialStore.load(), null);
  assert.equal(session.getContentState('live').status, 'idle');
});

test('network failure during content load keeps the session connected', async () => {
  const { session, credentialStore } = makeSession({
    getLiveStreams: async () => {
      throw createXtreamError('NETWORK', 'Could not reach the server.');
    },
  });
  await session.connect(CREDS, { remember: true });
  await assert.rejects(session.loadContent('live'), (e) => e.code === 'NETWORK');
  assert.equal(session.isConnected(), true);
  assert.notEqual(credentialStore.load(), null);
  assert.equal(session.getContentState('live').status, 'error');
});

test('refresh auth failure after a successful login resets connected state (M3)', async () => {
  let revoked = false;
  const { session, credentialStore } = makeSession({
    fetchAccountAndCategories: async () => {
      if (revoked) throw createXtreamError('ACCOUNT_EXPIRED', 'This account expired.');
      return {
        account: { username: 'alice', auth: true },
        categories: { live: [], vod: [], series: [] },
        categoryErrors: {},
      };
    },
  });
  await session.connect(CREDS, { remember: true });
  assert.equal(session.isConnected(), true);
  revoked = true;
  await assert.rejects(session.refresh(), (e) => e.code === 'ACCOUNT_EXPIRED');
  assert.equal(session.isConnected(), false);
  assert.equal(credentialStore.load(), null);
});

test('refresh network failure keeps the session and stored credentials (M3)', async () => {
  let down = false;
  const { session, credentialStore } = makeSession({
    fetchAccountAndCategories: async () => {
      if (down) throw createXtreamError('NETWORK', 'Could not reach the server.');
      return {
        account: { username: 'alice', auth: true },
        categories: { live: [], vod: [], series: [] },
        categoryErrors: {},
      };
    },
  });
  await session.connect(CREDS, { remember: true });
  down = true;
  await assert.rejects(session.refresh(), (e) => e.code === 'NETWORK');
  assert.equal(session.isConnected(), true);
  assert.notEqual(credentialStore.load(), null);
});

test('refreshCategories replaces only that type and preserves others on failure (M4)', async () => {
  const { session } = makeSession({
    fetchAccountAndCategories: async () => ({
      account: { username: 'alice', auth: true },
      categories: {
        live: [{ categoryId: '1', categoryName: 'Old Live', parentId: null }],
        vod: [{ categoryId: '2', categoryName: 'Movies', parentId: null }],
        series: [],
      },
      categoryErrors: {},
    }),
    getCategories: async () => {
      throw createXtreamError('NETWORK', 'Could not reach the server.');
    },
  });
  await session.connect(CREDS, { remember: false });
  await assert.rejects(session.refreshCategories('live'), (e) => e.code === 'NETWORK');
  let state = session.getState();
  assert.equal(state.categories.live[0].categoryName, 'Old Live'); // preserved
  assert.equal(state.categoryErrors.live.code, 'NETWORK');
  assert.equal(session.isConnected(), true);
});

test('refreshCategories success updates names/ids and clears its recorded error (M4)', async () => {
  const { session } = makeSession({
    fetchAccountAndCategories: async () => ({
      account: { username: 'alice', auth: true },
      categories: {
        live: [{ categoryId: '1', categoryName: 'Old Live', parentId: null }],
        vod: [],
        series: [],
      },
      categoryErrors: { live: { code: 'NETWORK', message: 'boom' } },
    }),
    getCategories: async () => [{ categoryId: '9', categoryName: 'New Live', parentId: null }],
  });
  await session.connect(CREDS, { remember: false });
  const cats = await session.refreshCategories('live');
  assert.equal(cats[0].categoryName, 'New Live');
  const state = session.getState();
  assert.equal(state.categories.live[0].categoryId, '9');
  assert.equal(state.categoryErrors.live, undefined);
});

test('refreshCategories auth failure resets the session (M4/M3)', async () => {
  const { session, credentialStore } = makeSession({
    getCategories: async () => {
      throw createXtreamError('AUTH_FAILED', 'Login failed.');
    },
  });
  await session.connect(CREDS, { remember: true });
  await assert.rejects(session.refreshCategories('vod'), (e) => e.code === 'AUTH_FAILED');
  assert.equal(session.isConnected(), false);
  assert.equal(credentialStore.load(), null);
});

test('loadSeriesDetail goes through session and requires sign-in', async () => {
  const { session } = makeSession();
  await assert.rejects(session.loadSeriesDetail('3'), (e) => e.code === 'NOT_CONNECTED');
  await session.connect(CREDS, { remember: false });
  const detail = await session.loadSeriesDetail('3');
  assert.equal(detail.info.seriesId, '3');
});
