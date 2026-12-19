// Lightweight windowed grid/list for Phase 3 browsing.
//
// A fixed pool of recycled cells (buttons) is absolutely positioned
// inside a full-height spacer. Only the rows around the current focus
// are bound to items — DOM node count stays ~30 whether the catalog
// has 50 or 50,000 entries. Geometry decisions live in
// virtual-grid-core.js (pure, unit-tested); this file owns DOM only.
//
// Cells are NOT [data-focusable]: browse views run their own
// index-based navigation (browse-nav-core) while the global
// FocusManager is suspended, so there is exactly one focus model per
// screen. Pointer input is handled here via delegation (hover moves
// the index, click activates) — Magic Remote and mouse both work.
//
// Artwork/text binding is delegated to the host view's bindCell
// callback, which must use textContent/property assignment only.

import { computeWindow, spacerHeight, windowSignature, hasWindowChanged } from './virtual-grid-core.js';

function el(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

/**
 * @param {object} options
 * @param {HTMLElement} options.parent  element to append the grid root into
 * @param {number} options.columns
 * @param {number} options.rowPitch     vertical pitch per row in px (incl. gap)
 * @param {number} options.gap
 * @param {number} options.viewportHeight  visible height in px
 * @param {string} [options.cellClass]
 * @param {(cell:HTMLElement)=>object} options.mountCell  build cell internals, return refs
 * @param {(refs:object,item:object,index:number)=>void} options.bindCell
 * @param {(index:number)=>void} [options.onHoverItem]
 * @param {(index:number)=>void} [options.onActivateItem]
 */
export function createVirtualGrid(options) {
  const columns = Math.max(1, Math.trunc(options.columns) || 1);
  const rowPitch = Math.max(40, Math.trunc(options.rowPitch) || 100);
  const gap = Math.max(0, Math.trunc(options.gap ?? 16) || 0);
  // Floor (not ceil): only complete rows are considered visible, so no
  // row is half-clipped at the bottom edge. The buffer row below the
  // window is still rendered but hidden by the container's overflow.
  const viewportRows = Math.max(1, Math.floor((options.viewportHeight || 600) / rowPitch));
  const bufferRows = 1;
  const poolCount = columns * (viewportRows + bufferRows * 2);

  const abort = new AbortController();
  const root = el('div', 'vgrid');
  root.style.height = `${options.viewportHeight || 600}px`;
  const spacer = el('div', 'vgrid__spacer');
  root.append(spacer);
  options.parent.append(root);

  const cells = [];
  for (let i = 0; i < poolCount; i += 1) {
    const cell = el('button', `vgrid__cell${options.cellClass ? ` ${options.cellClass}` : ''}`);
    cell.type = 'button';
    cell.dataset.index = '-1';
    const refs = options.mountCell(cell);
    spacer.append(cell);
    cells.push({ el: cell, refs });
  }

  let items = [];
  let focusIndex = 0;
  let focusVisible = true;
  let startRow = 0;
  let lastSignature = null;

  function cellWidth() {
    const w = root.clientWidth || 1200;
    return Math.max(60, (w - gap * (columns - 1)) / columns);
  }

  function layout() {
    const win = computeWindow({
      focusIndex,
      totalItems: items.length,
      columns,
      viewportRows,
      bufferRows,
      previousStartRow: startRow,
    });
    startRow = win.startRow;

    // Focus-only movement inside an unchanged window must not rebind
    // every pooled cell (L2): only the focus class moves.
    const signature = windowSignature({
      startIndex: win.startIndex,
      endIndex: win.endIndex,
      focusVisible,
      items,
    });
    if (!hasWindowChanged(lastSignature, signature)) {
      for (const { el: cellEl } of cells) {
        if (cellEl.dataset.index === '-1') continue;
        cellEl.classList.toggle('is-focused', focusVisible && Number(cellEl.dataset.index) === focusIndex);
      }
      return;
    }
    lastSignature = signature;

    spacer.style.height = `${spacerHeight(items.length, columns, rowPitch)}px`;
    const cw = cellWidth();
    const ch = rowPitch - gap;

    for (let p = 0; p < cells.length; p += 1) {
      const idx = win.startIndex + p;
      const { el: cellEl, refs } = cells[p];
      if (idx >= win.endIndex || idx >= items.length) {
        cellEl.style.display = 'none';
        cellEl.dataset.index = '-1';
        cellEl.classList.remove('is-focused');
        continue;
      }
      const row = Math.floor(idx / columns);
      const col = idx % columns;
      cellEl.style.display = '';
      cellEl.style.width = `${cw}px`;
      cellEl.style.height = `${ch}px`;
      cellEl.style.transform = `translate(${col * (cw + gap)}px, ${row * rowPitch}px)`;
      cellEl.dataset.index = String(idx);
      cellEl.classList.toggle('is-focused', focusVisible && idx === focusIndex);
      options.bindCell(refs, items[idx], idx);
    }
  }

  function indexFromEvent(event) {
    const cellEl = event.target?.closest?.('.vgrid__cell');
    if (!cellEl) return -1;
    const idx = Number(cellEl.dataset.index);
    return Number.isInteger(idx) && idx >= 0 ? idx : -1;
  }

  let hoverIndex = -1;
  root.addEventListener(
    'pointermove',
    (event) => {
      const idx = indexFromEvent(event);
      if (idx >= 0 && idx !== hoverIndex) {
        hoverIndex = idx;
        options.onHoverItem?.(idx);
      }
    },
    { signal: abort.signal },
  );
  root.addEventListener('mouseover', (event) => {
    const idx = indexFromEvent(event);
    if (idx >= 0 && idx !== hoverIndex) {
      hoverIndex = idx;
      options.onHoverItem?.(idx);
    }
  }, { signal: abort.signal });
  root.addEventListener(
    'click',
    (event) => {
      const idx = indexFromEvent(event);
      if (idx >= 0) options.onActivateItem?.(idx);
    },
    { signal: abort.signal },
  );

  return {
    el: root,
    setItems(nextItems) {
      items = Array.isArray(nextItems) ? nextItems : [];
      focusIndex = Math.min(focusIndex, Math.max(0, items.length - 1));
      layout();
    },
    setFocusIndex(index, { visible = true } = {}) {
      focusIndex = Math.min(Math.max(0, Math.trunc(index) || 0), Math.max(0, items.length - 1));
      focusVisible = visible;
      layout();
    },
    getFocusIndex: () => focusIndex,
    layout,
    destroy() {
      abort.abort();
      root.remove();
    },
  };
}
