// Search interaction core (Phase A, D): pure state for the global search
// view so typing/navigation/selection semantics are testable without a
// DOM. The view renders what this describes; text input reuses the
// existing keyboard-core editing model.

import { createKeyboardState, applyKey } from '../ui/components/keyboard-core.js';
import { groupSearchResults } from './global-search.js';

const GROUP_ORDER = ['live', 'vod', 'series'];

/**
 * @param {object} options
 * @param {string} [options.query]
 * @param {{live?:object[], vod?:object[], series?:object[]}} [options.catalogs]
 */
export function createSearchState({ query = '', catalogs = {} } = {}) {
  const keyboard = createKeyboardState({ initialValue: query, maxLength: 80 });
  return buildState(keyboard, catalogs);
}

function buildState(keyboard, catalogs) {
  const results = groupSearchResults(keyboard.value, catalogs);
  const flat = [];
  for (const type of GROUP_ORDER) {
    for (const item of results.groups[type]) flat.push({ type, item });
  }
  return { keyboard, results, flat, selectedIndex: flat.length > 0 ? 0 : -1 };
}

/** Type one on-screen-keyboard key; returns the next state. */
export function applySearchKey(state, keyId, catalogs) {
  const keyboard = applyKey(state.keyboard, keyId);
  // Preserve selection position across re-filtering where possible.
  const next = buildState(keyboard, catalogs);
  if (next.flat.length === 0) return next;
  const previous = state.flat[state.selectedIndex];
  if (previous) {
    const idx = next.flat.findIndex(
      (entry) => entry.type === previous.type && entry.item === previous.item,
    );
    if (idx >= 0) next.selectedIndex = idx;
  }
  return next;
}

/** Move selection by delta (Up/Down in the flat grouped list). */
export function moveSearchSelection(state, delta) {
  if (state.flat.length === 0) return state;
  const next = Math.min(state.flat.length - 1, Math.max(0, state.selectedIndex + Math.trunc(delta) || 0));
  return { ...state, selectedIndex: next };
}

export function selectedSearchEntry(state) {
  return state.flat[state.selectedIndex] ?? null;
}

/**
 * Status the view renders:
 * 'idle' (empty query), 'no-results', 'ready', 'loading', 'error'.
 */
export function searchStatus(state, { loading = false, error = null } = {}) {
  if (error) return 'error';
  if (loading) return 'loading';
  if (state.keyboard.value.trim() === '') return 'idle';
  return state.flat.length === 0 ? 'no-results' : 'ready';
}
