import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createKeyboardState,
  applyKey,
  LAYOUTS,
  SPECIAL_KEYS,
} from '../src/ui/components/keyboard-core.js';

function type(state, keys) {
  return keys.reduce((s, k) => applyKey(s, k), state);
}

test('letters append in order', () => {
  const s = type(createKeyboardState(), ['a', 'b', 'c']);
  assert.equal(s.value, 'abc');
});

test('applyKey is pure (input state is not mutated)', () => {
  const s0 = createKeyboardState();
  const s1 = applyKey(s0, 'a');
  assert.equal(s0.value, '');
  assert.equal(s1.value, 'a');
  assert.notEqual(s0, s1);
});

test('shift is one-shot for letters', () => {
  let s = createKeyboardState();
  s = applyKey(s, 'shift');
  assert.equal(s.shift, true);
  s = applyKey(s, 'a');
  assert.equal(s.value, 'A');
  assert.equal(s.shift, false);
  s = applyKey(s, 'b');
  assert.equal(s.value, 'Ab');
});

test('backspace removes the last char; on empty it is a no-op copy', () => {
  let s = type(createKeyboardState(), ['a', 'b']);
  s = applyKey(s, 'backspace');
  assert.equal(s.value, 'a');
  s = applyKey(s, 'backspace');
  s = applyKey(s, 'backspace');
  assert.equal(s.value, '');
});

test('space, clear, and done', () => {
  let s = type(createKeyboardState(), ['a', 'space', 'b']);
  assert.equal(s.value, 'a b');
  s = applyKey(s, 'done');
  assert.equal(s.submitted, true);
  assert.equal(s.value, 'a b');
  s = applyKey(s, 'clear');
  assert.equal(s.value, '');
  assert.equal(s.submitted, false); // any later key clears the submitted flag
});

test('symbols layout toggle round-trips and exposes URL punctuation', () => {
  let s = createKeyboardState();
  s = applyKey(s, 'symbols');
  assert.equal(s.layout, 'symbols');
  s = type(s, ['/', ':', '.']);
  assert.equal(s.value, '/:.');
  s = applyKey(s, 'symbols');
  assert.equal(s.layout, 'letters');
});

test('maxLength caps input', () => {
  const s = type(createKeyboardState({ maxLength: 3 }), ['a', 'b', 'c', 'd', 'space']);
  assert.equal(s.value, 'abc');
});

test('invalid keys are ignored safely', () => {
  const s0 = createKeyboardState({ initialValue: 'x' });
  for (const bad of ['', 'ab', null, undefined, 42]) {
    assert.equal(applyKey(s0, bad).value, 'x');
  }
  assert.equal(applyKey(null, 'a')?.value, undefined);
});

test('layouts contain no duplicate keys within a layout row-set', () => {
  for (const rows of Object.values(LAYOUTS)) {
    const flat = rows.flat();
    assert.equal(new Set(flat).size, flat.length);
    assert.ok(flat.every((k) => k.length === 1));
  }
  const specialIds = SPECIAL_KEYS.map((k) => k.id);
  assert.ok(specialIds.includes('done'));
  assert.ok(specialIds.includes('backspace'));
});
