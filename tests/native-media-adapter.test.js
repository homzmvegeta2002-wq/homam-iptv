import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNativeMediaAdapter } from '../src/playback/native-media-adapter.js';

// Native-adapter tests against a hand-written fake *element* (same
// surface the adapter uses). This validates event mapping, listener
// attach/detach, source assignment/clearing and play()-rejection
// handling deterministically in Node — it does NOT prove real browser
// or webOS media playback (no element is created from a real DOM here).

class FakeMediaElement {
  constructor() {
    this.src = '';
    this.error = null;
    this.listeners = new Map();
    this.playCalls = 0;
    this.pauseCalls = 0;
    this.loadCalls = 0;
    this.playRejection = null;
    this.attributes = new Map();
  }

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }

  removeEventListener(type, fn) {
    this.listeners.get(type)?.delete(fn);
  }

  listenerCount(type) {
    return this.listeners.get(type)?.size ?? 0;
  }

  totalListeners() {
    let n = 0;
    for (const set of this.listeners.values()) n += set.size;
    return n;
  }

  dispatch(type) {
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn({ type });
  }

  play() {
    this.playCalls += 1;
    if (this.playRejection) {
      const err = this.playRejection;
      this.playRejection = null;
      return Promise.reject(err);
    }
    return Promise.resolve();
  }

  pause() {
    this.pauseCalls += 1;
  }

  load() {
    this.loadCalls += 1;
  }

  removeAttribute(name) {
    this.attributes.set(name, null);
    if (name === 'src') this.src = '';
  }
}

const SENSITIVE_URL = 'https://panel.example.com/live/alice/synthetic-pw/101.m3u8';

test('adapter maps DOM events to normalized events exactly once-stated', () => {
  const element = new FakeMediaElement();
  const adapter = createNativeMediaAdapter({ element });
  const seen = [];
  const unsubscribe = adapter.onEvent((e) => seen.push(e.type));

  // One internal listener per DOM type (no duplicates from construction).
  assert.equal(element.totalListeners(), 13); // Phase 9 added durationchange
  assert.equal(adapter.getListenerCount(), 14); // 13 DOM + 1 subscriber

  for (const type of ['loadedmetadata', 'canplay', 'playing', 'pause', 'waiting', 'stalled', 'ended', 'abort']) {
    element.dispatch(type);
  }
  assert.deepEqual(seen, ['loadedmetadata', 'canplay', 'playing', 'pause', 'waiting', 'stalled', 'ended', 'abort']);

  unsubscribe();
  element.dispatch('playing');
  assert.equal(seen.length, 8); // unsubscribed: no further emissions
  adapter.teardown();
});

test('setSource assigns the element src and loads; clearSource releases it', () => {
  const element = new FakeMediaElement();
  const adapter = createNativeMediaAdapter({ element });
  adapter.setSource(SENSITIVE_URL);
  assert.equal(element.src, SENSITIVE_URL);
  assert.equal(element.loadCalls, 1);

  adapter.clearSource();
  assert.equal(element.src, '');
  assert.ok(element.pauseCalls >= 1);
  adapter.teardown();
});

test('play() delegates and resolves; pause() delegates', async () => {
  const element = new FakeMediaElement();
  const adapter = createNativeMediaAdapter({ element });
  adapter.setSource(SENSITIVE_URL);
  await adapter.play();
  assert.equal(element.playCalls, 1);
  adapter.pause();
  assert.equal(element.pauseCalls, 1);
  adapter.teardown();
});

test('rejected element.play() is normalized without leaking the URL', async () => {
  const element = new FakeMediaElement();
  element.playRejection = Object.assign(new Error('NotAllowedError'), { name: 'NotAllowedError' });
  const adapter = createNativeMediaAdapter({ element });
  adapter.setSource(SENSITIVE_URL);
  await assert.rejects(adapter.play(), (err) => {
    assert.equal(err.code, 'PLAY_BLOCKED');
    assert.equal(err.message.includes('synthetic-pw'), false);
    assert.equal(err.message.includes('panel.example.com'), false);
    return true;
  });
  adapter.teardown();
});

test('element error events carry only the numeric media code', () => {
  const element = new FakeMediaElement();
  const adapter = createNativeMediaAdapter({ element });
  const events = [];
  adapter.onEvent((e) => events.push(e));
  element.error = { code: 4 };
  element.dispatch('error');
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'error');
  assert.deepEqual(events[0].error, { code: 4 });
  assert.equal(JSON.stringify(events).includes('synthetic'), false);
  adapter.teardown();
});

test('teardown removes every listener, clears the source and is idempotent', () => {
  const element = new FakeMediaElement();
  const adapter = createNativeMediaAdapter({ element });
  adapter.setSource(SENSITIVE_URL);
  adapter.teardown();
  assert.equal(adapter.isDisposed(), true);
  assert.equal(element.totalListeners(), 0);
  assert.equal(adapter.getListenerCount(), 0);
  assert.equal(element.src, '');

  const seen = [];
  adapter.onEvent((e) => seen.push(e));
  element.dispatch('playing');
  assert.equal(seen.length, 0);

  adapter.teardown(); // safe repeat
  assert.throws(() => adapter.setSource(SENSITIVE_URL), (e) => e.code === 'DISPOSED');
});

test('repeated construction/teardown cycles do not accumulate listeners on a shared element', () => {
  const element = new FakeMediaElement();
  for (let i = 0; i < 3; i += 1) {
    const adapter = createNativeMediaAdapter({ element });
    assert.equal(element.totalListeners(), 13);
    adapter.teardown();
    assert.equal(element.totalListeners(), 0);
  }
});

test('construction without any element factory fails with a coded validation error', () => {
  // Node has no document; pass an explicit null factory result path:
  assert.throws(
    () => createNativeMediaAdapter({ createElement: () => { throw new Error('no dom'); } }),
    /no dom/,
  );
});
