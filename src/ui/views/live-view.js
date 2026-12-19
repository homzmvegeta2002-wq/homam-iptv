// Live TV browse screen (Phase 3): thin wrapper over the shared
// browse view. Browsing only — selecting a channel opens its detail
// screen; no stream is requested or played (Phase 4).

import { createBrowseView } from './browse-view.js';

export function createLiveView(ctx) {
  return createBrowseView(ctx, {
    type: 'live',
    title: 'Live TV',
    columns: 1,
    rowPitch: 104,
    gap: 12,
    emptyLabel: 'No channels in this category yet.',
    nameOf: (item) => item.name,
  });
}
