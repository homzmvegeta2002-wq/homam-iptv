// Bootstrap (Phase 1 + Phase 2).
//
// Order matters on webOS TV: index.html loads the classic webOSTV.js
// script BEFORE this module, which defines window.webOS. This module
// then (1) detects the platform from real globals, (2) creates the
// Luna wrapper around window.webOS, (3) creates the credential store
// + Xtream session (Phase 2), and (4) starts the app shell on the
// boot view (restore remembered sign-in, else login).
//
// In a desktop browser window.webOS / window.PalmSystem are absent;
// detectPlatform() reports kind "browser-fallback" and the Luna calls
// report UNAVAILABLE in diagnostics. That fallback exists for desktop
// UI debugging only — it does not imply any TV behaviour. (The login
// form itself can be exercised in a desktop browser against a server
// the developer owns, exactly as on the TV; no credentials are ever
// involved beyond what the developer types at runtime.)

import { detectPlatform } from './platform/platform-detect.js';
import { createWebOSService } from './platform/webos-service.js';
import { createStorageAdapter } from './platform/storage.js';
import { createCredentialStore } from './data/credential-store.js';
import { createXtreamClient } from './data/xtream-client.js';
import { createXtreamSession } from './data/xtream-session.js';
import { createNativeMediaAdapter } from './playback/native-media-adapter.js';
import { createLivePlaybackService } from './playback/live-playback-service.js';
import { createEpgService } from './data/epg-service.js';
import { createResumeStore } from './data/resume-store.js';
import { createFavoritesStore } from './data/favorites-store.js';
import { createHistoryStore } from './data/history-store.js';
import { createResumeTracker } from './playback/resume-tracker.js';
import { createApp } from './app/app.js';

const platform = detectPlatform({
  userAgent: navigator.userAgent,
  innerWidth: window.innerWidth,
  innerHeight: window.innerHeight,
  devicePixelRatio: window.devicePixelRatio,
  screen: { width: window.screen?.width, height: window.screen?.height },
  palmDeviceInfo: window.PalmSystem?.deviceInfo,
  hasPalmSystem: typeof window.PalmSystem !== 'undefined',
});

const webosService = createWebOSService(window.webOS);

const storage = createStorageAdapter();
const credentialStore = createCredentialStore(storage);
const xtreamClient = createXtreamClient({
  fetchFn: (...args) => window.fetch(...args),
});
const xtreamSession = createXtreamSession({ client: xtreamClient, credentialStore });
const epgService = createEpgService({ client: xtreamClient, session: xtreamSession });
const resumeStore = createResumeStore(storage);
const favoritesStore = createFavoritesStore(storage);
const historyStore = createHistoryStore(storage);
// Account-bound local data is cleared when the session is invalidated
// (logout/auth reset), matching the resume-record policy.
xtreamSession.onSessionInvalidated(() => {
  favoritesStore.clearAll();
  historyStore.clearAll();
});

// Phase 5: one playback engine for the app's lifetime. The native
// adapter creates the <video> element detached (no src until a channel
// is opened); the service subscribes to session invalidation so logout
// stops playback immediately. Not attached to window.HOMAMIPTV.
const playbackService = createLivePlaybackService({
  session: xtreamSession,
  adapter: createNativeMediaAdapter({
    createElement: () => {
      const video = document.createElement('video');
      video.className = 'player-video';
      return video;
    },
  }),
});

// Phase 10B: progress persistence follows the shared controller; the
// tracker also clears resume records on session invalidation (logout).
createResumeTracker({ controller: playbackService.controller, resumeStore, session: xtreamSession });

const rootEl = document.getElementById('app');
if (!rootEl) throw new Error('Missing #app root element');

const app = createApp({
  rootEl,
  platform,
  webosService,
  xtreamSession,
  playbackService,
  epgService,
  resumeStore,
  favoritesStore,
  historyStore,
  storagePersistent: storage.persistent,
});

// Exposed for on-device debugging via ares-inspect console (read-only
// inspection of detected platform + Luna availability). The Xtream
// session is intentionally NOT attached: it holds credentials in
// memory, and no credential material may ever hang off a global.
window.HOMAMIPTV = { app, platform, webosService };

app.start();
