import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAuthRecoveryError } from '../src/ui/views/series-detail-view.js';
import { createStorageAdapter, createMemoryStorage } from '../src/platform/storage.js';
import { createCredentialStore } from '../src/data/credential-store.js';
import { createXtreamSession } from '../src/data/xtream-session.js';
import { createXtreamError } from '../src/data/xtream-client.js';

// Phase 3.4 (R-02) regression tests.
//
// Scope honesty: the Series Detail *button visibility/focus* wiring is
// DOM behaviour and cannot be exercised by this zero-dependency Node
// suite — that part is manual verification (docs/PHASE31.md plan).
// What IS tested here with the real functions:
//   - isAuthRecoveryError(), the exact classifier the view's load()
//     catch uses to choose Sign In Again vs Retry;
//   - the session/repository behaviour underneath it (retry after a
//     transient failure succeeds; auth failure resets the session and
//     the next attempt is NOT_CONNECTED; a request completing after
//     logout settles safely without resurrecting state).

const CREDS = { serverUrl: 'http://panel.example.com:8080', username: 'alice', password: 'synthetic-pw' };
const errWith = (code) => Object.assign(new Error(code), { code });

function makeSession(clientOverrides = {}) {
  const credentialStore = createCredentialStore(createStorageAdapter(createMemoryStorage()));
  const client = {
    fetchAccountAndCategories: async () => ({
      account: { username: 'alice', auth: true },
      categories: { live: [], vod: [], series: [] },
      categoryErrors: {},
    }),
    getLiveStreams: async () => [],
    getVodStreams: async () => [],
    getSeriesList: async () => [],
    getSeriesInfo: async () => ({ info: { seriesId: '7', title: 'Series Seven' }, seasons: [] }),
    ...clientOverrides,
  };
  return { session: createXtreamSession({ client, credentialStore }), credentialStore };
}

test('AUTH_FAILED classifies as Sign-In-Again (scenario 1)', () => {
  assert.equal(isAuthRecoveryError(errWith('AUTH_FAILED')), true);
});

test('ACCOUNT_EXPIRED classifies as Sign-In-Again (scenario 2)', () => {
  assert.equal(isAuthRecoveryError(errWith('ACCOUNT_EXPIRED')), true);
});

test('NOT_CONNECTED classifies as Sign-In-Again — the R-02 fix (scenario 3)', () => {
  assert.equal(isAuthRecoveryError(errWith('NOT_CONNECTED')), true);
});

test('NETWORK and TIMEOUT keep Retry (scenarios 4-5)', () => {
  assert.equal(isAuthRecoveryError(errWith('NETWORK')), false);
  assert.equal(isAuthRecoveryError(errWith('TIMEOUT')), false);
});

test('other/unknown errors do not classify as auth recovery', () => {
  assert.equal(isAuthRecoveryError(errWith('HTTP_ERROR')), false);
  assert.equal(isAuthRecoveryError(errWith('INVALID_RESPONSE')), false);
  assert.equal(isAuthRecoveryError(errWith('VALIDATION')), false);
  assert.equal(isAuthRecoveryError(new Error('boom')), false);
  assert.equal(isAuthRecoveryError(null), false);
  assert.equal(isAuthRecoveryError(undefined), false);
  assert.equal(isAuthRecoveryError({}), false);
});

test('retry after a temporary network failure can succeed (scenario 6)', async () => {
  let attempts = 0;
  const { session, credentialStore } = makeSession({
    getSeriesInfo: async () => {
      attempts += 1;
      if (attempts === 1) throw createXtreamError('NETWORK', 'Could not reach the server.');
      return { info: { seriesId: '7', title: 'Series Seven' }, seasons: [] };
    },
  });
  await session.connect(CREDS, { remember: true });

  await assert.rejects(session.loadSeriesDetail('7'), (e) => e.code === 'NETWORK');
  // Transient failure: session and stored credentials survive.
  assert.equal(session.isConnected(), true);
  assert.notEqual(credentialStore.load(), null);

  const detail = await session.loadSeriesDetail('7', { force: true });
  assert.equal(detail.info.title, 'Series Seven');
});

test('auth failure then NOT_CONNECTED: classification is stable, no retry loop (scenario 7)', async () => {
  const { session, credentialStore } = makeSession({
    getSeriesInfo: async () => {
      throw createXtreamError('AUTH_FAILED', 'Login failed.');
    },
  });
  await session.connect(CREDS, { remember: true });

  const first = await session.loadSeriesDetail('7').catch((e) => e);
  assert.equal(first.code, 'AUTH_FAILED');
  assert.equal(isAuthRecoveryError(first), true);
  // Session was reset by the auth policy:
  assert.equal(session.isConnected(), false);
  assert.equal(credentialStore.load(), null);

  // A second attempt (what a Retry button would do) now fails fast with
  // NOT_CONNECTED — which the classifier also routes to Sign In Again,
  // so the user can never bounce between Retry and error states.
  const second = await session.loadSeriesDetail('7').catch((e) => e);
  assert.equal(second.code, 'NOT_CONNECTED');
  assert.equal(isAuthRecoveryError(second), true);
});

test('completion after logout settles safely and cannot resurrect session state (scenario 8)', async () => {
  let resolveDetail;
  const gate = new Promise((res) => {
    resolveDetail = res;
  });
  const { session } = makeSession({
    getSeriesInfo: () => gate,
  });
  await session.connect(CREDS, { remember: false });

  const pending = session.loadSeriesDetail('7');
  session.logout();
  resolveDetail({ info: { seriesId: '7', title: 'Late Detail' }, seasons: [] });

  // Repository generation guard: the pre-logout load settles as the
  // cleared state (null detail), resolves without throwing, and the
  // session stays logged out.
  assert.equal(await pending, null);
  assert.equal(session.isConnected(), false);
  assert.equal(session.getRepository().getSeriesDetailState('7').status, 'idle');
});
