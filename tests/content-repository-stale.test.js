import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createContentRepository } from '../src/data/content-repository.js';
import { createXtreamError } from '../src/data/xtream-client.js';

// Deterministic deferred-promise tests for Phase 3.1 M1:
// stale generations must settle safely and never corrupt newer state.

const CREDS = { serverUrl: 'http://panel.example.com:8080', username: 'u', password: 'synthetic' };

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function sequencedClient(defs) {
  let call = 0;
  return {
    getLiveStreams: () => defs[Math.min(call++, defs.length - 1)].promise,
    getVodStreams: async () => [],
    getSeriesList: async () => [],
    getSeriesInfo: async () => ({ info: null, seasons: [] }),
  };
}

const ids = (items) => items.map((i) => i.streamId);

test('1) old request rejecting after new request succeeds resolves to the new data', async () => {
  const first = deferred();
  const second = deferred();
  const repo = createContentRepository(sequencedClient([first, second]));

  const stalePromise = repo.ensure('live', CREDS);
  const freshPromise = repo.ensure('live', CREDS, { force: true });

  second.resolve([{ streamId: 'NEW', name: 'Fresh' }]);
  assert.deepEqual(ids(await freshPromise), ['NEW']);

  first.reject(createXtreamError('NETWORK', 'Could not reach the server.'));
  // Must NOT throw: the stale caller adopts the settled current state.
  assert.deepEqual(ids(await stalePromise), ['NEW']);
  const state = repo.getState('live');
  assert.equal(state.status, 'ready');
  assert.equal(state.error, null);
  assert.deepEqual(ids(state.items), ['NEW']);
});

test('2) old request resolving after new request succeeds cannot overwrite it', async () => {
  const first = deferred();
  const second = deferred();
  const repo = createContentRepository(sequencedClient([first, second]));

  const stalePromise = repo.ensure('live', CREDS);
  const freshPromise = repo.ensure('live', CREDS, { force: true });

  second.resolve([{ streamId: 'NEW', name: 'Fresh' }]);
  await freshPromise;

  first.resolve([{ streamId: 'OLD', name: 'Stale' }]);
  assert.deepEqual(ids(await stalePromise), ['NEW']);
  assert.deepEqual(ids(repo.getState('live').items), ['NEW']);
});

test('2b) old request resolving while the new one is still in flight adopts the new result', async () => {
  const first = deferred();
  const second = deferred();
  const repo = createContentRepository(sequencedClient([first, second]));

  const stalePromise = repo.ensure('live', CREDS);
  const freshPromise = repo.ensure('live', CREDS, { force: true });

  first.resolve([{ streamId: 'OLD', name: 'Stale' }]);
  second.resolve([{ streamId: 'NEW', name: 'Fresh' }]);

  assert.deepEqual(ids(await freshPromise), ['NEW']);
  // The stale caller waited for and received the NEW outcome (no interim []).
  assert.deepEqual(ids(await stalePromise), ['NEW']);
});

test('3) resolution after invalidation settles to the invalidated (empty) state', async () => {
  const only = deferred();
  const repo = createContentRepository(sequencedClient([only]));

  const pending = repo.ensure('live', CREDS);
  repo.invalidate('live');
  only.resolve([{ streamId: 'X', name: 'Invalidated' }]);

  assert.deepEqual(await pending, []);
  assert.equal(repo.getState('live').status, 'idle');
  assert.deepEqual(repo.getState('live').items, []);
});

test('4) multiple concurrent refreshes: every caller settles to the final result', async () => {
  const d1 = deferred();
  const d2 = deferred();
  const d3 = deferred();
  const repo = createContentRepository(sequencedClient([d1, d2, d3]));

  const p1 = repo.ensure('live', CREDS);
  const p2 = repo.ensure('live', CREDS, { force: true });
  const p3 = repo.ensure('live', CREDS, { force: true });

  d3.resolve([{ streamId: 'FINAL', name: 'Final' }]);
  await p3;
  d2.resolve([{ streamId: 'MID', name: 'Middle' }]);
  d1.reject(createXtreamError('TIMEOUT', 'The server took too long to respond.'));

  assert.deepEqual(ids(await p2), ['FINAL']);
  assert.deepEqual(ids(await p1), ['FINAL']);
  const state = repo.getState('live');
  assert.equal(state.status, 'ready');
  assert.deepEqual(ids(state.items), ['FINAL']);
});

test('5) logout (clearAll) while a request is pending: settles empty, state stays idle', async () => {
  const only = deferred();
  const repo = createContentRepository(sequencedClient([only]));

  const pending = repo.ensure('live', CREDS);
  repo.clearAll();
  only.resolve([{ streamId: 'PRE-LOGOUT', name: 'Stale' }]);

  assert.deepEqual(await pending, []);
  assert.equal(repo.getState('live').status, 'idle');
});

test('series detail: stale rejection adopts the newer detail instead of throwing', async () => {
  const first = deferred();
  const second = deferred();
  let call = 0;
  const repo = createContentRepository({
    getLiveStreams: async () => [],
    getVodStreams: async () => [],
    getSeriesList: async () => [],
    getSeriesInfo: () => (call++ === 0 ? first.promise : second.promise),
  });

  const stalePromise = repo.ensureSeriesDetail('7', CREDS);
  const freshPromise = repo.ensureSeriesDetail('7', CREDS, { force: true });

  second.resolve({ info: { seriesId: '7', title: 'Fresh' }, seasons: [] });
  await freshPromise;

  first.reject(createXtreamError('NETWORK', 'Could not reach the server.'));
  const settled = await stalePromise;
  assert.equal(settled.info.title, 'Fresh');
  const state = repo.getSeriesDetailState('7');
  assert.equal(state.status, 'ready');
  assert.equal(state.detail.info.title, 'Fresh');
});
