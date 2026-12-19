// Movies / VOD browse screen (Phase 3): thin wrapper over the shared
// browse view. Browsing only — selecting a movie opens its detail
// screen; no playback URL is generated (Phase 4).

import { createBrowseView } from './browse-view.js';

export function createMoviesView(ctx) {
  return createBrowseView(ctx, {
    type: 'vod',
    title: 'Movies',
    columns: 5,
    rowPitch: 320,
    gap: 20,
    emptyLabel: 'No movies in this category yet.',
    nameOf: (item) => item.title,
  });
}
