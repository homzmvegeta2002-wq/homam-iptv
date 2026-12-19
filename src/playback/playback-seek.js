// Pure seek/time helpers (Phase 8).
//
// Capability-based by design: nothing here assumes a stream is
// seekable. Ranges come from the media element's `seekable`
// TimeRanges (validated by the adapter); consumers clamp targets to
// those ranges and never invent a range from duration alone.

/** Format seconds as MM:SS or H:MM:SS. Invalid/unknown → '--:--'. */
export function formatPlaybackTime(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '--:--';
  const total = Math.floor(seconds);
  const pad = (n) => String(n).padStart(2, '0');
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  return hours > 0 ? `${pad(hours)}:${pad(minutes)}:${pad(secs)}` : `${pad(minutes)}:${pad(secs)}`;
}

/**
 * Clamp a target time into the nearest valid seekable range.
 * Ranges: [{start, end}] with finite start<end (already validated by
 * the caller/adapter). Returns null when no range can accept a seek.
 */
export function clampSeekTarget(ranges, targetSeconds) {
  if (typeof targetSeconds !== 'number' || !Number.isFinite(targetSeconds)) return null;
  if (!Array.isArray(ranges) || ranges.length === 0) return null;
  let best = null;
  let bestDistance = Infinity;
  for (const range of ranges) {
    if (!range || !Number.isFinite(range.start) || !Number.isFinite(range.end) || range.end <= range.start) continue;
    let candidate;
    if (targetSeconds < range.start) candidate = range.start;
    else if (targetSeconds > range.end) candidate = range.end;
    else candidate = targetSeconds;
    const distance = Math.abs(candidate - targetSeconds);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = candidate;
    }
    if (distance === 0) break;
  }
  return best;
}

/** Progress percent 0..100, or null when position/duration are unknown. */
export function computeSeekProgress(positionSeconds, durationSeconds) {
  if (typeof positionSeconds !== 'number' || !Number.isFinite(positionSeconds)) return null;
  if (typeof durationSeconds !== 'number' || !Number.isFinite(durationSeconds) || durationSeconds <= 0) return null;
  const pct = (positionSeconds / durationSeconds) * 100;
  return Math.min(100, Math.max(0, pct));
}

/**
 * Pointer-to-seek conversion (Phase 8.5): a click at `ratio` across
 * the seek track maps to ratio × duration. Invalid inputs → null.
 */
export function seekTargetFromPointerRatio(ratio, durationSeconds) {
  if (typeof ratio !== 'number' || !Number.isFinite(ratio)) return null;
  if (typeof durationSeconds !== 'number' || !Number.isFinite(durationSeconds) || durationSeconds <= 0) return null;
  return Math.min(1, Math.max(0, ratio)) * durationSeconds;
}

/** Sanitized position from a raw currentTime value. */
export function sanitizePosition(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/** Sanitized duration: finite and positive only (Infinity/NaN = unknown/live). */
export function sanitizeDuration(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Validate/normalize raw TimeRanges-like entries into plain
 * {start,end} objects, dropping invalid/expired ranges.
 */
export function normalizeSeekableRanges(rawRanges) {
  if (!Array.isArray(rawRanges)) return [];
  const result = [];
  for (const range of rawRanges) {
    if (!range || !Number.isFinite(range.start) || !Number.isFinite(range.end)) continue;
    if (range.end <= range.start) continue;
    result.push({ start: range.start, end: range.end });
  }
  return result;
}
