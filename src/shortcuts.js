// Keyboard shortcuts: P pen, E eraser, 1-3 thickness, Ctrl/Cmd+Z undo.

import { WIDTHS } from './settings.js';

/**
 * @param {{settings:ReturnType<import('./settings.js').createSettings>, undo:() => void}} opts
 */
export function createShortcuts({ settings, undo }) {
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'p') settings.set({ tool: 'pen' });
    else if (k === 'e') settings.set({ tool: 'eraser' });
    else if (k === '1' || k === '2' || k === '3') settings.set({ width: WIDTHS[Number(k) - 1] });
  });
}
