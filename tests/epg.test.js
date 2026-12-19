import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseEpgTimestamp,
  formatTimeInZone,
  formatDateTimeInZone,
  getNowNext,
  computeProgrammeProgress,
  DEFAULT_EPG_TIMEZONE,
} from '../src/data/epg-time.js';
import {
  normalizeProgramme,
  normalizeShortEpg,
  normalizeSimpleDataTable,
  MAX_PROGRAMMES_PER_CHANNEL,
} from '../src/data/epg-normalize.js';
import { parseXmltv, decodeXmlEntities } from '../src/data/epg-xmltv.js';
import { normalizeChannelName, buildEpgNameIndex, mapChannelsToEpg } from '../src/data/epg-mapping.js';

// Offline fixtures only — synthetic programmes, no real provider data.

test('timestamp parsing: ISO, offsets, XMLTV, naive, epoch', () => {
  assert.equal(parseEpgTimestamp('2024-01-15T12:00:00Z'), Date.UTC(2024, 0, 15, 12));
  assert.equal(parseEpgTimestamp('2024-01-15T12:00:00+01:00'), Date.UTC(2024, 0, 15, 11));
  assert.equal(parseEpgTimestamp('20240115120000 +0100'), Date.UTC(2024, 0, 15, 11));
  assert.equal(parseEpgTimestamp('20240115120000'), Date.UTC(2024, 0, 15, 12)); // naive→UTC (documented)
  assert.equal(parseEpgTimestamp('2024-01-15 12:00:00'), Date.UTC(2024, 0, 15, 12));
  assert.equal(parseEpgTimestamp(1705320000), Date.UTC(2024, 0, 15, 12)); // epoch s
  assert.equal(parseEpgTimestamp('1705320000000'), Date.UTC(2024, 0, 15, 12)); // epoch ms string
  assert.equal(parseEpgTimestamp('not-a-date'), null);
  assert.equal(parseEpgTimestamp('2024-13-40 25:99:99'), null);
  assert.equal(parseEpgTimestamp(''), null);
  assert.equal(parseEpgTimestamp(null), null);
});

test('Africa/Casablanca display honours seasonal offsets (no hardcoded offset)', () => {
  assert.equal(DEFAULT_EPG_TIMEZONE, 'Africa/Casablanca');
  assert.equal(formatTimeInZone(Date.UTC(2024, 0, 15, 12)), '13:00'); // winter UTC+1
  assert.equal(formatTimeInZone(Date.UTC(2024, 2, 20, 12)), '12:00'); // Ramadan UTC+0
  assert.equal(formatTimeInZone(Date.UTC(2024, 6, 15, 12)), '13:00'); // summer UTC+1
  assert.equal(formatDateTimeInZone(Date.UTC(2024, 0, 15, 12)), '15/01 13:00');
  assert.equal(formatTimeInZone(NaN), '--:--');
});

test('now/next boundaries: before, at start, at end, after last, overlaps', () => {
  const programmes = [
    { id: '1', startMs: 1000, endMs: 2000 },
    { id: '2', startMs: 2000, endMs: 3000 },
    { id: '3', startMs: 4000, endMs: 5000 },
  ];
  assert.equal(getNowNext(programmes, 500).current, null);
  assert.equal(getNowNext(programmes, 500).next.id, '1');
  assert.equal(getNowNext(programmes, 1000).current.id, '1'); // exact start is current
  assert.equal(getNowNext(programmes, 2000).current.id, '2'); // exact end rolls over
  assert.equal(getNowNext(programmes, 2000).next.id, '3');
  assert.equal(getNowNext(programmes, 5500).current, null);
  assert.equal(getNowNext(programmes, 5500).next, null);
  assert.equal(computeProgrammeProgress(programmes[0], 1500), 50);
  assert.equal(computeProgrammeProgress(programmes[0], 2500), null);

  const overlap = [
    { id: 'a', startMs: 0, endMs: 100 },
    { id: 'b', startMs: 50, endMs: 150 },
  ];
  assert.equal(getNowNext(overlap, 75).current.id, 'b'); // latest start wins
});

test('short EPG normalization: shapes, drops, dedupe, sort, cap', () => {
  const payload = {
    epg_list: [
      { start: '2024-01-15 13:00:00', end: '2024-01-15 14:00:00', title: 'Second', description: 'd2', category: 'News' },
      { start: '2024-01-15 12:00:00', end: '2024-01-15 13:00:00', title: 'First' },
      { start: '2024-01-15 12:00:00', end: '2024-01-15 13:00:00', title: 'First' }, // dup id (same key/start/title)
      { start: 'bad', end: '2024-01-15 13:00:00', title: 'Bad date' },
      { start: '2024-01-15 14:00:00', end: '2024-01-15 14:00:00', title: 'Zero length' },
      { start: '2024-01-15 15:00:00', end: '2024-01-15 16:00:00' }, // missing title
    ],
  };
  const out = normalizeShortEpg(payload, 'news.example');
  assert.deepEqual(out.map((p) => p.title), ['First', 'Second']);
  assert.equal(out[1].description, 'd2');
  assert.equal(out[1].category, 'News');
  assert.equal(out[0].source, 'short-epg');

  assert.deepEqual(normalizeShortEpg(null, 'x'), []);
  assert.deepEqual(normalizeShortEpg({ epg_list: 'nope' }, 'x'), []);

  const many = Array.from({ length: MAX_PROGRAMMES_PER_CHANNEL + 5 }, (_, i) => {
    const start = new Date(Date.UTC(2024, 0, 15) + i * 3600_000);
    const end = new Date(start.getTime() + 1800_000);
    return { start: start.toISOString(), end: end.toISOString(), title: `P${i}` };
  });
  assert.equal(normalizeShortEpg(many, 'x').length, MAX_PROGRAMMES_PER_CHANNEL);
});

test('simple data table: map and flat-array shapes both normalize', () => {
  const asMap = normalizeSimpleDataTable({
    'ch.one': [{ start: '2024-01-15T12:00:00Z', end: '2024-01-15T13:00:00Z', title: 'Map Show' }],
  });
  assert.equal(asMap.byChannel['ch.one'][0].title, 'Map Show');

  const asArray = normalizeSimpleDataTable([
    { channel_id: 'ch.two', start: '2024-01-15T12:00:00Z', end: '2024-01-15T13:00:00Z', title: 'Array Show' },
    { start: '2024-01-15T12:00:00Z', end: '2024-01-15T13:00:00Z', title: 'No Channel' },
  ]);
  assert.equal(asArray.byChannel['ch.two'][0].title, 'Array Show');
  assert.deepEqual(normalizeSimpleDataTable(null), { byChannel: {} });
});

test('XMLTV: channels/programmes, entities, offsets; DOCTYPE rejected safely', () => {
  const xml = `<?xml version="1.0"?>
<tv>
  <channel id="news.example"><display-name>News &amp; Co</display-name></channel>
  <programme start="20240115120000 +0100" stop="20240115130000 +0100" channel="news.example">
    <title>Morning &lt;Show&gt;</title><desc>A &quot;great&quot; show</desc><category>News</category>
  </programme>
  <programme start="bad" stop="20240115130000 +0100" channel="news.example"><title>Broken</title></programme>
  <programme start="20240115130000 +0100" stop="20240115140000 +0100"><title>No channel</title></programme>
</tv>`;
  const parsed = parseXmltv(xml);
  assert.equal(parsed.channels['news.example'].name, 'News & Co');
  assert.equal(parsed.byChannel['news.example'].length, 1);
  assert.equal(parsed.byChannel['news.example'][0].title, 'Morning <Show>');
  assert.equal(parsed.byChannel['news.example'][0].description, 'A "great" show');
  assert.equal(parsed.byChannel['news.example'][0].startMs, Date.UTC(2024, 0, 15, 11));
  assert.equal(parsed.byChannel['news.example'][0].source, 'xmltv');

  assert.throws(
    () => parseXmltv('<?xml version="1.0"?><!DOCTYPE tv [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><tv/>'),
    (e) => e.code === 'INVALID_RESPONSE',
  );
  assert.deepEqual(parseXmltv(''), { channels: {}, byChannel: {}, truncated: false });
  assert.equal(decodeXmlEntities('a &amp; b &#65; &#x42;'), 'a & b A B');
});

test('XMLTV truncation bounds total work on huge inputs', () => {
  const programmes = Array.from(
    { length: 20001 },
    (_, i) => `<programme start="20240115120000 +0000" stop="20240115130000 +0000" channel="c${i % 50}"><title>P${i}</title></programme>`,
  ).join('');
  const parsed = parseXmltv(`<tv>${programmes}</tv>`);
  assert.equal(parsed.truncated, true);
});

test('channel mapping: exact id, normalized names, Arabic, ambiguous, duplicates, unmatched', () => {
  const channels = [
    { streamId: '1', epgChannelId: 'news.example', name: 'Anything' },
    { streamId: '2', epgChannelId: null, name: 'BBC ONE HD' },
    { streamId: '3', epgChannelId: null, name: 'قناة النهار' },
    { streamId: '4', epgChannelId: null, name: 'Twin Channel' },
    { streamId: '5', epgChannelId: 'dup.example', name: 'Dup A' },
    { streamId: '6', epgChannelId: 'dup.example', name: 'Dup B' },
  ];
  const index = {
    byId: new Set(['news.example', 'dup.example']),
    byName: buildEpgNameIndex([
      { key: 'bbc.example', name: 'bbc one-hd' },
      { key: 'nahar.example', name: 'قناة النهار ' },
      { key: 'twin.a', name: 'Twin Channel' },
      { key: 'twin.b', name: 'twin channel' },
    ]),
  };
  const { assignments, diagnostics } = mapChannelsToEpg(channels, index);
  assert.deepEqual(assignments.get('1'), { key: 'news.example', method: 'exact-id' });
  assert.deepEqual(assignments.get('2'), { key: 'bbc.example', method: 'name' });
  assert.deepEqual(assignments.get('3'), { key: 'nahar.example', method: 'name' });
  assert.equal(assignments.has('4'), false); // ambiguous name → unmapped
  assert.deepEqual(diagnostics.ambiguous.map((a) => a.streamId).sort(), ['4', '5', '6']);
  assert.deepEqual(diagnostics.duplicateEpgIds, ['dup.example']);
  assert.deepEqual(diagnostics.unmatched, []);
  assert.equal(normalizeChannelName('  BBC   ONE-HD '), 'bbc one hd');
});
