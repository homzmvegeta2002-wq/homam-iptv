// EPG service (Phase 10A): bounded cache + request coordination over
// the Xtream client. Credentials are read from the session at call
// time (never stored here as a separate copy beyond the in-flight
// request), cache keys contain no credentials, and no stream URLs
// exist anywhere in EPG records.
//
// Sources (all provisional provider conventions, isolated here):
//   - per-channel: get_short_epg (by stream_id)
//   - bulk:        get_simple_data_table (single request, best-effort)
//   - bulk:        xmltv.php text (bounded/sanitized parser)
// Failures of any one source degrade to cached data or an empty guide;
// Live TV playback never depends on this service.

import { createXtreamError } from './xtream-client.js';
import { normalizeShortEpg, normalizeSimpleDataTable } from './epg-normalize.js';
import { parseXmltv } from './epg-xmltv.js';
import { getNowNext } from './epg-time.js';

export const EPG_CACHE_TTL_MS = 30 * 60 * 1000;
export const MAX_CACHED_EPG_CHANNELS = 500;

export function epgKeyForChannel(channel) {
  if (!channel || typeof channel !== 'object') return null;
  if (channel.epgChannelId) return String(channel.epgChannelId);
  if (channel.streamId !== null && channel.streamId !== undefined && channel.streamId !== '') {
    return `stream:${channel.streamId}`;
  }
  return null;
}

export function createEpgService({
  client,
  session = null,
  credentialsProvider = null,
  ttlMs = EPG_CACHE_TTL_MS,
  maxCachedChannels = MAX_CACHED_EPG_CHANNELS,
  nowFn = () => Date.now(),
} = {}) {
  const cache = new Map(); // key -> {programmes, fetchedAt, error}
  const inflight = new Map(); // key -> {promise, token}
  const tokens = new Map();
  let generation = 0;
  let simpleInflight = null;
  let simpleFetchedAt = null;
  let xmltvInflight = null;
  let xmltvFetchedAt = null;
  const xmltvChannelNames = new Map();

  function credentials() {
    try {
      if (typeof credentialsProvider === 'function') return credentialsProvider() ?? null;
      return session?.getState?.().credentials ?? null;
    } catch {
      return null;
    }
  }

  function requireCredentials() {
    const creds = credentials();
    if (!creds?.serverUrl || !creds?.username || !creds?.password) {
      throw createXtreamError('AUTH_REQUIRED', 'Please sign in to continue watching.');
    }
    return creds;
  }

  function setCacheEntry(key, entry) {
    if (!cache.has(key)) {
      while (cache.size >= Math.max(1, maxCachedChannels)) {
        const oldest = cache.keys().next().value;
        if (oldest === undefined) break;
        cache.delete(oldest);
      }
    }
    cache.set(key, entry);
  }

  function clearAll() {
    generation += 1;
    cache.clear();
    inflight.clear();
    simpleInflight = null;
    xmltvInflight = null;
    simpleFetchedAt = null;
    xmltvFetchedAt = null;
    xmltvChannelNames.clear();
  }

  let unsubscribeInvalidation = null;
  if (typeof session?.onSessionInvalidated === 'function') {
    unsubscribeInvalidation = session.onSessionInvalidated(() => clearAll());
  }

  function resolveChannelArg(channelOrKey) {
    if (typeof channelOrKey === 'string') {
      return { key: channelOrKey, streamId: channelOrKey.replace(/^stream:/, '') };
    }
    return {
      key: epgKeyForChannel(channelOrKey),
      streamId: channelOrKey?.streamId !== null && channelOrKey?.streamId !== undefined ? String(channelOrKey.streamId) : null,
    };
  }

  async function getChannelGuide(channelOrKey, { force = false } = {}) {
    const { key, streamId } = resolveChannelArg(channelOrKey);
    if (!key || !streamId) {
      throw createXtreamError('VALIDATION', 'This channel cannot be played.');
    }
    const creds = requireCredentials();
    const cached = cache.get(key);
    if (!force && cached && nowFn() - cached.fetchedAt < ttlMs) {
      return [...cached.programmes];
    }
    const existing = inflight.get(key);
    if (!force && existing) return existing.promise;

    const token = (tokens.get(key) ?? 0) + 1;
    tokens.set(key, token);
    const gen = generation;

    const promise = (async () => {
      try {
        const payload = await client.getShortEpg(creds, streamId);
        if (gen !== generation || tokens.get(key) !== token) {
          return [...(cache.get(key)?.programmes ?? [])]; // stale: settle with current cache
        }
        const programmes = normalizeShortEpg(payload, key, { baseUrl: creds.serverUrl });
        setCacheEntry(key, { programmes, fetchedAt: nowFn(), error: null });
        return [...programmes];
      } catch (err) {
        if (gen !== generation || tokens.get(key) !== token) {
          return [...(cache.get(key)?.programmes ?? [])];
        }
        const entry = cache.get(key);
        if (entry && entry.programmes.length > 0) {
          entry.error = { code: err?.code ?? 'UNKNOWN', message: err?.message ?? 'EPG load failed.' };
          return [...entry.programmes]; // stale-data fallback
        }
        throw err;
      } finally {
        if (inflight.get(key)?.token === token) inflight.delete(key);
      }
    })();

    inflight.set(key, { promise, token });
    return promise;
  }

  async function loadSimpleGuide({ force = false } = {}) {
    const creds = requireCredentials();
    if (!force && simpleFetchedAt !== null && nowFn() - simpleFetchedAt < ttlMs) {
      return cache.size;
    }
    if (simpleInflight && !force) return simpleInflight;
    const gen = generation;
    simpleInflight = (async () => {
      try {
        const payload = await client.getSimpleDataTable(creds);
        if (gen !== generation) return cache.size;
        const { byChannel } = normalizeSimpleDataTable(payload, { baseUrl: creds.serverUrl });
        for (const [key, programmes] of Object.entries(byChannel)) {
          setCacheEntry(key, { programmes, fetchedAt: nowFn(), error: null });
        }
        simpleFetchedAt = nowFn();
        return cache.size;
      } finally {
        simpleInflight = null;
      }
    })();
    return simpleInflight;
  }

  async function loadXmltvGuide({ force = false } = {}) {
    const creds = requireCredentials();
    if (!force && xmltvFetchedAt !== null && nowFn() - xmltvFetchedAt < ttlMs) {
      return cache.size;
    }
    if (xmltvInflight && !force) return xmltvInflight;
    const gen = generation;
    xmltvInflight = (async () => {
      try {
        const text = await client.getXmltvText(creds);
        if (gen !== generation) return cache.size;
        const parsed = parseXmltv(text, { baseUrl: creds.serverUrl });
        for (const [id, channel] of Object.entries(parsed.channels)) {
          if (channel.name) xmltvChannelNames.set(id, channel.name);
        }
        for (const [key, programmes] of Object.entries(parsed.byChannel)) {
          setCacheEntry(key, { programmes, fetchedAt: nowFn(), error: null });
        }
        xmltvFetchedAt = nowFn();
        return cache.size;
      } finally {
        xmltvInflight = null;
      }
    })();
    return xmltvInflight;
  }

  function getCached(keyOrChannel) {
    const { key } = resolveChannelArg(keyOrChannel);
    const entry = key ? cache.get(key) : null;
    return entry ? [...entry.programmes] : null;
  }

  /** Cache-only lookup for browsing rows (never triggers requests). */
  function getCachedForChannel(channel) {
    return getCached(channel);
  }

  function getNowNextForChannel(channel, nowMs = nowFn()) {
    const programmes = getCachedForChannel(channel);
    if (!programmes) return { current: null, next: null, progressPercent: null, available: false };
    const { current, next, progressPercent } = getNowNext(programmes, nowMs);
    return { current, next, progressPercent, available: true };
  }

  return {
    getChannelGuide,
    loadSimpleGuide,
    loadXmltvGuide,
    getCached,
    getCachedForChannel,
    getNowNextForChannel,
    getXmltvChannelNames: () => new Map(xmltvChannelNames),
    getDiagnostics: () => ({ cachedChannels: cache.size, generation }),
    clearAll,
    dispose() {
      unsubscribeInvalidation?.();
      unsubscribeInvalidation = null;
      clearAll();
    },
    epgKeyForChannel,
  };
}
