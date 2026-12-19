// EPG timestamp parsing/formatting (Phase 10A) — pure, timezone-safe.
//
// Internal representation is always epoch milliseconds (UTC). Display
// conversion happens at render time via Intl with an explicit IANA
// time zone (default Africa/Casablanca) — never a hardcoded offset,
// because Morocco's offset changes seasonally (incl. Ramadan).
//
// Naive timestamps (no offset designator, the common Xtream/XMLTV
// case) are interpreted as UTC. That is a documented provisional
// assumption: provider panels disagree, and the correct interpretation
// can only be confirmed against a real panel (see docs/PHASE10.md).

export const DEFAULT_EPG_TIMEZONE = 'Africa/Casablanca';

function utcMs(year, month, day, hour, minute, second) {
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 60) return null;
  const ms = Date.UTC(year, month - 1, day, hour, minute, second);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Parse an EPG timestamp from the shapes seen in the wild:
 *  - epoch seconds/ms (number or numeric string)
 *  - ISO 8601 with offset/Z ("2024-01-15T12:00:00Z", "+01:00")
 *  - XMLTV "YYYYMMDDHHMMSS ±HHMM" (offset optional)
 *  - naive "YYYY-MM-DD HH:MM[:SS]" (interpreted as UTC, provisional)
 * @returns {number|null} epoch ms or null when unparseable/invalid
 */
export function parseEpgTimestamp(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null;
    return value >= 1e12 ? Math.trunc(value) : Math.trunc(value * 1000);
  }
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text === '') return null;

  // XMLTV's 14-digit form must win over the numeric-string branch
  // below (20240115120000 is a datetime, not an epoch-ms value).
  const xmltv = text.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-])(\d{2})(\d{2}))?$/);
  if (xmltv) {
    const [, y, mo, d, h, mi, s, sign, oh, om] = xmltv;
    const base = utcMs(Number(y), Number(mo), Number(d), Number(h), Number(mi), Number(s));
    if (base === null) return null;
    if (!sign) return base; // naive → UTC (provisional)
    const offsetMinutes = (Number(oh) * 60 + Number(om)) * (sign === '-' ? -1 : 1);
    return base - offsetMinutes * 60000;
  }

  if (/^-?\d+(\.\d+)?$/.test(text)) {
    const n = Number(text);
    if (!Number.isFinite(n) || n <= 0) return null;
    return n >= 1e12 ? Math.trunc(n) : Math.trunc(n * 1000);
  }

  const naive = text.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (naive) {
    const [, y, mo, d, h, mi, s] = naive;
    return utcMs(Number(y), Number(mo), Number(d), Number(h), Number(mi), Number(s ?? 0));
  }

  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : null;
}

function partsInZone(ms, timeZone, options) {
  try {
    const fmt = new Intl.DateTimeFormat('en-GB', { timeZone, ...options });
    return Object.fromEntries(fmt.formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  } catch {
    return null;
  }
}

/** "21:00" in the given zone, or '--:--' for invalid instants. */
export function formatTimeInZone(ms, timeZone = DEFAULT_EPG_TIMEZONE) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '--:--';
  const parts = partsInZone(ms, timeZone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  if (!parts) return '--:--';
  return `${parts.hour}:${parts.minute}`;
}

/** "14/01 21:00" in the given zone, or '--/-- --:--' for invalid instants. */
export function formatDateTimeInZone(ms, timeZone = DEFAULT_EPG_TIMEZONE) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '--/-- --:--';
  const parts = partsInZone(ms, timeZone, {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  if (!parts) return '--/-- --:--';
  return `${parts.day}/${parts.month} ${parts.hour}:${parts.minute}`;
}

/** Percent through a programme at `nowMs` (0..100), or null when not current/valid. */
export function computeProgrammeProgress(programme, nowMs) {
  if (!programme || !Number.isFinite(programme.startMs) || !Number.isFinite(programme.endMs)) return null;
  if (programme.endMs <= programme.startMs) return null;
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) return null;
  if (nowMs < programme.startMs || nowMs >= programme.endMs) return null;
  return Math.min(100, Math.max(0, ((nowMs - programme.startMs) / (programme.endMs - programme.startMs)) * 100));
}

/**
 * Current/next programme at an instant. Programmes are assumed sorted
 * by start (normalizers guarantee this). Defined overlap policy:
 * current = latest programme with start <= now < end; next = first
 * programme starting at/after the current programme's end (or the
 * first programme starting after `now` when nothing is current).
 */
export function getNowNext(programmes, nowMs) {
  const list = Array.isArray(programmes) ? programmes : [];
  let current = null;
  for (const programme of list) {
    if (programme.startMs <= nowMs && nowMs < programme.endMs) current = programme;
  }
  const threshold = current ? current.endMs : nowMs;
  let next = null;
  for (const programme of list) {
    if (current ? programme.startMs >= threshold : programme.startMs > nowMs) {
      next = programme;
      break;
    }
    if (!current && programme.startMs > nowMs) {
      next = programme;
      break;
    }
  }
  return { current, next, progressPercent: current ? computeProgrammeProgress(current, nowMs) : null };
}
