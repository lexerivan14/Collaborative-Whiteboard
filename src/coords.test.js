import { describe, it, expect } from 'vitest';
import { createView, screenToBoard, boardToScreen, viewTransform } from './coords.js';

describe('coordinates', () => {
  it('starts as the identity: board and screen are the same', () => {
    const v = createView();
    expect(v).toEqual({ x: 0, y: 0, scale: 1 });
    expect(screenToBoard(v, { x: 12.5, y: 40 })).toEqual({ x: 12.5, y: 40 });
    expect(boardToScreen(v, { x: 12.5, y: 40 })).toEqual({ x: 12.5, y: 40 });
  });

  it('converts screen to board with an offset and a zoom', () => {
    const v = createView({ x: 10, y: 20, scale: 2 });
    expect(screenToBoard(v, { x: 30, y: 40 })).toEqual({ x: 10, y: 10 });
    expect(boardToScreen(v, { x: 10, y: 10 })).toEqual({ x: 30, y: 40 });
  });

  it('round-trips points through both conversions', () => {
    const views = [createView(), createView({ x: -250, y: 75.5, scale: 0.25 }), createView({ x: 3, y: -9, scale: 4.5 })];
    const pts = [{ x: 0, y: 0 }, { x: 123.45, y: -67.8 }, { x: -1e4, y: 5e3 }];
    for (const v of views) {
      for (const p of pts) {
        const back = boardToScreen(v, screenToBoard(v, p));
        expect(back.x).toBeCloseTo(p.x, 9);
        expect(back.y).toBeCloseTo(p.y, 9);
      }
    }
  });

  it('rejects a zoom that is zero, negative or not a number', () => {
    for (const scale of [0, -1, NaN, Infinity]) expect(() => createView({ scale })).toThrow();
  });

  it('builds the canvas transform for a device pixel ratio', () => {
    expect(viewTransform(createView(), 2)).toEqual([2, 0, 0, 2, 0, 0]);
    expect(viewTransform(createView({ x: 10, y: -5, scale: 3 }), 2)).toEqual([6, 0, 0, 6, 20, -10]);
  });
});
