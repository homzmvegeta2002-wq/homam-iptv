// Native media adapter (Phase 4) — sole owner of an HTMLMediaElement.
//
// Adapter contract (shared with FakeMediaAdapter):
//   onEvent(listener) -> unsubscribe   normalized events:
//     {type:'loadedmetadata'|'canplay'|'playing'|'pause'|'waiting'|
//      'stalled'|'ended'|'abort'} or {type:'error', error:{code}|null}
//   setSource(url)                     assign src + load()
//   play() -> Promise                  normalized rejection on failure
//   pause()
//   clearSource()                      pause + release src (no dispose)
//   teardown()                         listeners removed, source cleared
//   isDisposed(), getListenerCount()
//
// The element is *received* (or created via an injected factory), never
// reached for globally: tests inject a fake element, the future player
// view will inject/create a real <video>. Resolved URLs passed to
// setSource are secret (Xtream credentials may be embedded): they are
// assigned to the element only, never logged, stored, or emitted.

import { createPlaybackError, normalizeMediaError, PlaybackErrorCode } from './playback-errors.js';
import {
  clampSeekTarget,
  normalizeSeekableRanges,
  sanitizeDuration,
  sanitizePosition,
} from './playback-seek.js';
import { normalizeAudioTracks, normalizeTextTracks, findTrackById } from './playback-tracks.js';

const DOM_EVENTS = [
  'loadedmetadata', 'canplay', 'playing', 'pause', 'waiting', 'stalled',
  'ended', 'error', 'abort', 'timeupdate', 'seeking', 'seeked', 'durationchange',
];

export function createNativeMediaAdapter({ element = null, createElement = null } = {}) {
  let el = element;
  if (!el) {
    const factory = createElement ?? (typeof document !== 'undefined' ? () => document.createElement('video') : null);
    if (!factory) {
      throw createPlaybackError(PlaybackErrorCode.VALIDATION);
    }
    el = factory();
  }
  try {
    el.playsInline = true;
  } catch {
    /* optional */
  }
  try {
    el.preload = 'auto';
  } catch {
    /* optional */
  }

  const subscribers = new Set();
  let disposed = false;
  let attached = false;

  function emit(type, payload = {}) {
    if (disposed) return;
    for (const fn of [...subscribers]) fn({ type, ...payload });
  }

  const handlers = {};
  for (const type of DOM_EVENTS) {
    handlers[type] = (event) => {
      if (type === 'loadedmetadata' || type === 'canplay') attachTrackListeners();
      if (type === 'error') {
        emit('error', { error: { code: typeof el.error?.code === 'number' ? el.error.code : null } });
      } else {
        emit(type === 'pause' ? 'pause' : type, {});
      }
      void event;
    };
  }

  // TrackList change listeners (audioTracks/textTracks are separate
  // event targets in browsers; they may only appear after metadata).
  let attachedAudioList = null;
  let attachedTextList = null;
  const onAudioTracksChange = () => emit('audiotrackschange');
  const onTextTracksChange = () => emit('texttrackschanged');

  function attachTrackListeners() {
    try {
      const audio = el.audioTracks;
      if (audio && audio !== attachedAudioList && typeof audio.addEventListener === 'function') {
        attachedAudioList?.removeEventListener?.('change', onAudioTracksChange);
        audio.addEventListener('change', onAudioTracksChange);
        attachedAudioList = audio;
      }
    } catch {
      /* track APIs are best-effort */
    }
    try {
      const text = el.textTracks;
      if (text && text !== attachedTextList && typeof text.addEventListener === 'function') {
        attachedTextList?.removeEventListener?.('change', onTextTracksChange);
        text.addEventListener('change', onTextTracksChange);
        attachedTextList = text;
      }
    } catch {
      /* ignore */
    }
  }

  function detachTrackListeners() {
    try {
      attachedAudioList?.removeEventListener?.('change', onAudioTracksChange);
    } catch {
      /* ignore */
    }
    try {
      attachedTextList?.removeEventListener?.('change', onTextTracksChange);
    } catch {
      /* ignore */
    }
    attachedAudioList = null;
    attachedTextList = null;
  }

  function readTrackList(list) {
    if (!list || typeof list.length !== 'number') return null;
    const raw = [];
    for (let i = 0; i < list.length; i += 1) {
      raw.push(typeof list.item === 'function' ? list.item(i) : list[i]);
    }
    return raw;
  }

  function attach() {
    if (attached || disposed) return;
    for (const type of DOM_EVENTS) el.addEventListener?.(type, handlers[type]);
    attached = true;
    attachTrackListeners();
  }

  function detach() {
    detachTrackListeners();
    if (!attached) return;
    for (const type of DOM_EVENTS) el.removeEventListener?.(type, handlers[type]);
    attached = false;
  }

  attach();

  return {
    onEvent(listener) {
      if (disposed) return () => {};
      subscribers.add(listener);
      return () => subscribers.delete(listener);
    },
    setSource(url) {
      if (disposed) throw createPlaybackError(PlaybackErrorCode.DISPOSED);
      el.src = url;
      try {
        el.load?.();
      } catch {
        /* load() is best-effort; error events surface failures */
      }
    },
    async play() {
      if (disposed) throw createPlaybackError(PlaybackErrorCode.DISPOSED);
      if (typeof el.play !== 'function') throw createPlaybackError(PlaybackErrorCode.UNKNOWN);
      try {
        await el.play();
      } catch (err) {
        throw normalizeMediaError(err);
      }
    },
    pause() {
      try {
        el.pause?.();
      } catch {
        /* ignore */
      }
    },
    // --- Phase 8: position / duration / seek (capability-gated) ---
    getPosition() {
      try {
        return sanitizePosition(el.currentTime);
      } catch {
        return null;
      }
    },
    getDuration() {
      try {
        return sanitizeDuration(el.duration);
      } catch {
        return null;
      }
    },
    getSeekableRanges() {
      try {
        const seekable = el.seekable;
        if (!seekable || typeof seekable.length !== 'number') return [];
        const raw = [];
        for (let i = 0; i < seekable.length; i += 1) {
          raw.push({ start: seekable.start(i), end: seekable.end(i) });
        }
        return normalizeSeekableRanges(raw);
      } catch {
        return [];
      }
    },
    isSeekable() {
      return this.getSeekableRanges().length > 0;
    },
    seekTo(seconds) {
      if (disposed) return false;
      const target = clampSeekTarget(this.getSeekableRanges(), seconds);
      if (target === null) return false;
      try {
        el.currentTime = target;
        return true;
      } catch {
        return false;
      }
    },
    seekBy(deltaSeconds) {
      if (typeof deltaSeconds !== 'number' || !Number.isFinite(deltaSeconds)) return false;
      const position = this.getPosition();
      if (position === null) return false;
      return this.seekTo(position + deltaSeconds);
    },
    clearSource() {
      try {
        el.pause?.();
      } catch {
        /* ignore */
      }
      try {
        el.removeAttribute?.('src');
      } catch {
        /* ignore */
      }
      try {
        el.src = '';
      } catch {
        /* ignore */
      }
      try {
        el.load?.();
      } catch {
        /* ignore */
      }
    },
    // --- Phase 10B: audio/subtitle capability (null = API absent) ---
    getAudioTracks() {
      try {
        if (!('audioTracks' in el)) return null;
        return normalizeAudioTracks(readTrackList(el.audioTracks));
      } catch {
        return null;
      }
    },
    getTextTracks() {
      try {
        if (!('textTracks' in el)) return null;
        return normalizeTextTracks(readTrackList(el.textTracks));
      } catch {
        return null;
      }
    },
    selectAudioTrack(id) {
      if (disposed || id === null || id === undefined) return false;
      try {
        const tracks = this.getAudioTracks();
        if (!tracks || !findTrackById(tracks, id)) return false;
        const list = el.audioTracks;
        for (let i = 0; i < list.length; i += 1) {
          const track = typeof list.item === 'function' ? list.item(i) : list[i];
          if (track) track.enabled = String(track.id ?? i) === String(id);
        }
        return true;
      } catch {
        return false;
      }
    },
    selectTextTrack(id) {
      if (disposed) return false;
      try {
        if (!('textTracks' in el)) return false;
        const list = el.textTracks;
        if (id === null || id === undefined || id === 'off') {
          for (let i = 0; i < list.length; i += 1) {
            const track = typeof list.item === 'function' ? list.item(i) : list[i];
            if (track) track.mode = 'disabled';
          }
          return true;
        }
        const tracks = normalizeTextTracks(readTrackList(list));
        if (!tracks || !findTrackById(tracks, id)) return false;
        for (let i = 0; i < list.length; i += 1) {
          const track = typeof list.item === 'function' ? list.item(i) : list[i];
          if (!track) continue;
          track.mode = String(track.id ?? i) === String(id) ? 'showing' : 'disabled';
        }
        return true;
      } catch {
        return false;
      }
    },
    teardown() {
      if (disposed) return;
      try {
        el.pause?.();
      } catch {
        /* ignore */
      }
      try {
        el.removeAttribute?.('src');
      } catch {
        /* ignore */
      }
      try {
        el.src = '';
      } catch {
        /* ignore */
      }
      try {
        el.load?.();
      } catch {
        /* ignore */
      }
      detach();
      subscribers.clear();
      disposed = true;
    },
    isDisposed: () => disposed,
    getElement: () => el,
    /** DOM listeners currently attached (DOM_EVENTS count) + subscribers. */
    getListenerCount: () => (attached ? DOM_EVENTS.length : 0) + subscribers.size,
  };
}
