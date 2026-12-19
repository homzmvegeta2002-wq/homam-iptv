// Playback lifecycle manager (Phase 4).
//
// Owns the session generation counter used for stale-operation
// protection and the cleanup registry used at teardown. Deliberately
// small: the controller owns orchestration, this owns "which
// generation is current" and "run these cleanups exactly once".
// Future suspend/resume integration hooks in via onInvalidate /
// registerCleanup without inventing unsupported platform behaviour
// today (no visibilitychange handling is assumed here).

export function createPlaybackLifecycleManager() {
  let generation = 0;
  let disposed = false;
  const cleanups = [];
  const invalidateCallbacks = new Set();

  function runCleanups() {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      try {
        fn();
      } catch {
        /* one failing cleanup must not prevent the rest */
      }
    }
  }

  return {
    getGeneration: () => generation,
    isDisposed: () => disposed,
    isCurrent(candidate) {
      return !disposed && candidate === generation;
    },
    /** Bump the generation and notify listeners (e.g. logout). Safe to call repeatedly. */
    invalidate() {
      if (disposed) return generation;
      generation += 1;
      for (const fn of [...invalidateCallbacks]) fn(generation);
      return generation;
    },
    onInvalidate(fn) {
      invalidateCallbacks.add(fn);
      return () => invalidateCallbacks.delete(fn);
    },
    /**
     * Register a teardown cleanup. Runs exactly once at dispose();
     * registering after disposal runs it immediately.
     */
    registerCleanup(fn) {
      if (disposed) {
        fn();
        return () => {};
      }
      cleanups.push(fn);
      return () => {
        const idx = cleanups.indexOf(fn);
        if (idx >= 0) cleanups.splice(idx, 1);
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      generation += 1;
      for (const fn of [...invalidateCallbacks]) {
        try {
          fn(generation);
        } catch {
          /* keep disposing */
        }
      }
      invalidateCallbacks.clear();
      runCleanups();
    },
    cleanupCount: () => cleanups.length,
  };
}
