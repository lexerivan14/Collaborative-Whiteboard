// Measurements on the board, in board coordinates.

/**
 * The box around all the ink on the board, including line widths. Eraser
 * strokes are left out: they only remove ink. Null when there is no ink.
 * @param {import('./model.js').Stroke[]} strokes
 * @returns {{minX:number, minY:number, maxX:number, maxY:number} | null}
 */
export function strokeBounds(strokes) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of strokes) {
    if (s.tool === 'eraser') continue;
    const r = s.width / 2;
    for (const p of s.points) {
      if (p.x - r < minX) minX = p.x - r;
      if (p.y - r < minY) minY = p.y - r;
      if (p.x + r > maxX) maxX = p.x + r;
      if (p.y + r > maxY) maxY = p.y + r;
    }
  }
  return minX === Infinity ? null : { minX, minY, maxX, maxY };
}
