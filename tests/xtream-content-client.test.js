import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createXtreamClient } from '../src/data/xtream-client.js';

// Synthetic mock payloads only — no real credentials, no stream URLs.
const CREDS = { serverUrl: 'http://panel.example.com:8080', username: 'alice', password: 'synthetic-pw' };

function recordingClient(handler) {
  const seen = [];
  const client = createXtreamClient({
    fetchFn: async (url) => {
      const u = new URL(url);
      seen.push({ action: u.searchParams.get('action'), seriesId: u.searchParams.get('series_id') });
      return { ok: true, status: 200, json: async () => handler(u.searchParams.get('action')) };
    },
  });
  return { client, seen };
}

test('list endpoints use get_live_streams / get_vod_streams / get_series actions', async () => {
  const { client, seen } = recordingClient((action) => {
    if (action === 'get_live_streams') return [{ stream_id: 1, name: 'Live One', category_id: '2' }];
    if (action === 'get_vod_streams') return [{ stream_id: 2, name: 'Movie One', category_id: '5' }];
    if (action === 'get_series') return [{ series_id: 3, name: 'Series One', category_id: '7' }];
    return [];
  });
  const live = await client.getLiveStreams(CREDS);
  const vod = await client.getVodStreams(CREDS);
  const series = await client.getSeriesList(CREDS);
  assert.deepEqual(seen.map((s) => s.action), ['get_live_streams', 'get_vod_streams', 'get_series']);
  assert.equal(live[0].name, 'Live One');
  assert.equal(vod[0].title, 'Movie One');
  assert.equal(series[0].seriesId, '3');
});

test('getSeriesInfo passes series_id and normalizes seasons (container kept as metadata, Phase 4)', async () => {
  const { client, seen } = recordingClient(() => ({
    info: { series_id: 42, name: 'Series 42', cover: 'https://img.example.com/s.jpg' },
    seasons: [{ name: 'Season 1', season_number: 1, episodes: [{ id: 9, episode_num: 1, title: 'Pilot', container_extension: 'mkv' }] }],
  }));
  const detail = await client.getSeriesInfo(CREDS, 42);
  assert.equal(seen[0].action, 'get_series_info');
  assert.equal(seen[0].seriesId, '42');
  assert.equal(detail.info.title, 'Series 42');
  assert.equal(detail.seasons[0].episodes[0].title, 'Pilot');
  // Phase 4: container preserved as validated opaque metadata; the raw
  // provider field name (and any URL material) must not leak through.
  assert.equal(detail.seasons[0].episodes[0].containerExtension, 'mkv');
  assert.equal(JSON.stringify(detail).includes('container_extension'), false);
  await assert.rejects(client.getSeriesInfo(CREDS, ''), (e) => e.code === 'VALIDATION');
});

test('non-array list payloads are INVALID_RESPONSE without leaking credentials', async () => {
  const { client } = recordingClient(() => ({ user_info: { auth: 0 } }));
  for (const call of [
    () => client.getLiveStreams(CREDS),
    () => client.getVodStreams(CREDS),
    () => client.getSeriesList(CREDS),
  ]) {
    await assert.rejects(call(), (err) => {
      assert.equal(err.code, 'INVALID_RESPONSE');
      assert.equal(err.message.includes(CREDS.password), false);
      assert.equal(err.message.includes('player_api.php'), false);
      return true;
    });
  }
});
