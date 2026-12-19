// Watch history store (Phase A): bounded, privacy-safe recent history.
// Records carry content identity and display text only — never stream
// URLs, credentials or tokens. Newest first, deduplicated by identity,
// capped at MAX_HISTORY entries, cleared on logout.

export const HISTORY_STORAGE_KEY = 'homam.iptv.history.v1';
export const MAX_HISTORY = 100;

const TYPES = new Set(['live', 'vod', 'series-episode']);
const ID_PATTERN = /^[A-Za-z0-9_-]+$/;

const validId = (value) =>
  (typeof value === 'string' || typeof value === 'number') && ID_PATTERN.test(String(value).trim());

const textOrNull = (value, max = 300) =>
  typeof value === 'string' && value.trim() !== '' ? value.trim().slice(0, max) : null;

export function historyKeyFor(entry) {
  if (!entry || !TYPES.has(entry.contentType)) return null;
  if (entry.contentType === 'live' && validId(entry.providerId)) return `live:${String(entry.providerId)}`;
  if (entry.contentType === 'vod' && validId(entry.providerId)) return `vod:${String(entry.providerId)}`;
  if (entry.contentType === 'series-episode' && validId(entry.seriesId) && validId(entry.episodeId)) {
    return `series:${String(entry.seriesId)}:episode:${String(entry.episodeId)}`;
  }
  return null;
}

function normalizeEntry(raw) {
  if (!raw || typeof raw !== 'object' || !TYPES.has(raw.contentType)) return null;
  const episodeId = raw.contentType === 'series-episode' ? raw.episodeId ?? raw.providerId : null;
  const entry = {
    contentType: raw.contentType,
    providerId: raw.providerId === null || raw.providerId === undefined ? null : String(raw.providerId),
    seriesId: raw.seriesId === null || raw.seriesId === undefined ? null : String(raw.seriesId),
    seasonNumber: Number.isFinite(Number(raw.seasonNumber)) && raw.seasonNumber !== null ? Math.trunc(Number(raw.seasonNumber)) : null,
    episodeNum: raw.episodeNum === null || raw.episodeNum === undefined ? null : String(raw.episodeNum),
    episodeId: episodeId === null || episodeId === undefined ? null : String(episodeId),
    title: textOrNull(raw.title),
    seriesTitle: textOrNull(raw.seriesTitle),
    watchedAt: typeof raw.watchedAt === 'number' && Number.isFinite(raw.watchedAt) && raw.watchedAt > 0 ? raw.watchedAt : 0,
  };
  const key = historyKeyFor(entry);
  if (!key) return null;
  return { key, ...entry };
}

export function createHistoryStore(storage, { maxEntries = MAX_HISTORY, nowFn = () => Date.now() } = {}) {
  let entries = null;

  function load() {
    if (entries) return entries;
    entries = new Map();
    let raw = null;
    try {
      raw = storage.getItem(HISTORY_STORAGE_KEY);
    } catch {
      raw = null;
    }
    if (typeof raw === 'string' && raw !== '') {
      try {
        const parsed = JSON.parse(raw);
        const list = Array.isArray(parsed) ? parsed : parsed?.entries;
        if (Array.isArray(list)) {
          for (const candidate of list) {
            const entry = normalizeEntry(candidate);
            if (entry && !entries.has(entry.key)) entries.set(entry.key, entry);
          }
        }
      } catch {
        try {
          storage.removeItem(HISTORY_STORAGE_KEY);
        } catch {
          /* ignore */
        }
      }
    }
    return entries;
  }

  function persist() {
    try {
      storage.setItem(HISTORY_STORAGE_KEY, JSON.stringify({ v: 1, entries: [...entries.values()] }));
      return true;
    } catch {
      return false;
    }
  }

  /** Record a viewing (moves an existing entry to the top). */
  function record(entry) {
    const normalized = normalizeEntry({ ...entry, watchedAt: nowFn() });
    if (!normalized) return false;
    const map = load();
    map.delete(normalized.key);
    map.set(normalized.key, normalized);
    if (map.size > maxEntries) {
      const oldest = [...map.values()].sort((a, b) => a.watchedAt - b.watchedAt)[0];
      map.delete(oldest.key);
    }
    persist();
    return true;
  }

  function list(limit = maxEntries) {
    return [...load().values()]
      .sort((a, b) => b.watchedAt - a.watchedAt)
      .slice(0, Math.max(0, limit))
      .map((entry) => ({ ...entry }));
  }

  function remove(key) {
    const removed = load().delete(key);
    if (removed) persist();
    return removed;
  }

  function clearAll() {
    entries = new Map();
    try {
      storage.removeItem(HISTORY_STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }

  return { record, list, remove, clearAll };
}
