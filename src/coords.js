// The one place that converts between screen and board coordinates.
// Screen points are CSS pixels from the canvas's top-left corner. Board points
// are where things live on the board. A view says where the board's origin sits
// on screen (x, y) and how far it is zoomed (scale):
//   screen = board * scale + offset
// Until pan and zoom arrive the view is the identity, so the two are equal.

/** @typedef {{x:number, y:number, scale:number}} View */

/** @returns {View} */
export function createView({ x = 0, y = 0, scale = 1 } = {}) {
  if (!Number.isFinite(scale) || scale <= 0) throw new Error('View scale must be a positive number');
  return { x, y, scale };
}

/** @param {View} view @param {{x:number,y:number}} p */
export function screenToBoard(view, p) {
  return { x: (p.x - view.x) / view.scale, y: (p.y - view.y) / view.scale };
}

/** @param {View} view @param {{x:number,y:number}} p */
export function boardToScreen(view, p) {
  return { x: p.x * view.scale + view.x, y: p.y * view.scale + view.y };
}

/**
 * The canvas transform that draws board coordinates on a canvas whose pixels
 * are device pixels: pass it to ctx.setTransform(...).
 * @param {View} view @param {number} dpr
 */
export function viewTransform(view, dpr) {
  const s = view.scale * dpr;
  return [s, 0, 0, s, view.x * dpr, view.y * dpr];
}
