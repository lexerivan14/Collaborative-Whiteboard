// Keyboard shortcuts: P pen, E eraser, 1-3 thickness,
// Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z or Ctrl+Y redo.

import { WIDTHS } from './settings.js';

/**
 * @param {{settings:ReturnType<import('./settings.js').createSettings>,
 *   undo:() => void, redo:() => void}} opts
 */
export function createShortcuts({ settings, undo, redo }) {
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey) {
      if (e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if (k === 'y' && !e.shiftKey) { e.preventDefault(); redo(); }
      return;
    }
    if (e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'p') settings.set({ tool: 'pen' });
    else if (k === 'e') settings.set({ tool: 'eraser' });
    else if (k === '1' || k === '2' || k === '3') settings.set({ width: WIDTHS[Number(k) - 1] });
  });
}
