// Global search (Phase A): pure grouping/matching across the three
// content types, reusing content-filter's safe case-insensitive
// substring matcher (no RegExp built from user input). Views supply
// already-loaded normalized lists; this module never fetches.
import { searchItems } from './content-filter.js';

export const SEARCH_GROUPS = Object.freeze(['live', 'vod', 'series']);
export const MAX_RESULTS_PER_GROUP = 40;

const TITLE_GETTERS = {
  live: (item) => item?.name ?? '',
  vod: (item) => item?.title ?? '',
  series: (item) => item?.title ?? '',
};

/**
 * @param {string} query
 * @param {{live?:object[], vod?:object[], series?:object[]}} catalogs
 * @returns {{query:string, total:number,
 *            groups:{live:object[], vod:object[], series:object[]},
 *            groupCounts:{live:number, vod:number, series:number}}}
 *   Empty/whitespace query yields empty groups (no accidental full catalog).
 */
export function groupSearchResults(query, catalogs = {}) {
  const trimmed = typeof query === 'string' ? query.trim() : '';
  const groups = { live: [], vod: [], series: [] };
  if (trimmed === '') return { query: '', total: 0, groups, groupCounts: { live: 0, vod: 0, series: 0 } };

  for (const type of SEARCH_GROUPS) {
    const source = Array.isArray(catalogs[type]) ? catalogs[type] : [];
    groups[type] = searchItems(source, trimmed, TITLE_GETTERS[type]).slice(0, MAX_RESULTS_PER_GROUP);
  }
  const groupCounts = { live: groups.live.length, vod: groups.vod.length, series: groups.series.length };
  return {
    query: trimmed,
    total: groupCounts.live + groupCounts.vod + groupCounts.series,
    groups,
    groupCounts,
  };
}
