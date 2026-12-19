// Content repository (Phase 3): session-scoped cache + request
// coordination for Live/VOD/Series listings and series details.
//
// Guarantees the UI layer relies on:
//   - Dedupe: concurrent ensure() calls for the same type share ONE
//     in-flight request.
//   - Cache: a ready type is served from memory until force refresh,
//     invalidation, or logout (clearAll).
//   - Stale protection: each load carries a generation number;
//     invalidate()/clearAll() bump it, and a late-arriving response
//     from an older generation is discarded instead of overwriting
//     newer state.
//   - Partial resilience: per-type status/error is independent; a
//     failed force-refresh keeps previously loaded items visible.
//   - No persistence: lists live only in memory for this sign-in
//     session (see docs/PHASE3.md trade-off).
//
// The repository talks to the Xtream client only; credentials are
// passed in per call by the session layer and are never stored here
// beyond the in-flight request itself.

import { createXtreamError } from './xtream-client.js';

export const CONTENT_TYPES = Object.freeze(['live', 'vod', 'series']);

const LIST_METHODS = Object.freeze({
  live: 'getLiveStreams',
  vod: 'getVodStreams',
  series: 'getSeriesList',
});

function idleState() {
  return { status: 'idle', items: [], error: null, loadedAt: null };
}

function toErrorInfo(err) {
  return {
    code: err?.code ?? 'UNKNOWN',
    message: err?.message ?? 'Something went wrong while loading.',
  };
}

export function createContentRepository(client) {
  const states = new Map(CONTENT_TYPES.map((t) => [t, idleState()]));
  const inflight = new Map(); // type -> { promise, generation }
  const generations = new Map(CONTENT_TYPES.map((t) => [t, 0]));

  const detailStates = new Map(); // seriesId -> {status, detail, error, loadedAt}
  const detailInflight = new Map();
  const detailGenerations = new Map();

  function assertType(type) {
    if (!CONTENT_TYPES.includes(type)) {
      throw createXtreamError('VALIDATION', `Unknown content type: ${String(type)}`);
    }
  }

  function getState(type) {
    assertType(type);
    const s = states.get(type);
    return { ...s, items: [...s.items] };
  }

  function invalidate(type) {
    assertType(type);
    generations.set(type, generations.get(type) + 1);
    inflight.delete(type);
    states.set(type, idleState());
  }

  function clearAll() {
    for (const type of CONTENT_TYPES) invalidate(type);
    detailStates.clear();
    detailInflight.clear();
    for (const key of [...detailGenerations.keys()]) {
      detailGenerations.set(key, detailGenerations.get(key) + 1);
    }
  }

  /**
   * Ensure a listing is loaded. Resolves with the items array.
   * Rejects with the client's coded error (state.error mirrors it).
   */
  function ensure(type, credentials, { force = false } = {}) {
    assertType(type);
    const state = states.get(type);
    if (!force && state.status === 'ready') return Promise.resolve([...state.items]);
    const existing = inflight.get(type);
    if (!force && existing) return existing.promise;

    const generation = generations.get(type) + 1;
    generations.set(type, generation);
    state.status = 'loading';
    state.error = null;

    // A superseded load settles by adopting the current in-flight load
    // (or the current cached items when nothing is in flight): stale
    // callers observe the newest outcome, never an interim empty list
    // and never a stale error.
    const settleStale = () => {
      const current = inflight.get(type);
      if (current && current.generation !== generation) return current.promise;
      return [...states.get(type).items];
    };

    const promise = (async () => {
      try {
        const items = await client[LIST_METHODS[type]](credentials);
        if (generations.get(type) !== generation) {
          return settleStale();
        }
        const next = states.get(type);
        next.status = 'ready';
        next.items = Array.isArray(items) ? items : [];
        next.error = null;
        next.loadedAt = Date.now();
        return [...next.items];
      } catch (err) {
        if (generations.get(type) !== generation) {
          return settleStale(); // stale failure must not surface over newer state
        }
        const next = states.get(type);
        next.status = 'error';
        next.error = toErrorInfo(err);
        // next.items preserved: a failed refresh keeps usable data.
        throw err;
      } finally {
        if (inflight.get(type)?.generation === generation) inflight.delete(type);
      }
    })();

    inflight.set(type, { promise, generation });
    return promise;
  }

  function getSeriesDetailState(seriesId) {
    const entry = detailStates.get(String(seriesId));
    if (!entry) return { status: 'idle', detail: null, error: null, loadedAt: null };
    return { ...entry };
  }

  function invalidateSeriesDetail(seriesId) {
    const id = String(seriesId);
    detailGenerations.set(id, (detailGenerations.get(id) ?? 0) + 1);
    detailInflight.delete(id);
    detailStates.delete(id);
  }

  /** Ensure one series detail (seasons/episodes for browsing) is loaded. */
  function ensureSeriesDetail(seriesId, credentials, { force = false } = {}) {
    const id = String(seriesId ?? '');
    if (id === '') throw createXtreamError('VALIDATION', 'A series ID is required.');
    const entry = detailStates.get(id);
    if (!force && entry?.status === 'ready') return Promise.resolve(entry.detail);
    const existing = detailInflight.get(id);
    if (!force && existing) return existing.promise;

    const generation = (detailGenerations.get(id) ?? 0) + 1;
    detailGenerations.set(id, generation);
    detailStates.set(id, { status: 'loading', detail: entry?.detail ?? null, error: null, loadedAt: entry?.loadedAt ?? null });

    const settleStaleDetail = () => {
      const current = detailInflight.get(id);
      if (current && current.generation !== generation) return current.promise;
      return detailStates.get(id)?.detail ?? null;
    };

    const promise = (async () => {
      try {
        const detail = await client.getSeriesInfo(credentials, id);
        if (detailGenerations.get(id) !== generation) {
          return settleStaleDetail();
        }
        detailStates.set(id, { status: 'ready', detail, error: null, loadedAt: Date.now() });
        return detail;
      } catch (err) {
        if (detailGenerations.get(id) !== generation) {
          return settleStaleDetail(); // stale failure must not surface over newer state
        }
        const current = detailStates.get(id);
        detailStates.set(id, {
          status: 'error',
          detail: current?.detail ?? null,
          error: toErrorInfo(err),
          loadedAt: current?.loadedAt ?? null,
        });
        throw err;
      } finally {
        if (detailInflight.get(id)?.generation === generation) detailInflight.delete(id);
      }
    })();

    detailInflight.set(id, { promise, generation });
    return promise;
  }

  return {
    ensure,
    getState,
    invalidate,
    clearAll,
    ensureSeriesDetail,
    getSeriesDetailState,
    invalidateSeriesDetail,
  };
}
