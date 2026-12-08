// Drawing options and the current tool, colour and thickness.

export const COLORS = [
  { name: 'Charcoal', hex: '#37352F' },
  { name: 'Warm gray', hex: '#787774' },
  { name: 'Terracotta', hex: '#E03E3E' },
  { name: 'Ochre', hex: '#D9730D' },
  { name: 'Sage', hex: '#0F7B6C' },
  { name: 'Dusty blue', hex: '#0B6E99' },
];
export const WIDTHS = [2, 4, 8];   // thin, medium, bold, in board units (text: font size)
export const SHAPE_TOOLS = ['rect', 'ellipse', 'arrow', 'line'];

/**
 * @typedef {{tool:'select'|'pen'|'eraser'|'rect'|'ellipse'|'arrow'|'line'|'text'|'note',
 *   shape:'rect'|'ellipse'|'arrow'|'line', color:string, width:number}} Settings
 *   shape: the last shape used, which the Shapes button picks again.
 */

export function createSettings() {
  /** @type {Settings} */
  const state = { tool: 'pen', shape: 'rect', color: COLORS[0].hex, width: 4 };
  const listeners = new Set();
  return {
    /** @returns {Readonly<Settings>} */
    get: () => state,
    /** @param {Partial<Settings>} patch */
    set(patch) {
      Object.assign(state, patch);
      if (SHAPE_TOOLS.includes(state.tool)) state.shape = state.tool;
      for (const fn of listeners) fn(state);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
