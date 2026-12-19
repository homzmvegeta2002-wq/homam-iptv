// Resume-position store (Phase 10B) — VOD/episodes only, never Live.
//
// Records are keyed by stable content identity ( never by URL ) and
// contain no credentials, tokens, or stream URLs:
//   { key, contentType, providerId, title, categoryId,
//     seriesId, seasonNumber, episodeNum, episodeId,
//     positionSeconds, durationSeconds, updatedAt }
// Persistence goes through the platform storage adapter (webOS
// localStorage in the app) with defensive validation on every load;
// storage failures never break playback (in-memory copy still works
// for the session, saves simply return false).

import { validatePlaybackSource } from '../playback/playback-source.js';

export const RESUME_STORAGE_KEY = 'homam.iptv.resume.v1';
export const MAX_RESUME_RECORDS = 50;
export const RESUME_MIN_POSITION_SECONDS = 10;
export const RESUME_COMPLETION_RATIO = 0.95;
export const RESUME_COMPLETION_TAIL_SECONDS = 15;

const ID_PATTERN = /^[A-Za-z0-9_-]+$/;

function validId(value) {
  return (typeof value === 'string' || typeof value === 'number') && ID_PATTERN.test(String(value).trim());
}

function finiteOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function resumeKeyFor(ref) {
  if (!ref || typeof ref !== 'object') return null;
  if (ref.contentType === 'vod' && validId(ref.providerId ?? ref.streamId)) {
    return `vod:${String(ref.providerId ?? ref.streamId)}`;
  }
  if (ref.contentType === 'series-episode' && validId(ref.seriesId) && validId(ref.episodeId ?? ref.providerId)) {
    return `series:${String(ref.seriesId)}:episode:${String(ref.episodeId ?? ref.providerId)}`;
  }
  return null;
}

function normalizeRecord(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const contentType = raw.contentType;
  if (contentType !== 'vod' && contentType !== 'series-episode') return null;
  const providerId = raw.providerId ?? raw.streamId ?? (contentType === 'series-episode' ? raw.episodeId : null);
  if (!validId(providerId)) return null;

  const positionSeconds = finiteOrNull(raw.positionSeconds);
  const updatedAt = finiteOrNull(raw.updatedAt);
  if (positionSeconds === null || positionSeconds < 0 || updatedAt === null) return null;

  const durationSeconds = finiteOrNull(raw.durationSeconds);
  const normalizedDuration = durationSeconds !== null && durationSeconds > 0 ? durationSeconds : null;

  let seriesId = null;
  let seasonNumber = null;
  let episodeNum = null;
  let episodeId = null;
  if (contentType === 'series-episode') {
    if (!validId(raw.seriesId)) return null;
    seriesId = String(raw.seriesId);
    episodeId = String(providerId);
    if (raw.seasonNumber !== null && raw.seasonNumber !== undefined) {
      const n = Number(raw.seasonNumber);
      if (!Number.isFinite(n) || n < 0) return null;
      seasonNumber = Math.trunc(n);
    }
    episodeNum = raw.episodeNum === null || raw.episodeNum === undefined ? null : String(raw.episodeNum);
  }

  const containerText = typeof raw.containerExtension === 'string' ? raw.containerExtension.trim().toLowerCase() : '';
  return {
    key: resumeKeyFor({
      contentType,
      providerId: String(providerId),
      seriesId,
      episodeId,
    }),
    contentType,
    providerId: String(providerId),
    title: typeof raw.title === 'string' && raw.title.trim() !== '' ? raw.title.trim().slice(0, 300) : null,
    seriesTitle: typeof raw.seriesTitle === 'string' && raw.seriesTitle.trim() !== '' ? raw.seriesTitle.trim().slice(0, 300) : null,
    categoryId: validId(raw.categoryId) ? String(raw.categoryId) : null,
    containerExtension: /^[a-z0-9]{1,12}$/.test(containerText) ? containerText : null,
    seriesId,
    seasonNumber,
    episodeNum,
    episodeId,
    positionSeconds,
    durationSeconds: normalizedDuration,
    updatedAt,
  };
}

/**
 * Resume-offer decision (pure). Only offer "Continue Watching" when the
 * media has proven a finite duration and at least one seekable range,
 * and the saved position is inside the playable body of the content.
 */
export function shouldOfferResume(record, positionInfo, { minPositionSeconds = RESUME_MIN_POSITION_SECONDS } = {}) {
  if (!record || typeof record.positionSeconds !== 'number') return false;
  if (!positionInfo || positionInfo.seekable !== true) return false;
  const duration = positionInfo.durationSeconds;
  if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) return false;
  const position = record.positionSeconds;
  if (!Number.isFinite(position) || position < minPositionSeconds) return false;
  if (position >= duration - RESUME_COMPLETION_TAIL_SECONDS) return false;
  if (position / duration >= RESUME_COMPLETION_RATIO) return false;
  return true;
}

export function isCompletedPosition(positionSeconds, durationSeconds) {
  if (!Number.isFinite(positionSeconds) || !Number.isFinite(durationSeconds) || durationSeconds <= 0) return false;
  return positionSeconds >= durationSeconds - RESUME_COMPLETION_TAIL_SECONDS || positionSeconds / durationSeconds >= RESUME_COMPLETION_RATIO;
}

export function createResumeStore(storage, { maxRecords = MAX_RESUME_RECORDS, nowFn = () => Date.now() } = {}) {
  let records = null; // Map<key, record> | null = not loaded yet

  function persist() {
    try {
      storage.setItem(RESUME_STORAGE_KEY, JSON.stringify({ v: 1, records: [...records.values()] }));
      return true;
    } catch {
      return false;
    }
  }

  function load() {
    if (records) return records;
    records = new Map();
    let raw = null;
    try {
      raw = storage.getItem(RESUME_STORAGE_KEY);
    } catch {
      raw = null;
    }
    if (typeof raw !== 'string' || raw === '') return records;
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      try {
        storage.removeItem(RESUME_STORAGE_KEY);
      } catch {
        /* ignore */
      }
      return records;
    }
    const list = Array.isArray(parsed) ? parsed : parsed?.records;
    if (!Array.isArray(list)) return records;
    for (const entry of list) {
      const record = normalizeRecord(entry);
      if (record && !records.has(record.key)) records.set(record.key, record);
    }
    // Bounded + sorted on the way in.
    const sorted = [...records.values()].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, maxRecords);
    records = new Map(sorted.map((r) => [r.key, r]));
    return records;
  }

  /**
   * Save progress for a validated source ({contentType, providerId,
   * seriesId, seasonNumber, episodeNum, title, categoryId}).
   * Returns {saved, completed} — never throws.
   */
  function saveProgress(sourceLike, positionSeconds, durationSeconds) {
    try {
      const map = load();
      const key = resumeKeyFor({
        contentType: sourceLike?.contentType,
        providerId: sourceLike?.providerId,
        seriesId: sourceLike?.seriesId,
        episodeId: sourceLike?.episodeId ?? sourceLike?.providerId,
      });
      if (!key) return { saved: false, completed: false };
      const pos = finiteOrNull(positionSeconds);
      if (pos === null || pos < 0) return { saved: false, completed: false };

      const duration = finiteOrNull(durationSeconds);
      const cleanDuration = duration !== null && duration > 0 ? duration : null;
      if (isCompletedPosition(pos, cleanDuration)) {
        map.delete(key);
        persist();
        return { saved: false, completed: true };
      }
      if (pos < RESUME_MIN_POSITION_SECONDS) {
        map.delete(key);
        persist();
        return { saved: false, completed: false };
      }
      const validation = validatePlaybackSource(sourceLike);
      if (!validation.ok) return { saved: false, completed: false };
      const record = normalizeRecord({
        contentType: validation.value.contentType,
        providerId: validation.value.providerId,
        title: validation.value.title,
        seriesTitle: sourceLike?.seriesTitle ?? null,
        categoryId: validation.value.categoryId,
        containerExtension: validation.value.containerExtension,
        seriesId: validation.value.seriesId,
        seasonNumber: validation.value.seasonNumber,
        episodeNum: validation.value.episodeNum,
        episodeId: validation.value.contentType === 'series-episode' ? validation.value.providerId : null,
        positionSeconds: pos,
        durationSeconds: cleanDuration,
        updatedAt: nowFn(),
      });
      if (!record) return { saved: false, completed: false };
      map.set(key, record);
      const sorted = [...map.values()].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, maxRecords);
      records = new Map(sorted.map((r) => [r.key, r]));
      persist();
      return { saved: true, completed: false };
    } catch {
      return { saved: false, completed: false };
    }
  }

  function get(ref) {
    const key = resumeKeyFor(ref);
    if (!key) return null;
    const record = load().get(key);
    return record ? { ...record } : null;
  }

  function list() {
    return [...load().values()]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((r) => ({ ...r }));
  }

  function remove(refOrKey) {
    const key = typeof refOrKey === 'string' ? refOrKey : resumeKeyFor(refOrKey);
    if (!key) return false;
    const existed = load().delete(key);
    if (existed) persist();
    return existed;
  }

  function clearAll() {
    records = new Map();
    try {
      storage.removeItem(RESUME_STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }

  return { saveProgress, get, list, remove, clearAll };
}
