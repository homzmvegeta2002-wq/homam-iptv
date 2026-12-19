// Pure Live TV zapping helpers (Phase 13).
//
// Channel identity is the stable stream id (string). The zap state
// keeps the channel list (from the cached Live repository), the
// current index, and ONE previous-channel id in memory. Rapid Up/Down
// presses only advance the index synchronously; the actual switch is
// driven by the caller one at a time, and the playback controller's
// generation guard makes any older switch stale (already tested at
// controller level). No EPG or programme data is stored here.

export function createZapState(channels = [], currentStreamId = null) {
  const ids = (Array.isArray(channels) ? channels : [])
    .map((channel) => (channel?.streamId === null || channel?.streamId === undefined ? null : String(channel.streamId)))
    .filter((id) => id !== null);
  const currentIndex = currentStreamId === null ? -1 : ids.indexOf(String(currentStreamId));
  return {
    ids,
    currentIndex,
    previousStreamId: null,
  };
}

function validIndex(state, index) {
  return Number.isInteger(index) && index >= 0 && index < state.ids.length;
}

function moveTo(state, targetIndex) {
  if (!validIndex(state, targetIndex)) return { state, changed: false };
  if (targetIndex === state.currentIndex) return { state, changed: false };
  const previousStreamId = state.currentIndex >= 0 ? state.ids[state.currentIndex] : null;
  return {
    state: { ...state, currentIndex: targetIndex, previousStreamId },
    changed: true,
  };
}

/** Move by delta with wrap-around (Channel Up/Down). */
export function zapStep(state, delta) {
  if (!state || state.ids.length === 0 || !Number.isFinite(delta) || delta === 0) {
    return { state, changed: false };
  }
  const base = state.currentIndex >= 0 ? state.currentIndex : 0;
  const size = state.ids.length;
  const target = (((base + Math.trunc(delta)) % size) + size) % size;
  if (state.currentIndex < 0) {
    // Nothing playing yet: enter the list at the requested position.
    return { state: { ...state, currentIndex: target, previousStreamId: null }, changed: true };
  }
  return moveTo(state, target);
}

/** Jump back to the previous channel (no-op when absent/invalid/one channel). */
export function zapPrevious(state) {
  if (!state || state.ids.length < 2 || state.previousStreamId === null) {
    return { state, changed: false };
  }
  const target = state.ids.indexOf(String(state.previousStreamId));
  if (target < 0 || target === state.currentIndex) return { state, changed: false };
  const previousStreamId = state.currentIndex >= 0 ? state.ids[state.currentIndex] : null;
  return {
    state: { ...state, currentIndex: target, previousStreamId },
    changed: true,
  };
}

/** Direct selection by stream id (mini guide). */
export function zapSelect(state, streamId) {
  if (!state || streamId === null || streamId === undefined) return { state, changed: false };
  const target = state.ids.indexOf(String(streamId));
  return moveTo(state, target);
}

export function zapCurrentId(state) {
  return state && validIndex(state, state.currentIndex) ? state.ids[state.currentIndex] : null;
}
