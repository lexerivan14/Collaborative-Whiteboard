// The board's strokes, kept in a Yjs document so several people can change
// them at once and always end up with the same board. Locally it works like a
// list of actions: add, remove, clear, load, with undo and redo. Undo only
// takes back your own changes, never someone else's.

import * as Y from 'yjs';

/**
 * @typedef {{x:number, y:number}} Point             in board coordinates
 * @typedef {{id:string, points:Point[], color:string, width:number, tool:string, text?:string}} Stroke
 *   tool: pen | eraser | rect | ellipse | line | arrow | text | note (see validate.js)
 * @typedef {{type:'add', stroke:Stroke} | {type:'reset'} | {type:'history'} | {type:'title'}} Change
 *   add: one stroke was added at the top, so it can be drawn on its own
 *   reset: anything else changed the strokes; redraw them all
 *   history: only what undo or redo can do changed
 *   title: the board's title changed
 */

const copyStroke = (s) => ({ ...s, points: s.points.map((p) => ({ x: p.x, y: p.y })) });
// Elements are stored whole: shapes, text and notes have the same fields as a
// stroke (two corners, or one point) plus text where they hold some.

function checkStroke(stroke) {
  if (!stroke || typeof stroke.id !== 'string' || !stroke.id) throw new Error('A stroke needs an id');
  if (!Array.isArray(stroke.points) || !stroke.points.length) throw new Error('A stroke needs at least one point');
}

/** The name of the shared list in the Yjs document. The server checks the same name. */
export const STROKES = 'strokes';
/** The shared map that holds the board's title (its only entry, 'title'). */
export const META = 'meta';
export const MAX_TITLE = 100;

const cleanTitle = (t) => (typeof t === 'string' ? t.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE) : '');

/**
 * @param {{strokes?: Stroke[], title?: string, doc?: Y.Doc}} [opts]
 *   strokes: a starting board (such as a saved one), which undo never goes past.
 *   title: its title.
 *   doc: the shared document; a private one is made if none is given.
 */
export function createModel({ strokes = [], title = '', doc = new Y.Doc() } = {}) {
  strokes.forEach(checkStroke);
  const list = doc.getArray(STROKES);
  const meta = doc.getMap(META);
  const mine = { local: true };            // marks this person's own changes
  if (strokes.length) doc.transact(() => list.push(strokes.map(copyStroke)), { initial: true });
  if (cleanTitle(title)) doc.transact(() => meta.set('title', cleanTitle(title)), { initial: true });

  const history = new Y.UndoManager(list, { trackedOrigins: new Set([mine]), captureTimeout: 0 });
  const listeners = new Set();
  /** @param {Change} change */
  const emit = (change) => { for (const fn of listeners) fn(change); };

  /** @type {Stroke[]|null} */
  let cache = null;
  const current = () => (cache ??= list.toArray());

  list.observe((event) => {
    cache = null;
    // One stroke added at the top (the usual case while drawing) can be drawn on its own.
    const d = event.changes.delta;
    const ins = d.length && d[d.length - 1].insert;
    const before = d.length === 2 ? d[0].retain : d.length === 1 ? 0 : -1;
    if (ins && ins.length === 1 && before === list.length - 1) emit({ type: 'add', stroke: ins[0] });
    else emit({ type: 'reset' });
  });
  meta.observe(() => emit({ type: 'title' }));
  for (const ev of ['stack-item-added', 'stack-item-popped', 'stack-cleared']) {
    history.on(ev, () => emit({ type: 'history' }));
  }

  const change = (fn) => doc.transact(fn, mine);

  return {
    doc,

    /** The strokes on the board now, oldest first. Treat as read-only. */
    strokes: current,

    /** @param {Stroke} stroke */
    addStroke(stroke) {
      checkStroke(stroke);
      change(() => list.push([copyStroke(stroke)]));
    },

    /** Adds several strokes on top, as one undo step. @param {Stroke[]} strokes */
    addStrokes(strokes) {
      strokes.forEach(checkStroke);
      if (!strokes.length) return;
      change(() => list.push(strokes.map(copyStroke)));
    },

    /**
     * Moves elements to the top (toEnd) or the bottom of the board, keeping
     * their order among themselves, as one undo step.
     * @param {string[]} ids @param {boolean} toEnd @returns {boolean} whether anything moved
     */
    moveToEdge(ids, toEnd) {
      const wanted = new Set(ids);
      const items = current();
      const at = [];
      items.forEach((s, i) => { if (wanted.has(s.id)) at.push(i); });
      if (!at.length) return false;
      // Already there?
      const edge = toEnd ? items.length - at.length : 0;
      if (at.every((i, k) => i === edge + k)) return false;
      const moving = at.map((i) => copyStroke(items[i]));
      change(() => {
        for (let k = at.length - 1; k >= 0; k--) list.delete(at[k], 1);
        if (toEnd) list.push(moving);
        else list.insert(0, moving);
      });
      return true;
    },

    /** The board's title, '' when it has none. */
    title: () => cleanTitle(meta.get('title')),

    /** Renames the board. Not part of undo. @returns {boolean} whether it changed */
    setTitle(text) {
      const t = cleanTitle(text);
      if (t === cleanTitle(meta.get('title'))) return false;
      doc.transact(() => meta.set('title', t), { title: true });
      return true;
    },

    /** @param {string[]} ids @returns {boolean} whether anything was removed */
    removeStrokes(ids) {
      const wanted = new Set(ids);
      const at = [];
      current().forEach((s, i) => { if (wanted.has(s.id)) at.push(i); });
      if (!at.length) return false;
      change(() => { for (let k = at.length - 1; k >= 0; k--) list.delete(at[k], 1); });
      return true;
    },

    /**
     * Swaps each listed element for the strokes given for it (none removes it),
     * in its place in the stacking order, as one undo step (used by the
     * eraser, which splits pen strokes). Ids no longer on the board are skipped.
     * @param {Map<string, Stroke[]>} replacements @returns {boolean} whether anything changed
     */
    spliceStrokes(replacements) {
      for (const list of replacements.values()) list.forEach(checkStroke);
      const at = [];
      current().forEach((s, i) => { if (replacements.has(s.id)) at.push(i); });
      if (!at.length) return false;
      const items = current();
      change(() => {
        for (let k = at.length - 1; k >= 0; k--) {
          const i = at[k];
          const pieces = replacements.get(items[i].id);
          list.delete(i, 1);
          if (pieces.length) list.insert(i, pieces.map(copyStroke));
        }
      });
      return true;
    },

    /**
     * Swaps elements for new versions with the same ids, in place, as one
     * undo step (used to move elements and edit text).
     * @param {Stroke[]} updated @returns {boolean} whether anything changed
     */
    replaceStrokes(updated) {
      updated.forEach(checkStroke);
      const byId = new Map(updated.map((s) => [s.id, s]));
      const at = [];
      current().forEach((s, i) => { if (byId.has(s.id)) at.push(i); });
      if (!at.length) return false;
      const items = current();
      change(() => {
        for (const i of at) {
          list.delete(i, 1);
          list.insert(i, [copyStroke(byId.get(items[i].id))]);
        }
      });
      return true;
    },

    /** @returns {boolean} whether there was anything to clear */
    clear() {
      if (!list.length) return false;
      change(() => list.delete(0, list.length));
      return true;
    },

    /**
     * Replaces the whole board, as one undo step (used by import).
     * @param {Stroke[]} strokes @returns {boolean} whether anything changed
     */
    load(strokes) {
      strokes.forEach(checkStroke);
      if (!strokes.length && !list.length) return false;
      change(() => {
        list.delete(0, list.length);
        list.push(strokes.map(copyStroke));
      });
      return true;
    },

    canUndo: () => history.canUndo(),
    canRedo: () => history.canRedo(),
    undo: () => history.undo() !== null,
    redo: () => history.redo() !== null,

    /** @param {(change: Change) => void} fn @returns {() => void} unsubscribe */
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
