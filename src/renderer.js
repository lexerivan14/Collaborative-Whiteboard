// Draws the dot grid, the finished strokes and the stroke being drawn.
// Finished strokes are kept on an offscreen canvas and only redrawn in full
// when the board changes in a way other than adding one stroke.

import { viewTransform } from './coords.js';
import { GRID, gridLayout } from './grid.js';

/** Draws one stroke, in board coordinates, with whatever transform g has. */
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
  if (pts.length === 1) {
    g.arc(pts[0].x, pts[0].y, s.width / 2, 0, Math.PI * 2);
    g.fill();
  } else {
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
  g.restore();
}

/**
 * @param {{gridCanvas:HTMLCanvasElement, canvas:HTMLCanvasElement,
 *   model:ReturnType<import('./model.js').createModel>,
 *   camera:ReturnType<import('./coords.js').createCamera>,
 *   getLive:() => import('./model.js').Stroke[]}} opts
 *   getLive: strokes being drawn right now, by this person and others.
 */
export function createRenderer({ gridCanvas, canvas, model, camera, getLive }) {
  const getView = camera.get;
  const gctx = gridCanvas.getContext('2d');
  const ctx = canvas.getContext('2d');
  const committed = document.createElement('canvas');
  const cctx = committed.getContext('2d');

  let cssW = 0, cssH = 0, dpr = 1;
  let needsRender = true;
  let committedDirty = true;
  let gridDirty = true;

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

  function render() {
    if (needsRender) {
      if (gridDirty) {
        drawGrid();
        gridDirty = false;
      }
      if (committedDirty) {
        clearAll(cctx);
        toBoard(cctx);
        for (const s of model.strokes()) drawStroke(cctx, s);
        committedDirty = false;
      }
      clearAll(ctx);
      ctx.drawImage(committed, 0, 0);
      const live = getLive();
      if (live.length) {
        toBoard(ctx);
        for (const s of live) drawStroke(ctx, s);
      }
      needsRender = false;
    }
    requestAnimationFrame(render);
  }

  model.subscribe((change) => {
    if (change.type === 'history') return;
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
  };
}
