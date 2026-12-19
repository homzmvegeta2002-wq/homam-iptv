// Series browse screen (Phase 3): thin wrapper over the shared
// browse view. Browsing only — selecting a series opens its detail
// screen (seasons/episodes metadata); no episode playback (Phase 4).

import { createBrowseView } from './browse-view.js';

export function createSeriesBrowseView(ctx) {
  return createBrowseView(ctx, {
    type: 'series',
    title: 'Series',
    columns: 5,
    rowPitch: 320,
    gap: 20,
    emptyLabel: 'No series in this category yet.',
    nameOf: (item) => item.title,
  });
}
