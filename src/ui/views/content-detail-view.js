// Live channel / Movie detail screen (Phase 3 browsing; Phase 6 adds
// the movie Play action).
//
// Shows normalized metadata that is already in memory from browsing —
// no extra API call and no stream URL on this screen. Movies offer a
// single autofocused Play button routing to the shared player view;
// live channels play directly from browsing (Phase 5), so this live
// variant remains a metadata/Back screen. Uses the global FocusManager.

import { createArtwork } from '../components/artwork.js';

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

export function createContentDetailView(ctx) {
  const { kind, item, categoryName } = ctx.routeParams ?? {};
  const isLive = kind === 'live';
  const title = isLive ? item?.name ?? 'Channel' : item?.title ?? 'Movie';

  const root = el('section', 'view view--detail');
  const artwork = createArtwork({ className: isLive ? 'detail-artwork--wide' : 'detail-artwork--poster' });
  artwork.set(isLive ? item?.logoUrl : item?.posterUrl, title);

  const rows = [];
  if (isLive) {
    rows.push(row('Channel', title));
    if (categoryName) rows.push(row('Category', categoryName));
    if (item?.epgChannelId) rows.push(row('EPG channel', item.epgChannelId));
    if (item?.added) rows.push(row('Added', item.added));
  } else {
    rows.push(row('Title', title));
    if (item?.releaseDate) rows.push(row('Release date', item.releaseDate));
    if (item?.rating) rows.push(row('Rating', item.rating));
    if (item?.genre) rows.push(row('Genre', item.genre));
    if (categoryName) rows.push(row('Category', categoryName));
  }
  const list = el('ul', 'diag-list detail-meta');
  list.replaceChildren(...rows);

  const backBtn = el('button', 'login-btn', 'Back');
  backBtn.type = 'button';
  backBtn.id = 'detail-back';
  backBtn.dataset.focusable = '';
  if (isLive) backBtn.dataset.autofocus = '';
  backBtn.dataset.action = 'back';

  // Phase 6: movie detail offers Play (autofocus owner, so returning
  // from the player restores focus here). Live detail keeps Back only
  // (live channels play directly from browsing since Phase 5).
  let playBtn = null;
  if (!isLive) {
    playBtn = el('button', 'login-btn login-btn--primary', 'Play');
    playBtn.type = 'button';
    playBtn.id = 'movie-play';
    playBtn.dataset.focusable = '';
    playBtn.dataset.autofocus = '';
    playBtn.dataset.action = 'play';
  }

  function favoriteEntry() {
    return isLive
      ? { contentType: 'live', providerId: item?.streamId, title, categoryId: item?.categoryId }
      : {
          contentType: 'vod',
          providerId: item?.streamId,
          title,
          categoryId: item?.categoryId,
          containerExtension: item?.containerExtension ?? null,
        };
  }

  const favoriteBtn = el('button', 'login-btn', 'Add to favorites');
  favoriteBtn.type = 'button';
  favoriteBtn.id = 'detail-favorite';
  favoriteBtn.dataset.focusable = '';
  favoriteBtn.dataset.action = 'toggle-favorite';
  try {
    if (ctx.favoritesStore?.has(favoriteEntry())) favoriteBtn.textContent = 'Remove from favorites';
  } catch {
    /* favorites are optional */
  }

  const side = el('div', 'detail-side');
  side.append(
    el('h1', 'view__heading view__heading--small', title),
    list,
    el('p', 'login-status', isLive ? 'Open this channel from Live TV browsing to watch.' : ''),
    ...(playBtn ? [playBtn] : []),
    favoriteBtn,
    backBtn,
  );

  const layout = el('div', 'detail-layout');
  layout.append(artwork.el, side);
  root.append(layout);

  return {
    el: root,
    mount() {
      ctx.focusManager.refresh();
    },
    unmount() {
      list.replaceChildren();
    },
    onActivate(targetEl) {
      const action = targetEl?.dataset?.action;
      if (action === 'toggle-favorite') {
        try {
          const result = ctx.favoritesStore?.toggle(favoriteEntry());
          if (result) favoriteBtn.textContent = result.favorited ? 'Remove from favorites' : 'Add to favorites';
        } catch {
          /* favorites are optional */
        }
      } else if (action === 'back') ctx.goBack();
      else if (action === 'play' && !isLive) {
        ctx.navigate('player', { kind: 'vod', movie: item, categoryName });
      }
    },
  };
}
