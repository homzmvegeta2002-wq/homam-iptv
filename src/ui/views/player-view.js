// Player view (Phase 5 live; Phase 6 VOD; Phase 7 series; Phase 8
// seek bar + overlay auto-hide + key-repeat safety).
//
// Thin surface over the Phase 4 engine: the NativeMediaAdapter owns
// the <video> element (mounted into .player-surface here, removed on
// unmount); this view renders safe snapshots only (state, position,
// titles) and translates remote actions into controller calls. It
// never sees credentials or resolved URLs.
//
// Remote model (Phase 8): the global FocusManager is SUSPENDED while
// the player is mounted and this view owns keys, because Left/Right
// must seek when the seek bar is focused and navigate between controls
// otherwise. Focus is still applied through the manager's setFocus()
// so exactly one element carries .is-focused. Overlay auto-hides after
// PLAYER_OVERLAY_HIDE_MS of inactivity during PLAYING only; any key or
// pointer movement wakes it (the waking press is swallowed, never
// activating a hidden control), and hiding clears focused state so
// hidden buttons cannot be focused or triggered.

import { PlaybackState } from '../../playback/playback-state.js';
import { formatPlaybackTime, seekTargetFromPointerRatio } from '../../playback/playback-seek.js';
import { shouldOfferResume } from '../../data/resume-store.js';
import { createZapState, zapStep, zapPrevious, zapSelect, zapCurrentId } from '../../playback/zap-core.js';
import { createProgrammeProgressTicker, computeClampedProgress } from '../../playback/programme-progress.js';

/**
 * Wait (bounded) until the media reports a seekable range, so the resume
 * decision is made from real metadata rather than the pre-metadata
 * moment right after setSource(). Progress events (incl. durationchange)
 * drive the check; resolves false on timeout and always cleans up.
 */
export async function waitForSeekable(controller, timeoutMs = 4000) {
  if (!controller || typeof controller.getPositionInfo !== 'function') return false;
  if (controller.getPositionInfo().seekable) return true;
  return new Promise((resolve) => {
    let unsubscribe = null;
    const timer = setTimeout(() => finish(false), timeoutMs);
    function finish(value) {
      clearTimeout(timer);
      unsubscribe?.();
      resolve(value);
    }
    const check = () => {
      if (controller.getPositionInfo().seekable) finish(true);
    };
    unsubscribe = controller.subscribeProgress(check);
    check();
  });
}
import { ACTIONS, normalizeKey, shouldSuppressKeyRepeat } from '../../platform/keys.js';

export const PLAYER_OVERLAY_HIDE_MS = 4000;
export const PLAYER_SEEK_STEP_SECONDS = 10;

const AUTH_ERROR_CODES = new Set(['AUTH_REQUIRED', 'AUTH_FAILED', 'ACCOUNT_EXPIRED', 'NOT_CONNECTED']);

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function createPlayerView(ctx) {
  const routeKind = ctx.routeParams?.kind;
  const kind = routeKind === 'vod' ? 'vod' : routeKind === 'series-episode' ? 'series-episode' : 'live';
  const item =
    (kind === 'vod'
      ? ctx.routeParams?.movie
      : kind === 'series-episode'
        ? ctx.routeParams?.episode
        : ctx.routeParams?.channel) ?? {};
  const channel = item; // back-compat alias for the live path below
  const service = ctx.playback ?? ctx.livePlayback ?? null;
  const controller = service?.controller ?? null;
  const adapter = service?.adapter ?? null;

  const root = el('section', 'view view--player');
  const surface = el('div', 'player-surface');
  const seriesTitle = typeof ctx.routeParams?.seriesTitle === 'string' ? ctx.routeParams.seriesTitle : null;
  const heading = el(
    'h1',
    'player-title',
    kind === 'vod'
      ? (typeof item?.title === 'string' ? item.title : 'Movie')
      : kind === 'series-episode'
        ? (seriesTitle ?? (typeof item?.title === 'string' ? item.title : 'Series'))
        : (typeof channel?.name === 'string' ? channel.name : 'Live TV'),
  );
  const subtitle = el(
    'p',
    'player-subtitle',
    kind === 'series-episode'
      ? [`Season ${item.seasonNumber ?? '?'}`, `Episode ${item.episodeNum ?? '?'}`, item.title]
          .filter((part) => part !== null && part !== undefined && part !== '')
          .join(' · ')
      : '',
  );
  subtitle.hidden = kind !== 'series-episode';
  const programmeLine = el('p', 'player-programme', '');
  programmeLine.hidden = true;
  const liveBadge = el('span', 'player-live-badge', 'LIVE');
  const programmeProgress = el('span', 'player-programme-progress');
  const programmeFill = el('span', 'player-programme-fill');
  programmeProgress.append(programmeFill);
  programmeProgress.hidden = true;
  const titleRow = el('div', 'player-title-row');
  titleRow.append(heading, liveBadge);
  const header = el('div', 'player-header');
  header.append(titleRow, subtitle, programmeLine, programmeProgress);

  const centerStatus = el('p', 'player-center-status', '');
  const errorText = el('p', 'player-error', '');
  const center = el('div', 'player-center');
  center.append(centerStatus, errorText);

  function controlButton(id, label, action, { autofocus = false, danger = false } = {}) {
    const btn = el('button', danger ? 'login-btn login-btn--danger player-btn' : 'login-btn player-btn', label);
    btn.type = 'button';
    btn.id = id;
    btn.dataset.action = action;
    if (autofocus) btn.dataset.autofocus = '';
    return btn;
  }

  const toggleBtn = controlButton('player-toggle', 'Play', 'toggle', { autofocus: true });
  const retryBtn = controlButton('player-retry', 'Retry', 'retry');
  retryBtn.hidden = true;
  const signinBtn = controlButton('player-signin', 'Sign in again', 'signin');
  signinBtn.hidden = true;
  const audioBtn = controlButton('player-audio', 'Audio', 'open-audio');
  const subsBtn = controlButton('player-subtitles', 'Subtitles', 'open-subtitles');
  const nextBtn = controlButton('player-next', 'Next Episode', 'next-episode');
  nextBtn.hidden = true;
  const stopBtn = controlButton('player-stop', 'Stop', 'stop');
  const backBtn = controlButton('player-back', 'Back', 'back');
  // Live-only controls (hidden for VOD/episodes).
  const chPrevBtn = controlButton('player-ch-prev', 'Prev Channel', 'ch-prev');
  const chNextBtn = controlButton('player-ch-next', 'Next Channel', 'ch-next');
  const miniGuideBtn = controlButton('player-mini-guide', 'Guide', 'mini-guide');
  const isLiveKind = kind === 'live';
  chPrevBtn.hidden = !isLiveKind;
  chNextBtn.hidden = !isLiveKind;
  miniGuideBtn.hidden = !isLiveKind;

  // Mini live guide: bounded channel list; selection switches channels
  // without destroying the player. Back closes it and restores focus.
  const miniGuideList = el('div', 'mini-guide-list');
  const miniGuideNote = el('p', 'episode-note', '');
  const miniGuidePanel = el('div', 'mini-guide');
  miniGuidePanel.hidden = true;
  miniGuidePanel.append(
    el('p', 'player-menu-title', 'Mini TV Guide'),
    el('p', 'player-menu-note', 'Playback continues in background'),
    miniGuideList,
    miniGuideNote,
    el('p', 'player-menu-note', 'UP / DOWN Navigate · ENTER Tune · BACK Close'),
  );
  let miniGuideOpen = false;
  let miniGuideItems = [];
  let miniGuideFocus = 0;

  let zap = createZapState([], null);
  let liveChannels = [];
  let switching = false;
  let pendingZapId = null;

  // Seek bar (custom slider button; hidden unless the media element
  // proves finite duration + at least one seekable range).
  const seekCurrent = el('span', 'player-seek-time', '--:--');
  const seekDuration = el('span', 'player-seek-time', '--:--');
  const seekFill = el('span', 'player-seek-fill');
  const seekTrack = el('span', 'player-seek-track');
  seekTrack.append(seekFill);
  const seekBtn = el('button', 'player-seek', seekTrack.textContent);
  seekBtn.type = 'button';
  seekBtn.id = 'player-seek';
  seekBtn.dataset.action = 'seek-toggle';
  seekBtn.setAttribute('role', 'slider');
  seekBtn.setAttribute('aria-label', 'Seek');
  seekBtn.setAttribute('aria-valuemin', '0');
  seekBtn.setAttribute('aria-valuemax', '100');
  seekBtn.setAttribute('aria-valuenow', '0');
  seekBtn.append(seekTrack);
  const seekWrap = el('div', 'player-seek-wrap');
  seekWrap.append(seekCurrent, seekBtn, seekDuration);
  seekWrap.hidden = true;

  const resumeText = el('p', 'player-resume-text', '');
  const resumeContinueBtn = controlButton('player-resume-continue', 'Continue Watching', 'resume-continue');
  const resumeRestartBtn = controlButton('player-resume-restart', 'Start From Beginning', 'resume-restart');
  resumeContinueBtn.hidden = true;
  resumeRestartBtn.hidden = true;
  const resumePanel = el('div', 'player-resume');
  resumePanel.hidden = true;
  resumePanel.append(resumeText, resumeContinueBtn, resumeRestartBtn);

  const menuTitle = el('p', 'player-menu-title', '');
  const menuList = el('div', 'player-menu-list');
  const menuPanel = el('div', 'player-menu');
  menuPanel.hidden = true;
  menuPanel.append(menuTitle, menuList);

  const controls = el('div', 'player-controls');
  controls.append(chPrevBtn, toggleBtn, chNextBtn, audioBtn, subsBtn, miniGuideBtn, retryBtn, signinBtn, nextBtn, stopBtn, backBtn);
  const bottom = el('div', 'player-bottom');
  bottom.append(seekWrap, controls);

  root.append(surface, header, center, resumePanel, menuPanel, miniGuidePanel, bottom);

  let aborted = false;
  let abort = null;
  let unsubscribeSnapshots = null;
  let unsubscribeProgress = null;
  let unsubscribeTracks = null;
  let focusedId = null;
  let hideTimer = null;
  let overlayHidden = false;
  let pendingResume = null;
  let resumeVisible = false;
  let menuOpen = null; // 'audio' | 'subtitles' | null
  let menuItems = [];
  let menuFocusIndex = 0;
  let menuReturnFocusId = null;
  let nextQueue = Array.isArray(ctx.routeParams?.nextQueue) ? [...ctx.routeParams.nextQueue] : [];

  function controlsInOrder() {
    // The seek button's own `hidden` is never set — visibility is owned
    // by its wrapper — so it must be excluded explicitly while wrapped
    // hidden, or focus could land on an invisible control (8.5 fix).
    return [toggleBtn, seekBtn, audioBtn, subsBtn, retryBtn, signinBtn, nextBtn, resumeContinueBtn, resumeRestartBtn, stopBtn, backBtn].filter((btn) => {
      if (btn === seekBtn) return !seekWrap.hidden && !btn.disabled;
      return !btn.hidden && !btn.disabled;
    });
  }

  function focusControl(element) {
    if (!element) return false;
    focusedId = element.id;
    ctx.focusManager.setFocus(element);
    return true;
  }

  function moveFocus(delta) {
    const list = controlsInOrder();
    if (list.length === 0) return;
    const current = Math.max(0, list.findIndex((btn) => btn.id === focusedId));
    const next = Math.min(list.length - 1, Math.max(0, current + delta));
    focusControl(list[next]);
  }

  function cancelHideTimer() {
    if (hideTimer !== null) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
  }

  function scheduleHide() {
    cancelHideTimer();
    if (controller?.getState() !== PlaybackState.PLAYING) return;
    hideTimer = setTimeout(() => {
      hideTimer = null;
      if (aborted) return;
      // Never hide while seeking, a menu is open, or resume is pending.
      if (focusedId === 'player-seek' || menuOpen || resumeVisible) {
        showOverlay();
        return;
      }
      hideOverlay();
    }, PLAYER_OVERLAY_HIDE_MS);
  }

  function hideOverlay() {
    if (overlayHidden) return;
    overlayHidden = true;
    cancelHideTimer();
    const focused = ctx.focusManager.getFocused?.();
    if (focused) focusedId = focused.id ?? focusedId;
    ctx.focusManager.setFocus(null);
    focusedId = null;
    root.classList.add('overlay-hidden');
  }

  function showOverlay() {
    if (!overlayHidden) {
      scheduleHide();
      return;
    }
    overlayHidden = false;
    root.classList.remove('overlay-hidden');
    const targetId = focusedId;
    if (targetId && ctx.focusManager.focusById(targetId)) {
      focusedId = targetId;
    } else {
      focusControl(toggleBtn);
    }
    scheduleHide();
  }

  function updateOverlayForState(state) {
    if (menuOpen || resumeVisible) {
      cancelHideTimer();
      if (overlayHidden) showOverlay();
      return;
    }
    if (state === PlaybackState.PLAYING) {
      if (overlayHidden) showOverlay();
      else scheduleHide();
    } else {
      cancelHideTimer();
      if (overlayHidden) showOverlay();
      // Error recovery should land on the recovery action, not Play (8.5);
      // at ENDED with a queued next episode, Next wins over Retry.
      if (state === PlaybackState.ERROR) {
        focusControl(signinBtn.hidden ? retryBtn : signinBtn);
      } else if (state === PlaybackState.ENDED && !nextBtn.hidden) {
        focusControl(nextBtn);
      } else if (state === PlaybackState.ENDED && !retryBtn.hidden) {
        focusControl(retryBtn);
      }
    }
  }

  function renderProgress(info) {
    if (!info) return;
    const seekable = Boolean(info.seekable && info.durationSeconds !== null);
    seekWrap.hidden = !seekable;
    seekCurrent.textContent = formatPlaybackTime(info.positionSeconds);
    seekDuration.textContent = formatPlaybackTime(info.durationSeconds);
    const pct = info.progressPercent ?? 0;
    seekFill.style.width = `${pct}%`;
    seekBtn.setAttribute('aria-valuenow', String(Math.round(pct)));
    seekBtn.setAttribute(
      'aria-valuetext',
      `${formatPlaybackTime(info.positionSeconds)} of ${formatPlaybackTime(info.durationSeconds)}`,
    );
  }

  function renderState(snap) {
    const state = snap?.state ?? controller?.getState() ?? 'ERROR';
    const errorCode = snap?.errorCode ?? null;
    const isAuthError = errorCode !== null && AUTH_ERROR_CODES.has(errorCode);

    toggleBtn.textContent = state === PlaybackState.PLAYING || state === PlaybackState.BUFFERING ? 'Pause' : 'Play';
    toggleBtn.disabled = state === PlaybackState.LOADING || state === PlaybackState.IDLE;

    retryBtn.hidden = !(state === PlaybackState.ERROR && !isAuthError) && state !== PlaybackState.ENDED;
    signinBtn.hidden = !(state === PlaybackState.ERROR && isAuthError);
    nextBtn.hidden = !(state === PlaybackState.ENDED && nextQueue.length > 0);
    centerStatus.hidden = state === PlaybackState.PLAYING;

    switch (state) {
      case PlaybackState.LOADING:
        centerStatus.textContent = 'Loading channel…';
        errorText.textContent = '';
        break;
      case PlaybackState.BUFFERING:
        centerStatus.textContent = 'Buffering…';
        errorText.textContent = '';
        break;
      case PlaybackState.PAUSED:
        centerStatus.textContent = 'Paused';
        errorText.textContent = '';
        break;
      case PlaybackState.READY:
        centerStatus.textContent = 'Ready';
        errorText.textContent = '';
        break;
      case PlaybackState.ENDED:
        centerStatus.textContent = 'Stream ended';
        errorText.textContent = '';
        break;
      case PlaybackState.ERROR:
        centerStatus.textContent = '';
        errorText.textContent = isAuthError
          ? 'Your sign-in has expired or was rejected by the server.'
          : snap?.errorMessage || 'Playback failed. Please try again.';
        break;
      default:
        centerStatus.textContent = '';
        errorText.textContent = '';
        break;
    }
    center.classList.toggle('is-visible', centerStatus.textContent !== '' || errorText.textContent !== '');

    if (snap && 'seekable' in snap) {
      renderProgress({
        positionSeconds: snap.positionSeconds ?? null,
        durationSeconds: snap.durationSeconds ?? null,
        seekable: snap.seekable,
        progressPercent: snap.progressPercent ?? null,
      });
    }
    // If the focused control just became hidden/disabled, move focus on.
    if (focusedId && !controlsInOrder().some((btn) => btn.id === focusedId)) {
      focusControl(toggleBtn.disabled ? backBtn : toggleBtn);
    }
    updateOverlayForState(state);
  }

  // --- Phase 10B: track menus ---------------------------------------------------
  function renderMenu() {
    menuList.replaceChildren();
    menuItems = [];
    menuTitle.textContent = menuOpen === 'audio' ? 'Audio tracks' : 'Subtitles';
    if (!controller) {
      menuList.append(el('p', 'player-menu-note', 'Playback is unavailable.'));
      return;
    }
    const tracks = menuOpen === 'audio' ? controller.getAudioTracks() : controller.getTextTracks();
    // null = platform API absent (honest unavailable), [] = none exposed.
    if (tracks === null) {
      menuList.append(
        el(
          'p',
          'player-menu-note',
          menuOpen === 'audio'
            ? 'Audio track selection is not available on this device.'
            : 'Subtitle selection is not available on this device.',
        ),
      );
      return;
    }
    const makeItem = (label, trackId, selected) => {
      const btn = el('button', 'episode-btn player-menu-item', label);
      btn.type = 'button';
      btn.dataset.focusable = '';
      btn.dataset.action = 'menu-select';
      btn.dataset.trackId = trackId;
      btn.setAttribute('aria-pressed', String(Boolean(selected)));
      btn.classList.toggle('is-active', Boolean(selected));
      menuList.append(btn);
      menuItems.push(btn);
      return btn;
    };
    if (menuOpen === 'subtitles') {
      makeItem('Off', '__off__', !tracks.some((t) => t.mode === 'showing'));
    }
    if (tracks.length === 0 && menuOpen === 'audio') {
      menuList.append(el('p', 'player-menu-note', 'No audio tracks available.'));
      return;
    }
    for (const track of tracks) {
      const selected = menuOpen === 'audio' ? track.enabled : track.mode === 'showing';
      makeItem(`${track.label}${track.language ? ` (${track.language})` : ''}`, track.id, selected);
    }
  }

  function focusMenuItem(index) {
    if (menuItems.length === 0) return;
    menuFocusIndex = Math.min(menuItems.length - 1, Math.max(0, index));
    focusControl(menuItems[menuFocusIndex]);
  }

  function openMenu(kindToOpen) {
    if (!controller || menuOpen) return;
    menuOpen = kindToOpen;
    menuReturnFocusId = focusedId;
    menuPanel.hidden = false;
    overlayHidden = false;
    root.classList.remove('overlay-hidden');
    cancelHideTimer();
    renderMenu();
    const selectedIdx = menuItems.findIndex((btn) => btn.classList.contains('is-active'));
    focusMenuItem(selectedIdx >= 0 ? selectedIdx : 0);
  }

  function closeMenu() {
    if (!menuOpen) return;
    menuOpen = null;
    menuPanel.hidden = true;
    menuItems = [];
    if (menuReturnFocusId && ctx.focusManager.focusById(menuReturnFocusId)) {
      focusedId = menuReturnFocusId;
    } else {
      focusControl(toggleBtn);
    }
    showOverlay();
  }

  // --- Phase 10B: resume prompt ---------------------------------------------------
  function showResumePrompt(record) {
    pendingResume = record;
    resumeVisible = true;
    resumeText.textContent = `Continue from ${formatPlaybackTime(record.positionSeconds)}?`;
    resumePanel.hidden = false;
    resumeContinueBtn.hidden = false;
    resumeRestartBtn.hidden = false;
    cancelHideTimer();
    focusControl(resumeContinueBtn);
  }

  function hideResumePrompt() {
    resumeVisible = false;
    pendingResume = null;
    resumePanel.hidden = true;
    resumeContinueBtn.hidden = true;
    resumeRestartBtn.hidden = true;
  }

  // --- Phase 13: live channel info, zapping, mini guide -------------------
  function channelById(streamId) {
    return liveChannels.find((c) => String(c.streamId) === String(streamId)) ?? null;
  }

  let progressTicker = null;
  let channelEpoch = 0;

  /** Re-render Now/Next + progress from the EXISTING EPG cache (no network). */
  function updateProgrammeInfo() {
    const channel = channelById(zapCurrentId(zap));
    if (!channel) return;
    let nowNext = null;
    try {
      nowNext = ctx.epgService?.getNowNextForChannel(channel);
    } catch {
      nowNext = null;
    }
    if (nowNext?.current) {
      programmeLine.hidden = false;
      programmeLine.textContent = `Now: ${nowNext.current.title}${nowNext.next ? ` · Next: ${nowNext.next.title}` : ''}`;
      const percent = computeClampedProgress(nowNext.current.startMs, nowNext.current.endMs, Date.now());
      programmeProgress.hidden = percent === null;
      programmeFill.style.width = `${Math.round(percent ?? 0)}%`;
    } else {
      // Honest unavailable state: no invented title or duration.
      programmeLine.hidden = false;
      programmeLine.textContent = 'No programme information';
      programmeProgress.hidden = true;
      programmeFill.style.width = '0%';
    }
  }

  function stopProgressTicker() {
    progressTicker?.stop();
    progressTicker = null;
  }

  /**
   * One bounded ticker (20s) while mounted; every tick re-reads the EPG
   * cache. Epoch guard: callbacks scheduled for a previous channel can
   * never mutate the newer channel's UI. Timer stops on unmount and is
   * restarted per channel switch.
   */
  function startProgressTicker() {
    stopProgressTicker();
    const epoch = ++channelEpoch;
    progressTicker = createProgrammeProgressTicker({
      read: () => {
        if (aborted || epoch !== channelEpoch) return null;
        const channel = channelById(zapCurrentId(zap));
        if (!channel) return null;
        try {
          return ctx.epgService?.getNowNextForChannel(channel) ?? null;
        } catch {
          return null;
        }
      },
      onTick: (info) => {
        if (aborted || epoch !== channelEpoch) return;
        if (!info || !info.current) return;
        updateProgrammeInfo();
      },
    });
    progressTicker.start();
  }

  function renderChannelInfo(channel) {
    if (!channel) return;
    heading.textContent = channel.name ?? 'Live TV';
    updateProgrammeInfo();
    startProgressTicker();
  }

  async function switchTo(streamId) {
    const channel = channelById(streamId);
    if (!channel) return;
    pendingZapId = String(streamId);
    if (switching) return; // the running switch re-checks pendingZapId
    switching = true;
    try {
      while (pendingZapId !== null && !aborted) {
        const targetId = pendingZapId;
        pendingZapId = null;
        const target = channelById(targetId);
        if (!target || targetId === zapCurrentId(zap)) continue;
        renderChannelInfo(target);
        try {
          const loaded = await service.openChannel(target);
          if (aborted) return;
          if (loaded && targetId === zapCurrentId(zap)) await controller.play();
        } catch {
          /* controller snapshot renders the safe error; user can zap on */
        }
      }
    } finally {
      switching = false;
    }
  }

  function handleZap(delta) {
    const result = zapStep(zap, delta);
    if (!result.changed) return;
    zap = result.state;
    void switchTo(zapCurrentId(zap));
  }

  function handleZapPrevious() {
    const result = zapPrevious(zap);
    if (!result.changed) return;
    zap = result.state;
    void switchTo(zapCurrentId(zap));
  }

  function renderMiniGuide() {
    miniGuideList.replaceChildren();
    miniGuideItems = [];
    if (liveChannels.length === 0) {
      miniGuideNote.textContent = 'No channels available.';
      return;
    }
    const start = Math.floor(miniGuideFocus / 40) * 40;
    const end = Math.min(liveChannels.length, start + 40);
    for (let i = start; i < end; i += 1) {
      const channel = liveChannels[i];
      const btn = el('button', 'episode-btn mini-guide-item');
      btn.type = 'button';
      btn.id = `mini-guide-${i}`;
      btn.dataset.focusable = '';
      btn.dataset.action = 'mini-guide-select';
      btn.dataset.streamId = String(channel.streamId);
      btn.classList.toggle('is-active', String(channel.streamId) === zapCurrentId(zap));
      let nowText = '';
      try {
        const nowNext = ctx.epgService?.getNowNextForChannel(channel);
        if (nowNext?.current) nowText = ` · Now: ${nowNext.current.title}`;
      } catch {
        /* optional */
      }
      btn.textContent = `${channel.name ?? channel.streamId}${nowText}`;
      miniGuideList.append(btn);
      miniGuideItems.push(btn);
    }
    miniGuideNote.textContent =
      liveChannels.length > end - start ? `Showing ${start + 1}–${end} of ${liveChannels.length}` : '';
  }

  function openMiniGuide() {
    if (!isLiveKind || miniGuideOpen) return;
    miniGuideOpen = true;
    const currentIdx = zap.currentIndex >= 0 ? zap.currentIndex : 0;
    miniGuideFocus = currentIdx;
    miniGuidePanel.hidden = false;
    renderMiniGuide();
    ctx.focusManager.focusById(`mini-guide-${miniGuideFocus}`);
  }

  function closeMiniGuide() {
    if (!miniGuideOpen) return;
    miniGuideOpen = false;
    miniGuidePanel.hidden = true;
    miniGuideItems = [];
    ctx.focusManager.refresh({ focusId: 'player-mini-guide' });
  }

  async function loadLiveChannels() {
    try {
      liveChannels = await ctx.xtreamSession.loadContent('live');
    } catch {
      liveChannels = [];
    }
    if (aborted) return;
    zap = createZapState(liveChannels, channel?.streamId ?? null);
    renderChannelInfo(channelById(zapCurrentId(zap)) ?? channel);
  }

  async function openNextEpisode() {
    const next = nextQueue.shift();
    if (!next || !service || !controller) return;
    heading.textContent = seriesTitle ?? next.title ?? 'Series';
    subtitle.textContent = [`Season ${next.seasonNumber ?? '?'}`, `Episode ${next.episodeNum ?? '?'}`, next.title]
      .filter(Boolean)
      .join(' · ');
    subtitle.hidden = false;
    try {
      const loaded = await service.openSeriesEpisode({
        seriesId: next.seriesId,
        season: { seasonNumber: next.seasonNumber },
        episode: {
          episodeId: next.episodeId,
          episodeNum: next.episodeNum,
          title: next.title,
          containerExtension: next.containerExtension,
        },
      });
      if (aborted || !loaded) return;
      await controller.play();
    } catch {
      /* state snapshot already reflects the failure */
    }
  }

  async function openAndPlay() {
    if (!service || !controller) return;
    try {
      const loaded =
        kind === 'vod'
          ? await service.openVodMovie(item)
          : kind === 'series-episode'
            ? await service.openSeriesEpisode({
                seriesId: item.seriesId,
                season: { seasonNumber: item.seasonNumber },
                episode: {
                  episodeId: item.episodeId,
                  episodeNum: item.episodeNum,
                  title: item.title,
                  containerExtension: item.containerExtension,
                },
              })
            : await service.openChannel(channel);
      if (aborted || !loaded) return;
      // Resume decision (Phase 10B): only when a valid saved record
      // exists AND the media proves seekable with a finite duration.
      if (kind !== 'live' && ctx.resumeStore && typeof controller.getPositionInfo === 'function') {
        let record = null;
        try {
          record = ctx.resumeStore.get(
            kind === 'vod'
              ? { contentType: 'vod', providerId: item.streamId }
              : { contentType: 'series-episode', providerId: item.episodeId, seriesId: item.seriesId, episodeId: item.episodeId },
          );
        } catch {
          record = null;
        }
        if (record) {
          // Metadata (duration/seekable) arrives after setSource(): wait
          // for it before deciding, otherwise the prompt is unreachable.
          await waitForSeekable(controller);
          if (aborted) return;
          if (shouldOfferResume(record, controller.getPositionInfo())) {
            showResumePrompt(record);
            return;
          }
        }
      }
      await controller.play();
    } catch {
      // Controller state already carries the safe error; the snapshot
      // subscription renders it. Swallow here to avoid an unhandled
      // rejection from a user action the UI has already reflected.
    }
  }

  function togglePlayPause() {
    if (!controller) return;
    const state = controller.getState();
    if (state === PlaybackState.PLAYING || state === PlaybackState.BUFFERING) {
      controller.pause();
    } else if (state === PlaybackState.READY || state === PlaybackState.PAUSED) {
      void controller.play().catch(() => {});
    }
    // LOADING/IDLE/ENDED/ERROR/STOPPED: safe no-op (Retry/Sign-in own those).
  }

  function activateControl(element) {
    const action = element?.dataset?.action;
    if (action === 'ch-prev') handleZapPrevious();
    else if (action === 'ch-next') handleZap(1);
    else if (action === 'mini-guide') openMiniGuide();
    else if (action === 'mini-guide-select') {
      const streamId = element?.dataset?.streamId;
      closeMiniGuide();
      const result = zapSelect(zap, streamId);
      if (result.changed) {
        zap = result.state;
        void switchTo(zapCurrentId(zap));
      }
    } else if (action === 'open-audio') openMenu('audio');
    else if (action === 'open-subtitles') openMenu('subtitles');
    else if (action === 'menu-select') {
      const trackId = element?.dataset?.trackId;
      if (menuOpen === 'audio') controller?.selectAudioTrack(trackId);
      else if (menuOpen === 'subtitles') controller?.selectTextTrack(trackId === '__off__' ? null : trackId);
      closeMenu();
    } else if (action === 'next-episode') void openNextEpisode();
    else if (action === 'resume-continue') {
      const record = pendingResume;
      hideResumePrompt();
      if (record && controller) {
        controller.seekTo(record.positionSeconds);
      }
      void controller?.play().catch(() => {});
      if (record) showOverlay();
    } else if (action === 'resume-restart') {
      const record = pendingResume;
      hideResumePrompt();
      if (record) {
        try {
          ctx.resumeStore?.remove(record.key);
        } catch {
          /* best-effort */
        }
      }
      void controller?.play().catch(() => {});
    } else if (action === 'toggle' || action === 'seek-toggle') togglePlayPause();
    else if (action === 'stop') controller?.stop();
    else if (action === 'retry') void openAndPlay();
    else if (action === 'back') {
      controller?.stop();
      ctx.goBack();
    } else if (action === 'signin') {
      controller?.stop();
      ctx.xtreamSession.logout();
      ctx.clearBrowseState?.();
      ctx.replace('login');
    }
  }

  function onKeydown(event) {
    if (aborted) return;
    const action = normalizeKey(event);
    if (!action) return;

    // Live zapping keys (official Channel Up/Down codes where the remote
    // has them; marked candidate codes in keys.js until device check).
    if (isLiveKind && !miniGuideOpen && !menuOpen && !resumeVisible && !overlayHidden) {
      if (action === ACTIONS.CHANNEL_UP) {
        event.preventDefault();
        if (!event.repeat) handleZap(1);
        showOverlay();
        return;
      }
      if (action === ACTIONS.CHANNEL_DOWN) {
        event.preventDefault();
        if (!event.repeat) handleZap(-1);
        showOverlay();
        return;
      }
    }

    // Mini guide owns keys while open (bounded list navigation).
    if (miniGuideOpen) {
      if (action === ACTIONS.BACK) {
        event.preventDefault();
        if (!event.repeat) closeMiniGuide();
        return;
      }
      if (action === ACTIONS.UP || action === ACTIONS.DOWN) {
        event.preventDefault();
        const delta = action === ACTIONS.DOWN ? 1 : -1;
        const next = Math.min(Math.max(0, miniGuideFocus + delta), Math.max(0, liveChannels.length - 1));
        if (next !== miniGuideFocus) {
          miniGuideFocus = next;
          renderMiniGuide();
          ctx.focusManager.focusById(`mini-guide-${miniGuideFocus}`);
        }
        return;
      }
      if (action === ACTIONS.ENTER) {
        event.preventDefault();
        const btn = miniGuideItems.find((b) => b.id === `mini-guide-${miniGuideFocus}`);
        if (btn) activateControl(btn);
        return;
      }
      if (action === ACTIONS.LEFT || action === ACTIONS.RIGHT) {
        event.preventDefault();
        return;
      }
    }

    if (overlayHidden) {
      if (action === ACTIONS.BACK) {
        // Exit still works from behind the hidden overlay.
        event.preventDefault();
        controller?.stop();
        ctx.goBack();
        return;
      }
      // First press just wakes the overlay — never activates anything.
      event.preventDefault();
      showOverlay();
      return;
    }

    if (menuOpen) {
      if (action === ACTIONS.BACK) {
        event.preventDefault();
        if (!event.repeat) closeMenu();
        return;
      }
      if (shouldSuppressKeyRepeat(event, action)) {
        event.preventDefault();
        return;
      }
      if (action === ACTIONS.UP || action === ACTIONS.DOWN) {
        event.preventDefault();
        focusMenuItem(menuFocusIndex + (action === ACTIONS.DOWN ? 1 : -1));
        return;
      }
      if (action === ACTIONS.ENTER) {
        event.preventDefault();
        const btn = menuItems[menuFocusIndex];
        if (btn) activateControl(btn);
        else closeMenu();
        return;
      }
      if (action === ACTIONS.LEFT || action === ACTIONS.RIGHT) {
        event.preventDefault();
        showOverlay();
        return;
      }
      // Media play/pause keys fall through: playback continues behind menus.
    } else if (shouldSuppressKeyRepeat(event, action)) {
      event.preventDefault();
      return;
    }

    if (action === ACTIONS.BACK) {
      event.preventDefault();
      controller?.stop();
      ctx.goBack();
      return;
    }
    if (action === ACTIONS.PLAY || action === ACTIONS.PAUSE || action === ACTIONS.PLAY_PAUSE) {
      event.preventDefault();
      togglePlayPause();
      showOverlay();
      return;
    }
    if (action === ACTIONS.ENTER) {
      event.preventDefault();
      const focused = controlsInOrder().find((btn) => btn.id === focusedId);
      if (focused) activateControl(focused);
      showOverlay();
      return;
    }
    if (action === ACTIONS.LEFT || action === ACTIONS.RIGHT) {
      event.preventDefault();
      if (focusedId === 'player-seek' && controller) {
        controller.seekBy(action === ACTIONS.LEFT ? -PLAYER_SEEK_STEP_SECONDS : PLAYER_SEEK_STEP_SECONDS);
        showOverlay();
      } else {
        moveFocus(action === ACTIONS.LEFT ? -1 : 1);
        showOverlay();
      }
      return;
    }
    if (action === ACTIONS.UP || action === ACTIONS.DOWN) {
      event.preventDefault();
      moveFocus(action === ACTIONS.DOWN ? 1 : -1);
      showOverlay();
    }
  }

  function onPointerActivity() {
    if (aborted) return;
    if (overlayHidden) showOverlay();
    else scheduleHide();
  }

  return {
    el: root,
    mount() {
      aborted = false;
      abort = new AbortController();
      const { signal } = abort;
      document.addEventListener('keydown', onKeydown, { signal });
      root.addEventListener('pointermove', onPointerActivity, { signal });
      root.addEventListener('mouseover', onPointerActivity, { signal });
      controls.addEventListener(
        'click',
        (event) => {
          const btn = event.target?.closest?.('[data-action]');
          if (btn && !btn.disabled && !btn.hidden) {
            focusControl(btn);
            activateControl(btn);
            showOverlay();
          }
        },
        { signal },
      );
      root.addEventListener(
        'click',
        (event) => {
          const btn = event.target?.closest?.('[data-action]');
          if (btn && (menuPanel.contains(btn) || resumePanel.contains(btn))) {
            activateControl(btn);
          }
        },
        { signal },
      );
      seekBtn.addEventListener(
        'click',
        (event) => {
          event.stopPropagation();
          focusControl(seekBtn);
          showOverlay();
          // Pointer users expect clicking the track to seek there (8.5).
          const rect = seekBtn.getBoundingClientRect?.();
          if (rect && rect.width > 0 && controller && typeof controller.getPositionInfo === 'function') {
            const info = controller.getPositionInfo();
            const target = seekTargetFromPointerRatio(
              (event.clientX - rect.left) / rect.width,
              info.durationSeconds,
            );
            if (target !== null) controller.seekTo(target);
          }
        },
        { signal },
      );

      ctx.focusManager.setSuspended(true);

      const element = adapter?.getElement?.();
      if (element) surface.append(element);

      if (!controller) {
        centerStatus.textContent = '';
        errorText.textContent = 'Playback is unavailable.';
        center.classList.add('is-visible');
        focusedId = toggleBtn.id;
        ctx.focusManager.setFocus(toggleBtn);
        return;
      }
      liveBadge.hidden = !isLiveKind;
      if (isLiveKind) void loadLiveChannels();

      // Watch history (identity + display text only; no URLs saved).
      try {
        if (kind === 'live') {
          ctx.historyStore?.record({ contentType: 'live', providerId: channel?.streamId, title: channel?.name });
        } else if (kind === 'vod') {
          ctx.historyStore?.record({ contentType: 'vod', providerId: item?.streamId, title: item?.title });
        } else {
          ctx.historyStore?.record({
            contentType: 'series-episode',
            providerId: item?.episodeId,
            seriesId: item?.seriesId,
            episodeId: item?.episodeId,
            seasonNumber: item?.seasonNumber,
            episodeNum: item?.episodeNum,
            title: item?.title,
            seriesTitle,
          });
        }
      } catch {
        /* history is optional */
      }
      unsubscribeSnapshots = controller.subscribe(renderState);
      if (typeof controller.subscribeProgress === 'function') {
        unsubscribeProgress = controller.subscribeProgress(renderProgress);
      }
      if (typeof controller.subscribeTracks === 'function') {
        unsubscribeTracks = controller.subscribeTracks(() => {
          if (!menuOpen) return;
          const prev = menuFocusIndex;
          renderMenu();
          focusMenuItem(prev);
        });
      }
      renderState(controller.getSnapshot());
      if (typeof controller.getPositionInfo === 'function') {
        renderProgress(controller.getPositionInfo());
      }
      focusControl(toggleBtn.hidden || toggleBtn.disabled ? backBtn : toggleBtn);
      void openAndPlay();
      // Optional EPG line (live only): fetched in the background and
      // rendered only when real programme data exists — playback is
      // never gated on it and failures stay silent here.
      if (kind === 'live' && typeof ctx.epgService?.getChannelGuide === 'function') {
        void ctx.epgService
          .getChannelGuide(channel)
          .then(() => {
            if (aborted) return;
            progressTicker?.refresh(); // show progress as soon as the cache fills
            const nowNext = ctx.epgService.getNowNextForChannel(channel);
            if (nowNext?.current) {
              programmeLine.textContent = `Now: ${nowNext.current.title}${nowNext.next ? ` · Next: ${nowNext.next.title}` : ''}`;
              programmeLine.hidden = false;
            }
          })
          .catch(() => {});
      }
    },
    unmount() {
      aborted = true;
      cancelHideTimer();
      abort?.abort();
      abort = null;
      unsubscribeSnapshots?.();
      unsubscribeSnapshots = null;
      unsubscribeProgress?.();
      unsubscribeProgress = null;
      unsubscribeTracks?.();
      unsubscribeTracks = null;
      menuOpen = null;
      channelEpoch += 1;
      stopProgressTicker();
      miniGuideOpen = false;
      miniGuideItems = [];
      liveChannels = [];
      zap = createZapState([], null);
      pendingZapId = null;
      hideResumePrompt();
      // Stop first, then detach the adapter-owned element: no audio or
      // video may outlive this screen.
      service?.stop();
      adapter?.getElement?.()?.remove?.();
      ctx.focusManager.setSuspended(false);
      focusedId = null;
      overlayHidden = false;
    },
    onActivate(targetEl) {
      // Retained for compatibility if the manager is ever unsuspended
      // underneath us; normal input goes through onKeydown/clicks.
      activateControl(targetEl);
    },
  };
}
