import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Regression guard for the Phase 11.5 browser-found startup crash:
// a stale `livePlayback` reference in main.js (pre-Phase-6 name) made
// the whole app fail to boot in a real browser while unit tests stayed
// green (main.js composition has no Node execution coverage).
// These assertions pin the composition wiring by source inspection.

const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');

test('main.js composes playbackService and passes it to the app', () => {
  assert.ok(main.includes('const playbackService = createLivePlaybackService('));
  assert.ok(main.includes('playbackService,'));
  assert.ok(main.includes('controller: playbackService.controller'));
});

test('main.js contains no stale livePlayback variable references', () => {
  assert.equal(main.includes('livePlayback'), false);
});

test('main.js does not expose session or playback service on window.HOMAMIPTV', () => {
  const exposed = main.match(/window\.HOMAMIPTV = \{([^}]*)\}/)?.[1] ?? '';
  assert.equal(exposed.includes('xtreamSession'), false);
  assert.equal(exposed.includes('playbackService'), false);
  assert.equal(exposed.includes('resumeStore'), false);
  assert.equal(exposed.includes('epgService'), false);
});
