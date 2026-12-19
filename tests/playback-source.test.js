import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validatePlaybackSource,
  createPlaybackSource,
  sourceFromLiveChannel,
  sourceFromVodMovie,
  sourceFromSeriesEpisode,
  validateResolvedUrl,
  redactUrl,
  createXtreamSourceResolver,
} from '../src/playback/playback-source.js';
import { normalizeVodStreams, normalizeSeriesInfo } from '../src/data/xtream-normalize.js';

// Source-contract tests (Phase 4). All credential/URL strings are
// synthetic. Resolved URLs must never appear in sources, snapshots or
// errors — only inside the resolver's frozen return value.

const CREDS = { serverUrl: 'https://panel.example.com:8080', username: 'alice@example.com', password: 'synthetic-pw' };

test('live source contract from a normalized channel (scenario 27)', () => {
  const channel = { streamId: '101', name: 'News HD', logoUrl: null, categoryId: '3', epgChannelId: 'news', added: null };
  const source = sourceFromLiveChannel(channel);
  assert.equal(source.contentType, 'live');
  assert.equal(source.providerId, '101');
  assert.equal(source.title, 'News HD');
  assert.equal(source.categoryId, '3');
  assert.equal(Object.isFrozen(source), true);
});

test('vod source contract + container metadata preservation (scenario 26)', () => {
  // Normalizer preserves the validated container extension as metadata:
  const [movie] = normalizeVodStreams([
    { stream_id: 55, name: 'Example Movie', category_id: '9', container_extension: 'MP4' },
    { stream_id: 56, name: 'Bad Container', container_extension: '../evil' },
  ]);
  assert.equal(movie.containerExtension, 'mp4');
  const source = sourceFromVodMovie(movie);
  assert.equal(source.contentType, 'vod');
  assert.equal(source.providerId, '55');
  assert.equal(source.containerExtension, 'mp4');

  const [bad] = normalizeVodStreams([{ stream_id: 57, name: 'X', container_extension: 'mkv/../../x' }]);
  assert.equal(bad.containerExtension, null);
});

test('series-episode source contract (scenario 25)', () => {
  const detail = normalizeSeriesInfo({
    info: { series_id: 77, name: 'Example Series' },
    seasons: [{
      name: 'Season 1', season_number: 1,
      episodes: [{ id: 901, episode_num: 1, title: 'Pilot', container_extension: 'MKV' }],
    }],
  });
  const source = sourceFromSeriesEpisode('77', detail.seasons[0], detail.seasons[0].episodes[0]);
  assert.equal(source.contentType, 'series-episode');
  assert.equal(source.providerId, '901');
  assert.equal(source.seriesId, '77');
  assert.equal(source.seasonNumber, 1);
  assert.equal(source.episodeNum, '1');
  assert.equal(source.containerExtension, 'mkv');
});

test('source validation rejects credentials, URLs, bad types and missing ids', () => {
  const bad = [
    null,
    'live',
    { contentType: 'live' },
    { contentType: 'radio', providerId: '1' },
    { contentType: 'live', providerId: '1', url: 'https://panel.example.com/x' },
    { contentType: 'live', providerId: '1', password: 'x' },
    { contentType: 'live', providerId: '1', serverUrl: 'https://panel.example.com' },
    { contentType: 'live', providerId: 'bad/id' },
    { contentType: 'vod', providerId: '1', containerExtension: '../x' },
    { contentType: 'series-episode', providerId: '9' }, // seriesId required
    { contentType: 'series-episode', providerId: '9', seriesId: '7', seasonNumber: -1 },
  ];
  for (const input of bad) {
    const result = validatePlaybackSource(input);
    assert.equal(result.ok, false, JSON.stringify(input));
    assert.equal(result.error.code, 'VALIDATION');
    assert.equal(result.error.message.includes('panel.example.com'), false);
  }
});

test('createPlaybackSource throws a coded error on invalid input', () => {
  assert.throws(() => createPlaybackSource({ contentType: 'live' }), (e) => e.code === 'VALIDATION');
});

test('21) resolved URL validation: scheme/host/userinfo rules', () => {
  assert.equal(validateResolvedUrl('https://panel.example.com/live/a/b/1.m3u8').ok, true);
  assert.equal(validateResolvedUrl('http://panel.example.com/movie/55.mp4').ok, true);
  for (const bad of [
    'javascript:alert(1)',
    'data:video/mp4;base64,AAAA',
    'file:///etc/passwd',
    'ftp://panel.example.com/x',
    '//panel.example.com/x.m3u8',
    'https://user:pass@panel.example.com/x.m3u8',
    'https://panel.example.com/x y.m3u8',
    '',
    42,
    null,
  ]) {
    assert.equal(validateResolvedUrl(bad).ok, false, String(bad));
  }
});

test('22) redaction strips path, query and userinfo', () => {
  const redacted = redactUrl('https://alice:synthetic-pw@panel.example.com:8080/live/alice/synthetic-pw/101.m3u8?token=abc');
  assert.equal(redacted, 'https://panel.example.com:8080/<redacted>');
  assert.equal(redacted.includes('synthetic-pw'), false);
  assert.equal(redacted.includes('101'), false);
  assert.equal(redactUrl('not a url'), '<redacted>');
});

test('Xtream resolver builds validated URLs per content type (provisional conventions)', async () => {
  const resolver = createXtreamSourceResolver();

  const live = await resolver.resolve(sourceFromLiveChannel({ streamId: '101', name: 'News' }), CREDS);
  assert.match(live.url, /^https:\/\/panel\.example\.com:8080\/live\//);
  assert.ok(live.url.endsWith('/101.m3u8'));

  const movie = sourceFromVodMovie({ streamId: '55', title: 'M', containerExtension: 'mp4' });
  const vod = await resolver.resolve(movie, CREDS);
  assert.ok(vod.url.endsWith('/55.mp4'));

  const episode = sourceFromSeriesEpisode('77', { seasonNumber: 1 }, { episodeId: '901', episodeNum: '1', title: 'P', containerExtension: 'mkv' });
  const ep = await resolver.resolve(episode, CREDS);
  assert.ok(ep.url.endsWith('/901.mkv'));
});

test('resolver preserves server base path, IPv4/hostname and HTTPS (Phase 9)', async () => {
  const resolver = createXtreamSourceResolver();
  const live = sourceFromLiveChannel({ streamId: '101', name: 'News' });

  const withPath = await resolver.resolve(live, {
    serverUrl: 'https://panel.example.com:8443/panel/',
    username: 'alice',
    password: 'synthetic-pw',
  });
  assert.ok(withPath.url.startsWith('https://panel.example.com:8443/panel/live/'));
  assert.ok(withPath.url.endsWith('/101.m3u8'));

  const vod = sourceFromVodMovie({ streamId: '55', title: 'M', containerExtension: 'mp4' });
  const ipv4 = await resolver.resolve(vod, {
    serverUrl: 'http://example-host:8080',
    username: 'alice',
    password: 'synthetic-pw',
  });
  assert.ok(ipv4.url.startsWith('http://example-host:8080/movie/'));
  assert.ok(ipv4.url.endsWith('/55.mp4'));
});

test('resolver percent-encodes credential path segments (provisional convention)', async () => {
  const resolver = createXtreamSourceResolver();
  const resolved = await resolver.resolve(sourceFromLiveChannel({ streamId: '101', name: 'News' }), {
    serverUrl: 'https://panel.example.com',
    username: 'al@ice',
    password: 'p@ss&word',
  });
  // Raw secret characters never appear verbatim in the path; whether
  // the panel percent-decodes segments is provider behaviour (P).
  assert.equal(resolved.url.includes('p@ss&word'), false);
  assert.ok(resolved.url.includes(encodeURIComponent('p@ss&word')));
});

test('Xtream resolver requires auth + container where applicable, without leaking secrets (23-24)', async () => {
  const resolver = createXtreamSourceResolver();
  const live = sourceFromLiveChannel({ streamId: '101', name: 'News' });

  await assert.rejects(resolver.resolve(live, null), (e) => e.code === 'AUTH_REQUIRED');

  const noContainer = sourceFromVodMovie({ streamId: '55', title: 'M', containerExtension: null });
  await assert.rejects(resolver.resolve(noContainer, CREDS), (e) => e.code === 'VALIDATION');

  // The resolved URL itself is the secret-bearing value: it must not
  // appear in the source contract or in any validation error.
  const resolved = await resolver.resolve(live, CREDS);
  assert.equal(JSON.stringify(live).includes(resolved.url), false);
  assert.equal(JSON.stringify(live).includes(CREDS.password), false);
  assert.equal(resolved.url.includes(CREDS.password), true); // sanity: resolution really used it, in memory only
});
