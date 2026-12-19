// Per-section browse UI state (Phase 3), kept at app level so it
// survives the router's unmount/remount cycle (e.g. opening a series
// detail and pressing Back returns to the same category, query, and
// focused item). In-memory only; cleared on logout/account switch via
// clearAll() (wired by the app shell), so one account's position can
// never leak into another's browsing.

const DEFAULT_STATE = Object.freeze({
  zone: 'content',
  toolbarIndex: 0,
  categoryIndex: 0,
  contentIndex: 0,
  categoryId: 'all',
  query: '',
});

export function createBrowseStateStore() {
  const byType = new Map();

  return {
    get(type) {
      const key = String(type);
      return { ...DEFAULT_STATE, ...(byType.get(key) ?? {}) };
    },
    set(type, partial) {
      const key = String(type);
      byType.set(key, { ...(byType.get(key) ?? {}), ...partial });
    },
    clearAll() {
      byType.clear();
    },
  };
}
