// Keyboard shortcuts:
//   V select, P pen, E eraser, R rectangle, O ellipse, A arrow, L line,
//   T text, N sticky note, 1-3 thickness,
//   Delete/Backspace delete the selection, Escape deselect,
//   Ctrl/Cmd+A select all, Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z or Ctrl+Y redo,
//   Shift+1 zoom to fit, Shift+0 zoom to 100%. (Space to pan lives in input.js.)

import { WIDTHS } from './settings.js';

const TOOL_KEYS = { v: 'select', p: 'pen', e: 'eraser', r: 'rect', o: 'ellipse', a: 'arrow', l: 'line', t: 'text', n: 'note' };

/**
 * @param {{settings:ReturnType<import('./settings.js').createSettings>,
 *   undo:() => void, redo:() => void, fit:() => void, resetZoom:() => void,
 *   deleteSelection:() => void, selectAll:() => void, escape:() => void,
 *   canEdit:() => boolean}} opts
 */
export function createShortcuts({ settings, undo, redo, fit, resetZoom, deleteSelection, selectAll, escape, canEdit }) {
  window.addEventListener('keydown', (e) => {
    if (e.target instanceof Element && e.target.closest('input, textarea, [contenteditable]')) return;
    // Shift+digit gives '!' or ')' as the key on many layouts, so match the physical key.
    if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (e.code === 'Digit1') { e.preventDefault(); fit(); return; }
      if (e.code === 'Digit0') { e.preventDefault(); resetZoom(); return; }
    }
    if (e.key === 'Escape') { escape(); return; }
    // Ctrl/Cmd+A means the board's items, never the page's text.
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'a') e.preventDefault();
    if (!canEdit()) return;
    if (e.ctrlKey || e.metaKey) {
      if (e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if (k === 'y' && !e.shiftKey) { e.preventDefault(); redo(); }
      else if (k === 'a' && !e.shiftKey) { e.preventDefault(); selectAll(); }
      return;
    }
    if (e.altKey || e.shiftKey) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelection(); return; }
    const k = e.key.toLowerCase();
    if (TOOL_KEYS[k]) settings.set({ tool: TOOL_KEYS[k] });
    else if (k === '1' || k === '2' || k === '3') settings.set({ width: WIDTHS[Number(k) - 1] });
  });
}
