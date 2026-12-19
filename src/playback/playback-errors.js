// Playback error normalization (Phase 4).
//
// Every error crossing the playback boundary is converted to a coded
// PlaybackError carrying a FIXED, safe user message. Input messages
// (which may contain URLs or credentials) are never copied through.

export const PlaybackErrorCode = Object.freeze({
  UNSUPPORTED_FORMAT: 'UNSUPPORTED_FORMAT',
  NETWORK: 'NETWORK',
  DECODE: 'DECODE',
  ABORTED: 'ABORTED',
  PLAY_BLOCKED: 'PLAY_BLOCKED',
  VALIDATION: 'VALIDATION',
  AUTH_REQUIRED: 'AUTH_REQUIRED',
  DISPOSED: 'DISPOSED',
  UNKNOWN: 'UNKNOWN',
});

const USER_MESSAGES = Object.freeze({
  [PlaybackErrorCode.UNSUPPORTED_FORMAT]: 'This stream format is not supported on this TV.',
  [PlaybackErrorCode.NETWORK]: 'The stream could not be loaded. Check your connection and try again.',
  [PlaybackErrorCode.DECODE]: 'The stream could not be decoded on this TV.',
  [PlaybackErrorCode.ABORTED]: 'Playback was stopped.',
  [PlaybackErrorCode.PLAY_BLOCKED]: 'Playback was blocked. Press play again to continue.',
  [PlaybackErrorCode.VALIDATION]: 'This content cannot be played.',
  [PlaybackErrorCode.AUTH_REQUIRED]: 'Please sign in to continue watching.',
  [PlaybackErrorCode.DISPOSED]: 'Playback has ended.',
  [PlaybackErrorCode.UNKNOWN]: 'Playback failed. Please try again.',
});

export function createPlaybackError(code, message) {
  const safeCode = Object.hasOwn(PlaybackErrorCode, code) ? code : PlaybackErrorCode.UNKNOWN;
  const err = new Error(message ?? USER_MESSAGES[safeCode]);
  err.name = 'PlaybackError';
  err.code = safeCode;
  err.userMessage = USER_MESSAGES[safeCode];
  return err;
}

export function isPlaybackError(err) {
  return Boolean(err && err.name === 'PlaybackError' && typeof err.code === 'string');
}

/**
 * Map an HTMLMediaElement error (numeric MediaError.code 1-4) or a
 * play()-rejection reason to a normalized PlaybackError.
 * Accepts: MediaError-like {code:number}, DOMException-like {name},
 * or an already-normalized PlaybackError (returned as-is).
 */
export function normalizeMediaError(input) {
  if (isPlaybackError(input)) return input;

  const mediaCode = typeof input?.code === 'number' ? input.code : null;
  if (mediaCode === 1) return createPlaybackError(PlaybackErrorCode.ABORTED);
  if (mediaCode === 2) return createPlaybackError(PlaybackErrorCode.NETWORK);
  if (mediaCode === 3) return createPlaybackError(PlaybackErrorCode.DECODE);
  if (mediaCode === 4) return createPlaybackError(PlaybackErrorCode.UNSUPPORTED_FORMAT);

  const name = typeof input?.name === 'string' ? input.name : '';
  if (name === 'AbortError') return createPlaybackError(PlaybackErrorCode.ABORTED);
  if (name === 'NotAllowedError' || name === 'NotSupportedError') {
    return createPlaybackError(
      name === 'NotAllowedError' ? PlaybackErrorCode.PLAY_BLOCKED : PlaybackErrorCode.UNSUPPORTED_FORMAT,
    );
  }
  if (name === 'NetworkError') return createPlaybackError(PlaybackErrorCode.NETWORK);
  return createPlaybackError(PlaybackErrorCode.UNKNOWN);
}

/** Strip any URL (and therefore anything embedded in it) from free text. */
export function redactSensitiveText(text) {
  if (typeof text !== 'string') return '';
  return text.replace(/[a-z][a-z0-9+.-]*:\/\/[^\s"']+/gi, '<redacted>');
}
