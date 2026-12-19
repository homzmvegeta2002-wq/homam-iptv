import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPlaybackController } from '../src/playback/playback-controller.js';
import { createFakeMediaAdapter } from '../src/playback/fake-media-adapter.js';
import { PlaybackState } from '../src/playback/playback-state.js';
import { normalizeMediaError, redactSensitiveText } from '../src/playback/playback-errors.js';
import { sourceFromLiveChannel, sourceFromVodMovie, sourceFromSeriesEpisode } from '../src/playback/playback-source.js';

// Deterministic FAKE-media tests: no network, no real streams, no
// browser HTMLMediaElement. They verify controller/state/error
// behaviour only — actual native playback is unverified (Phase 5 spike).

const LIVE = () => sourceFromLiveChannel({ streamId: '101', name: 'News HD', categoryId: '3', logoUrl: null });

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeController({ resolver, credentialsProvider } = {}) {
  const adapter = createFakeMediaAdapter();
  const controller = createPlaybackController({
    adapter,
    resolver: resolver ?? {
      async resolve(source) {
        return Object.freeze({
          url: `https://panel.example.com/${source.contentType}/${source.providerId}.stream?token=synthetic-token`,
        });
      },
    },
    credentialsProvider,
  });
  return { controller, adapter };
}

async function loadedController(options) {
  const made = makeController(options);
  assert.equal(await made.controller.load(LIVE()), true);
  return made;
}

test('1-2) initialization: IDLE with a safe empty snapshot', async () => {
  const { controller } = makeController();
  assert.equal(controller.getState(), PlaybackState.IDLE);
  assert.deepEqual(controller.getSnapshot(), {
    state: 'IDLE',
    contentType: null,
    contentId: null,
    errorCode: null,
    errorMessage: null,
    positionSeconds: 0,
    durationSeconds: null,
    seekable: false,
    progressPercent: null,
  });
  controller.teardown();
});

test('3+10) valid source loading: LOADING observable, then READY once the adapter loads', async () => {
  const gate = deferred();
  const { controller, adapter } = makeController({
    resolver: { resolve: () => gate.promise },
  });
  const pending = controller.load(LIVE());
  assert.equal(controller.getState(), PlaybackState.LOADING);
  gate.resolve(Object.freeze({ url: 'https://panel.example.com/live/101.stream' }));
  assert.equal(await pending, true);
  // Fake adapter emitted loadedmetadata synchronously from setSource.
  assert.equal(controller.getState(), PlaybackState.READY);
  assert.equal(adapter.getSource(), 'https://panel.example.com/live/101.stream');
  assert.equal(controller.getSnapshot().contentId, '101');
  controller.teardown();
});

test('4) invalid source is rejected into ERROR with a safe validation error', async () => {
  const { controller } = makeController();
  await assert.rejects(controller.load({ contentType: 'bogus', providerId: '1' }), (err) => {
    assert.equal(err.code, 'VALIDATION');
    assert.equal(err.message.includes('bogus'), false);
    return true;
  });
  assert.equal(controller.getState(), PlaybackState.ERROR);
  assert.equal(controller.getSnapshot().errorCode, 'VALIDATION');
  controller.teardown();
});

test('5-7) play / pause / resume transitions', async () => {
  const { controller } = await loadedController();
  assert.equal(await controller.play(), true);
  assert.equal(controller.getState(), PlaybackState.PLAYING);

  assert.equal(controller.pause(), true);
  assert.equal(controller.getState(), PlaybackState.PAUSED);

  assert.equal(await controller.resume(), true);
  assert.equal(controller.getState(), PlaybackState.PLAYING);
  controller.teardown();
});

test('8) stop clears the source and lands in STOPPED (idempotent)', async () => {
  const { controller, adapter } = await loadedController();
  await controller.play();
  assert.equal(controller.stop(), true);
  assert.equal(controller.getState(), PlaybackState.STOPPED);
  assert.equal(adapter.getSource(), null);
  assert.equal(controller.getSnapshot().contentId, null);
  controller.stop();
  assert.equal(controller.getState(), PlaybackState.STOPPED);
  controller.teardown();
});

test('9) ended event transitions PLAYING → ENDED', async () => {
  const { controller, adapter } = await loadedController();
  await controller.play();
  adapter.simulateEnded();
  assert.equal(controller.getState(), PlaybackState.ENDED);
  controller.teardown();
});

test('11) buffering: waiting/stalled enter BUFFERING, playing recovers', async () => {
  const { controller, adapter } = await loadedController();
  await controller.play();
  adapter.simulateWaiting();
  assert.equal(controller.getState(), PlaybackState.BUFFERING);
  adapter.simulateStalled();
  assert.equal(controller.getState(), PlaybackState.BUFFERING);
  adapter.simulatePlaying();
  assert.equal(controller.getState(), PlaybackState.PLAYING);
  controller.teardown();
});

test('12) media error normalization maps codes and names to safe errors', () => {
  assert.equal(normalizeMediaError({ code: 1 }).code, 'ABORTED');
  assert.equal(normalizeMediaError({ code: 2 }).code, 'NETWORK');
  assert.equal(normalizeMediaError({ code: 3 }).code, 'DECODE');
  assert.equal(normalizeMediaError({ code: 4 }).code, 'UNSUPPORTED_FORMAT');
  assert.equal(normalizeMediaError({ name: 'NotAllowedError' }).code, 'PLAY_BLOCKED');
  assert.equal(normalizeMediaError({ name: 'NotSupportedError' }).code, 'UNSUPPORTED_FORMAT');
  assert.equal(normalizeMediaError({ name: 'NetworkError' }).code, 'NETWORK');
  assert.equal(normalizeMediaError(new Error('https://panel.example.com/live/u/S3CR3T/1.m3u8 failed')).code, 'UNKNOWN');
  const err = normalizeMediaError({ code: 4 });
  assert.equal(err.message.includes('panel.example.com'), false);
  assert.equal(err.userMessage.includes('http'), false);
  // Redaction helper strips any URL from free text:
  assert.equal(
    redactSensitiveText('failed https://user:pass@panel.example.com/x.m3u8 end'),
    'failed <redacted> end',
  );
});

test('adapter error event lands in ERROR with the normalized code', async () => {
  const { controller, adapter } = await loadedController();
  await controller.play();
  adapter.simulateError({ code: 4 });
  assert.equal(controller.getState(), PlaybackState.ERROR);
  assert.equal(controller.getSnapshot().errorCode, 'UNSUPPORTED_FORMAT');
  controller.teardown();
});

test('13) rejected play() promise lands in ERROR as PLAY_BLOCKED', async () => {
  const { controller, adapter } = await loadedController();
  adapter.setPlayRejection(Object.assign(new Error('blocked'), { name: 'NotAllowedError' }));
  await assert.rejects(controller.play(), (err) => err.code === 'PLAY_BLOCKED');
  assert.equal(controller.getState(), PlaybackState.ERROR);
  controller.teardown();
});

test('14-15) repeated/concurrent play is prevented (one in-flight operation)', async () => {
  const { controller, adapter } = await loadedController();
  const p1 = controller.play();
  const p2 = controller.play();
  assert.equal(p1, p2); // same in-flight promise
  assert.equal(await p1, true);
  assert.equal(adapter.getPlayCalls(), 1);
  // Already PLAYING: further play() is a safe no-op returning false.
  assert.equal(await controller.play(), false);
  assert.equal(adapter.getPlayCalls(), 1);
  controller.teardown();
});

test('16) stale load cannot resurrect playback after stop', async () => {
  const gate = deferred();
  const { controller, adapter } = makeController({
    resolver: { resolve: () => gate.promise },
  });
  const pending = controller.load(LIVE());
  assert.equal(controller.getState(), PlaybackState.LOADING);
  controller.stop();
  assert.equal(controller.getState(), PlaybackState.STOPPED);
  gate.resolve(Object.freeze({ url: 'https://panel.example.com/live/101.stream' }));
  assert.equal(await pending, false); // stale: ignored
  assert.equal(controller.getState(), PlaybackState.STOPPED);
  assert.equal(adapter.getSource(), null);
  controller.teardown();
});

test('17) source replacement swaps the active source atomically', async () => {
  const { controller, adapter } = await loadedController();
  await controller.play();
  const movie = sourceFromVodMovie({ streamId: '55', title: 'Example Movie', categoryId: '9', containerExtension: 'mp4', posterUrl: null, rating: null, releaseDate: null, genre: null });
  assert.equal(await controller.load(movie), true);
  assert.equal(controller.getState(), PlaybackState.READY);
  assert.match(adapter.getSource(), /\/vod\/55\.stream/);
  assert.equal(controller.getSnapshot().contentId, '55');
  assert.equal(controller.getSnapshot().contentType, 'vod');
  controller.teardown();
});

test('18-19) teardown clears source, listeners and state; repeated teardown is safe', async () => {
  const { controller, adapter } = await loadedController();
  await controller.play();
  assert.equal(adapter.getListenerCount(), 1); // controller subscription
  controller.teardown();
  assert.equal(controller.getState(), PlaybackState.IDLE);
  assert.equal(controller.isDisposed(), true);
  assert.equal(adapter.isDisposed(), true);
  assert.equal(adapter.getSource(), null);
  assert.equal(adapter.getListenerCount(), 0);
  controller.teardown(); // idempotent
  await assert.rejects(controller.load(LIVE()), (e) => e.code === 'DISPOSED');
  assert.equal(await controller.play().catch((e) => e.code), 'DISPOSED');
});

test('20) logout invalidation stops playback and poisons pending operations', async () => {
  const gate = deferred();
  let useGate = false;
  const { controller, adapter } = makeController({
    resolver: {
      async resolve(source) {
        if (useGate) return gate.promise;
        return Object.freeze({ url: `https://panel.example.com/${source.contentType}/${source.providerId}.stream` });
      },
    },
  });
  await controller.load(LIVE());
  await controller.play();
  assert.equal(controller.getState(), PlaybackState.PLAYING);

  controller.invalidateSession();
  assert.equal(controller.getState(), PlaybackState.STOPPED);
  assert.equal(adapter.getSource(), null);

  useGate = true;
  const pending = controller.load(LIVE());
  controller.invalidateSession();
  gate.resolve(Object.freeze({ url: 'https://panel.example.com/live/101.stream' }));
  assert.equal(await pending, false);
  assert.equal(controller.getState(), PlaybackState.STOPPED);
  assert.equal(adapter.getSource(), null);
  controller.teardown();
});

test('22-24) snapshots and errors never contain resolved URLs or credentials', async () => {
  const secret = 'synthetic-password';
  const { controller, adapter } = await loadedController({
    credentialsProvider: () => ({ serverUrl: 'https://panel.example.com', username: 'alice', password: secret }),
  });
  await controller.play();
  const serialized = JSON.stringify(controller.getSnapshot());
  assert.equal(serialized.includes('synthetic-token'), false);
  assert.equal(serialized.includes(secret), false);
  assert.equal(serialized.includes('panel.example.com'), false);
  assert.equal(serialized.includes('.stream'), false);

  adapter.simulateError({ code: 2 });
  const errSnap = JSON.stringify(controller.getSnapshot());
  assert.equal(errSnap.includes(secret), false);
  assert.equal(errSnap.includes('panel.example.com'), false);
  assert.equal(controller.getSnapshot().errorCode, 'NETWORK');
  controller.teardown();
});

test('25-27) series-episode and live contracts load through the controller', async () => {
  const { controller } = makeController();
  const episode = sourceFromSeriesEpisode(
    '77',
    { seasonNumber: 1, episodes: [] },
    { episodeId: '901', episodeNum: '1', title: 'Pilot', containerExtension: 'mkv' },
  );
  assert.equal(await controller.load(episode), true);
  assert.equal(controller.getSnapshot().contentType, 'series-episode');
  assert.equal(controller.getSnapshot().contentId, '901');
  assert.equal(await controller.play(), true);
  assert.equal(controller.getState(), PlaybackState.PLAYING);
  controller.teardown();
});

test('subscriber receives state snapshots and unsubscribe stops emissions', async () => {
  const { controller } = await loadedController();
  const seen = [];
  const unsubscribe = controller.subscribe((snap) => seen.push(snap.state));
  await controller.play();
  unsubscribe();
  controller.pause();
  assert.deepEqual(seen, ['PLAYING']);
  controller.teardown();
});
