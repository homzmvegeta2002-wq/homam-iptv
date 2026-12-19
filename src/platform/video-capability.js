// HTML5 <video> capability *probe* (Phase 1 diagnostics only).
//
// IMPORTANT — what this does and does not prove:
// `canPlayType()` only reports whether the browser believes it can handle
// a MIME type / codec string. It says nothing about whether a real
// Xtream live stream will play (server behaviour, transport stream
// handling, network, DRM, and panel specifics are all outside this
// probe). Per the approved plan, NO streaming compatibility is claimed
// from this probe; real playback is only ever claimed after an actual
// on-device playback test (Phase 4). `.m3u8` (HLS) and `.ts` results are
// shown side by side in diagnostics precisely so the Phase 1 device
// report can guide the Phase 4 playback decision.

export const MIME_CANDIDATES = Object.freeze({
  hls: Object.freeze(['application/x-mpegURL', 'application/vnd.apple.mpegurl']),
  mp4: Object.freeze(['video/mp4; codecs="avc1.42E01E"', 'video/mp4']),
  webm: Object.freeze(['video/webm; codecs="vp8"', 'video/webm']),
  // Probed for information only. A "maybe" here must NOT be read as
  // "MPEG-TS live streams will play" — see the note above.
  mpegTs: Object.freeze(['video/mp2t']),
});

/**
 * @param {(mime:string)=>string} canPlayTypeFn  typically videoEl.canPlayType bound
 * @returns {object} map of format -> {supported:boolean, results:{mime:string}}
 *   `supported` means at least one candidate returned a non-empty answer.
 */
export function probeVideoCapabilities(canPlayTypeFn) {
  const probe = typeof canPlayTypeFn === 'function' ? canPlayTypeFn : () => '';
  const report = {};
  for (const [format, mimes] of Object.entries(MIME_CANDIDATES)) {
    const results = {};
    let supported = false;
    for (const mime of mimes) {
      let answer = '';
      try {
        answer = probe(mime) ?? '';
      } catch {
        answer = '';
      }
      results[mime] = answer;
      if (answer !== '') supported = true;
    }
    report[format] = { supported, results };
  }
  return report;
}
