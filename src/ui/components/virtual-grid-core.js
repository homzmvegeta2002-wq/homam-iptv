// Pure window geometry for the Phase 3 virtualized grid/list.
// The DOM component (virtual-grid.js) owns recycled cells; every
// "which rows exist / where does the window start" decision is here
// and unit-tested. Rows are counted in grid rows (items per row =
// columns); the focused item's row is always inside the window.

const clamp = (v, min, max) => Math.min(Math.max(v, min), Math.max(min, max));

/**
 * Compute the render window for a focus index.
 * @returns {{totalRows:number, startRow:number, endRow:number,
 *            renderStartRow:number, renderEndRow:number,
 *            startIndex:number, endIndex:number}}
 *   [startRow,endRow) is the visible window; [renderStartRow,
 *   renderEndRow) widens it by `bufferRows` above/below for smooth
 *   scrolling; [startIndex,endIndex) are the item indices to bind.
 */
export function computeWindow({
  focusIndex = 0,
  totalItems = 0,
  columns = 1,
  viewportRows = 3,
  bufferRows = 1,
  previousStartRow = 0,
} = {}) {
  const cols = Math.max(1, Math.trunc(columns) || 1);
  const total = Math.max(0, Math.trunc(totalItems) || 0);
  const viewRows = Math.max(1, Math.trunc(viewportRows) || 1);
  const buffer = Math.max(0, Math.trunc(bufferRows) || 0);
  const totalRows = total === 0 ? 0 : Math.ceil(total / cols);

  if (totalRows === 0) {
    return { totalRows: 0, startRow: 0, endRow: 0, renderStartRow: 0, renderEndRow: 0, startIndex: 0, endIndex: 0 };
  }

  const focus = clamp(Math.trunc(focusIndex) || 0, 0, total - 1);
  const focusRow = Math.floor(focus / cols);
  const maxStart = Math.max(0, totalRows - viewRows);

  let startRow = clamp(Math.trunc(previousStartRow) || 0, 0, maxStart);
  if (focusRow < startRow) startRow = focusRow;
  else if (focusRow >= startRow + viewRows) startRow = focusRow - viewRows + 1;
  startRow = clamp(startRow, 0, maxStart);

  const endRow = Math.min(totalRows, startRow + viewRows);
  const renderStartRow = Math.max(0, startRow - buffer);
  const renderEndRow = Math.min(totalRows, endRow + buffer);

  return {
    totalRows,
    startRow,
    endRow,
    renderStartRow,
    renderEndRow,
    startIndex: renderStartRow * cols,
    endIndex: Math.min(total, renderEndRow * cols),
  };
}

/**
 * Identity of a rendered window for rebind-skipping (L2). `items` is
 * compared by reference: filtered lists are new arrays, so a reference
 * change conservatively counts as a change (correctness over speed).
 */
export function windowSignature({ startIndex, endIndex, focusVisible, items }) {
  return { startIndex, endIndex, focusVisible: Boolean(focusVisible), items };
}

export function hasWindowChanged(previous, next) {
  if (!previous || !next) return true;
  return (
    previous.startIndex !== next.startIndex ||
    previous.endIndex !== next.endIndex ||
    previous.focusVisible !== next.focusVisible ||
    previous.items !== next.items
  );
}

/** Pixel height of the spacer for a given item count/columns/row pitch. */
export function spacerHeight(totalItems, columns, rowPitch) {
  const cols = Math.max(1, Math.trunc(columns) || 1);
  const total = Math.max(0, Math.trunc(totalItems) || 0);
  if (total === 0) return 0;
  return Math.ceil(total / cols) * Math.max(1, rowPitch);
}
