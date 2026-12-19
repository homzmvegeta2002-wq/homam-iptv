// LG webOS remote key mapping — single source of truth for the whole app.
//
// Verified against LG's official "Magic Remote" guide
// (https://webostv.developer.lge.com/develop/guides/magic-remote,
// fetched during Phase 1 — see docs/VERIFICATION.md):
//   Left 37 · Up 38 · Right 39 · Down 40 · OK 13 · Back 461
//   Color buttons (MR26GB): Red 403 · Green 404 · Yellow 405 · Blue 406
//   Media keys (conventional remote): Play 415 · Pause 19 ·
//     Fast-forward 417 · Rewind 412 · Stop 413
// The 2023 Magic Remote may not physically have media keys (the guide
// lists them under the conventional remote), and Channel +/- codes are
// not published in that table — those entries below are marked as
// candidates and must be confirmed on the actual remote before Phase 4
// relies on them. (An earlier draft had 403 as "pause" and 402 as
// "play/pause"; the official table shows 403 is the Red button and
// Play/Pause are 415/19 — corrected here.)

export const ACTIONS = Object.freeze({
  UP: 'up',
  DOWN: 'down',
  LEFT: 'left',
  RIGHT: 'right',
  ENTER: 'enter',
  BACK: 'back',
  PLAY: 'play',
  PAUSE: 'pause',
  PLAY_PAUSE: 'playPause',
  STOP: 'stop',
  FAST_FORWARD: 'fastForward',
  REWIND: 'rewind',
  CHANNEL_UP: 'channelUp',
  CHANNEL_DOWN: 'channelDown',
  EXIT: 'exit',
  COLOR_RED: 'colorRed',
  COLOR_GREEN: 'colorGreen',
  COLOR_YELLOW: 'colorYellow',
  COLOR_BLUE: 'colorBlue',
});

// keyCode -> action. 461 (and 10009 on newer firmware) is the LG Back key.
const KEY_CODE_ACTIONS = new Map([
  [37, ACTIONS.LEFT],
  [38, ACTIONS.UP],
  [39, ACTIONS.RIGHT],
  [40, ACTIONS.DOWN],
  [13, ACTIONS.ENTER],
  [461, ACTIONS.BACK],
  // 10009 is an additional Back code seen on some firmwares/browsers;
  // harmless to accept, not part of the official Magic Remote table.
  [10009, ACTIONS.BACK],
  // Color buttons, MR26GB Magic Remote (official table).
  [403, ACTIONS.COLOR_RED],
  [404, ACTIONS.COLOR_GREEN],
  [405, ACTIONS.COLOR_YELLOW],
  [406, ACTIONS.COLOR_BLUE],
  // Media keys, conventional remote (official table). The Magic Remote
  // has no dedicated media keys; a play/pause *toggle* gesture (e.g. OK
  // during playback) is a Phase 4 player decision, not a key code.
  [415, ACTIONS.PLAY],
  [19, ACTIONS.PAUSE],
  [413, ACTIONS.STOP],
  [417, ACTIONS.FAST_FORWARD],
  [412, ACTIONS.REWIND],
  // --- Candidates below: not in the official table; confirm on-device. ---
  [427, ACTIONS.CHANNEL_UP],
  [428, ACTIONS.CHANNEL_DOWN],
  [10016, ACTIONS.EXIT],
]);

// `key` / `code` spellings, used as a fallback when keyCode is absent
// (desktop browsers, some emulators).
const KEY_NAME_ACTIONS = new Map([
  ['ArrowLeft', ACTIONS.LEFT],
  ['ArrowUp', ACTIONS.UP],
  ['ArrowRight', ACTIONS.RIGHT],
  ['ArrowDown', ACTIONS.DOWN],
  ['Enter', ACTIONS.ENTER],
  ['GoBack', ACTIONS.BACK],
  ['BrowserBack', ACTIONS.BACK],
  ['MediaPlay', ACTIONS.PLAY],
  ['MediaPause', ACTIONS.PAUSE],
  ['MediaPlayPause', ACTIONS.PLAY_PAUSE],
  ['MediaStop', ACTIONS.STOP],
  ['MediaFastForward', ACTIONS.FAST_FORWARD],
  ['MediaRewind', ACTIONS.REWIND],
  ['ChannelUp', ACTIONS.CHANNEL_UP],
  ['ChannelDown', ACTIONS.CHANNEL_DOWN],
]);

/**
 * Normalize a keyboard/remote event-like object to an app action.
 * Accepts any of { keyCode, which, key, code } so it can be unit-tested
 * with plain objects and used directly with DOM KeyboardEvents.
 * keyCode wins over the string names: on the TV the numeric code is the
 * authoritative signal for Back/media keys that have no standard `key`.
 *
 * @param {{keyCode?:number, which?:number, key?:string, code?:string}|null|undefined} input
 * @returns {string|null} one of ACTIONS values, or null if unmapped
 */
export function normalizeKey(input) {
  if (!input) return null;
  const code = Number(input.keyCode ?? input.which);
  if (Number.isFinite(code) && code > 0 && KEY_CODE_ACTIONS.has(code)) {
    return KEY_CODE_ACTIONS.get(code);
  }
  const name = input.key ?? input.code;
  if (typeof name === 'string' && KEY_NAME_ACTIONS.has(name)) {
    return KEY_NAME_ACTIONS.get(name);
  }
  return null;
}

/**
 * Repeat guard for activation-style actions (Phase 8, P75-01): held
 * Enter/Back/media keys must not toggle repeatedly. Directional
 * repeats are intentional navigation and are NOT suppressed.
 */
export function shouldSuppressKeyRepeat(event, action) {
  if (!event?.repeat) return false;
  return (
    action === ACTIONS.ENTER ||
    action === ACTIONS.BACK ||
    action === ACTIONS.PLAY ||
    action === ACTIONS.PAUSE ||
    action === ACTIONS.PLAY_PAUSE
  );
}

export function isDirectionAction(action) {
  return (
    action === ACTIONS.UP ||
    action === ACTIONS.DOWN ||
    action === ACTIONS.LEFT ||
    action === ACTIONS.RIGHT
  );
}
