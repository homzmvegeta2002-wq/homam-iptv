import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStorageAdapter, createMemoryStorage } from '../src/platform/storage.js';
import { createCredentialStore } from '../src/data/credential-store.js';
import { createXtreamSession } from '../src/data/xtream-session.js';
import { createEpgService } from '../src/data/epg-service.js';
import { createXtreamClient } from '../src/data/xtream-client.js';
import { createXtreamError } from '../src/data/xtream-client.js';

// Offline EPG service/client tests: mock client + synthetic data only.

const CREDS = { serverUrl: 'https://panel.example.com:8080', username: 'alice', password: 'synthetic-pw' };
const CHANNEL = { streamId: '101', epgChannelId: 'news.example', name: 'News HD' };

const shortPayload = {
  epg_list: [
    { start: '2024-01-15T12:00:00Z', end: '2024-01-15T13:00:00Z', title: 'Midday News' },
    { start: '2024-01-15T13:00:00Z', end: '2024-01-15T14:00:00Z', title: 'Afternoon' },
  ],
};

function makeService({ clientOverrides = {}, nowFn } = {}) {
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
    getShortEpg: async () => shortPayload,
    getSimpleDataTable: async () => ({}),
    getXmltvText: async () => '<tv/>',
    ...clientOverrides,
  };
  const session = createXtreamSession({ client, credentialStore });
  const service = createEpgService({ client, session, nowFn });
  return { session, credentialStore, client, service };
}

test('client EPG endpoints: actions, stream_id param, xmltv text — no leaks in errors', async () => {
  const seen = [];
  const client = createXtreamClient({
    fetchFn: async (url) => {
      seen.push(url);
      if (url.includes('xmltv.php')) {
        return { ok: true, status: 200, text: async () => '<tv>ok</tv>', json: async () => ({}) };
      }
      const action = new URL(url).searchParams.get('action');
      if (action === 'get_short_epg') return { ok: true, status: 200, json: async () => shortPayload };
      return { ok: true, status: 200, json: async () => ({}) };
    },
  });
  await client.getShortEpg(CREDS, '101');
  await client.getSimpleDataTable(CREDS);
  const xml = await client.getXmltvText(CREDS);
  assert.equal(xml, '<tv>ok</tv>');
  assert.ok(seen[0].includes('action=get_short_epg'));
  assert.ok(seen[0].includes('stream_id=101'));
  assert.ok(seen[1].includes('action=get_simple_data_table'));
  assert.ok(seen[2].includes('/xmltv.php'));

  const failing = createXtreamClient({
    fetchFn: async () => {
      throw new TypeError('Failed to fetch');
    },
  });
  await assert.rejects(failing.getShortEpg(CREDS, '101'), (err) => {
    assert.equal(err.code, 'NETWORK');
    assert.equal(err.message.includes(CREDS.password), false);
    assert.equal(err.message.includes('player_api.php'), false);
    return true;
  });
  await assert.rejects(client.getShortEpg(CREDS, ''), (e) => e.code === 'VALIDATION');
});

test('getChannelGuide caches within TTL, dedupes concurrent calls, force refetches', async () => {
  let calls = 0;
  let now = 1_700_000_000_000;
  const { session, service } = makeService({
    nowFn: () => now,
    clientOverrides: {
      getShortEpg: async () => {
        calls += 1;
        return shortPayload;
      },
    },
  });
  await session.connect(CREDS, { remember: false });

  const [a, b] = await Promise.all([service.getChannelGuide(CHANNEL), service.getChannelGuide(CHANNEL)]);
  assert.equal(calls, 1); // deduped
  assert.deepEqual(a, b);
  assert.equal(a.length, 2);

  await service.getChannelGuide(CHANNEL); // cache hit
  assert.equal(calls, 1);

  now += 31 * 60 * 1000; // past TTL
  await service.getChannelGuide(CHANNEL);
  assert.equal(calls, 2);

  await service.getChannelGuide(CHANNEL, { force: true });
  assert.equal(calls, 3);
});

test('stale fallback: failed refresh with cache returns cached programmes', async () => {
  let fail = false;
  const { session, service } = makeService({
    clientOverrides: {
      getShortEpg: async () => {
        if (fail) throw createXtreamError('NETWORK', 'Could not reach the server.');
        return shortPayload;
      },
    },
  });
  await session.connect(CREDS, { remember: false });
  const first = await service.getChannelGuide(CHANNEL);
  fail = true;
  const second = await service.getChannelGuide(CHANNEL, { force: true });
  assert.deepEqual(second, first); // stale fallback, no throw
});

test('logout clears the EPG cache and poisons a pending guide load', async () => {
  let resolvePayload;
  const gate = new Promise((res) => {
    resolvePayload = res;
  });
  let gated = false;
  const { session, service } = makeService({
    clientOverrides: {
      getShortEpg: async () => (gated ? gate : shortPayload),
    },
  });
  await session.connect(CREDS, { remember: true });
  await service.getChannelGuide(CHANNEL);
  assert.equal(service.getDiagnostics().cachedChannels, 1);

  gated = true;
  const pending = service.getChannelGuide(CHANNEL, { force: true });
  session.logout();
  assert.equal(service.getDiagnostics().cachedChannels, 0);
  resolvePayload(shortPayload);
  assert.deepEqual(await pending, []); // stale settle: cleared state, no resurrection
  assert.equal(service.getDiagnostics().cachedChannels, 0);
});

test('bulk simple guide populates per-channel cache; now/next reads from cache only', async () => {
  const { session, service } = makeService({
    clientOverrides: {
      getSimpleDataTable: async () => ({
        'news.example': [
          { start: '2024-01-15T12:00:00Z', end: '2024-01-15T13:00:00Z', title: 'Midday News' },
        ],
      }),
    },
  });
  await session.connect(CREDS, { remember: false });
  const count = await service.loadSimpleGuide();
  assert.equal(count, 1);
  const cached = service.getCachedForChannel(CHANNEL);
  assert.equal(cached[0].title, 'Midday News');
  const nn = service.getNowNextForChannel(CHANNEL, Date.UTC(2024, 0, 15, 12, 30));
  assert.equal(nn.current.title, 'Midday News');
  assert.equal(nn.progressPercent, 50);
  const missing = service.getNowNextForChannel({ streamId: '999', epgChannelId: null });
  assert.equal(missing.available, false);
});

test('xmltv bulk load populates cache and channel names', async () => {
  const xml = `<tv><channel id="news.example"><display-name>News Co</display-name></channel>
  <programme start="20240115120000 +0000" stop="20240115130000 +0000" channel="news.example"><title>Midday</title></programme></tv>`;
  const { session, service } = makeService({
    clientOverrides: { getXmltvText: async () => xml },
  });
  await session.connect(CREDS, { remember: false });
  const count = await service.loadXmltvGuide();
  assert.equal(count, 1);
  assert.equal(service.getXmltvChannelNames().get('news.example'), 'News Co');
  assert.equal(service.getCachedForChannel(CHANNEL).length, 1);
});

test('disconnected session surfaces AUTH_REQUIRED without calling the client', async () => {
  let calls = 0;
  const { service } = makeService({
    clientOverrides: {
      getShortEpg: async () => {
        calls += 1;
        return shortPayload;
      },
    },
  });
  await assert.rejects(service.getChannelGuide(CHANNEL), (e) => e.code === 'AUTH_REQUIRED');
  assert.equal(calls, 0);
});
