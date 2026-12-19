import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatPlaybackTime,
  clampSeekTarget,
  computeSeekProgress,
  seekTargetFromPointerRatio,
  sanitizePosition,
  sanitizeDuration,
  normalizeSeekableRanges,
} from '../src/playback/playback-seek.js';
import { createPlaybackController } from '../src/playback/playback-controller.js';
import { createFakeMediaAdapter } from '../src/playback/fake-media-adapter.js';
import { sourceFromVodMovie } from '../src/playback/playback-source.js';

// Phase 8 seek/watchdog tests (fake media only — no real playback,
// no DOM). Timers are driven by a deterministic manual scheduler.

test('formatPlaybackTime: MM:SS, H:MM:SS, and safe unknowns', () => {
  assert.equal(formatPlaybackTime(0), '00:00');
  assert.equal(formatPlaybackTime(205), '03:25');
  assert.equal(formatPlaybackTime(2709), '45:09');
  assert.equal(formatPlaybackTime(5140), '01:25:40');
  assert.equal(formatPlaybackTime(5140.9), '01:25:40'); // floors
  assert.equal(formatPlaybackTime(NaN), '--:--');
  assert.equal(formatPlaybackTime(Infinity), '--:--');
  assert.equal(formatPlaybackTime(-5), '--:--');
  assert.equal(formatPlaybackTime(null), '--:--');
  assert.equal(formatPlaybackTime('90'), '--:--');
});

test('clampSeekTarget: inside, edges, gaps, outside, invalid', () => {
  const ranges = [{ start: 0, end: 100 }, { start: 200, end: 300 }];
  assert.equal(clampSeekTarget(ranges, 50), 50);
  assert.equal(clampSeekTarget(ranges, 0), 0);
  assert.equal(clampSeekTarget(ranges, 100), 100);
  assert.equal(clampSeekTarget(ranges, 150), 100); // gap: tie → nearer/first boundary 100
  assert.equal(clampSeekTarget(ranges, 175), 200); // gap: nearer to 200
  assert.equal(clampSeekTarget(ranges, -10), 0);
  assert.equal(clampSeekTarget(ranges, 9999), 300);
  assert.equal(clampSeekTarget([], 10), null);
  assert.equal(clampSeekTarget(null, 10), null);
  assert.equal(clampSeekTarget(ranges, NaN), null);
  assert.equal(clampSeekTarget(ranges, Infinity), null);
});

test('seekTargetFromPointerRatio maps track position to time, clamped (8.5)', () => {
  assert.equal(seekTargetFromPointerRatio(0, 600), 0);
  assert.equal(seekTargetFromPointerRatio(0.5, 600), 300);
  assert.equal(seekTargetFromPointerRatio(1, 600), 600);
  assert.equal(seekTargetFromPointerRatio(-0.5, 600), 0); // clamped
  assert.equal(seekTargetFromPointerRatio(1.5, 600), 600); // clamped
  assert.equal(seekTargetFromPointerRatio(0.5, Infinity), null);
  assert.equal(seekTargetFromPointerRatio(0.5, null), null);
  assert.equal(seekTargetFromPointerRatio(NaN, 600), null);
});

test('progress + sanitizers reject unknown/invalid values', () => {
  assert.equal(computeSeekProgress(30, 120), 25);
  assert.equal(computeSeekProgress(999, 120), 100);
  assert.equal(computeSeekProgress(-5, 120), 0);
  assert.equal(computeSeekProgress(30, Infinity), null);
  assert.equal(computeSeekProgress(30, 0), null);
  assert.equal(computeSeekProgress(null, 120), null);
  assert.equal(sanitizePosition(12.5), 12.5);
  assert.equal(sanitizePosition(-1), null);
  assert.equal(sanitizePosition(NaN), null);
  assert.equal(sanitizeDuration(120), 120);
  assert.equal(sanitizeDuration(Infinity), null);
  assert.equal(sanitizeDuration(0), null);
  assert.deepEqual(
    normalizeSeekableRanges([{ start: 0, end: 10 }, { start: 5, end: 5 }, { start: NaN, end: 3 }, null]),
    [{ start: 0, end: 10 }],
  );
});

function manualScheduler() {
  let nextId = 1;
  const timers = new Map();
  return {
    setTimeout(fn, ms) {
      const id = nextId++;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    pending: () => timers.size,
    lastDelay: () => [...timers.values()].at(-1)?.ms,
    lastCallback: () => [...timers.values()].at(-1)?.fn,
    fireLatest() {
      const entries = [...timers.entries()];
      if (entries.length === 0) return false;
      const [id, t] = entries.at(-1);
      timers.delete(id);
      t.fn();
      return true;
    },
  };
}

const MOVIE = () =>
  sourceFromVodMovie({ streamId: '55', title: 'Example Movie', categoryId: '9', containerExtension: 'mp4' });

function makeController({ resolver, stallTimeoutMs = 1000 } = {}) {
  const adapter = createFakeMediaAdapter();
  const scheduler = manualScheduler();
  const controller = createPlaybackController({
    adapter,
    resolver: resolver ?? {
      async resolve() {
        return Object.freeze({ url: 'https://panel.example.com/movie/x/y/55.mp4' });
      },
    },
    stallTimeoutMs,
    scheduler,
  });
  return { controller, adapter, scheduler };
}

async function playingMovie(options) {
  const made = makeController(options);
  assert.equal(await made.controller.load(MOVIE()), true);
  made.adapter.setDuration(600);
  made.adapter.setSeekableRanges([{ start: 0, end: 600 }]);
  made.adapter.setPosition(60);
  assert.equal(await made.controller.play(), true);
  return made;
}

test('position/duration info: unknown until the adapter reports them', async () => {
  const { controller } = makeController();
  assert.deepEqual(controller.getPositionInfo(), {
    positionSeconds: 0,
    durationSeconds: null,
    seekableRanges: [],
    seekable: false,
    progressPercent: null,
  });
  controller.teardown();
});

test('seekTo/seekBy clamp into ranges and emit progress', async () => {
  const { controller, adapter } = await playingMovie();
  const progressEvents = [];
  const unsubscribe = controller.subscribeProgress((info) => progressEvents.push(info));

  assert.equal(controller.seekTo(120), true);
  assert.equal(adapter.getPosition(), 120);
  assert.equal(controller.getPositionInfo().progressPercent, 20);

  assert.equal(controller.seekBy(-30), true);
  assert.equal(adapter.getPosition(), 90);

  assert.equal(controller.seekBy(99999), true); // clamps to range end
  assert.equal(adapter.getPosition(), 600);
  assert.equal(controller.getPositionInfo().progressPercent, 100);

  assert.ok(progressEvents.length >= 2);
  assert.equal(progressEvents.at(-1).positionSeconds, 600);
  unsubscribe();
  controller.teardown();
});

test('seek is rejected in invalid states and never moves position', async () => {
  const { controller, adapter } = makeController();
  // IDLE:
  assert.equal(controller.seekTo(10), false);
  await controller.load(MOVIE());
  adapter.setDuration(600);
  adapter.setSeekableRanges([{ start: 0, end: 600 }]);
  adapter.setPosition(10);
  controller.stop(); // stop also clears the fake position (source release)
  adapter.setPosition(10);
  assert.equal(controller.seekTo(100), false);
  assert.equal(adapter.getPosition(), 10); // untouched by the rejected seek
  controller.teardown();
});

test('seek while LOADING is safely rejected (no queuing surprises)', async () => {
  let resolveUrl;
  const gate = new Promise((res) => {
    resolveUrl = res;
  });
  const { controller, adapter } = makeController({ resolver: { resolve: () => gate } });
  adapter.setDuration(600);
  adapter.setSeekableRanges([{ start: 0, end: 600 }]);
  const pending = controller.load(MOVIE());
  assert.equal(controller.getState(), 'LOADING');
  assert.equal(controller.seekTo(100), false);
  resolveUrl(Object.freeze({ url: 'https://panel.example.com/movie/x/y/55.mp4' }));
  assert.equal(await pending, true);
  assert.equal(adapter.getPosition(), 0);
  controller.teardown();
});

test('seek with gapped ranges clamps to the nearest boundary', async () => {
  const { controller, adapter } = await playingMovie();
  adapter.setSeekableRanges([{ start: 0, end: 100 }, { start: 200, end: 600 }]);
  assert.equal(controller.seekTo(150), true);
  assert.equal(adapter.getPosition(), 100);
  assert.equal(controller.seekTo(175), true);
  assert.equal(adapter.getPosition(), 200);
  controller.teardown();
});

test('watchdog: short buffering recovers before timeout, timer cancelled', async () => {
  const { controller, adapter, scheduler } = await playingMovie();
  adapter.simulateWaiting();
  assert.equal(controller.getState(), 'BUFFERING');
  assert.equal(scheduler.pending(), 1);
  assert.equal(scheduler.lastDelay(), 1000);

  adapter.simulatePlaying();
  assert.equal(controller.getState(), 'PLAYING');
  assert.equal(scheduler.pending(), 0);
  assert.equal(scheduler.fireLatest(), false); // nothing left to fire
  assert.equal(controller.getState(), 'PLAYING');
  controller.teardown();
});

test('watchdog: long buffering transitions to a safe recoverable NETWORK error', async () => {
  const { controller, adapter, scheduler } = await playingMovie();
  adapter.simulateWaiting();
  assert.equal(scheduler.fireLatest(), true);
  assert.equal(controller.getState(), 'ERROR');
  const snap = controller.getSnapshot();
  assert.equal(snap.errorCode, 'NETWORK');
  assert.equal(snap.errorMessage.includes('panel.example.com'), false);
  assert.equal(snap.errorMessage.includes('55.mp4'), false);
  controller.teardown();
});

test('watchdog: repeated waiting/stalled events keep exactly one timer', async () => {
  const { controller, adapter, scheduler } = await playingMovie();
  adapter.simulateWaiting();
  adapter.simulateStalled();
  adapter.simulateWaiting();
  assert.equal(scheduler.pending(), 1);
  assert.equal(controller.getState(), 'BUFFERING');
  controller.teardown();
  assert.equal(scheduler.pending(), 0);
});

test('watchdog: stop, source replacement, and stale callbacks cannot error a settled state', async () => {
  const { controller, adapter, scheduler } = await playingMovie();
  adapter.simulateWaiting();
  const staleCallback = scheduler.lastCallback();
  controller.stop();
  assert.equal(scheduler.pending(), 0);
  staleCallback(); // a timer that somehow fires after cancellation
  assert.equal(controller.getState(), 'STOPPED');

  // Source replacement during buffering cancels the old watchdog:
  const made = await playingMovie();
  made.adapter.simulateWaiting();
  assert.equal(made.scheduler.pending(), 1);
  assert.equal(await made.controller.load(MOVIE()), true);
  assert.equal(made.scheduler.pending(), 0);
  assert.equal(made.controller.getState(), 'READY');
  made.controller.teardown();
  controller.teardown();
});

test('watchdog: logout invalidation during buffering cancels and stops', async () => {
  const { controller, adapter, scheduler } = await playingMovie();
  adapter.simulateWaiting();
  assert.equal(controller.getState(), 'BUFFERING');
  controller.invalidateSession();
  assert.equal(scheduler.pending(), 0);
  assert.equal(controller.getState(), 'STOPPED');
  assert.equal(adapter.getSource(), null);
  controller.teardown();
});

test('retry after watchdog timeout reopens and plays (manual, bounded)', async () => {
  const { controller, adapter, scheduler } = await playingMovie();
  adapter.simulateWaiting();
  scheduler.fireLatest();
  assert.equal(controller.getState(), 'ERROR');

  assert.equal(await controller.load(MOVIE()), true);
  adapter.setDuration(600);
  adapter.setSeekableRanges([{ start: 0, end: 600 }]);
  assert.equal(await controller.play(), true);
  assert.equal(controller.getState(), 'PLAYING');
  controller.teardown();
});

test('durationchange emits progress so late-finite duration reveals seekability (Phase 9)', async () => {
  const { controller, adapter } = await playingMovie();
  // playingMovie sets duration/ranges up front; reset to unknown first:
  adapter.setDuration(null);
  adapter.setSeekableRanges([]);
  const seen = [];
  controller.subscribeProgress((info) => seen.push(info));
  adapter.setDuration(600);
  adapter.setSeekableRanges([{ start: 0, end: 600 }]);
  adapter.simulateDurationChange();
  assert.equal(seen.at(-1).durationSeconds, 600);
  assert.equal(seen.at(-1).seekable, true);
  controller.teardown();
});

test('media error after stop is ignored (no resurrection into ERROR)', async () => {
  const { controller, adapter } = await playingMovie();
  controller.stop();
  assert.equal(controller.getState(), 'STOPPED');
  adapter.simulateError({ code: 4 });
  assert.equal(controller.getState(), 'STOPPED');
  assert.equal(controller.getSnapshot().errorCode, null);
  controller.teardown();
});

test('progress subscription: timeupdate emits, unsubscribe stops', async () => {
  const { controller, adapter } = await playingMovie();
  const seen = [];
  const unsubscribe = controller.subscribeProgress((info) => seen.push(info.positionSeconds));
  adapter.setPosition(61);
  adapter.simulateTimeUpdate();
  adapter.setPosition(62);
  adapter.simulateTimeUpdate();
  adapter.simulateTimeUpdate(); // unchanged position → throttled out
  assert.deepEqual(seen, [61, 62]);
  unsubscribe();
  adapter.setPosition(63);
  adapter.simulateTimeUpdate();
  assert.deepEqual(seen, [61, 62]);
  controller.teardown();
});
