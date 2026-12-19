// Settings / account screen (Phase 11 completion).
//
// One place for account identity, session actions, and maintenance:
// refresh account data, jump to diagnostics/guide, clear Continue
// Watching history, and sign out. Every control here performs a real
// action; credentials are never displayed (server shown as host only).

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function row(label, value) {
  const li = el('li', 'diag-row');
  li.append(
    el('span', 'diag-row__label', label),
    el('span', 'diag-row__value', String(value ?? 'unknown')),
  );
  return li;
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

function actionButton(id, label, action, { autofocus = false, danger = false } = {}) {
  const btn = el('button', danger ? 'login-btn login-btn--danger' : 'login-btn', label);
  btn.type = 'button';
  btn.id = id;
  btn.dataset.focusable = '';
  btn.dataset.action = action;
  if (autofocus) btn.dataset.autofocus = '';
  return btn;
}

export function createSettingsView(ctx) {
  const root = el('section', 'view view--settings');
  const list = el('ul', 'diag-list');
  const status = el('p', 'login-status', '');
  const actions = el('div', 'login-controls dashboard-actions');
  actions.append(
    actionButton('settings-refresh', 'Refresh Account', 'refresh', { autofocus: true }),
    actionButton('settings-guide', 'TV Guide', 'go-guide'),
    actionButton('settings-platform', 'Platform Diagnostics', 'go-platform'),
    actionButton('settings-keyboard', 'Keyboard Test', 'go-keyboard'),
    actionButton('settings-clear-history', 'Clear Continue Watching', 'clear-history'),
    actionButton('settings-clear-watch-history', 'Clear Watch History', 'clear-watch-history'),
    actionButton('settings-logout', 'Sign Out', 'logout', { danger: true }),
    actionButton('settings-back', 'Back', 'back'),
  );
  const historyList = el('div', 'history-list');
  const historyBlock = el('div', 'history-block');
  historyBlock.append(
    el('p', 'detail-pane__label', 'Recently Watched'),
    historyList,
  );
  root.append(
    el('h1', 'view__heading view__heading--small', 'Settings & Account'),
    list,
    status,
    historyBlock,
    actions,
  );

  let refreshing = false;

  function render() {
    const state = ctx.xtreamSession?.getState() ?? {};
    const account = state.account ?? {};
    let resumeCount = 0;
    try {
      resumeCount = ctx.resumeStore?.list().length ?? 0;
    } catch {
      resumeCount = 0;
    }
    list.replaceChildren(
      row('Signed in as', account.username ?? 'unknown'),
      row('Account type', account.isTrial ? 'Trial' : 'Full'),
      row('Subscription expires', formatDatePart(account.expDateMs)),
      row('Connections (active / max)', `${account.activeCons ?? '?'} / ${account.maxConnections ?? '?'}`),
      row('Server', serverHost(state.credentials?.serverUrl)),
      row('Remembered sign-in storage', ctx.storagePersistent === false ? 'Session only (not persisted)' : 'On this TV'),
      row('Continue Watching items', String(resumeCount)),
      row('Guide time zone', 'Africa/Casablanca (automatic)'),
      row('TV model', ctx.platform?.modelName ?? 'unknown'),
      row('Platform', ctx.platform?.platformVersion ?? 'unknown'),
      row('App', 'HOMAM IPTV 1.0.0'),
    );

    historyList.replaceChildren();
    let recent = [];
    try {
      recent = ctx.historyStore?.list(8) ?? [];
    } catch {
      recent = [];
    }
    if (recent.length === 0) {
      historyList.append(el('p', 'view__subheading', 'No viewing history yet.'));
    } else {
      for (const entry of recent) {
        historyList.append(
          el(
            'p',
            'history-row',
            `${entry.title ?? entry.providerId} · ${entry.contentType === 'series-episode' ? `S${entry.seasonNumber ?? '?'} E${entry.episodeNum ?? '?'}` : entry.contentType === 'live' ? 'Live' : 'Movie'} · ${formatHistoryDate(entry.watchedAt)}`,
          ),
        );
      }
    }
  }

  function formatHistoryDate(ms) {
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return 'unknown time';
    try {
      return new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
    } catch {
      return 'unknown time';
    }
  }

  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    status.textContent = 'Refreshing account…';
    status.classList.remove('is-error');
    try {
      await ctx.xtreamSession.refresh();
      render();
      status.textContent = 'Account updated.';
    } catch (err) {
      if (err?.code === 'AUTH_FAILED' || err?.code === 'ACCOUNT_EXPIRED') {
        ctx.xtreamSession.logout();
        ctx.clearBrowseState?.();
        ctx.replace('login');
        return;
      }
      status.textContent = err?.message || 'Refresh failed. Please try again.';
      status.classList.add('is-error');
    } finally {
      refreshing = false;
    }
  }

  return {
    el: root,
    mount() {
      render();
      ctx.focusManager.refresh();
    },
    unmount() {
      list.replaceChildren();
    },
    onActivate(targetEl) {
      const action = targetEl?.dataset?.action;
      if (action === 'refresh') void refresh();
      else if (action === 'go-guide') ctx.navigate('guide');
      else if (action === 'go-platform') ctx.navigate('platform');
      else if (action === 'go-keyboard') ctx.navigate('keyboard');
      else if (action === 'back') ctx.goBack();
      else if (action === 'clear-history') {
        try {
          ctx.resumeStore?.clearAll();
          status.textContent = 'Continue Watching history cleared.';
          status.classList.remove('is-error');
        } catch {
          status.textContent = 'Could not clear history.';
          status.classList.add('is-error');
        }
        render();
      } else if (action === 'clear-watch-history') {
        try {
          ctx.historyStore?.clearAll();
          status.textContent = 'Watch history cleared.';
          status.classList.remove('is-error');
        } catch {
          status.textContent = 'Could not clear watch history.';
          status.classList.add('is-error');
        }
        render();
      } else if (action === 'logout') {
        ctx.xtreamSession.logout();
        ctx.clearBrowseState?.();
        ctx.replace('login');
      }
    },
  };
}
