// Turns pointer, wheel and key input on the canvas into strokes and view
// changes. Every drawn point is converted to board coordinates as it arrives;
// nothing past this file sees screen pixels.
//
//   draw    one pointer (mouse, pen or finger) draws a stroke
//   pan     drag with the space bar held, or with the middle mouse button
//   pinch   two fingers zoom and pan; a stroke the first finger began is dropped
//   wheel   scroll pans (Shift+scroll sideways); Ctrl/Cmd+scroll or a
//           trackpad pinch zooms around the pointer

import { screenToBoard, panBy, zoomAt } from './coords.js';
import { pinchView, wheelPixels, wheelZoomFactor } from './gestures.js';
import { ERASER_SCALE, ERASER_COLOR } from './settings.js';
import { newId } from './ids.js';
import { LIMITS } from './validate.js';

const MIN_DIST = 0.75;   // CSS px on screen; drop points closer than this

const round2 = (v) => Math.round(v * 100) / 100;
// Points stay inside the limits that imported files and the sync server allow.
const clampCoord = (v) => Math.max(-LIMITS.maxCoord, Math.min(LIMITS.maxCoord, round2(v)));

/**
 * @param {{canvas:HTMLCanvasElement,
 *   model:ReturnType<import('./model.js').createModel>,
 *   settings:ReturnType<import('./settings.js').createSettings>,
 *   camera:ReturnType<import('./coords.js').createCamera>,
 *   onChange:() => void, onStart?:() => void}} opts
 */
export function createInput({ canvas, model, settings, camera, onChange, onStart = () => {} }) {
  /** Pointers currently down: id -> {x, y, type} in screen px. */
  const pointers = new Map();
  /** @type {null|'draw'|'pan'|'pinch'|'wait'} 'wait' = ignore until every pointer is up */
  let mode = null;
  /** @type {import('./model.js').Stroke|null} */
  let current = null;
  let drawId = null;
  let pan = null;      // { id, from, view }
  let pinch = null;    // { ids, a, b, view }
  let spaceHeld = false;

  function screenPoint(e) {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  function boardPoint(sp) {
    const p = screenToBoard(camera.get(), sp);
    return { x: clampCoord(p.x), y: clampCoord(p.y) };
  }

  function addPoint(p) {
    const pts = current.points;
    const prev = pts[pts.length - 1];
    if (prev && Math.hypot(p.x - prev.x, p.y - prev.y) * camera.get().scale < MIN_DIST) return;
    if (pts.length >= LIMITS.maxPointsPerStroke) {
      // A very long stroke is saved in pieces that join up seamlessly.
      model.addStroke(current);
      current = { ...current, id: newId(), points: [prev] };
    }
    current.points.push(p);
  }

  const setCursor = () => {
    canvas.classList.toggle('grab', spaceHeld && mode !== 'pan');
    canvas.classList.toggle('panning', mode === 'pan');
  };

  function startStroke(e, sp) {
    const { tool, color, width } = settings.get();
    mode = 'draw';
    drawId = e.pointerId;
    current = {
      id: newId(),
      points: [boardPoint(sp)],
      color: tool === 'eraser' ? ERASER_COLOR : color,
      width: tool === 'eraser' ? width * ERASER_SCALE : width,
      tool,
    };
    onChange();
  }

  function startPinch() {
    const touches = [...pointers].filter(([, p]) => p.type === 'touch').slice(0, 2);
    if (mode === 'draw') {      // the first finger's stroke was the start of a pinch
      current = null;
      drawId = null;
      onChange();
    }
    mode = 'pinch';
    pinch = { ids: touches.map(([id]) => id), a: { ...touches[0][1] }, b: { ...touches[1][1] }, view: camera.get() };
    setCursor();
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1) return;
    e.preventDefault();
    onStart();
    const sp = screenPoint(e);
    pointers.set(e.pointerId, { ...sp, type: e.pointerType });
    canvas.setPointerCapture(e.pointerId);

    const touches = [...pointers.values()].filter((p) => p.type === 'touch').length;
    if (e.pointerType === 'touch' && touches === 2 && (mode === null || mode === 'draw')) {
      startPinch();
      return;
    }
    if (mode !== null) return;          // busy: extra pointers are ignored
    if (spaceHeld || (e.pointerType === 'mouse' && e.button === 1)) {
      mode = 'pan';
      pan = { id: e.pointerId, from: sp, view: camera.get() };
      setCursor();
      return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    startStroke(e, sp);
  });

  canvas.addEventListener('pointermove', (e) => {
    const known = pointers.get(e.pointerId);
    if (!known) return;
    const sp = screenPoint(e);
    known.x = sp.x;
    known.y = sp.y;

    if (mode === 'draw' && e.pointerId === drawId) {
      const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
      if (events.length) events.forEach((ev) => addPoint(boardPoint(screenPoint(ev))));
      else addPoint(boardPoint(sp));
      onChange();
    } else if (mode === 'pan' && e.pointerId === pan.id) {
      camera.set(panBy(pan.view, sp.x - pan.from.x, sp.y - pan.from.y));
    } else if (mode === 'pinch' && pinch.ids.includes(e.pointerId)) {
      const [a, b] = pinch.ids.map((id) => pointers.get(id));
      camera.set(pinchView(pinch.view, pinch.a, pinch.b, a, b));
    }
  });

  function endPointer(e) {
    if (!pointers.has(e.pointerId)) return;   // already handled (lostpointercapture after pointerup)
    if (mode === 'draw' && e.pointerId === drawId && current) {
      if (e.type === 'pointerup') addPoint(boardPoint(screenPoint(e)));
      const done = current;
      current = null;
      drawId = null;
      model.addStroke(done);
      mode = 'wait';
    } else if (mode === 'pan' && e.pointerId === pan.id) {
      pan = null;
      mode = 'wait';
    } else if (mode === 'pinch' && pinch.ids.includes(e.pointerId)) {
      pinch = null;
      mode = 'wait';     // the other finger must lift before anything new starts
    }
    pointers.delete(e.pointerId);
    if (mode === 'wait' && pointers.size === 0) mode = null;
    setCursor();
  }
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('lostpointercapture', endPointer);

  // Stop the middle button's auto-scroll.
  canvas.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();                       // no page scroll and no browser zoom over the board
    const { dx, dy } = wheelPixels(e, canvas.clientHeight);
    if (e.ctrlKey || e.metaKey) {             // trackpad pinches arrive as Ctrl+wheel
      camera.set(zoomAt(camera.get(), screenPoint(e), wheelZoomFactor(dy)));
    } else if (e.shiftKey && dx === 0) {
      camera.set(panBy(camera.get(), -dy, 0));
    } else {
      camera.set(panBy(camera.get(), -dx, -dy));
    }
  }, { passive: false });

  // Space bar: hold to pan by dragging. Leave it alone on buttons, where it clicks.
  const onControl = (e) => e.target instanceof Element && e.target.closest('button, input, select, textarea, a');
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || onControl(e)) return;
    e.preventDefault();
    if (!spaceHeld) { spaceHeld = true; setCursor(); }
  });
  window.addEventListener('keyup', (e) => {
    if (e.code !== 'Space') return;
    spaceHeld = false;
    setCursor();
  });
  window.addEventListener('blur', () => { spaceHeld = false; setCursor(); });

  return {
    /** The stroke being drawn, or null. */
    current: () => current,
    isDrawing: () => current !== null,
  };
}
