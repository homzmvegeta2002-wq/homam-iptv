import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStorageAdapter, createMemoryStorage } from '../src/platform/storage.js';
import {
  createCredentialStore,
  CREDENTIAL_STORAGE_KEY,
} from '../src/data/credential-store.js';

// Synthetic values only — never commit real credentials here.
const CREDS = { serverUrl: 'http://panel.example.com:8080', username: 'alice', password: 'synthetic-pw' };

function memoryStore() {
  return createCredentialStore(createStorageAdapter(createMemoryStorage()));
}

test('save/load round-trip under the namespaced key', () => {
  const adapter = createStorageAdapter(createMemoryStorage());
  const store = createCredentialStore(adapter);
  assert.equal(store.load(), null);
  assert.equal(store.save(CREDS), true);
  assert.deepEqual(store.load(), CREDS);
  assert.equal(store.has(), true);
  const raw = JSON.parse(adapter.getItem(CREDENTIAL_STORAGE_KEY));
  assert.equal(raw.v, 1);
  assert.equal(typeof raw.savedAt, 'number');
});

test('save rejects invalid input and writes nothing', () => {
  const store = memoryStore();
  assert.equal(store.save({ serverUrl: '', username: '', password: '' }), false);
  assert.equal(store.load(), null);
});

test('save normalizes the server URL', () => {
  const store = memoryStore();
  store.save({ serverUrl: 'panel.example.com:8080/', username: 'alice', password: 'x' });
  assert.equal(store.load().serverUrl, 'http://panel.example.com:8080');
});

test('corrupt stored data loads as null and is removed', () => {
  const adapter = createStorageAdapter(createMemoryStorage());
  const store = createCredentialStore(adapter);
  adapter.setItem(CREDENTIAL_STORAGE_KEY, '{not json');
  assert.equal(store.load(), null);
  assert.equal(adapter.getItem(CREDENTIAL_STORAGE_KEY), null);

  adapter.setItem(CREDENTIAL_STORAGE_KEY, JSON.stringify({ nope: true }));
  assert.equal(store.load(), null);
});

test('load rejects empty/malformed stored values and clears them (L6)', () => {
  const adapter = createStorageAdapter(createMemoryStorage());
  const store = createCredentialStore(adapter);

  const cases = [
    { v: 1, serverUrl: '', username: 'alice', password: 'x' },
    { v: 1, serverUrl: 'http://panel.example.com', username: '', password: 'x' },
    { v: 1, serverUrl: 'http://panel.example.com', username: 'alice', password: '' },
    { v: 1, serverUrl: 'ftp://panel.example.com', username: 'alice', password: 'x' },
    { v: 1, serverUrl: 'http://panel.example.com', username: 'a b', password: 'x' },
  ];
  for (const c of cases) {
    adapter.setItem(CREDENTIAL_STORAGE_KEY, JSON.stringify(c));
    assert.equal(store.load(), null);
    assert.equal(adapter.getItem(CREDENTIAL_STORAGE_KEY), null); // cleared
  }
});

test('load returns the normalized value for a valid stored entry (L6)', () => {
  const adapter = createStorageAdapter(createMemoryStorage());
  const store = createCredentialStore(adapter);
  adapter.setItem(
    CREDENTIAL_STORAGE_KEY,
    JSON.stringify({ v: 1, serverUrl: 'panel.example.com:8080/', username: ' alice ', password: ' keep spaces ', savedAt: 1 }),
  );
  assert.deepEqual(store.load(), {
    serverUrl: 'http://panel.example.com:8080',
    username: 'alice',
    password: ' keep spaces ',
  });
});

test('clear removes the entry', () => {
  const store = memoryStore();
  store.save(CREDS);
  assert.equal(store.clear(), true);
  assert.equal(store.load(), null);
  assert.equal(store.has(), false);
});

test('throwing backend degrades to false/null instead of throwing', () => {
  const throwing = {
    getItem() { throw new Error('denied'); },
    setItem() { throw new Error('denied'); },
    removeItem() { throw new Error('denied'); },
  };
  const adapter = createStorageAdapter(throwing);
  assert.equal(adapter.getItem('k'), null);
  assert.equal(adapter.setItem('k', 'v'), false);
  assert.equal(adapter.removeItem('k'), false);
  const store = createCredentialStore(adapter);
  assert.equal(store.save(CREDS), false);
  assert.equal(store.load(), null);
});
