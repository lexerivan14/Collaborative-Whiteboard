import { describe, it, expect } from 'vitest';
import { strokeBounds, densify, keptRuns } from './geometry.js';

const s = (points, width = 4, tool = 'pen') => ({ id: 'x', points, color: '#37352F', width, tool });

describe('strokeBounds', () => {
  it('is null for an empty board', () => {
    expect(strokeBounds([])).toBeNull();
  });

  it('covers every point plus half the line width', () => {
    const b = strokeBounds([s([{ x: 10, y: 20 }, { x: 50, y: -5 }], 4), s([{ x: 100, y: 0 }], 10)]);
    expect(b).toEqual({ minX: 8, minY: -7, maxX: 105, maxY: 22 });
  });

  it('ignores eraser strokes, which only remove ink', () => {
    const b = strokeBounds([s([{ x: 0, y: 0 }], 2), s([{ x: 500, y: 500 }], 24, 'eraser')]);
    expect(b).toEqual({ minX: -1, minY: -1, maxX: 1, maxY: 1 });
  });

  it('is null when there are only eraser strokes', () => {
    expect(strokeBounds([s([{ x: 1, y: 1 }], 24, 'eraser')])).toBeNull();
  });
});

import { elementBounds, hitTest, insideBox, moveElement, fontSize, TEXT, NOTE, normalizeBox, topHit, handleAt, handlePoints, resizeBox, scaleElement } from './geometry.js';

const el = (tool, points, extra = {}) => ({ id: tool, tool, points, color: '#37352F', width: 4, ...extra });

describe('elementBounds', () => {
  it('covers shapes from either drag direction, plus half the line width', () => {
    expect(elementBounds(el('rect', [{ x: 50, y: 40 }, { x: 10, y: 0 }]))).toEqual({ minX: 8, minY: -2, maxX: 52, maxY: 42 });
  });

  it('sizes text from its lines and font size', () => {
    const b = elementBounds(el('text', [{ x: 0, y: 0 }], { text: 'abcd\nab' }));
    const size = fontSize(4);
    expect(b.minX).toBe(0);
    expect(b.maxX).toBeCloseTo(4 * size * TEXT.charWidth);
    expect(b.maxY).toBeCloseTo(2 * size * TEXT.lineHeight);
  });

  it('uses the note rectangle as it is', () => {
    expect(elementBounds(el('note', [{ x: 0, y: 0 }, { x: 200, y: 160 }], { text: '' }))).toEqual({ minX: 0, minY: 0, maxX: 200, maxY: 160 });
  });

  it('counts shapes, text and notes in strokeBounds', () => {
    const b = strokeBounds([el('note', [{ x: 0, y: 0 }, { x: 100, y: 100 }], { text: '' }), el('line', [{ x: 300, y: 0 }, { x: 400, y: 50 }])]);
    expect(b).toEqual({ minX: 0, minY: -2, maxX: 402, maxY: 100 });
  });
});

describe('hitTest', () => {
  const pen = el('pen', [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  it('hits a freehand stroke near its line, not far from it', () => {
    expect(hitTest(pen, { x: 50, y: 5 }, 4)).toBe(true);
    expect(hitTest(pen, { x: 50, y: 20 }, 4)).toBe(false);
    expect(hitTest(el('pen', [{ x: 5, y: 5 }]), { x: 7, y: 5 }, 1)).toBe(true);
  });

  it('hits the outline of rectangles and ellipses, not their empty middle', () => {
    const r = el('rect', [{ x: 0, y: 0 }, { x: 100, y: 100 }]);
    expect(hitTest(r, { x: 100, y: 50 }, 4)).toBe(true);
    expect(hitTest(r, { x: 50, y: 50 }, 4)).toBe(false);
    const o = el('ellipse', [{ x: 0, y: 0 }, { x: 200, y: 100 }]);
    expect(hitTest(o, { x: 200, y: 50 }, 4)).toBe(true);
    expect(hitTest(o, { x: 100, y: 0 }, 4)).toBe(true);
    expect(hitTest(o, { x: 100, y: 50 }, 4)).toBe(false);
  });

  it('hits anywhere on text and notes', () => {
    expect(hitTest(el('note', [{ x: 0, y: 0 }, { x: 100, y: 100 }], { text: '' }), { x: 50, y: 50 }, 0)).toBe(true);
    expect(hitTest(el('text', [{ x: 0, y: 0 }], { text: 'hello' }), { x: 10, y: 10 }, 0)).toBe(true);
  });

  it('never hits old pixel-eraser strokes, which are invisible', () => {
    expect(hitTest(el('eraser', [{ x: 0, y: 0 }]), { x: 0, y: 0 }, 10)).toBe(false);
  });

  it('topHit finds the element drawn last', () => {
    const a = el('note', [{ x: 0, y: 0 }, { x: 100, y: 100 }], { id: 'a', text: '' });
    const b = { ...a, id: 'b' };
    expect(topHit([a, b], { x: 5, y: 5 }, 0).id).toBe('b');
    expect(topHit([a, b], { x: 500, y: 5 }, 0)).toBe(null);
  });
});

describe('boxes and moving', () => {
  it('normalizes a box dragged in any direction', () => {
    expect(normalizeBox({ x: 10, y: 5 }, { x: 0, y: 20 })).toEqual({ minX: 0, minY: 5, maxX: 10, maxY: 20 });
  });

  it('insideBox needs the whole element inside', () => {
    const box = { minX: 0, minY: 0, maxX: 100, maxY: 100 };
    expect(insideBox(el('line', [{ x: 10, y: 10 }, { x: 90, y: 90 }]), box)).toBe(true);
    expect(insideBox(el('line', [{ x: 10, y: 10 }, { x: 190, y: 90 }]), box)).toBe(false);
  });

  it('moveElement returns a moved copy', () => {
    const a = el('arrow', [{ x: 0, y: 0 }, { x: 10, y: 10 }]);
    const b = moveElement(a, 5, -5);
    expect(b.points).toEqual([{ x: 5, y: -5 }, { x: 15, y: 5 }]);
    expect(a.points[0]).toEqual({ x: 0, y: 0 });
    expect(b.id).toBe(a.id);
  });

  it('notes have a sensible default size', () => {
    expect(NOTE.width).toBeGreaterThan(100);
    expect(NOTE.height).toBeGreaterThan(100);
  });
});

describe('resizing', () => {
  const box = { minX: 0, minY: 0, maxX: 100, maxY: 50 };

  it('finds the corner handle under a point, at any zoom', () => {
    expect(handleAt(box, { x: -4, y: -4 }, 1)).toBe('nw');
    expect(handleAt(box, { x: 104, y: 54 }, 1)).toBe('se');
    expect(handleAt(box, { x: 50, y: 25 }, 1)).toBe(null);
    // At 50% zoom the handles reach twice as far in board units.
    expect(handleAt(box, { x: 112, y: -12 }, 0.5)).toBe('ne');
    expect(handlePoints(box, 2).sw).toEqual({ x: -2, y: 52 });
  });

  it('drags one corner while the opposite one stays', () => {
    expect(resizeBox(box, 'se', 20, 10)).toEqual({ minX: 0, minY: 0, maxX: 120, maxY: 60 });
    expect(resizeBox(box, 'nw', 20, 10)).toEqual({ minX: 20, minY: 10, maxX: 100, maxY: 50 });
    expect(resizeBox(box, 'ne', 0, -10)).toEqual({ minX: 0, minY: -10, maxX: 100, maxY: 50 });
  });

  it('never turns inside out, and can keep proportions', () => {
    expect(resizeBox(box, 'se', -500, -500, { min: 5 })).toEqual({ minX: 0, minY: 0, maxX: 5, maxY: 5 });
    const r = resizeBox(box, 'se', 100, 0, { keepRatio: true });
    expect([r.maxX - r.minX, r.maxY - r.minY]).toEqual([200, 100]);
  });

  it('stretches shapes and strokes, and scales text by font size', () => {
    const rect = { id: 'r', tool: 'rect', points: [{ x: 0, y: 0 }, { x: 100, y: 50 }], color: '#37352F', width: 4 };
    const to = { minX: 10, minY: 10, maxX: 210, maxY: 60 };
    expect(scaleElement(rect, box, to).points).toEqual([{ x: 10, y: 10 }, { x: 210, y: 60 }]);
    expect(scaleElement(rect, box, to).width).toBe(4);
    const text = { id: 't', tool: 'text', points: [{ x: 0, y: 0 }], text: 'hi', color: '#37352F', width: 4 };
    const big = scaleElement(text, box, { minX: 0, minY: 0, maxX: 200, maxY: 100 });
    expect(fontSize(big.width)).toBeCloseTo(fontSize(4) * 2);
    const tiny = scaleElement(text, box, { minX: 0, minY: 0, maxX: 1, maxY: 1 });
    expect(tiny.width).toBe(1);
  });
});

describe('densify and keptRuns', () => {
  it('adds points so no gap is longer than the step', () => {
    const pts = densify([{ x: 0, y: 0 }, { x: 10, y: 0 }], 2);
    expect(pts).toHaveLength(6);
    expect(pts.at(-1)).toEqual({ x: 10, y: 0 });
  });

  it('splits at removed points, drops single points, and caps run length', () => {
    const pts = Array.from({ length: 8 }, (_, x) => ({ x, y: 0 }));
    expect(keptRuns(pts, [1, 1, 1, 0, 1, 0, 1, 1].map(Boolean), 100).map((r) => r.map((p) => p.x)))
      .toEqual([[0, 1, 2], [6, 7]]);
    const long = keptRuns(pts, pts.map(() => true), 3).map((r) => r.map((p) => p.x));
    expect(long).toEqual([[0, 1, 2], [2, 3, 4], [4, 5, 6], [6, 7]]);
  });
});
