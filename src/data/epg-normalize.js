// EPG programme normalization (Phase 10A) — pure and defensive.
//
// Internal programme shape (times are epoch ms, UTC):
//   { id, channelKey, title, description, category, startMs, endMs,
//     iconUrl, source }
// Malformed programmes (missing title, unparseable or inverted dates)
// are dropped — never repaired by guessing. Duplicates (same stable
// id within a channel) keep the first occurrence. Per-channel lists
// are sorted by start and bounded.

import { parseEpgTimestamp } from './epg-time.js';
import { safeImageUrl } from './xtream-normalize.js';

export const MAX_PROGRAMMES_PER_CHANNEL = 200;

function firstString(...values) {
  for (const v of values) {
    if (typeof v === 'string' && v.trim() !== '') return v.trim();
  }
  return null;
}

export function normalizeProgramme(raw, channelKey, { baseUrl = null, source = 'unknown' } = {}) {
  if (!raw || typeof raw !== 'object' || typeof channelKey !== 'string' || channelKey === '') return null;
  const title = firstString(raw.title, raw.name);
  if (!title) return null;
  const startMs = parseEpgTimestamp(raw.startMs ?? raw.start ?? raw.start_time ?? raw.begin);
  const endMs = parseEpgTimestamp(raw.endMs ?? raw.end ?? raw.end_time ?? raw.stop);
  if (startMs === null || endMs === null || endMs <= startMs) return null;
  const providerId = firstString(raw.id, raw.programme_id);
  return {
    id: providerId ?? `${channelKey}|${startMs}|${title}`,
    channelKey,
    title,
    description: firstString(raw.description, raw.desc, raw.plot),
    category: firstString(raw.category, raw.genre, Array.isArray(raw.categories) ? raw.categories[0] : null),
    startMs,
    endMs,
    iconUrl: safeImageUrl(raw.icon ?? raw.icon_src ?? raw.thumbnail ?? null, baseUrl),
    source,
  };
}

export function normalizeProgrammeList(rawList, channelKey, options = {}) {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set();
  const programmes = [];
  for (const raw of rawList) {
    const programme = normalizeProgramme(raw, channelKey, options);
    if (!programme || seen.has(programme.id)) continue;
    seen.add(programme.id);
    programmes.push(programme);
  }
  programmes.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  return programmes.slice(0, MAX_PROGRAMMES_PER_CHANNEL);
}

function extractList(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    if (Array.isArray(payload.epg_list)) return payload.epg_list;
    if (Array.isArray(payload.programmes)) return payload.programmes;
    if (Array.isArray(payload.list)) return payload.list;
  }
  return [];
}

/** Xtream `get_short_epg` payload → one channel's programmes. */
export function normalizeShortEpg(payload, channelKey, options = {}) {
  return normalizeProgrammeList(extractList(payload), channelKey, { ...options, source: 'short-epg' });
}

/**
 * Xtream `get_simple_data_table` payload (provisional shape handling):
 * supports both a channel-keyed object map and a flat programme array
 * carrying channel identifiers. Returns { byChannel }.
 */
export function normalizeSimpleDataTable(payload, { baseUrl = null } = {}) {
  const byChannel = {};
  const put = (key, list) => {
    const programmes = normalizeProgrammeList(list, key, { baseUrl, source: 'simple-data-table' });
    if (programmes.length > 0) byChannel[key] = programmes;
  };

  if (Array.isArray(payload)) {
    const grouped = new Map();
    for (const raw of payload) {
      const key = firstString(raw?.channel_id, raw?.epg_channel_id, raw?.channel);
      if (!key) continue;
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(raw);
    }
    for (const [key, list] of grouped) put(key, list);
    return { byChannel };
  }

  if (payload && typeof payload === 'object') {
    for (const [key, value] of Object.entries(payload)) {
      if (Array.isArray(value)) put(key, value);
    }
  }
  return { byChannel };
}
