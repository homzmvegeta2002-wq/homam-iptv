// Bounded EPG programme-progress ticker (Phase 13.5).
//
// One timer, owned by whoever creates it (the mounted player view).
// Every tick re-reads the EXISTING EPG cache through the injected
// `read` callback (no network, no provider requests) and reports a
// clamped 0..100 percentage computed from the cached programme's
// start/end timestamps. At a programme boundary the read callback
// simply returns the newly-current cached programme (or null when the
// cache has nothing honest to show). The scheduler is injectable so
// tests are deterministic without timers.

export const PROGRAMME_PROGRESS_INTERVAL_MS = 20_000;

/** Clamp to [0,100]; null for invalid timestamps or an empty range. */
export function computeClampedProgress(startMs, endMs, nowMs) {
  const valid = (n) => typeof n === 'number' && Number.isFinite(n);
  if (!valid(startMs) || !valid(endMs) || !valid(nowMs)) return null;
  if (endMs <= startMs) return null;
  if (nowMs <= startMs) return 0;
  if (nowMs >= endMs) return 100;
  return ((nowMs - startMs) / (endMs - startMs)) * 100;
}

/**
 * @param {object} options
 * @param {(nowMs:number)=>object|null} options.read  cached-data reader
 * @param {(info:object|null)=>void} [options.onTick]
 * @param {number} [options.intervalMs]
 * @param {Function} [options.scheduleFn]  defaults to setTimeout
 * @param {Function} [options.cancelFn]    defaults to clearTimeout
 * @param {()=>number} [options.nowFn]
 */
export function createProgrammeProgressTicker({
  read,
  onTick,
  intervalMs = PROGRAMME_PROGRESS_INTERVAL_MS,
  scheduleFn = setTimeout,
  cancelFn = clearTimeout,
  nowFn = () => Date.now(),
} = {}) {
  let handle = null;
  let running = false;

  function tick() {
    handle = null;
    if (!running) return;
    let info = null;
    try {
      info = typeof read === 'function' ? read(nowFn()) : null;
    } catch {
      info = null; // a failing reader must not kill the ticker
    }
    try {
      onTick?.(info);
    } catch {
      /* a failing consumer must not kill the ticker */
    }
    if (running) handle = scheduleFn(tick, intervalMs);
  }

  return {
    start() {
      if (running) return;
      running = true;
      tick();
    },
    stop() {
      running = false;
      if (handle !== null) {
        try {
          cancelFn(handle);
        } catch {
          /* ignore */
        }
        handle = null;
      }
    },
    /** Manual tick (exposed for tests / boundary refresh). */
    refresh() {
      if (running) tick();
    },
    isRunning: () => running,
  };
}
