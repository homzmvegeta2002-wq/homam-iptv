// Resume progress tracker (Phase 10B).
//
// Subscribes to controller progress + state snapshots and persists
// VOD/episode positions through the resume store:
//   - throttled saves during playback (default every 10s of wall time,
//     plus on every progress second-change the store de-dupes by
//     key/position relevance — writes stay bounded and failure-safe)
//   - flush on PAUSED and STOPPED, removal on ENDED
//   - Live TV is never saved (source contentType gate)
//   - session invalidation (logout/auth reset) clears the store and
//     stops tracking until a new source is loaded
// The tracker never reads URLs or credentials; it works from the
// controller's validated current source + position info only.

import { PlaybackState } from './playback-state.js';

export const RESUME_SAVE_INTERVAL_MS = 10_000;

export function createResumeTracker({
  controller,
  resumeStore,
  session = null,
  saveIntervalMs = RESUME_SAVE_INTERVAL_MS,
  nowFn = () => Date.now(),
} = {}) {
  if (!controller || !resumeStore) {
    throw new Error('createResumeTracker requires controller and resumeStore');
  }

  let disposed = false;
  let lastSavedAtByKey = new Map();
  let lastSavedPositionByKey = new Map();

  function currentSaveableSource() {
    try {
      const source = controller.getCurrentSource?.();
      if (!source) return null;
      if (source.contentType !== 'vod' && source.contentType !== 'series-episode') return null;
      return source;
    } catch {
      return null;
    }
  }

  function saveNow(info, { force = false } = {}) {
    if (disposed) return;
    const source = currentSaveableSource();
    if (!source) return;
    const positionSeconds = info?.positionSeconds;
    if (typeof positionSeconds !== 'number' || !Number.isFinite(positionSeconds)) return;
    const key = `${source.contentType}:${source.seriesId ?? ''}:${source.providerId}`;
    const now = nowFn();
    const lastAt = lastSavedAtByKey.get(key) ?? 0;
    const lastPos = lastSavedPositionByKey.get(key);
    if (!force && now - lastAt < saveIntervalMs && lastPos !== undefined) return;
    const result = resumeStore.saveProgress(source, positionSeconds, info.durationSeconds ?? null);
    if (result.saved) {
      lastSavedAtByKey.set(key, now);
      lastSavedPositionByKey.set(key, positionSeconds);
    } else if (result.completed) {
      lastSavedAtByKey.delete(key);
      lastSavedPositionByKey.delete(key);
    }
  }

  const unsubscribeProgress = controller.subscribeProgress?.((info) => {
    saveNow(info);
  }) ?? (() => {});

  const unsubscribeState = controller.subscribe?.((snap) => {
    if (disposed) return;
    if (snap.state === PlaybackState.ENDED) {
      const source = currentSaveableSource();
      if (source) {
        // Completed playback removes the resume record outright.
        resumeStore.remove({
          contentType: source.contentType,
          providerId: source.providerId,
          seriesId: source.seriesId,
          episodeId: source.providerId,
        });
        const key = `${source.contentType}:${source.seriesId ?? ''}:${source.providerId}`;
        lastSavedAtByKey.delete(key);
        lastSavedPositionByKey.delete(key);
      }
      return;
    }
    if (snap.state === PlaybackState.PAUSED || snap.state === PlaybackState.STOPPED) {
      let info = null;
      try {
        info = controller.getPositionInfo?.() ?? null;
      } catch {
        info = null;
      }
      if (info) saveNow(info, { force: true });
    }
  }) ?? (() => {});

  let unsubscribeInvalidation = null;
  if (typeof session?.onSessionInvalidated === 'function') {
    unsubscribeInvalidation = session.onSessionInvalidated(() => {
      if (disposed) return;
      lastSavedAtByKey.clear();
      lastSavedPositionByKey.clear();
      resumeStore.clearAll();
    });
  }

  return {
    /** Manual flush (e.g. future suspend hooks). Safe anytime. */
    flush() {
      let info = null;
      try {
        info = controller.getPositionInfo?.() ?? null;
      } catch {
        info = null;
      }
      if (info) saveNow(info, { force: true });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      try {
        unsubscribeProgress();
      } catch {
        /* ignore */
      }
      try {
        unsubscribeState();
      } catch {
        /* ignore */
      }
      unsubscribeInvalidation?.();
      unsubscribeInvalidation = null;
      lastSavedAtByKey.clear();
      lastSavedPositionByKey.clear();
    },
    isDisposed: () => disposed,
  };
}
