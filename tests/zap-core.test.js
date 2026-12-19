import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createZapState,
  zapStep,
  zapPrevious,
  zapSelect,
  zapCurrentId,
} from '../src/playback/zap-core.js';

const CHANNELS = [{ streamId: '101' }, { streamId: '102' }, { streamId: '103' }, { streamId: '104' }];

test('step moves with wrap-around and records exactly one previous channel', () => {
  let state = createZapState(CHANNELS, '101');
  ({ state } = zapStep(state, 1));
  assert.equal(zapCurrentId(state), '102');
  assert.equal(state.previousStreamId, '101');
  ({ state } = zapStep(state, 1));
  assert.equal(zapCurrentId(state), '103');
  assert.equal(state.previousStreamId, '102'); // only one remembered
  ({ state } = zapStep(state, -1));
  assert.equal(zapCurrentId(state), '102');
  ({ state } = zapStep(state, 1));
  ({ state } = zapStep(state, 1));
  ({ state } = zapStep(state, 1)); // 102 -> 103 -> 104 -> wraps to 101
  assert.equal(zapCurrentId(state), '101');
});

test('previous-channel toggles between two channels and handles one-channel lists', () => {
  let state = createZapState(CHANNELS, '101');
  ({ state } = zapStep(state, 1)); // now 102, prev 101
  let result = zapPrevious(state);
  assert.equal(zapCurrentId(result.state), '101');
  assert.equal(result.changed, true);
  result = zapPrevious(result.state);
  assert.equal(zapCurrentId(result.state), '102'); // toggles back

  const single = createZapState([{ streamId: '1' }], '1');
  assert.equal(zapPrevious(single).changed, false);
  const noPrev = createZapState(CHANNELS, '101');
  assert.equal(zapPrevious(noPrev).changed, false); // nothing remembered yet
});

test('invalid and duplicate ids are ignored safely', () => {
  const state = createZapState([{ streamId: '1' }, null, { streamId: undefined }, { streamId: '1' }, { streamId: '2' }], '1');
  assert.deepEqual(state.ids, ['1', '1', '2']); // only truly missing ids drop
  assert.equal(zapSelect(state, 'missing').changed, false);
  assert.equal(zapSelect(state, null).changed, false);
  assert.equal(zapSelect(state, '2').changed, true);
  assert.equal(zapStep(state, 0).changed, false);
  assert.equal(zapStep(createZapState([], null), 1).changed, false);
});

test('rapid sequence: only the final index matters (latest wins)', () => {
  let state = createZapState(CHANNELS, '101');
  for (let i = 0; i < 7; i += 1) ({ state } = zapStep(state, 1));
  assert.equal(zapCurrentId(state), '104'); // 101 +7 mod 4 = 104
  assert.equal(state.previousStreamId, '103');
});

test('entering with no current channel starts at the stepped position', () => {
  const state = createZapState(CHANNELS, null);
  const result = zapStep(state, 1);
  assert.equal(zapCurrentId(result.state), '102');
  assert.equal(result.state.previousStreamId, null);
});

test('mini-guide selection from a different channel records the old one', () => {
  const state = createZapState(CHANNELS, '102');
  const result = zapSelect(state, '104');
  assert.equal(result.changed, true);
  assert.equal(zapCurrentId(result.state), '104');
  assert.equal(result.state.previousStreamId, '102');
});
