// Drawing options and the current tool, colour and thickness.

export const COLORS = [
  { name: 'Charcoal', hex: '#37352F' },
  { name: 'Warm gray', hex: '#787774' },
  { name: 'Terracotta', hex: '#E03E3E' },
  { name: 'Ochre', hex: '#D9730D' },
  { name: 'Sage', hex: '#0F7B6C' },
  { name: 'Dusty blue', hex: '#0B6E99' },
];
export const WIDTHS = [2, 4, 8];   // thin, medium, bold, in board units
export const ERASER_SCALE = 3;     // the eraser is 3x the chosen thickness
export const ERASER_COLOR = '#000000';

/** @typedef {{tool:'pen'|'eraser', color:string, width:number}} Settings */

export function createSettings() {
  /** @type {Settings} */
  const state = { tool: 'pen', color: COLORS[0].hex, width: 4 };
  const listeners = new Set();
  return {
    /** @returns {Readonly<Settings>} */
    get: () => state,
    /** @param {Partial<Settings>} patch */
    set(patch) {
      Object.assign(state, patch);
      for (const fn of listeners) fn(state);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
