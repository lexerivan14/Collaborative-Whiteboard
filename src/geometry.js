// Measurements on the board, in board coordinates: the box around each
// element, whether a point touches an element, and moving elements.

import { LIMITS } from './validate.js';

/** Text boxes: font size follows the chosen thickness. */
export const TEXT = { lineHeight: 1.3, charWidth: 0.56, font: '"Inter", system-ui, sans-serif' };
export const fontSize = (width) => 12 + width * 3;

/** Sticky notes. */
export const NOTE = { width: 200, height: 160, padding: 14, fontSize: 18, radius: 6 };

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

function segmentDistance(p, a, b) {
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
