import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createWebOSService,
  SYSTEM_PROPERTY_SERVICE,
  GET_SYSTEM_INFO_METHOD,
} from '../src/platform/webos-service.js';

// Mock webOS global shaped like webOSTV.js's webOS.service.request:
// request(service, { method, parameters, onSuccess, onFailure }).

function mockWebOS(handler) {
  return {
    service: {
      request(service, opts) {
        handler(service, opts);
        return { cancel() {} };
      },
    },
  };
}

test('unavailable when webOS global is missing (desktop browser)', async () => {
  const svc = createWebOSService(undefined);
  assert.equal(svc.isAvailable(), false);
  await assert.rejects(svc.request('luna://x', 'm'), (err) => err.code === 'UNAVAILABLE');
});

test('resolves with the success response', async () => {
  const svc = createWebOSService(
    mockWebOS((service, opts) => opts.onSuccess({ returnValue: true, sdkVersion: '8.0.0' })),
  );
  const resp = await svc.request('luna://com.example', 'ping', { a: 1 });
  assert.equal(resp.sdkVersion, '8.0.0');
});

test('rejects with LUNA_ERROR and keeps the raw response as cause', async () => {
  const svc = createWebOSService(
    mockWebOS((service, opts) => opts.onFailure({ errorCode: -1, errorText: 'denied' })),
  );
  await assert.rejects(svc.request('luna://com.example', 'ping'), (err) => {
    assert.equal(err.code, 'LUNA_ERROR');
    assert.equal(err.cause.errorText, 'denied');
    return true;
  });
});

test('times out when the service never answers', async () => {
  const svc = createWebOSService(mockWebOS(() => {}), { timeoutMs: 20 });
  await assert.rejects(svc.request('luna://com.example', 'ping'), (err) => err.code === 'TIMEOUT');
});

test('getSystemInfo calls systemproperty/getSystemInfo with the keys', async () => {
  let seen = null;
  const svc = createWebOSService(
    mockWebOS((service, opts) => {
      seen = { service, method: opts.method, parameters: opts.parameters };
      opts.onSuccess({ returnValue: true, modelName: 'OLED65G3' });
    }),
  );
  const resp = await svc.getSystemInfo(['modelName', 'sdkVersion']);
  assert.equal(seen.service, SYSTEM_PROPERTY_SERVICE);
  assert.equal(seen.method, GET_SYSTEM_INFO_METHOD);
  assert.deepEqual(seen.parameters, { keys: ['modelName', 'sdkVersion'] });
  assert.equal(resp.modelName, 'OLED65G3');
});

test('platformBack delegates to webOS.platformBack when present', () => {
  let calls = 0;
  const svc = createWebOSService({
    platformBack() {
      calls += 1;
    },
  });
  assert.equal(svc.platformBack(), true);
  assert.equal(calls, 1);
});

test('platformBack is a no-op returning false without webOS', () => {
  assert.equal(createWebOSService(undefined).platformBack(), false);
  assert.equal(createWebOSService({}).platformBack(), false);
});

test('a throwing service.request becomes LUNA_ERROR, not a sync throw', async () => {
  const svc = createWebOSService({
    service: {
      request() {
        throw new Error('boom');
      },
    },
  });
  await assert.rejects(svc.request('luna://x', 'y'), (err) => err.code === 'LUNA_ERROR');
});
