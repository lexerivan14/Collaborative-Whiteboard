// The one place that converts between screen and board coordinates.
// Screen points are CSS pixels from the canvas's top-left corner. Board points
// are where things live on the board. A view says where the board's origin sits
// on screen (x, y) and how far it is zoomed (scale):
//   screen = board * scale + offset
// The default view is the identity, where the two are equal.

/** @typedef {{x:number, y:number, scale:number}} View */

export const ZOOM = { min: 0.1, max: 8 };

/** @returns {View} */
export function createView({ x = 0, y = 0, scale = 1 } = {}) {
  if (!Number.isFinite(scale) || scale <= 0) throw new Error('View scale must be a positive number');
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('View offset must be finite');
  return { x, y, scale };
}

export const clampScale = (s) => Math.min(ZOOM.max, Math.max(ZOOM.min, s));

/** Moves the board by a distance in screen pixels. */
export function panBy(view, dx, dy) {
  return { x: view.x + dx, y: view.y + dy, scale: view.scale };
}

/** Zooms by a factor around a screen point, which stays over the same spot on the board. */
export function zoomAt(view, p, factor) {
  const under = screenToBoard(view, p);
  const scale = clampScale(view.scale * factor);
  return { x: p.x - under.x * scale, y: p.y - under.y * scale, scale };
}

/**
 * The view that shows the whole box, centred in the viewport minus the insets
 * (room for the toolbar). It zooms out as far as needed but never in past 100%.
 * @param {{minX:number,minY:number,maxX:number,maxY:number}|null} bounds
 * @param {{width:number,height:number}} viewport
 * @param {{top:number,right:number,bottom:number,left:number}} insets
 */
export function fitView(bounds, viewport, insets) {
  if (!bounds) return createView();
  const freeW = Math.max(1, viewport.width - insets.left - insets.right);
  const freeH = Math.max(1, viewport.height - insets.top - insets.bottom);
  const w = Math.max(1e-9, bounds.maxX - bounds.minX);
  const h = Math.max(1e-9, bounds.maxY - bounds.minY);
  const scale = clampScale(Math.min(1, freeW / w, freeH / h));
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cy = (bounds.minY + bounds.maxY) / 2;
  return {
    x: insets.left + freeW / 2 - cx * scale,
    y: insets.top + freeH / 2 - cy * scale,
    scale,
  };
}

/** Holds the current view and tells listeners when it changes. */
export function createCamera(initial = createView()) {
  let view = createView(initial);
  const listeners = new Set();
  return {
    /** @returns {View} */
    get: () => view,
    /** @param {View} next */
    set(next) {
      const v = createView(next);
      if (v.x === view.x && v.y === view.y && v.scale === view.scale) return;
      view = v;
      for (const fn of listeners) fn(view);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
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
