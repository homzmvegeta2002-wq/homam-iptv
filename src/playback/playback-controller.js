// PlaybackController (Phase 4) — orchestration only.
//
// Coordinates a validated PlaybackSource, a resolver (source →
// resolved URL, memory-only), a media adapter (native or fake), the
// state machine, and the lifecycle generation. It never builds stream
// URLs itself, never logs them, and never exposes them in snapshots,
// errors, or events (snapshots carry content identity + state only).
//
// Stale-operation protection mirrors the repository pattern: every
// load/play captures the current generation; stop/invalidate/dispose
// bump it, and late completions from older generations are ignored.

import { PlaybackState, createPlaybackStateMachine } from './playback-state.js';
import {
  createPlaybackError,
  isPlaybackError,
  normalizeMediaError,
  PlaybackErrorCode,
} from './playback-errors.js';
import {
  validatePlaybackSource,
  validateResolvedUrl,
} from './playback-source.js';
import { createPlaybackLifecycleManager } from './playback-lifecycle.js';
import { computeSeekProgress, sanitizeDuration, sanitizePosition } from './playback-seek.js';

/** Default stall window: BUFFERING longer than this escalates to a recoverable ERROR. */
export const DEFAULT_STALL_TIMEOUT_MS = 15000;

export function createPlaybackController({
  adapter,
  resolver,
  credentialsProvider = null,
  lifecycleManager = null,
  onStateChange = null,
  stallTimeoutMs = DEFAULT_STALL_TIMEOUT_MS,
  scheduler = null,
} = {}) {
  const sched = scheduler ?? {
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (handle) => clearTimeout(handle),
  };
  if (!adapter || typeof adapter.onEvent !== 'function' || typeof adapter.setSource !== 'function') {
    throw createPlaybackError(PlaybackErrorCode.VALIDATION);
  }
  if (!resolver || typeof resolver.resolve !== 'function') {
    throw createPlaybackError(PlaybackErrorCode.VALIDATION);
  }

  const lifecycle = lifecycleManager ?? createPlaybackLifecycleManager();
  const machine = createPlaybackStateMachine();
  const subscribers = new Set();

  let generation = 0;
  let disposed = false;
  let currentSource = null; // validated PlaybackSource (no URL ever)
  let resolvedRef = null; // {url} — memory only, cleared on stop/invalidate
  let currentError = null; // {code, userMessage} | null
  let playInFlight = null;
  let watchdogTimer = null;
  const progressListeners = new Set();
  const trackListeners = new Set();
  let lastProgressKey = null;

  const isStale = (gen) => disposed || gen !== generation;

  function readAudioTracks() {
    try {
      return typeof adapter.getAudioTracks === 'function' ? adapter.getAudioTracks() : null;
    } catch {
      return null;
    }
  }

  function readTextTracks() {
    try {
      return typeof adapter.getTextTracks === 'function' ? adapter.getTextTracks() : null;
    } catch {
      return null;
    }
  }

  function getPositionInfo() {
    let positionSeconds = null;
    let durationSeconds = null;
    let seekableRanges = [];
    try {
      positionSeconds = sanitizePosition(adapter.getPosition?.());
    } catch {
      positionSeconds = null;
    }
    try {
      durationSeconds = sanitizeDuration(adapter.getDuration?.());
    } catch {
      durationSeconds = null;
    }
    try {
      const raw = adapter.getSeekableRanges?.();
      if (Array.isArray(raw)) {
        seekableRanges = raw.filter(
          (r) => r && Number.isFinite(r.start) && Number.isFinite(r.end) && r.end > r.start,
        );
      }
    } catch {
      seekableRanges = [];
    }
    return {
      positionSeconds,
      durationSeconds,
      seekableRanges,
      seekable: seekableRanges.length > 0,
      progressPercent: computeSeekProgress(positionSeconds, durationSeconds),
    };
  }

  function emitProgress(force = false) {
    const info = getPositionInfo();
    const key = `${info.positionSeconds}|${info.durationSeconds}|${info.seekable}`;
    if (!force && key === lastProgressKey) return;
    lastProgressKey = key;
    for (const fn of [...progressListeners]) fn(info);
  }

  function snapshot() {
    const info = getPositionInfo();
    return {
      state: machine.getState(),
      contentType: currentSource?.contentType ?? null,
      contentId: currentSource?.providerId ?? null,
      errorCode: currentError?.code ?? null,
      errorMessage: currentError?.userMessage ?? null,
      positionSeconds: info.positionSeconds,
      durationSeconds: info.durationSeconds,
      seekable: info.seekable,
      progressPercent: info.progressPercent,
    };
  }

  function cancelWatchdog() {
    if (watchdogTimer !== null) {
      try {
        sched.clearTimeout(watchdogTimer);
      } catch {
        /* ignore */
      }
      watchdogTimer = null;
    }
  }

  function armWatchdog(gen) {
    cancelWatchdog();
    if (!(stallTimeoutMs > 0)) return;
    watchdogTimer = sched.setTimeout(() => {
      watchdogTimer = null;
      if (isStale(gen) || machine.getState() !== PlaybackState.BUFFERING) return;
      failWith(
        createPlaybackError(
          PlaybackErrorCode.NETWORK,
          'The stream is taking too long to load. Check your connection and try again.',
        ),
      );
    }, stallTimeoutMs);
  }

  function notify() {
    const snap = snapshot();
    onStateChange?.(snap);
    for (const fn of [...subscribers]) fn(snap);
  }

  function setError(err) {
    currentError = err ? { code: err.code, userMessage: err.userMessage } : null;
  }

  function transition(to) {
    if (machine.transition(to)) {
      notify();
      return true;
    }
    return false;
  }

  function failWith(normalized) {
    cancelWatchdog();
    setError(normalized);
    transition(PlaybackState.ERROR);
    return normalized;
  }

  function handleAdapterEvent(evt) {
    if (disposed) return;
    switch (evt?.type) {
      case 'loadedmetadata':
      case 'canplay': {
        const state = machine.getState();
        if (state === PlaybackState.LOADING || state === PlaybackState.BUFFERING) {
          cancelWatchdog();
          setError(null);
          transition(PlaybackState.READY);
        }
        break;
      }
      case 'playing':
        cancelWatchdog();
        setError(null);
        transition(PlaybackState.PLAYING);
        break;
      case 'pause':
        cancelWatchdog();
        transition(PlaybackState.PAUSED);
        break;
      case 'waiting':
      case 'stalled':
        if (transition(PlaybackState.BUFFERING) || machine.getState() === PlaybackState.BUFFERING) {
          armWatchdog(generation);
        }
        break;
      case 'ended':
        cancelWatchdog();
        transition(PlaybackState.ENDED);
        break;
      case 'timeupdate':
        emitProgress(false);
        break;
      case 'durationchange':
        // Duration may become finite after load (seek bar appears then).
        emitProgress(true);
        break;
      case 'audiotrackschange':
      case 'texttrackschanged': {
        const payload = { audioTracks: readAudioTracks(), textTracks: readTextTracks() };
        for (const fn of [...trackListeners]) fn(payload);
        break;
      }
      case 'seeking':
        break; // informational only; seeked/timeupdate drive progress UI
      case 'seeked':
        emitProgress(true);
        break;
      case 'abort':
        if (machine.getState() === PlaybackState.LOADING) {
          failWith(createPlaybackError(PlaybackErrorCode.ABORTED));
        }
        break;
      case 'error': {
        // Late errors from a released source must not resurrect a
        // stopped/idle session into ERROR (Phase 9 finding).
        if (machine.getState() === PlaybackState.STOPPED || machine.getState() === PlaybackState.IDLE) {
          break;
        }
        const normalized = normalizeMediaError(evt.error ?? null);
        // Ignore an abort that merely reflects our own stop/teardown.
        if (normalized.code === PlaybackErrorCode.ABORTED && (machine.getState() === PlaybackState.STOPPED || machine.getState() === PlaybackState.IDLE)) {
          break;
        }
        failWith(normalized);
        break;
      }
      default:
        break;
    }
  }

  const unsubscribeAdapter = adapter.onEvent(handleAdapterEvent);
  const unsubscribeLifecycle = lifecycle.onInvalidate(() => {
    stopInternal();
  });
  lifecycle.registerCleanup(() => {
    try {
      adapter.teardown?.();
    } catch {
      /* teardown must continue */
    }
  });

  function stopInternal() {
    generation += 1;
    cancelWatchdog();
    lastProgressKey = null;
    playInFlight = null;
    try {
      adapter.pause?.();
    } catch {
      /* ignore */
    }
    try {
      adapter.clearSource?.();
    } catch {
      /* ignore */
    }
    resolvedRef = null;
    currentSource = null;
    setError(null);
    transition(PlaybackState.STOPPED);
  }

  async function load(sourceInput) {
    if (disposed) throw createPlaybackError(PlaybackErrorCode.DISPOSED);
    const validation = validatePlaybackSource(sourceInput);
    if (!validation.ok) {
      const err = failWith(validation.error);
      throw err;
    }
    const source = validation.value;
    const gen = ++generation;
    cancelWatchdog();
    lastProgressKey = null; // new source: first progress update must emit
    playInFlight = null;
    try {
      adapter.clearSource?.();
    } catch {
      /* ignore */
    }
    resolvedRef = null;
    currentSource = null;
    setError(null);
    if (machine.getState() !== PlaybackState.IDLE && machine.getState() !== PlaybackState.LOADING) {
      transition(PlaybackState.STOPPED);
    }
    transition(PlaybackState.LOADING);

    let credentials = null;
    try {
      credentials = typeof credentialsProvider === 'function' ? credentialsProvider() : null;
    } catch {
      credentials = null;
    }

    let resolved;
    try {
      resolved = await resolver.resolve(source, credentials);
    } catch (err) {
      if (isStale(gen)) return false;
      const normalized = isPlaybackError(err) ? err : normalizeMediaError(err);
      throw failWith(normalized);
    }
    if (isStale(gen)) return false;

    const rawUrl = typeof resolved === 'string' ? resolved : resolved?.url;
    const urlCheck = validateResolvedUrl(rawUrl);
    if (!urlCheck.ok) {
      throw failWith(urlCheck.error);
    }

    currentSource = source;
    resolvedRef = Object.freeze({ url: urlCheck.value });
    try {
      adapter.setSource(resolvedRef.url);
    } catch (err) {
      if (isStale(gen)) return false;
      throw failWith(normalizeMediaError(err));
    }
    if (isStale(gen)) return false;
    return true;
  }

  function play() {
    if (disposed) return Promise.reject(createPlaybackError(PlaybackErrorCode.DISPOSED));
    if (playInFlight) return playInFlight;
    const state = machine.getState();
    if (state === PlaybackState.PLAYING) return Promise.resolve(false);
    if (state !== PlaybackState.READY && state !== PlaybackState.PAUSED && state !== PlaybackState.BUFFERING) {
      return Promise.resolve(false);
    }
    const gen = generation;
    playInFlight = (async () => {
      try {
        await adapter.play();
      } catch (err) {
        if (isStale(gen)) return false;
        const normalized = normalizeMediaError(err);
        failWith(normalized);
        throw normalized;
      } finally {
        if (isStale(gen)) {
          // a newer operation owns playInFlight now; leave it alone
        } else {
          playInFlight = null;
        }
      }
      if (isStale(gen)) return false;
      // Adapters normally emit 'playing' synchronously/async; if the
      // element resolved without one, settle into PLAYING ourselves.
      if (machine.getState() === PlaybackState.READY || machine.getState() === PlaybackState.PAUSED || machine.getState() === PlaybackState.BUFFERING) {
        setError(null);
        transition(PlaybackState.PLAYING);
      }
      return machine.getState() === PlaybackState.PLAYING;
    })();
    return playInFlight;
  }

  function pause() {
    if (disposed) return false;
    const state = machine.getState();
    if (state !== PlaybackState.PLAYING && state !== PlaybackState.BUFFERING) return false;
    try {
      adapter.pause?.();
    } catch {
      return false;
    }
    // Fake adapters emit 'pause' synchronously; native ones fire the
    // event asynchronously — either way the event drives PAUSED.
    if (machine.getState() === PlaybackState.PLAYING || machine.getState() === PlaybackState.BUFFERING) {
      // No synchronous event arrived (native): reflect the intent now;
      // a late duplicate 'pause' event is ignored by the state table.
      transition(PlaybackState.PAUSED);
    }
    return true;
  }

  function seekTo(seconds) {
    if (disposed) return false;
    const state = machine.getState();
    if (
      state !== PlaybackState.READY &&
      state !== PlaybackState.PLAYING &&
      state !== PlaybackState.PAUSED &&
      state !== PlaybackState.BUFFERING
    ) {
      return false;
    }
    if (typeof adapter.seekTo !== 'function') return false;
    const gen = generation;
    let ok = false;
    try {
      ok = adapter.seekTo(seconds) === true;
    } catch {
      return false;
    }
    if (!ok || isStale(gen)) return false;
    emitProgress(true);
    return true;
  }

  function seekBy(deltaSeconds) {
    if (typeof adapter.seekBy === 'function') {
      const state = machine.getState();
      if (
        state !== PlaybackState.READY &&
        state !== PlaybackState.PLAYING &&
        state !== PlaybackState.PAUSED &&
        state !== PlaybackState.BUFFERING
      ) {
        return false;
      }
      const gen = generation;
      let ok = false;
      try {
        ok = adapter.seekBy(deltaSeconds) === true;
      } catch {
        return false;
      }
      if (!ok || isStale(gen)) return false;
      emitProgress(true);
      return true;
    }
    const position = getPositionInfo().positionSeconds;
    if (position === null || typeof deltaSeconds !== 'number' || !Number.isFinite(deltaSeconds)) return false;
    return seekTo(position + deltaSeconds);
  }

  function stop() {
    if (disposed) return false;
    const before = machine.getState();
    stopInternal();
    return before !== PlaybackState.STOPPED || machine.getState() === PlaybackState.STOPPED;
  }

  /** Logout/session invalidation: stop now and poison pending operations. */
  function invalidateSession() {
    if (disposed) return;
    lifecycle.invalidate(); // notifies the handler above → stopInternal()
    // If lifecycle was already disposed this is a no-op in the manager;
    // ensure local state is stopped regardless.
    if (machine.getState() !== PlaybackState.STOPPED && machine.getState() !== PlaybackState.IDLE) {
      stopInternal();
    }
  }

  function teardown() {
    if (disposed) return;
    disposed = true;
    generation += 1;
    try {
      unsubscribeAdapter();
    } catch {
      /* ignore */
    }
    try {
      unsubscribeLifecycle();
    } catch {
      /* ignore */
    }
    stopInternal();
    lifecycle.dispose(); // runs adapter teardown cleanup exactly once
    playInFlight = null;
    resolvedRef = null;
    currentSource = null;
    transition(PlaybackState.IDLE);
    subscribers.clear();
    progressListeners.clear();
    trackListeners.clear();
  }

  return {
    load,
    play,
    resume: play,
    pause,
    stop,
    teardown,
    invalidateSession,
    getState: () => machine.getState(),
    getSnapshot: snapshot,
    isDisposed: () => disposed,
    subscribe(listener) {
      subscribers.add(listener);
      return () => subscribers.delete(listener);
    },
    /** Progress notifications ({positionSeconds, durationSeconds, seekable, progressPercent}). */
    subscribeProgress(listener) {
      progressListeners.add(listener);
      return () => progressListeners.delete(listener);
    },
    /** Track-change notifications ({audioTracks, textTracks}; null = API absent). */
    subscribeTracks(listener) {
      trackListeners.add(listener);
      return () => trackListeners.delete(listener);
    },
    getAudioTracks: readAudioTracks,
    getTextTracks: readTextTracks,
    selectAudioTrack(id) {
      if (disposed || typeof adapter.selectAudioTrack !== 'function') return false;
      try {
        return adapter.selectAudioTrack(id) === true;
      } catch {
        return false;
      }
    },
    selectTextTrack(id) {
      if (disposed || typeof adapter.selectTextTrack !== 'function') return false;
      try {
        return adapter.selectTextTrack(id) === true;
      } catch {
        return false;
      }
    },
    /** Current validated source identity (never a URL) or null. */
    getCurrentSource: () => currentSource,
    seekTo,
    seekBy,
    getPositionInfo,
    getLifecycle: () => lifecycle,
  };
}
