// Playback source contract (Phase 4).
//
// A PlaybackSource is a *provider-independent identity* for content:
// it carries IDs and display metadata only — never a stream URL and
// never credentials. Turning a source into a playable URL is the
// resolver's job (separate from media-element control), and resolved
// URLs exist only in memory for the active playback session.
//
// Content types: 'live' | 'vod' | 'series-episode'. For
// series-episode, `providerId` is the episode id and `seriesId`,
// `seasonNumber`, `episodeNum` carry the hierarchy.

import { createPlaybackError, PlaybackErrorCode } from './playback-errors.js';

export const PlaybackContentType = Object.freeze({
  LIVE: 'live',
  VOD: 'vod',
  SERIES_EPISODE: 'series-episode',
});

const TYPES = new Set(Object.values(PlaybackContentType));
const ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const CONTAINER_PATTERN = /^[a-z0-9]{1,12}$/;
// Fields that must never appear on a source contract: resolved URLs
// live in the resolver/session layer only.
const FORBIDDEN_FIELDS = ['url', 'streamUrl', 'resolvedUrl', 'password', 'username', 'serverUrl', 'credentials'];

function isValidId(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return false;
  return ID_PATTERN.test(String(value).trim());
}

function normalizeContainer(value) {
  if (value === null || value === undefined || value === '') return { ok: true, value: null };
  if (typeof value !== 'string' && typeof value !== 'number') return { ok: false };
  const text = String(value).trim().toLowerCase();
  return CONTAINER_PATTERN.test(text) ? { ok: true, value: text } : { ok: false };
}

/**
 * Validate + normalize a raw source object.
 * @returns {{ok:true, value:object} | {ok:false, error:object}}
 */
export function validatePlaybackSource(input) {
  const fail = () => ({ ok: false, error: createPlaybackError(PlaybackErrorCode.VALIDATION) });
  if (!input || typeof input !== 'object' || Array.isArray(input)) return fail();
  for (const field of FORBIDDEN_FIELDS) {
    if (Object.hasOwn(input, field)) return fail();
  }
  if (!TYPES.has(input.contentType)) return fail();
  if (!isValidId(input.providerId)) return fail();

  const container = normalizeContainer(input.containerExtension);
  if (!container.ok) return fail();

  let title = null;
  if (input.title !== null && input.title !== undefined) {
    if (typeof input.title !== 'string') return fail();
    title = input.title.trim() || null;
  }

  let seriesId = null;
  let seasonNumber = null;
  let episodeNum = null;
  if (input.contentType === PlaybackContentType.SERIES_EPISODE) {
    if (!isValidId(input.seriesId)) return fail();
    seriesId = String(input.seriesId).trim();
    if (input.seasonNumber !== null && input.seasonNumber !== undefined) {
      const n = Number(input.seasonNumber);
      if (!Number.isFinite(n) || n < 0) return fail();
      seasonNumber = Math.trunc(n);
    }
    if (input.episodeNum !== null && input.episodeNum !== undefined) {
      episodeNum = String(input.episodeNum).trim() || null;
    }
    if (episodeNum !== null && !/^[A-Za-z0-9_-]+$/.test(episodeNum)) return fail();
  }

  return {
    ok: true,
    value: Object.freeze({
      contentType: input.contentType,
      providerId: String(input.providerId).trim(),
      title,
      categoryId: isValidId(input.categoryId) ? String(input.categoryId).trim() : null,
      containerExtension: container.value,
      seriesId,
      seasonNumber,
      episodeNum,
    }),
  };
}

/** Build a validated frozen source or throw a coded PlaybackError. */
export function createPlaybackSource(input) {
  const result = validatePlaybackSource(input);
  if (!result.ok) throw result.error;
  return result.value;
}

/** From a normalized Phase 3 live channel item. */
export function sourceFromLiveChannel(item) {
  return createPlaybackSource({
    contentType: PlaybackContentType.LIVE,
    providerId: item?.streamId,
    title: item?.name ?? null,
    categoryId: item?.categoryId ?? null,
  });
}

/** From a normalized Phase 3 movie item (container metadata preserved in 3.4+ normalizers). */
export function sourceFromVodMovie(item) {
  return createPlaybackSource({
    contentType: PlaybackContentType.VOD,
    providerId: item?.streamId,
    title: item?.title ?? null,
    categoryId: item?.categoryId ?? null,
    containerExtension: item?.containerExtension ?? null,
  });
}

/** From normalized series-detail parts (series entry + season + episode). */
export function sourceFromSeriesEpisode(seriesId, season, episode) {
  return createPlaybackSource({
    contentType: PlaybackContentType.SERIES_EPISODE,
    providerId: episode?.episodeId,
    seriesId,
    seasonNumber: season?.seasonNumber ?? null,
    episodeNum: episode?.episodeNum ?? null,
    title: episode?.title ?? null,
    containerExtension: episode?.containerExtension ?? null,
  });
}

/**
 * Validate a resolved stream URL. Only absolute http(s) URLs without
 * userinfo are accepted. (Xtream credentials legitimately appear in
 * the *path* of resolved URLs — that is precisely why resolved URLs
 * are secret and never logged, rendered, or persisted.)
 */
export function validateResolvedUrl(value) {
  const fail = { ok: false, error: createPlaybackError(PlaybackErrorCode.VALIDATION) };
  if (typeof value !== 'string') return fail;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 4096 || /[\s\u0000-\u001f\u007f]/.test(trimmed)) return fail;
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    return fail;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return fail;
  if (url.hostname === '') return fail;
  if (url.username !== '' || url.password !== '') return fail;
  return { ok: true, value: url.href };
}

/** Wrap a validated resolved URL. The wrapper must never be logged or persisted. */
export function createResolvedSource(value) {
  const result = validateResolvedUrl(value);
  if (!result.ok) throw result.error;
  return Object.freeze({ url: result.value });
}

/** Diagnostic-safe representation: scheme + host only, never path/query/userinfo. */
export function redactUrl(value) {
  try {
    const url = new URL(String(value));
    return `${url.protocol}//${url.host}/<redacted>`;
  } catch {
    return '<redacted>';
  }
}

/**
 * Xtream source resolver (Phase 4 interface implementation).
 *
 * URL conventions follow the long-standing Xtream `player_api` stream
 * patterns and are PROVISIONAL until the Phase 5 device spike confirms
 * them against a real panel/TV (live uses `.m3u8` first per the
 * approved plan; VOD/series require the container extension preserved
 * by the normalizers). Resolved URLs are returned in a frozen wrapper
 * held in memory only by the active playback session.
 *
 * Future phases supply: Phase 5 — live endpoint confirmation (.m3u8 vs
 * other) on device; Phase 6 — VOD container/HLS behaviour; Phase 7 —
 * episode id/container conventions from `get_series_info`.
 */
export function createXtreamSourceResolver() {
  return {
    async resolve(source, credentials) {
      const validation = validatePlaybackSource(source);
      if (!validation.ok) throw validation.error;
      const src = validation.value;
      if (!credentials?.serverUrl || !credentials.username || !credentials.password) {
        throw createPlaybackError(PlaybackErrorCode.AUTH_REQUIRED);
      }
      const base = String(credentials.serverUrl).replace(/\/+$/, '');
      const user = encodeURIComponent(credentials.username);
      const pass = encodeURIComponent(credentials.password);
      const id = encodeURIComponent(src.providerId);

      let raw;
      if (src.contentType === PlaybackContentType.LIVE) {
        raw = `${base}/live/${user}/${pass}/${id}.m3u8`;
      } else if (src.contentType === PlaybackContentType.VOD) {
        if (!src.containerExtension) throw createPlaybackError(PlaybackErrorCode.VALIDATION);
        raw = `${base}/movie/${user}/${pass}/${id}.${src.containerExtension}`;
      } else {
        if (!src.containerExtension) throw createPlaybackError(PlaybackErrorCode.VALIDATION);
        raw = `${base}/series/${user}/${pass}/${id}.${src.containerExtension}`;
      }

      const resolved = validateResolvedUrl(raw);
      if (!resolved.ok) throw resolved.error;
      // Origin must stay exactly the validated panel origin.
      let baseOrigin;
      try {
        baseOrigin = new URL(base).origin;
      } catch {
        throw createPlaybackError(PlaybackErrorCode.VALIDATION);
      }
      if (new URL(resolved.value).origin !== baseOrigin) {
        throw createPlaybackError(PlaybackErrorCode.VALIDATION);
      }
      return Object.freeze({ url: resolved.value });
    },
  };
}
