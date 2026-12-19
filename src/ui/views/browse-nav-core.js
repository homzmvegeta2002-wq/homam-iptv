// Pure browse navigation state machine (Phase 3).
//
// Zones: 'toolbar' (Search / Refresh / optional Sign-in-again) →
// 'sidebar' (categories) → 'content' (windowed grid/list). The DOM
// view owns rendering; every focus decision lives here so it can be
// unit-tested without a TV.
//
// Movement rules (predictable TV behaviour):
//   toolbar:  Left/Right move between buttons; Down → sidebar;
//             Enter activates (effect 'toolbar').
//   sidebar:  Up/Down move the category cursor (clamped) and emit
//             'category' so the content previews it immediately;
//             Up at the top → toolbar; Right or Enter → content
//             (Enter also emits 'category' so the chosen one applies).
//   content:  arrows move by grid geometry (columns); Left at column
//             0 → sidebar; Up at row 0 → toolbar; Enter emits
//             'activateItem' with the focused index.
// Back is intentionally NOT handled here: the view routes it (closes
// search, else pops the route).

export const ZONES = Object.freeze({ TOOLBAR: 'toolbar', SIDEBAR: 'sidebar', CONTENT: 'content' });

const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));

export function createBrowseNavState({
  columns = 1,
  toolbarCount = 2,
  categoryCount = 1,
  itemCount = 0,
  initial = {},
} = {}) {
  const state = {
    zone: ZONES.CONTENT,
    toolbarIndex: 0,
    categoryIndex: 0,
    contentIndex: 0,
    columns: Math.max(1, Math.trunc(columns) || 1),
    toolbarCount: Math.max(1, Math.trunc(toolbarCount) || 1),
    categoryCount: Math.max(1, Math.trunc(categoryCount) || 1),
    itemCount: Math.max(0, Math.trunc(itemCount) || 0),
    ...initial,
  };
  return clampState(state);
}

export function clampState(state) {
  return {
    ...state,
    toolbarIndex: clamp(state.toolbarIndex ?? 0, 0, Math.max(0, (state.toolbarCount ?? 1) - 1)),
    categoryIndex: clamp(state.categoryIndex ?? 0, 0, Math.max(0, (state.categoryCount ?? 1) - 1)),
    contentIndex: clamp(state.contentIndex ?? 0, 0, Math.max(0, (state.itemCount ?? 0) - 1)),
    columns: Math.max(1, state.columns ?? 1),
  };
}

/** Re-clamp after counts change (load/filter/refresh). Returns a new state. */
export function withCounts(state, { toolbarCount, categoryCount, itemCount, columns } = {}) {
  return clampState({
    ...state,
    ...(toolbarCount !== undefined ? { toolbarCount: Math.max(1, toolbarCount) } : {}),
    ...(categoryCount !== undefined ? { categoryCount: Math.max(1, categoryCount) } : {}),
    ...(itemCount !== undefined ? { itemCount: Math.max(0, itemCount) } : {}),
    ...(columns !== undefined ? { columns: Math.max(1, columns) } : {}),
  });
}

/**
 * Apply one directional/enter action.
 * @returns {{state:object, effects:Array<object>}}
 *   effects: {type:'toolbar',index} | {type:'category',index} | {type:'item',index}
 */
export function reduceBrowseNav(state, action) {
  const s = clampState(state);
  const effects = [];
  let next = { ...s };

  if (s.zone === ZONES.TOOLBAR) {
    if (action === 'left') next.toolbarIndex = clamp(s.toolbarIndex - 1, 0, s.toolbarCount - 1);
    else if (action === 'right') next.toolbarIndex = clamp(s.toolbarIndex + 1, 0, s.toolbarCount - 1);
    else if (action === 'down') next.zone = ZONES.SIDEBAR;
    else if (action === 'enter') effects.push({ type: 'toolbar', index: s.toolbarIndex });
  } else if (s.zone === ZONES.SIDEBAR) {
    if (action === 'up') {
      if (s.categoryIndex > 0) {
        next.categoryIndex = s.categoryIndex - 1;
        effects.push({ type: 'category', index: next.categoryIndex });
      } else {
        next.zone = ZONES.TOOLBAR;
      }
    } else if (action === 'down') {
      const moved = clamp(s.categoryIndex + 1, 0, s.categoryCount - 1);
      if (moved !== s.categoryIndex) {
        next.categoryIndex = moved;
        effects.push({ type: 'category', index: moved });
      }
    } else if (action === 'right') {
      next.zone = ZONES.CONTENT;
    } else if (action === 'enter') {
      effects.push({ type: 'category', index: s.categoryIndex });
      next.zone = ZONES.CONTENT;
    }
  } else if (s.zone === ZONES.CONTENT) {
    const cols = s.columns;
    const last = Math.max(0, s.itemCount - 1);
    if (action === 'left') {
      if (s.itemCount === 0 || s.contentIndex % cols === 0) next.zone = ZONES.SIDEBAR;
      else next.contentIndex = s.contentIndex - 1;
    } else if (action === 'right') {
      next.contentIndex = clamp(s.contentIndex + 1, 0, last);
    } else if (action === 'up') {
      if (s.itemCount === 0 || s.contentIndex < cols) next.zone = ZONES.TOOLBAR;
      else next.contentIndex = clamp(s.contentIndex - cols, 0, last);
    } else if (action === 'down') {
      next.contentIndex = clamp(s.contentIndex + cols, 0, last);
    } else if (action === 'enter') {
      if (s.itemCount > 0) effects.push({ type: 'item', index: s.contentIndex });
    }
  }

  return { state: clampState(next), effects };
}
