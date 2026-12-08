import { describe, it, expect } from 'vitest';
import { gridLayout, GRID } from './grid.js';
import { createView } from './coords.js';

describe('gridLayout', () => {
  it('matches the original fixed grid at the default view', () => {
    expect(gridLayout(createView())).toEqual({ step: GRID.gap, x0: GRID.gap / 2, y0: GRID.gap / 2 });
  });

  it('moves the dots with the board when panning', () => {
    const g = gridLayout(createView({ x: 5, y: -30, scale: 1 }));
    expect(g.step).toBe(24);
    expect(g.x0).toBeCloseTo(17, 9);     // 12 + 5
    expect(g.y0).toBeCloseTo(6, 9);      // (12 - 30) wrapped into [0, 24)
  });

  it('scales the spacing with the zoom', () => {
    const g = gridLayout(createView({ x: 0, y: 0, scale: 1.5 }));
    expect(g.step).toBeCloseTo(36, 9);
    expect(g.x0).toBeCloseTo(18, 9);
  });

  it('keeps dots from getting too dense when zoomed out, by skipping some', () => {
    for (const scale of [0.5, 0.3, 0.1]) {
      const g = gridLayout(createView({ scale }));
      expect(g.step).toBeGreaterThanOrEqual(GRID.minStep);
      // still on the board grid: the step is a power-of-two multiple of the gap
      const multiple = g.step / (GRID.gap * scale);
      expect(Math.log2(multiple) % 1).toBeCloseTo(0, 9);
    }
  });

  it('adds dots in between when zoomed far in, so the grid stays useful', () => {
    const g = gridLayout(createView({ scale: 8 }));
    expect(g.step).toBeLessThan(GRID.maxStep);
    expect(g.step).toBeGreaterThanOrEqual(GRID.minStep);
  });

  it('always starts the first dot within one step of the edge', () => {
    for (const x of [-1000.5, -7, 0, 13, 999]) {
      const g = gridLayout(createView({ x, y: x / 3, scale: 0.75 }));
      expect(g.x0).toBeGreaterThanOrEqual(0);
      expect(g.x0).toBeLessThan(g.step);
      expect(g.y0).toBeGreaterThanOrEqual(0);
      expect(g.y0).toBeLessThan(g.step);
    }
  });
});
