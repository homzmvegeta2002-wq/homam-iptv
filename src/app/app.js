// Application shell: owns the router, the single FocusManager, and
// the currently mounted view. One focus manager for the whole app
// (not one per view) is what makes Magic Remote pointer state and
// D-pad focus survive view transitions without re-initialization
// races; views simply unmount (their DOM leaves the tree) and mount.
//
// Phase 2 flow: start() lands on 'boot', which restores (or not) a
// remembered sign-in and replaces itself with 'login' or 'dashboard'
// (depth stays 1, so Back at the root reaches the platform exit
// hand-off). Phase 1 views remain reachable: 'home' (foundation
// launcher), 'platform', 'keyboard'.

import { createRouter } from './router.js';
import { createFocusManager } from '../navigation/focus-manager.js';
import { createBootView } from '../ui/views/boot-view.js';
import { createLoginView } from '../ui/views/login-view.js';
import { createDashboardView } from '../ui/views/dashboard-view.js';
import { createHomeView } from '../ui/views/home-view.js';
import { createPlatformView } from '../ui/views/platform-view.js';
import { createKeyboardTestView } from '../ui/views/keyboard-test-view.js';
import { createLiveView } from '../ui/views/live-view.js';
import { createMoviesView } from '../ui/views/movies-view.js';
import { createSeriesBrowseView } from '../ui/views/series-view.js';
import { createContentDetailView } from '../ui/views/content-detail-view.js';
import { createSeriesDetailView } from '../ui/views/series-detail-view.js';
import { createPlayerView } from '../ui/views/player-view.js';
import { createGuideView } from '../ui/views/guide-view.js';
import { createSettingsView } from '../ui/views/settings-view.js';
import { createFavoritesView } from '../ui/views/favorites-view.js';
import { createSearchView } from '../ui/views/search-view.js';
import { createAppLifecycle } from '../platform/app-lifecycle.js';
import { createBrowseStateStore } from './browse-state.js';

export function createApp({
  rootEl,
  platform,
  webosService,
  xtreamSession,
  storagePersistent,
  playbackService = null,
  livePlayback = null,
  epgService = null,
  resumeStore = null,
  favoritesStore = null,
  historyStore = null,
}) {
  const playback = playbackService ?? livePlayback;
  let currentView = null;

  const browseState = createBrowseStateStore();

  const viewFactories = {
    boot: (ctx) => createBootView(ctx),
    login: (ctx) => createLoginView(ctx),
    dashboard: (ctx) => createDashboardView(ctx),
    live: (ctx) => createLiveView(ctx),
    movies: (ctx) => createMoviesView(ctx),
    series: (ctx) => createSeriesBrowseView(ctx),
    'content-detail': (ctx) => createContentDetailView(ctx),
    'series-detail': (ctx) => createSeriesDetailView(ctx),
    player: (ctx) => createPlayerView(ctx),
    guide: (ctx) => createGuideView(ctx),
    settings: (ctx) => createSettingsView(ctx),
    favorites: (ctx) => createFavoritesView(ctx),
    search: (ctx) => createSearchView(ctx),
    home: (ctx) => createHomeView(ctx),
    platform: (ctx) => createPlatformView(ctx),
    keyboard: (ctx) => createKeyboardTestView(ctx),
  };

  // Safe fallback for view factory/mount failures (L8): a minimal
  // screen with one recovery action. It never navigates on its own, so
  // a failing Login route cannot loop — recovery is user-driven, and
  // failures while recovering simply keep this screen up. The caught
  // exception is deliberately NOT logged (it may carry sensitive
  // context) and never rendered.
  function showFallbackView() {
    const root = document.createElement('section');
    root.className = 'view view--error';
    const heading = document.createElement('h1');
    heading.className = 'view__heading view__heading--small';
    heading.textContent = 'HOMAM IPTV';
    const status = document.createElement('p');
    status.className = 'login-status';
    status.textContent = 'This screen could not be opened.';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'login-btn login-btn--primary';
    button.id = 'app-error-recover';
    button.dataset.focusable = '';
    button.dataset.autofocus = '';
    button.dataset.action = 'recover';
    button.textContent = 'Go to sign-in';
    root.append(heading, status, button);

    const fallbackView = {
      el: root,
      isErrorFallback: true,
      mount() {
        focusManager.refresh();
      },
      unmount() {},
      onActivate(targetEl) {
        if (targetEl?.dataset?.action !== 'recover') return;
        try {
          if (!router.pop()) router.reset('login');
        } catch {
          status.textContent = 'Still having trouble — please restart the app.';
        }
      },
    };
    rootEl.replaceChildren();
    rootEl.append(root);
    currentView = fallbackView;
    fallbackView.mount();
  }

  const router = createRouter({
    onChange(entry) {
      const name = entry?.name ?? 'boot';
      try {
        currentView?.unmount?.();
      } catch {
        /* a failing unmount must not block navigation */
      }
      currentView = null;
      rootEl.replaceChildren();
      const factory = viewFactories[name] ?? viewFactories.boot;
      const ctx = {
        platform,
        webosService,
        xtreamSession,
        playback,
        livePlayback: playback,
        epgService,
        resumeStore,
        favoritesStore,
        historyStore,
        storagePersistent,
        browseState,
        clearBrowseState: () => browseState.clearAll(),
        routeParams: entry?.params ?? {},
        focusManager,
        navigate: (target, params) => router.push(target, params),
        replace: (target, params) => router.replace(target, params),
        goBack: () => router.pop(),
      };
      try {
        currentView = factory(ctx);
        rootEl.append(currentView.el);
        currentView.mount?.();
      } catch {
        currentView = null;
        try {
          showFallbackView();
        } catch {
          rootEl.replaceChildren();
          currentView = null;
        }
      }
    },
  });

  const focusManager = createFocusManager({
    onActivate(el) {
      currentView?.onActivate?.(el);
    },
    onBack() {
      // Manual Back handling per LG's official Back Button guide: the
      // app declares "disableBackHistoryAPI": true in appinfo.json and
      // handles keyCode 461 itself (this handler). Inside the app we
      // pop our own view stack; at the root we hand off to the platform
      // (webOS.platformBack() -> system exit-confirmation popup on
      // webOS TV 6.0+). In a desktop browser platformBack() is a no-op
      // and the app simply stays on the root view.
      if (!router.pop()) {
        webosService?.platformBack?.();
      }
    },
  });

  // Visibility lifecycle (Phase A, F): no API requests or media teardown on
  // hide (Live keeps running); on return, restore focus only when the
  // global manager is active (browse/player own their own focus models).
  const lifecycle = createAppLifecycle({
    onVisible() {
      if (!focusManager.isSuspended?.()) focusManager.refresh();
    },
  });

  return {
    start() {
      router.reset('boot');
    },
    navigate: (name, params) => router.push(name, params),
    router,
    focusManager,
    destroy() {
      lifecycle.destroy();
      currentView?.unmount?.();
      currentView = null;
      focusManager.destroy();
    },
  };
}
