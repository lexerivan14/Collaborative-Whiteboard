// The maths behind pinch and wheel gestures, kept free of DOM events so it can
// be tested on its own.

import { screenToBoard, clampScale } from './coords.js';

const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * The view during a two-finger pinch: the board point that started under the
 * fingers' midpoint follows the midpoint, and the zoom follows how far apart
 * the fingers are compared with the start.
 * @param {import('./coords.js').View} start view when the pinch began
 */
export function pinchView(start, a0, b0, a, b) {
  const d0 = dist(a0, b0);
  const factor = d0 > 0 ? dist(a, b) / d0 : 1;
  const under = screenToBoard(start, mid(a0, b0));
  const scale = clampScale(start.scale * factor);
  const m = mid(a, b);
  return { x: m.x - under.x * scale, y: m.y - under.y * scale, scale };
}

const LINE_PX = 16;

/** Wheel deltas in pixels, whatever unit the browser reported them in. */
export function wheelPixels(e, pageHeight) {
  const unit = e.deltaMode === 1 ? LINE_PX : e.deltaMode === 2 ? pageHeight : 1;
  return { dx: e.deltaX * unit, dy: e.deltaY * unit };
}

/**
 * How much one wheel event zooms. Small trackpad pinch deltas zoom smoothly;
 * a mouse wheel notch zooms in a clear step; no single event more than 2x.
 */
export function wheelZoomFactor(dy) {
  return Math.min(2, Math.max(0.5, Math.exp(-dy * 0.005)));
}
