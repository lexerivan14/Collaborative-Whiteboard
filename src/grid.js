// Where the background dots go for a view. The dots sit on a board grid, so
// they move and scale with it; the spacing doubles or halves to stay readable.

export const GRID = {
  gap: 24,        // board units between dots at 100%
  minStep: 12,    // screen px: closer than this and dots are skipped
  maxStep: 48,    // screen px: further than this and dots are added in between
  dot: '#E2E2E0',
  radius: 1,      // screen px
};

const mod = (a, n) => ((a % n) + n) % n;

/**
 * @param {import('./coords.js').View} view
 * @returns {{step:number, x0:number, y0:number}} spacing in screen px, and the
 *   first dot's position from the canvas's top-left corner
 */
export function gridLayout(view) {
  let step = GRID.gap * view.scale;
  while (step < GRID.minStep) step *= 2;
  while (step >= GRID.maxStep) step /= 2;
  // Dots sit at half a gap from the board origin, as they always have.
  const origin = (GRID.gap / 2) * view.scale;
  return { step, x0: mod(origin + view.x, step), y0: mod(origin + view.y, step) };
}
