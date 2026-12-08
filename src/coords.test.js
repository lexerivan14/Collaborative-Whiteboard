import { describe, it, expect } from 'vitest';
import { vi } from 'vitest';
import {
  createView, screenToBoard, boardToScreen, viewTransform,
  ZOOM, clampScale, panBy, zoomAt, fitView, createCamera,
} from './coords.js';

const close = (a, b) => {
  expect(a.x).toBeCloseTo(b.x, 9);
  expect(a.y).toBeCloseTo(b.y, 9);
};

describe('pan and zoom', () => {
  it('pans by a screen distance without changing the zoom', () => {
    const v = panBy(createView({ x: 10, y: 20, scale: 2 }), 5, -30);
    expect(v).toEqual({ x: 15, y: -10, scale: 2 });
  });

  it('zooms around a screen point, which stays over the same board point', () => {
    const v0 = createView({ x: 40, y: -10, scale: 1.5 });
    const p = { x: 300, y: 200 };
    const under = screenToBoard(v0, p);
    const v1 = zoomAt(v0, p, 2);
    expect(v1.scale).toBeCloseTo(3, 9);
    close(boardToScreen(v1, under), p);
  });

  it('keeps the zoom between the limits', () => {
    expect(clampScale(0.001)).toBe(ZOOM.min);
    expect(clampScale(1e6)).toBe(ZOOM.max);
    expect(clampScale(1.25)).toBe(1.25);
    const v = zoomAt(createView(), { x: 0, y: 0 }, 1000);
    expect(v.scale).toBe(ZOOM.max);
    expect(zoomAt(createView(), { x: 0, y: 0 }, 1e-6).scale).toBe(ZOOM.min);
  });

  it('still keeps the point fixed when the zoom hits a limit', () => {
    const p = { x: 120, y: 80 };
    const v0 = createView({ x: 3, y: 4, scale: 7 });
    const under = screenToBoard(v0, p);
    close(boardToScreen(zoomAt(v0, p, 10), under), p);
  });

  describe('fitView', () => {
    const viewport = { width: 1000, height: 600 };
    const insets = { top: 40, right: 40, bottom: 100, left: 40 };

    it('centres the ink in the space left by the insets, as large as fits', () => {
      const b = { minX: 0, minY: 0, maxX: 460, maxY: 230 };
      const v = fitView(b, viewport, insets);
      // free area 920 x 460 -> limited by height: 460/230 = 2, but fit never zooms past 1
      expect(v.scale).toBe(1);
      close(boardToScreen(v, { x: 230, y: 115 }), { x: 40 + 920 / 2, y: 40 + 460 / 2 });
    });

    it('zooms out to fit a large board', () => {
      const b = { minX: -1000, minY: -500, maxX: 2680, maxY: 1340 };
      const v = fitView(b, viewport, insets);
      expect(v.scale).toBeCloseTo(0.25, 9);       // 920 / 3680 = 0.25, 460 / 1840 = 0.25
      close(boardToScreen(v, { x: -1000, y: -500 }), { x: 40, y: 40 });
      close(boardToScreen(v, { x: 2680, y: 1340 }), { x: 960, y: 500 });
    });

    it('never zooms out past the limit', () => {
      const v = fitView({ minX: 0, minY: 0, maxX: 1e6, maxY: 10 }, viewport, insets);
      expect(v.scale).toBe(ZOOM.min);
    });

    it('returns the default view for an empty board', () => {
      expect(fitView(null, viewport, insets)).toEqual(createView());
    });
  });

  describe('createCamera', () => {
    it('holds the view and reports changes', () => {
      const cam = createCamera();
      const fn = vi.fn();
      cam.subscribe(fn);
      expect(cam.get()).toEqual(createView());
      cam.set(createView({ x: 5, y: 6, scale: 2 }));
      expect(cam.get()).toEqual({ x: 5, y: 6, scale: 2 });
      expect(fn).toHaveBeenCalledWith({ x: 5, y: 6, scale: 2 });
    });

    it('ignores a view that is the same as the current one', () => {
      const cam = createCamera();
      const fn = vi.fn();
      cam.subscribe(fn);
      cam.set(createView());
      expect(fn).not.toHaveBeenCalled();
    });

    it('refuses a view with a bad zoom', () => {
      const cam = createCamera();
      expect(() => cam.set({ x: 0, y: 0, scale: 0 })).toThrow();
      expect(() => cam.set({ x: NaN, y: 0, scale: 1 })).toThrow();
    });
  });
});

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
