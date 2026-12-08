import { describe, it, expect } from 'vitest';
import { strokeBounds } from './geometry.js';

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

import { elementBounds, hitTest, insideBox, moveElement, fontSize, TEXT, NOTE, normalizeBox, topHit } from './geometry.js';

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
