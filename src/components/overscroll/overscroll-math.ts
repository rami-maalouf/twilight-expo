// pure overscroll math shared by the scroll handler, the android pull
// gesture and the reacting elements. every function is a worklet so it runs
// on the ui thread.

export type OverscrollMetrics = {
  // contentOffset.y from the scroll event
  offset: number;
  contentHeight: number;
  viewportHeight: number;
  // the content insets the scroll view applies at each edge
  insetTop: number;
  insetBottom: number;
};

export type OverscrollDistances = { top: number; bottom: number };

// the largest offset the content can rest at
export function maxScrollOffset(metrics: Omit<OverscrollMetrics, 'offset'>): number {
  'worklet';
  const minOffset = -metrics.insetTop;
  return Math.max(minOffset, metrics.contentHeight + metrics.insetBottom - metrics.viewportHeight);
}

// points the content is pulled past each edge; zero while inside the range
export function overscrollDistances(metrics: OverscrollMetrics): OverscrollDistances {
  'worklet';
  const minOffset = -metrics.insetTop;
  const maxOffset = maxScrollOffset(metrics);
  return {
    top: Math.max(0, minOffset - metrics.offset),
    bottom: Math.max(0, metrics.offset - maxOffset),
  };
}

// the pull distance at which an effect reaches half of its strength
export const overscrollHalfDistance = 160;

// eases a pull into 0..1: small pulls stay subtle, larger pulls keep adding
// light, and a long "rope climb" approaches but never passes full strength
export function overscrollIntensity(distance: number, halfDistance?: number): number {
  'worklet';
  if (!(distance > 0)) return 0;
  // a literal, not overscrollHalfDistance: a worklet on the ui thread does not
  // capture module constants used in default parameters
  const half = halfDistance ?? 160;
  return distance / (distance + half);
}

// extra offset for the item at `index` while the list is pulled past an
// edge, so the items spread apart a little like a stretched rope. `fromEdge`
// counts items away from the pulled edge; items further away move more.
export function overscrollSpread(intensity: number, fromEdge: number, step = 10, maxSteps = 6): number {
  'worklet';
  return intensity * step * Math.min(Math.max(fromEdge, 0), maxSteps);
}

// android lists stop at their edges, so the app makes its own bounce: the
// finger travel past an edge is resisted like the ios rubber band, so the
// content follows the finger less and less and never passes `dimension`
export function rubberBand(travel: number, dimension: number, coefficient = 0.55): number {
  'worklet';
  if (!(travel > 0) || !(dimension > 0)) return 0;
  return (1 - 1 / ((travel * coefficient) / dimension + 1)) * dimension;
}

export type EdgePull = {
  // finger travel past each edge, before the rubber band
  top: number;
  bottom: number;
};

// adds one finger move (`dy`, positive downward) to the pull at the edges.
// a pull only starts while the list rests at that edge and only grows while
// the finger keeps moving away from the content; moving back first unwinds
// the pull, and the list only scrolls again once the pull is gone.
export function stepEdgePull(pull: EdgePull, dy: number, atTop: boolean, atBottom: boolean): EdgePull {
  'worklet';
  let top = pull.top;
  let bottom = pull.bottom;
  if (top > 0 || (atTop && dy > 0)) {
    top = Math.max(0, top + dy);
  } else if (bottom > 0 || (atBottom && dy < 0)) {
    bottom = Math.max(0, bottom - dy);
  }
  return { top, bottom };
}

export type LightMotion = {
  // fractions of the light's half width and half height it drifts from
  // its home position
  dx: number;
  dy: number;
  // size of the light
  scale: number;
  // 0..1 brightness of the light
  flicker: number;
};

// the drift of one cloud at `time` (one loop per unit). every wave has a
// whole number of cycles per loop, so the loop has no visible seam, and each
// cloud has its own phase, speed and direction, so the clouds wander past
// each other instead of moving in step.
export function lightMotion(time: number, index: number): LightMotion {
  'worklet';
  const turn = time * 2 * Math.PI;
  const phase = index * 1.7;
  const direction = index % 2 === 0 ? 1 : -1;
  const slow = 1 + (index % 2);
  const fast = 2 + (index % 3);
  return {
    dx: 0.3 * Math.sin(direction * slow * turn + phase),
    dy: 0.2 * Math.sin(fast * turn + 2 * phase),
    scale: 1 + 0.2 * Math.sin(slow * turn + 1.3 * phase),
    flicker: 0.75 + 0.25 * Math.sin(direction * fast * turn + 0.7 * phase),
  };
}
