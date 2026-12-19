// Shared Phase 3 browse screen for Live TV / Movies / Series.
//
// One controller, three configurations (see live/movies/series-view.js
// wrappers). Zones (browse-nav-core): Toolbar (Search/Refresh/[Sign
// in again]) ↔ Categories sidebar ↔ virtualized content. The global
// FocusManager is suspended while browsing (the nav core owns keys);
// opening Search resumes it so the Phase 1 on-screen keyboard behaves
// exactly as in the test view. Back closes Search first, otherwise
// pops the route. Category + query + focus index persist per section
// via the app-level browse-state store, so returning from a detail
// screen restores position.
//
// All server-provided strings are rendered with textContent; artwork
// goes through the artwork component (validated URLs, property-set
// src). No playback, no stream URLs — Enter opens a detail screen.

import { createOnScreenKeyboard } from '../components/on-screen-keyboard.js';
import { createArtwork } from '../components/artwork.js';
import { createCategorySidebar } from '../components/category-sidebar.js';
import { createVirtualGrid } from '../components/virtual-grid.js';
import {
  createBrowseNavState,
  reduceBrowseNav,
  withCounts,
  ZONES,
} from './browse-nav-core.js';
import {
  filterByCategory,
  searchItems,
  countByCategory,
  debounce,
  UNCATEGORIZED_KEY,
} from '../../data/content-filter.js';
import { ACTIONS, normalizeKey, isDirectionAction } from '../../platform/keys.js';

const TYPE_CONFIGS = {
  live: {
    title: 'Live TV',
    columns: 1,
    rowPitch: 104,
    gap: 12,
    emptyLabel: 'No channels in this category yet.',
    nameOf: (item) => item.name,
  },
  vod: {
    title: 'Movies',
    columns: 5,
    rowPitch: 320,
    gap: 20,
    emptyLabel: 'No movies in this category yet.',
    nameOf: (item) => item.title,
  },
  series: {
    title: 'Series',
    columns: 5,
    rowPitch: 320,
    gap: 20,
    emptyLabel: 'No series in this category yet.',
    nameOf: (item) => item.title,
  },
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function createBrowseView(ctx, config) {
  const cfg = config;
  const type = cfg.type;
  const saved = ctx.browseState.get(type);

  let navState = createBrowseNavState({
    columns: cfg.columns,
    toolbarCount: 2,
    categoryCount: 1,
    itemCount: 0,
    initial: {
      zone: Object.values(ZONES).includes(saved.zone) ? saved.zone : ZONES.CONTENT,
      toolbarIndex: saved.toolbarIndex,
      categoryIndex: saved.categoryIndex,
      contentIndex: saved.contentIndex,
    },
  });
  let selectedCategoryId = saved.categoryId || 'all';
  let query = saved.query || '';
  let itemsAll = [];
  let filtered = [];
  let sidebarEntries = [{ id: 'all', name: 'All', count: null }];
  let categories = [];
  let statusOverride = 'Loading…';
  let authError = false;
  let refreshing = false;
  let searchOpen = false;
  let aborted = false;
  let abort = null;
  let grid = null;
  let keyboard = null;

  // --- Static DOM ------------------------------------------------------------
  const root = el('section', 'view view--browse');
  const heading = el('h1', 'view__heading view__heading--small', cfg.title);
  const countEl = el('p', 'browse-count', '');
  const headerText = el('div', 'browse-header-text');
  headerText.append(heading, countEl);
  const toolbarWrap = el('div', 'browse-toolbar');
  const header = el('div', 'browse-header');
  header.append(headerText, toolbarWrap);

  const statusEl = el('p', 'browse-status', '');
  const contentEl = el('div', 'browse-content');
  const sidebarSlot = el('div', 'browse-sidebar-slot');

  const searchPanel = el('div', 'browse-search');
  const searchLabel = el('p', 'search-panel__label', `Search ${cfg.title}`);
  const searchQueryEl = el('div', 'search-query', '');
  const searchKeyboardSlot = el('div', 'search-keyboard-slot');
  const searchHint = el(
    'p',
    'search-panel__hint',
    'Type to filter instantly · Clear removes the search · Done returns to browsing · Back closes search',
  );
  searchPanel.append(searchLabel, searchQueryEl, searchKeyboardSlot, searchHint);

  const hint = el(
    'p',
    'view__hint browse-hint',
    'Up: Search / Refresh · Left: categories · OK: open · Back: return',
  );

  const main = el('div', 'browse-main');
  main.append(sidebarSlot, contentEl);
  root.append(header, statusEl, main, searchPanel, hint);

  const sidebar = createCategorySidebar({
    onHover: (index) => {
      if (searchOpen || aborted) return;
      if (navState.zone === ZONES.SIDEBAR && navState.categoryIndex === index) return;
      navState = { ...navState, zone: ZONES.SIDEBAR, categoryIndex: index };
      applyCategoryIndex(index);
      renderFocus();
    },
    onSelect: (index) => {
      if (searchOpen || aborted) return;
      navState = { ...navState, zone: ZONES.SIDEBAR, categoryIndex: index };
      applyCategoryIndex(index);
      navState = { ...navState, zone: ZONES.CONTENT };
      renderFocus();
    },
  });
  sidebarSlot.append(sidebar.el);

  // --- Toolbar ---------------------------------------------------------------
  function toolbarDefs() {
    const defs = [
      { id: 'search', label: query ? `Search: ${query}` : 'Search' },
      { id: 'refresh', label: 'Refresh' },
    ];
    if (authError) defs.push({ id: 'signin', label: 'Sign in again' });
    return defs;
  }

  function renderToolbar() {
    toolbarWrap.replaceChildren();
    toolbarDefs().forEach((def, index) => {
      const btn = el('button', 'login-btn browse-toolbar-btn', def.label);
      btn.type = 'button';
      btn.dataset.toolbarIndex = String(index);
      btn.dataset.toolbarId = def.id;
      toolbarWrap.append(btn);
    });
  }

  toolbarWrap.addEventListener('click', (event) => {
    if (searchOpen || aborted) return;
    const btn = event.target?.closest?.('[data-toolbar-id]');
    if (!btn) return;
    const index = Number(btn.dataset.toolbarIndex);
    navState = { ...navState, toolbarIndex: index };
    activateToolbar(index);
    renderFocus();
  });

  function activateToolbar(index) {
    const def = toolbarDefs()[index];
    if (!def) return;
    if (def.id === 'search') openSearch();
    else if (def.id === 'refresh') void refreshContent();
    else if (def.id === 'signin') {
      ctx.xtreamSession.logout();
      ctx.clearBrowseState?.();
      ctx.replace('login');
    }
  }

  // --- Categories / filtering --------------------------------------------------
  function categoryNameFor(categoryId) {
    if (categoryId === 'all') return 'All';
    if (categoryId === UNCATEGORIZED_KEY) return 'Uncategorized';
    return categories.find((c) => String(c.categoryId) === String(categoryId))?.categoryName ?? '';
  }

  function rebuildEntries() {
    const counts = countByCategory(itemsAll);
    const hasItems = itemsAll.length > 0;
    sidebarEntries = [
      { id: 'all', name: 'All', count: hasItems ? itemsAll.length : null },
      ...categories.map((c) => ({
        id: String(c.categoryId),
        name: c.categoryName,
        count: hasItems ? counts[String(c.categoryId)] ?? 0 : null,
      })),
    ];
    if (counts[UNCATEGORIZED_KEY]) {
      sidebarEntries.push({ id: UNCATEGORIZED_KEY, name: 'Uncategorized', count: counts[UNCATEGORIZED_KEY] });
    }
    sidebar.setEntries(sidebarEntries);
  }

  function applyFilters({ resetFocus = false } = {}) {
    filtered = searchItems(filterByCategory(itemsAll, selectedCategoryId), query, cfg.nameOf);
    grid?.setItems(filtered);
    if (resetFocus) navState = { ...navState, contentIndex: 0 };
    navState = withCounts(navState, {
      itemCount: filtered.length,
      categoryCount: Math.max(1, sidebarEntries.length),
      toolbarCount: toolbarDefs().length,
    });
    updateStatus();
  }

  function applyCategoryIndex(index) {
    const entry = sidebarEntries[index] ?? sidebarEntries[0];
    if (!entry) return;
    selectedCategoryId = entry.id;
    applyFilters({ resetFocus: true });
  }

  // --- Status ------------------------------------------------------------------
  function updateStatus() {
    countEl.textContent =
      itemsAll.length > 0 ? `${filtered.length} of ${itemsAll.length}` : '';
    if (statusOverride) {
      statusEl.textContent = statusOverride;
      return;
    }
    if (filtered.length === 0 && itemsAll.length > 0) {
      statusEl.textContent = query
        ? `No results for "${query}" in ${cfg.title}.`
        : cfg.emptyLabel;
    } else if (filtered.length === 0 && itemsAll.length === 0 && !authError) {
      statusEl.textContent = cfg.emptyLabel;
    } else {
      statusEl.textContent = '';
    }
  }

  // --- Focus rendering / persistence -------------------------------------------
  function saveState() {
    ctx.browseState.set(type, {
      zone: navState.zone,
      toolbarIndex: navState.toolbarIndex,
      categoryIndex: navState.categoryIndex,
      contentIndex: navState.contentIndex,
      categoryId: selectedCategoryId,
      query,
    });
  }

  function renderFocus() {
    toolbarWrap.querySelectorAll('[data-toolbar-index]').forEach((btn) => {
      btn.classList.toggle(
        'is-focused',
        navState.zone === ZONES.TOOLBAR && Number(btn.dataset.toolbarIndex) === navState.toolbarIndex,
      );
    });
    sidebar.setFocused(navState.categoryIndex, selectedCategoryId, {
      showFocus: navState.zone === ZONES.SIDEBAR,
    });
    grid?.setFocusIndex(navState.contentIndex, { visible: navState.zone === ZONES.CONTENT });
    saveState();
  }

  // --- Detail activation ---------------------------------------------------------
  function activateItem(index) {
    const item = filtered[index];
    if (!item) return;
    if (type === 'series') {
      ctx.navigate('series-detail', { seriesId: item.seriesId, title: item.title });
    } else if (type === 'live') {
      // Phase 5: live channels go to the player (engine resolves the
      // source internally; the view never sees credentials or URLs).
      ctx.navigate('player', { channel: item, categoryName: categoryNameFor(item.categoryId) });
    } else {
      ctx.navigate('content-detail', {
        kind: type,
        item,
        categoryName: categoryNameFor(item.categoryId),
      });
    }
  }

  function processEffects(effects) {
    for (const effect of effects) {
      if (effect.type === 'category') applyCategoryIndex(effect.index);
      else if (effect.type === 'item') activateItem(effect.index);
      else if (effect.type === 'toolbar') activateToolbar(effect.index);
    }
  }

  // --- Loading -------------------------------------------------------------------
  function onLoadError(err) {
    if (err?.code === 'AUTH_FAILED' || err?.code === 'ACCOUNT_EXPIRED' || err?.code === 'NOT_CONNECTED') {
      authError = true;
      statusOverride = err?.code === 'NOT_CONNECTED'
        ? 'You are not signed in.'
        : 'Your sign-in has expired or was rejected by the server.';
      navState = withCounts(navState, { toolbarCount: toolbarDefs().length });
    } else {
      statusOverride = `${err?.message || 'Could not load this section.'} Use Refresh to retry.`;
    }
    renderToolbar();
    updateStatus();
    renderFocus();
  }

  function onItemsLoaded(items) {
    itemsAll = Array.isArray(items) ? items : [];
    authError = false;
    statusOverride = '';
    categories = ctx.xtreamSession.getState().categories?.[type] ?? [];
    rebuildEntries();
    const selectedIdx = sidebarEntries.findIndex((e) => e.id === selectedCategoryId);
    if (selectedIdx >= 0) navState = { ...navState, categoryIndex: selectedIdx };
    else {
      selectedCategoryId = 'all';
      navState = { ...navState, categoryIndex: 0 };
    }
    renderToolbar();
    applyFilters({ resetFocus: false });
    renderFocus();
  }

  async function refreshContent() {
    if (refreshing || aborted) return;
    refreshing = true;
    statusOverride = 'Refreshing…';
    updateStatus();

    // Refresh categories first (M4): names/ids may have changed on the
    // panel. A non-auth failure here is partial — previous categories
    // are kept by the session and items still refresh below.
    let categoryWarning = false;
    try {
      await ctx.xtreamSession.refreshCategories(type);
    } catch (catErr) {
      if (aborted) return;
      if (catErr?.code === 'AUTH_FAILED' || catErr?.code === 'ACCOUNT_EXPIRED' || catErr?.code === 'NOT_CONNECTED') {
        onLoadError(catErr);
        refreshing = false;
        return;
      }
      categoryWarning = true;
    }

    try {
      const items = await ctx.xtreamSession.loadContent(type, { force: true });
      if (aborted) return;
      onItemsLoaded(items);
      if (categoryWarning) {
        statusOverride = 'Items updated, but categories could not be refreshed. Showing the previous category list.';
        updateStatus();
      }
    } catch (err) {
      if (!aborted) onLoadError(err);
    } finally {
      refreshing = false;
    }
  }

  // --- Search ----------------------------------------------------------------------
  const debouncedApplySearch = debounce(() => {
    if (aborted) return;
    applyFilters({ resetFocus: true });
    renderToolbar();
    renderFocus();
  }, 150);

  function openSearch() {
    if (searchOpen || !keyboard) return;
    searchOpen = true;
    searchQueryEl.textContent = query;
    searchQueryEl.classList.toggle('is-empty', query === '');
    keyboard.setValue(query);
    searchPanel.classList.add('is-open');
    ctx.focusManager.setSuspended(false);
    ctx.focusManager.refresh();
  }

  function closeSearch() {
    if (!searchOpen) return;
    debouncedApplySearch.cancel();
    applyFilters({ resetFocus: false });
    searchOpen = false;
    searchPanel.classList.remove('is-open');
    ctx.focusManager.setSuspended(true);
    navState = { ...navState, zone: ZONES.CONTENT };
    renderToolbar();
    renderFocus();
  }

  // --- Key handling ------------------------------------------------------------------
  function onKeydown(event) {
    if (aborted || searchOpen) return;
    const action = normalizeKey(event);
    if (!action) return;
    if (action === ACTIONS.BACK) {
      event.preventDefault();
      ctx.goBack();
      return;
    }
    if (isDirectionAction(action) || action === ACTIONS.ENTER) {
      event.preventDefault();
      const result = reduceBrowseNav(navState, action);
      navState = result.state;
      processEffects(result.effects);
      renderFocus();
    }
  }

  function onBackCapture(event) {
    if (aborted || !searchOpen) return;
    if (normalizeKey(event) === ACTIONS.BACK) {
      event.preventDefault();
      event.stopPropagation();
      closeSearch();
    }
  }

  // --- Grid cell builders --------------------------------------------------------------
  function mountLiveCell(cell) {
    const artwork = createArtwork({ className: 'channel-thumb' });
    const meta = el('div', 'channel-meta');
    const nameEl = el('span', 'channel-name', '');
    const subEl = el('span', 'channel-sub', '');
    meta.append(nameEl, subEl);
    cell.append(artwork.el, meta);
    return { artwork, nameEl, subEl };
  }

  function bindLiveCell(refs, item) {
    refs.artwork.set(item.logoUrl, item.name);
    refs.nameEl.textContent = item.name;
    const parts = [categoryNameFor(item.categoryId), item.epgChannelId ? `EPG ${item.epgChannelId}` : null].filter(Boolean);
    // Cache-only Now/Next (never fetched per row): populated by guide
    // visits or player opens; absent data simply shows no programme.
    try {
      const nowNext = ctx.epgService?.getNowNextForChannel(item);
      if (nowNext?.current) parts.push(`Now: ${nowNext.current.title}`);
    } catch {
      /* EPG is optional */
    }
    refs.subEl.textContent = parts.join(' · ');
  }

  function mountPosterCell(cell) {
    const artwork = createArtwork({ className: 'poster-art' });
    const titleEl = el('span', 'poster-title', '');
    const metaEl = el('span', 'poster-meta', '');
    cell.append(artwork.el, titleEl, metaEl);
    return { artwork, titleEl, metaEl };
  }

  function bindPosterCell(refs, item) {
    const title = cfg.nameOf(item);
    refs.artwork.set(item.posterUrl, title);
    refs.titleEl.textContent = title;
    const parts = [];
    if (item.releaseDate) parts.push(item.releaseDate);
    if (item.rating) parts.push(`Rating ${item.rating}`);
    if (item.genre) parts.push(item.genre);
    if (item.status) parts.push(item.status);
    refs.metaEl.textContent = parts.join(' · ');
  }

  const isLive = type === 'live';

  return {
    el: root,
    mount() {
      aborted = false;
      abort = new AbortController();
      const { signal } = abort;
      document.addEventListener('keydown', onKeydown, { signal });
      document.addEventListener('keydown', onBackCapture, { signal, capture: true });

      keyboard = createOnScreenKeyboard({
        initialValue: query,
        maxLength: 80,
        onChange(value) {
          query = value;
          searchQueryEl.textContent = value;
          searchQueryEl.classList.toggle('is-empty', value === '');
          debouncedApplySearch();
        },
        onDone() {
          closeSearch();
        },
        onRefocus(keyId) {
          ctx.focusManager.focusById(`osk-key-${keyId}`);
        },
      });
      searchKeyboardSlot.append(keyboard.el);
      searchQueryEl.classList.toggle('is-empty', query === '');

      grid = createVirtualGrid({
        parent: contentEl,
        columns: cfg.columns,
        rowPitch: cfg.rowPitch,
        gap: cfg.gap,
        viewportHeight: contentEl.clientHeight || 620,
        cellClass: isLive ? 'channel-row' : 'poster-card',
        mountCell: isLive ? mountLiveCell : mountPosterCell,
        bindCell: isLive ? bindLiveCell : bindPosterCell,
        onHoverItem: (index) => {
          if (searchOpen || aborted) return;
          if (navState.zone === ZONES.CONTENT && navState.contentIndex === index) return;
          navState = { ...navState, zone: ZONES.CONTENT, contentIndex: index };
          renderFocus();
        },
        onActivateItem: (index) => {
          if (searchOpen || aborted) return;
          navState = { ...navState, zone: ZONES.CONTENT, contentIndex: index };
          activateItem(index);
          renderFocus();
        },
      });

      ctx.focusManager.setSuspended(true);
      rebuildEntries();
      renderToolbar();
      updateStatus();
      renderFocus();

      void (async () => {
        try {
          const items = await ctx.xtreamSession.loadContent(type);
          if (!aborted) onItemsLoaded(items);
        } catch (err) {
          if (!aborted) onLoadError(err);
        }
      })();
    },
    unmount() {
      aborted = true;
      debouncedApplySearch.cancel();
      saveState();
      abort?.abort();
      abort = null;
      grid?.destroy();
      grid = null;
      sidebar.destroy();
      keyboard?.el.remove();
      keyboard = null;
      if (searchOpen) {
        searchOpen = false;
        searchPanel.classList.remove('is-open');
      }
      ctx.focusManager.setSuspended(false);
      itemsAll = [];
      filtered = [];
    },
    onActivate(targetEl) {
      // Browse views handle activation internally (keys + pointer) while
      // the manager is suspended. The exception is the Search panel: the
      // manager is active there, and on-screen-keyboard presses must be
      // routed into the keyboard component or search input is dead.
      if (!searchOpen || !keyboard) return;
      const keyId = targetEl?.dataset?.key;
      if (keyId) keyboard.handleKey(keyId);
    },
  };
}
