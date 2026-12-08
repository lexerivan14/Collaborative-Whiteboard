import { describe, it, expect, vi } from 'vitest';
import { createTools } from './tools.js';
import { createModel } from './model.js';
import { createSettings } from './settings.js';
import { LIMITS } from './validate.js';

function setup(tool, scale = 1) {
  const model = createModel();
  const settings = createSettings();
  settings.set({ tool });
  const camera = { get: () => ({ x: 0, y: 0, scale }) };
  const onEditText = vi.fn();
  const tools = createTools({ model, settings, camera, onChange: () => {}, onEditText });
  const drag = (pts, mods = {}) => {
    tools.down(pts[0], mods);
    for (const p of pts.slice(1)) tools.move([p]);
    tools.up(pts.at(-1));
  };
  return { model, settings, tools, drag, onEditText };
}
const pen = (id, pts) => ({ id, tool: 'pen', points: pts, color: '#37352F', width: 4 });
const P = (x, y) => ({ x, y });

describe('pen', () => {
  it('draws a stroke with the chosen color and width', () => {
    const { model, settings, drag } = setup('pen');
    settings.set({ color: '#E03E3E', width: 8 });
    drag([P(0, 0), P(10, 0), P(20, 5)]);
    expect(model.strokes()).toHaveLength(1);
    expect(model.strokes()[0]).toMatchObject({ tool: 'pen', color: '#E03E3E', width: 8, points: [P(0, 0), P(10, 0), P(20, 5)] });
  });

  it('shows the stroke while drawing, and drops it when cancelled', () => {
    const { model, tools } = setup('pen');
    tools.down(P(0, 0));
    tools.move([P(5, 5)]);
    expect(tools.current().points).toHaveLength(2);
    tools.cancel();
    expect(tools.current()).toBe(null);
    expect(model.strokes()).toHaveLength(0);
  });

  it('splits very long strokes so each piece stays within the limits', () => {
    const { model, drag } = setup('pen');
    drag(Array.from({ length: LIMITS.maxPointsPerStroke + 10 }, (_, i) => P(i, 0)));
    const parts = model.strokes();
    expect(parts).toHaveLength(2);
    expect(parts[0].points).toHaveLength(LIMITS.maxPointsPerStroke);
    expect(parts[1].points[0]).toEqual(parts[0].points.at(-1));   // the pieces join up
  });
});

describe('shapes', () => {
  for (const tool of ['rect', 'ellipse', 'line', 'arrow']) {
    it(`drags out a ${tool}`, () => {
      const { model, drag } = setup(tool);
      drag([P(10, 10), P(50, 30), P(100, 80)]);
      expect(model.strokes()).toEqual([expect.objectContaining({ tool, points: [P(10, 10), P(100, 80)] })]);
    });
  }

  it('ignores a click without a drag', () => {
    const { model, drag } = setup('rect', 2);
    drag([P(10, 10), P(11, 10)]);
    expect(model.strokes()).toHaveLength(0);
  });
});

describe('eraser (whole elements)', () => {
  it('removes every element it touches, as one undo step', () => {
    const { model, tools, drag } = setup('eraser');
    model.addStroke(pen('a', [P(0, 0), P(100, 0)]));
    model.addStroke(pen('b', [P(0, 50), P(100, 50)]));
    model.addStroke(pen('c', [P(0, 200), P(100, 200)]));
    tools.down(P(50, -20));
    tools.move([P(50, 60)]);            // one fast move crosses a and b
    expect([...tools.overlay().fade].sort()).toEqual(['a', 'b']);
    expect(model.strokes()).toHaveLength(3);     // nothing is removed until the eraser lifts
    tools.up(P(50, 60));
    expect(model.strokes().map((s) => s.id)).toEqual(['c']);
    model.undo();
    expect(model.strokes().map((s) => s.id)).toEqual(['a', 'b', 'c']);
  });

  it('a tap removes just the element under it', () => {
    const { model, drag } = setup('eraser');
    model.addStroke(pen('a', [P(0, 0), P(100, 0)]));
    drag([P(50, 2)]);
    expect(model.strokes()).toHaveLength(0);
  });
});

describe('select', () => {
  function board() {
    const t = setup('select');
    t.model.addStroke(pen('a', [P(0, 0), P(100, 0)]));
    t.model.addStroke(pen('b', [P(0, 100), P(100, 100)]));
    t.model.addStroke(pen('c', [P(500, 500), P(600, 500)]));
    return t;
  }

  it('clicks to select, Shift+click to add or remove', () => {
    const { tools, drag } = board();
    drag([P(50, 1)]);
    expect(tools.selection()).toEqual(['a']);
    drag([P(50, 101)], { shift: true });
    expect(tools.selection()).toEqual(['a', 'b']);
    drag([P(50, 1)], { shift: true });
    expect(tools.selection()).toEqual(['b']);
    drag([P(300, 300)]);
    expect(tools.selection()).toEqual([]);
  });

  it('drags a box to select what is fully inside it', () => {
    const { tools, drag } = board();
    drag([P(-10, -10), P(200, 200)]);
    expect(tools.selection()).toEqual(['a', 'b']);
  });

  it('moves the selection, as one undo step, and keeps it selected', () => {
    const { model, tools, drag } = board();
    drag([P(-10, -10), P(200, 200)]);
    tools.down(P(50, 0));
    tools.move([P(60, 20)]);
    expect(tools.overlay().moved.map((e) => e.points[0])).toEqual([P(10, 20), P(10, 120)]);
    tools.up(P(70, 30));
    expect(model.strokes().map((s) => s.points[0])).toEqual([P(20, 30), P(20, 130), P(500, 500)]);
    expect(tools.selection()).toEqual(['a', 'b']);
    model.undo();
    expect(model.strokes()[0].points[0]).toEqual(P(0, 0));
  });

  it('dragging an unselected element selects it and moves only it', () => {
    const { model, tools, drag } = board();
    drag([P(50, 1)]);
    drag([P(50, 101), P(50, 151)]);
    expect(tools.selection()).toEqual(['b']);
    expect(model.strokes().map((s) => s.points[0].y)).toEqual([0, 150, 500]);
  });

  it('deletes the selection and selects all', () => {
    const { model, tools } = board();
    tools.selectAll();
    expect(tools.selection()).toEqual(['a', 'b', 'c']);
    expect(tools.deleteSelection()).toBe(true);
    expect(model.strokes()).toHaveLength(0);
    expect(tools.selection()).toEqual([]);
    expect(tools.deleteSelection()).toBe(false);
  });

  it('forgets selected elements someone else removed', () => {
    const { model, tools } = board();
    tools.selectAll();
    model.removeStrokes(['b']);
    expect(tools.selection()).toEqual(['a', 'c']);
  });
});

describe('text and notes', () => {
  it('the text tool asks for a new text box where you click', () => {
    const { tools, onEditText } = setup('text');
    tools.down(P(30, 40));
    tools.up(P(30, 40));
    expect(onEditText).toHaveBeenCalledWith(null, P(30, 40));
  });

  it('the text tool edits text you click on', () => {
    const { model, tools, onEditText } = setup('text');
    const t = { id: 't', tool: 'text', points: [P(0, 0)], text: 'hello', color: '#37352F', width: 4 };
    model.addStroke(t);
    tools.down(P(5, 5));
    expect(onEditText).toHaveBeenCalledWith(t, P(5, 5));
  });

  it('the note tool places a note centred on the click and opens it for typing', () => {
    const { model, tools, onEditText } = setup('note');
    tools.down(P(100, 100));
    tools.up(P(100, 100));
    const [n] = model.strokes();
    expect(n.tool).toBe('note');
    expect(n.text).toBe('');
    expect((n.points[0].x + n.points[1].x) / 2).toBe(100);
    expect(onEditText).toHaveBeenCalledWith(n, P(100, 100));
  });

  it('a double-click with the select tool edits text and notes', () => {
    const { model, tools, onEditText } = setup('select');
    const n = { id: 'n', tool: 'note', points: [P(0, 0), P(200, 160)], text: 'hi', color: '#D9730D', width: 4 };
    model.addStroke(n);
    expect(tools.editAt(P(50, 50))).toBe(true);
    expect(onEditText).toHaveBeenCalledWith(n, P(50, 50));
    expect(tools.editAt(P(900, 900))).toBe(false);
  });
});

describe('resizing the selection', () => {
  it('drags a corner handle to resize, as one undo step', () => {
    const { model, tools, drag } = setup('select');
    model.addStroke({ id: 'r', tool: 'rect', points: [P(0, 0), P(100, 50)], color: '#37352F', width: 2 });
    tools.select(['r']);
    // The handle sits 4px outside the box, which itself includes half the line width.
    expect(tools.cursorAt(P(105, 55))).toBe('se');
    expect(tools.cursorAt(P(50, 0))).toBe('move');
    drag([P(105, 55), P(155, 80), P(205, 105)]);
    const r = model.strokes()[0];
    expect(Math.abs(r.points[0].x)).toBeLessThan(2);       // the box includes half the line width
    expect(r.points[1].x).toBeGreaterThan(190);
    expect(r.points[1].y).toBeGreaterThan(95);
    expect(tools.selection()).toEqual(['r']);
    model.undo();
    expect(model.strokes()[0].points).toEqual([P(0, 0), P(100, 50)]);
  });

  it('shows the resized copy while dragging and hides the original', () => {
    const { model, tools } = setup('select');
    model.addStroke({ id: 'n', tool: 'note', points: [P(0, 0), P(200, 160)], color: '#37352F', width: 4, text: '' });
    tools.select(['n']);
    tools.down(P(-4, -4));
    tools.move([P(-54, -44)]);
    const o = tools.overlay();
    expect(o.hide.has('n')).toBe(true);
    expect(o.moved[0].points[0]).toEqual(P(-50, -40));
    expect(tools.busy()).toBe(true);
    tools.cancel();
    expect(model.strokes()[0].points[0]).toEqual(P(0, 0));
  });

  it('has no handles with another tool', () => {
    const { model, tools, settings } = setup('select');
    model.addStroke({ id: 'r', tool: 'rect', points: [P(0, 0), P(100, 50)], color: '#37352F', width: 2 });
    tools.select(['r']);
    settings.set({ tool: 'pen' });
    expect(tools.cursorAt(P(105, 55))).toBe(null);
  });
});
