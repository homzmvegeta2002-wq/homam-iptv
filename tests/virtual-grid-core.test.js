import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeWindow,
  spacerHeight,
  windowSignature,
  hasWindowChanged,
} from '../src/ui/components/virtual-grid-core.js';

test('empty list yields an empty window and zero spacer', () => {
  const w = computeWindow({ focusIndex: 0, totalItems: 0, columns: 4, viewportRows: 3 });
  assert.equal(w.totalRows, 0);
  assert.equal(w.startIndex, 0);
  assert.equal(w.endIndex, 0);
  assert.equal(spacerHeight(0, 4, 100), 0);
});

test('window at the top includes buffer below only', () => {
  const w = computeWindow({ focusIndex: 0, totalItems: 100, columns: 4, viewportRows: 3, bufferRows: 1 });
  assert.equal(w.totalRows, 25);
  assert.equal(w.startRow, 0);
  assert.equal(w.endRow, 3);
  assert.equal(w.renderStartRow, 0);
  assert.equal(w.renderEndRow, 4);
  assert.equal(w.startIndex, 0);
  assert.equal(w.endIndex, 16);
});

test('focus far down slides the window minimally (keeps previous start)', () => {
  const w = computeWindow({ focusIndex: 40, totalItems: 100, columns: 4, viewportRows: 3, bufferRows: 1, previousStartRow: 0 });
  // focusRow 10 -> startRow 8, render 7..12
  assert.equal(w.startRow, 8);
  assert.equal(w.renderStartRow, 7);
  assert.equal(w.renderEndRow, 12);
  assert.equal(w.startIndex, 28);
  assert.equal(w.endIndex, 48);
});

test('focus above the window pulls it up', () => {
  const w = computeWindow({ focusIndex: 4, totalItems: 100, columns: 4, viewportRows: 3, bufferRows: 1, previousStartRow: 10 });
  assert.equal(w.startRow, 1);
  assert.equal(w.renderStartRow, 0);
});

test('window clamps at the end of the list', () => {
  const w = computeWindow({ focusIndex: 99, totalItems: 100, columns: 4, viewportRows: 3, bufferRows: 1 });
  assert.equal(w.endRow, 25);
  assert.equal(w.endIndex, 100);
  assert.equal(w.startIndex, 21 * 4);
});

test('single column list geometry', () => {
  const w = computeWindow({ focusIndex: 5, totalItems: 20, columns: 1, viewportRows: 4, bufferRows: 1 });
  assert.equal(w.totalRows, 20);
  assert.equal(w.startRow, 2);
  assert.equal(w.startIndex, 1);
  assert.equal(w.endIndex, 7);
});

test('window signature detects focus-only moves vs real window changes (L2)', () => {
  const items = [{ id: 1 }];
  const base = windowSignature({ startIndex: 0, endIndex: 20, focusVisible: true, items });
  // Same window + same items reference => no rebind needed.
  assert.equal(hasWindowChanged(base, windowSignature({ startIndex: 0, endIndex: 20, focusVisible: true, items })), false);
  // Window moved:
  assert.equal(hasWindowChanged(base, windowSignature({ startIndex: 5, endIndex: 20, focusVisible: true, items })), true);
  // Focus visibility toggled:
  assert.equal(hasWindowChanged(base, windowSignature({ startIndex: 0, endIndex: 20, focusVisible: false, items })), true);
  // New items array (even with same contents) conservatively rebinds:
  assert.equal(hasWindowChanged(base, windowSignature({ startIndex: 0, endIndex: 20, focusVisible: true, items: [...items] })), true);
  assert.equal(hasWindowChanged(null, base), true);
});

test('spacer height counts rows times pitch', () => {
  assert.equal(spacerHeight(10, 4, 120), 360); // 3 rows
  assert.equal(spacerHeight(8, 4, 120), 240);
});
