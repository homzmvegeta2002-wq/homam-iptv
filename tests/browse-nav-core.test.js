import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createBrowseNavState,
  reduceBrowseNav,
  withCounts,
  ZONES,
} from '../src/ui/views/browse-nav-core.js';

function nav(overrides = {}) {
  return createBrowseNavState({ columns: 4, toolbarCount: 2, categoryCount: 3, itemCount: 12, ...overrides });
}

test('content grid moves by columns and clamps at the end', () => {
  let s = nav(); // zone content, index 0
  s = reduceBrowseNav(s, 'right').state;
  assert.equal(s.contentIndex, 1);
  s = reduceBrowseNav(s, 'down').state;
  assert.equal(s.contentIndex, 5);
  s = reduceBrowseNav(s, 'down').state;
  assert.equal(s.contentIndex, 9);
  s = reduceBrowseNav(s, 'down').state; // 13 -> clamps to last (11)
  assert.equal(s.contentIndex, 11);
  s = reduceBrowseNav(s, 'right').state;
  assert.equal(s.contentIndex, 11);
});

test('content Left at column 0 goes to sidebar; Up at row 0 goes to toolbar', () => {
  let s = nav({ initial: { contentIndex: 4 } }); // row 1, col 0
  s = reduceBrowseNav(s, 'left').state;
  assert.equal(s.zone, ZONES.SIDEBAR);
  s = nav({ initial: { contentIndex: 2 } }); // row 0
  s = reduceBrowseNav(s, 'up').state;
  assert.equal(s.zone, ZONES.TOOLBAR);
});

test('sidebar Up/Down emits category effects; Up at top goes to toolbar', () => {
  let s = nav({ initial: { zone: 'sidebar', categoryIndex: 0 } });
  let r = reduceBrowseNav(s, 'down');
  assert.equal(r.state.categoryIndex, 1);
  assert.deepEqual(r.effects, [{ type: 'category', index: 1 }]);
  r = reduceBrowseNav(r.state, 'down');
  r = reduceBrowseNav(r.state, 'down'); // clamped at 2, no move -> no effect
  assert.equal(r.state.categoryIndex, 2);
  assert.deepEqual(r.effects, []);
  r = reduceBrowseNav(r.state, 'up');
  r = reduceBrowseNav(r.state, 'up');
  r = reduceBrowseNav(r.state, 'up'); // at 0 -> toolbar
  assert.equal(r.state.zone, ZONES.TOOLBAR);
});

test('sidebar Right/Enter enter content; Enter also emits category', () => {
  const s = nav({ initial: { zone: 'sidebar', categoryIndex: 2 } });
  const right = reduceBrowseNav(s, 'right');
  assert.equal(right.state.zone, ZONES.CONTENT);
  assert.deepEqual(right.effects, []);
  const enter = reduceBrowseNav(s, 'enter');
  assert.equal(enter.state.zone, ZONES.CONTENT);
  assert.deepEqual(enter.effects, [{ type: 'category', index: 2 }]);
});

test('toolbar Left/Right clamp, Down goes to sidebar, Enter emits toolbar effect', () => {
  let s = nav({ initial: { zone: 'toolbar', toolbarIndex: 0 } });
  s = reduceBrowseNav(s, 'left').state;
  assert.equal(s.toolbarIndex, 0);
  s = reduceBrowseNav(s, 'right').state;
  assert.equal(s.toolbarIndex, 1);
  s = reduceBrowseNav(s, 'left').state;
  assert.equal(s.toolbarIndex, 0);
  const enter = reduceBrowseNav(s, 'enter');
  assert.deepEqual(enter.effects, [{ type: 'toolbar', index: 0 }]);
  const down = reduceBrowseNav(s, 'down');
  assert.equal(down.state.zone, ZONES.SIDEBAR);
});

test('content Enter emits item effect only when items exist', () => {
  const withItems = nav({ initial: { contentIndex: 5 } });
  assert.deepEqual(reduceBrowseNav(withItems, 'enter').effects, [{ type: 'item', index: 5 }]);
  const empty = nav({ itemCount: 0 });
  const r = reduceBrowseNav(empty, 'enter');
  assert.deepEqual(r.effects, []);
  assert.equal(r.state.contentIndex, 0);
});

test('withCounts reclamps indices after filtering shrinks the list', () => {
  const s = nav({ initial: { contentIndex: 11, categoryIndex: 2, toolbarIndex: 1 } });
  const next = withCounts(s, { itemCount: 3, categoryCount: 1, toolbarCount: 1 });
  assert.equal(next.contentIndex, 2);
  assert.equal(next.categoryIndex, 0);
  assert.equal(next.toolbarIndex, 0);
});

test('unknown actions are no-ops', () => {
  const s = nav();
  const r = reduceBrowseNav(s, 'back');
  assert.deepEqual(r.effects, []);
  assert.equal(r.state.contentIndex, 0);
  assert.equal(r.state.zone, ZONES.CONTENT);
});
