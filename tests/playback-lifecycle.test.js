import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPlaybackLifecycleManager } from '../src/playback/playback-lifecycle.js';

test('generation starts at 0, invalidate bumps it and notifies once per call', () => {
  const lifecycle = createPlaybackLifecycleManager();
  assert.equal(lifecycle.getGeneration(), 0);
  assert.equal(lifecycle.isCurrent(0), true);
  const seen = [];
  const unsubscribe = lifecycle.onInvalidate((gen) => seen.push(gen));
  assert.equal(lifecycle.invalidate(), 1);
  assert.equal(lifecycle.isCurrent(0), false);
  assert.equal(lifecycle.isCurrent(1), true);
  lifecycle.invalidate();
  assert.deepEqual(seen, [1, 2]);
  unsubscribe();
  lifecycle.invalidate();
  assert.deepEqual(seen, [1, 2]); // unsubscribed: no more
});

test('dispose runs cleanups exactly once, in reverse order, and is idempotent', () => {
  const lifecycle = createPlaybackLifecycleManager();
  const order = [];
  lifecycle.registerCleanup(() => order.push('first-registered'));
  lifecycle.registerCleanup(() => order.push('second-registered'));
  lifecycle.dispose();
  assert.deepEqual(order, ['second-registered', 'first-registered']);
  assert.equal(lifecycle.isDisposed(), true);
  assert.equal(lifecycle.cleanupCount(), 0);
  lifecycle.dispose();
  assert.deepEqual(order, ['second-registered', 'first-registered']); // not re-run
});

test('a failing cleanup does not prevent the remaining cleanups', () => {
  const lifecycle = createPlaybackLifecycleManager();
  const ran = [];
  lifecycle.registerCleanup(() => ran.push('a'));
  lifecycle.registerCleanup(() => {
    throw new Error('boom');
  });
  lifecycle.registerCleanup(() => ran.push('c'));
  lifecycle.dispose();
  assert.deepEqual(ran, ['c', 'a']);
});

test('registering after disposal runs the cleanup immediately', () => {
  const lifecycle = createPlaybackLifecycleManager();
  lifecycle.dispose();
  let ran = 0;
  lifecycle.registerCleanup(() => {
    ran += 1;
  });
  assert.equal(ran, 1);
});

test('invalidate after dispose is a no-op generation-wise for new listeners', () => {
  const lifecycle = createPlaybackLifecycleManager();
  lifecycle.dispose();
  const gen = lifecycle.getGeneration();
  const seen = [];
  lifecycle.onInvalidate((g) => seen.push(g));
  lifecycle.invalidate();
  assert.equal(lifecycle.getGeneration(), gen);
  assert.deepEqual(seen, []);
  assert.equal(lifecycle.isCurrent(gen), false); // disposed is never current
});
