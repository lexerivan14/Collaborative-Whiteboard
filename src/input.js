// Turns pointer events on the canvas into strokes. Every point is converted to
// board coordinates as it arrives; nothing past this file sees screen pixels.

import { screenToBoard } from './coords.js';
import { ERASER_SCALE, ERASER_COLOR } from './settings.js';

const MIN_DIST = 0.75;   // CSS px on screen; drop points closer than this

const newId = () => (crypto.randomUUID ? crypto.randomUUID()
  : Date.now().toString(36) + Math.random().toString(36).slice(2, 8));

const round2 = (v) => Math.round(v * 100) / 100;

/**
 * @param {{canvas:HTMLCanvasElement,
 *   model:ReturnType<import('./model.js').createModel>,
 *   settings:ReturnType<import('./settings.js').createSettings>,
 *   getView:() => import('./coords.js').View,
 *   onChange:() => void, onStart?:() => void}} opts
 */
export function createInput({ canvas, model, settings, getView, onChange, onStart = () => {} }) {
  /** @type {import('./model.js').Stroke|null} */
  let current = null;
  let activePointerId = null;

  function pointFrom(e) {
    const r = canvas.getBoundingClientRect();
    const p = screenToBoard(getView(), { x: e.clientX - r.left, y: e.clientY - r.top });
    return { x: round2(p.x), y: round2(p.y) };
  }

  function addPoint(p) {
    const pts = current.points;
    const prev = pts[pts.length - 1];
    if (prev && Math.hypot(p.x - prev.x, p.y - prev.y) * getView().scale < MIN_DIST) return;
    pts.push(p);
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (activePointerId !== null) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    onStart();
    activePointerId = e.pointerId;
    canvas.setPointerCapture(e.pointerId);
    const { tool, color, width } = settings.get();
    current = {
      id: newId(),
      points: [pointFrom(e)],
      color: tool === 'eraser' ? ERASER_COLOR : color,
      width: tool === 'eraser' ? width * ERASER_SCALE : width,
      tool,
    };
    onChange();
  });

  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== activePointerId || !current) return;
    const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    if (events.length) events.forEach((ev) => addPoint(pointFrom(ev)));
    else addPoint(pointFrom(e));
    onChange();
  });

  function endStroke(e) {
    if (e.pointerId !== activePointerId) return;
    activePointerId = null;
    if (!current) return;
    if (e.type === 'pointerup') addPoint(pointFrom(e));
    const done = current;
    current = null;
    model.addStroke(done);
  }
  canvas.addEventListener('pointerup', endStroke);
  canvas.addEventListener('pointercancel', endStroke);
  canvas.addEventListener('lostpointercapture', endStroke);

  return {
    /** The stroke being drawn, or null. */
    current: () => current,
    isDrawing: () => current !== null,
  };
}
