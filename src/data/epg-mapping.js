// Deterministic channel → EPG-guide mapping (Phase 10A).
//
// Preference order: exact EPG channel id (tvg-id/epg_channel_id) →
// unambiguous normalized-name match. Anything ambiguous or duplicate
// is reported in diagnostics and left unmapped rather than silently
// attaching the wrong guide to a channel.

/**
 * Lossy-but-deterministic name key: lowercase, keep only Unicode
 * letters/digits (Arabic included), collapse separators to spaces.
 * "BBC ONE HD" / "bbc one-hd" → "bbc one hd".
 */
export function normalizeChannelName(name) {
  if (typeof name !== 'string') return '';
  return name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Build normalized-name → [epgKeys] index from [{key, name}] entries. */
export function buildEpgNameIndex(entries) {
  const index = new Map();
  for (const entry of entries ?? []) {
    const norm = normalizeChannelName(entry?.name);
    if (!norm || entry?.key === null || entry?.key === undefined || entry?.key === '') continue;
    const key = String(entry.key);
    if (!index.has(norm)) index.set(norm, []);
    if (!index.get(norm).includes(key)) index.get(norm).push(key);
  }
  return index;
}

function idSetOf(byId) {
  if (!byId) return new Set();
  if (byId instanceof Set) return byId;
  if (byId instanceof Map) return new Set(byId.keys());
  if (typeof byId === 'object') return new Set(Object.keys(byId));
  return new Set();
}

/**
 * Map live channels to EPG keys.
 * @param {Array<{streamId:string, epgChannelId?:string|null, name?:string}>} channels
 * @param {{byId?:Set|Map|object, byName?:Map<string,string[]>}} epgIndex
 * @returns {{assignments:Map<string,{key:string, method:string}>,
 *            diagnostics:{unmatched:string[], ambiguous:Array<{streamId:string,candidates:string[]}>,
 *                         duplicateEpgIds:string[]}}}
 */
export function mapChannelsToEpg(channels, epgIndex = {}) {
  const validIds = idSetOf(epgIndex.byId);
  const byName = epgIndex.byName instanceof Map ? epgIndex.byName : new Map();

  const claimCounts = new Map();
  for (const ch of channels ?? []) {
    const id = ch?.epgChannelId;
    if (id) claimCounts.set(String(id), (claimCounts.get(String(id)) ?? 0) + 1);
  }
  const duplicateEpgIds = [...claimCounts.entries()].filter(([, n]) => n > 1).map(([id]) => id);
  const duplicated = new Set(duplicateEpgIds);

  const assignments = new Map();
  const unmatched = [];
  const ambiguous = [];

  for (const ch of channels ?? []) {
    const streamId = String(ch?.streamId ?? '');
    const exactId = ch?.epgChannelId ? String(ch.epgChannelId) : null;

    if (exactId && validIds.has(exactId)) {
      if (duplicated.has(exactId)) {
        ambiguous.push({ streamId, candidates: [exactId] });
      } else {
        assignments.set(streamId, { key: exactId, method: 'exact-id' });
      }
      continue;
    }

    const norm = normalizeChannelName(ch?.name);
    const candidates = norm ? byName.get(norm) ?? [] : [];
    if (candidates.length === 1) {
      assignments.set(streamId, { key: candidates[0], method: 'name' });
    } else if (candidates.length > 1) {
      ambiguous.push({ streamId, candidates: [...candidates] });
    } else {
      unmatched.push(streamId);
    }
  }

  return { assignments, diagnostics: { unmatched, ambiguous, duplicateEpgIds } };
}
