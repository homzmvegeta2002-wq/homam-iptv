// App visibility lifecycle (Phase A, F): one visibilitychange listener
// with injectable document for tests. Deliberately minimal and safe:
//   - on hide: notify only (Live playback intentionally keeps running;
//     no API requests, no media teardown, no credential access).
//   - on show: notify so the shell can restore focus/OSD without
//     duplicating requests or media sessions.
// Listeners are AbortController-scoped; destroy() removes everything.

export function createAppLifecycle({ documentRef = document, onHidden = null, onVisible = null } = {}) {
  const abort = new AbortController();
  let disposed = false;

  const handler = () => {
    if (disposed) return;
    if (documentRef?.hidden) onHidden?.();
    else onVisible?.();
  };

  try {
    documentRef?.addEventListener?.('visibilitychange', handler, { signal: abort.signal });
  } catch {
    /* no DOM in this environment */
  }

  return {
    isHidden: () => Boolean(documentRef?.hidden),
    destroy() {
      if (disposed) return;
      disposed = true;
      abort.abort();
    },
    isDisposed: () => disposed,
  };
}
