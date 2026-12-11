// What each tool does with a press, drag and release on the board. Points
// arrive in board coordinates; input.js deals with pointers and gestures.
//
//   pen      freehand stroke
//   eraser   rubs out the parts of pen strokes it passes over; removes whole
//            shapes, text and notes it touches; all at once on release
//   rect, ellipse, line, arrow   drag from one corner (or end) to the other
//   text     click to type; click existing text to edit it
//   note     click to place a sticky note and type on it
//   select   click or drag a box to select, drag to move, Shift to add,
//            drag a corner handle to resize (Shift, or any text, keeps proportions)

import { newId } from './ids.js';
import { LIMITS } from './validate.js';
import { topHit, insideBox, normalizeBox, moveElement, NOTE, groupBounds, handleAt, resizeBox, scaleElement,
  elementBounds, segmentDistance, densify, keptRuns } from './geometry.js';

const MIN_DIST = 0.75;     // screen px between freehand points
const MIN_SHAPE = 3;       // screen px a shape must be dragged
const HIT_SLOP = 6;        // screen px of slack when touching elements
const ERASER_RADIUS = 10;  // screen px the eraser rubs out around the pointer
const SHAPES = new Set(['rect', 'ellipse', 'line', 'arrow']);

/**
 * @param {{model:ReturnType<import('./model.js').createModel>,
 *   settings:ReturnType<import('./settings.js').createSettings>,
 *   camera:{get:() => {x:number, y:number, scale:number}},
 *   onChange:() => void,
 *   onEditText:(el: object|null, at: {x:number, y:number}) => void}} opts
 */
export function createTools({ model, settings, camera, onChange, onEditText }) {
  /** What the press in progress is doing. */
  let gesture = null;
  /** The pen stroke or shape being drawn. */
  let current = null;
  /** Ids of selected elements, in selection order. */
  let selected = [];
  const fade = new Set();       // elements the eraser will remove
  /** Pen strokes the eraser has rubbed part of: id -> {el, points, keep}. */
  const cuts = new Map();
  let pieces = [];              // what is left of those strokes, for the preview
  const near = new Map();       // id -> bounds of pen strokes, during one erase
  let moved = [];               // selected elements at their dragged position
  let marquee = null;
  let version = 0;              // bumps when fade or the hidden set changes

  const scale = () => camera.get().scale;
  const slop = () => HIT_SLOP / scale();
  const changed = (big = false) => { if (big) version++; onChange(); };

  // Selected ids that are still on the board (others may have removed some).
  function liveSelection() {
    if (!selected.length) return selected;
    const ids = new Set(model.strokes().map((s) => s.id));
    if (selected.some((id) => !ids.has(id))) selected = selected.filter((id) => ids.has(id));
    return selected;
  }

  // ---- pen ----

  function addPoint(p) {
    const pts = current.points;
    const prev = pts[pts.length - 1];
    if (prev && Math.hypot(p.x - prev.x, p.y - prev.y) * scale() < MIN_DIST) return;
    if (pts.length >= LIMITS.maxPointsPerStroke) {
      // A very long stroke is saved in pieces that join up seamlessly.
      model.addStroke(current);
      current = { ...current, id: newId(), points: [prev] };
    }
    current.points.push(p);
  }

  // ---- eraser ----

  function eraseAlong(a, b) {
    const elements = model.strokes();
    let grew = false;
    // Pen strokes: rub out the points within reach of the eraser's path.
    const radius = ERASER_RADIUS / scale();
    for (const el of elements) {
      if (el.tool !== 'pen') continue;
      const r = radius + el.width / 2;
      let cut = cuts.get(el.id);
      if (!cut) {
        let box = near.get(el.id);
        if (!box) { box = elementBounds(el); near.set(el.id, box); }
        if (Math.max(a.x, b.x) < box.minX - radius || Math.min(a.x, b.x) > box.maxX + radius
          || Math.max(a.y, b.y) < box.minY - radius || Math.min(a.y, b.y) > box.maxY + radius) continue;
        const points = densify(el.points, Math.max(r / 2, 0.25));
        cut = { el, points, keep: points.map(() => true) };
      }
      let hit = false;
      cut.points.forEach((p, i) => {
        if (cut.keep[i] && segmentDistance(p, a, b) <= r) { cut.keep[i] = false; hit = true; }
      });
      if (hit) { cuts.set(el.id, cut); grew = true; }
    }
    if (grew) pieces = [...cuts.values()].flatMap(piecesOf);
    // Everything else goes whole.
    const step = Math.max(slop() / 2, 0.5);
    const n = Math.min(500, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
    for (let i = 0; i <= n; i++) {
      const t = n ? i / n : 0;
      const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      for (let k = elements.length - 1; k >= 0; k--) {
        const el = elements[k];
        if (el.tool !== 'pen' && !fade.has(el.id) && topHit([el], p, slop())) { fade.add(el.id); grew = true; }
      }
    }
    if (grew) changed(true);
  }

  /** The pen strokes left of a rubbed stroke. */
  function piecesOf({ el, points, keep }) {
    return keptRuns(points, keep, LIMITS.maxPointsPerStroke)
      .map((run) => ({ id: newId(), tool: 'pen', color: el.color, width: el.width, points: run }));
  }

  // ---- select ----

  function selectDown(p, shift) {
    const corner = selectionHandle(p);
    if (corner) {
      const elements = selectedElements();
      const box = groupBounds(elements);
      const keepRatio = shift || elements.some((el) => el.tool === 'text');
      gesture = { kind: 'resize', corner, box, elements, from: p, keepRatio, changed: false };
      return;
    }
    const hit = topHit(model.strokes(), p, slop());
    if (!hit) {
      if (!shift && selected.length) { selected = []; changed(); }
      gesture = { kind: 'marquee', from: p, shift };
      return;
    }
    if (shift && selected.includes(hit.id)) {
      selected = selected.filter((id) => id !== hit.id);
      gesture = { kind: 'none' };
      changed();
      return;
    }
    if (!selected.includes(hit.id)) selected = shift ? [...selected, hit.id] : [hit.id];
    gesture = { kind: 'move', from: p, dx: 0, dy: 0 };
    changed();
  }

  function selectedElements() {
    const want = new Set(liveSelection());
    return model.strokes().filter((s) => want.has(s.id));
  }

  /** The corner handle of the selection box at p, or null. */
  function selectionHandle(p) {
    if (settings.get().tool !== 'select' || !liveSelection().length) return null;
    const box = groupBounds(selectedElements());
    return box ? handleAt(box, p, scale()) : null;
  }

  // ---- the gesture ----

  function down(p, { shift = false } = {}) {
    cancel();
    const { tool, color, width } = settings.get();
    if (tool === 'pen') {
      current = { id: newId(), points: [p], color, width, tool: 'pen' };
      gesture = { kind: 'pen' };
    } else if (SHAPES.has(tool)) {
      current = { id: newId(), points: [p, p], color, width, tool };
      gesture = { kind: 'shape' };
    } else if (tool === 'eraser') {
      gesture = { kind: 'erase', last: p };
      eraseAlong(p, p);
    } else if (tool === 'select') {
      selectDown(p, shift);
      return;
    } else if (tool === 'text') {
      const hit = topHit(model.strokes(), p, slop());
      gesture = { kind: 'none' };
      onEditText(hit && hit.tool === 'text' ? hit : null, p);
      return;
    } else if (tool === 'note') {
      const hit = topHit(model.strokes(), p, slop());
      gesture = { kind: 'none' };
      if (hit && hit.tool === 'note') { onEditText(hit, p); return; }
      const note = {
        id: newId(),
        points: [{ x: p.x - NOTE.width / 2, y: p.y - NOTE.height / 2 }, { x: p.x + NOTE.width / 2, y: p.y + NOTE.height / 2 }],
        color, width, tool: 'note', text: '',
      };
      model.addStroke(note);
      onEditText(model.strokes().find((s) => s.id === note.id) ?? note, p);
      return;
    }
    changed();
  }

  /** @param {{x:number, y:number}[]} points newest last (several when the browser coalesced them) */
  function move(points) {
    if (!gesture || !points.length) return;
    const p = points[points.length - 1];
    switch (gesture.kind) {
      case 'pen': points.forEach(addPoint); break;
      case 'shape': current.points[1] = p; break;
      case 'erase': for (const q of points) { eraseAlong(gesture.last, q); gesture.last = q; } return;
      case 'marquee': marquee = normalizeBox(gesture.from, p); break;
      case 'resize': {
        const to = resizeBox(gesture.box, gesture.corner, p.x - gesture.from.x, p.y - gesture.from.y,
          { min: 8 / scale(), keepRatio: gesture.keepRatio });
        const had = moved.length > 0;
        moved = gesture.elements.map((el) => scaleElement(el, gesture.box, to));
        gesture.changed = true;
        if (!had) version++;
        break;
      }
      case 'move': {
        gesture.dx = p.x - gesture.from.x;
        gesture.dy = p.y - gesture.from.y;
        const had = moved.length > 0;
        moved = selectedElements().map((el) => moveElement(el, gesture.dx, gesture.dy));
        if (!had) version++;     // the originals are now hidden
        break;
      }
      default: return;
    }
    onChange();
  }

  function up(p) {
    if (!gesture) return;
    if (p) move([p]);
    const g = gesture;
    gesture = null;
    if (g.kind === 'pen') {
      model.addStroke(current);
    } else if (g.kind === 'shape') {
      const [a, b] = current.points;
      if (Math.hypot(b.x - a.x, b.y - a.y) * scale() >= MIN_SHAPE) model.addStroke(current);
    } else if (g.kind === 'erase') {
      const replacements = new Map([...fade].map((id) => [id, []]));
      for (const [id, cut] of cuts) replacements.set(id, piecesOf(cut));
      if (replacements.size) model.spliceStrokes(replacements);
    } else if (g.kind === 'marquee' && marquee) {
      const inside = model.strokes().filter((el) => insideBox(el, marquee)).map((el) => el.id);
      selected = g.shift ? [...new Set([...selected, ...inside])] : inside;
    } else if (g.kind === 'move' && (g.dx || g.dy) && moved.length) {
      model.replaceStrokes(moved);
    } else if (g.kind === 'resize' && g.changed && moved.length) {
      model.replaceStrokes(moved);
    }
    reset();
  }

  function reset() {
    const big = fade.size > 0 || cuts.size > 0 || moved.length > 0;
    current = null;
    fade.clear();
    cuts.clear();
    near.clear();
    pieces = [];
    moved = [];
    marquee = null;
    changed(big);
  }

  function cancel() {
    if (!gesture && !current) return;
    gesture = null;
    reset();
  }

  return {
    down, move, up, cancel,
    /** Whether a press is in progress. */
    busy: () => gesture !== null,
    /** The pen stroke or shape being drawn, or null. */
    current: () => current,
    /**
     * What to draw besides the board: fade (ids the eraser will remove), hide
     * (ids drawn elsewhere, e.g. while being moved or rubbed out), moved
     * copies, pieces (what the eraser leaves of rubbed strokes), the
     * selection box and the selection.
     */
    overlay: () => {
      const sel = liveSelection();
      return {
        version,
        fade,
        hide: new Set([...(moved.length ? sel : []), ...cuts.keys()]),
        moved,
        pieces,
        marquee,
        selected: moved.length ? moved : selectedElements(),
      };
    },
    selection: () => [...liveSelection()],
    /** The selected elements as they are on the board now. */
    selectedElements,
    /**
     * What the pointer would do at p with the select tool: 'nw'/'ne'/'se'/'sw'
     * (a resize handle), 'move' (over a selected element), or null.
     */
    cursorAt(p) {
      const corner = selectionHandle(p);
      if (corner) return corner;
      if (settings.get().tool !== 'select') return null;
      const hit = topHit(model.strokes(), p, slop());
      return hit && liveSelection().includes(hit.id) ? 'move' : null;
    },
    select(ids) { selected = [...ids]; changed(); },
    selectAll() { selected = model.strokes().filter((s) => s.tool !== 'eraser').map((s) => s.id); changed(); },
    clearSelection() { if (selected.length) { selected = []; changed(); } },
    /** @returns {boolean} whether anything was deleted */
    deleteSelection() {
      const ids = liveSelection();
      if (!ids.length) return false;
      selected = [];
      model.removeStrokes(ids);
      changed();
      return true;
    },
    /** Double-click: edit the text or note at p. @returns {boolean} whether there was one */
    editAt(p) {
      const hit = topHit(model.strokes(), p, slop());
      if (!hit || (hit.tool !== 'text' && hit.tool !== 'note')) return false;
      onEditText(hit, p);
      return true;
    },
  };
}
