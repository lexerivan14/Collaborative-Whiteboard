// Copy, cut, paste and duplicate. Copied elements go on the system clipboard
// as JSON, so they paste into another board, tab or browser window. Pasting
// plain text from anywhere else makes a text box. Pasted data is checked like
// an imported file before it reaches the board.

import { parseBoard, LIMITS } from './validate.js';
import { groupBounds, moveElement } from './geometry.js';
import { newId } from './ids.js';

const MARK = 'whiteboard';

/** The clipboard text for some elements. */
export function serializeClip(strokes) {
  return JSON.stringify({ [MARK]: 1, strokes });
}

/**
 * What a pasted text holds: elements copied from a board (this app's own
 * format, or a board file's JSON), or plain text.
 * @returns {{strokes: import('./model.js').Stroke[]} | {text: string} | null}
 */
export function readClip(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  const t = text.trim();
  if (t[0] === '{' || t[0] === '[') {
    let data;
    try { data = JSON.parse(t); } catch { data = undefined; }
    const ours = data && typeof data === 'object' && (data[MARK] === 1 || Array.isArray(data) || Array.isArray(data.strokes));
    if (ours) {
      const parsed = parseBoard(data);
      if (!parsed.error && parsed.strokes.length) return { strokes: parsed.strokes.filter((s) => s.tool !== 'eraser') };
    }
  }
  return { text: text.replace(/\r\n?/g, '\n').replace(/\s+$/, '').slice(0, LIMITS.maxText) };
}

/** Copies of elements with new ids, moved by (dx, dy). */
export function copiesOf(strokes, dx, dy) {
  return strokes.map((s) => ({ ...moveElement(s, dx, dy), id: newId() }));
}

/** Copies of elements with new ids, centered on point p. */
export function centeredAt(strokes, p) {
  const b = groupBounds(strokes);
  if (!b) return copiesOf(strokes, 0, 0);
  return copiesOf(strokes, p.x - (b.minX + b.maxX) / 2, p.y - (b.minY + b.maxY) / 2);
}

const inField = (t) => t instanceof Element && t.closest('input, textarea, [contenteditable]');

/**
 * @param {{model:ReturnType<import('./model.js').createModel>,
 *   tools:ReturnType<import('./tools.js').createTools>,
 *   settings:ReturnType<import('./settings.js').createSettings>,
 *   camera:{get:() => {scale:number}},
 *   canEdit:() => boolean, pastePoint:() => {x:number, y:number},
 *   notify:(text:string) => void}} opts
 *   pastePoint: where pasted things go (the pointer, or the middle of the view), in board units.
 */
export function createClipboard({ model, tools, settings, camera, canEdit, pastePoint, notify }) {
  let lastPaste = null;   // { key, x, y, n }: pasting the same thing again steps it aside

  const selected = () => tools.selectedElements().filter((s) => s.tool !== 'eraser');

  /** Puts new elements on the board and selects them. */
  function place(strokes) {
    if (model.strokes().length + strokes.length > LIMITS.maxStrokes) {
      notify('The board is full, so nothing was pasted.');
      return;
    }
    model.addStrokes(strokes);
    settings.set({ tool: 'select' });
    tools.select(strokes.map((s) => s.id));
  }

  function onCopy(e, cut) {
    if (inField(e.target) || !e.clipboardData) return;
    const els = selected();
    if (!els.length) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', serializeClip(els));
    if (cut && canEdit()) tools.deleteSelection();
  }

  function onPaste(e) {
    if (inField(e.target) || !canEdit() || !e.clipboardData) return;
    const clip = readClip(e.clipboardData.getData('text/plain'));
    if (!clip) {
      if ([...e.clipboardData.items].some((i) => i.kind === 'file')) notify('Only text and board items can be pasted here.');
      return;
    }
    e.preventDefault();
    const p = pastePoint();
    // The same thing pasted at the same spot again steps down and right, so copies do not hide each other.
    const key = 'strokes' in clip ? clip.strokes.map((s) => s.id).join() : clip.text;
    const same = lastPaste && lastPaste.key === key && lastPaste.x === p.x && lastPaste.y === p.y;
    const n = same ? lastPaste.n + 1 : 0;
    lastPaste = { key, x: p.x, y: p.y, n };
    const step = (20 / camera.get().scale) * n;
    const at = { x: p.x + step, y: p.y + step };

    if ('strokes' in clip) {
      place(centeredAt(clip.strokes, at));
    } else {
      const { color, width } = settings.get();
      const text = { id: newId(), tool: 'text', points: [{ x: 0, y: 0 }], text: clip.text, color, width };
      place(centeredAt([text], at));
    }
  }

  document.addEventListener('copy', (e) => onCopy(e, false));
  document.addEventListener('cut', (e) => onCopy(e, true));
  document.addEventListener('paste', onPaste);

  return {
    /** Copies the selection just beside itself. @returns {boolean} whether there was one */
    duplicate() {
      const els = selected();
      if (!els.length || !canEdit()) return false;
      const d = 20 / camera.get().scale;
      place(copiesOf(els, d, d));
      return true;
    },
  };
}
