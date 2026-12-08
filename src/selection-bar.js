// The bar that floats above the selection: color, thickness, duplicate,
// bring to front, send to back and delete. It follows the selection as the
// board pans and zooms, and steps aside while something is being dragged.

import { COLORS } from './settings.js';
import { groupBounds, HANDLE } from './geometry.js';
import { boardToScreen } from './coords.js';
import { swatch } from './toolbar.js';

const GAP = 14;        // screen px between the selection and the bar
const EDGE = 8;        // screen px kept clear at the window's edges
const TOP_CLEAR = 60;  // the title and share bars live up here

/**
 * Where the bar goes: centered above the selection box, or below it when
 * there is no room above. All values are screen pixels.
 * @param {{minX:number, minY:number, maxX:number, maxY:number}} box the selection, on screen
 * @param {{width:number, height:number}} bar
 * @param {{width:number, height:number}} viewport
 * @returns {{left:number, top:number, below:boolean}}
 */
export function placeBar(box, bar, viewport) {
  const cx = (box.minX + box.maxX) / 2;
  const left = Math.min(Math.max(EDGE, cx - bar.width / 2), viewport.width - bar.width - EDGE);
  let top = box.minY - GAP - bar.height;
  let below = false;
  if (top < TOP_CLEAR) {
    below = true;
    top = Math.min(box.maxY + GAP, viewport.height - bar.height - EDGE);
    // A selection taller than the window: keep the bar at the top.
    if (top < TOP_CLEAR) top = TOP_CLEAR;
  }
  return { left: Math.max(EDGE, left), top, below };
}

/**
 * @param {{root:HTMLElement, camera:ReturnType<import('./coords.js').createCamera>,
 *   getSelection:() => import('./model.js').Stroke[], isBusy:() => boolean,
 *   onStyle:(patch:{color?:string, width?:number}) => void,
 *   onDuplicate:() => void, onFront:() => void, onBack:() => void, onDelete:() => void}} opts
 *   getSelection: the selected elements as they are now; isBusy: true while
 *   something is being dragged or typed in, when the bar stays out of the way.
 */
export function createSelectionBar({ root, camera, getSelection, isBusy, onStyle, onDuplicate, onFront, onBack, onDelete }) {
  const colorWrap = root.querySelector('#selColors');
  const widthWrap = root.querySelector('#selWidths');
  const widthSep = root.querySelector('#selWidthSep');
  const widthBtns = [...root.querySelectorAll('[data-sel-width]')];

  const swatches = COLORS.map((c) => {
    const b = swatch(c, (hex) => onStyle({ color: hex }));
    colorWrap.appendChild(b);
    return { b, hex: c.hex };
  });
  widthBtns.forEach((b) => b.addEventListener('click', () => onStyle({ width: Number(b.dataset.selWidth) })));
  root.querySelector('#dupBtn').addEventListener('click', onDuplicate);
  root.querySelector('#frontBtn').addEventListener('click', onFront);
  root.querySelector('#backBtn').addEventListener('click', onBack);
  root.querySelector('#deleteBtn').addEventListener('click', onDelete);

  /** The value every element shares, or null when they differ. */
  const shared = (els, key) => (els.every((e) => e[key] === els[0][key]) ? els[0][key] : null);

  let queued = false;
  function update() {
    queued = false;
    const els = getSelection().filter((e) => e.tool !== 'eraser');
    const box = els.length ? groupBounds(els) : null;
    if (!box || isBusy()) { root.hidden = true; return; }

    const color = shared(els, 'color');
    swatches.forEach(({ b, hex }) => b.setAttribute('aria-pressed', String(hex === color)));
    // Notes have no thickness; text's thickness is its size.
    const sized = els.filter((e) => e.tool !== 'note');
    widthWrap.hidden = widthSep.hidden = sized.length === 0;
    const width = sized.length ? shared(sized, 'width') : null;
    widthBtns.forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.selWidth) === width)));

    root.hidden = false;
    const view = camera.get();
    const pad = HANDLE.pad + HANDLE.size / 2;
    const a = boardToScreen(view, { x: box.minX, y: box.minY });
    const b = boardToScreen(view, { x: box.maxX, y: box.maxY });
    const screenBox = { minX: a.x - pad, minY: a.y - pad, maxX: b.x + pad, maxY: b.y + pad };
    const r = root.getBoundingClientRect();
    const at = placeBar(screenBox, { width: r.width, height: r.height }, { width: window.innerWidth, height: window.innerHeight });
    root.style.left = at.left + 'px';
    root.style.top = at.top + 'px';
  }

  return {
    /** Re-places and refreshes the bar on the next frame. */
    update() {
      if (queued) return;
      queued = true;
      requestAnimationFrame(update);
    },
  };
}
