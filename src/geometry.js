// Measurements on the board, in board coordinates: the box around each
// element, whether a point touches an element, and moving elements.

import { LIMITS } from './validate.js';

/** Text boxes: font size follows the chosen thickness. */
export const TEXT = { lineHeight: 1.3, charWidth: 0.56, font: '"Inter", system-ui, sans-serif' };
export const fontSize = (width) => 12 + width * 3;

/** Sticky notes. */
export const NOTE = { width: 200, height: 160, padding: 14, minFont: 8, maxFont: 48, radius: 6 };

/** @typedef {{minX:number, minY:number, maxX:number, maxY:number}} Box */

/** @returns {Box} */
export function normalizeBox(a, b) {
  return { minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y), maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y) };
}

/** The box an element covers. Text size is estimated from its characters. */
export function elementBounds(el) {
  if (el.tool === 'text') {
    const size = fontSize(el.width);
    const lines = el.text.split('\n');
    const longest = Math.max(1, ...lines.map((l) => l.length));
    const p = el.points[0];
    return { minX: p.x, minY: p.y, maxX: p.x + longest * size * TEXT.charWidth, maxY: p.y + lines.length * size * TEXT.lineHeight };
  }
  if (el.tool === 'note') return normalizeBox(el.points[0], el.points[1]);
  const r = el.width / 2;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of el.points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX: minX - r, minY: minY - r, maxX: maxX + r, maxY: maxY + r };
}

/**
 * The box around all the ink on the board. Old pixel-eraser strokes are left
 * out: they only remove ink. Null when there is no ink.
 * @param {import('./model.js').Stroke[]} strokes
 * @returns {Box | null}
 */
export function strokeBounds(strokes) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of strokes) {
    if (s.tool === 'eraser') continue;
    const b = elementBounds(s);
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  return minX === Infinity ? null : { minX, minY, maxX, maxY };
}

/** Distance from point p to the segment a-b. */
export function segmentDistance(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function polylineDistance(p, pts, closed = false) {
  if (pts.length === 1) return Math.hypot(p.x - pts[0].x, p.y - pts[0].y);
  let d = Infinity;
  for (let i = 1; i < pts.length; i++) d = Math.min(d, segmentDistance(p, pts[i - 1], pts[i]));
  if (closed) d = Math.min(d, segmentDistance(p, pts[pts.length - 1], pts[0]));
  return d;
}

/**
 * The same path with points added so that no two neighbours are more than
 * step apart (the eraser tests points, so a long straight run needs some).
 */
export function densify(points, step) {
  const out = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const n = Math.min(1000, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
    for (let k = 1; k < n; k++) out.push({ x: a.x + (b.x - a.x) * (k / n), y: a.y + (b.y - a.y) * (k / n) });
    out.push(b);
  }
  return out;
}

/**
 * The runs of points that keep[i] marks as kept, each at least two points long
 * and at most max (longer runs are cut into pieces that share an end point).
 * @param {{x:number, y:number}[]} points @param {boolean[]} keep @param {number} max
 */
export function keptRuns(points, keep, max) {
  const runs = [];
  let run = [];
  const flush = () => {
    for (let i = 0; i + 1 < run.length; i += max - 1) runs.push(run.slice(i, i + max));
    run = [];
  };
  points.forEach((p, i) => { if (keep[i]) run.push(p); else flush(); });
  flush();
  return runs;
}

/** Points around an ellipse drawn in the box between two corners. */
export function ellipsePoints(a, b, n = 64) {
  const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
  const rx = Math.abs(b.x - a.x) / 2, ry = Math.abs(b.y - a.y) / 2;
  return Array.from({ length: n }, (_, i) => {
    const t = (i / n) * Math.PI * 2;
    return { x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t) };
  });
}

/** Whether point p (board units) touches el, allowing tol board units of slack. */
export function hitTest(el, p, tol) {
  const reach = tol + el.width / 2;
  switch (el.tool) {
    case 'eraser': return false;
    case 'pen':
    case 'line':
    case 'arrow': return polylineDistance(p, el.points) <= reach;
    case 'rect': {
      const [a, b] = el.points;
      const corners = [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
      return polylineDistance(p, corners, true) <= reach;
    }
    case 'ellipse': return polylineDistance(p, ellipsePoints(el.points[0], el.points[1]), true) <= reach;
    default: {
      const b = elementBounds(el);
      return p.x >= b.minX - tol && p.x <= b.maxX + tol && p.y >= b.minY - tol && p.y <= b.maxY + tol;
    }
  }
}

/** The element on top at point p, or null. */
export function topHit(elements, p, tol) {
  for (let i = elements.length - 1; i >= 0; i--) if (hitTest(elements[i], p, tol)) return elements[i];
  return null;
}

/** Whether all of el lies inside box. */
export function insideBox(el, box) {
  const b = elementBounds(el);
  return b.minX >= box.minX && b.minY >= box.minY && b.maxX <= box.maxX && b.maxY <= box.maxY;
}

const clampCoord = (v) => Math.max(-LIMITS.maxCoord, Math.min(LIMITS.maxCoord, Math.round(v * 100) / 100));

/** A copy of el moved by (dx, dy). */
export function moveElement(el, dx, dy) {
  return { ...el, points: el.points.map((p) => ({ x: clampCoord(p.x + dx), y: clampCoord(p.y + dy) })) };
}

/** The box around several elements (old pixel-eraser strokes left out), or null. */
export const groupBounds = (elements) => strokeBounds(elements);

/**
 * Resize handles on the selection box, in screen pixels: the box is drawn
 * pad px outside the elements, with a square of size px at each corner, which
 * a press within reach px picks up.
 */
export const HANDLE = { pad: 4, size: 8, reach: 9 };
export const CORNERS = ['nw', 'ne', 'se', 'sw'];

/** Where each corner handle sits, in board units, for a box at a zoom scale. */
export function handlePoints(box, scale) {
  const pad = HANDLE.pad / scale;
  const x0 = box.minX - pad, y0 = box.minY - pad, x1 = box.maxX + pad, y1 = box.maxY + pad;
  return { nw: { x: x0, y: y0 }, ne: { x: x1, y: y0 }, se: { x: x1, y: y1 }, sw: { x: x0, y: y1 } };
}

/** The corner whose handle is at p (board units), or null. */
export function handleAt(box, p, scale) {
  const pts = handlePoints(box, scale);
  const reach = HANDLE.reach / scale;
  for (const c of CORNERS) {
    if (Math.abs(p.x - pts[c].x) <= reach && Math.abs(p.y - pts[c].y) <= reach) return c;
  }
  return null;
}

/**
 * The box after dragging one corner by (dx, dy), the opposite corner staying
 * put. It never turns inside out and stays at least min across; with keepRatio
 * it keeps its proportions.
 * @param {Box} box @param {'nw'|'ne'|'se'|'sw'} corner
 */
export function resizeBox(box, corner, dx, dy, { min = 1, keepRatio = false } = {}) {
  const w = box.maxX - box.minX, h = box.maxY - box.minY;
  const west = corner.includes('w'), north = corner.includes('n');
  let nw = Math.max(min, w + (west ? -dx : dx));
  let nh = Math.max(min, h + (north ? -dy : dy));
  if (keepRatio && w > 0 && h > 0) {
    const s = Math.max(nw / w, nh / h);
    nw = Math.max(min, w * s);
    nh = Math.max(min, h * s);
  }
  const minX = west ? box.maxX - nw : box.minX;
  const minY = north ? box.maxY - nh : box.minY;
  return { minX, minY, maxX: minX + nw, maxY: minY + nh };
}

/**
 * A copy of el stretched from one box to another. Text keeps its shape and
 * changes font size instead; line thickness stays the same.
 */
export function scaleElement(el, from, to) {
  const fw = from.maxX - from.minX, fh = from.maxY - from.minY;
  const sx = fw > 0 ? (to.maxX - to.minX) / fw : 1;
  const sy = fh > 0 ? (to.maxY - to.minY) / fh : 1;
  const map = (p) => ({ x: clampCoord(to.minX + (p.x - from.minX) * sx), y: clampCoord(to.minY + (p.y - from.minY) * sy) });
  const out = { ...el, points: el.points.map(map) };
  if (el.tool === 'text') {
    const s = fw > 0 && fh > 0 ? Math.min(sx, sy) : fh > 0 ? sy : sx;
    const size = fontSize(el.width) * s;
    out.width = Math.max(LIMITS.minWidth, Math.min(LIMITS.maxWidth, Math.round(((size - 12) / 3) * 100) / 100));
  }
  return out;
}
