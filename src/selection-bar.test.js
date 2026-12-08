import { describe, it, expect } from 'vitest';
import { placeBar } from './selection-bar.js';
import { tabTitle } from './title.js';

const view = { width: 1000, height: 800 };
const bar = { width: 300, height: 40 };

describe('selection bar placement', () => {
  it('sits centered above the selection', () => {
    expect(placeBar({ minX: 400, minY: 300, maxX: 600, maxY: 400 }, bar, view)).toEqual({ left: 350, top: 246, below: false });
  });

  it('goes below when there is no room above, and stays inside the window', () => {
    const at = placeBar({ minX: -50, minY: 70, maxX: 50, maxY: 120 }, bar, view);
    expect(at).toMatchObject({ left: 8, top: 134, below: true });
    expect(placeBar({ minX: 900, minY: 300, maxX: 1100, maxY: 400 }, bar, view).left).toBe(692);
  });

  it('stays on screen for a selection taller than the window', () => {
    expect(placeBar({ minX: 0, minY: -500, maxX: 100, maxY: 2000 }, bar, view).top).toBe(752);
  });
});

describe('tab title', () => {
  it('names the board before the app', () => {
    expect(tabTitle('Retro')).toBe('Retro – Whiteboard');
    expect(tabTitle('')).toBe('Whiteboard');
  });
});
