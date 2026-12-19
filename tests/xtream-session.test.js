import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStorageAdapter, createMemoryStorage } from '../src/platform/storage.js';
import { createCredentialStore } from '../src/data/credential-store.js';
import { createXtreamSession } from '../src/data/xtream-session.js';
import { createXtreamError } from '../src/data/xtream-client.js';

// Synthetic values only — never commit real credentials here.
const CREDS = { serverUrl: 'http://panel.example.com:8080', username: 'alice', password: 'synthetic-pw' };
const RESULT = {
  account: { username: 'alice', auth: true },
  categories: { live: [{ categoryId: '1', categoryName: 'News', parentId: null }], vod: [], series: [] },
  categoryErrors: {},
};

function makeSession(clientOverrides = {}) {
  const credentialStore = createCredentialStore(createStorageAdapter(createMemoryStorage()));
  const calls = { fetch: 0 };
  const client = {
    fetchAccountAndCategories: async () => {
      calls.fetch += 1;
      return RESULT;
    },
    ...clientOverrides,
  };
  return { session: createXtreamSession({ client, credentialStore }), credentialStore, calls };
}

test('connect with remember=true persists only after success', async () => {
  const { session, credentialStore } = makeSession();
  await session.connect(CREDS, { remember: true });
  assert.equal(session.isConnected(), true);
  assert.deepEqual(credentialStore.load(), CREDS);
  assert.equal(session.getState().account.username, 'alice');
});

test('connect with remember=false clears any previously stored entry', async () => {
  const { session, credentialStore } = makeSession();
  credentialStore.save(CREDS);
  await session.connect(CREDS, { remember: false });
  assert.equal(credentialStore.load(), null);
  assert.equal(session.isConnected(), true); // still connected this session
});

test('validation failure throws coded error with fieldErrors and never calls the client', async () => {
  const { session, calls } = makeSession();
  await assert.rejects(session.connect({ serverUrl: '', username: '', password: '' }), (err) => {
    assert.equal(err.code, 'VALIDATION');
    assert.ok(err.fieldErrors.serverUrl);
    assert.ok(err.fieldErrors.username);
    assert.ok(err.fieldErrors.password);
    return true;
  });
  assert.equal(calls.fetch, 0);
});

test('failed authentication does not persist credentials', async () => {
  const { session, credentialStore } = makeSession({
    fetchAccountAndCategories: async () => {
      throw createXtreamError('AUTH_FAILED', 'Login failed.');
    },
  });
  await assert.rejects(session.connect(CREDS, { remember: true }), (e) => e.code === 'AUTH_FAILED');
  assert.equal(credentialStore.load(), null);
  assert.equal(session.isConnected(), false);
});

test('restore with nothing stored does not call the client', async () => {
  const { session, calls } = makeSession();
  const r = await session.restore();
  assert.equal(r.restored, false);
  assert.equal(r.credentials, null);
  assert.equal(calls.fetch, 0);
});

test('restore reconnects from stored credentials', async () => {
  const { session, credentialStore } = makeSession();
  credentialStore.save(CREDS);
  const r = await session.restore();
  assert.equal(r.restored, true);
  assert.equal(session.isConnected(), true);
});

test('restore clears the store on AUTH_FAILED but keeps it on NETWORK', async () => {
  const authFail = makeSession({
    fetchAccountAndCategories: async () => {
      throw createXtreamError('AUTH_FAILED', 'Login failed.');
    },
  });
  authFail.credentialStore.save(CREDS);
  const r1 = await authFail.session.restore();
  assert.equal(r1.restored, false);
  assert.deepEqual(r1.credentials, CREDS); // returned for in-memory prefill only
  assert.equal(authFail.credentialStore.load(), null);

  const netFail = makeSession({
    fetchAccountAndCategories: async () => {
      throw createXtreamError('NETWORK', 'Could not reach the server.');
    },
  });
  netFail.credentialStore.save(CREDS);
  const r2 = await netFail.session.restore();
  assert.equal(r2.restored, false);
  assert.equal(r2.error.code, 'NETWORK');
  assert.deepEqual(netFail.credentialStore.load(), CREDS); // kept for next launch
});

test('refresh reuses in-memory credentials; logout clears everything', async () => {
  const { session, credentialStore, calls } = makeSession();
  await assert.rejects(session.refresh(), (e) => e.code === 'NOT_CONNECTED');
  await session.connect(CREDS, { remember: true });
  await session.refresh();
  assert.equal(calls.fetch, 2);
  session.logout();
  assert.equal(session.isConnected(), false);
  assert.equal(credentialStore.load(), null);
  await assert.rejects(session.refresh(), (e) => e.code === 'NOT_CONNECTED');
});
