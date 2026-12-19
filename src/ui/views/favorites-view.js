// Favorites view (Phase A): lists saved live channels, movies and
// series grouped by type. Records carry identity + display text only
// (no URLs); Remove acts on the stored key; Open reuses the normal
// routes. Uses the global FocusManager (real buttons).

import { createArtwork } from '../components/artwork.js';

const GROUP_LABELS = { live: 'Live TV', vod: 'Movies', series: 'Series' };

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function createFavoritesView(ctx) {
  const root = el('section', 'view view--favorites');
  const listBox = el('div', 'favorites-list');
  const status = el('p', 'login-status', '');
  const backBtn = el('button', 'login-btn', 'Back');
  backBtn.type = 'button';
  backBtn.id = 'favorites-back';
  backBtn.dataset.focusable = '';
  backBtn.dataset.action = 'back';
  backBtn.dataset.autofocus = '';
  const header = el('div', 'browse-header');
  const headerText = el('div', 'browse-header-text');
  headerText.append(
    el('h1', 'view__heading view__heading--small', 'Favorites'),
    el('p', 'view__subheading', 'Saved channels, movies and series on this TV'),
  );
  header.append(headerText, backBtn);
  root.append(header, status, listBox);

  function render() {
    listBox.replaceChildren();
    let entries = [];
    try {
      entries = ctx.favoritesStore?.list() ?? [];
    } catch {
      entries = [];
    }
    if (entries.length === 0) {
      status.textContent = 'No favorites yet. Use "Add to favorites" on a channel, movie or series.';
      return;
    }
    status.textContent = `${entries.length} favorite${entries.length === 1 ? '' : 's'}`;
    for (const type of ['live', 'vod', 'series']) {
      const group = entries.filter((entry) => entry.contentType === type);
      if (group.length === 0) continue;
      listBox.append(el('p', 'detail-pane__label', GROUP_LABELS[type]));
      for (const entry of group) {
        const rowWrap = el('div', 'cw-row');
        const artwork = createArtwork({ className: type === 'live' ? 'channel-thumb' : 'favorite-thumb' });
        artwork.set(null, entry.title ?? entry.providerId);
        const main = el('button', 'cw-main');
        main.type = 'button';
        main.dataset.focusable = '';
        main.dataset.action = 'open';
        main.dataset.favoriteKey = entry.key;
        main.append(
          el('span', 'cw-title', entry.title ?? entry.providerId),
          el('span', 'channel-sub', `${GROUP_LABELS[type]}${entry.categoryId ? ` · Category ${entry.categoryId}` : ''}`),
        );
        const remove = el('button', 'login-btn cw-remove', 'Remove');
        remove.type = 'button';
        remove.dataset.focusable = '';
        remove.dataset.action = 'remove';
        remove.dataset.favoriteKey = entry.key;
        rowWrap.append(artwork.el, main, remove);
        listBox.append(rowWrap);
      }
    }
  }

  function entryByKey(key) {
    try {
      return (ctx.favoritesStore?.list() ?? []).find((entry) => entry.key === key) ?? null;
    } catch {
      return null;
    }
  }

  return {
    el: root,
    mount() {
      render();
      ctx.focusManager.refresh();
    },
    unmount() {
      listBox.replaceChildren();
    },
    onActivate(targetEl) {
      const action = targetEl?.dataset?.action;
      if (action === 'back') {
        ctx.goBack();
        return;
      }
      const entry = entryByKey(targetEl?.dataset?.favoriteKey);
      if (action === 'remove') {
        if (entry) ctx.favoritesStore?.remove(entry.key);
        render();
        ctx.focusManager.refresh({ focusId: 'favorites-back' });
        return;
      }
      if (action === 'open' && entry) {
        if (entry.contentType === 'live') {
          ctx.navigate('player', { channel: { streamId: entry.providerId, name: entry.title, categoryId: entry.categoryId } });
        } else if (entry.contentType === 'vod') {
          ctx.navigate('content-detail', {
            kind: 'vod',
            item: {
              streamId: entry.providerId,
              title: entry.title,
              categoryId: entry.categoryId,
              containerExtension: entry.containerExtension,
            },
          });
        } else {
          ctx.navigate('series-detail', { seriesId: entry.seriesId, title: entry.title });
        }
      }
    },
  };
}
