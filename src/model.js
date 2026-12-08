// The board as a list of actions. The strokes on screen are whatever the
// applied actions add up to, so undo and redo just move a pointer through the
// list, and the same actions can later be sent to other people.

/**
 * @typedef {{x:number, y:number}} Point             in board coordinates
 * @typedef {{id:string, points:Point[], color:string, width:number, tool:'pen'|'eraser'}} Stroke
 * @typedef {{type:'addStroke', stroke:Stroke} | {type:'removeStrokes', ids:string[]} | {type:'clear'}} Action
 * @typedef {{type:'add', stroke:Stroke} | {type:'reset'}} Change
 */

const copyStroke = (s) => ({ ...s, points: s.points.map((p) => ({ x: p.x, y: p.y })) });

/** Applies one action to a list of strokes, returning the new list. */
function apply(strokes, action) {
  switch (action.type) {
    case 'addStroke': return [...strokes, action.stroke];
    case 'removeStrokes': {
      const gone = new Set(action.ids);
      return strokes.filter((s) => !gone.has(s.id));
    }
    case 'clear': return [];
    default: throw new Error('Unknown action: ' + action.type);
  }
}

export function createModel() {
  /** @type {Action[]} */
  const log = [];
  let head = 0;            // log[0..head) is applied; log[head..] can be redone
  /** @type {Stroke[]} */
  let current = [];
  const listeners = new Set();

  /** @param {Change} change */
  const emit = (change) => { for (const fn of listeners) fn(change); };

  const replay = () => { current = log.slice(0, head).reduce(apply, []); };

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
      if (!stroke || typeof stroke.id !== 'string' || !stroke.id) throw new Error('A stroke needs an id');
      if (!Array.isArray(stroke.points) || !stroke.points.length) throw new Error('A stroke needs at least one point');
      commit({ type: 'addStroke', stroke: copyStroke(stroke) });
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
