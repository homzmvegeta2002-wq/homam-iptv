// Minimal view-stack router.
//
// The router owns *where we are*; the app shell (app.js) owns *how a
// view is mounted/unmounted* and reacts to onChange. Keeping the stack
// logic DOM-free makes Back behaviour unit-testable today and keeps the
// Phase 2+ navigation rules (player intercepts Back to stop playback
// first, modals trap Back, ...) implementable in exactly one place.

export function createRouter({ onChange } = {}) {
  const stack = []; // entries: { name, params }

  function notify() {
    onChange?.(current(), stack.length);
  }

  function current() {
    return stack.length > 0 ? stack[stack.length - 1] : null;
  }

  function push(name, params) {
    const entry = { name, params: params ?? {} };
    stack.push(entry);
    notify();
    return entry;
  }

  function replace(name, params) {
    const entry = { name, params: params ?? {} };
    if (stack.length > 0) stack[stack.length - 1] = entry;
    else stack.push(entry);
    notify();
    return entry;
  }

  /** @returns {boolean} true if a view was popped */
  function pop() {
    if (stack.length <= 1) return false;
    stack.pop();
    notify();
    return true;
  }

  function reset(name, params) {
    stack.length = 0;
    return push(name, params);
  }

  return {
    push,
    replace,
    pop,
    reset,
    current,
    canGoBack: () => stack.length > 1,
    depth: () => stack.length,
  };
}
