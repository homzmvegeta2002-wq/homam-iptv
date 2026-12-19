// Pure spatial-navigation scoring — the geometric heart of remote control.
//
// Kept free of any DOM access so the "which element gets focus next"
// decision can be unit-tested in Node with plain rect fixtures. The DOM
// adapter (focus-manager.js) is responsible only for collecting rects,
// applying the resulting focus, and handling real key/pointer events.
//
// Rect shape: { left, top, right, bottom } (DOMRect-compatible subset).
// Scoring is tiered, which is how TV users expect a D-pad to behave in
// grids/lists/keyboards:
//   Tier 0 — "same band": the candidate's cross-axis range overlaps the
//            current element's (same row when moving left/right, same
//            column when moving up/down). Within the tier the smallest
//            edge gap along the movement axis wins, then the smallest
//            cross-axis center offset.
//   Tier 1 — everything else in the movement direction, scored the same.
// This guarantees the straight-ahead neighbour wins over a nearer
// diagonal element, while still falling back gracefully at grid edges
// and in irregular layouts.

export const DIRECTIONS = Object.freeze({
  UP: 'up',
  DOWN: 'down',
  LEFT: 'left',
  RIGHT: 'right',
});

function isFiniteRect(r) {
  return (
    r &&
    Number.isFinite(r.left) &&
    Number.isFinite(r.top) &&
    Number.isFinite(r.right) &&
    Number.isFinite(r.bottom)
  );
}

export function centerOf(rect) {
  return {
    x: (rect.left + rect.right) / 2,
    y: (rect.top + rect.bottom) / 2,
  };
}

/**
 * Score one candidate. Returns a number where SMALLER is better, or null
 * when the candidate is not eligible in the requested direction.
 */
export function scoreCandidate(current, candidate, direction) {
  if (!isFiniteRect(current) || !isFiniteRect(candidate)) return null;

  const cur = centerOf(current);
  const cand = centerOf(candidate);
  const dx = cand.x - cur.x;
  const dy = cand.y - cur.y;

  let primaryCenterDist;
  let crossCenterDist;
  let edgeGap;

  switch (direction) {
    case DIRECTIONS.RIGHT:
      if (dx <= 0) return null;
      primaryCenterDist = dx;
      crossCenterDist = Math.abs(dy);
      edgeGap = Math.max(0, candidate.left - current.right);
      break;
    case DIRECTIONS.LEFT:
      if (dx >= 0) return null;
      primaryCenterDist = -dx;
      crossCenterDist = Math.abs(dy);
      edgeGap = Math.max(0, current.left - candidate.right);
      break;
    case DIRECTIONS.DOWN:
      if (dy <= 0) return null;
      primaryCenterDist = dy;
      crossCenterDist = Math.abs(dx);
      edgeGap = Math.max(0, candidate.top - current.bottom);
      break;
    case DIRECTIONS.UP:
      if (dy >= 0) return null;
      primaryCenterDist = -dy;
      crossCenterDist = Math.abs(dx);
      edgeGap = Math.max(0, current.top - candidate.bottom);
      break;
    default:
      return null;
  }

  // Same-band tier: cross-axis ranges overlap (same row/column).
  const inSameBand =
    direction === DIRECTIONS.RIGHT || direction === DIRECTIONS.LEFT
      ? candidate.top < current.bottom && candidate.bottom > current.top
      : candidate.left < current.right && candidate.right > current.left;
  const tier = inSameBand ? 0 : 1;

  // Within a tier: gap dominates, cross-axis offset breaks ties, and the
  // small center-distance term keeps the result deterministic.
  return tier * 1_000_000 + edgeGap * 10 + crossCenterDist * 3 + primaryCenterDist * 0.01;
}

/**
 * Find the best candidate index for a directional move.
 * @param {object} currentRect
 * @param {object[]} candidateRects  rects in the same order as their elements
 * @param {string} direction         one of DIRECTIONS
 * @returns {number} index into candidateRects, or -1 if none is eligible
 */
export function findNearest(currentRect, candidateRects, direction) {
  if (!Array.isArray(candidateRects)) return -1;
  let bestIndex = -1;
  let bestScore = Infinity;
  for (let i = 0; i < candidateRects.length; i += 1) {
    const score = scoreCandidate(currentRect, candidateRects[i], direction);
    if (score !== null && score < bestScore) {
      bestScore = score;
      bestIndex = i;
    }
  }
  return bestIndex;
}
