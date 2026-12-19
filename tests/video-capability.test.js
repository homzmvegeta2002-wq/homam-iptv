import { test } from 'node:test';
import assert from 'node:assert/strict';
import { probeVideoCapabilities } from '../src/platform/video-capability.js';

// The probe is a canPlayType() wrapper only. These tests assert the
// wrapper's bookkeeping — they make NO claim about real stream playback.

test('reports supported when any candidate MIME answers', () => {
  const report = probeVideoCapabilities((mime) => (mime.startsWith('application/x-mpegURL') ? 'maybe' : ''));
  assert.equal(report.hls.supported, true);
  assert.equal(report.hls.results['application/x-mpegURL'], 'maybe');
  assert.equal(report.mp4.supported, false);
});

test('all formats unsupported when canPlayType always returns empty', () => {
  const report = probeVideoCapabilities(() => '');
  for (const format of Object.keys(report)) assert.equal(report[format].supported, false);
});

test('missing/throwing canPlayType is treated as empty, never throws', () => {
  assert.equal(probeVideoCapabilities(undefined).hls.supported, false);
  assert.equal(
    probeVideoCapabilities(() => {
      throw new Error('nope');
    }).mp4.supported,
    false,
  );
});

test('mpegTs is probed separately and does not imply HLS support', () => {
  const report = probeVideoCapabilities((mime) => (mime === 'video/mp2t' ? 'maybe' : ''));
  assert.equal(report.mpegTs.supported, true);
  assert.equal(report.hls.supported, false);
});
