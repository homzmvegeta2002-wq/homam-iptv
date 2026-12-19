// Global search view (Phase A, D): searches Live TV, Movies and Series
// from already-loaded normalized catalogs (repository cache), grouped by
// type. Remote-first: the on-screen keyboard and every result are real
// focusable buttons driven by the global FocusManager; Enter opens the
// selected result through the normal routes; Back leaves the screen.
// Interaction semantics live in search-core.js (unit-tested); this file
// is rendering + routing only. No URLs or credentials are ever shown.

import { createOnScreenKeyboard } from '../components/on-screen-keyboard.js';
import {
  createSearchState,
  applySearchKey,
  selectedSearchEntry,
  searchStatus,
} from '../../data/search-core.js';

const GROUP_LABELS = { live: 'Live TV', vod: 'Movies', series: 'Series' };

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function createSearchView(ctx) {
  const root = el('section', 'view view--search');
  const backBtn = el('button', 'login-btn', 'Back');
  backBtn.type = 'button';
  backBtn.id = 'search-back';
  backBtn.dataset.focusable = '';
  backBtn.dataset.action = 'back';
  const header = el('div', 'browse-header');
  const headerText = el('div', 'browse-header-text');
  headerText.append(
    el('h1', 'view__heading view__heading--small', 'Search'),
    el('p', 'view__subheading', 'Live TV, Movies and Series'),
  );
  header.append(headerText, backBtn);

  const queryEl = el('div', 'search-query is-empty', '');
  const statusEl = el('p', 'browse-status', '');
  const resultsBox = el('div', 'search-results');
  const keyboardSlot = el('div', 'search-keyboard-slot');
  const left = el('div', 'search-left');
  left.append(queryEl, resultsBox);
  const right = el('div', 'search-right');
  right.append(el('p', 'detail-pane__label', 'Type to search'), keyboardSlot);
  const body = el('div', 'search-layout');
  body.append(left, right);
  root.append(header, statusEl, body);

  const catalogs = { live: [], vod: [], series: [] };
  const loadErrors = {};
  let state = createSearchState();
  let keyboard = null;
  let aborted = false;
  let loading = true;

  function renderQuery() {
    queryEl.textContent = state.keyboard.value;
    queryEl.classList.toggle('is-empty', state.keyboard.value === '');
  }

  function renderResults() {
    resultsBox.replaceChildren();
    const status = searchStatus(state, { loading });
    if (status === 'loading') {
      statusEl.textContent = 'Loading your library…';
      return;
    }
    if (status === 'idle') {
      statusEl.textContent = 'Type a channel, movie or series name.';
      return;
    }
    if (status === 'no-results') {
      statusEl.textContent = `No results for "${state.keyboard.value}".`;
      return;
    }
    const failed = Object.keys(loadErrors);
    statusEl.textContent =
      failed.length > 0
        ? `${state.flat.length} result(s) · some sections failed to load (${failed.join(', ')})`
        : `${state.flat.length} result(s)`;

    const selected = selectedSearchEntry(state);
    for (const type of ['live', 'vod', 'series']) {
      const items = state.results.groups[type];
      if (items.length === 0) continue;
      resultsBox.append(el('p', 'detail-pane__label', GROUP_LABELS[type]));
      items.forEach((item, index) => {
        const title = type === 'live' ? item.name : item.title;
        const btn = el('button', 'episode-btn search-result');
        btn.type = 'button';
        btn.id = `search-result-${type}-${index}`;
        btn.dataset.focusable = '';
        btn.dataset.action = 'open-result';
        btn.dataset.resultType = type;
        btn.dataset.resultIndex = String(index);
        btn.classList.toggle(
          'is-selected-result',
          Boolean(selected && selected.type === type && selected.item === item),
        );
        btn.textContent = title ?? 'Untitled';
        resultsBox.append(btn);
      });
    }
  }

  function render() {
    renderQuery();
    renderResults();
  }

  function openResult(type, index) {
    const item = state.results.groups[type]?.[index];
    if (!item) return;
    if (type === 'live') {
      ctx.navigate('player', { channel: item });
    } else if (type === 'vod') {
      ctx.navigate('content-detail', { kind: 'vod', item });
    } else {
      ctx.navigate('series-detail', { seriesId: item.seriesId, title: item.title });
    }
  }

  async function loadCatalogs() {
    loading = true;
    render();
    const types = ['live', 'vod', 'series'];
    const settled = await Promise.allSettled(types.map((type) => ctx.xtreamSession.loadContent(type)));
    if (aborted) return;
    types.forEach((type, i) => {
      if (settled[i].status === 'fulfilled') catalogs[type] = settled[i].value;
      else loadErrors[type] = settled[i].reason?.code ?? 'error';
    });
    loading = false;
    state = createSearchState({ query: state.keyboard.value, catalogs });
    render();
  }

  return {
    el: root,
    mount() {
      aborted = false;
      keyboard = createOnScreenKeyboard({
        initialValue: '',
        maxLength: 80,
        onChange(value) {
          state = createSearchState({ query: value, catalogs });
          render();
        },
        onDone() {
          const selected = selectedSearchEntry(state);
          if (selected) openResult(selected.type, state.flat.indexOf(selected));
        },
        onRefocus(keyId) {
          ctx.focusManager.focusById(`osk-key-${keyId}`);
        },
      });
      keyboardSlot.append(keyboard.el);
      render();
      ctx.focusManager.refresh();
      void loadCatalogs();
    },
    unmount() {
      aborted = true;
      keyboard?.el.remove();
      keyboard = null;
      resultsBox.replaceChildren();
      for (const type of ['live', 'vod', 'series']) catalogs[type] = [];
    },
    onActivate(targetEl) {
      const action = targetEl?.dataset?.action;
      if (action === 'back') {
        ctx.goBack();
        return;
      }
      if (action === 'open-result') {
        const type = targetEl.dataset.resultType;
        const index = Number(targetEl.dataset.resultIndex);
        // Mark selection for the next render before routing.
        const entry = state.flat.find((e) => e.type === type && state.results.groups[type]?.indexOf(e.item) === index);
        if (entry) state.selectedIndex = state.flat.indexOf(entry);
        openResult(type, index);
        return;
      }
      const keyId = targetEl?.dataset?.key;
      if (keyId && keyboard) {
        keyboard.handleKey(keyId);
      }
    },
  };
}
