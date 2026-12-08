// The toolbar: tool, thickness and colour buttons, undo, clear and copy,
// tooltips, plus the empty-board hint and the screen-reader stroke count.

import { COLORS } from './settings.js';

/**
 * @param {{model:ReturnType<import('./model.js').createModel>,
 *   settings:ReturnType<import('./settings.js').createSettings>,
 *   undo:() => void}} opts
 */
export function createToolbar({ model, settings, undo }) {
  const toolbar = document.querySelector('.toolbar');
  const canvas = document.getElementById('board');
  const penBtn = document.getElementById('penBtn');
  const eraserBtn = document.getElementById('eraserBtn');
  const widthBtns = [...document.querySelectorAll('[data-width]')];
  const colorWrap = document.getElementById('colors');
  const hint = document.getElementById('hint');
  const statusEl = document.getElementById('status');
  const clearBtn = document.getElementById('clearBtn');
  const copyBtn = document.getElementById('copyBtn');
  const tip = document.getElementById('tip');

  // ---------- Tools, thickness, colours ----------

  const swatches = COLORS.map(({ name, hex }) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch';
    b.style.setProperty('--c', hex);
    b.setAttribute('aria-label', name);
    b.dataset.tip = name;
    b.addEventListener('click', () => settings.set({ color: hex, tool: 'pen' }));
    colorWrap.appendChild(b);
    return { b, hex };
  });

  function sync({ tool, color, width }) {
    penBtn.setAttribute('aria-pressed', String(tool === 'pen'));
    eraserBtn.setAttribute('aria-pressed', String(tool === 'eraser'));
    widthBtns.forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.width) === width)));
    swatches.forEach(({ b, hex }) => b.setAttribute('aria-pressed', String(hex === color)));
    canvas.classList.toggle('eraser', tool === 'eraser');
  }

  penBtn.addEventListener('click', () => settings.set({ tool: 'pen' }));
  eraserBtn.addEventListener('click', () => settings.set({ tool: 'eraser' }));
  widthBtns.forEach((b) => b.addEventListener('click', () => settings.set({ width: Number(b.dataset.width) })));
  settings.subscribe(sync);

  // ---------- Board status ----------

  function changed() {
    const n = model.strokes().length;
    hint.classList.toggle('gone', n > 0);
    statusEl.textContent = n + (n === 1 ? ' stroke' : ' strokes');
  }
  model.subscribe(changed);

  document.getElementById('undoBtn').addEventListener('click', undo);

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
    showTip(clearBtn, 'Board cleared');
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

  // ---------- Tooltips ----------

  let tipTimer = null;
  function showTip(el, text) {
    clearTimeout(tipTimer);
    tip.textContent = text || el.dataset.tip;
    if (!text && el.dataset.key) {
      const k = document.createElement('kbd');
      k.textContent = /Mac|iP/.test(navigator.platform) ? el.dataset.key : el.dataset.key.replace('⌘', 'Ctrl+');
      tip.appendChild(k);
    }
    const r = el.getBoundingClientRect();
    const t = tip.getBoundingClientRect();
    const left = Math.min(Math.max(8, r.left + r.width / 2 - t.width / 2), window.innerWidth - t.width - 8);
    tip.style.left = left + 'px';
    tip.style.top = (r.top - t.height - 8) + 'px';
    tip.classList.add('show');
    if (text) tipTimer = setTimeout(hideTip, 1400);
  }
  function hideTip() { clearTimeout(tipTimer); tip.classList.remove('show'); }

  let hoverTimer = null;
  toolbar.addEventListener('pointerover', (e) => {
    const el = e.target.closest('[data-tip]');
    if (!el || e.pointerType === 'touch') return;
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => showTip(el), tip.classList.contains('show') ? 0 : 350);
  });
  toolbar.addEventListener('pointerout', (e) => {
    if (e.relatedTarget && e.target.closest('[data-tip]') === e.relatedTarget.closest?.('[data-tip]')) return;
    clearTimeout(hoverTimer);
    if (!clearTimer) hideTip();
  });
  toolbar.addEventListener('focusin', (e) => {
    const el = e.target.closest('[data-tip]');
    if (el && el.matches(':focus-visible')) showTip(el);
  });
  toolbar.addEventListener('focusout', hideTip);

  sync(settings.get());
  changed();

  return { hideTip };
}
