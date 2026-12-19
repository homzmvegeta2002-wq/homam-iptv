// Platform detection for LG webOS TV (target: webOS 23 / 2023 models, V1).
//
// Everything here is pure and environment-injected so it is unit-testable
// in Node without a TV. Nothing is assumed about the device: values that
// cannot be determined are reported as null / "unknown", never guessed.
//
// Sources verified against the locally installed webOSTV.js 1.2.13
// (LG template shipped with @webos-tools/cli 3.2.6 — see
// docs/VERIFICATION.md):
//   - window.PalmSystem.deviceInfo is a JSON *string* with fields
//     modelName, platformVersion, platformVersionMajor/Minor/Dot,
//     screenWidth, screenHeight.
//   - The UA of a webOS TV app contains "SmartTV" (or "Large Screen").

function toIntOrNull(value) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : null;
}

function toStringOrNull(value) {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * Parse a user-agent string.
 * @param {string} userAgent
 * @returns {{isSmartTV:boolean, chromeMajor:number|null, raw:string}}
 */
export function parseUserAgent(userAgent = '') {
  const raw = typeof userAgent === 'string' ? userAgent : '';
  const chromeMatch = raw.match(/Chrome\/(\d+)/) ?? raw.match(/Chr0me\/(\d+)/);
  return {
    isSmartTV: raw.includes('SmartTV') || raw.includes('Large Screen'),
    chromeMajor: chromeMatch ? toIntOrNull(chromeMatch[1]) : null,
    raw,
  };
}

/**
 * Parse window.PalmSystem.deviceInfo (a JSON string on webOS).
 * Accepts both the string form and an already-parsed object so the
 * function stays convenient in tests. Returns null fields (not throws)
 * when the input is missing or malformed.
 *
 * @param {string|object|null|undefined} deviceInfo
 */
export function parsePalmDeviceInfo(deviceInfo) {
  let parsed = deviceInfo;
  if (typeof deviceInfo === 'string') {
    try {
      parsed = JSON.parse(deviceInfo);
    } catch {
      parsed = null;
    }
  }
  if (!parsed || typeof parsed !== 'object') {
    return {
      modelName: null,
      platformVersion: null,
      platformVersionMajor: null,
      platformVersionMinor: null,
      platformVersionDot: null,
      screenWidth: null,
      screenHeight: null,
    };
  }
  return {
    modelName: toStringOrNull(parsed.modelName),
    platformVersion: toStringOrNull(parsed.platformVersion),
    platformVersionMajor: toIntOrNull(parsed.platformVersionMajor),
    platformVersionMinor: toIntOrNull(parsed.platformVersionMinor),
    platformVersionDot: toIntOrNull(parsed.platformVersionDot),
    screenWidth: toIntOrNull(parsed.screenWidth),
    screenHeight: toIntOrNull(parsed.screenHeight),
  };
}

/**
 * Build one normalized platform report from an injected environment.
 * In the app, `env` is assembled in main.js from real globals; in tests
 * it is a plain fixture object.
 *
 * @param {object} env
 * @param {string} [env.userAgent]
 * @param {number} [env.innerWidth]
 * @param {number} [env.innerHeight]
 * @param {number} [env.devicePixelRatio]
 * @param {{width?:number, height?:number}} [env.screen]
 * @param {string|object} [env.palmDeviceInfo]  raw PalmSystem.deviceInfo
 * @param {boolean} [env.hasPalmSystem]         window.PalmSystem present
 */
export function detectPlatform(env = {}) {
  const ua = parseUserAgent(env.userAgent);
  const palm = parsePalmDeviceInfo(env.palmDeviceInfo);
  const isWebOSTV = Boolean(env.hasPalmSystem) || ua.isSmartTV || palm.modelName !== null;

  return {
    kind: isWebOSTV ? 'webos-tv' : 'browser-fallback',
    isWebOSTV,
    userAgent: ua.raw || null,
    chromeMajor: ua.chromeMajor,
    viewport: {
      width: toIntOrNull(env.innerWidth),
      height: toIntOrNull(env.innerHeight),
      devicePixelRatio:
        typeof env.devicePixelRatio === 'number' ? env.devicePixelRatio : null,
    },
    screen: {
      width: toIntOrNull(env.screen?.width) ?? palm.screenWidth,
      height: toIntOrNull(env.screen?.height) ?? palm.screenHeight,
    },
    palmDeviceInfo: palm,
    // Rendered verbatim in the diagnostics view; "unknown" is an honest
    // value when the TV does not provide it, not a failure of the app.
    modelName: palm.modelName ?? 'unknown',
    platformVersion: palm.platformVersion ?? 'unknown',
  };
}
