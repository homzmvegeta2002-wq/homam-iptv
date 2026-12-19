// Pure search/filter/count helpers for Phase 3 browsing.
// Local only — filtering a loaded list never triggers API requests.
// Matching is case-insensitive substring on plain strings (no RegExp
// is built from user input, so special characters are always safe),
// and original panel order is preserved in results.

export const UNCATEGORIZED_KEY = '__uncategorized__';

function normalizeText(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

/**
 * Filter items by category. `null` / undefined / '' / 'all' means
 * "everything"; UNCATEGORIZED_KEY matches items whose categoryId is
 * null, missing, or empty. IDs compare as strings (panel ids flip
 * between number/string across endpoints).
 */
export function filterByCategory(items, categoryId) {
  if (!Array.isArray(items)) return [];
  if (categoryId === null || categoryId === undefined || categoryId === '' || categoryId === 'all') {
    return [...items];
  }
  if (categoryId === UNCATEGORIZED_KEY) {
    return items.filter((item) => item?.categoryId === null || item?.categoryId === undefined || item?.categoryId === '');
  }
  const wanted = String(categoryId);
  return items.filter((item) => item?.categoryId !== null && item?.categoryId !== undefined && String(item.categoryId) === wanted);
}

/**
 * Case-insensitive substring search over `getTitle(item)` (defaults to
 * the item's title/name fields). Empty/whitespace query returns a copy
 * of all items. Internal whitespace runs in the query and titles are
 * collapsed so "star  wars" still matches "Star Wars".
 */
export function searchItems(items, query, getTitle) {
  if (!Array.isArray(items)) return [];
  const titleOf = typeof getTitle === 'function'
    ? getTitle
    : (item) => item?.title ?? item?.name ?? '';
  const needle = normalizeText(query).replace(/\s+/g, ' ');
  if (needle === '') return [...items];
  return items.filter((item) => normalizeText(String(titleOf(item) ?? '')).replace(/\s+/g, ' ').includes(needle));
}

/**
 * Count items per categoryId (string keys). Items without a category
 * count under UNCATEGORIZED_KEY. Returns a plain object for easy use
 * in sidebar rendering/tests.
 */
export function countByCategory(items) {
  const counts = {};
  if (!Array.isArray(items)) return counts;
  for (const item of items) {
    const key =
      item?.categoryId === null || item?.categoryId === undefined || item?.categoryId === ''
        ? UNCATEGORIZED_KEY
        : String(item.categoryId);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

/**
 * Tiny debounce (trailing edge). Returns a function with a cancel()
 * method; timers are cleared on cancel so views can fire-and-forget
 * safely on unmount. `scheduleFn`/`cancelFn` are injectable for tests
 * but default to the platform timers.
 */
export function debounce(fn, waitMs = 150, scheduleFn = setTimeout, cancelFn = clearTimeout) {
  let handle = null;
  function debounced(...args) {
    if (handle !== null) cancelFn(handle);
    handle = scheduleFn(() => {
      handle = null;
      fn(...args);
    }, waitMs);
  }
  debounced.cancel = () => {
    if (handle !== null) {
      cancelFn(handle);
      handle = null;
    }
  };
  return debounced;
}
