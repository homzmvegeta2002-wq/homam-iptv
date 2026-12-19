import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  safeImageUrl,
  normalizeLiveStreams,
  normalizeVodStreams,
  normalizeSeriesList,
  normalizeSeriesInfo,
} from '../src/data/xtream-normalize.js';

// Fixtures are minimal synthetic payloads (no real credentials, no
// stream URLs — playback fields present in the fixture must be dropped).

test('safeImageUrl accepts http/https, rejects junk/creds/data URIs', () => {
  assert.equal(safeImageUrl('https://img.example.com/a.jpg'), 'https://img.example.com/a.jpg');
  assert.equal(safeImageUrl('http://img.example.com:8080/a.jpg?x=1'), 'http://img.example.com:8080/a.jpg?x=1');
  assert.equal(safeImageUrl(''), null);
  assert.equal(safeImageUrl(null), null);
  assert.equal(safeImageUrl('/relative/a.jpg'), null);
  assert.equal(safeImageUrl('data:image/png;base64,AAA'), null);
  assert.equal(safeImageUrl('javascript:alert(1)'), null);
  assert.equal(safeImageUrl('http://user:pass@img.example.com/a.jpg'), null);
  assert.equal(safeImageUrl('x'.repeat(3000)), null);
});

test('live streams normalize, dedupe, drop playback fields', () => {
  const out = normalizeLiveStreams([
    {
      stream_id: 101,
      name: 'News HD',
      stream_icon: 'https://img.example.com/news.png',
      category_id: '3',
      epg_channel_id: 'news.example',
      container_extension: 'ts',
      direct_source: 'http://should-not-be-kept.example/x',
    },
    { stream_id: '101', name: 'Duplicate News' },
    { stream_id: 102, name: null, stream_icon: 'not a url', category_id: null },
    { name: 'No id' },
    null,
  ]);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], {
    streamId: '101',
    name: 'News HD',
    logoUrl: 'https://img.example.com/news.png',
    categoryId: '3',
    epgChannelId: 'news.example',
    added: null,
  });
  assert.equal(out[1].name, 'Unknown channel');
  assert.equal(out[1].logoUrl, null);
  assert.equal(JSON.stringify(out).includes('should-not-be-kept'), false);
  assert.equal('directSource' in out[0], false);
});

test('vod streams normalize metadata defensively', () => {
  const out = normalizeVodStreams([
    {
      stream_id: 55,
      name: 'Example Movie',
      stream_icon: 'https://img.example.com/m.jpg',
      category_id: 9,
      rating: '8.1',
      releaseDate: '2024-03-02',
      genre: 'Drama',
      container_extension: 'mkv',
    },
    { stream_id: 56, name: 'Older Movie', release_date: '1999-01-01' },
  ]);
  assert.equal(out[0].streamId, '55');
  assert.equal(out[0].categoryId, '9');
  assert.equal(out[0].releaseDate, '2024-03-02');
  assert.equal(out[1].releaseDate, '1999-01-01');
  assert.equal(out[1].posterUrl, null);
  // Phase 4: container preserved as opaque metadata (never a URL).
  assert.equal(out[0].containerExtension, 'mkv');
});

test('series list normalizes cover/backdrop/metadata', () => {
  const out = normalizeSeriesList([
    {
      series_id: 77,
      name: 'Example Series',
      cover: 'https://img.example.com/s.jpg',
      backdrop_path: ['junk', 'https://img.example.com/b.jpg'],
      category_id: 4,
      rating: '9.0',
      releaseDate: '2023-05-01',
      genre: 'Sci-Fi',
      plot: 'A plot.',
      series_status: 'Continuing',
    },
    { series_id: '77', name: 'Duplicate' },
    { name: 'No id' },
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].seriesId, '77');
  assert.equal(out[0].posterUrl, 'https://img.example.com/s.jpg');
  assert.equal(out[0].backdropUrl, 'https://img.example.com/b.jpg');
  assert.equal(out[0].status, 'Continuing');
});

test('series info sorts seasons/episodes and drops containers', () => {
  const detail = normalizeSeriesInfo({
    info: { series_id: 77, name: 'Example Series', cover: 'https://img.example.com/s.jpg' },
    seasons: [
      {
        name: 'Season 2', season_number: 2,
        episodes: [{ id: 902, episode_num: 1, title: 'S2E1', container_extension: 'mkv' }],
      },
      {
        name: 'Season 1', season_number: 1,
        episodes: [
          { id: 802, episode_num: 2, title: 'Second', info: { duration: '45:00' }, container_extension: 'mkv' },
          { id: 801, episode_num: 1, title: 'First' },
        ],
      },
    ],
  });
  assert.equal(detail.info.seriesId, '77');
  assert.equal(detail.seasons[0].seasonNumber, 1);
  assert.deepEqual(detail.seasons[0].episodes.map((e) => e.episodeId), ['801', '802']);
  assert.equal(detail.seasons[0].episodes[1].duration, '45:00');
  // Phase 4: container preserved as opaque metadata on episodes…
  assert.equal(detail.seasons[0].episodes[1].containerExtension, 'mkv');
  assert.equal(detail.seasons[1].episodes[0].containerExtension, 'mkv');
  // …but no raw provider field names or URL material leak through.
  assert.equal(JSON.stringify(detail).includes('container_extension'), false);
  assert.equal(JSON.stringify(detail).includes('streamUrl'), false);
});

test('relative artwork resolves only against the validated panel origin (L3)', () => {
  const base = 'http://panel.example.com:8080';
  assert.equal(safeImageUrl('/logos/news.png', base), 'http://panel.example.com:8080/logos/news.png');
  assert.equal(safeImageUrl('logos/news.png', base), 'http://panel.example.com:8080/logos/news.png');
  assert.equal(safeImageUrl('../news.png', base), 'http://panel.example.com:8080/news.png');
  // Host override attempts are rejected:
  assert.equal(safeImageUrl('//evil.example.com/x.jpg', base), null);
  assert.equal(safeImageUrl('\\\\evil.example.com\\x.jpg', base), null);
  assert.equal(safeImageUrl(String.fromCharCode(92) + 'evil.example.com/x.jpg', base), null);
  // Scheme attacks stay rejected even with a base:
  assert.equal(safeImageUrl('javascript:alert(1)', base), null);
  assert.equal(safeImageUrl('data:image/png;base64,AAA', base), null);
  assert.equal(safeImageUrl('file:///etc/passwd', base), null);
  // Credential-bearing absolute URLs stay rejected:
  assert.equal(safeImageUrl('http://u:p@panel.example.com/x.jpg', base), null);
  // HTTPS base keeps protocol (no downgrade) for relative paths:
  assert.equal(safeImageUrl('/a.jpg', 'https://panel.example.com'), 'https://panel.example.com/a.jpg');
  // And through the list normalizers:
  const live = normalizeLiveStreams([{ stream_id: 1, name: 'N', stream_icon: '/l.png' }], base);
  assert.equal(live[0].logoUrl, 'http://panel.example.com:8080/l.png');
});

test('numeric ratings and string backdrops normalize safely (L4)', () => {
  const vod = normalizeVodStreams([
    { stream_id: 1, name: 'Numeric', rating: 8.1 },
    { stream_id: 2, name: 'NaN rating', rating: NaN },
    { stream_id: 3, name: 'Inf rating', rating: Infinity },
    { stream_id: 4, name: 'Word rating', rating: ' 7.5 ' },
  ]);
  assert.deepEqual(vod.map((v) => v.rating), ['8.1', null, null, '7.5']);

  const series = normalizeSeriesList([
    { series_id: 1, name: 'String backdrop', backdrop_path: 'https://img.example.com/b.jpg', rating: 9 },
    { series_id: 2, name: 'Junk backdrop', backdrop_path: 42 },
  ]);
  assert.equal(series[0].backdropUrl, 'https://img.example.com/b.jpg');
  assert.equal(series[0].rating, '9');
  assert.equal(series[1].backdropUrl, null);
});

test('series info ID fallback precedence and malformed IDs (L5)', () => {
  const withSeasons = { seasons: [{ name: 'Season 1', season_number: 1, episodes: [] }] };
  // Info's own ID wins:
  let d = normalizeSeriesInfo(
    { info: { series_id: 11, name: 'Own' }, ...withSeasons },
    { requestedId: '99' },
  );
  assert.equal(d.info.seriesId, '11');
  // Payload-level ID next:
  d = normalizeSeriesInfo({ info: { name: 'Payload' }, series_id: 22, ...withSeasons }, { requestedId: '99' });
  assert.equal(d.info.seriesId, '22');
  // Requested ID last (panel omitted it everywhere else) — info is kept:
  d = normalizeSeriesInfo({ info: { name: 'Requested', cover: 'https://img.example.com/c.jpg' }, ...withSeasons }, { requestedId: '99' });
  assert.equal(d.info.seriesId, '99');
  assert.equal(d.info.posterUrl, 'https://img.example.com/c.jpg');
  // Malformed candidates are skipped; with none valid, info is null but seasons survive:
  d = normalizeSeriesInfo(
    { info: { name: 'Malformed', series_id: { evil: true } }, ...withSeasons },
    { requestedId: { evil: true } },
  );
  assert.equal(d.info, null);
  assert.equal(d.seasons.length, 1);
  d = normalizeSeriesInfo(
    { info: { name: 'Bad requested', series_id: 'bad/id' }, ...withSeasons },
    { requestedId: 'also bad' },
  );
  assert.equal(d.info, null);
});

test('garbage payloads normalize to empty/null without throwing', () => {
  assert.deepEqual(normalizeLiveStreams(null), []);
  assert.deepEqual(normalizeVodStreams({}), []);
  assert.deepEqual(normalizeSeriesList('x'), []);
  assert.equal(normalizeSeriesInfo(null), null);
  assert.equal(normalizeSeriesInfo({}), null);
  const emptySeasons = normalizeSeriesInfo({ info: { series_id: 1, name: 'X' }, seasons: 'nope' });
  assert.deepEqual(emptySeasons.seasons, []);
});
