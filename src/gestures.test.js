import { describe, it, expect } from 'vitest';
import { pinchView, wheelPixels, wheelZoomFactor } from './gestures.js';
import { createView, screenToBoard, boardToScreen, ZOOM } from './coords.js';

const close = (a, b) => {
  expect(a.x).toBeCloseTo(b.x, 9);
  expect(a.y).toBeCloseTo(b.y, 9);
};

describe('pinchView', () => {
  const start = createView({ x: 20, y: 30, scale: 1.5 });
  const a0 = { x: 100, y: 100 }, b0 = { x: 300, y: 100 };

  it('does nothing while the fingers have not moved', () => {
    const v = pinchView(start, a0, b0, a0, b0);
    expect(v.scale).toBeCloseTo(start.scale, 9);
    expect(v.x).toBeCloseTo(start.x, 9);
    expect(v.y).toBeCloseTo(start.y, 9);
  });

  it('zooms by how much the fingers spread, around their midpoint', () => {
    const mid = { x: 200, y: 100 };
    const under = screenToBoard(start, mid);
    const v = pinchView(start, a0, b0, { x: 0, y: 100 }, { x: 400, y: 100 });
    expect(v.scale).toBeCloseTo(3, 9);
    close(boardToScreen(v, under), mid);
  });

  it('pans when both fingers move together', () => {
    const under = screenToBoard(start, { x: 200, y: 100 });
    const v = pinchView(start, a0, b0, { x: 150, y: 160 }, { x: 350, y: 160 });
    expect(v.scale).toBeCloseTo(start.scale, 9);
    close(boardToScreen(v, under), { x: 250, y: 160 });
  });

  it('keeps the zoom within limits and the midpoint under the fingers', () => {
    const v = pinchView(start, a0, b0, { x: 199.9, y: 100 }, { x: 200.1, y: 100 });
    expect(v.scale).toBe(ZOOM.min);
    close(boardToScreen(v, screenToBoard(start, { x: 200, y: 100 })), { x: 200, y: 100 });
  });

  it('copes with both fingers starting on the same spot', () => {
    const v = pinchView(start, a0, a0, a0, { x: 120, y: 100 });
    expect(Number.isFinite(v.scale)).toBe(true);
    expect(v.scale).toBeCloseTo(start.scale, 9);
  });
});

describe('wheelPixels', () => {
  it('passes pixel deltas through', () => {
    expect(wheelPixels({ deltaMode: 0, deltaX: 3, deltaY: -40 }, 800)).toEqual({ dx: 3, dy: -40 });
  });

  it('turns line deltas into pixels', () => {
    expect(wheelPixels({ deltaMode: 1, deltaX: 0, deltaY: 3 }, 800)).toEqual({ dx: 0, dy: 48 });
  });

  it('turns page deltas into pixels', () => {
    expect(wheelPixels({ deltaMode: 2, deltaX: 0, deltaY: 1 }, 800)).toEqual({ dx: 0, dy: 800 });
  });
});

describe('wheelZoomFactor', () => {
  it('zooms in when scrolling up and out when scrolling down, symmetrically', () => {
    expect(wheelZoomFactor(-100)).toBeGreaterThan(1);
    expect(wheelZoomFactor(100)).toBeLessThan(1);
    expect(wheelZoomFactor(100) * wheelZoomFactor(-100)).toBeCloseTo(1, 12);
    expect(wheelZoomFactor(0)).toBe(1);
  });

  it('limits one huge wheel jump', () => {
    expect(wheelZoomFactor(-1e6)).toBeLessThanOrEqual(2);
    expect(wheelZoomFactor(1e6)).toBeGreaterThanOrEqual(0.5);
  });
});
