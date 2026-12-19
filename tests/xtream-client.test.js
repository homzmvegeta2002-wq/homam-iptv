import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createXtreamClient } from '../src/data/xtream-client.js';

// Mock-fetch tests. The credential strings below are synthetic test
// values chosen to prove URL-encoding and leak-freedom; they are not
// real credentials and must never be replaced with real ones.

const CREDS = {
  serverUrl: 'http://panel.example.com:8080',
  username: 'alice@example.com',
  password: 'p@ss&w0rd=308',
};

const authPayload = {
  user_info: {
    username: 'alice@example.com',
    password: 'p@ss&w0rd=308',
    auth: 1,
    exp_date: '4102444800',
    is_trial: '0',
    active_cons: '0',
    max_connections: '1',
  },
  server_info: { url: 'http://panel.example.com', port: '8080', https_port: '443' },
};

function jsonResponse(payload, { ok = true, status = 200 } = {}) {
  return { ok, status, json: async () => payload };
}

function assertNoLeak(err) {
  const haystack = `${err.message} ${err.code} ${JSON.stringify(err)}`;
  assert.equal(haystack.includes(CREDS.password), false, 'error must not contain the password');
  assert.equal(haystack.includes('player_api.php'), false, 'error must not contain the request URL');
}

test('authenticate hits player_api.php with encoded credentials and no action', async () => {
  let seenUrl = null;
  const client = createXtreamClient({
    fetchFn: async (url) => {
      seenUrl = url;
      return jsonResponse(authPayload);
    },
  });
  const account = await client.authenticate(CREDS);
  const url = new URL(seenUrl);
  assert.equal(`${url.origin}${url.pathname}`, 'http://panel.example.com:8080/player_api.php');
  assert.equal(url.searchParams.get('username'), CREDS.username);
  assert.equal(url.searchParams.get('password'), CREDS.password);
  assert.equal(url.searchParams.get('action'), null);
  assert.equal(account.auth, true);
  assert.equal(JSON.stringify(account).includes(CREDS.password), false);
});

test('category actions are get_live_categories / get_vod_categories / get_series_categories', async () => {
  const actions = [];
  const client = createXtreamClient({
    fetchFn: async (url) => {
      actions.push(new URL(url).searchParams.get('action'));
      return jsonResponse([]);
    },
  });
  await client.getCategories(CREDS, 'live');
  await client.getCategories(CREDS, 'vod');
  await client.getCategories(CREDS, 'series');
  assert.deepEqual(actions, ['get_live_categories', 'get_vod_categories', 'get_series_categories']);
  await assert.rejects(client.getCategories(CREDS, 'radio'), (e) => e.code === 'VALIDATION');
});

test('auth=0 -> AUTH_FAILED, no leak', async () => {
  const client = createXtreamClient({
    fetchFn: async () => jsonResponse({ user_info: { auth: 0 } }),
  });
  await assert.rejects(client.authenticate(CREDS), (err) => {
    assert.equal(err.code, 'AUTH_FAILED');
    assertNoLeak(err);
    return true;
  });
});

test('expired account -> ACCOUNT_EXPIRED with the expiry date', async () => {
  const client = createXtreamClient({
    fetchFn: async () =>
      jsonResponse({ user_info: { auth: 1, exp_date: '1700000000' } }),
  });
  await assert.rejects(client.authenticate(CREDS), (err) => {
    assert.equal(err.code, 'ACCOUNT_EXPIRED');
    assert.match(err.message, /2023-11-14/);
    assertNoLeak(err);
    return true;
  });
});

test('HTTP error, network failure, and bad JSON map to coded errors without leaking', async () => {
  const httpClient = createXtreamClient({
    fetchFn: async () => jsonResponse({}, { ok: false, status: 503 }),
  });
  await assert.rejects(httpClient.authenticate(CREDS), (err) => {
    assert.equal(err.code, 'HTTP_ERROR');
    assert.match(err.message, /503/);
    assertNoLeak(err);
    return true;
  });

  const netClient = createXtreamClient({
    fetchFn: async () => {
      throw new TypeError('Failed to fetch');
    },
  });
  await assert.rejects(netClient.authenticate(CREDS), (err) => {
    assert.equal(err.code, 'NETWORK');
    assertNoLeak(err);
    return true;
  });

  const badJsonClient = createXtreamClient({
    fetchFn: async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('Unexpected token');
      },
    }),
  });
  await assert.rejects(badJsonClient.authenticate(CREDS), (err) => err.code === 'INVALID_RESPONSE');

  const noUserInfo = createXtreamClient({ fetchFn: async () => jsonResponse({ hello: 'world' }) });
  await assert.rejects(noUserInfo.authenticate(CREDS), (err) => err.code === 'INVALID_RESPONSE');
});

test('timeout aborts and reports TIMEOUT', async () => {
  const client = createXtreamClient({
    timeoutMs: 20,
    fetchFn: (url, init) =>
      new Promise((_, reject) => {
        init.signal.addEventListener('abort', () => {
          const e = new Error('The operation was aborted');
          e.name = 'AbortError';
          reject(e);
        });
      }),
  });
  await assert.rejects(client.authenticate(CREDS), (err) => {
    assert.equal(err.code, 'TIMEOUT');
    assertNoLeak(err);
    return true;
  });
});

test('timeout covers a stalled response body (headers resolve, json() never settles)', async () => {
  const client = createXtreamClient({
    timeoutMs: 25,
    fetchFn: async () => ({
      ok: true,
      status: 200,
      json: () => new Promise(() => {}), // body stalls forever
    }),
  });
  await assert.rejects(client.authenticate(CREDS), (err) => {
    assert.equal(err.code, 'TIMEOUT');
    assertNoLeak(err);
    return true;
  });
});

test('fetchAccountAndCategories: category failure is partial, auth failure is fatal', async () => {
  const flaky = createXtreamClient({
    fetchFn: async (url) => {
      const action = new URL(url).searchParams.get('action');
      if (!action) return jsonResponse(authPayload);
      if (action === 'get_vod_categories') return jsonResponse({}, { ok: false, status: 500 });
      if (action === 'get_live_categories') return jsonResponse([{ category_id: 1, category_name: 'News', parent_id: 0 }]);
      return jsonResponse([]);
    },
  });
  const result = await flaky.fetchAccountAndCategories(CREDS);
  assert.equal(result.account.auth, true);
  assert.equal(result.categories.live.length, 1);
  assert.equal(result.categories.series.length, 0);
  assert.equal(result.categoryErrors.vod.code, 'HTTP_ERROR');
  assert.equal(result.categoryErrors.live, undefined);

  const deadAuth = createXtreamClient({
    fetchFn: async () => {
      throw new TypeError('Failed to fetch');
    },
  });
  await assert.rejects(deadAuth.fetchAccountAndCategories(CREDS), (err) => err.code === 'NETWORK');
});
