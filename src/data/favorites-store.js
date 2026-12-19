// Favorites store (Phase A): persistent favorites for live channels,
// movies and series. Records are keyed by stable content identity and
// contain display metadata only — never stream URLs, credentials or
// tokens. Bounded (MAX_FAVORITES), validated on every load, and
// cleared on logout like the other account-bound stores.

export const FAVORITES_STORAGE_KEY = 'homam.iptv.favorites.v1';
export const MAX_FAVORITES = 200;

const TYPES = new Set(['live', 'vod', 'series']);
const ID_PATTERN = /^[A-Za-z0-9_-]+$/;

const validId = (value) =>
  (typeof value === 'string' || typeof value === 'number') && ID_PATTERN.test(String(value).trim());

const textOrNull = (value, max = 300) =>
  typeof value === 'string' && value.trim() !== '' ? value.trim().slice(0, max) : null;

export function favoriteKeyFor(entry) {
  if (!entry || !TYPES.has(entry.contentType)) return null;
  if (entry.contentType === 'series') {
    return validId(entry.seriesId) ? `series:${String(entry.seriesId)}` : null;
  }
  return validId(entry.providerId) ? `${entry.contentType}:${String(entry.providerId)}` : null;
}

function normalizeEntry(raw) {
  if (!raw || typeof raw !== 'object' || !TYPES.has(raw.contentType)) return null;
  const seriesId = raw.contentType === 'series' ? raw.seriesId : null;
  const providerId = raw.contentType === 'series' ? seriesId : raw.providerId;
  if (!validId(providerId)) return null;
  const key = favoriteKeyFor({ contentType: raw.contentType, providerId, seriesId });
  if (!key) return null;
  const container = typeof raw.containerExtension === 'string' ? raw.containerExtension.trim().toLowerCase() : '';
  return {
    key,
    contentType: raw.contentType,
    providerId: String(providerId),
    seriesId: seriesId === null ? null : String(seriesId),
    title: textOrNull(raw.title),
    categoryId: validId(raw.categoryId) ? String(raw.categoryId) : null,
    containerExtension: /^[a-z0-9]{1,12}$/.test(container) ? container : null,
    addedAt: typeof raw.addedAt === 'number' && Number.isFinite(raw.addedAt) ? raw.addedAt : 0,
  };
}

export function createFavoritesStore(storage, { maxEntries = MAX_FAVORITES, nowFn = () => Date.now() } = {}) {
  let entries = null;

  function load() {
    if (entries) return entries;
    entries = new Map();
    let raw = null;
    try {
      raw = storage.getItem(FAVORITES_STORAGE_KEY);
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
          storage.removeItem(FAVORITES_STORAGE_KEY);
        } catch {
          /* ignore */
        }
      }
    }
    return entries;
  }

  function persist() {
    try {
      storage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify({ v: 1, entries: [...entries.values()] }));
      return true;
    } catch {
      return false;
    }
  }

  function has(entry) {
    const key = favoriteKeyFor(entry);
    return key !== null && load().has(key);
  }

  /** Add or remove (toggle). Returns {favorited, saved}. */
  function toggle(entry) {
    const normalized = normalizeEntry({ ...entry, addedAt: nowFn() });
    if (!normalized) return { favorited: false, saved: false };
    const map = load();
    if (map.has(normalized.key)) {
      map.delete(normalized.key);
      persist();
      return { favorited: false, saved: true };
    }
    map.set(normalized.key, normalized);
    if (map.size > maxEntries) {
      const oldest = [...map.values()].sort((a, b) => a.addedAt - b.addedAt)[0];
      map.delete(oldest.key);
    }
    persist();
    return { favorited: true, saved: true };
  }

  function remove(key) {
    const removed = load().delete(key);
    if (removed) persist();
    return removed;
  }

  function list(type = null) {
    return [...load().values()]
      .filter((entry) => type === null || entry.contentType === type)
      .sort((a, b) => b.addedAt - a.addedAt)
      .map((entry) => ({ ...entry }));
  }

  function clearAll() {
    entries = new Map();
    try {
      storage.removeItem(FAVORITES_STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }

  return { toggle, has, remove, list, clearAll };
}
