// Typing on the board: a text box laid over the canvas where the text or
// sticky note is, at the same size. Enter on its own, Escape or clicking away
// finish; Shift+Enter starts a new line. While it is open, the element it
// edits is hidden from the canvas so the two never show at once.

import { boardToScreen } from './coords.js';
import { fontSize, normalizeBox, TEXT, NOTE } from './geometry.js';
import { noteFill, fitNoteText } from './renderer.js';
import { LIMITS } from './validate.js';

/**
 * @param {{layer:HTMLElement, camera:any, onOpen:(id:string|null) => void,
 *   onDone:(result:{el:object|null, at:{x:number,y:number}, text:string, style:{color:string,width:number}}) => void}} opts
 */
export function createTextEditor({ layer, camera, onOpen, onDone }) {
  let session = null;   // { el, at, style, box }

  const box = document.createElement('textarea');
  box.className = 'text-editor';
  box.spellcheck = true;
  box.maxLength = LIMITS.maxText;
  box.setAttribute('aria-label', 'Text');
  box.hidden = true;
  layer.appendChild(box);

  // Measures note text the same way the canvas draws it.
  const measure = document.createElement('canvas').getContext('2d');

  function place() {
    if (!session) return;
    const view = camera.get();
    const { el, at, style } = session;
    if (session.kind === 'note') {
      const b = normalizeBox(el.points[0], el.points[1]);
      const p = boardToScreen(view, { x: b.minX, y: b.minY });
      const w = b.maxX - b.minX, h = b.maxY - b.minY;
      const fit = fitNoteText(measure, box.value, w, h);
      const top = Math.max(NOTE.padding, (h - fit.lines.length * fit.lineHeight) / 2);
      Object.assign(box.style, {
        left: p.x + 'px', top: p.y + 'px',
        width: w * view.scale + 'px', height: h * view.scale + 'px',
        padding: `${top * view.scale}px ${NOTE.padding * view.scale}px 0`,
        fontSize: fit.size * view.scale + 'px', fontWeight: '400',
        background: noteFill(el.color), color: '#37352F',
        borderRadius: NOTE.radius * view.scale + 'px',
      });
    } else {
      const origin = el ? el.points[0] : at;
      const p = boardToScreen(view, origin);
      const size = fontSize(style.width) * view.scale;
      const lines = box.value.split('\n');
      const longest = Math.max(4, ...lines.map((l) => l.length + 1));
      Object.assign(box.style, {
        left: p.x + 'px', top: p.y + 'px',
        width: longest * size * TEXT.charWidth + 'px', height: lines.length * size * TEXT.lineHeight + 'px',
        padding: '0', fontSize: size + 'px', fontWeight: '500',
        background: 'transparent', color: style.color, borderRadius: '2px',
      });
    }
  }

  function open(el, at, style) {
    if (session) finish();
    const kind = el ? el.tool : 'text';
    session = { el, at, kind, style: el ? { color: el.color, width: el.width } : style };
    box.value = el ? el.text : '';
    box.dataset.kind = kind;
    box.hidden = false;
    place();
    onOpen(el ? el.id : null);
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  }

  function finish(keep = true) {
    if (!session) return;
    const s = session;
    session = null;
    box.hidden = true;
    const text = keep ? box.value : (s.el ? s.el.text : '');
    box.value = '';
    onOpen(null);
    onDone({ el: s.el, at: s.at, text, style: s.style });
  }

  box.addEventListener('input', place);
  box.addEventListener('blur', () => finish());
  box.addEventListener('keydown', (e) => {
    e.stopPropagation();        // typing must not trigger tool shortcuts
    if (e.key === 'Escape') { e.preventDefault(); finish(); }
    else if (e.key === 'Enter' && !e.shiftKey && session?.kind === 'text') { e.preventDefault(); finish(); }
  });
  box.addEventListener('keyup', (e) => e.stopPropagation());
  camera.subscribe(place);

  return {
    open,
    finish,
    isOpen: () => session !== null,
  };
}
