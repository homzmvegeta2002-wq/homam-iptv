import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeClampedProgress,
  createProgrammeProgressTicker,
  PROGRAMME_PROGRESS_INTERVAL_MS,
} from '../src/playback/programme-progress.js';

// Deterministic tests (manual scheduler, no real timers).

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

test('computeClampedProgress: clamping, boundaries, invalid input', () => {
  assert.equal(computeClampedProgress(0, 100, 50), 50);
  assert.equal(computeClampedProgress(0, 100, -10), 0);
  assert.equal(computeClampedProgress(0, 100, 0), 0);
  assert.equal(computeClampedProgress(0, 100, 100), 100);
  assert.equal(computeClampedProgress(0, 100, 999), 100);
  assert.equal(computeClampedProgress(100, 100, 50), null); // empty range
  assert.equal(computeClampedProgress(200, 100, 50), null); // inverted
  assert.equal(computeClampedProgress(0, 100, NaN), null);
  assert.equal(computeClampedProgress(0, Infinity, 50), null);
  assert.equal(computeClampedProgress(null, 100, 50), null);
});

test('ticker: one timer, immediate first read, bounded cadence', () => {
  const sched = manualScheduler();
  const reads = [];
  const ticks = [];
  const ticker = createProgrammeProgressTicker({
    read: (now) => {
      reads.push(now);
      return { percent: 10 };
    },
    onTick: (info) => ticks.push(info),
    scheduleFn: sched.setTimeout,
    cancelFn: sched.clearTimeout,
    nowFn: () => 1000,
  });
  ticker.start();
  assert.equal(PROGRAMME_PROGRESS_INTERVAL_MS, 20000);
  assert.equal(sched.lastDelay(), PROGRAMME_PROGRESS_INTERVAL_MS);
  assert.equal(sched.pending(), 1);
  assert.deepEqual(reads, [1000]); // immediate first read
  assert.deepEqual(ticks, [{ percent: 10 }]);

  ticker.start(); // repeated start must not create a second timer
  assert.equal(sched.pending(), 1);

  sched.fireLatest();
  assert.equal(sched.pending(), 1); // rescheduled exactly once
  assert.equal(reads.length, 2);
});

test('ticker: stop cancels the pending timer and blocks further ticks', () => {
  const sched = manualScheduler();
  let reads = 0;
  const ticker = createProgrammeProgressTicker({
    read: () => {
      reads += 1;
      return { percent: 1 };
    },
    scheduleFn: sched.setTimeout,
    cancelFn: sched.clearTimeout,
  });
  ticker.start();
  const stale = sched.lastDelay; // capture presence
  void stale;
  ticker.stop();
  assert.equal(sched.pending(), 0);
  assert.equal(ticker.isRunning(), false);
  ticker.refresh(); // no-op when stopped
  assert.equal(reads, 1);
});

test('ticker: missing data yields null ticks; reader/callback errors are isolated', () => {
  const sched = manualScheduler();
  const ticks = [];
  let mode = 'null';
  const ticker = createProgrammeProgressTicker({
    read: () => {
      if (mode === 'throw') throw new Error('boom');
      if (mode === 'null') return null;
      return { percent: 42 };
    },
    onTick: (info) => {
      ticks.push(info);
      if (info?.percent === 42) throw new Error('consumer failure');
    },
    scheduleFn: sched.setTimeout,
    cancelFn: sched.clearTimeout,
  });
  ticker.start();
  assert.deepEqual(ticks, [null]);
  mode = 'throw';
  sched.fireLatest();
  assert.deepEqual(ticks, [null, null]);
  mode = 'value';
  sched.fireLatest();
  assert.deepEqual(ticks, [null, null, { percent: 42 }]); // consumer threw but ticker survived
  assert.equal(sched.pending(), 1); // still scheduled
  ticker.stop();
});

test('ticker: boundary transition re-reads cache (next programme or honest null)', () => {
  const sched = manualScheduler();
  const programmeA = { title: 'A', startMs: 0, endMs: 100 };
  const programmeB = { title: 'B', startMs: 100, endMs: 200 };
  let now = 50;
  const seen = [];
  const ticker = createProgrammeProgressTicker({
    read: (nowMs) => {
      const current = [programmeA, programmeB].find((p) => nowMs >= p.startMs && nowMs < p.endMs) ?? null;
      return current ? { title: current.title, percent: computeClampedProgress(current.startMs, current.endMs, nowMs) } : null;
    },
    onTick: (info) => seen.push(info),
    scheduleFn: sched.setTimeout,
    cancelFn: sched.clearTimeout,
    nowFn: () => now,
  });
  ticker.start();
  now = 100; // boundary: A ended, B starts
  sched.fireLatest();
  now = 250; // past everything: honest null, never invented
  sched.fireLatest();
  assert.deepEqual(seen, [
    { title: 'A', percent: 50 },
    { title: 'B', percent: 0 },
    null,
  ]);
  ticker.stop();
});
