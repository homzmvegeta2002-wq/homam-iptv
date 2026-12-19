import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAppLifecycle } from '../src/platform/app-lifecycle.js';

// Fake-document seam test (no real browser): verifies listener wiring,
// hide/show notification, single listener, and cleanup.

function fakeDocument() {
  const listeners = new Map();
  return {
    hidden: false,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    fire(type) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn();
    },
    count(type) {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

test('lifecycle: hide/show notifications, no duplicate listeners, destroy cleans up', () => {
  const doc = fakeDocument();
  const events = [];
  const lifecycle = createAppLifecycle({
    documentRef: doc,
    onHidden: () => events.push('hidden'),
    onVisible: () => events.push('visible'),
  });
  assert.equal(doc.count('visibilitychange'), 1);

  doc.hidden = true;
  doc.fire('visibilitychange');
  doc.hidden = false;
  doc.fire('visibilitychange');
  assert.deepEqual(events, ['hidden', 'visible']);
  assert.equal(lifecycle.isHidden(), false);

  lifecycle.destroy();
  assert.equal(lifecycle.isDisposed(), true);
  doc.hidden = true;
  doc.fire('visibilitychange');
  assert.deepEqual(events, ['hidden', 'visible']); // destroyed: no more events
  lifecycle.destroy(); // idempotent
});

test('lifecycle: missing document degrades safely', () => {
  const lifecycle = createAppLifecycle({ documentRef: null });
  assert.equal(lifecycle.isHidden(), false);
  lifecycle.destroy();
});
