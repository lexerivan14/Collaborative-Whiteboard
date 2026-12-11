// Draws the dot grid, the finished strokes and the stroke being drawn.
// Finished strokes are kept on an offscreen canvas and only redrawn in full
// when the board changes in a way other than adding one stroke.

import { viewTransform } from './coords.js';
import { GRID, gridLayout } from './grid.js';
import { elementBounds, fontSize, TEXT, NOTE, groupBounds, handlePoints, HANDLE, CORNERS } from './geometry.js';

const SELECT = '#2F80ED';

const INK = '#37352F';

// Sticky-note paper for each palette color; the default ink gives a yellow note.
const NOTE_FILLS = {
  '#37352F': '#FBF0C9', '#787774': '#EEEEEC', '#E03E3E': '#FBE2E2',
  '#D9730D': '#FBE8D7', '#0F7B6C': '#DCEFEA', '#0B6E99': '#DCEBF3',
};

/** The paper color of a sticky note drawn in a color. */
export function noteFill(hex) {
  if (NOTE_FILLS[hex.toUpperCase()]) return NOTE_FILLS[hex.toUpperCase()];
  let h = hex.slice(1);
  if (h.length === 3) h = h.replace(/./g, '$&$&');
  const n = parseInt(h, 16);
  const mix = (c) => Math.round(c + (255 - c) * 0.8);
  return `rgb(${mix(n >> 16)}, ${mix((n >> 8) & 255)}, ${mix(n & 255)})`;
}

/** Splits text into lines that fit maxWidth, breaking at spaces where it can. */
export function wrapText(g, text, maxWidth) {
  const out = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/(?<=\s)/)) {
      const next = line + word;
      if (!line || g.measureText(next.trimEnd()).width <= maxWidth) { line = next; continue; }
      out.push(line.trimEnd());
      line = word;
    }
    // A single word wider than the note is broken by characters.
    while (g.measureText(line).width > maxWidth && line.length > 1) {
      let k = line.length - 1;
      while (k > 1 && g.measureText(line.slice(0, k)).width > maxWidth) k--;
      out.push(line.slice(0, k));
      line = line.slice(k);
    }
    out.push(line.trimEnd());
  }
  return out;
}

const fitCache = new Map();

/**
 * The biggest font size at which a sticky note's text fits inside it, and the
 * lines it wraps into, so short notes read large and long ones still fit.
 * Measured with g, which must be a 2D context.
 * @returns {{size:number, lines:string[], lineHeight:number}}
 */
export function fitNoteText(g, text, w, h) {
  const key = w.toFixed(1) + 'x' + h.toFixed(1) + ':' + text;
  const hit = fitCache.get(key);
  if (hit) return hit;
  const innerW = Math.max(1, w - NOTE.padding * 2), innerH = Math.max(1, h - NOTE.padding * 2);
  const max = Math.max(NOTE.minFont, Math.min(NOTE.maxFont, Math.min(w, h) / 5));
  let result = null;
  g.save();
  for (let size = max; ; size = Math.max(NOTE.minFont, size * 0.9)) {
    g.font = `${size}px ${TEXT.font}`;
    const lines = wrapText(g, text, innerW);
    result = { size, lines, lineHeight: size * TEXT.lineHeight };
    if (lines.length * result.lineHeight <= innerH || size === NOTE.minFont) break;
  }
  g.restore();
  if (fitCache.size > 500) fitCache.clear();
  fitCache.set(key, result);
  return result;
}

function drawPath(g, pts, width) {
  if (pts.length === 1) {
    g.arc(pts[0].x, pts[0].y, width / 2, 0, Math.PI * 2);
    g.fill();
    return;
  }
  // Quadratic curves through midpoints give a smooth line.
  g.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i].x + pts[i + 1].x) / 2;
    const my = (pts[i].y + pts[i + 1].y) / 2;
    g.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
  }
  const last = pts[pts.length - 1];
  g.lineTo(last.x, last.y);
  g.stroke();
}

/** Draws one element (stroke, shape, text or note), in board coordinates, with whatever transform g has. */
export function drawStroke(g, s) {
  const pts = s.points;
  if (!pts.length) return;
  g.save();
  g.globalCompositeOperation = s.tool === 'eraser' ? 'destination-out' : 'source-over';
  g.strokeStyle = g.fillStyle = s.color;
  g.lineWidth = s.width;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.beginPath();
  const [a, b] = pts;
  switch (s.tool) {
    case 'rect':
      g.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      g.stroke();
      break;
    case 'ellipse':
      g.ellipse((a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2, 0, 0, Math.PI * 2);
      g.stroke();
      break;
    case 'line':
    case 'arrow': {
      g.moveTo(a.x, a.y);
      g.lineTo(b.x, b.y);
      if (s.tool === 'arrow') {
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        const len = Math.min(Math.max(12, s.width * 3.5), Math.hypot(b.x - a.x, b.y - a.y) * 0.6);
        for (const side of [-1, 1]) {
          g.moveTo(b.x, b.y);
          g.lineTo(b.x - len * Math.cos(ang + side * 0.5), b.y - len * Math.sin(ang + side * 0.5));
        }
      }
      g.stroke();
      break;
    }
    case 'text': {
      const size = fontSize(s.width);
      g.font = `500 ${size}px ${TEXT.font}`;
      g.textBaseline = 'middle';
      s.text.split('\n').forEach((line, i) => g.fillText(line, a.x, a.y + (i + 0.5) * size * TEXT.lineHeight));
      break;
    }
    case 'note': {
      const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
      g.shadowColor = 'rgba(15, 15, 15, 0.12)';
      g.shadowBlur = 8;
      g.shadowOffsetY = 2;
      g.fillStyle = noteFill(s.color);
      g.roundRect(x, y, w, h, NOTE.radius);
      g.fill();
      g.shadowColor = 'transparent';
      g.strokeStyle = s.color;
      g.globalAlpha = 0.2;
      g.lineWidth = 1;
      g.stroke();
      g.globalAlpha = 1;
      if (s.text) {
        const fit = fitNoteText(g, s.text, w, h);
        g.save();
        g.beginPath();
        g.rect(x, y, w, h);
        g.clip();
        g.fillStyle = INK;
        g.font = `${fit.size}px ${TEXT.font}`;
        g.textBaseline = 'middle';
        g.textAlign = 'center';
        const top = y + Math.max(NOTE.padding, (h - fit.lines.length * fit.lineHeight) / 2);
        fit.lines.forEach((line, i) => g.fillText(line, x + w / 2, top + (i + 0.5) * fit.lineHeight));
        g.restore();
      }
      break;
    }
    default:
      drawPath(g, pts, s.width);
  }
  g.restore();
}

/**
 * @param {{gridCanvas:HTMLCanvasElement, canvas:HTMLCanvasElement,
 *   model:ReturnType<import('./model.js').createModel>,
 *   camera:ReturnType<import('./coords.js').createCamera>,
 *   getLive:() => import('./model.js').Stroke[],
 *   getOverlay:() => ReturnType<ReturnType<import('./tools.js').createTools>['overlay']>}} opts
 *   getLive: strokes being drawn right now, by this person and others.
 *   getOverlay: eraser preview, elements being moved, the selection.
 */
export function createRenderer({ gridCanvas, canvas, model, camera, getLive, getOverlay }) {
  const getView = camera.get;
  const gctx = gridCanvas.getContext('2d');
  const ctx = canvas.getContext('2d');
  const committed = document.createElement('canvas');
  const cctx = committed.getContext('2d');

  let cssW = 0, cssH = 0, dpr = 1;
  let needsRender = true;
  let committedDirty = true;
  let gridDirty = true;
  let overlayVersion = -1;

  const toBoard = (g) => g.setTransform(...viewTransform(getView(), dpr));
  const clearAll = (g) => {
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, g.canvas.width, g.canvas.height);
  };

  function resize() {
    dpr = window.devicePixelRatio || 1;
    cssW = window.innerWidth;
    cssH = window.innerHeight;
    for (const c of [gridCanvas, canvas, committed]) {
      c.width = Math.round(cssW * dpr);
      c.height = Math.round(cssH * dpr);
    }
    gridDirty = committedDirty = needsRender = true;
  }

  function drawGrid() {
    const { step, x0, y0 } = gridLayout(getView());
    gctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    gctx.clearRect(0, 0, cssW, cssH);
    gctx.fillStyle = GRID.dot;
    // Snap dot centres to device pixels so they stay crisp at any DPR.
    const snap = (v) => Math.round(v * dpr) / dpr;
    gctx.beginPath();
    for (let y = y0; y < cssH; y += step) {
      for (let x = x0; x < cssW; x += step) {
        const sx = snap(x), sy = snap(y);
        gctx.moveTo(sx + GRID.radius, sy);
        gctx.arc(sx, sy, GRID.radius, 0, Math.PI * 2);
      }
    }
    gctx.fill();
  }

  function drawSelection(o) {
    const view = getView();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.strokeStyle = SELECT;
    ctx.lineWidth = 1;
    const box = (b, pad) => {
      const x = b.minX * view.scale + view.x - pad, y = b.minY * view.scale + view.y - pad;
      ctx.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5,
        Math.round((b.maxX - b.minX) * view.scale + pad * 2), Math.round((b.maxY - b.minY) * view.scale + pad * 2));
    };
    // Several elements: a light outline around each, and one box around all.
    if (o.selected.length > 1) {
      ctx.globalAlpha = 0.5;
      for (const el of o.selected) if (el.tool !== 'eraser') box(elementBounds(el), 2);
      ctx.globalAlpha = 1;
    }
    const all = o.selected.length ? groupBounds(o.selected) : null;
    if (all) {
      ctx.lineWidth = 1.5;
      box(all, HANDLE.pad);
      ctx.lineWidth = 1;
      const pts = handlePoints(all, view.scale);
      const half = HANDLE.size / 2;
      ctx.fillStyle = '#FFFFFF';
      for (const c of CORNERS) {
        const x = Math.round(pts[c].x * view.scale + view.x - half) + 0.5;
        const y = Math.round(pts[c].y * view.scale + view.y - half) + 0.5;
        ctx.fillRect(x, y, HANDLE.size, HANDLE.size);
        ctx.strokeRect(x, y, HANDLE.size, HANDLE.size);
      }
    }
    if (o.marquee) {
      ctx.fillStyle = 'rgba(47, 128, 237, 0.08)';
      const m = o.marquee;
      ctx.fillRect(m.minX * view.scale + view.x, m.minY * view.scale + view.y, (m.maxX - m.minX) * view.scale, (m.maxY - m.minY) * view.scale);
      box(m, 0);
    }
  }

  function render() {
    if (needsRender) {
      const o = getOverlay();
      if (o.version !== overlayVersion) { overlayVersion = o.version; committedDirty = true; }
      if (gridDirty) {
        drawGrid();
        gridDirty = false;
      }
      if (committedDirty) {
        clearAll(cctx);
        toBoard(cctx);
        for (const s of model.strokes()) {
          if (o.hide.has(s.id)) continue;
          if (o.fade.has(s.id)) { cctx.globalAlpha = 0.25; drawStroke(cctx, s); cctx.globalAlpha = 1; }
          else drawStroke(cctx, s);
        }
        committedDirty = false;
      }
      clearAll(ctx);
      ctx.drawImage(committed, 0, 0);
      const live = [...o.moved, ...(o.pieces ?? []), ...getLive()];
      if (live.length) {
        toBoard(ctx);
        for (const s of live) drawStroke(ctx, s);
      }
      if (o.selected.length || o.marquee) drawSelection(o);
      needsRender = false;
    }
    requestAnimationFrame(render);
  }

  model.subscribe((change) => {
    if (change.type === 'history' || change.type === 'title') return;
    if (change.type === 'add' && !committedDirty) {
      toBoard(cctx);
      drawStroke(cctx, change.stroke);
    } else {
      committedDirty = true;
    }
    needsRender = true;
  });

  // Panning or zooming moves everything: redraw it all on the next frame.
  camera.subscribe(() => { gridDirty = committedDirty = needsRender = true; });

  window.addEventListener('resize', resize);
  (function watchDpr() {
    const mq = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    mq.addEventListener('change', () => { resize(); watchDpr(); }, { once: true });
  })();
  resize();
  requestAnimationFrame(render);

  return {
    /** Redraw on the next frame, e.g. because the live stroke grew. */
    requestRender() { needsRender = true; },
    /** Redraw everything on the next frame, e.g. once fonts have loaded. */
    invalidate() { committedDirty = needsRender = true; },
  };
}
