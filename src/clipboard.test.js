import { describe, it, expect } from 'vitest';
import { serializeClip, readClip, centeredAt, copiesOf } from './clipboard.js';
import { groupBounds } from './geometry.js';

const rect = (id, x = 0, y = 0) => ({ id, tool: 'rect', points: [{ x, y }, { x: x + 100, y: y + 50 }], color: '#37352F', width: 2 });

describe('clipboard', () => {
  it('round-trips copied elements', () => {
    const clip = readClip(serializeClip([rect('a'), rect('b', 200)]));
    expect(clip.strokes).toHaveLength(2);
    expect(clip.strokes[0]).toMatchObject({ tool: 'rect', points: rect('a').points });
  });

  it('reads a board file pasted as text', () => {
    expect(readClip(JSON.stringify([rect('a')])).strokes).toHaveLength(1);
    expect(readClip(JSON.stringify({ version: 1, strokes: [rect('a')] })).strokes).toHaveLength(1);
  });

  it('checks pasted elements like an import, dropping bad ones', () => {
    const clip = readClip(JSON.stringify({ whiteboard: 1, strokes: [rect('a'), { ...rect('b'), color: 'red; x' }, { ...rect('c'), tool: 'eraser', points: [{ x: 0, y: 0 }] }] }));
    expect(clip.strokes.map((s) => s.tool)).toEqual(['rect']);
  });

  it('treats anything else as text, trimmed at the end and capped', () => {
    expect(readClip('hello\r\nworld  \n')).toEqual({ text: 'hello\nworld' });
    expect(readClip('{"not": "ours"}')).toEqual({ text: '{"not": "ours"}' });
    expect(readClip('[1, 2')).toEqual({ text: '[1, 2' });
    expect(readClip('x'.repeat(5000)).text).toHaveLength(2000);
    expect(readClip('   ')).toBe(null);
    expect(readClip(undefined)).toBe(null);
  });

  it('pastes copies with new ids, centered where asked', () => {
    const out = centeredAt([rect('a'), rect('b', 200, 100)], { x: 1000, y: 1000 });
    const b = groupBounds(out);
    expect((b.minX + b.maxX) / 2).toBeCloseTo(1000);
    expect((b.minY + b.maxY) / 2).toBeCloseTo(1000);
    expect(out.map((s) => s.id)).not.toContain('a');
    expect(new Set(out.map((s) => s.id)).size).toBe(2);
  });

  it('duplicates beside the original', () => {
    const [c] = copiesOf([rect('a')], 20, 20);
    expect(c.points[0]).toEqual({ x: 20, y: 20 });
    expect(c.id).not.toBe('a');
  });
});
