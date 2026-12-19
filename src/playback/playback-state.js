// Playback state machine (Phase 4 engine foundation).
//
// Explicit, validated transitions only: `transition()` to an invalid
// target is rejected (returns false, state unchanged, no emission) so
// stale adapter events arriving after stop/teardown cannot resurrect
// a finished session. Pure and DOM-free — unit-tested directly.

export const PlaybackState = Object.freeze({
  IDLE: 'IDLE',
  LOADING: 'LOADING',
  READY: 'READY',
  PLAYING: 'PLAYING',
  PAUSED: 'PAUSED',
  BUFFERING: 'BUFFERING',
  ENDED: 'ENDED',
  ERROR: 'ERROR',
  STOPPED: 'STOPPED',
});

// Allowed transitions. STOP/ERROR are reachable from almost anywhere;
// RECOVERY paths (ERROR→LOADING, ENDED→LOADING) allow replaying a new
// source without recreating the controller.
export const PLAYBACK_TRANSITIONS = Object.freeze({
  [PlaybackState.IDLE]: Object.freeze([PlaybackState.LOADING, PlaybackState.ERROR, PlaybackState.STOPPED]),
  [PlaybackState.LOADING]: Object.freeze([
    PlaybackState.READY, PlaybackState.PLAYING, PlaybackState.BUFFERING,
    PlaybackState.ERROR, PlaybackState.STOPPED,
  ]),
  [PlaybackState.READY]: Object.freeze([
    PlaybackState.PLAYING, PlaybackState.BUFFERING, PlaybackState.LOADING,
    PlaybackState.ERROR, PlaybackState.STOPPED,
  ]),
  [PlaybackState.PLAYING]: Object.freeze([
    PlaybackState.PAUSED, PlaybackState.BUFFERING, PlaybackState.ENDED,
    PlaybackState.ERROR, PlaybackState.STOPPED,
  ]),
  [PlaybackState.PAUSED]: Object.freeze([
    PlaybackState.PLAYING, PlaybackState.BUFFERING, PlaybackState.LOADING,
    PlaybackState.ERROR, PlaybackState.STOPPED,
  ]),
  [PlaybackState.BUFFERING]: Object.freeze([
    PlaybackState.PLAYING, PlaybackState.PAUSED, PlaybackState.READY,
    PlaybackState.ERROR, PlaybackState.STOPPED,
  ]),
  [PlaybackState.ENDED]: Object.freeze([PlaybackState.LOADING, PlaybackState.STOPPED, PlaybackState.IDLE, PlaybackState.ERROR]),
  [PlaybackState.ERROR]: Object.freeze([PlaybackState.LOADING, PlaybackState.STOPPED, PlaybackState.IDLE]),
  [PlaybackState.STOPPED]: Object.freeze([PlaybackState.LOADING, PlaybackState.IDLE, PlaybackState.ERROR]),
});

export function canTransition(from, to) {
  if (!Object.hasOwn(PLAYBACK_TRANSITIONS, from)) return false;
  return PLAYBACK_TRANSITIONS[from].includes(to);
}

export function createPlaybackStateMachine({ initialState = PlaybackState.IDLE } = {}) {
  let state = Object.hasOwn(PlaybackState, initialState) && Object.values(PlaybackState).includes(initialState)
    ? initialState
    : PlaybackState.IDLE;
  const listeners = new Set();

  return {
    getState: () => state,
    canTransitionTo: (to) => canTransition(state, to),
    /** @returns {boolean} true when the transition was applied */
    transition(to) {
      if (to === state) return false;
      if (!canTransition(state, to)) return false;
      const from = state;
      state = to;
      for (const listener of [...listeners]) listener({ from, to, state });
      return true;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    listenerCount: () => listeners.size,
  };
}
