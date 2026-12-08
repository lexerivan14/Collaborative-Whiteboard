import { describe, it, expect } from 'vitest';
import { parseBoard, LIMITS } from './validate.js';

const good = (extra = {}) => ({
  id: 'a',
  points: [{ x: 1, y: 2 }, { x: 3.5, y: -4 }],
  color: '#37352F',
  width: 4,
  tool: 'pen',
  ...extra,
});

describe('parseBoard', () => {
  it('accepts an array of strokes, as Copy as JSON produces', () => {
    const r = parseBoard(JSON.stringify([good(), good({ id: 'b' })]));
    expect(r.error).toBeUndefined();
    expect(r.strokes.map((s) => s.id)).toEqual(['a', 'b']);
    expect(r.skipped).toBe(0);
  });

  it('accepts the saved format { version, strokes }', () => {
    const r = parseBoard({ version: 1, strokes: [good()] });
    expect(r.strokes).toHaveLength(1);
  });

  it('accepts eraser strokes and 3-digit hex colours', () => {
    const r = parseBoard([good({ tool: 'eraser', color: '#000', width: 24 })]);
    expect(r.strokes[0]).toMatchObject({ tool: 'eraser', color: '#000', width: 24 });
  });

  it('keeps only known fields, so nothing extra rides along', () => {
    const r = parseBoard([good({ onclick: 'x', points: [{ x: 1, y: 2, z: 9, evil: '<b>' }] })]);
    expect(r.strokes[0]).toEqual({ id: 'a', points: [{ x: 1, y: 2 }], color: '#37352F', width: 4, tool: 'pen' });
  });

  it('rejects text that is not JSON, and JSON of the wrong shape', () => {
    expect(parseBoard('not json').error).toMatch(/JSON/);
    expect(parseBoard('42').error).toBeTruthy();
    expect(parseBoard({ strokes: 'nope' }).error).toBeTruthy();
    expect(parseBoard(null).error).toBeTruthy();
  });

  it('skips strokes with a colour that is not a hex code', () => {
    for (const color of ['red', 'rgb(0,0,0)', '#12345', '#GGGGGG', 'url(x)', 7, undefined]) {
      const r = parseBoard([good({ color })]);
      expect(r.strokes, String(color)).toEqual([]);
      expect(r.skipped).toBe(1);
    }
  });

  it('allows widths from 1 to 64 only', () => {
    expect(parseBoard([good({ width: 1 }), good({ id: 'b', width: 64 })]).strokes).toHaveLength(2);
    for (const width of [0, 0.5, 65, -4, NaN, '4', Infinity]) {
      expect(parseBoard([good({ width })]).strokes, String(width)).toEqual([]);
    }
  });

  it('skips strokes with bad points', () => {
    const bad = [
      [],
      'xy',
      [{ x: 'a', y: 1 }],
      [{ x: 1 }],
      [{ x: NaN, y: 1 }],
      [{ x: Infinity, y: 1 }],
      [{ x: LIMITS.maxCoord * 2, y: 1 }],
      [null],
    ];
    for (const points of bad) expect(parseBoard([good({ points })]).strokes, JSON.stringify(points)).toEqual([]);
  });

  it('caps how many points a stroke can have', () => {
    const pts = (n) => Array.from({ length: n }, (_, i) => ({ x: i, y: i }));
    expect(parseBoard([good({ points: pts(LIMITS.maxPointsPerStroke) })]).strokes).toHaveLength(1);
    expect(parseBoard([good({ points: pts(LIMITS.maxPointsPerStroke + 1) })]).strokes).toHaveLength(0);
  });

  it('refuses a board with too many strokes', () => {
    const many = Array.from({ length: LIMITS.maxStrokes + 1 }, (_, i) => good({ id: 's' + i }));
    expect(parseBoard(many).error).toMatch(/too many/i);
  });

  it('skips unknown tools', () => {
    expect(parseBoard([good({ tool: 'laser' })]).strokes).toEqual([]);
  });

  it('gives strokes a fresh id when theirs is missing, malformed or repeated', () => {
    const r = parseBoard([good({ id: undefined }), good({ id: 42 }), good({ id: 'x' }), good({ id: 'x' })]);
    const ids = r.strokes.map((s) => s.id);
    expect(r.strokes).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
    expect(ids[2]).toBe('x');
    for (const id of ids) expect(typeof id).toBe('string');
  });

  it('reports how many strokes were skipped and keeps the rest in order', () => {
    const r = parseBoard([good({ id: 'a' }), good({ id: 'b', color: 'red' }), good({ id: 'c' })]);
    expect(r.strokes.map((s) => s.id)).toEqual(['a', 'c']);
    expect(r.skipped).toBe(1);
  });
});

import { isValidStroke } from './validate.js';

describe('isValidStroke (strict, for strokes from other people)', () => {
  const s = (extra = {}) => ({ id: 'abc-123_X', points: [{ x: 1, y: 2 }], color: '#37352F', width: 4, tool: 'pen', ...extra });

  it('accepts a stroke exactly as the app makes it', () => {
    expect(isValidStroke(s())).toBe(true);
    expect(isValidStroke(s({ tool: 'eraser', color: '#000000', width: 24 }))).toBe(true);
  });

  it('rejects anything the import check would skip', () => {
    for (const bad of [s({ color: 'red' }), s({ width: 0 }), s({ tool: 'laser' }), s({ points: [] }), null, 'x', 42]) {
      expect(isValidStroke(bad)).toBe(false);
    }
  });

  it('rejects a missing or malformed id instead of replacing it', () => {
    for (const id of [undefined, '', 'has space', 'x'.repeat(65), 7]) expect(isValidStroke(s({ id }))).toBe(false);
  });

  it('rejects extra fields on the stroke or its points', () => {
    expect(isValidStroke(s({ note: 'hi' }))).toBe(false);
    expect(isValidStroke(s({ points: [{ x: 1, y: 2, z: 3 }] }))).toBe(false);
  });
});

describe('shapes, text and sticky notes', () => {
  const base = { id: 'el1', color: '#37352F', width: 4 };
  const two = [{ x: 0, y: 0 }, { x: 10, y: 20 }];

  it('accepts each kind of element in its own shape', () => {
    const ok = [
      { ...base, tool: 'rect', points: two },
      { ...base, tool: 'ellipse', points: two },
      { ...base, tool: 'line', points: two },
      { ...base, tool: 'arrow', points: two },
      { ...base, tool: 'text', points: [{ x: 1, y: 1 }], text: 'Hello\nworld' },
      { ...base, tool: 'note', points: two, text: '' },
    ];
    for (const el of ok) {
      expect(isValidStroke(el), el.tool).toBe(true);
      expect(parseBoard([el]).strokes).toEqual([el]);
    }
  });

  it('rejects elements with the wrong number of points', () => {
    expect(isValidStroke({ ...base, tool: 'rect', points: [{ x: 0, y: 0 }] })).toBe(false);
    expect(isValidStroke({ ...base, tool: 'arrow', points: [...two, { x: 1, y: 1 }] })).toBe(false);
    expect(isValidStroke({ ...base, tool: 'text', points: two, text: 'a' })).toBe(false);
  });

  it('only text and notes carry text, and not too much of it', () => {
    expect(isValidStroke({ ...base, tool: 'pen', points: two, text: 'x' })).toBe(false);
    expect(isValidStroke({ ...base, tool: 'text', points: [{ x: 0, y: 0 }] })).toBe(false);
    expect(isValidStroke({ ...base, tool: 'text', points: [{ x: 0, y: 0 }], text: '   ' })).toBe(false);
    expect(isValidStroke({ ...base, tool: 'note', points: two, text: 7 })).toBe(false);
    expect(isValidStroke({ ...base, tool: 'note', points: two, text: 'x'.repeat(2001) })).toBe(false);
  });

  it('does not accept inherited names as tools', () => {
    expect(isValidStroke({ ...base, tool: 'toString', points: two })).toBe(false);
  });
});
