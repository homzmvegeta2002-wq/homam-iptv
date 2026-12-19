import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createContentRepository } from '../src/data/content-repository.js';
import { createXtreamError } from '../src/data/xtream-client.js';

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

function mockClient(overrides = {}) {
  return {
    getLiveStreams: async () => [{ streamId: '1', name: 'Live One' }],
    getVodStreams: async () => [{ streamId: '2', title: 'Movie One' }],
    getSeriesList: async () => [{ seriesId: '3', title: 'Series One' }],
    getSeriesInfo: async () => ({ info: { seriesId: '3' }, seasons: [] }),
    ...overrides,
  };
}

test('ensure loads once, then serves cache without another request', async () => {
  let calls = 0;
  const repo = createContentRepository(mockClient({
    getLiveStreams: async () => {
      calls += 1;
      return [{ streamId: '1', name: 'Live One' }];
    },
  }));
  const first = await repo.ensure('live', CREDS);
  const second = await repo.ensure('live', CREDS);
  assert.equal(calls, 1);
  assert.deepEqual(second, first);
  assert.equal(repo.getState('live').status, 'ready');
  assert.equal(typeof repo.getState('live').loadedAt, 'number');
});

test('concurrent ensure calls dedupe to a single request', async () => {
  const gate = deferred();
  let calls = 0;
  const repo = createContentRepository(mockClient({
    getVodStreams: () => {
      calls += 1;
      return gate.promise;
    },
  }));
  const p1 = repo.ensure('vod', CREDS);
  const p2 = repo.ensure('vod', CREDS);
  assert.equal(repo.getState('vod').status, 'loading');
  gate.resolve([{ streamId: '9', title: 'Deferred Movie' }]);
  const [a, b] = await Promise.all([p1, p2]);
  assert.equal(calls, 1);
  assert.deepEqual(a, b);
});

test('force refresh refetches; failure keeps previous items and records error', async () => {
  let fail = false;
  const repo = createContentRepository(mockClient({
    getLiveStreams: async () => {
      if (fail) throw createXtreamError('NETWORK', 'Could not reach the server.');
      return [{ streamId: '1', name: 'Live One' }];
    },
  }));
  await repo.ensure('live', CREDS);
  fail = true;
  await assert.rejects(repo.ensure('live', CREDS, { force: true }), (e) => e.code === 'NETWORK');
  const state = repo.getState('live');
  assert.equal(state.status, 'error');
  assert.equal(state.error.code, 'NETWORK');
  assert.equal(state.items.length, 1); // usable data preserved
  // Other sections untouched by the failure:
  assert.equal(repo.getState('vod').status, 'idle');
});

test('stale response cannot overwrite newer state after invalidate', async () => {
  const first = deferred();
  const second = deferred();
  let call = 0;
  const repo = createContentRepository(mockClient({
    getLiveStreams: () => {
      call += 1;
      return call === 1 ? first.promise : second.promise;
    },
  }));
  const stalePromise = repo.ensure('live', CREDS);
  repo.invalidate('live');
  const freshPromise = repo.ensure('live', CREDS);
  second.resolve([{ streamId: 'B', name: 'Fresh' }]);
  await freshPromise;
  first.resolve([{ streamId: 'A', name: 'Stale' }]);
  await stalePromise;
  const state = repo.getState('live');
  assert.equal(state.status, 'ready');
  assert.equal(state.items[0].streamId, 'B');
});

test('clearAll resets listings and series details (logout)', async () => {
  const repo = createContentRepository(mockClient());
  await repo.ensure('series', CREDS);
  await repo.ensureSeriesDetail('3', CREDS);
  repo.clearAll();
  assert.equal(repo.getState('series').status, 'idle');
  assert.deepEqual(repo.getState('series').items, []);
  assert.equal(repo.getSeriesDetailState('3').status, 'idle');
});

test('series detail dedupes, caches, and survives force failure with old detail', async () => {
  let calls = 0;
  let fail = false;
  const repo = createContentRepository(mockClient({
    getSeriesInfo: async (creds, id) => {
      calls += 1;
      if (fail) throw createXtreamError('TIMEOUT', 'The server took too long to respond.');
      return { info: { seriesId: id, title: 'Series One' }, seasons: [] };
    },
  }));
  const [a, b] = await Promise.all([
    repo.ensureSeriesDetail(3, CREDS),
    repo.ensureSeriesDetail('3', CREDS),
  ]);
  assert.equal(calls, 1);
  assert.equal(a.info.seriesId, '3');
  assert.equal(b.info.seriesId, '3');
  await repo.ensureSeriesDetail('3', CREDS);
  assert.equal(calls, 1); // cached
  fail = true;
  await assert.rejects(repo.ensureSeriesDetail('3', CREDS, { force: true }), (e) => e.code === 'TIMEOUT');
  const state = repo.getSeriesDetailState('3');
  assert.equal(state.status, 'error');
  assert.equal(state.detail.info.title, 'Series One');
});

test('unknown type and empty series id are validation errors', async () => {
  const repo = createContentRepository(mockClient());
  assert.throws(() => repo.ensure('radio', CREDS), (e) => e.code === 'VALIDATION');
  assert.throws(() => repo.ensureSeriesDetail('', CREDS), (e) => e.code === 'VALIDATION');
  assert.throws(() => repo.getState('radio'), (e) => e.code === 'VALIDATION');
});
