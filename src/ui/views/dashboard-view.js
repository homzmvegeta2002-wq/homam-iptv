// Post-login dashboard (Phase 2; restructured in Phase 12 to the owner's
// reference composition: top nav with search/refresh/settings, three
// large content cards with the Movies card highlighted red, a small
// Favorites/Playlists row, a right-hand Continue Watching panel and a
// footer with playlist/expiry/clock).
//
// Functional mapping (no fake controls): Live TV/Movies/Series/TV Guide
// navigate to real views; Refresh re-fetches the account; Settings opens
// the Settings screen; Search opens Live TV browsing (the only search
// surface that exists) and is labelled accordingly; the account block
// replaces the reference's trial/upgrade purchase UI (no purchase system
// exists); Favorites/Playlists render honest disabled states because no
// such feature exists yet. Continue Watching resumes/removes real resume
// records. Credentials are never displayed; the server appears as host
// only. Text is rendered with textContent only.

import { formatPlaybackTime } from '../../playback/playback-seek.js';
import { formatDateTimeInZone, formatTimeInZone } from '../../data/epg-time.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

// Minimal original icon set (24x24 stroke paths).
const ICON_PATHS = Object.freeze({
  live: ['M3 7h18v11H3z', 'M8 7V5h8v2', 'M10 11l4 2.5-4 2.5z'],
  movies: ['M3 6h18v12H3z', 'M7 6v12', 'M17 6v12', 'M3 10h4', 'M17 10h4', 'M3 14h4', 'M17 14h4'],
  series: ['M3 8h18v10H3z', 'M3 8l3-4', 'M9 8l3-4', 'M15 8l3-4', 'M10 11l4 2.5-4 2.5z'],
  search: ['M10 4a6 6 0 1 0 0 12a6 6 0 0 0 0-12z', 'M15 15l5 5'],
  settings: ['M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8z', 'M12 2v3', 'M12 19v3', 'M2 12h3', 'M19 12h3', 'M4.9 4.9l2.1 2.1', 'M17 17l2.1 2.1', 'M19.1 4.9L17 7', 'M7 17l-2.1 2.1'],
  refresh: ['M20 12a8 8 0 1 1-2.3-5.7', 'M20 4v5h-5'],
  heart: ['M12 20s-7-4.5-7-9.5A4 4 0 0 1 12 7a4 4 0 0 1 7 3.5C19 15.5 12 20 12 20z'],
  layers: ['M12 3l9 5-9 5-9-5z', 'M3 13l9 5 9-5', 'M3 17l9 5 9-5'],
  clock: ['M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18z', 'M12 7v5l3 2'],
});

function icon(name, className = 'dash-icon') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('stroke-linecap', 'round');
  for (const d of ICON_PATHS[name] ?? []) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function formatDatePart(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return 'Not provided by server';
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? 'Not provided by server' : d.toISOString().slice(0, 10);
}

function serverHost(serverUrl) {
  try {
    return new URL(serverUrl).host;
  } catch {
    return serverUrl ?? 'unknown';
  }
}

export function createDashboardView(ctx) {
  const root = el('section', 'view view--dashboard view--dash-ref');
  const bg = el('div', 'dash-bg');
  bg.setAttribute('aria-hidden', 'true');

  // --- Top navigation ---------------------------------------------------------
  const brandLogo = el('img', 'dash-brand-logo');
  brandLogo.src = 'assets/brand/logo-horizontal.svg';
  brandLogo.alt = 'HOMAM IPTV PRO';
  const brand = el('div', 'dash-brand');
  brand.append(brandLogo);

  function navButton(id, label, action, { circular = false, autofocus = false } = {}) {
    const btn = el('button', circular ? 'dash-circle-btn' : 'dash-search');
    btn.type = 'button';
    btn.id = id;
    btn.dataset.focusable = '';
    btn.dataset.action = action;
    if (autofocus) btn.dataset.autofocus = '';
    if (circular) {
      btn.setAttribute('aria-label', label);
      btn.append(icon(action === 'refresh' ? 'refresh' : 'settings'));
    } else {
      btn.append(icon('search'), el('span', '', label));
    }
    return btn;
  }

  const searchBtn = navButton('dash-search', 'Search', 'search');
  const refreshIconBtn = navButton('dash-refresh-icon', 'Refresh', 'refresh', { circular: true });
  const settingsIconBtn = navButton('dash-settings-icon', 'Settings', 'settings', { circular: true });
  const searchRow = el('div', 'dash-search-row');
  searchRow.append(searchBtn, refreshIconBtn, settingsIconBtn);

  const dot = el('span', 'dash-dot');
  const statusLine = el('div', 'dash-connection');
  statusLine.append(dot, el('span', '', 'Connected'));
  const trialBlock = el('div', 'dash-trial');
  const expiryText = el('span', 'dash-trial-days', '');
  trialBlock.append(el('span', 'dash-trial-label', 'Account'), expiryText);
  const accountBtn = el('button', 'dash-upgrade');
  accountBtn.type = 'button';
  accountBtn.id = 'dash-account';
  accountBtn.dataset.focusable = '';
  accountBtn.dataset.action = 'settings';
  accountBtn.append(icon('settings'), el('span', '', 'Account'));
  const statusRight = el('div', 'dash-status');
  statusRight.append(trialBlock, accountBtn, statusLine);

  const top = el('header', 'dash-top');
  top.append(brand, searchRow, statusRight);

  // --- Main cards ----------------------------------------------------------------
  function bigCard(id, action, iconName, title, subtitle, { accent = false, autofocus = false } = {}) {
    const card = el('button', accent ? 'dash-card dash-card--accent' : 'dash-card');
    card.type = 'button';
    card.id = id;
    card.dataset.focusable = '';
    card.dataset.action = action;
    if (autofocus) card.dataset.autofocus = '';
    card.append(
      el('span', 'dash-card-updated', 'Last updated: just now'),
      icon(iconName, 'dash-card-icon'),
      el('span', 'dash-card-title', title),
      el('span', 'dash-card-sub', subtitle),
    );
    return card;
  }

  const liveCard = bigCard('dash-live', 'live', 'live', 'Live TV', '', { autofocus: true });
  const moviesCard = bigCard('dash-movies', 'movies', 'movies', 'Movies', '', { accent: true });
  const seriesCard = bigCard('dash-series', 'series', 'series', 'Series', '');
  const cards = el('div', 'dash-cards');
  cards.append(liveCard, moviesCard, seriesCard);

  function smallCard(id, action, iconName, title, subtitle, { enabled = true } = {}) {
    const card = el('button', enabled ? 'dash-small-card' : 'dash-small-card is-disabled');
    card.type = 'button';
    card.id = id;
    if (enabled) {
      card.dataset.focusable = '';
      card.dataset.action = action;
    } else {
      card.setAttribute('aria-disabled', 'true');
      card.disabled = true;
    }
    card.append(icon(iconName, 'dash-small-icon'), el('span', 'dash-small-title', title), el('span', 'dash-small-sub', subtitle));
    return card;
  }

  let favoriteCount = 0;
  try {
    favoriteCount = ctx.favoritesStore?.list().length ?? 0;
  } catch {
    favoriteCount = 0;
  }
  const favoritesCard = smallCard(
    'dash-favorites',
    'favorites',
    'heart',
    'Favorites',
    favoriteCount > 0 ? `${favoriteCount} item${favoriteCount === 1 ? '' : 's'}` : 'Nothing saved yet',
    { enabled: true },
  );
  const playlistsCard = smallCard('dash-playlists', 'playlists', 'layers', 'Playlists', '1 Xtream account', { enabled: false });
  const smallRow = el('div', 'dash-small-row');
  smallRow.append(favoritesCard, playlistsCard);

  const footerPlaylist = el('span', 'dash-footer-line', '');
  const footerExpiry = el('span', 'dash-footer-line', '');
  const footerClock = el('div', 'dash-clock');
  const clockTime = el('span', 'dash-clock-time', '');
  const clockDate = el('span', 'dash-clock-date', '');
  const clockText = el('div', 'dash-clock-text');
  clockText.append(clockTime, clockDate);
  footerClock.append(icon('clock', 'dash-clock-icon'), clockText);
  const footerLeft = el('div', 'dash-footer-left');
  footerLeft.append(footerPlaylist, footerExpiry);
  const footer = el('footer', 'dash-footer');
  footer.append(footerLeft, footerClock);

  const main = el('div', 'dash-main');
  main.append(cards, smallRow, footer);

  // --- Continue Watching -----------------------------------------------------------
  const cwHeading = el('h2', 'dash-cw-title', 'Continue Watching');
  const cwSub = el('p', 'dash-cw-sub', "Let's Enjoy Watching Again.");
  const cwList = el('div', 'dash-cw-list');
  const cwViewAll = el('button', 'dash-cw-viewall', 'View All');
  cwViewAll.type = 'button';
  cwViewAll.dataset.focusable = '';
  cwViewAll.dataset.action = 'cw-view-all';
  const cwHeadRow = el('div', 'dash-cw-head');
  cwHeadRow.append(cwHeading, cwViewAll);
  const cwPanel = el('aside', 'dash-cw');
  cwPanel.append(cwHeadRow, cwSub, cwList);

  const body = el('div', 'dash-body');
  body.append(main, cwPanel);
  root.append(bg, top, body);

  let refreshing = false;
  let showAll = false;
  let mounted = false;

  function renderContinueWatching() {
    cwList.replaceChildren();
    let records = [];
    try {
      records = ctx.resumeStore?.list() ?? [];
    } catch {
      records = [];
    }
    if (records.length === 0) {
      cwList.append(el('p', 'dash-cw-empty', 'Nothing to continue yet.'));
      cwViewAll.hidden = true;
      return;
    }
    cwViewAll.hidden = false;
    cwViewAll.textContent = showAll ? 'Show Less' : 'View All';
    const visible = showAll ? records : records.slice(0, 4);
    for (const record of visible) {
      const item = el('div', 'dash-cw-item');
      const pct =
        record.durationSeconds && record.durationSeconds > 0
          ? Math.min(100, Math.round((record.positionSeconds / record.durationSeconds) * 100))
          : 0;
      const thumb = el('div', 'dash-cw-thumb', (record.title ?? '?').slice(0, 2).toUpperCase());
      const info = el('div', 'dash-cw-info');
      const meta = [
        record.contentType === 'series-episode'
          ? `Season ${record.seasonNumber ?? '?'} . Episode ${record.episodeNum ?? '?'}`
          : 'Movie',
        record.durationSeconds
          ? `${Math.max(0, Math.round((record.durationSeconds - record.positionSeconds) / 60))}m left`
          : formatPlaybackTime(record.positionSeconds),
      ].join(' · ');
      info.append(
        el('span', 'dash-cw-item-title', record.title ?? record.providerId),
        el('span', 'dash-cw-item-meta', meta),
      );
      const bar = el('span', 'dash-cw-bar');
      const fill = el('span', 'dash-cw-fill');
      fill.style.width = `${pct}%`;
      bar.append(fill);
      info.append(bar);
      const resumeBtn = el('button', 'dash-cw-open');
      resumeBtn.type = 'button';
      resumeBtn.dataset.focusable = '';
      resumeBtn.dataset.action = 'cw-resume';
      resumeBtn.dataset.cwKey = record.key;
      resumeBtn.setAttribute('aria-label', `Resume ${record.title ?? record.providerId}`);
      const removeBtn = el('button', 'dash-cw-remove', '✕');
      removeBtn.type = 'button';
      removeBtn.dataset.focusable = '';
      removeBtn.dataset.action = 'cw-remove';
      removeBtn.dataset.cwKey = record.key;
      removeBtn.setAttribute('aria-label', `Remove ${record.title ?? record.providerId}`);
      item.append(thumb, info, resumeBtn, removeBtn);
      cwList.append(item);
    }
  }

  function render() {
    const state = ctx.xtreamSession.getState();
    const account = state.account ?? {};
    const categories = state.categories ?? { live: [], vod: [], series: [] };

    liveCard.querySelector('.dash-card-sub').textContent = `${categories.live.length} Categories`;
    moviesCard.querySelector('.dash-card-sub').textContent = `${categories.vod.length} Categories`;
    seriesCard.querySelector('.dash-card-sub').textContent = `${categories.series.length} Categories`;

    expiryText.textContent = account.expDateMs ? `Expires ${formatDatePart(account.expDateMs)}` : 'No expiry reported';
    dot.classList.toggle('is-off', !ctx.xtreamSession.isConnected());

    footerPlaylist.textContent = `Playlist: ${serverHost(state.credentials?.serverUrl)}`;
    footerExpiry.textContent = `Expiration: ${formatDatePart(account.expDateMs)}`;
    const now = Date.now();
    clockTime.textContent = formatTimeInZone(now);
    clockDate.textContent = formatDateTimeInZone(now).split(' ')[0];

    renderContinueWatching();
  }

  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    try {
      await ctx.xtreamSession.refresh();
      if (mounted) render();
    } catch (err) {
      if (err?.code === 'AUTH_FAILED' || err?.code === 'ACCOUNT_EXPIRED') {
        ctx.xtreamSession.logout();
        ctx.clearBrowseState?.();
        ctx.replace('login');
        return;
      }
      // Non-auth failure: keep the screen; the account data is intact.
    } finally {
      refreshing = false;
    }
  }

  function resumeRecord(key) {
    try {
      return (ctx.resumeStore?.list() ?? []).find((r) => r.key === key) ?? null;
    } catch {
      return null;
    }
  }

  return {
    el: root,
    mount() {
      mounted = true;
      render();
      ctx.focusManager.refresh();
    },
    unmount() {
      mounted = false;
      cwList.replaceChildren();
    },
    onActivate(targetEl) {
      const action = targetEl?.dataset?.action;
      if (action === 'refresh') {
        void refresh();
        return;
      }
      if (action === 'settings') {
        ctx.navigate('settings');
        return;
      }
      if (action === 'favorites') {
        ctx.navigate('favorites');
        return;
      }
      if (action === 'search') {
        ctx.navigate('search');
        return;
      }
      if (action === 'live') {
        ctx.navigate('live');
        return;
      }
      if (action === 'movies') {
        ctx.navigate('movies');
        return;
      }
      if (action === 'series') {
        ctx.navigate('series');
        return;
      }
      if (action === 'cw-view-all') {
        showAll = !showAll;
        renderContinueWatching();
        ctx.focusManager.refresh({ focusId: 'dash-cw-view-all' });
        return;
      }
      if (action === 'cw-remove') {
        try {
          ctx.resumeStore?.remove(targetEl.dataset.cwKey);
        } catch {
          /* best-effort */
        }
        renderContinueWatching();
        ctx.focusManager.refresh({ focusId: 'dash-live' });
        return;
      }
      if (action === 'cw-resume') {
        const record = resumeRecord(targetEl.dataset.cwKey);
        if (!record) return;
        if (record.contentType === 'vod') {
          ctx.navigate('player', {
            kind: 'vod',
            movie: {
              streamId: record.providerId,
              title: record.title,
              categoryId: record.categoryId,
              containerExtension: record.containerExtension ?? null,
            },
          });
        } else if (record.contentType === 'series-episode') {
          ctx.navigate('player', {
            kind: 'series-episode',
            seriesTitle: record.seriesTitle ?? undefined,
            episode: {
              seriesId: record.seriesId,
              seasonNumber: record.seasonNumber,
              episodeNum: record.episodeNum,
              episodeId: record.episodeId,
              title: record.title,
              containerExtension: record.containerExtension ?? null,
            },
          });
        }
      }
    },
  };
}
