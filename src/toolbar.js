// The controls around the board: the tool rail on the left, the style bar
// (thickness and color for drawing), the board menu (import, export, clear),
// the zoom bar, tooltips and short messages, plus the empty-board hint and the
// screen-reader item count.

import { COLORS, SHAPE_TOOLS } from './settings.js';
import { zoomAt } from './coords.js';

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iP/.test(navigator.platform ?? '');
/** Shortcut labels are written Mac-style in the HTML (⌘, ⇧); show Ctrl elsewhere. */
const keyLabel = (k) => (IS_MAC ? k : k.replace('⇧⌘', 'Ctrl+Shift+').replace('⌘', 'Ctrl+').replace('⇧', 'Shift+'));

/** Tools the style bar applies to: it sets the thickness and color they draw with. */
const STYLED = new Set(['pen', 'text', 'note', ...SHAPE_TOOLS]);

/** Makes a color swatch button. */
export function swatch({ name, hex }, onPick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'swatch';
  b.style.setProperty('--c', hex);
  b.setAttribute('aria-label', name);
  b.dataset.tip = name;
  b.addEventListener('click', () => onPick(hex));
  return b;
}

/**
 * @param {{model:ReturnType<import('./model.js').createModel>,
 *   settings:ReturnType<import('./settings.js').createSettings>,
 *   camera:ReturnType<import('./coords.js').createCamera>,
 *   undo:() => void, redo:() => void,
 *   onImport:(file: File) => void, onExportPng:() => void,
 *   onFit:() => void, onResetZoom:() => void}} opts
 */
export function createToolbar({ model, settings, camera, undo, redo, onImport, onExportPng, onFit, onResetZoom }) {
  const rail = document.querySelector('.rail');
  const stylebar = document.getElementById('stylebar');
  const canvas = document.getElementById('board');
  const toolBtns = [...rail.querySelectorAll('[data-tool]')];
  const shapeBtn = document.getElementById('shapeBtn');
  const shapeMenu = document.getElementById('shapeMenu');
  const shapeItems = [...shapeMenu.querySelectorAll('[data-shape]')];
  const widthBtns = [...stylebar.querySelectorAll('[data-width]')];
  const colorWrap = document.getElementById('colors');
  const hint = document.getElementById('hint');
  const statusEl = document.getElementById('status');
  const menuBtn = document.getElementById('menuBtn');
  const menu = document.getElementById('mainMenu');
  const clearBtn = document.getElementById('clearBtn');
  const copyBtn = document.getElementById('copyBtn');
  const undoBtn = document.getElementById('undoBtn');
  const redoBtn = document.getElementById('redoBtn');
  const importBtn = document.getElementById('importBtn');
  const importFile = document.getElementById('importFile');
  const pngBtn = document.getElementById('pngBtn');
  const tip = document.getElementById('tip');
  const toast = document.getElementById('toast');

  // ---------- Tools, thickness, colors ----------

  const swatches = COLORS.map((c) => {
    const b = swatch(c, (hex) => settings.set({ color: hex }));
    colorWrap.appendChild(b);
    return { b, hex: c.hex };
  });

  function sync({ tool, shape, color, width }) {
    const isShape = SHAPE_TOOLS.includes(tool);
    toolBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === tool || (b.dataset.tool === 'shape' && isShape))));
    shapeItems.forEach((b) => b.setAttribute('aria-checked', String(isShape && b.dataset.shape === tool)));
    const pick = shapeItems.find((b) => b.dataset.shape === shape);
    if (pick) {
      shapeBtn.querySelector('svg').innerHTML = pick.querySelector('svg').innerHTML;
      shapeBtn.dataset.key = pick.dataset.key;
    }
    canvas.dataset.tool = tool;
    widthBtns.forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.width) === width)));
    swatches.forEach(({ b, hex }) => b.setAttribute('aria-pressed', String(hex === color)));
    canvas.classList.toggle('eraser', tool === 'eraser');
    stylebar.hidden = !STYLED.has(tool);
    // Notes have no thickness.
    stylebar.classList.toggle('no-width', tool === 'note');
  }

  toolBtns.forEach((b) => {
    if (b.dataset.tool !== 'shape') b.addEventListener('click', () => { closeShapes(); settings.set({ tool: b.dataset.tool }); });
  });
  widthBtns.forEach((b) => b.addEventListener('click', () => settings.set({ width: Number(b.dataset.width) })));

  // Shapes: the button picks the last shape used and opens the shape menu.
  function closeShapes() {
    shapeMenu.hidden = true;
    shapeBtn.setAttribute('aria-expanded', 'false');
  }
  shapeBtn.addEventListener('click', () => {
    settings.set({ tool: settings.get().shape });
    const open = shapeMenu.hidden;
    shapeMenu.hidden = !open;
    shapeBtn.setAttribute('aria-expanded', String(open));
    if (open) hideTip();
  });
  shapeItems.forEach((b) => b.addEventListener('click', () => {
    settings.set({ tool: b.dataset.shape });
    closeShapes();
  }));
  window.addEventListener('pointerdown', (e) => {
    if (!shapeMenu.hidden && !(e.target instanceof Element && e.target.closest('.shape-pick'))) closeShapes();
  });
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    closeShapes();
    if (!menu.hidden && !menu.contains(document.activeElement)) setMenu(false);
  });
  settings.subscribe(sync);

  // ---------- Board status ----------

  function changed() {
    const n = model.strokes().length;
    hint.classList.toggle('gone', n > 0);
    statusEl.textContent = n + (n === 1 ? ' item' : ' items');
    // aria-disabled (not disabled) keeps the buttons focusable and their tooltips working.
    undoBtn.setAttribute('aria-disabled', String(!model.canUndo()));
    redoBtn.setAttribute('aria-disabled', String(!model.canRedo()));
  }
  model.subscribe((c) => { if (c.type !== 'title') changed(); });

  undoBtn.addEventListener('click', undo);
  redoBtn.addEventListener('click', redo);

  // ---------- Board menu ----------

  const menuItems = () => [...menu.querySelectorAll('[role="menuitem"]')].filter((b) => b.offsetParent !== null);
  function setMenu(open, focusFirst = false) {
    if (open === !menu.hidden) return;
    menu.hidden = !open;
    menuBtn.setAttribute('aria-expanded', String(open));
    if (open) { hideTip(); if (focusFirst) menuItems()[0]?.focus({ preventScroll: true }); }
    else disarmClear();
  }
  menuBtn.addEventListener('click', (e) => setMenu(menu.hidden, e.detail === 0));
  window.addEventListener('pointerdown', (e) => {
    if (!menu.hidden && !(e.target instanceof Element && e.target.closest('.menu-wrap'))) setMenu(false);
  });
  menu.addEventListener('keydown', (e) => {
    const items = menuItems();
    const at = items.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); setMenu(false); menuBtn.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); items[(at + 1) % items.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[(at - 1 + items.length) % items.length]?.focus(); }
  });

  importBtn.addEventListener('click', () => { setMenu(false); importFile.click(); });
  importFile.addEventListener('change', () => {
    const file = importFile.files && importFile.files[0];
    importFile.value = '';          // so picking the same file again still fires
    if (file) onImport(file);
  });
  pngBtn.addEventListener('click', () => { setMenu(false); onExportPng(); });

  copyBtn.addEventListener('click', async () => {
    setMenu(false);
    const strokes = model.strokes();
    const json = JSON.stringify(strokes, null, 2);
    try {
      await navigator.clipboard.writeText(json);
      notify(strokes.length ? 'Copied ' + strokes.length + (strokes.length === 1 ? ' item' : ' items') + ' as JSON' : 'Copied an empty board');
    } catch {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      a.download = 'whiteboard.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
  });

  // Clear: click twice to confirm.
  const clearLabel = clearBtn.querySelector('span');
  let clearTimer = null;
  function disarmClear() {
    clearTimeout(clearTimer);
    clearTimer = null;
    clearBtn.classList.remove('confirm');
    clearLabel.textContent = 'Clear board';
  }
  clearBtn.addEventListener('click', () => {
    if (!model.strokes().length) { setMenu(false); notify('The board is already empty'); return; }
    if (!clearTimer) {
      clearBtn.classList.add('confirm');
      clearLabel.textContent = 'Click again to clear';
      clearTimer = setTimeout(disarmClear, 3000);
      return;
    }
    setMenu(false);
    model.clear();
    notify('Board cleared. ' + keyLabel('⌘Z') + ' to undo', 3000);
  });

  // ---------- Zoom ----------

  const zoomBtn = document.getElementById('zoomBtn');
  const zoomBy = (factor) => camera.set(zoomAt(camera.get(), { x: window.innerWidth / 2, y: window.innerHeight / 2 }, factor));
  document.getElementById('fitBtn').addEventListener('click', onFit);
  document.getElementById('zoomInBtn').addEventListener('click', () => zoomBy(1.25));
  document.getElementById('zoomOutBtn').addEventListener('click', () => zoomBy(0.8));
  zoomBtn.addEventListener('click', onResetZoom);
  function showZoom({ scale }) {
    const pct = Math.round(scale * 100) + '%';
    zoomBtn.textContent = pct;
    zoomBtn.setAttribute('aria-label', 'Zoom ' + pct + '. Reset to 100%');
  }
  camera.subscribe(showZoom);
  showZoom(camera.get());

  // ---------- Every bar: focus, tooltips ----------

  const bars = [...document.querySelectorAll('.ui')];
  for (const bar of bars) {
    // A mouse click on a button should not keep keyboard focus there;
    // otherwise holding Space to pan would press the last clicked button again.
    // Keyboard users still Tab to buttons and press them with Space or Enter.
    bar.addEventListener('mousedown', (e) => {
      if (e.target instanceof Element && e.target.closest('button')) e.preventDefault();
    });
    bar.addEventListener('pointerover', (e) => {
      const el = e.target.closest('[data-tip]');
      if (!el || e.pointerType === 'touch') return;
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(() => showTip(el), tip.classList.contains('show') ? 0 : 350);
    });
    bar.addEventListener('pointerout', (e) => {
      if (e.relatedTarget && e.target.closest('[data-tip]') === e.relatedTarget.closest?.('[data-tip]')) return;
      clearTimeout(hoverTimer);
      hideTip();
    });
    bar.addEventListener('focusin', (e) => {
      const el = e.target.closest('[data-tip]');
      if (el && el.matches(':focus-visible')) showTip(el);
    });
    bar.addEventListener('focusout', hideTip);
  }

  let hoverTimer = null;
  /** Shows el's tooltip: beside the rail, below the top bar, above anything else. */
  function showTip(el) {
    if (!el.isConnected || el.closest('[hidden]')) return;
    tip.textContent = el.dataset.tip;
    if (el.dataset.key) {
      const k = document.createElement('kbd');
      k.textContent = keyLabel(el.dataset.key);
      tip.appendChild(k);
    }
    const r = el.getBoundingClientRect();
    const t = tip.getBoundingClientRect();
    const inRail = el.closest('.rail') && getComputedStyle(rail).flexDirection === 'column';
    let left, top;
    if (inRail) {
      left = r.right + 10;
      top = r.top + r.height / 2 - t.height / 2;
    } else {
      left = r.left + r.width / 2 - t.width / 2;
      top = el.closest('.titlebar') ? r.bottom + 8 : r.top - t.height - 8;
    }
    tip.style.left = Math.min(Math.max(8, left), window.innerWidth - t.width - 8) + 'px';
    tip.style.top = Math.max(8, top) + 'px';
    tip.classList.add('show');
  }
  function hideTip() { clearTimeout(hoverTimer); tip.classList.remove('show'); }

  // ---------- Messages ----------

  let toastTimer = null;
  /** A short message at the bottom of the screen, also read out to screen readers. */
  function notify(text, ms = 3200) {
    clearTimeout(toastTimer);
    toast.textContent = text;
    toast.classList.add('show');
    statusEl.textContent = text;
    toastTimer = setTimeout(() => toast.classList.remove('show'), ms);
  }

  sync(settings.get());
  changed();

  return { hideTip, notify, keyLabel, closeShapes, closeMenu: () => setMenu(false) };
}
