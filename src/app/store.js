// Tiny pub/sub store — deliberately boring.
// No framework reactivity: views read state on mount and subscribe to
// the slices they care about. setState merges a patch (or a function
// returning one) and notifies synchronously; listeners receive the new
// state. subscribe() returns an unsubscribe function.

export function createStore(initialState = {}) {
  let state = { ...initialState };
  const listeners = new Set();

  function getState() {
    return state;
  }

  function setState(patch) {
    const partial = typeof patch === 'function' ? patch(state) : patch;
    if (!partial || typeof partial !== 'object') return state;
    state = { ...state, ...partial };
    for (const listener of [...listeners]) listener(state);
    return state;
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  return { getState, setState, subscribe };
}
