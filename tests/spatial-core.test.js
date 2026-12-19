import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findNearest, scoreCandidate, DIRECTIONS } from '../src/navigation/spatial-core.js';

// Rect helper: a 100x100 box whose top-left is (x, y).
const box = (x, y, w = 100, h = 100) => ({ left: x, top: y, right: x + w, bottom: y + h });

const current = box(200, 200); // center (250, 250)

test('right: nearest aligned neighbour wins', () => {
  const candidates = [box(400, 200), box(320, 200), box(400, 400)];
  assert.equal(findNearest(current, candidates, DIRECTIONS.RIGHT), 1);
});

test('right: aligned farther element beats nearer diagonal one', () => {
  // Diagonal is closer in raw distance but far off-axis; TV users expect
  // the straight-ahead element.
  const aligned = box(500, 200);
  const diagonalNear = box(330, 320);
  const idx = findNearest(current, [diagonalNear, aligned], DIRECTIONS.RIGHT);
  assert.equal(idx, 1);
});

test('left/up/down pick the neighbour in that direction', () => {
  const around = [box(0, 200), box(400, 200), box(200, 0), box(200, 400)];
  assert.equal(findNearest(current, around, DIRECTIONS.LEFT), 0);
  assert.equal(findNearest(current, around, DIRECTIONS.RIGHT), 1);
  assert.equal(findNearest(current, around, DIRECTIONS.UP), 2);
  assert.equal(findNearest(current, around, DIRECTIONS.DOWN), 3);
});

test('elements behind the current one are ineligible', () => {
  assert.equal(findNearest(current, [box(0, 200)], DIRECTIONS.RIGHT), -1);
  assert.equal(findNearest(current, [box(400, 200)], DIRECTIONS.LEFT), -1);
  assert.equal(scoreCandidate(current, box(0, 200), DIRECTIONS.RIGHT), null);
});

test('same-row element with identical center-y is eligible horizontally', () => {
  assert.notEqual(scoreCandidate(current, box(400, 200), DIRECTIONS.RIGHT), null);
});

test('empty / invalid inputs return -1 or null, never throw', () => {
  assert.equal(findNearest(current, [], DIRECTIONS.RIGHT), -1);
  assert.equal(findNearest(current, null, DIRECTIONS.RIGHT), -1);
  assert.equal(findNearest(null, [box(0, 0)], DIRECTIONS.RIGHT), -1);
  assert.equal(scoreCandidate(current, box(400, 200), 'sideways'), null);
  assert.equal(scoreCandidate(current, { left: NaN }, DIRECTIONS.RIGHT), null);
});

test('grid movement: down from top-left cell of a 2x2 grid', () => {
  const tl = box(0, 0);
  const tr = box(200, 0);
  const bl = box(0, 200);
  const br = box(200, 200);
  assert.equal(findNearest(tl, [tr, bl, br], DIRECTIONS.DOWN), 1);
  assert.equal(findNearest(tl, [tr, bl, br], DIRECTIONS.RIGHT), 0);
});
