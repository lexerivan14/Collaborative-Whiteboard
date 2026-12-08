// The board as a list of actions. The strokes on screen are whatever the
// applied actions add up to, so undo and redo just move a pointer through the
// list, and the same actions can later be sent to other people.

/**
 * @typedef {{x:number, y:number}} Point             in board coordinates
 * @typedef {{id:string, points:Point[], color:string, width:number, tool:'pen'|'eraser'}} Stroke
 * @typedef {{type:'addStroke', stroke:Stroke} | {type:'removeStrokes', ids:string[]} | {type:'clear'}
 *   | {type:'load', strokes:Stroke[]}} Action
 * @typedef {{type:'add', stroke:Stroke} | {type:'reset'}} Change
 */

const copyStroke = (s) => ({ ...s, points: s.points.map((p) => ({ x: p.x, y: p.y })) });

function checkStroke(stroke) {
  if (!stroke || typeof stroke.id !== 'string' || !stroke.id) throw new Error('A stroke needs an id');
  if (!Array.isArray(stroke.points) || !stroke.points.length) throw new Error('A stroke needs at least one point');
}

/** Applies one action to a list of strokes, returning the new list. */
function apply(strokes, action) {
  switch (action.type) {
    case 'addStroke': return [...strokes, action.stroke];
    case 'removeStrokes': {
      const gone = new Set(action.ids);
      return strokes.filter((s) => !gone.has(s.id));
    }
    case 'clear': return [];
    case 'load': return action.strokes;
    default: throw new Error('Unknown action: ' + action.type);
  }
}

/**
 * @param {{strokes?: Stroke[]}} [start] strokes to start from, such as a saved
 *   board. They are the base of the history: undo never goes past them.
 */
export function createModel({ strokes = [] } = {}) {
  strokes.forEach(checkStroke);
  /** @type {Stroke[]} */
  const base = strokes.map(copyStroke);
  /** @type {Action[]} */
  const log = [];
  let head = 0;            // log[0..head) is applied; log[head..] can be redone
  /** @type {Stroke[]} */
  let current = base;
  const listeners = new Set();

  /** @param {Change} change */
  const emit = (change) => { for (const fn of listeners) fn(change); };

  const replay = () => { current = log.slice(0, head).reduce(apply, base); };

  /** Records an action, dropping anything that was waiting to be redone. */
  function commit(action) {
    log.length = head;
    log.push(action);
    head++;
    current = apply(current, action);
    emit(action.type === 'addStroke' ? { type: 'add', stroke: action.stroke } : { type: 'reset' });
  }

  return {
    /** The strokes on the board now, oldest first. Treat as read-only. */
    strokes: () => current,

    /** The applied actions, oldest first. */
    actions: () => log.slice(0, head),

    /** @param {Stroke} stroke */
    addStroke(stroke) {
      checkStroke(stroke);
      commit({ type: 'addStroke', stroke: copyStroke(stroke) });
    },

    /**
     * Replaces the whole board, as one undo step (used by import).
     * @param {Stroke[]} strokes @returns {boolean} whether anything changed
     */
    load(strokes) {
      strokes.forEach(checkStroke);
      if (!strokes.length && !current.length) return false;
      commit({ type: 'load', strokes: strokes.map(copyStroke) });
      return true;
    },

    /** @param {string[]} ids @returns {boolean} whether anything was removed */
    removeStrokes(ids) {
      const wanted = new Set(ids);
      const present = current.filter((s) => wanted.has(s.id)).map((s) => s.id);
      if (!present.length) return false;
      commit({ type: 'removeStrokes', ids: present });
      return true;
    },

    /** @returns {boolean} whether there was anything to clear */
    clear() {
      if (!current.length) return false;
      commit({ type: 'clear' });
      return true;
    },

    canUndo: () => head > 0,
    canRedo: () => head < log.length,

    undo() {
      if (head === 0) return false;
      head--;
      replay();
      emit({ type: 'reset' });
      return true;
    },

    redo() {
      if (head === log.length) return false;
      current = apply(current, log[head]);
      head++;
      emit({ type: 'reset' });
      return true;
    },

    /** @param {(change: Change) => void} fn @returns {() => void} unsubscribe */
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
