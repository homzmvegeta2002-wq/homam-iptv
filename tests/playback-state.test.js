import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PlaybackState,
  PLAYBACK_TRANSITIONS,
  canTransition,
  createPlaybackStateMachine,
} from '../src/playback/playback-state.js';

test('all nine required states exist', () => {
  assert.deepEqual(Object.values(PlaybackState).sort(), [
    'BUFFERING', 'ENDED', 'ERROR', 'IDLE', 'LOADING', 'PAUSED', 'PLAYING', 'READY', 'STOPPED',
  ]);
});

test('valid happy-path transitions are allowed', () => {
  assert.equal(canTransition('IDLE', 'LOADING'), true);
  assert.equal(canTransition('LOADING', 'READY'), true);
  assert.equal(canTransition('READY', 'PLAYING'), true);
  assert.equal(canTransition('PLAYING', 'PAUSED'), true);
  assert.equal(canTransition('PAUSED', 'PLAYING'), true);
  assert.equal(canTransition('PLAYING', 'BUFFERING'), true);
  assert.equal(canTransition('BUFFERING', 'PLAYING'), true);
  assert.equal(canTransition('PLAYING', 'ENDED'), true);
  assert.equal(canTransition('PLAYING', 'STOPPED'), true);
  assert.equal(canTransition('STOPPED', 'LOADING'), true);
});

test('invalid transitions are rejected and the machine stays put without emitting', () => {
  const machine = createPlaybackStateMachine();
  const seen = [];
  machine.subscribe((e) => seen.push(e));
  assert.equal(machine.transition('PLAYING'), false); // IDLE → PLAYING invalid
  assert.equal(machine.transition('PAUSED'), false);
  assert.equal(machine.getState(), 'IDLE');
  assert.equal(seen.length, 0);

  machine.transition('LOADING');
  machine.transition('READY');
  assert.equal(machine.transition('ENDED'), false); // READY → ENDED invalid
  assert.equal(machine.getState(), 'READY');
  assert.equal(seen.length, 2);
});

test('every declared transition target is a known state', () => {
  const known = new Set(Object.values(PlaybackState));
  for (const [from, targets] of Object.entries(PLAYBACK_TRANSITIONS)) {
    assert.ok(known.has(from), from);
    for (const to of targets) assert.ok(known.has(to), `${from} -> ${to}`);
  }
});
