// TV Guide (Phase 10A) — bounded, remote-first EPG browsing.
//
// Layout: channel pager list (left) + programme window (right) +
// programme details (below). Rendering is bounded (40 channels and
// 40 programmes per page) with explicit pager buttons, so every item
// is remote-reachable without unbounded DOM. Uses the global spatial
// FocusManager (real buttons, scrollIntoView keeps focus visible).
// Selecting an episode/programme never starts playback — it only
// fills the details pane (no Watch/Record in this phase).

import { formatTimeInZone, formatDateTimeInZone, getNowNext, DEFAULT_EPG_TIMEZONE } from '../../data/epg-time.js';

const CHANNEL_PAGE_SIZE = 40;
const PROGRAMME_PAGE_SIZE = 40;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function metaRow(label, value) {
  const li = el('li', 'diag-row');
  li.append(
    el('span', 'diag-row__label', label),
    el('span', 'diag-row__value', String(value ?? 'unknown')),
  );
  return li;
}

export function createGuideView(ctx) {
  const stateKey = 'epg-guide';
  const saved = ctx.browseState?.get(stateKey) ?? {};

  const root = el('section', 'view view--guide');
  const clockEl = el('p', 'guide-clock', '');
  const refreshBtn = el('button', 'login-btn player-btn', 'Refresh');
  refreshBtn.type = 'button';
  refreshBtn.id = 'guide-refresh';
  refreshBtn.dataset.focusable = '';
  refreshBtn.dataset.action = 'refresh';
  const signinBtn = el('button', 'login-btn login-btn--primary player-btn', 'Sign in again');
  signinBtn.type = 'button';
  signinBtn.id = 'guide-signin';
  signinBtn.dataset.focusable = '';
  signinBtn.dataset.action = 'signin';
  signinBtn.hidden = true;
  const backBtn = el('button', 'login-btn player-btn', 'Back');
  backBtn.type = 'button';
  backBtn.id = 'guide-back';
  backBtn.dataset.focusable = '';
  backBtn.dataset.action = 'back';
  const header = el('div', 'browse-header');
  const headerText = el('div', 'browse-header-text');
  headerText.append(el('h1', 'view__heading view__heading--small', 'TV Guide'), clockEl);
  const headerActions = el('div', 'browse-toolbar');
  headerActions.append(refreshBtn, signinBtn, backBtn);
  header.append(headerText, headerActions);

  const statusEl = el('p', 'browse-status', 'Loading guide…');
  const channelList = el('div', 'epg-channels');
  const programmeList = el('div', 'epg-programmes');
  const programmeNote = el('p', 'episode-note', '');
  const detailsBox = el('div', 'epg-details');
  const detailsList = el('ul', 'diag-list detail-meta');
  detailsBox.append(el('p', 'detail-pane__label', 'Programme details'), detailsList);
  const programmesPane = el('div', 'epg-programmes-pane');
  programmesPane.append(programmeList, programmeNote, detailsBox);
  const main = el('div', 'epg-layout');
  main.append(channelList, programmesPane);
  root.append(header, statusEl, main);

  let aborted = false;
  let channels = [];
  let channelPageStart = Math.max(0, Math.trunc(saved.channelPageStart) || 0);
  let selectedStreamId = saved.streamId ?? null;
  let programmePageStart = Math.max(0, Math.trunc(saved.programmePageStart) || 0);
  let programmes = [];
  let bulkNote = '';

  function saveState() {
    try {
      ctx.browseState?.set(stateKey, { channelPageStart, streamId: selectedStreamId, programmePageStart });
    } catch {
      /* best-effort */
    }
  }

  function updateClock() {
    clockEl.textContent = `Now ${formatTimeInZone(Date.now())} (${DEFAULT_EPG_TIMEZONE})`;
  }

  function selectedChannel() {
    return channels.find((c) => String(c.streamId) === String(selectedStreamId)) ?? channels[0] ?? null;
  }

  function channelButton(item, absIndex) {
    const btn = el('button', 'epg-channel-btn');
    btn.type = 'button';
    btn.id = `guide-channel-${absIndex}`;
    btn.dataset.focusable = '';
    btn.dataset.action = 'select-channel';
    btn.dataset.streamId = String(item.streamId);
    btn.classList.toggle('is-active', String(item.streamId) === String(selectedStreamId));
    let nowLine = 'No programme information';
    try {
      const cached = ctx.epgService?.getNowNextForChannel(item);
      if (cached?.current) nowLine = `Now: ${cached.current.title}`;
      else if (cached?.available) nowLine = 'No current programme';
    } catch {
      /* cache-only display */
    }
    btn.append(el('span', 'epg-channel-name', item.name), el('span', 'epg-channel-now', nowLine));
    return btn;
  }

  function renderChannels() {
    channelList.replaceChildren();
    if (channels.length === 0) return;
    const total = channels.length;
    if (channelPageStart >= total) channelPageStart = Math.max(0, total - CHANNEL_PAGE_SIZE);
    const end = Math.min(total, channelPageStart + CHANNEL_PAGE_SIZE);

    if (channelPageStart > 0) {
      const prev = el('button', 'episode-btn epg-pager-btn', 'Previous channels');
      prev.type = 'button';
      prev.id = 'guide-channels-prev';
      prev.dataset.focusable = '';
      prev.dataset.action = 'channels-prev';
      channelList.append(prev);
    }
    for (let i = channelPageStart; i < end; i += 1) {
      channelList.append(channelButton(channels[i], i));
    }
    if (end < total) {
      const next = el('button', 'episode-btn epg-pager-btn', 'Next channels');
      next.type = 'button';
      next.id = 'guide-channels-next';
      next.dataset.focusable = '';
      next.dataset.action = 'channels-next';
      channelList.append(next);
    }
  }

  function renderProgrammes() {
    programmeList.replaceChildren();
    const total = programmes.length;
    if (total === 0) {
      programmeNote.textContent = 'No programme information for this channel.';
      return;
    }
    if (programmePageStart >= total) programmePageStart = Math.max(0, total - PROGRAMME_PAGE_SIZE);
    const end = Math.min(total, programmePageStart + PROGRAMME_PAGE_SIZE);
    const now = Date.now();
    const { current } = getNowNext(programmes, now);

    if (programmePageStart > 0) {
      const prev = el('button', 'episode-btn epg-pager-btn', 'Previous programmes');
      prev.type = 'button';
      prev.id = 'guide-programmes-prev';
      prev.dataset.focusable = '';
      prev.dataset.action = 'programmes-prev';
      programmeList.append(prev);
    }
    for (let i = programmePageStart; i < end; i += 1) {
      const programme = programmes[i];
      const isCurrent = current && programme.id === current.id;
      const time = `${formatTimeInZone(programme.startMs)}–${formatTimeInZone(programme.endMs)}`;
      const label = `${isCurrent ? 'NOW · ' : ''}${time} · ${programme.title}`;
      const btn = el('button', 'episode-btn epg-programme-btn', label);
      btn.type = 'button';
      btn.id = `guide-programme-${i}`;
      btn.dataset.focusable = '';
      btn.dataset.action = 'programme';
      btn.dataset.programmeIndex = String(i);
      btn.classList.toggle('is-current', Boolean(isCurrent));
      programmeList.append(btn);
    }
    if (end < total) {
      const next = el('button', 'episode-btn epg-pager-btn', 'Next programmes');
      next.type = 'button';
      next.id = 'guide-programmes-next';
      next.dataset.focusable = '';
      next.dataset.action = 'programmes-next';
      programmeList.append(next);
    }
    programmeNote.textContent = total > PROGRAMME_PAGE_SIZE ? `Showing ${programmePageStart + 1}–${end} of ${total}.` : '';
  }

  function renderDetails(programme, channel) {
    if (!programme) {
      detailsList.replaceChildren();
      return;
    }
    const now = Date.now();
    const status =
      now >= programme.endMs ? 'Already aired' : now >= programme.startMs ? 'On now' : 'Upcoming';
    detailsList.replaceChildren(
      metaRow('Title', programme.title),
      metaRow('Channel', channel?.name ?? programme.channelKey),
      metaRow('Start', formatDateTimeInZone(programme.startMs)),
      metaRow('End', formatDateTimeInZone(programme.endMs)),
      metaRow('Status', status),
      ...(programme.category ? [metaRow('Category', programme.category)] : []),
      ...(programme.description ? [metaRow('Description', programme.description)] : []),
    );
  }

  async function loadProgrammesForSelected({ force = false } = {}) {
    const channel = selectedChannel();
    if (!channel || !ctx.epgService) {
      programmes = [];
      renderProgrammes();
      return;
    }
    try {
      programmes = await ctx.epgService.getChannelGuide(channel, { force });
    } catch {
      programmes = ctx.epgService.getCachedForChannel(channel) ?? [];
    }
    if (aborted) return;
    // Keep the current programme visible in the window when possible.
    const nowIdx = programmes.findIndex((p) => Date.now() >= p.startMs && Date.now() < p.endMs);
    if (nowIdx >= 0 && (nowIdx < programmePageStart || nowIdx >= programmePageStart + PROGRAMME_PAGE_SIZE)) {
      programmePageStart = Math.floor(nowIdx / PROGRAMME_PAGE_SIZE) * PROGRAMME_PAGE_SIZE;
    }
    renderProgrammes();
    renderChannels();
  }

  async function loadGuide({ force = false } = {}) {
    statusEl.textContent = 'Loading guide…';
    signinBtn.hidden = true;
    updateClock();
    try {
      channels = await ctx.xtreamSession.loadContent('live', { force });
    } catch (err) {
      if (aborted) return;
      channels = [];
      renderChannels();
      renderProgrammes();
      if (err?.code === 'AUTH_FAILED' || err?.code === 'ACCOUNT_EXPIRED' || err?.code === 'NOT_CONNECTED') {
        signinBtn.hidden = false;
        statusEl.textContent = 'Your sign-in has expired or was rejected by the server.';
        ctx.focusManager.refresh({ focusId: 'guide-signin' });
      } else {
        statusEl.textContent = `${err?.message || 'Could not load channels.'} Use Refresh to retry.`;
        ctx.focusManager.refresh({ focusId: 'guide-refresh' });
      }
      return;
    }
    if (aborted) return;

    if (!selectedChannel() && channels.length > 0) {
      selectedStreamId = String(channels[0].streamId);
    }
    // Align channel window to the selected channel when returning.
    const selIdx = channels.findIndex((c) => String(c.streamId) === String(selectedStreamId));
    if (selIdx >= 0) {
      channelPageStart = Math.floor(selIdx / CHANNEL_PAGE_SIZE) * CHANNEL_PAGE_SIZE;
    }

    bulkNote = '';
    if (ctx.epgService && !aborted) {
      try {
        const count = await ctx.epgService.loadSimpleGuide({ force });
        if (count === 0) throw new Error('empty');
      } catch {
        try {
          const count = await ctx.epgService.loadXmltvGuide({ force });
          if (count === 0) bulkNote = 'Bulk guide unavailable — showing per-channel guide.';
        } catch {
          bulkNote = 'Bulk guide unavailable — showing per-channel guide.';
        }
      }
    }
    if (aborted) return;
    renderChannels();
    await loadProgrammesForSelected({ force });
    if (aborted) return;
    statusEl.textContent = bulkNote || `${channels.length} channels`;
    saveState();
    const focusTarget =
      selIdx >= 0 ? `guide-channel-${selIdx}` : channels.length > 0 ? 'guide-channel-0' : 'guide-refresh';
    ctx.focusManager.refresh({ focusId: focusTarget });
  }

  return {
    el: root,
    mount() {
      aborted = false;
      void loadGuide();
    },
    unmount() {
      aborted = true;
      saveState();
      detailsList.replaceChildren();
      channelList.replaceChildren();
      programmeList.replaceChildren();
    },
    async onActivate(targetEl) {
      const action = targetEl?.dataset?.action;
      if (action === 'back') {
        ctx.goBack();
      } else if (action === 'signin') {
        ctx.xtreamSession.logout();
        ctx.clearBrowseState?.();
        ctx.replace('login');
      } else if (action === 'refresh') {
        await loadGuide({ force: true });
      } else if (action === 'select-channel') {
        selectedStreamId = targetEl.dataset.streamId;
        programmePageStart = 0;
        saveState();
        renderChannels();
        await loadProgrammesForSelected();
        if (!aborted) ctx.focusManager.refresh({ focusId: targetEl.id });
      } else if (action === 'channels-next') {
        channelPageStart += CHANNEL_PAGE_SIZE;
        saveState();
        renderChannels();
        const firstBtn = channelList.querySelector('[data-action="select-channel"]');
        if (firstBtn) ctx.focusManager.refresh({ focusId: firstBtn.id });
      } else if (action === 'channels-prev') {
        channelPageStart = Math.max(0, channelPageStart - CHANNEL_PAGE_SIZE);
        saveState();
        renderChannels();
        const firstBtn = channelList.querySelector('[data-action="select-channel"]');
        if (firstBtn) ctx.focusManager.refresh({ focusId: firstBtn.id });
      } else if (action === 'programmes-next') {
        programmePageStart += PROGRAMME_PAGE_SIZE;
        saveState();
        renderProgrammes();
        ctx.focusManager.refresh({ focusId: `guide-programme-${programmePageStart}` });
      } else if (action === 'programmes-prev') {
        programmePageStart = Math.max(0, programmePageStart - PROGRAMME_PAGE_SIZE);
        saveState();
        renderProgrammes();
        ctx.focusManager.refresh({ focusId: `guide-programme-${programmePageStart}` });
      } else if (action === 'programme') {
        const programme = programmes[Number(targetEl?.dataset?.programmeIndex)];
        renderDetails(programme, selectedChannel());
      }
    },
  };
}
