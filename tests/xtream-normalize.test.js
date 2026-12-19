import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeAccountInfo,
  normalizeCategories,
  isAccountExpired,
} from '../src/data/xtream-normalize.js';

// Fixtures are minimal hand-built payloads used only to test the
// normalizers. The password value below is a synthetic test string,
// not a real credential, and the normalizer must strip it.

const payload = {
  user_info: {
    username: 'alice',
    password: 'synthetic-test-password',
    auth: 1,
    exp_date: '4102444800', // 2100-01-01
    created_at: '1700000000',
    is_trial: '0',
    active_cons: '1',
    max_connections: '2',
    message: '',
  },
  server_info: { url: 'http://panel.example.com', port: '8080', https_port: '443', server_api: 'x' },
};

test('account normalization maps fields and strips the password', () => {
  const account = normalizeAccountInfo(payload);
  assert.equal(account.username, 'alice');
  assert.equal(account.auth, true);
  assert.equal(account.expDateMs, 4102444800_000);
  assert.equal(account.activeCons, 1);
  assert.equal(account.maxConnections, 2);
  assert.equal(account.isTrial, false);
  assert.equal('password' in account, false);
  assert.equal(JSON.stringify(account).includes('synthetic-test-password'), false);
  assert.deepEqual(account.serverInfo, {
    url: 'http://panel.example.com',
    port: '8080',
    httpsPort: '443',
  });
});

test('auth flag and trial parsing handle string/number forms', () => {
  assert.equal(normalizeAccountInfo({ user_info: { auth: '1', is_trial: '1' } }).auth, true);
  assert.equal(normalizeAccountInfo({ user_info: { auth: '1', is_trial: '1' } }).isTrial, true);
  assert.equal(normalizeAccountInfo({ user_info: { auth: 0 } }).auth, false);
});

test('missing user_info yields null; garbage yields null/[] without throwing', () => {
  assert.equal(normalizeAccountInfo(null), null);
  assert.equal(normalizeAccountInfo({}), null);
  assert.equal(normalizeAccountInfo('nope'), null);
  assert.deepEqual(normalizeCategories(null), []);
  assert.deepEqual(normalizeCategories({}), []);
});

test('expiry uses exp_date only when present', () => {
  const future = normalizeAccountInfo(payload);
  assert.equal(isAccountExpired(future, 1700000000_000), false);
  const past = normalizeAccountInfo({ user_info: { auth: 1, exp_date: '1700000000' } });
  assert.equal(isAccountExpired(past, 1800000000_000), true);
  const noExpiry = normalizeAccountInfo({ user_info: { auth: 1 } });
  assert.equal(isAccountExpired(noExpiry, Number.MAX_SAFE_INTEGER), false);
});

test('categories normalize ids to strings, drop junk, dedupe', () => {
  const input = [
    { category_id: 7, category_name: 'News', parent_id: 0 },
    { category_id: '8', category_name: 'Sports', parent_id: '7' },
    { category_id: '7', category_name: 'News duplicate' },
    { category_id: '', category_name: 'No id' },
    { category_name: 'Missing id entirely' },
    null,
    'junk',
  ];
  const out = normalizeCategories(input);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], { categoryId: '7', categoryName: 'News', parentId: '0' });
  assert.deepEqual(out[1], { categoryId: '8', categoryName: 'Sports', parentId: '7' });
});
