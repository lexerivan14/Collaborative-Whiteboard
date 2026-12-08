// Checks board data that comes from outside: imported files and the saved
// board. Only well-formed strokes get through, rebuilt field by field, so
// nothing unexpected reaches the board. Strokes from other people (on the sync
// server) go through the same checks, more strictly: see isValidStroke.

import { newId } from './ids.js';

export const LIMITS = {
  minWidth: 1,
  maxWidth: 64,
  maxPointsPerStroke: 10000,
  maxStrokes: 20000,
  maxCoord: 1e6,            // |x| and |y| in board units
  maxText: 2000,            // characters in a text box or sticky note
};

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
// What each kind of element is made of. Freehand strokes are a list of
// points; shapes and notes are the two corners they were dragged between;
// text sits at one point. Only text and notes carry text.
const SHAPES = { pen: 'path', eraser: 'path', rect: 2, ellipse: 2, line: 2, arrow: 2, note: 2, text: 1 };
export const TOOLS = new Set(Object.keys(SHAPES));
export const hasText = (tool) => tool === 'text' || tool === 'note';

const isCoord = (v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= LIMITS.maxCoord;

/** Returns a clean copy of the stroke, or null if it is not valid. Ids are checked by the caller. */
function cleanStroke(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const { color, width, tool, points } = raw;
  if (typeof color !== 'string' || !HEX.test(color)) return null;
  if (typeof width !== 'number' || !Number.isFinite(width) || width < LIMITS.minWidth || width > LIMITS.maxWidth) return null;
  if (!Object.hasOwn(SHAPES, tool)) return null;
  if (!Array.isArray(points) || points.length < 1 || points.length > LIMITS.maxPointsPerStroke) return null;
  if (SHAPES[tool] !== 'path' && points.length !== SHAPES[tool]) return null;
  let text;
  if (hasText(tool)) {
    text = raw.text;
    if (typeof text !== 'string' || text.length > LIMITS.maxText || (tool === 'text' && !text.trim())) return null;
  } else if (raw.text !== undefined) {
    return null;
  }
  const clean = [];
  for (const p of points) {
    if (!p || typeof p !== 'object' || !isCoord(p.x) || !isCoord(p.y)) return null;
    clean.push({ x: p.x, y: p.y });
  }
  const out = { id: raw.id, points: clean, color, width, tool };
  if (text !== undefined) out.text = text;
  return out;
}

const STROKE_KEYS = new Set(['id', 'points', 'color', 'width', 'tool', 'text']);

/**
 * Strict check for a stroke from someone else: it must be exactly what the app
 * makes, with a valid id and no extra fields, or it is refused whole.
 */
export function isValidStroke(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  if (typeof raw.id !== 'string' || !ID.test(raw.id)) return false;
  if (Object.keys(raw).some((k) => !STROKE_KEYS.has(k))) return false;
  if (!cleanStroke(raw)) return false;
  return raw.points.every((p) => Object.keys(p).length === 2);
}

/**
 * Reads board data: JSON text, an array of strokes, or { version, strokes }.
 * @returns {{strokes: import('./model.js').Stroke[], skipped: number, error?: string}}
 */
export function parseBoard(input) {
  let data = input;
  if (typeof input === 'string') {
    try { data = JSON.parse(input); } catch { return { strokes: [], skipped: 0, error: 'This file is not valid JSON.' }; }
  }
  const list = Array.isArray(data) ? data
    : (data && typeof data === 'object' && Array.isArray(data.strokes)) ? data.strokes
    : null;
  if (!list) return { strokes: [], skipped: 0, error: 'This file does not contain whiteboard strokes.' };
  if (list.length > LIMITS.maxStrokes) {
    return { strokes: [], skipped: 0, error: `Too many strokes (${list.length}); the limit is ${LIMITS.maxStrokes}.` };
  }

  const strokes = [];
  const seen = new Set();
  let skipped = 0;
  for (const raw of list) {
    const s = cleanStroke(raw);
    if (!s) { skipped++; continue; }
    if (typeof s.id !== 'string' || !ID.test(s.id) || seen.has(s.id)) s.id = newId();
    seen.add(s.id);
    strokes.push(s);
  }
  return { strokes, skipped };
}
