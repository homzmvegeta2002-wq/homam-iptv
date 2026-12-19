import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeKey, ACTIONS, isDirectionAction } from '../src/platform/keys.js';

test('arrow keyCodes map to directions', () => {
  assert.equal(normalizeKey({ keyCode: 37 }), ACTIONS.LEFT);
  assert.equal(normalizeKey({ keyCode: 38 }), ACTIONS.UP);
  assert.equal(normalizeKey({ keyCode: 39 }), ACTIONS.RIGHT);
  assert.equal(normalizeKey({ keyCode: 40 }), ACTIONS.DOWN);
});

test('enter and both LG Back codes map correctly', () => {
  assert.equal(normalizeKey({ keyCode: 13 }), ACTIONS.ENTER);
  assert.equal(normalizeKey({ keyCode: 461 }), ACTIONS.BACK);
  assert.equal(normalizeKey({ keyCode: 10009 }), ACTIONS.BACK);
});

// Codes below are from LG's official Magic Remote guide table.
test('official MR26GB color button codes', () => {
  assert.equal(normalizeKey({ keyCode: 403 }), ACTIONS.COLOR_RED);
  assert.equal(normalizeKey({ keyCode: 404 }), ACTIONS.COLOR_GREEN);
  assert.equal(normalizeKey({ keyCode: 405 }), ACTIONS.COLOR_YELLOW);
  assert.equal(normalizeKey({ keyCode: 406 }), ACTIONS.COLOR_BLUE);
});

test('official conventional-remote media codes (not 402/403)', () => {
  assert.equal(normalizeKey({ keyCode: 415 }), ACTIONS.PLAY);
  assert.equal(normalizeKey({ keyCode: 19 }), ACTIONS.PAUSE);
  assert.equal(normalizeKey({ keyCode: 413 }), ACTIONS.STOP);
  assert.equal(normalizeKey({ keyCode: 417 }), ACTIONS.FAST_FORWARD);
  assert.equal(normalizeKey({ keyCode: 412 }), ACTIONS.REWIND);
  // Regression guard: 403 must never be treated as pause again.
  assert.notEqual(normalizeKey({ keyCode: 403 }), ACTIONS.PAUSE);
});

test('which is accepted when keyCode is absent', () => {
  assert.equal(normalizeKey({ which: 40 }), ACTIONS.DOWN);
});

test('string key names are a fallback', () => {
  assert.equal(normalizeKey({ key: 'ArrowDown' }), ACTIONS.DOWN);
  assert.equal(normalizeKey({ key: 'GoBack' }), ACTIONS.BACK);
  assert.equal(normalizeKey({ code: 'MediaPlayPause' }), ACTIONS.PLAY_PAUSE);
});

test('keyCode wins over a conflicting key name', () => {
  assert.equal(normalizeKey({ keyCode: 461, key: 'ArrowUp' }), ACTIONS.BACK);
});

test('unmapped, empty, and null inputs return null', () => {
  assert.equal(normalizeKey({ keyCode: 65 }), null); // 'a'
  assert.equal(normalizeKey({}), null);
  assert.equal(normalizeKey(null), null);
  assert.equal(normalizeKey(undefined), null);
});

test('isDirectionAction classifies only the four directions', () => {
  for (const a of [ACTIONS.UP, ACTIONS.DOWN, ACTIONS.LEFT, ACTIONS.RIGHT]) {
    assert.equal(isDirectionAction(a), true);
  }
  assert.equal(isDirectionAction(ACTIONS.ENTER), false);
  assert.equal(isDirectionAction(ACTIONS.BACK), false);
  assert.equal(isDirectionAction(null), false);
});
