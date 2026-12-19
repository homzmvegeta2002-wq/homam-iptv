// Pure audio/subtitle track normalization (Phase 10B).
//
// Capability honesty rules:
//   - `null`  = the platform API is absent (cannot discover/select).
//   - `[]`    = the API exists but exposes no tracks.
// Views must render those two cases differently (unavailable vs none).

function textOrNull(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

export function normalizeAudioTrack(raw, index) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    id: String(raw.id ?? index),
    label: textOrNull(raw.label) ?? textOrNull(raw.language) ?? `Audio ${index + 1}`,
    language: textOrNull(raw.language),
    enabled: Boolean(raw.enabled),
  };
}

export function normalizeTextTrack(raw, index) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    id: String(raw.id ?? index),
    label: textOrNull(raw.label) ?? textOrNull(raw.language) ?? `Subtitle ${index + 1}`,
    language: textOrNull(raw.language),
    kind: textOrNull(raw.kind) ?? 'subtitles',
    mode: ['disabled', 'hidden', 'showing'].includes(raw.mode) ? raw.mode : 'disabled',
  };
}

export function normalizeAudioTracks(rawList) {
  if (!Array.isArray(rawList)) return null;
  return rawList.map(normalizeAudioTrack).filter(Boolean);
}

export function normalizeTextTracks(rawList) {
  if (!Array.isArray(rawList)) return null;
  return rawList.map(normalizeTextTrack).filter(Boolean);
}

export function findTrackById(tracks, id) {
  if (!Array.isArray(tracks) || id === null || id === undefined) return null;
  return tracks.find((t) => String(t.id) === String(id)) ?? null;
}
