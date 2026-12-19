// Login session orchestration (Phase 2): validation → authenticate →
// categories → (optionally) remember → in-memory session for views.
//
// This module owns *when* credentials are persisted:
//   connect(creds, {remember:true})  → saved on success only
//   connect(creds, {remember:false}) → any previously stored entry is
//                                      cleared (a manual login with
//                                      remember-off must not leave an
//                                      older user's credentials behind)
//   restore()                        → reconnects from the store;
//                                      auth/expired failures clear the
//                                      store (credentials are wrong),
//                                      network failures keep it (the
//                                      entry may be fine tomorrow)
//   logout()                         → store cleared, session reset
// Credentials live in memory (`state.credentials`) only while
// connected, so Dashboard "Refresh" needs no re-entry. They are never
// exposed on window, logged, or returned inside account objects.
//
// Phase 3: the session also owns the content repository (listings +
// series details). Content is loaded lazily per section through
// loadContent()/loadSeriesDetail(); connect(), refresh() and logout()
// invalidate the repository so one account's catalog can never leak
// into another's screens. Auth-coded content failures reset the
// session and clear stored credentials (same policy as restore()).

import { validateLoginInput } from './xtream-validate.js';
import { createContentRepository } from './content-repository.js';

function validationError(fieldErrors) {
  const err = new Error('Check the highlighted fields and try again.');
  err.name = 'XtreamError';
  err.code = 'VALIDATION';
  err.fieldErrors = fieldErrors;
  return err;
}

const CLEAR_STORE_CODES = new Set(['AUTH_FAILED', 'ACCOUNT_EXPIRED']);

export function createXtreamSession({ client, credentialStore, contentRepository }) {
  const repository = contentRepository ?? createContentRepository(client);
  let state = freshState();
  const invalidationListeners = new Set();

  // Phase 5: playback (and future subscribers) register here so a
  // logout or auth-coded reset stops active media immediately.
  // Listeners receive no payload (no credentials, no state copies).
  function notifyInvalidated() {
    for (const fn of [...invalidationListeners]) {
      try {
        fn();
      } catch {
        /* a failing listener must not break logout/reset */
      }
    }
  }

  function freshState() {
    return {
      connected: false,
      account: null,
      categories: { live: [], vod: [], series: [] },
      categoryErrors: {},
      credentials: null,
    };
  }

  function applyResult(credentials, result) {
    state = {
      connected: true,
      account: result.account,
      categories: result.categories,
      categoryErrors: result.categoryErrors ?? {},
      credentials,
    };
    return state;
  }

  async function connect(rawCredentials, { remember = false } = {}) {
    const validation = validateLoginInput(rawCredentials);
    if (!validation.ok) throw validationError(validation.errors);
    const credentials = validation.value;
    const result = await client.fetchAccountAndCategories(credentials);
    // New sign-in (possibly a different account/server): no previous
    // account's cached listings may survive into this session.
    repository.clearAll();
    if (remember) credentialStore.save(credentials);
    else credentialStore.clear();
    return applyResult(credentials, result);
  }

  async function restore() {
    const stored = credentialStore.load();
    if (!stored) return { restored: false, credentials: null, error: null };
    try {
      const connected = await connect(stored, { remember: true });
      return { restored: true, credentials: stored, error: null, state: connected };
    } catch (err) {
      state = freshState();
      if (CLEAR_STORE_CODES.has(err.code)) credentialStore.clear();
      return { restored: false, credentials: stored, error: err };
    }
  }

  async function refresh() {
    if (!state.connected || !state.credentials) {
      const err = new Error('You are not signed in.');
      err.code = 'NOT_CONNECTED';
      throw err;
    }
    let result;
    try {
      result = await client.fetchAccountAndCategories(state.credentials);
    } catch (err) {
      // Same policy as content loading: confirmed auth failures reset
      // the session (never leave state.connected true on dead creds);
      // network failures keep the session and stored credentials.
      handlePossibleAuthFailure(err);
      throw err;
    }
    // Account data changed underneath us: force listings to refetch.
    repository.clearAll();
    return applyResult(state.credentials, result);
  }

  /**
   * Refetch one type's categories (Phase 3.1 M4). On success replaces
   * only that type's list. On non-auth failure the previous list is
   * preserved and the failure recorded in categoryErrors; auth-coded
   * failures reset the session like everywhere else.
   */
  async function refreshCategories(type) {
    const credentials = requireCredentials();
    if (!['live', 'vod', 'series'].includes(type)) {
      const err = new Error(`Unknown category type: ${String(type)}`);
      err.code = 'VALIDATION';
      throw err;
    }
    try {
      const categories = await client.getCategories(credentials, type);
      const categoryErrors = { ...state.categoryErrors };
      delete categoryErrors[type];
      state = {
        ...state,
        categories: { ...state.categories, [type]: categories },
        categoryErrors,
      };
      return categories;
    } catch (err) {
      handlePossibleAuthFailure(err);
      if (!CLEAR_STORE_CODES.has(err?.code)) {
        state = {
          ...state,
          categoryErrors: {
            ...state.categoryErrors,
            [type]: {
              code: err?.code ?? 'UNKNOWN',
              message: err?.message ?? 'Could not refresh categories.',
            },
          },
        };
      }
      throw err;
    }
  }

  function requireCredentials() {
    if (!state.connected || !state.credentials) {
      const err = new Error('You are not signed in.');
      err.code = 'NOT_CONNECTED';
      throw err;
    }
    return state.credentials;
  }

  function handlePossibleAuthFailure(err) {
    if (CLEAR_STORE_CODES.has(err?.code)) {
      credentialStore.clear();
      repository.clearAll();
      state = freshState();
      notifyInvalidated();
    }
  }

  /** Load (or return cached) listing for 'live' | 'vod' | 'series'. */
  async function loadContent(type, { force = false } = {}) {
    const credentials = requireCredentials();
    try {
      return await repository.ensure(type, credentials, { force });
    } catch (err) {
      handlePossibleAuthFailure(err);
      throw err;
    }
  }

  /** Load (or return cached) series detail for browsing. */
  async function loadSeriesDetail(seriesId, { force = false } = {}) {
    const credentials = requireCredentials();
    try {
      return await repository.ensureSeriesDetail(seriesId, credentials, { force });
    } catch (err) {
      handlePossibleAuthFailure(err);
      throw err;
    }
  }

  function logout() {
    credentialStore.clear();
    repository.clearAll();
    state = freshState();
    notifyInvalidated();
  }

  return {
    connect,
    restore,
    refresh,
    refreshCategories,
    logout,
    loadContent,
    loadSeriesDetail,
    getRepository: () => repository,
    /** Subscribe to logout/auth-reset invalidation. Returns unsubscribe. */
    onSessionInvalidated(fn) {
      invalidationListeners.add(fn);
      return () => invalidationListeners.delete(fn);
    },
    getContentState: (type) => repository.getState(type),
    getState: () => ({ ...state, categories: { ...state.categories } }),
    isConnected: () => state.connected,
  };
}
