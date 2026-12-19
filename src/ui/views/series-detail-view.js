// Series detail screen (Phase 3 browsing; Phase 7 episode playback).
//
// Loads normalized `get_series_info` through the session repository:
// series metadata + season selector + a windowed episode list (at
// most 40 rendered at a time, paged via Previous/Next so every
// episode is reachable). Selecting an episode routes to the shared
// player with only stable identity metadata (series/season/episode
// ids + container) — never a URL. Selected season/episode persist in
// browse-state and are restored (with focus) on return from the
// player. Uses the global FocusManager; Back pops to the Series
// browse screen (which restores its saved position).

import { createArtwork } from '../components/artwork.js';

const MAX_EPISODES_RENDERED = 40;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * Errors that mean "there is no valid session — sign in again" rather
 * than "try the same request again" (Phase 3.4, R-02).
 *
 * `NOT_CONNECTED` is produced in exactly two places in xtream-session
 * (`refresh()` guard and `requireCredentials()`), and both mean the
 * same thing: no connected session with credentials in memory (never
 * signed in, logged out, or reset after an auth failure). Transient
 * transport problems never use this code — they are NETWORK/TIMEOUT
 * from the client — so classifying NOT_CONNECTED here cannot force a
 * re-login after an ordinary network interruption, and offering Retry
 * for it could only loop on requireCredentials(). This matches the
 * browse view's existing classification of the same codes.
 */
export function isAuthRecoveryError(err) {
  return (
    err?.code === 'AUTH_FAILED' ||
    err?.code === 'ACCOUNT_EXPIRED' ||
    err?.code === 'NOT_CONNECTED'
  );
}

/**
 * Bounded episode window (Phase 7 F3): at most `windowSize` episode
 * buttons exist in the DOM; paging buttons move the window so every
 * episode stays reachable without an unbounded DOM list.
 */
export function computeEpisodeWindow(totalItems, startIndex, windowSize = 40) {
  const total = Math.max(0, Math.trunc(totalItems) || 0);
  const size = Math.max(1, Math.trunc(windowSize) || 40);
  if (total === 0) return { start: 0, end: 0, hasPrev: false, hasNext: false };
  let start = Math.floor(Math.max(0, Math.trunc(startIndex) || 0) / size) * size;
  if (start >= total) start = Math.floor((total - 1) / size) * size;
  const end = Math.min(total, start + size);
  return { start, end, hasPrev: start > 0, hasNext: end < total };
}

/** Restore the previously selected season by stable identity (number, then name). */
export function resolveRestoredSeasonIndex(seasons, saved) {
  if (!Array.isArray(seasons) || seasons.length === 0) return 0;
  if (saved?.seasonNumber !== null && saved?.seasonNumber !== undefined) {
    const idx = seasons.findIndex((s) => Number(s.seasonNumber) === Number(saved.seasonNumber));
    if (idx >= 0) return idx;
  }
  if (typeof saved?.seasonName === 'string' && saved.seasonName !== '') {
    const idx = seasons.findIndex((s) => s.name === saved.seasonName);
    if (idx >= 0) return idx;
  }
  return 0;
}

export function findEpisodeIndex(season, episodeId) {
  if (!season || episodeId === null || episodeId === undefined) return -1;
  return (season.episodes ?? []).findIndex((ep) => String(ep.episodeId) === String(episodeId));
}

/**
 * Flattened queue of episodes after `currentEpisodeId` across season
 * boundaries (Phase 7/10B). Seasons/episodes are already normalized
 * and sorted; unknown current id yields an empty queue (never guessed).
 * Each entry is a plain playback snapshot (identity metadata only).
 */
export function buildNextEpisodeQueue(seasons, seriesId, currentEpisodeId) {
  if (!Array.isArray(seasons) || currentEpisodeId === null || currentEpisodeId === undefined) return [];
  const flat = [];
  for (const season of seasons) {
    for (const episode of season.episodes ?? []) {
      flat.push({
        seriesId: String(seriesId),
        seasonNumber: season.seasonNumber,
        seasonName: season.name,
        episodeId: episode.episodeId,
        episodeNum: episode.episodeNum,
        title: episode.title,
        containerExtension: episode.containerExtension,
      });
    }
  }
  const idx = flat.findIndex((e) => String(e.episodeId) === String(currentEpisodeId));
  return idx >= 0 ? flat.slice(idx + 1) : [];
}

function metaRow(label, value) {
  const li = el('li', 'diag-row');
  li.append(
    el('span', 'diag-row__label', label),
    el('span', 'diag-row__value', String(value ?? 'unknown')),
  );
  return li;
}

export function createSeriesDetailView(ctx) {
  const seriesId = String(ctx.routeParams?.seriesId ?? '');
  const routeTitle = typeof ctx.routeParams?.title === 'string' ? ctx.routeParams.title : 'Series';

  const root = el('section', 'view view--series-detail');
  const artwork = createArtwork({ className: 'detail-artwork--poster' });
  const heading = el('h1', 'view__heading view__heading--small', routeTitle);
  const metaList = el('ul', 'diag-list detail-meta');
  const status = el('p', 'login-status', 'Loading series…');
  const seasonsBox = el('div', 'season-list');
  const episodesBox = el('div', 'episode-list');
  const episodeNote = el('p', 'episode-note', '');

  const backBtn = el('button', 'login-btn', 'Back');
  backBtn.type = 'button';
  backBtn.id = 'series-detail-back';
  backBtn.dataset.focusable = '';
  backBtn.dataset.action = 'back';
  const retryBtn = el('button', 'login-btn', 'Retry');
  retryBtn.type = 'button';
  retryBtn.id = 'series-detail-retry';
  retryBtn.dataset.focusable = '';
  retryBtn.dataset.action = 'retry';
  retryBtn.hidden = true;
  const signinBtn = el('button', 'login-btn login-btn--primary', 'Sign in again');
  signinBtn.type = 'button';
  signinBtn.id = 'series-detail-signin';
  signinBtn.dataset.focusable = '';
  signinBtn.dataset.action = 'signin';
  signinBtn.hidden = true;

  const side = el('div', 'detail-side');
  side.append(heading, metaList, status, retryBtn, signinBtn, backBtn);
  const seasonsPane = el('div', 'detail-pane');
  seasonsPane.append(el('p', 'detail-pane__label', 'Seasons'), seasonsBox);
  const episodesPane = el('div', 'detail-pane detail-pane--wide');
  episodesPane.append(el('p', 'detail-pane__label', 'Episodes'), episodesBox, episodeNote);
  const layout = el('div', 'detail-layout detail-layout--series');
  layout.append(artwork.el, side, seasonsPane, episodesPane);
  root.append(layout);

  let aborted = false;
  let detail = null;
  let selectedSeasonIndex = 0;
  let episodeWindowStart = 0;

  const detailStateKey = `series-detail:${seriesId}`;

  function savedDetailState() {
    try {
      return ctx.browseState?.get(detailStateKey) ?? {};
    } catch {
      return {};
    }
  }

  function saveDetailState(patch) {
    try {
      ctx.browseState?.set(detailStateKey, patch);
    } catch {
      /* persistence is best-effort */
    }
  }

  function renderSeasons() {
    seasonsBox.replaceChildren();
    (detail?.seasons ?? []).forEach((season, index) => {
      const btn = el('button', 'season-btn', season.name);
      btn.type = 'button';
      btn.id = `series-season-${index}`;
      btn.dataset.focusable = '';
      btn.dataset.seasonIndex = String(index);
      btn.classList.toggle('is-active', index === selectedSeasonIndex);
      seasonsBox.append(btn);
    });
  }

  function renderEpisodes() {
    episodesBox.replaceChildren();
    const season = detail?.seasons?.[selectedSeasonIndex];
    if (!season || season.episodes.length === 0) {
      episodeWindowStart = 0;
      episodeNote.textContent = 'No episodes listed for this season.';
      return;
    }
    const win = computeEpisodeWindow(season.episodes.length, episodeWindowStart, MAX_EPISODES_RENDERED);
    episodeWindowStart = win.start;

    if (win.hasPrev) {
      const prevBtn = el('button', 'episode-btn episode-pager-btn', 'Previous episodes');
      prevBtn.type = 'button';
      prevBtn.id = 'series-episodes-prev';
      prevBtn.dataset.focusable = '';
      prevBtn.dataset.action = 'episodes-prev';
      episodesBox.append(prevBtn);
    }

    for (let idx = win.start; idx < win.end; idx += 1) {
      const episode = season.episodes[idx];
      const label = [episode.episodeNum ? `E${episode.episodeNum}` : '', episode.title, episode.duration]
        .filter(Boolean)
        .join(' · ');
      const btn = el('button', 'episode-btn', label);
      btn.type = 'button';
      btn.id = `series-episode-${idx}`;
      btn.dataset.focusable = '';
      btn.dataset.action = 'episode';
      btn.dataset.episodeIndex = String(idx);
      btn.dataset.episodeId = String(episode.episodeId);
      episodesBox.append(btn);
    }

    if (win.hasNext) {
      const nextBtn = el('button', 'episode-btn episode-pager-btn', 'Next episodes');
      nextBtn.type = 'button';
      nextBtn.id = 'series-episodes-next';
      nextBtn.dataset.focusable = '';
      nextBtn.dataset.action = 'episodes-next';
      episodesBox.append(nextBtn);
    }

    episodeNote.textContent =
      season.episodes.length > win.end - win.start
        ? `Showing episodes ${win.start + 1}–${win.end} of ${season.episodes.length}.`
        : '';
  }

  function renderDetail() {
    const info = detail?.info;
    heading.textContent = info?.title ?? routeTitle;
    artwork.set(info?.posterUrl ?? info?.backdropUrl ?? null, heading.textContent);
    const rows = [];
    if (info?.releaseDate) rows.push(metaRow('Release date', info.releaseDate));
    if (info?.rating) rows.push(metaRow('Rating', info.rating));
    if (info?.genre) rows.push(metaRow('Genre', info.genre));
    if (info?.status) rows.push(metaRow('Status', info.status));
    if (info?.plot) rows.push(metaRow('Plot', info.plot));
    metaList.replaceChildren(...rows);
    // Restore the previously selected season/episode by stable identity
    // (Phase 7 F1) instead of always resetting to season zero.
    const saved = savedDetailState();
    selectedSeasonIndex = resolveRestoredSeasonIndex(detail?.seasons ?? [], saved);
    const restoredEpisodeIndex = findEpisodeIndex(detail?.seasons?.[selectedSeasonIndex], saved.episodeId);
    episodeWindowStart =
      restoredEpisodeIndex >= 0
        ? computeEpisodeWindow(detail.seasons[selectedSeasonIndex].episodes.length, restoredEpisodeIndex, MAX_EPISODES_RENDERED).start
        : 0;
    renderSeasons();
    renderEpisodes();
  }

  function focusEpisode(index) {
    backBtn.removeAttribute('data-autofocus');
    return ctx.focusManager.focusById(`series-episode-${index}`);
  }

  function focusSeason(index) {
    // Single autofocus owner at any time: Back owns it only while there
    // is nothing else to focus; a selected season owns focus afterwards.
    backBtn.removeAttribute('data-autofocus');
    if (!ctx.focusManager.focusById(`series-season-${index}`)) {
      backBtn.dataset.autofocus = '';
      ctx.focusManager.refresh();
    }
  }

  async function load({ force = false } = {}) {
    status.textContent = 'Loading series…';
    status.classList.remove('is-error');
    retryBtn.hidden = true;
    signinBtn.hidden = true;
    try {
      detail = await ctx.xtreamSession.loadSeriesDetail(seriesId, { force });
      if (aborted) return;
      renderDetail();
      status.textContent = '';
      const restoredIndex = findEpisodeIndex(detail?.seasons?.[selectedSeasonIndex], savedDetailState().episodeId);
      if (restoredIndex >= 0 && focusEpisode(restoredIndex)) {
        // Returning/refreshing with a remembered episode: focus it.
      } else if ((detail?.seasons ?? []).length > 0) {
        focusSeason(selectedSeasonIndex);
      } else {
        backBtn.dataset.autofocus = '';
        ctx.focusManager.refresh();
      }
    } catch (err) {
      if (aborted) return;
      detail = null;
      seasonsBox.replaceChildren();
      episodesBox.replaceChildren();
      episodeNote.textContent = '';
      metaList.replaceChildren();
      const needsSignIn = isAuthRecoveryError(err);
      if (needsSignIn) {
        status.textContent = 'Your sign-in has expired or was rejected by the server.';
      } else {
        status.textContent = err?.message || 'Could not load this series.';
      }
      status.classList.add('is-error');
      // Auth-recovery failures offer Sign in again (Retry could only
      // loop on NOT_CONNECTED now that the session has been reset);
      // ordinary network/timeout failures keep Retry.
      signinBtn.hidden = !needsSignIn;
      retryBtn.hidden = needsSignIn;
      ctx.focusManager.refresh({ focusId: needsSignIn ? 'series-detail-signin' : 'series-detail-retry' });
    }
  }

  return {
    el: root,
    mount() {
      aborted = false;
      backBtn.dataset.autofocus = '';
      ctx.focusManager.refresh();
      void load();
    },
    unmount() {
      aborted = true;
      metaList.replaceChildren();
      seasonsBox.replaceChildren();
      episodesBox.replaceChildren();
    },
    onActivate(targetEl) {
      const action = targetEl?.dataset?.action;
      if (action === 'back') {
        ctx.goBack();
        return;
      }
      if (action === 'retry') {
        void load({ force: true });
        return;
      }
      if (action === 'signin') {
        ctx.xtreamSession.logout();
        ctx.clearBrowseState?.();
        ctx.replace('login');
        return;
      }
      if (action === 'episodes-next' || action === 'episodes-prev') {
        const season = detail?.seasons?.[selectedSeasonIndex];
        if (!season) return;
        episodeWindowStart =
          action === 'episodes-next'
            ? episodeWindowStart + MAX_EPISODES_RENDERED
            : Math.max(0, episodeWindowStart - MAX_EPISODES_RENDERED);
        renderEpisodes();
        focusEpisode(episodeWindowStart);
        return;
      }
      if (action === 'episode') {
        const season = detail?.seasons?.[selectedSeasonIndex];
        const idx = Number(targetEl?.dataset?.episodeIndex);
        const episode = season?.episodes?.[idx];
        // Identity guard: the clicked button must still point at the
        // same episodeId it was rendered with (no stale closures).
        if (!episode || String(episode.episodeId) !== targetEl?.dataset?.episodeId) return;
        saveDetailState({
          seasonNumber: season.seasonNumber,
          seasonName: season.name,
          episodeId: episode.episodeId,
          episodeIndex: idx,
        });
        ctx.navigate('player', {
          kind: 'series-episode',
          seriesTitle: detail?.info?.title ?? routeTitle,
          episode: {
            seriesId,
            seasonNumber: season.seasonNumber,
            seasonName: season.name,
            episodeId: episode.episodeId,
            episodeNum: episode.episodeNum,
            title: episode.title,
            containerExtension: episode.containerExtension,
          },
          nextQueue: buildNextEpisodeQueue(detail?.seasons ?? [], seriesId, episode.episodeId),
        });
        return;
      }
      const seasonIndex = targetEl?.dataset?.seasonIndex;
      if (seasonIndex !== undefined) {
        selectedSeasonIndex = Number(seasonIndex);
        episodeWindowStart = 0;
        const season = detail?.seasons?.[selectedSeasonIndex];
        saveDetailState({
          seasonNumber: season?.seasonNumber ?? null,
          seasonName: season?.name ?? null,
          episodeId: null,
          episodeIndex: -1,
        });
        renderSeasons();
        renderEpisodes();
        focusSeason(selectedSeasonIndex);
      }
    },
  };
}
