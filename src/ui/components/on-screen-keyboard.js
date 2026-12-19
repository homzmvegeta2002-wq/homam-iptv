// DOM on-screen keyboard for TV remote + Magic Remote entry.
//
// Rendering only — all editing behaviour lives in keyboard-core.js.
// Keys are ordinary [data-focusable] buttons, so the central
// FocusManager drives them with D-pad spatial navigation AND with the
// Magic Remote pointer (hover focuses, click activates) with no extra
// code here. This component exposes handleKey(keyId) for the host
// view's activation callback (Enter/click routed by the app).
//
// After a re-render (shift/layout change) the previously focused key
// loses its DOM node. To avoid dropping TV focus to "first element",
// the component asks the host (via onRefocus) to refocus the same key
// id in the new render.

import { LAYOUTS, SPECIAL_KEYS, createKeyboardState, applyKey } from './keyboard-core.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * @param {object} options
 * @param {string} [options.initialValue]
 * @param {number} [options.maxLength]
 * @param {(value:string)=>void} [options.onChange]
 * @param {(value:string)=>void} [options.onDone]
 * @param {(keyId:string)=>void} [options.onRefocus]  host refocuses this key id after re-render
 */
export function createOnScreenKeyboard(options = {}) {
  const onChange = options.onChange ?? (() => {});
  const onDone = options.onDone ?? (() => {});
  const onRefocus = options.onRefocus ?? (() => {});

  let state = createKeyboardState(options);
  const root = el('div', 'osk');

  function keyButton(id, label) {
    const btn = el('button', 'osk__key', label);
    btn.type = 'button';
    btn.id = `osk-key-${id}`;
    btn.dataset.focusable = '';
    btn.dataset.key = id;
    if (id === 'shift') btn.dataset.active = state.shift ? 'true' : 'false';
    if (id === 'symbols') {
      btn.dataset.active = state.layout === 'symbols' ? 'true' : 'false';
      btn.textContent = state.layout === 'symbols' ? 'ABC' : '?123';
    }
    return btn;
  }

  function render(refocusId = null) {
    root.replaceChildren();
    for (const row of LAYOUTS[state.layout]) {
      const rowEl = el('div', 'osk__row');
      for (const ch of row) rowEl.append(keyButton(ch, state.shift && /[a-z]/.test(ch) ? ch.toUpperCase() : ch));
      root.append(rowEl);
    }
    const specialRow = el('div', 'osk__row osk__row--special');
    for (const key of SPECIAL_KEYS) specialRow.append(keyButton(key.id, key.label));
    root.append(specialRow);
    if (refocusId) onRefocus(refocusId);
  }

  function handleKey(keyId) {
    const prevValue = state.value;
    state = applyKey(state, keyId);
    if (state.value !== prevValue) onChange(state.value);
    if (state.submitted) onDone(state.value);
    // Character keys keep the same node (no re-render needed) unless
    // shift was one-shot-consumed, in which case labels change.
    const needsRender =
      keyId === 'shift' || keyId === 'symbols' || (keyId.length === 1 && /[a-z]/i.test(keyId));
    if (needsRender) render(keyId === 'symbols' ? 'symbols' : keyId);
    return state;
  }

  render();

  return {
    el: root,
    handleKey,
    getValue: () => state.value,
    getState: () => state,
    setValue(value) {
      state = { ...state, value: String(value ?? '') };
    },
    render,
  };
}
