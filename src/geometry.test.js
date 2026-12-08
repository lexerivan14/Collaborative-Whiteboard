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
