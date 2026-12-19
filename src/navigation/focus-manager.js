// DOM adapter around spatial-core.js — owns real key/pointer events and
// the visual ".is-focused" state for the currently mounted view.
//
// Dual input, last-input-wins (Magic Remote):
//   - Directional keys / Enter / Back  -> spatial mode via spatial-core.
//   - pointermove over a [data-focusable] element -> pointer mode: focus
//     follows the Magic Remote cursor; click activates.
//   - Any direction key instantly returns to spatial mode and moves focus
//     from wherever the pointer left it. There is no mode toggle in the UI.
//
// Focusable contract: any element with [data-focusable] that is visible
// (non-zero rect) and not [disabled] / aria-disabled participates. Views
// must rebuild/refresh focusables on mount (focusManager.refresh()).
// All listeners are registered with one AbortController so unmount()
// removes everything — no leaked handlers across views.

import { ACTIONS, normalizeKey, isDirectionAction, shouldSuppressKeyRepeat } from '../platform/keys.js';
import { findNearest } from './spatial-core.js';

const FOCUSABLE_SELECTOR = '[data-focusable]';

function toRect(el) {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
}

function isUsable(el) {
  if (!el || el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') {
    return false;
  }
  // Hidden-by-visibility elements (e.g. auto-hidden player overlay)
  // must not receive focus even though their rect is non-zero.
  try {
    if (typeof getComputedStyle === 'function') {
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none') return false;
    }
  } catch {
    /* computed style unavailable: fall through to the rect check */
  }
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

/**
 * @param {object} options
 * @param {Document} [options.documentRef]  defaults to global document
 * @param {(el:Element)=>void} [options.onActivate]  Enter/click on the focused element
 * @param {()=>void} [options.onBack]               Back key (461/10009) pressed
 */
export function createFocusManager(options = {}) {
  const doc = options.documentRef ?? document;
  const onActivate = options.onActivate ?? (() => {});
  const onBack = options.onBack ?? (() => {});

  const abort = new AbortController();
  let focusedEl = null;
  let mode = 'spatial'; // 'spatial' | 'pointer'
  let suspended = false; // Phase 3: browse views run their own nav model

  function getFocusables() {
    return [...doc.querySelectorAll(FOCUSABLE_SELECTOR)].filter(isUsable);
  }

  function setFocus(el) {
    if (focusedEl && focusedEl !== el) focusedEl.classList.remove('is-focused');
    focusedEl = el ?? null;
    if (focusedEl) {
      focusedEl.classList.add('is-focused');
      // Keep the newly focused element visible inside scrollable
      // containers (category sidebar, episode lists). No-op when the
      // element is already on screen, e.g. all Phase 1 screens.
      try {
        focusedEl.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      } catch {
        /* older engines: scrolling is best-effort */
      }
    }
  }

  function focusById(id) {
    const el = id ? doc.getElementById(id) : null;
    if (el && isUsable(el)) {
      setFocus(el);
      return true;
    }
    return false;
  }

  /**
   * (Re)collect focusables after a view mounts or re-renders.
   * Prefers an explicit id, then [data-autofocus], then the first focusable.
   */
  function refresh({ focusId } = {}) {
    if (suspended) return focusedEl;
    if (focusId && focusById(focusId)) return focusedEl;
    const preferred = doc.querySelector('[data-autofocus]');
    if (preferred && isUsable(preferred)) {
      setFocus(preferred);
      return focusedEl;
    }
    const [first] = getFocusables();
    setFocus(first ?? null);
    return focusedEl;
  }

  function move(action) {
    if (!focusedEl) {
      refresh();
      return true;
    }
    const candidates = getFocusables().filter((el) => el !== focusedEl);
    const idx = findNearest(toRect(focusedEl), candidates.map(toRect), action);
    if (idx === -1) return true; // at edge: swallow the key, keep focus put
    setFocus(candidates[idx]);
    return true;
  }

  function handleKeydown(event) {
    if (suspended) return; // Phase 3 browse views handle keys themselves
    const action = normalizeKey(event);
    if (!action) return;
    // Held-key repeats must not re-activate Enter/Back (arrows repeat
    // intentionally for navigation and are unaffected).
    if (shouldSuppressKeyRepeat(event, action)) {
      event.preventDefault();
      return;
    }
    if (isDirectionAction(action)) {
      mode = 'spatial';
      event.preventDefault();
      move(action);
    } else if (action === ACTIONS.ENTER) {
      if (focusedEl) {
        event.preventDefault();
        mode = 'spatial';
        onActivate(focusedEl);
      }
    } else if (action === ACTIONS.BACK) {
      event.preventDefault();
      onBack();
    }
    // Media/channel actions are intentionally not handled in Phase 1;
    // the player (Phase 4) will subscribe to them via its own listener.
  }

  function handlePointerOver(event) {
    if (suspended) return;
    const el = event.target?.closest?.(FOCUSABLE_SELECTOR);
    if (el && isUsable(el) && el !== focusedEl) {
      mode = 'pointer';
      setFocus(el);
    }
  }

  function handleClick(event) {
    if (suspended) return;
    const el = event.target?.closest?.(FOCUSABLE_SELECTOR);
    if (el && isUsable(el)) {
      mode = 'pointer';
      setFocus(el);
      onActivate(el);
    }
  }

  doc.addEventListener('keydown', handleKeydown, { signal: abort.signal });
  doc.addEventListener('pointermove', handlePointerOver, { signal: abort.signal });
  doc.addEventListener('mouseover', handlePointerOver, { signal: abort.signal });
  doc.addEventListener('click', handleClick, { signal: abort.signal });

  /**
   * Yield/restore global navigation. Browse views suspend while their
   * index-based controller owns the keys (clearing any stale focus
   * highlight), and resume on unmount/search-open.
   */
  function setSuspended(value) {
    suspended = Boolean(value);
    if (suspended && focusedEl) {
      focusedEl.classList.remove('is-focused');
      focusedEl = null;
    }
  }

  return {
    refresh,
    focusById,
    setFocus,
    setSuspended,
    isSuspended: () => suspended,
    getFocused: () => focusedEl,
    getMode: () => mode,
    getFocusables,
    destroy() {
      abort.abort();
      setFocus(null);
    },
  };
}
