// The toolbar: tool, thickness and colour buttons, undo, clear and copy,
// tooltips, plus the empty-board hint and the screen-reader stroke count.

import { COLORS, SHAPE_TOOLS } from './settings.js';

const IS_MAC = /Mac|iP/.test(navigator.platform);
/** Shortcut labels are written Mac-style in the HTML (⌘, ⇧); show Ctrl elsewhere. */
const keyLabel = (k) => (IS_MAC ? k : k.replace('⇧⌘', 'Ctrl+Shift+').replace('⌘', 'Ctrl+').replace('⇧', 'Shift+'));

/**
 * @param {{model:ReturnType<import('./model.js').createModel>,
 *   settings:ReturnType<import('./settings.js').createSettings>,
 *   camera:ReturnType<import('./coords.js').createCamera>,
 *   undo:() => void, redo:() => void,
 *   onImport:(file: File) => void, onExportPng:() => void,
 *   onFit:() => void, onResetZoom:() => void,
 *   onStyle?:(patch:{color?:string, width?:number}) => boolean}} opts
 *   onStyle: applies a color or thickness to the selection; true if there was one.
 */
export function createToolbar({ model, settings, camera, undo, redo, onImport, onExportPng, onFit, onResetZoom, onStyle = () => false }) {
  const toolbar = document.querySelector('.toolbar');
  const canvas = document.getElementById('board');
  const toolBtns = [...toolbar.querySelectorAll('[data-tool]')];
  const shapeBtn = document.getElementById('shapeBtn');
  const shapeMenu = document.getElementById('shapeMenu');
  const shapeItems = [...shapeMenu.querySelectorAll('[data-shape]')];
  const widthBtns = [...document.querySelectorAll('[data-width]')];
  const colorWrap = document.getElementById('colors');
  const hint = document.getElementById('hint');
  const statusEl = document.getElementById('status');
  const clearBtn = document.getElementById('clearBtn');
  const copyBtn = document.getElementById('copyBtn');
  const undoBtn = document.getElementById('undoBtn');
  const redoBtn = document.getElementById('redoBtn');
  const importBtn = document.getElementById('importBtn');
  const importFile = document.getElementById('importFile');
  const pngBtn = document.getElementById('pngBtn');
  const tip = document.getElementById('tip');

  // ---------- Tools, thickness, colours ----------

  const swatches = COLORS.map(({ name, hex }) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch';
    b.style.setProperty('--c', hex);
    b.setAttribute('aria-label', name);
    b.dataset.tip = name;
    b.addEventListener('click', () => {
      // With a selection, recolor it; otherwise pick the color to draw with.
      const recolored = onStyle({ color: hex });
      const { tool } = settings.get();
      settings.set({ color: hex, tool: !recolored && (tool === 'eraser' || tool === 'select') ? 'pen' : tool });
    });
    colorWrap.appendChild(b);
    return { b, hex };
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
  }

  toolBtns.forEach((b) => {
    if (b.dataset.tool !== 'shape') b.addEventListener('click', () => { closeShapes(); settings.set({ tool: b.dataset.tool }); });
  });
  widthBtns.forEach((b) => b.addEventListener('click', () => {
    onStyle({ width: Number(b.dataset.width) });
    settings.set({ width: Number(b.dataset.width) });
  }));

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
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeShapes(); });
  settings.subscribe(sync);

  // ---------- Board status ----------

  function changed() {
    const n = model.strokes().length;
    hint.classList.toggle('gone', n > 0);
    statusEl.textContent = n + (n === 1 ? ' stroke' : ' strokes');
    // aria-disabled (not disabled) keeps the buttons focusable and their tooltips working.
    undoBtn.setAttribute('aria-disabled', String(!model.canUndo()));
    redoBtn.setAttribute('aria-disabled', String(!model.canRedo()));
  }
  model.subscribe(changed);

  undoBtn.addEventListener('click', undo);
  redoBtn.addEventListener('click', redo);

  // ---------- Import and export ----------

  importBtn.addEventListener('click', () => importFile.click());
  importFile.addEventListener('change', () => {
    const file = importFile.files && importFile.files[0];
    importFile.value = '';          // so picking the same file again still fires
    if (file) onImport(file);
  });
  pngBtn.addEventListener('click', onExportPng);

  // ---------- View ----------

  const zoomBtn = document.getElementById('zoomBtn');
  document.getElementById('fitBtn').addEventListener('click', onFit);
  zoomBtn.addEventListener('click', onResetZoom);
  function showZoom({ scale }) {
    const pct = Math.round(scale * 100) + '%';
    zoomBtn.textContent = pct;
    zoomBtn.setAttribute('aria-label', 'Zoom ' + pct + '. Reset to 100%');
  }
  camera.subscribe(showZoom);
  showZoom(camera.get());

  // ---------- Clear (click twice to confirm) ----------

  let clearTimer = null;
  function disarmClear() {
    clearTimeout(clearTimer);
    clearTimer = null;
    clearBtn.classList.remove('confirm');
    clearBtn.dataset.tip = 'Clear board';
    clearBtn.setAttribute('aria-label', 'Clear board');
  }
  clearBtn.addEventListener('click', () => {
    if (!model.strokes().length) return;
    if (!clearTimer) {
      clearBtn.classList.add('confirm');
      clearBtn.dataset.tip = 'Click again to clear';
      clearBtn.setAttribute('aria-label', 'Click again to clear the board');
      showTip(clearBtn);
      clearTimer = setTimeout(() => { disarmClear(); hideTip(); }, 3000);
      return;
    }
    disarmClear();
    model.clear();
    showTip(clearBtn, 'Board cleared. ' + keyLabel('⌘Z') + ' to undo', 2400);
  });

  // ---------- Copy as JSON ----------

  copyBtn.addEventListener('click', async () => {
    const strokes = model.strokes();
    const json = JSON.stringify(strokes, null, 2);
    try {
      await navigator.clipboard.writeText(json);
      showTip(copyBtn, strokes.length ? 'Copied ' + strokes.length + ' strokes' : 'Copied empty board');
    } catch {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      a.download = 'whiteboard-strokes.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
  });

  // A mouse click on a toolbar button should not keep keyboard focus there;
  // otherwise holding Space to pan would press the last clicked button again.
  // Keyboard users still Tab to buttons and press them with Space or Enter.
  toolbar.addEventListener('mousedown', (e) => {
    if (e.target instanceof Element && e.target.closest('button')) e.preventDefault();
  });

  // ---------- Tooltips ----------

  let tipTimer = null;
  let messageUntil = 0;      // a message stays up for its full time
  const showingMessage = () => Date.now() < messageUntil;
  /** Shows el's tooltip, or a short message above el when text is given. */
  function showTip(el, text, ms = 1400) {
    clearTimeout(tipTimer);
    tip.textContent = text || el.dataset.tip;
    if (!text && el.dataset.key) {
      const k = document.createElement('kbd');
      k.textContent = keyLabel(el.dataset.key);
      tip.appendChild(k);
    }
    const r = el.getBoundingClientRect();
    const t = tip.getBoundingClientRect();
    const left = Math.min(Math.max(8, r.left + r.width / 2 - t.width / 2), window.innerWidth - t.width - 8);
    tip.style.left = left + 'px';
    tip.style.top = (r.top - t.height - 8) + 'px';
    tip.classList.add('show');
    messageUntil = text ? Date.now() + ms : 0;
    if (text) {
      clearTimeout(hoverTimer);      // a pending hover tooltip must not replace the message
      tipTimer = setTimeout(hideTip, ms);
      statusEl.textContent = text;   // also announce it to screen readers
    }
  }

  /** A message above the toolbar, e.g. after an import. */
  const notify = (text, ms = 3200) => showTip(toolbar, text, ms);
  function hideTip() { clearTimeout(tipTimer); tip.classList.remove('show'); }

  let hoverTimer = null;
  toolbar.addEventListener('pointerover', (e) => {
    const el = e.target.closest('[data-tip]');
    if (!el || e.pointerType === 'touch' || showingMessage()) return;
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => showTip(el), tip.classList.contains('show') ? 0 : 350);
  });
  toolbar.addEventListener('pointerout', (e) => {
    if (e.relatedTarget && e.target.closest('[data-tip]') === e.relatedTarget.closest?.('[data-tip]')) return;
    clearTimeout(hoverTimer);
    if (!clearTimer && !showingMessage()) hideTip();
  });
  toolbar.addEventListener('focusin', (e) => {
    const el = e.target.closest('[data-tip]');
    if (el && el.matches(':focus-visible')) showTip(el);
  });
  toolbar.addEventListener('focusout', () => { if (!showingMessage()) hideTip(); });

  sync(settings.get());
  changed();

  return { hideTip, notify, keyLabel, closeShapes };
}
