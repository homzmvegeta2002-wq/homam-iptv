// Category sidebar for Phase 3 browse views.
//
// Renders one button per entry ({id, name, count}) in a scrollable
// column. Categories are typically tens-to-low-hundreds per panel, so
// rendering them all (unlike catalog items) is acceptable and keeps
// focus movement trivial; the focused button is scrolled into view.
// Buttons are intentionally NOT [data-focusable] — the browse nav
// state machine owns focus while the global FocusManager is suspended;
// pointer hover/click are reported to the host view by delegation.

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * @param {object} options
 * @param {(index:number)=>void} [options.onHover]
 * @param {(index:number)=>void} [options.onSelect]
 */
export function createCategorySidebar(options = {}) {
  const abort = new AbortController();
  const root = el('div', 'category-sidebar');
  const list = el('div', 'cs-list');
  root.append(list);

  let entries = [];
  let buttons = [];

  function render() {
    list.replaceChildren();
    buttons = entries.map((entry, index) => {
      const btn = el('button', 'cs-item');
      btn.type = 'button';
      btn.dataset.index = String(index);
      btn.append(
        el('span', 'cs-item__name', entry.name),
        el('span', 'cs-item__count', entry.count === null || entry.count === undefined ? '' : String(entry.count)),
      );
      list.append(btn);
      return btn;
    });
  }

  function setEntries(nextEntries) {
    entries = Array.isArray(nextEntries) ? nextEntries : [];
    render();
  }

  /** Highlight active (selected) and focused entries; scroll focused into view. */
  function setFocused(focusedIndex, activeId, { showFocus = true } = {}) {
    entries.forEach((entry, i) => {
      const btn = buttons[i];
      if (!btn) return;
      btn.classList.toggle('is-active', entry.id === activeId);
      btn.classList.toggle('is-focused', showFocus && i === focusedIndex);
    });
    const focusedBtn = buttons[focusedIndex];
    if (focusedBtn && showFocus) {
      try {
        focusedBtn.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      } catch {
        /* best effort */
      }
    }
  }

  function indexFromEvent(event) {
    const btn = event.target?.closest?.('.cs-item');
    if (!btn) return -1;
    const idx = Number(btn.dataset.index);
    return Number.isInteger(idx) && idx >= 0 ? idx : -1;
  }

  root.addEventListener(
    'pointermove',
    (event) => {
      const idx = indexFromEvent(event);
      if (idx >= 0) options.onHover?.(idx);
    },
    { signal: abort.signal },
  );
  root.addEventListener(
    'click',
    (event) => {
      const idx = indexFromEvent(event);
      if (idx >= 0) options.onSelect?.(idx);
    },
    { signal: abort.signal },
  );

  return {
    el: root,
    setEntries,
    setFocused,
    getEntries: () => [...entries],
    destroy() {
      abort.abort();
      root.remove();
    },
  };
}
