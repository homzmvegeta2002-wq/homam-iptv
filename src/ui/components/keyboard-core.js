// Pure on-screen keyboard state machine (Phase 1).
//
// No DOM here: the component (on-screen-keyboard.js) renders whatever
// this core describes, and all editing behaviour is unit-testable in
// Node. Editing model is deliberately simple for Phase 1 — append at
// end, backspace removes the last character, no cursor navigation.
// A cursor/field model arrives with the real login form in Phase 2.
//
// Layouts cover what TV text entry needs: letters, digits, and the
// punctuation typical of a server URL / username entered on the TV
// itself ( . / : - _ @ ). Password masking is a *view* concern for the
// Phase 2 login form; this core stores the raw string only.

export const LAYOUTS = Object.freeze({
  letters: Object.freeze([
    Object.freeze(['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']),
    Object.freeze(['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p']),
    Object.freeze(['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l']),
    Object.freeze(['z', 'x', 'c', 'v', 'b', 'n', 'm', '.', '-', '_']),
  ]),
  symbols: Object.freeze([
    Object.freeze(['!', '@', '#', '$', '%', '^', '&', '*', '(', ')']),
    Object.freeze(['/', ':', ';', "'", '"', '<', '>', '=', '+', '?']),
    Object.freeze(['[', ']', '{', '}', '\\', '|', '~', '`', ',', '.']),
  ]),
});

export const SPECIAL_KEYS = Object.freeze([
  Object.freeze({ id: 'shift', label: 'Shift' }),
  Object.freeze({ id: 'symbols', label: '?123' }),
  Object.freeze({ id: 'space', label: 'Space' }),
  Object.freeze({ id: 'backspace', label: 'Del' }),
  Object.freeze({ id: 'clear', label: 'Clear' }),
  Object.freeze({ id: 'done', label: 'Done' }),
]);

const SPECIAL_IDS = new Set(SPECIAL_KEYS.map((k) => k.id));

export function createKeyboardState({ initialValue = '', maxLength = 256 } = {}) {
  return {
    value: String(initialValue).slice(0, maxLength),
    shift: false,
    layout: 'letters',
    maxLength,
    submitted: false,
  };
}

function appendChar(state, ch) {
  if (state.value.length >= state.maxLength) return state;
  return { ...state, value: state.value + ch };
}

/**
 * Apply one key press. Pure: always returns a new state object
 * (or a shallow copy when nothing changed).
 *
 * Key ids: single characters from LAYOUTS, or a SPECIAL_KEYS id.
 * `shift` is one-shot for letters (applies to the next letter only,
 * then turns off) — the least surprising behaviour for URL/username
 * entry. `done` sets `submitted: true`; the host view decides what
 * that means. Any subsequent key clears `submitted` again.
 */
export function applyKey(state, keyId) {
  if (!state || typeof keyId !== 'string' || keyId.length === 0) return { ...state };
  const base = { ...state, submitted: false };

  if (keyId === 'done') return { ...base, submitted: true };
  if (keyId === 'backspace') return { ...base, value: base.value.slice(0, -1) };
  if (keyId === 'clear') return { ...base, value: '' };
  if (keyId === 'space') return appendChar(base, ' ');
  if (keyId === 'shift') return { ...base, shift: !base.shift };
  if (keyId === 'symbols') {
    return { ...base, layout: base.layout === 'letters' ? 'symbols' : 'letters' };
  }
  if (SPECIAL_IDS.has(keyId)) return base;

  // Ordinary character key (must be exactly one character).
  if (keyId.length !== 1) return base;
  const isLetter = /[a-z]/.test(keyId);
  const ch = isLetter && base.shift ? keyId.toUpperCase() : keyId;
  return { ...appendChar(base, ch), shift: isLetter ? false : base.shift };
}
