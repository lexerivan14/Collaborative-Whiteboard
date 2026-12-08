// Moving boards in and out: reading an imported JSON file and exporting the
// board as a PNG image.

import { parseBoard } from './validate.js';
import { strokeBounds } from './geometry.js';
import { drawStroke } from './renderer.js';

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const PNG = { padding: 24, scale: 2, maxSide: 8192 };

/**
 * Reads a JSON file the user picked and checks every stroke.
 * @param {File} file
 * @returns {Promise<ReturnType<typeof parseBoard>>}
 */
export async function readBoardFile(file) {
  if (file.size > MAX_FILE_BYTES) {
    return { strokes: [], skipped: 0, error: 'This file is too large to import (over 20 MB).' };
  }
  let text;
  try { text = await file.text(); } catch { return { strokes: [], skipped: 0, error: 'This file could not be read.' }; }
  return parseBoard(text);
}

/**
 * Draws the ink on the board onto a new canvas on the paper colour, cropped to
 * the ink with some padding. Null when there is no ink.
 * @param {import('./model.js').Stroke[]} strokes @param {string} paper
 */
export function renderPng(strokes, paper) {
  const b = strokeBounds(strokes);
  if (!b) return null;
  const w = b.maxX - b.minX + PNG.padding * 2;
  const h = b.maxY - b.minY + PNG.padding * 2;
  const scale = Math.min(PNG.scale, PNG.maxSide / w, PNG.maxSide / h);

  // Ink goes on its own transparent layer so eraser strokes cut only ink,
  // then the layer is placed on the paper.
  const ink = document.createElement('canvas');
  ink.width = Math.max(1, Math.round(w * scale));
  ink.height = Math.max(1, Math.round(h * scale));
  const ictx = ink.getContext('2d');
  ictx.setTransform(scale, 0, 0, scale, (PNG.padding - b.minX) * scale, (PNG.padding - b.minY) * scale);
  for (const s of strokes) drawStroke(ictx, s);

  const out = document.createElement('canvas');
  out.width = ink.width;
  out.height = ink.height;
  const octx = out.getContext('2d');
  octx.fillStyle = paper;
  octx.fillRect(0, 0, out.width, out.height);
  octx.drawImage(ink, 0, 0);
  return out;
}

/**
 * Saves the board as whiteboard.png.
 * @returns {Promise<'saved'|'empty'|'failed'>}
 */
export async function exportPng(strokes, paper) {
  const canvas = renderPng(strokes, paper);
  if (!canvas) return 'empty';
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return 'failed';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'whiteboard.png';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return 'saved';
}
