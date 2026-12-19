import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../src/app/store.js';
import { createRouter } from '../src/app/router.js';

test('store merges patches and notifies subscribers', () => {
  const store = createStore({ a: 1 });
  const seen = [];
  const unsub = store.subscribe((s) => seen.push({ ...s }));
  store.setState({ b: 2 });
  store.setState((s) => ({ a: s.a + 10 }));
  assert.deepEqual(store.getState(), { a: 11, b: 2 });
  assert.equal(seen.length, 2);
  unsub();
  store.setState({ c: 3 });
  assert.equal(seen.length, 2); // unsubscribed: no more notifications
});

test('store ignores non-object patches', () => {
  const store = createStore({ a: 1 });
  store.setState(null);
  store.setState(42);
  assert.deepEqual(store.getState(), { a: 1 });
});

test('router push/pop/replace/reset maintain the stack', () => {
  const changes = [];
  const router = createRouter({ onChange: (entry, depth) => changes.push([entry?.name, depth]) });

  assert.equal(router.current(), null);
  assert.equal(router.canGoBack(), false);
  assert.equal(router.pop(), false); // nothing to pop

  router.reset('home');
  assert.equal(router.current().name, 'home');
  assert.equal(router.pop(), false); // root: Back stays put

  router.push('platform');
  router.push('keyboard', { from: 'test' });
  assert.equal(router.depth(), 3);
  assert.equal(router.canGoBack(), true);
  assert.deepEqual(router.current().params, { from: 'test' });

  assert.equal(router.pop(), true);
  assert.equal(router.current().name, 'platform');

  router.replace('keyboard');
  assert.equal(router.current().name, 'keyboard');
  assert.equal(router.depth(), 2);

  assert.ok(changes.length >= 5);
  assert.deepEqual(changes[0], ['home', 1]);
});
