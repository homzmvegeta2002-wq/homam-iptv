import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INITIAL_REMEMBER_ME } from '../src/ui/views/login-view.js';

test('Remember Me defaults to OFF (opt-in persistence, Phase 3 security change)', () => {
  assert.equal(INITIAL_REMEMBER_ME, false);
});
