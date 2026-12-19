import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeServerUrl, validateLoginInput } from '../src/data/xtream-validate.js';

test('bare host:port gets http:// and no trailing slash', () => {
  assert.deepEqual(normalizeServerUrl('example-host:8080/'), { ok: true, value: 'http://example-host:8080' });
});

test('https URL with path prefix is preserved', () => {
  assert.deepEqual(normalizeServerUrl('https://panel.example.com:443/panel/'), {
    ok: true,
    value: 'https://panel.example.com/panel',
  });
});

test('a pasted player_api.php suffix is stripped', () => {
  const r = normalizeServerUrl('http://panel.example.com:8080/player_api.php');
  assert.equal(r.ok, true);
  assert.equal(r.value, 'http://panel.example.com:8080');
});

test('rejects empty, spaces, bad scheme, embedded credentials, query', () => {
  assert.equal(normalizeServerUrl('').ok, false);
  assert.equal(normalizeServerUrl('   ').ok, false);
  assert.equal(normalizeServerUrl('http://a b.example.com').ok, false);
  assert.equal(normalizeServerUrl('ftp://panel.example.com').ok, false);
  assert.equal(normalizeServerUrl('http://user:pass@panel.example.com').ok, false);
  assert.equal(normalizeServerUrl('http://panel.example.com/?x=1').ok, false);
  assert.equal(normalizeServerUrl(null).ok, false);
});

test('validateLoginInput normalizes and preserves password verbatim (no trim)', () => {
  const r = validateLoginInput({
    serverUrl: 'panel.example.com:8080',
    username: '  alice  ',
    password: '  keep my spaces  ',
  });
  assert.equal(r.ok, true);
  assert.equal(r.value.serverUrl, 'http://panel.example.com:8080');
  assert.equal(r.value.username, 'alice');
  assert.equal(r.value.password, '  keep my spaces  ');
});

test('validateLoginInput reports per-field errors', () => {
  const r = validateLoginInput({ serverUrl: '', username: '', password: '' });
  assert.equal(r.ok, false);
  assert.equal(r.value, null);
  assert.ok(r.errors.serverUrl);
  assert.ok(r.errors.username);
  assert.ok(r.errors.password);

  const spaced = validateLoginInput({ serverUrl: 'http://x.example.com', username: 'a b', password: 'p' });
  assert.ok(spaced.errors.username);
  assert.equal(spaced.errors.password, undefined);
});
