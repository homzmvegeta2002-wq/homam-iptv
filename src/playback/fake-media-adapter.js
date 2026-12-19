// Fake media adapter (Phase 4, tests only).
//
// Implements the exact NativeMediaAdapter contract with deterministic,
// synchronous event emission. It performs NO network access and does
// not pretend to stream: `setSource` merely records the URL in memory
// so tests can assert assignment/clearing behaviour, and `simulate*`
// methods drive the events a real element would fire. Tests using
// this adapter verify controller/state/error behaviour only — never
// browser media playback (see tests/playback-*.test.js headers).

import { createPlaybackError, normalizeMediaError, PlaybackErrorCode } from './playback-errors.js';
import {
  clampSeekTarget,
  normalizeSeekableRanges,
  sanitizeDuration,
  sanitizePosition,
} from './playback-seek.js';
import { normalizeAudioTracks, normalizeTextTracks, findTrackById } from './playback-tracks.js';

export function createFakeMediaAdapter() {
  const subscribers = new Set();
  let disposed = false;
  let source = null;
  let playRejection = null;
  let playCalls = 0;
  let pauseCalls = 0;
  let position = 0;
  let duration = null;
  let seekableRanges = [];
  let audioTracksState = null; // null = API absent (like the native adapter)
  let textTracksState = null;

  function emit(type, payload = {}) {
    if (disposed) return;
    for (const fn of [...subscribers]) fn({ type, ...payload });
  }

  return {
    onEvent(listener) {
      if (disposed) return () => {};
      subscribers.add(listener);
      return () => subscribers.delete(listener);
    },
    setSource(url) {
      if (disposed) throw createPlaybackError(PlaybackErrorCode.DISPOSED);
      source = url;
      emit('loadedmetadata');
    },
    async play() {
      if (disposed) throw createPlaybackError(PlaybackErrorCode.DISPOSED);
      playCalls += 1;
      if (playRejection) {
        const err = playRejection;
        playRejection = null;
        throw normalizeMediaError(err);
      }
      if (!source) throw createPlaybackError(PlaybackErrorCode.VALIDATION);
      emit('playing');
    },
    pause() {
      pauseCalls += 1;
      if (!disposed && source) emit('pause');
    },
    clearSource() {
      source = null;
      position = 0;
    },
    // --- Phase 8: position / duration / seek (same semantics as native) ---
    getPosition() {
      return sanitizePosition(position);
    },
    getDuration() {
      return sanitizeDuration(duration);
    },
    getSeekableRanges() {
      return seekableRanges.map((r) => ({ ...r }));
    },
    isSeekable() {
      return seekableRanges.length > 0;
    },
    seekTo(seconds) {
      if (disposed) return false;
      const target = clampSeekTarget(seekableRanges, seconds);
      if (target === null) return false;
      position = target;
      emit('seeking');
      emit('seeked');
      emit('timeupdate');
      return true;
    },
    seekBy(deltaSeconds) {
      if (typeof deltaSeconds !== 'number' || !Number.isFinite(deltaSeconds)) return false;
      const current = sanitizePosition(position);
      if (current === null) return false;
      return this.seekTo(current + deltaSeconds);
    },
    // --- Phase 10B: audio/subtitle capability (null = API absent) ---
    getAudioTracks() {
      return audioTracksState ? audioTracksState.map((t) => ({ ...t })) : null;
    },
    getTextTracks() {
      return textTracksState ? textTracksState.map((t) => ({ ...t })) : null;
    },
    selectAudioTrack(id) {
      if (disposed || !audioTracksState || !findTrackById(audioTracksState, id)) return false;
      audioTracksState = audioTracksState.map((t) => ({ ...t, enabled: String(t.id) === String(id) }));
      emit('audiotrackschange');
      return true;
    },
    selectTextTrack(id) {
      if (disposed || !textTracksState) return false;
      if (id === null || id === undefined || id === 'off') {
        textTracksState = textTracksState.map((t) => ({ ...t, mode: 'disabled' }));
        emit('texttrackschanged');
        return true;
      }
      if (!findTrackById(textTracksState, id)) return false;
      textTracksState = textTracksState.map((t) => ({
        ...t,
        mode: String(t.id) === String(id) ? 'showing' : 'disabled',
      }));
      emit('texttrackschanged');
      return true;
    },
    setAudioTracks(tracks) {
      audioTracksState = tracks === null ? null : normalizeAudioTracks(tracks) ?? [];
      emit('audiotrackschange');
    },
    setTextTracks(tracks) {
      textTracksState = tracks === null ? null : normalizeTextTracks(tracks) ?? [];
      emit('texttrackschanged');
    },
    // --- Simulation controls for position/seek tests ---
    setPosition(seconds) {
      position = sanitizePosition(seconds) ?? 0;
    },
    setDuration(seconds) {
      duration = seconds;
    },
    setSeekableRanges(ranges) {
      seekableRanges = normalizeSeekableRanges(ranges);
    },
    simulateTimeUpdate() {
      emit('timeupdate');
    },
    simulateDurationChange() {
      emit('durationchange');
    },
    teardown() {
      if (disposed) return;
      source = null;
      subscribers.clear();
      disposed = true;
    },
    isDisposed: () => disposed,
    getSource: () => source,
    getPlayCalls: () => playCalls,
    getPauseCalls: () => pauseCalls,
    getListenerCount: () => subscribers.size,
    // --- Simulation controls (tests only) ---
    setPlayRejection(err) {
      playRejection = err;
    },
    simulateWaiting() {
      emit('waiting');
    },
    simulateStalled() {
      emit('stalled');
    },
    simulateEnded() {
      emit('ended');
    },
    simulateAbort() {
      emit('abort');
    },
    simulatePlaying() {
      emit('playing');
    },
    simulateError(mediaErrorLike) {
      emit('error', { error: mediaErrorLike ?? { code: null } });
    },
  };
}
