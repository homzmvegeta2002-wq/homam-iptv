// Pure normalizers for Xtream `player_api.php` payloads.
//
// Xtream panels are notoriously inconsistent: numbers arrive as
// strings, fields are null or missing, category ids flip between
// number/string. Everything downstream of the client should only ever
// see the shapes produced here. These functions never throw on bad
// input — they return null / [] so the client layer can decide which
// failures are fatal (auth) vs. partial (one category list).

function toIntOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

function toStringOrNull(value) {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function toIdStringOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  return String(value);
}

/**
 * Validate an artwork URL from a panel.
 * Absolute http(s) URLs without embedded credentials are accepted
 * as-is. When a validated panel `baseUrl` is supplied, *relative*
 * paths are resolved against that origin only — the resolved origin
 * must equal the base origin, protocol-relative (`//host`) values are
 * rejected outright, and any non-http(s) scheme (data:, javascript:,
 * file:) is rejected, so host override and protocol downgrade are
 * impossible. Everything else becomes null (fallback artwork).
 */
export function safeImageUrl(value, baseUrl = null) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 2048) return null;
  if (trimmed.startsWith('//') || trimmed.charCodeAt(0) === 92) return null; // protocol-relative / backslash tricks

  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed);
  let url;
  try {
    url = hasScheme || !baseUrl ? new URL(trimmed) : new URL(trimmed, baseUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;

  if (!hasScheme && baseUrl) {
    let base;
    try {
      base = new URL(baseUrl);
    } catch {
      return null;
    }
    if (base.protocol !== 'http:' && base.protocol !== 'https:') return null;
    if (base.username !== '' || base.password !== '') return null;
    if (url.origin !== base.origin) return null;
  }
  return url.href;
}

/** Ratings arrive as strings on most panels and numbers on some; accept both safely. */
function formatRating(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed === '' || trimmed.toLowerCase() === 'nan') return null;
  return trimmed;
}

function validIdCandidate(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).trim();
  return /^[A-Za-z0-9_-]+$/.test(text) ? text : null;
}

/**
 * Opaque provider container metadata (e.g. "mp4", "mkv") preserved for
 * future playback resolution (Phase 4). Strictly validated form only;
 * anything else (paths, separators, junk) becomes null. This is
 * metadata, never a URL.
 */
function normalizeContainerExtension(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).trim().toLowerCase();
  return /^[a-z0-9]{1,12}$/.test(text) ? text : null;
}

/**
 * Episode durations arrive as "45:00" strings on most panels and as
 * plain numbers (seconds) on some. Accept both safely; reject
 * NaN/Infinity/negatives and non-scalar junk.
 */
function formatDuration(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? String(value) : null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  }
  return null;
}

function firstString(...values) {
  for (const v of values) {
    const s = toStringOrNull(v);
    if (s) return s;
  }
  return null;
}

/**
 * Normalize the account payload (the auth response). The server echoes
 * the password back in `user_info.password` — it is deliberately NOT
 * copied into the result, so account objects are always safe to log,
 * render, and keep in memory.
 *
 * @returns {object|null} null when payload has no usable user_info
 */
export function normalizeAccountInfo(payload) {
  const info = payload?.user_info;
  if (!info || typeof info !== 'object') return null;

  const expSeconds = toIntOrNull(info.exp_date);
  const createdSeconds = toIntOrNull(info.created_at);
  const server = payload?.server_info && typeof payload.server_info === 'object'
    ? payload.server_info
    : null;

  return {
    username: toStringOrNull(info.username),
    auth: Number(info.auth) === 1,
    expDateMs: expSeconds !== null && expSeconds > 0 ? expSeconds * 1000 : null,
    createdAtMs: createdSeconds !== null && createdSeconds > 0 ? createdSeconds * 1000 : null,
    isTrial: info.is_trial === '1' || info.is_trial === 1 || info.is_trial === true,
    activeCons: toIntOrNull(info.active_cons),
    maxConnections: toIntOrNull(info.max_connections),
    serverInfo: server
      ? {
          url: toStringOrNull(server.url),
          port: toStringOrNull(server.port),
          httpsPort: toStringOrNull(server.https_port),
        }
      : null,
  };
}

export function isAccountExpired(account, nowMs = Date.now()) {
  return Boolean(account && account.expDateMs !== null && nowMs > account.expDateMs);
}

/**
 * Normalize a categories payload (`get_live_categories` etc.).
 * Entries without a usable id/name are dropped; ids are stringified so
 * `7` and `"7"` (both seen in the wild) key identically downstream.
 */
export function normalizeCategories(payload) {
  if (!Array.isArray(payload)) return [];
  const seen = new Set();
  const result = [];
  for (const entry of payload) {
    if (!entry || typeof entry !== 'object') continue;
    if (entry.category_id === null || entry.category_id === undefined || entry.category_id === '') continue;
    const categoryName = toStringOrNull(entry.category_name) ?? toStringOrNull(entry.categoryName);
    if (!categoryName) continue;
    const categoryId = String(entry.category_id);
    if (seen.has(categoryId)) continue;
    seen.add(categoryId);
    result.push({
      categoryId,
      categoryName,
      parentId:
        entry.parent_id === null || entry.parent_id === undefined || entry.parent_id === ''
          ? null
          : String(entry.parent_id),
    });
  }
  return result;
}

// --- Phase 3 content listings -------------------------------------------------
// Field names below are the widely used Xtream `player_api.php` shapes
// (`get_live_streams`, `get_vod_streams`, `get_series`, `get_series_info`).
// Panels vary: every field is read defensively, ids become strings, and
// stream *locations* (direct sources, URLs) are never carried into
// normalized items. Since Phase 4 the validated container extension is
// preserved as opaque provider metadata for future source resolution —
// still no stream/playback URLs anywhere in this layer.

function dedupeById(items, idKey) {
  const seen = new Set();
  return items.filter((item) => {
    const id = item[idKey];
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/**
 * `get_live_streams` → channel rows for browsing (no stream location kept).
 */
export function normalizeLiveStreams(payload, baseUrl = null) {
  if (!Array.isArray(payload)) return [];
  const items = [];
  for (const entry of payload) {
    if (!entry || typeof entry !== 'object') continue;
    const streamId = toIdStringOrNull(entry.stream_id);
    if (!streamId) continue;
    items.push({
      streamId,
      name: firstString(entry.name, entry.title) ?? 'Unknown channel',
      logoUrl: safeImageUrl(entry.stream_icon, baseUrl),
      categoryId: toIdStringOrNull(entry.category_id),
      epgChannelId: firstString(entry.epg_channel_id),
      added: firstString(entry.added),
    });
  }
  return dedupeById(items, 'streamId');
}

/**
 * `get_vod_streams` → movie rows for browsing (metadata only).
 */
export function normalizeVodStreams(payload, baseUrl = null) {
  if (!Array.isArray(payload)) return [];
  const items = [];
  for (const entry of payload) {
    if (!entry || typeof entry !== 'object') continue;
    const streamId = toIdStringOrNull(entry.stream_id);
    if (!streamId) continue;
    items.push({
      streamId,
      title: firstString(entry.name, entry.title) ?? 'Unknown movie',
      posterUrl: safeImageUrl(entry.stream_icon ?? entry.cover, baseUrl),
      categoryId: toIdStringOrNull(entry.category_id),
      rating: formatRating(entry.rating),
      releaseDate: firstString(entry.releaseDate, entry.release_date, entry.year),
      genre: firstString(entry.genre),
      containerExtension: normalizeContainerExtension(entry.container_extension),
    });
  }
  return dedupeById(items, 'streamId');
}

function normalizeSeriesEntry(entry, baseUrl = null) {
  const seriesId = toIdStringOrNull(entry?.series_id);
  if (!seriesId || typeof entry !== 'object') return null;
  let backdrop = null;
  if (Array.isArray(entry.backdrop_path)) {
    backdrop = entry.backdrop_path.map((v) => safeImageUrl(v, baseUrl)).find((v) => v !== null) ?? null;
  } else if (typeof entry.backdrop_path === 'string') {
    backdrop = safeImageUrl(entry.backdrop_path, baseUrl);
  }
  return {
    seriesId,
    title: firstString(entry.name, entry.title) ?? 'Unknown series',
    posterUrl: safeImageUrl(entry.cover, baseUrl),
    backdropUrl: backdrop,
    categoryId: toIdStringOrNull(entry.category_id),
    rating: formatRating(entry.rating),
    releaseDate: firstString(entry.releaseDate, entry.release_date),
    genre: firstString(entry.genre),
    plot: firstString(entry.plot),
    status: firstString(entry.series_status, entry.status),
  };
}

/**
 * `get_series` → series listing rows.
 */
export function normalizeSeriesList(payload, baseUrl = null) {
  if (!Array.isArray(payload)) return [];
  const items = payload.map((entry) => normalizeSeriesEntry(entry, baseUrl)).filter((item) => item !== null);
  return dedupeById(items, 'seriesId');
}

function compareSeasonEpisodes(a, b) {
  const an = Number(a.episodeNum);
  const bn = Number(b.episodeNum);
  if (Number.isFinite(an) && Number.isFinite(bn)) return an - bn;
  return 0;
}

/**
 * `get_series_info` → { info, seasons:[{name, seasonNumber, episodes}] }.
 * Episode metadata only: id/number/title/duration/container (no stream
 * locations). Duplicate episode IDs within a season keep the first
 * occurrence. Seasons and episodes are sorted by their
 * numeric numbers when available; unparseable entries keep panel order.
 * Returns null when the payload has neither usable info nor seasons.
 */
export function normalizeSeriesInfo(payload, { baseUrl = null, requestedId = null } = {}) {
  if (!payload || typeof payload !== 'object') return null;
  // ID precedence: info's own id, then payload-level id, then the ID the
  // caller requested (validated by the client before the request).
  // Malformed candidates are skipped, never trusted.
  const resolvedId =
    validIdCandidate(payload.info?.series_id) ??
    validIdCandidate(payload.series_id) ??
    validIdCandidate(requestedId);
  const info = payload.info && typeof payload.info === 'object' && resolvedId
    ? normalizeSeriesEntry({ ...payload.info, series_id: resolvedId }, baseUrl)
    : null;

  const rawSeasons = Array.isArray(payload.seasons) ? payload.seasons : [];
  const seasons = [];
  for (const season of rawSeasons) {
    if (!season || typeof season !== 'object') continue;
    const rawEpisodes = Array.isArray(season.episodes) ? season.episodes : [];
    const episodes = [];
    for (const ep of rawEpisodes) {
      if (!ep || typeof ep !== 'object') continue;
      const episodeId = toIdStringOrNull(ep.id);
      if (!episodeId) continue;
      const epNum = toIntOrNull(ep.episode_num);
      episodes.push({
        episodeId,
        episodeNum: epNum !== null ? String(epNum) : firstString(ep.episode_num),
        title: firstString(ep.title, ep.name) ?? `Episode ${epNum ?? ''}`.trim(),
        duration: formatDuration(ep.info?.duration ?? ep.duration),
        containerExtension: normalizeContainerExtension(ep.container_extension),
      });
    }
    // Deterministic duplicate policy (Phase 7 F4): within a season the
    // FIRST occurrence of an episodeId wins; later duplicates are
    // dropped (never merged). Identical IDs across different seasons
    // are distinct episodes and are kept.
    const dedupedEpisodes = dedupeById(episodes, 'episodeId');
    dedupedEpisodes.sort(compareSeasonEpisodes);
    const seasonNumber = toIntOrNull(season.season_number);
    seasons.push({
      name: firstString(season.name) ?? (seasonNumber !== null ? `Season ${seasonNumber}` : 'Specials'),
      seasonNumber,
      episodes: dedupedEpisodes,
    });
  }
  seasons.sort((a, b) => {
    if (a.seasonNumber === null && b.seasonNumber === null) return 0;
    if (a.seasonNumber === null) return 1;
    if (b.seasonNumber === null) return -1;
    return a.seasonNumber - b.seasonNumber;
  });

  if (!info && seasons.length === 0) return null;
  return { info, seasons };
}
